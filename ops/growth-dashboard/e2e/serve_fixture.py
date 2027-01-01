#!/usr/bin/env python3
"""A throwaway dashboard for browser tests: a seeded (or empty) temp store, a fixed
clock (today 2026-12-09), and a stub sync runner, so nothing touches the network.
`unsynced` is the seeded store the morning after, before that day's first sync. `launch` counts
from two days ago, and the X account was read for the first time this morning. `gap` is the seeded
store with Google Play as far as the App Store, but for one day in the middle nobody read it on.
`rollover` is another store: New Year's Day (2027-01-01), a week after the launch. `catchup` is that
store on 6 January, where installs are counted across months since the 4th but December still leads,
and `across` on 12 February, where that count leads. `presync` is New Year's Day before its first
sync, and `halfread` the day before, without the month's count of hubs and with no relay ever read.
`closing` is 31 January and `unclosed` 1 February, both last synced on the 30th: January is not over.

    python3 -I -B ops/growth-dashboard/e2e/serve_fixture.py --mode seeded --port 8601
    python3 -I -B ops/growth-dashboard/e2e/serve_fixture.py --mode empty --port 8602
    python3 -I -B ops/growth-dashboard/e2e/serve_fixture.py --mode unsynced --port 8603
    python3 -I -B ops/growth-dashboard/e2e/serve_fixture.py --mode gap --port 8604
    python3 -I -B ops/growth-dashboard/e2e/serve_fixture.py --mode rollover --port 8605
    python3 -I -B ops/growth-dashboard/e2e/serve_fixture.py --mode catchup --port 8606
    python3 -I -B ops/growth-dashboard/e2e/serve_fixture.py --mode across --port 8607
    python3 -I -B ops/growth-dashboard/e2e/serve_fixture.py --mode presync --port 8608
    python3 -I -B ops/growth-dashboard/e2e/serve_fixture.py --mode halfread --port 8609
    python3 -I -B ops/growth-dashboard/e2e/serve_fixture.py --mode closing --port 8610
    python3 -I -B ops/growth-dashboard/e2e/serve_fixture.py --mode unclosed --port 8611

Runs until killed. Never point it at a real store. With `--view-data PATH` it serves nothing:
it writes what the Growth View reads over the same store, for view_e2e.mjs, and stops.
"""
import argparse
import csv
import datetime as dt
import importlib.util
import json
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
XSS_REFERRER = '<script>alert("xss")</script>'


def load(name):
    spec = importlib.util.spec_from_file_location(f"growth_e2e_{name}",
                                                  os.path.join(HERE, "..", name + ".py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def stub_sync(*_args):
    return 0, json.dumps({"day": "2026-12-09", "sources": {
        "github": {"status": "ok"}, "wae": {"status": "ok"},
        "bing": {"status": "skipped", "reason": "set BING_WEBMASTER_API_KEY"},
        "r2_archive": {"status": "ok"}}}), ""


def view_data(cfg):
    """The View's dataset, and what its report action answers for the last 30 full days."""
    views = load("views")
    overview = views.growth_overview(cfg)
    end = dt.date.fromisoformat(overview["scopes"]["public"]["30"]["through_day"])
    start = end - dt.timedelta(days=29)

    def report(fmt):
        return views.server.investor_report(cfg, views.server.report_params(
            {"from": start.isoformat(), "to": end.isoformat(), "format": fmt}))
    return {"overview": overview, "report": {
        "ok": True, "from": start.isoformat(), "to": end.isoformat(), "md": report("md"),
        "json_text": report("json"), "csv_rows": list(csv.reader(report("csv").splitlines()))}}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--mode", choices=("seeded", "empty", "unsynced", "launch", "gap", "rollover",
                                       "catchup", "across", "presync", "halfread", "closing",
                                       "unclosed"), required=True)
    ap.add_argument("--port", type=int, default=0)
    ap.add_argument("--view-data", metavar="PATH")
    a = ap.parse_args()
    t = load("test_dashboard")
    path = os.path.join(tempfile.mkdtemp(prefix="growth-e2e-"), "growth.sqlite3")
    later = {"rollover": t.NEW_YEAR, "catchup": t.CATCHING_UP, "across": t.ACROSS,
             "presync": t.NEW_YEAR, "halfread": t.LAST_DAY, "closing": t.CLOSING,
             "unclosed": t.UNCLOSED}
    stores = {"rollover": t.rollover, "presync": t.before_the_first_sync, "halfread": t.half_read,
              "closing": t.still_open, "unclosed": t.still_open}
    if a.mode in stores:
        stores[a.mode](path)
    elif a.mode in later:
        t.across_months(path, later[a.mode])
    elif a.mode != "empty":
        t.seed(path)
        c = t.db.open_db(path)
        t.db.upsert(c, "wae_site_daily", {
            "day": "2026-12-03", "event": "pageview", "path": "/", "target": "",
            "referrer_host": XSS_REFERRER, "utm_source": "", "utm_campaign": "",
            "os": "linux", "country": "DE", "events_count": 6, "unique_sessions": 6,
            "engaged_ms_sum": 0})
        # Inbound short links: /x (slug = utm_source) and /nl, whose utm_source differs
        # from its slug, so the #inbound table shows one row per link and no phantom row.
        site = {"path": "/", "target": "", "referrer_host": "", "utm_source": "",
                "utm_campaign": "", "os": "ios", "country": "AE", "engaged_ms_sum": 0}
        for event, n, u, kw in (
                ("inbound", 1234, 1100, {"path": "/x", "target": "x", "utm_source": "x",
                                         "referrer_host": "t.co"}),
                ("inbound", 9, 9, {"path": "/nl", "target": "nl", "utm_source": "newsletter"}),
                # A partner link with its campaign: its own #inbound-campaigns row.
                ("inbound", 42, 40, {"path": "/via/acme", "target": "via", "utm_source": "via",
                                     "utm_campaign": "acme"}),
                ("pageview", 30, 28, {"utm_source": "via", "utm_campaign": "acme"}),
                ("download", 3, 3, {"utm_source": "via", "utm_campaign": "acme",
                                    "target": "linux"}),
                ("pageview", 2048, 1900, {"utm_source": "x"}),
                ("pageview", 12, 11, {"utm_source": "newsletter"}),
                ("download", 87, 80, {"utm_source": "x", "target": "mac"}),
                # Its App Store visits: a line of the funnel actions, in no download figure.
                ("download", 57, 51, {"utm_source": "via", "utm_campaign": "acme",
                                      "target": "ios"}),
                ("email_link", 5, 5, {"utm_source": "x", "target": "hero"}),
                # Funnel actions: a short-link campaign and a hand-made UTM pair.
                ("click", 7, 7, {"utm_source": "via", "utm_campaign": "acme",
                                 "target": "cta:hero-email-submit"}),
                ("handoff", 2, 2, {"utm_source": "via", "utm_campaign": "acme",
                                   "target": "hero:send-error"}),
                ("outbound", 4, 4, {"utm_source": "via", "utm_campaign": "acme", "os": "mac",
                                    "path": "/support/", "target": "support:discord"}),
                ("pageview", 16, 15, {"utm_source": "ph", "utm_campaign": "product-hunt"}),
                ("copy", 6, 6, {"utm_source": "ph", "utm_campaign": "product-hunt",
                                "target": "download:download_link"})):
            t.db.upsert(c, "wae_site_daily", dict(site, day="2026-12-03", event=event,
                                                  events_count=n, unique_sessions=u, **kw))
        t.db.upsert(c, "wae_site_totals_daily", {
            "day": "2026-12-03", "event": "store:ios", "events_count": 57, "unique_sessions": 51,
            "engaged_ms_sum": 0})
        # Multi-row bar lists whose values differ in width (36 / 1,234 / 9), so the
        # layout checks compare rows instead of measuring a single one. Three people took two
        # files: 1,246 on the day, not the rows' 1,249, and never their 4,996 requests.
        for os_, arch, fmt, ua, n in (("linux", "x86_64", "tar.gz", "curl", 1234),
                                      ("windows", "x86_64", "zip", "browser", 9),
                                      ("macos", "universal", "dmg", "brew", 6)):
            t.db.upsert(c, "wae_releases_daily", {
                "day": "2026-12-03", "kind": "artifact_download", "channel": "stable",
                "version": "0.3.0", "os": os_, "arch": arch, "format": fmt,
                "ua_version": ua, "country": "DE", "events_count": 4 * n,
                "unique_day_hashes": n, "bytes_sum": 0})
        t.count_downloads(c, "2026-12-03", {
            "all": 1246, "os:linux": 1234, "os:windows": 9, "os:macos": 6, "arch:x86_64": 1241,
            "arch:universal": 6, "format:tar.gz": 1234, "format:zip": 9, "format:dmg": 6,
            "version:0.3.0": 1246, "client:brew": 6, "tarball:linux": 1234})
        # Beside those: GitHub's own counts of a release's files, a manifest that is no
        # download, and a scanner's probe of a short link.
        for name, n in (("Pill-v0.3.0-macos-universal.dmg", 11), ("SHA256SUMS", 14),
                        ("Pill-v0.3.0-linux-x86_64.deb", 6)):
            t.db.upsert(c, "gh_release_assets_daily", {
                "day": "2026-12-03", "repo": "pill-tech/pill", "tag": "v0.3.0",
                "asset_name": name, "download_count": n, "daily_delta": n})
        t.db.upsert(c, "wae_releases_daily", {
            "day": "2026-12-03", "kind": "artifact_download", "channel": "stable",
            "version": "0.3.0", "os": "linux", "arch": "x86_64", "format": "json",
            "ua_version": "curl", "country": "DE", "events_count": 500,
            "unique_day_hashes": 500, "bytes_sum": 0})
        t.db.upsert(c, "wae_site_daily", dict(
            site, day="2026-12-03", event="inbound", path="/x/.env", target="x",
            utm_source="x", utm_campaign=".env", events_count=77, unique_sessions=77))
        # Many tunnels per pairing: a multiple, shown in the All scope.
        for event, n in (("tunnel_open", 789), ("pair_redirect", 10)):
            t.db.upsert(c, "wae_relay_daily", {
                "day": "2026-12-03", "event": event, "intensity_bucket": "", "country": "DE",
                "events_count": n, "unique_hubs": 1})
        # Heartbeat intensity: a ratio list with shares and counts of different widths.
        for bucket, n in (("idle", 1234), ("light", 9), ("heavy", 1)):
            t.db.upsert(c, "wae_relay_daily", {
                "day": "2026-12-03", "event": "hub_heartbeat", "intensity_bucket": bucket,
                "country": "DE", "events_count": n, "unique_hubs": 1,
                "avg_active_clients": 1, "avg_duration_ms": 0})
        # Google's AI Overviews: part of its overall figures on the day.
        t.db.upsert(c, "search_scope_daily", {
            "day": "2026-12-02", "engine": "gsc", "scope": "generativeAi", "clicks": 2,
            "impressions": 16, "ctr": 0.125, "position": None})
        # The footer's links to the stores without a /dl/ address.
        for target, n in (("footer:fdroid", 13), ("footer:getapps", 2)):
            t.db.upsert(c, "wae_site_daily", dict(site, day="2026-12-03", event="outbound",
                                                  target=target, events_count=n,
                                                  unique_sessions=n))
        c.commit()
        c.close()
        # The mobile app's downloads, as its stores count them.
        t.app_stores(path, gap="2026-12-03" if a.mode == "gap" else None)
        t.today_so_far(path)    # a sync part way through today, after the last full day
        if a.mode == "launch":
            t.x_first_read(path)
        else:
            t.x_snapshots(path)     # and the X account, read this morning
    day = later.get(a.mode) or dt.date(2026, 12, 10 if a.mode == "unsynced" else 9)
    env = {"PILL_GROWTH_SINCE": "2026-12-07"} if a.mode == "launch" else \
        t.LAUNCH_ENV if a.mode in later else {}
    cfg = t.server.Config(db_path=path, env=env, today=day,
                          sync_runner=stub_sync, r2_probe=lambda: True, port=a.port)
    if a.view_data:
        with open(a.view_data, "w", encoding="utf-8") as f:
            json.dump(view_data(cfg), f)
        return
    srv = t.server.make_server(cfg, "127.0.0.1", a.port)
    print(f"fixture {a.mode} on http://127.0.0.1:{a.port} ({path})", file=sys.stderr, flush=True)
    try:
        srv.serve_forever()
    finally:
        srv.server_close()


if __name__ == "__main__":
    main()
