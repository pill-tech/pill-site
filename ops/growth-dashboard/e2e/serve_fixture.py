#!/usr/bin/env python3
"""A throwaway dashboard for browser tests: a seeded (or empty) temp store, a fixed
clock (today 2026-12-09), and a stub sync runner, so nothing touches the network.
`unsynced` is the seeded store the morning after, before that day's first sync.

    python3 -I -B ops/growth-dashboard/e2e/serve_fixture.py --mode seeded --port 8601
    python3 -I -B ops/growth-dashboard/e2e/serve_fixture.py --mode empty --port 8602
    python3 -I -B ops/growth-dashboard/e2e/serve_fixture.py --mode unsynced --port 8603

Runs until killed. Never point it at a real store.
"""
import argparse
import datetime as dt
import importlib.util
import json
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
XSS_REFERRER = '<script>alert("xss")</script>'


def load_tests():
    spec = importlib.util.spec_from_file_location(
        "growth_dashboard_tests", os.path.join(HERE, "..", "test_dashboard.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def stub_sync(*_args):
    return 0, json.dumps({"day": "2026-12-09", "sources": {
        "github": {"status": "ok"}, "wae": {"status": "ok"},
        "bing": {"status": "skipped", "reason": "set BING_WEBMASTER_API_KEY"},
        "r2_archive": {"status": "ok"}}}), ""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--mode", choices=("seeded", "empty", "unsynced"), required=True)
    ap.add_argument("--port", type=int, required=True)
    a = ap.parse_args()
    t = load_tests()
    path = os.path.join(tempfile.mkdtemp(prefix="growth-e2e-"), "growth.sqlite3")
    if a.mode != "empty":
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
        # Multi-row bar lists whose values differ in width (30 / 1,234 / 9), so the
        # layout checks compare rows instead of measuring a single one.
        for os_, arch, fmt, n in (("linux", "x86_64", "tar.gz", 1234),
                                  ("windows", "x86_64", "zip", 9)):
            t.db.upsert(c, "wae_releases_daily", {
                "day": "2026-12-03", "kind": "artifact_download", "channel": "stable",
                "version": "0.3.0", "os": os_, "arch": arch, "format": fmt,
                "ua_version": "browser", "country": "DE", "events_count": n,
                "unique_day_hashes": n, "bytes_sum": 0})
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
        c.commit()
        c.close()
        t.today_so_far(path)    # a sync part way through today, after the last full day
    day = dt.date(2026, 12, 10 if a.mode == "unsynced" else 9)
    cfg = t.server.Config(db_path=path, env={}, today=day,
                          sync_runner=stub_sync, r2_probe=lambda: True, port=a.port)
    srv = t.server.make_server(cfg, "127.0.0.1", a.port)
    print(f"fixture {a.mode} on http://127.0.0.1:{a.port} ({path})", file=sys.stderr, flush=True)
    try:
        srv.serve_forever()
    finally:
        srv.server_close()


if __name__ == "__main__":
    main()
