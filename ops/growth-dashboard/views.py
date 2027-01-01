#!/usr/bin/env python3
"""What Pill's Growth and Links sidebar Views read and run, over server.py and ops/growth.

A View action is a small script Pill keeps and its machine's owner approves; view_action.py
is that script, the same for all four. The work is here, where it is tested:

    growth_overview   every window and scope, full-day and live, in one dataset
    growth_sync       one snapshot of every source, then that dataset
    link_stats        clicks and what followed, per tracked link, through today
    links_sync        one snapshot of the Cloudflare rollups, then link_stats

A View switches windows with no request, so growth_overview holds them all. To stay far
under Pill's 1 MiB dataset limit, what every window repeats is given once: the store's
status, and each scope's daily series in full (a window's own days are its `trend_window`;
a day that is not listed is 0, one no sync has reached is null; in server.SPARSE_SERIES, those of
the X account and the app stores, a day that is not listed is unknown). Campaign rows carry only
what the View's table shows. The app stores count alike in every scope: each one's own series is
given once, apart, in `app_series`. So is each calendar month's confirmed installs, by scope, in
`fleet_months`: a window's own are its `confirmed`, then the months before that one which the window
touches, the one just before it always, and on to the last one that is over.
"""
import datetime as _dt
import functools
import importlib.util
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))


def _load_server():
    spec = importlib.util.spec_from_file_location("growth_dashboard_server",
                                                  os.path.join(HERE, "server.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


server = _load_server()
db, report = server.db, server.report

LINK_WINDOWS = (("today", 1), ("7d", 7), ("30d", 30), ("90d", 90), ("all", None))
LINK_LIMIT = 200
CAMPAIGN_FIELDS = ("path", "channel", "clicks", "pageviews", "downloads", "email_links")
# Pill keeps the PILL_ names of an action's environment for itself: ours come in as GROWTH_*.
ACTION_ENV = {"GROWTH_DB": "PILL_GROWTH_DB", "GROWTH_REPOS": "PILL_GROWTH_REPOS",
              "GROWTH_CF_ACCOUNT": "PILL_GROWTH_CF_ACCOUNT", "GROWTH_SINCE": "PILL_GROWTH_SINCE"}
# Where `gh` and `cf` live on a Mac: a background service's PATH holds none of these.
TOOL_DIRS = ("~/.local/bin", "/opt/homebrew/bin", "/usr/local/bin")


def action_env(env):
    """A copy of an action's environment under the names ops/growth reads."""
    out = dict(env)
    for src, dst in ACTION_ENV.items():
        if (env.get(src) or "").strip():
            out[dst] = env[src]
    path = [p for p in (env.get("PATH") or "").split(os.pathsep) if p]
    path += [d for d in map(os.path.expanduser, TOOL_DIRS) if d not in path]
    out["PATH"] = os.pathsep.join(path)
    return out


def _now():
    return _dt.datetime.now(_dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


# --- Growth ----------------------------------------------------------------------------------

def growth_overview(cfg):
    """{scopes: {scope: {days: overview}}, live: the same through today (and `today`),
    series: {scope: {key: [[day, count], ...]}}, app_series: {key: likewise},
    fleet_months: {scope: [month, ...]}, newest first, archive_status}."""
    out = {"generated_at": _now(), "today": cfg.today().isoformat(), "archive_status": None,
           "series": {}, "app_series": {}, "fleet_months": {}, "scopes": {}, "live": {}}
    conn = db.open_memory_copy(cfg.db_path)
    try:
        for scope in server.SCOPES:
            months = {}                                          # closed: the same in each window

            def window(days, live):
                o = server.overview(cfg, days, scope, live, conn)
                out["archive_status"] = o.pop("archive_status")
                o.pop("previous_series")                         # its days are in `series`
                site = o["metrics"]["website"]
                site.pop("funnel_actions")                       # the View has no such tables
                site.pop("top_utm_campaigns")
                o["metrics"]["downloads"].pop("by_version")
                site["inbound_campaigns"] = [{f: r[f] for f in CAMPAIGN_FIELDS}
                                             for r in site["inbound_campaigns"]]
                fleet = o["metrics"]["fleet"]
                months.update((m["period"], m) for m in fleet.pop("months")[1:])
                fleet["confirmed"].pop("by_channel")             # nor a split of these
                return o, o["metrics"].pop("series")
            out["scopes"][scope] = {d: window(d, False)[0] for d in server.WINDOWS}
            live = {d: window(d, True) for d in (server.TODAY,) + tuple(server.WINDOWS)}
            out["live"][scope] = {d: o for d, (o, _series) in live.items()}
            series = {k: [p for p in days if p[1] != (None if k in server.SPARSE_SERIES else 0)]
                      for k, days in live["all"][1].items()}
            out["app_series"] = {k: series.pop(k) for k in report.APP_SERIES[1:]}   # [0]: their sum
            out["series"][scope] = series
            out["fleet_months"][scope] = [months[p] for p in sorted(months, reverse=True)]
    finally:
        conn.close()
    return out


def growth_sync(cfg):
    """Snapshot every source, then answer with the fresh dataset."""
    status, body = server.run_sync(cfg)
    return {"status": status, "sync": body, "bundle": growth_overview(cfg)}


# --- Links ---------------------------------------------------------------------------------------

def link_stats(cfg):
    """{windows: {window: [a row per tracked link]}}. Every window ends on today, as last
    synced: these are plain counts, with no earlier period a partial day could mislead."""
    today, since = cfg.today(), report.since_from_env(cfg.env)
    conn = db.open_memory_copy(cfg.db_path)
    try:
        windows = {}
        for key, days in LINK_WINDOWS:
            first = today - _dt.timedelta(days=days - 1) if days else _dt.date.min
            start, end = report.clamp_window(first, today, since)
            windows[key] = [{
                "slug": r["slug"], "campaign": r["utm_campaign"], "clicks": r["clicks"],
                "click_sessions": r["click_sessions"], "pageviews": r["pageviews"],
                "visitor_days": r["visitor_days"], "downloads": r["downloads"],
                "email_links": r["email_links"]}
                for r in report.inbound_campaigns(conn, start.isoformat(), end.isoformat(),
                                                  LINK_LIMIT)]
        wae = server.archive_status(conn, cfg)["synced"].get("wae") or {}
    finally:
        conn.close()
    return server.scrub({"generated_at": _now(), "today": today.isoformat(),
                         "synced_at": wae.get("at"),
                         "synced_today": wae.get("day") == today.isoformat(),
                         "windows": windows}, cfg.secrets())


def links_sync(cfg):
    """Snapshot the Cloudflare rollups only (all that link counts come from; the daily run
    archives them), then answer with fresh link stats."""
    cfg.no_r2 = True
    cfg.sync_runner = functools.partial(cfg.sync_runner, sources="wae")
    status, body = server.run_sync(cfg)
    return {"status": status, "sync": body, "stats": link_stats(cfg)}


ACTIONS = {f.__name__: f for f in (growth_overview, growth_sync, link_stats, links_sync)}


def main(argv=None, env=None, out=None):
    argv = sys.argv[1:] if argv is None else argv
    if len(argv) != 1 or argv[0] not in ACTIONS:
        sys.stderr.write(f"usage: views.py {'|'.join(ACTIONS)}\n")
        return 2
    cfg = server.Config(env=action_env(os.environ if env is None else env))
    try:
        res = ACTIONS[argv[0]](cfg)
    except server.GrowthError as e:
        sys.stderr.write(f"growth: {server.scrub_text(str(e), cfg.secrets())}\n")
        return 1
    json.dump(res, out or sys.stdout, separators=(",", ":"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
