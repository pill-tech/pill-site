"""Offline tests for the growth dashboard: temp SQLite stores, a stub sync runner, a real
server on 127.0.0.1:0. No network, no live R2, no subprocesses.

Run: python3 -I -m unittest discover -s ops/growth-dashboard -p 'test_*.py' -v
"""
import contextlib
import datetime as dt
import hashlib
import http.client
import importlib.util
import json
import os
import plistlib
import re
import shutil
import socket
import sqlite3
import tempfile
import threading
import unittest
import unittest.mock as mock

HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location("growth_dashboard_server",
                                               os.path.join(HERE, "server.py"))
server = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(server)
db, report, investor = server.db, server.report, server.investor

TODAY = dt.date(2026, 12, 9)      # windows end on the last full UTC day, 2026-12-08
SECRET = "ghp_SECRETTOKEN1234567890"
# A Tailnet name the tests configure explicitly; nothing is allowed beyond loopback by default.
EXTRA_HOST = "analytics.example.tail"
HUB_HASHES = ("a1b2c3d4e5f60718", "0123456789abcdef", "fedcba9876543210", "1111222233334444")
REDPILL_HUB = "2222333344445555"
STAR_HASH = "f" * 32
PLANTED_HEX = "deadbeefdeadbeefdeadbeef"
PLANTED_IP = "203.0.113.7"
PLANTED_IP6 = "2001:db8:85a3:0:0:8a2e:370:7334"
XSS = "<script>alert(1)</script>"


def seed(path):
    """A store with two comparable 30-day periods ending on the last full day
    (2026-11-09..12-08 vs 2026-10-10..11-08), internal-channel rows, hubs for retention,
    and planted strings that must never leave the server."""
    c = db.open_db(path)
    up = lambda t, r: db.upsert(c, t, r)  # noqa: E731
    for day, pv, sess in (("2026-12-01", 150, 60), ("2026-11-01", 100, 40)):
        up("wae_site_totals_daily", {"day": day, "event": "pageview", "events_count": pv,
                                     "unique_sessions": sess, "engaged_ms_sum": 0})
        up("wae_site_totals_daily", {"day": day, "event": "*", "events_count": pv,
                                     "unique_sessions": sess, "engaged_ms_sum": 0})
    up("wae_site_totals_daily", {"day": "2026-12-01", "event": "download", "events_count": 12,
                                 "unique_sessions": 12, "engaged_ms_sum": 0})
    base = {"path": "/", "target": "", "referrer_host": "", "utm_source": "",
            "utm_campaign": "", "os": "macos", "country": "US", "engaged_ms_sum": 0}
    up("wae_site_daily", dict(base, day="2026-12-01", event="pageview",
                              referrer_host="news.ycombinator.com", events_count=90,
                              unique_sessions=40))
    up("wae_site_daily", dict(base, day="2026-12-01", event="pageview",
                              referrer_host=PLANTED_IP, events_count=5, unique_sessions=5))
    up("wae_site_daily", dict(base, day="2026-12-01", event="pageview",
                              referrer_host=PLANTED_IP6, events_count=4, unique_sessions=4))
    up("wae_site_daily", dict(base, day="2026-12-01", event="pageview", utm_source=SECRET,
                              events_count=3, unique_sessions=3))
    up("wae_site_daily", dict(base, day="2026-12-01", event="click",
                              target="cta-" + PLANTED_HEX, events_count=7, unique_sessions=7))
    up("wae_site_daily", dict(base, day="2026-12-01", event="copy", target="install-command",
                              events_count=5, unique_sessions=5))
    for q, clicks in ((XSS, 3), ("pill dev", 9)):
        up("search_daily", {"day": "2026-12-02", "engine": "gsc", "query": q, "clicks": clicks,
                            "impressions": 20})
    rel = {"os": "macos", "arch": "arm64", "format": "dmg", "country": "US", "bytes_sum": 0}
    for day, kind, chan, ver, ua, n in (
            ("2026-12-01", "artifact_download", "stable", "0.3.0", "browser", 30),
            ("2026-12-01", "artifact_download", "redpill", "0.3.1-redpill.2", "curl", 20),
            ("2026-11-01", "artifact_download", "stable", "0.2.0", "brew", 20),
            ("2026-12-08", "channel_check", "stable", "0.3.0", "0.3.0", 40),
            ("2026-12-08", "channel_check", "stable", "0.3.0", "hub", 5),
            ("2026-12-08", "channel_check", "redpill", "0.3.1-redpill.2", "0.3.1-redpill.2", 3)):
        # `n` people in seven requests each: a figure that counts requests shows. No day here
        # has its unique downloads counted: their sum per file stands in.
        up("wae_releases_daily", dict(rel, day=day, kind=kind, channel=chan, version=ver,
                                      ua_version=ua, events_count=7 * n, unique_day_hashes=n))
    for day, n in (("2026-12-02", 6), ("2026-11-02", 3)):      # avg daily 0.2 vs 0.1
        up("wae_releases_fleet_periods", {"period_kind": "day", "period_key": day,
                                          "channel": "stable", "unique_hubs": n,
                                          "period_start": day, "period_end": day,
                                          "updated_at": "2026-12-09T03:15:00Z"})
    for key, start, end, chan, n in (("2026-12", "2026-12-01", "2026-12-31", "stable", 12),
                                     ("2026-12", "2026-12-01", "2026-12-31", "redpill", 5),
                                     ("2026-11", "2026-11-01", "2026-11-30", "stable", 10)):
        up("wae_releases_fleet_periods", {"period_kind": "month", "period_key": key,
                                          "channel": chan, "unique_hubs": n,
                                          "period_start": start, "period_end": end,
                                          "updated_at": "2026-12-09T03:15:00Z"})
    for chan, n in (("stable", 12), ("redpill", 5)):      # the open month through 12-08
        up("wae_releases_fleet_periods", {"period_kind": "month_to", "period_key": "2026-12-08",
                                          "channel": chan, "unique_hubs": n,
                                          "period_start": "2026-12-01",
                                          "period_end": "2026-12-08",
                                          "updated_at": "2026-12-09T03:15:00Z"})
    h0, h1, h2, h3 = HUB_HASHES
    # h0 is the left-censored first relay day; h1 kept at D30, h2 not, h3 kept (late).
    db.record_relay_activity(c, [("2026-08-01", h0), ("2026-09-01", h1), ("2026-10-01", h1),
                                 ("2026-09-15", h2), ("2026-09-16", h2), ("2026-10-20", h3),
                                 ("2026-11-19", h3), ("2026-12-05", h3)])
    for day, stars in (("2026-11-01", 10), ("2026-12-08", 25)):
        up("gh_repo_daily", {"day": day, "repo": "pill-tech/pill", "stars": stars, "forks": 1,
                             "watchers": stars, "open_issues": 0, "subscribers": 2})
    up("gh_stargazers", {"repo": "pill-tech/pill", "login_hash": STAR_HASH,
                         "starred_at": "2026-12-05T00:00:00Z", "day": "2026-12-05"})
    # This morning's snapshot: WAE through 2026-12-08 is complete, 2026-12-09 is partial.
    db.start_run(c, "20261209T031500Z-aaaaaa", "2026-12-09T03:15:00+00:00")
    db.finish_run(c, "20261209T031500Z-aaaaaa", "2026-12-09T03:16:00+00:00",
                  ["github", "wae", "r2_archive"], {"bing": "not configured"},
                  {"gsc": f"HTTP 401 token {SECRET} from {PLANTED_IP}"})
    c.commit()
    c.close()


def count_downloads(c, day, people):
    """A day's unique downloads as wae._sync_downloads stores them, all on `stable`: `people`
    is {segment: how many}."""
    for channel in ("stable", db.EVERY_CHANNEL):
        for segment, n in people.items():
            db.upsert(c, "wae_downloads_daily", {"day": day, "channel": channel,
                                                 "segment": segment, "unique_downloads": n})


def x_snapshots(path, first="2026-11-01", last="2026-12-08", today="2026-12-09"):
    """The X account as the daily routine reads it: each morning the day before, whole, and on
    `today` its counts and what the day has so far. Nobody read 2026-11-20. From 1,000 on the
    first day, 7 followers, 10 impressions and a post more a day; three days had a promotion."""
    c = db.open_db(path)
    for i, day in enumerate(db.day_list(dt.date.fromisoformat(first), dt.date.fromisoformat(last))):
        read = dt.date.fromisoformat(day) + dt.timedelta(days=1)
        row = {"day": day, "followers": 1000 + 7 * i, "following": 3, "posts_total": 40 + i,
               "impressions": 200 + 10 * i, "profile_visits": 6, "engagements": 20, "likes": 8,
               "replies": 3, "reposts": 2, "bookmarks": 4, "new_follows": 7}
        if day in ("2026-12-01", "2026-12-02", "2026-12-03"):
            row["promoted_impressions"] = 11000
        if day != "2026-11-20":
            put_x(c, row, f"{read}T06:05:00Z")
    if today:
        put_x(c, {"day": today, "followers": 1264, "following": 3, "posts_total": 79,
                  "impressions": 44, "likes": 1}, f"{today}T06:05:00Z")
    c.commit()
    c.close()


def x_first_read(path, days=("2026-12-07", "2026-12-08"), today="2026-12-09"):
    """The X account's first read, on `today`: what its Content panel has for the days before, and
    the account's counts, which X gives only as they are now."""
    c = db.open_db(path)
    for i, day in enumerate(days):
        put_x(c, {"day": day, "impressions": 90 + 40 * i, "profile_visits": 4 + i, "engagements": 12 + i,
                  "likes": 5, "replies": 2 + i, "reposts": 1, "bookmarks": 1, "new_follows": 3,
                  "promoted_impressions": 0}, f"{today}T06:05:00Z")
    put_x(c, {"day": today, "followers": 31, "following": 0, "posts_total": 9},
          f"{today}T06:05:00Z")
    c.commit()
    c.close()


def put_x(c, row, at):
    server.cli.sources.store_x(c, server.cli.sources.parse_x(json.dumps(
        {"captured_at": at, "source_panel": "Content", "rows": [row]}),
        dt.datetime(2026, 12, 31, tzinfo=dt.timezone.utc)))


def app_stores(path, gap=None):
    """What the app stores counted: the App Store every day through the last full one, from
    2026-11-01 (3 a day, 5 from December, with redownloads and updates); Google Play two days
    behind it; F-Droid, whose count holds updates too, over the last two weeks. With `gap`, Google
    Play reaches as far as the App Store, but was not read on that one day."""
    c = db.open_db(path)

    def put(store, first, last, **figures):
        for day in db.day_list(first, last):
            for metric, value in figures.items():
                db.upsert(c, "store_daily", {"day": day, "store": store, "metric": metric,
                                             "value": value})
    put("app_store", "2026-10-01", "2026-11-30", first_downloads=3, redownloads=1, updates=0)
    put("app_store", "2026-12-01", "2026-12-08", first_downloads=5, redownloads=1, updates=20)
    put("google_play", "2026-10-01", "2026-12-08" if gap else "2026-12-06", first_downloads=2,
        updates=4, uninstalls=1)
    if gap:
        c.execute("DELETE FROM store_daily WHERE store = 'google_play' AND day = ?", (gap,))
    put("fdroid", "2026-11-25", "2026-12-08", unsplit_downloads=11)
    c.commit()
    c.close()


def star_today(path, total=28, new=3, day="2026-12-09", repo="pill-tech/pill"):
    """What Sync now stores for GitHub: the day's star count and who starred that day."""
    c = db.open_db(path)
    db.upsert(c, "gh_repo_daily", {"day": day, "repo": repo, "stars": total, "forks": 1,
                                   "watchers": total, "open_issues": 0, "subscribers": 2})
    for i in range(new):
        db.upsert(c, "gh_stargazers", {"repo": repo, "login_hash": f"{day}{i}".ljust(32, "e"),
                                       "starred_at": f"{day}T15:3{i}:00Z", "day": day})
    c.commit()
    c.close()


def today_so_far(path, day="2026-12-09"):
    """What a sync part way through `day` stores: some of the day's visits, one install
    copy, two people's downloads, one active hub and three stars."""
    star_today(path, day=day)
    c = db.open_db(path)
    for event, n, sessions in (("pageview", 30, 12), ("*", 33, 14), ("download", 2, 2)):
        db.upsert(c, "wae_site_totals_daily", {"day": day, "event": event, "events_count": n,
                                               "unique_sessions": sessions, "engaged_ms_sum": 0})
    site = {"day": day, "path": "/", "referrer_host": "", "utm_source": "", "utm_campaign": "",
            "os": "macos", "country": "US", "engaged_ms_sum": 0}
    db.upsert(c, "wae_site_daily", dict(site, event="pageview", target="", events_count=30,
                                        referrer_host="t.co", unique_sessions=12))
    db.upsert(c, "wae_site_daily", dict(site, event="copy", target="install-command",
                                        events_count=1, unique_sessions=1))
    db.upsert(c, "wae_releases_daily", {
        "day": day, "kind": "artifact_download", "channel": "stable", "version": "0.3.0",
        "os": "macos", "arch": "arm64", "format": "dmg", "ua_version": "browser",
        "country": "US", "events_count": 11, "unique_day_hashes": 5, "bytes_sum": 0})
    count_downloads(c, day, dict.fromkeys(("all", "os:macos", "arch:aarch64", "format:dmg",
                                           "version:0.3.0"), 2))
    db.upsert(c, "wae_releases_fleet_periods", {
        "period_kind": "day", "period_key": day, "channel": "stable", "unique_hubs": 4,
        "period_start": day, "period_end": day, "updated_at": day})
    db.record_relay_activity(c, [(day, HUB_HASHES[3])])
    c.commit()
    c.close()


NEW_YEAR = dt.date(2027, 1, 1)
LAUNCH_ENV = {"PILL_GROWTH_SINCE": "2026-12-25"}


def rollover(path):
    """New Year's Day, a week after the launch on 2026-12-25, synced at 03:15 UTC. The update
    checker's hash is new each month: December confirmed 32 hubs (5 of them on its last day) and
    January 3 so far; 4 and 1 more on `redpill`. 14 remote hubs in all, 9 of them in the last 7
    days and 2 today; one more is a dogfood hub, and one was last seen before the launch."""
    c = db.open_db(path)
    week = db.day_list("2026-12-25", "2026-12-31")
    days = week + ["2027-01-01"]
    for i, day in enumerate(days):
        last = day == "2027-01-01"
        views = 24 if last else 260 - 20 * i
        for event, n, people in (("pageview", views, views // 3), ("*", views + 30, views // 3),
                                 ("download", views // 10, views // 12)):
            db.upsert(c, "wae_site_totals_daily", {"day": day, "event": event, "events_count": n,
                                                   "unique_sessions": people, "engaged_ms_sum": 0})
        site = {"day": day, "path": "/", "target": "", "referrer_host": "", "utm_source": "",
                "utm_campaign": "", "os": "macos", "country": "US", "engaged_ms_sum": 0}
        db.upsert(c, "wae_site_daily", dict(site, event="pageview", referrer_host="t.co",
                                            utm_source="x", events_count=views,
                                            unique_sessions=views // 3))
        db.upsert(c, "wae_site_daily", dict(site, event="copy", target="install-command",
                                            events_count=2, unique_sessions=2))
        people = 3 if last else 34 - 3 * i
        db.upsert(c, "wae_releases_daily", {
            "day": day, "kind": "artifact_download", "channel": "stable", "version": "1.0.0",
            "os": "linux", "arch": "x86_64", "format": "deb", "ua_version": "browser",
            "country": "US", "events_count": 4 * people, "unique_day_hashes": people,
            "bytes_sum": 0})
        count_downloads(c, day, {"all": people, "os:linux": people - 1, "os:macos": 2,
                                 "arch:x86_64": people - 1, "arch:aarch64": 2,
                                 "format:deb": people - 1, "format:dmg": 2, "version:1.0.0": people})
        for version, n in (("1.0.1", 3 if last else 2 + i // 3), ("1.0.0", 0 if last else 3)):
            if n:
                db.upsert(c, "wae_releases_daily", {
                    "day": day, "kind": "channel_check", "channel": "stable", "version": "",
                    "os": "", "arch": "", "format": "json", "ua_version": version, "country": "US",
                    "events_count": 4 * n, "unique_day_hashes": n, "bytes_sum": 0})
        star_rows = 2 if last else 9 - i
        for j in range(star_rows):
            db.upsert(c, "gh_stargazers", {"repo": "pill-tech/pill", "day": day,
                                           "login_hash": f"{day}{j}".ljust(32, "e"),
                                           "starred_at": f"{day}T01:0{j}:00Z"})
        db.upsert(c, "gh_repo_daily", {"day": day, "repo": "pill-tech/pill", "forks": 4,
                                       "stars": 100 + sum(9 - k for k in range(min(i, 6) + 1))
                                       + (2 if last else 0), "watchers": 9, "open_issues": 1,
                                       "subscribers": 3})
        if not last:
            db.upsert(c, "store_daily", {"day": day, "store": "app_store",
                                         "metric": "first_downloads", "value": 12 - i})
    hubs = {"2026-12-25": 11, "2026-12-26": 9, "2026-12-27": 8, "2026-12-28": 8,
            "2026-12-29": 7, "2026-12-30": 6, "2026-12-31": 5, "2027-01-01": 3}
    fleet = [("day", d, d, d, "stable", n) for d, n in hubs.items()]
    fleet += [("day", d, d, d, "redpill", 1) for d in hubs]
    fleet += [("week", "2026-W52", "2026-12-21", "2026-12-27", "stable", 21),
              ("week", "2026-W53", "2026-12-28", "2027-01-03", "stable", 15),
              ("week_to", "2026-12-31", "2026-12-28", "2026-12-31", "stable", 14),
              ("month", "2026-12", "2026-12-01", "2026-12-31", "stable", 32),
              ("month", "2026-12", "2026-12-01", "2026-12-31", "redpill", 4),
              ("month_to", "2026-12-31", "2026-12-01", "2026-12-31", "stable", 32),
              ("month", "2027-01", "2027-01-01", "2027-01-31", "stable", 3),
              ("month", "2027-01", "2027-01-01", "2027-01-31", "redpill", 1),
              ("month_to", "2027-01-01", "2027-01-01", "2027-01-01", "stable", 3),
              ("month_to", "2027-01-01", "2027-01-01", "2027-01-01", "redpill", 1)]
    for kind, key, start, end, chan, n in fleet:
        db.upsert(c, "wae_releases_fleet_periods", {
            "period_kind": kind, "period_key": key, "channel": chan, "unique_hubs": n,
            "period_start": start, "period_end": end, "updated_at": "2027-01-01T03:15:00Z"})
    hub = lambda j: f"{j:x}".rjust(2, "0") * 8  # noqa: E731
    # 0-4 on launch day alone; 5-13 on 29 December, 5 and 6 today too.
    db.record_relay_activity(
        c, [("2026-12-25", hub(j), "stable") for j in range(5)]
        + [("2026-12-29", hub(j), "stable") for j in range(5, 14)]
        + [("2027-01-01", hub(j), "stable") for j in (5, 6)]
        + [("2026-12-30", hub(40), "redpill"), ("2026-12-20", hub(41), "stable")])
    db.start_run(c, "20270101T031500Z-aaaaaa", "2027-01-01T03:15:00+00:00")
    db.finish_run(c, "20270101T031500Z-aaaaaa", "2027-01-01T03:16:00+00:00",
                  ["github", "wae", "r2_archive"], {}, {})
    c.commit()
    c.close()


def before_the_first_sync(path):
    """New Year's Day again, before the year's first sync: December is stored, January is not."""
    rollover(path)
    c = db.open_db(path)
    for table, col in (("wae_releases_fleet_periods", "period_start"), ("wae_releases_daily", "day"),
                       ("relay_active_days", "day")):
        c.execute(f"DELETE FROM {table} WHERE {col} >= '2027-01-01'")
    c.execute("UPDATE runs SET started_at = '2026-12-31T20:00:00+00:00'")
    c.commit()
    c.close()


LAST_DAY = dt.date(2026, 12, 31)


def half_read(path):
    """That store on LAST_DAY, where the hubs of each day were read but not the month's, and nothing
    of the relay ever was."""
    before_the_first_sync(path)
    c = db.open_db(path)
    c.execute("DELETE FROM wae_releases_fleet_periods WHERE period_kind IN ('month', 'month_to')")
    for table in ("relay_active_days", "relay_cohorts", "wae_relay_daily"):
        c.execute(f"DELETE FROM {table}")
    c.commit()
    c.close()


CATCHING_UP, ACROSS = dt.date(2027, 1, 6), dt.date(2027, 2, 12)


def across_months(path, today):
    """The same store later on, synced at 03:15 UTC on `today`, CATCHING_UP or ACROSS. Since 4
    January the update checker has a hash that outlives the month: a hub every 20 hours checks for
    the first time, one in three of them to this day and the rest for 3 to 11 days, and every eighth
    is on `redpill`."""
    rollover(path)
    c = db.open_db(path)
    first = dt.date(2027, 1, 4)
    seen = {}                       # day -> {hub: channel}
    for i in range((today - first).days * 24 // 20 + 1):
        start = first + dt.timedelta(hours=20 * i)
        for n in range((today - start).days + 1 if i % 3 == 0 else 3 + i % 5 * 2):
            day = (start + dt.timedelta(days=n)).isoformat()
            if day <= today.isoformat():
                seen.setdefault(day, {})[f"{i + 1:04x}" * 4] = "redpill" if i % 8 == 5 else "stable"
    for day, hubs in seen.items():
        db.replace_fleet_day(c, day, hubs.items())
    db.recompute_fleet_cohorts(c)
    db.purge_stale_fleet_cohorts(c, today)
    days = db.day_list("2027-01-01", today)
    periods = [("day", d, d, d, [d]) for d in days[1:]]
    for month in sorted({d[:7] for d in days}):
        own = [d for d in days if d[:7] == month]
        periods.append(("month", month, own[0],
                        report._month_end(dt.date.fromisoformat(own[0])).isoformat(), own))
        periods += [("month_to", d, own[0], d, [x for x in own if x <= d]) for d in own[-2:]]
    for kind, key, start, end, own in periods:
        for chan, more in (("stable", 3), ("redpill", 1)):
            # New Year's hubs, from before that hash: 3 and 1 more in January, on its first days too.
            early = more if own[0] < "2027-01-04" else 0
            db.upsert(c, "wae_releases_fleet_periods", {
                "period_kind": kind, "period_key": key, "channel": chan, "period_start": start,
                "period_end": end, "updated_at": f"{today}T03:15:00Z", "unique_hubs": early + len(
                    {h for d in own for h, ch in seen.get(d, {}).items() if ch == chan})})
    for i, day in enumerate(days[1:]):
        for event, n in (("pageview", 180 + 7 * (i % 5)), ("*", 220 + 7 * (i % 5)), ("download", 12)):
            db.upsert(c, "wae_site_totals_daily", {
                "day": day, "event": event, "events_count": n, "unique_sessions": n // 3,
                "engaged_ms_sum": 0})
        db.upsert(c, "wae_releases_daily", {
            "day": day, "kind": "channel_check", "channel": "stable", "version": "", "os": "",
            "arch": "", "format": "json", "ua_version": "1.0.1", "country": "US",
            "events_count": 4, "unique_day_hashes": 3, "bytes_sum": 0})
        count_downloads(c, day, {"all": 14 + i % 4, "os:macos": 14 + i % 4})
    for i, day in enumerate(days[:-1]):             # the App Store reports a day later
        db.upsert(c, "store_daily", {"day": day, "store": "app_store", "metric": "first_downloads",
                                     "value": 6 + i % 5})
    db.start_run(c, "later", f"{today}T03:15:00+00:00")
    db.finish_run(c, "later", f"{today}T03:16:00+00:00", ["github", "wae", "r2_archive"], {}, {})
    c.commit()
    c.close()


# January's last day, and the day after it: neither has been synced yet, nor was the 31st ever.
CLOSING, UNCLOSED = dt.date(2027, 1, 31), dt.date(2027, 2, 1)


def still_open(path):
    """The store of CLOSING and UNCLOSED, last synced on 30 January: 31 hubs in January so far, one
    fewer than in December, which is over and so still leads."""
    across_months(path, dt.date(2027, 1, 30))


def file_state(path):
    with open(path, "rb") as f:
        digest = hashlib.sha256(f.read()).hexdigest()
    st = os.stat(path)
    return digest, st.st_size, st.st_mtime_ns


def wal_frames(path):
    """Bytes in the store's -wal. A mode=ro reader of a WAL store may create empty -wal and
    -shm files (it cannot remove them on close), but it never writes a frame."""
    return os.path.getsize(path + "-wal") if os.path.exists(path + "-wal") else 0


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.path = os.path.join(self.tmp, "growth.sqlite3")

    def cfg(self, **kw):
        kw.setdefault("db_path", self.path)
        kw.setdefault("env", {"GITHUB_TOKEN": SECRET})
        kw.setdefault("today", TODAY)
        kw.setdefault("r2_probe", lambda: True)
        return server.Config(**kw)

    @contextlib.contextmanager
    def serve(self, cfg=None):
        cfg = cfg or self.cfg()
        srv = server.make_server(cfg, "127.0.0.1", 0)
        cfg.port = srv.server_address[1]
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        try:
            yield cfg, srv.server_address[1]
        finally:
            srv.shutdown()
            srv.server_close()

    def req(self, port, method, path, body=None, headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=30)
        try:
            conn.request(method, path, body=body, headers=headers or {})
            r = conn.getresponse()
            data = r.read()
            return r.status, {k.lower(): v for k, v in r.getheaders()}, data
        finally:
            conn.close()

    def get_json(self, port, path, headers=None):
        status, h, body = self.req(port, "GET", path, headers=headers)
        return status, h, json.loads(body.decode())


# --- static files & headers ------------------------------------------------------------------

class TestStatic(Base):
    def test_index_and_assets_with_security_headers(self):
        with self.serve() as (_cfg, port):
            status, h, body = self.req(port, "GET", "/")
            self.assertEqual(status, 200)
            self.assertEqual(h["content-type"], "text/html; charset=utf-8")
            self.assertIn(b"Investor report", body)
            self.assertEqual(h["x-content-type-options"], "nosniff")
            self.assertEqual(h["x-frame-options"], "DENY")
            self.assertEqual(h["referrer-policy"], "no-referrer")
            csp = h["content-security-policy"]
            for part in ("default-src 'self'", "script-src 'self'",
                         "style-src 'self' 'unsafe-inline'", "img-src 'self' data:",
                         "connect-src 'self'", "frame-ancestors 'none'"):
                self.assertIn(part, csp)
            self.assertNotIn("set-cookie", h)
            for path, ctype in (("/static/app.css", "text/css; charset=utf-8"),
                                ("/static/app.js", "text/javascript; charset=utf-8"),
                                ("/static/theme.js", "text/javascript; charset=utf-8"),
                                ("/static/fonts/InstrumentSans-latin.woff2", "font/woff2"),
                                ("/static/fonts/JetBrainsMono-latin.woff2", "font/woff2"),
                                ("/static/img/pill-dev-wordmark-on-dark.svg", "image/svg+xml"),
                                ("/favicon.ico", "image/svg+xml")):
                status, h, _ = self.req(port, "GET", path)
                self.assertEqual((status, h["content-type"]), (200, ctype), path)
                self.assertEqual(h["x-content-type-options"], "nosniff")
            status, h, body = self.req(port, "HEAD", "/")
            self.assertEqual((status, body), (200, b""))

    def test_path_traversal_is_rejected(self):
        with self.serve() as (_cfg, port):
            for path in ("/static/../server.py", "/static/%2e%2e/server.py",
                         "/static/..%2fserver.py", "/static/./app.js", "/static//app.js",
                         "/static/fonts/..%5c..%5cserver.py", "/static/app.js%00.css",
                         "/../server.py", "/static/", "/static/nope.js", "/server.py",
                         "/static/test_dashboard.py", "/%2e%2e/%2e%2e/etc/passwd"):
                status, _h, body = self.req(port, "GET", path)
                self.assertIn(status, (400, 404), path)
                self.assertNotIn(b"ThreadingMixIn", body, path)
                self.assertNotIn(b"root:", body, path)

    def test_no_external_requests_or_html_sinks_in_the_spa(self):
        static = os.path.join(HERE, "static")
        for name in ("index.html", "app.css", "app.js", "theme.js"):
            with open(os.path.join(static, name), encoding="utf-8") as f:
                text = f.read()
            # Only the SVG namespace URI, which is an identifier, not a fetch.
            text = text.replace("http://www.w3.org/2000/svg", "")
            self.assertNotRegex(text, r"https?://", name)
            self.assertNotIn("googleapis", text)
            self.assertNotIn("@import", text)
            self.assertNotIn("document.cookie", text)
        with open(os.path.join(static, "app.js"), encoding="utf-8") as f:
            js = f.read()
        for sink in ("innerHTML", "outerHTML", "insertAdjacentHTML", "document.write", "eval(",
                     "new Function"):
            self.assertNotIn(sink, js)
        with open(os.path.join(static, "index.html"), encoding="utf-8") as f:
            html_doc = f.read()
        self.assertNotRegex(html_doc, r"<script>(?!\s*</script>)")  # no inline script (CSP)
        self.assertNotRegex(html_doc, r"\son[a-z]+=")                 # no inline handlers

    def test_host_header_allowlist_blocks_dns_rebinding(self):
        with self.serve(self.cfg(allowed_hosts=[EXTRA_HOST])) as (_cfg, port):
            for host, want in (("evil.example", 421), (f"evil.example:{port}", 421),
                               ("127.0.0.1:1", 421), (EXTRA_HOST, 200),
                               (EXTRA_HOST.upper(), 200), (f"{EXTRA_HOST}:443", 200),
                               (f"localhost:{port}", 200), (f"127.0.0.1:{port}", 200),
                               (f"[::1]:{port}", 200), (f"user@{EXTRA_HOST}", 421),
                               ("dashboard.tail", 421)):
                status, _h, _b = self.req(port, "GET", "/healthz", headers={"Host": host})
                self.assertEqual(status, want, host)

    def test_no_tailnet_host_allowed_by_default(self):
        # Out of the box only loopback answers: a Tailnet name must be configured.
        self.assertEqual(server.DEFAULT_ALLOWED_HOSTS, ())
        with self.serve() as (_cfg, port):
            for host, want in ((EXTRA_HOST, 421), ("growth.example.tail", 421), ("dashboard.tail", 421),
                               (f"localhost:{port}", 200), (f"127.0.0.1:{port}", 200),
                               (f"[::1]:{port}", 200)):
                status, _h, _b = self.req(port, "GET", "/healthz", headers={"Host": host})
                self.assertEqual(status, want, host)

    def test_main_reads_allow_host_flags_and_env(self):
        seen = {}

        class Stub:
            def serve_forever(self):
                raise KeyboardInterrupt

            def server_close(self):
                pass

        def fake_make_server(cfg, host, port):
            seen.update(cfg=cfg, host=host, port=port)
            return Stub()

        env = dict(os.environ, PILL_GROWTH_DASHBOARD_HOSTS=f" {EXTRA_HOST} ,, dashboard.tail ")
        with mock.patch.object(server, "make_server", fake_make_server), \
                mock.patch.dict(os.environ, env, clear=True), mock.patch("sys.stderr"):
            self.assertEqual(server.main(["--db", self.path, "--allow-host", "Other.Example.Tail"]),
                             0)
        cfg = seen["cfg"]
        for host in (EXTRA_HOST, "dashboard.tail", "other.example.tail"):
            self.assertTrue(cfg.host_allowed(host), host)
        self.assertFalse(cfg.host_allowed("growth.example.tail"))
        self.assertFalse(cfg.host_allowed("evil.example"))
        env.pop("PILL_GROWTH_DASHBOARD_HOSTS")
        with mock.patch.object(server, "make_server", fake_make_server), \
                mock.patch.dict(os.environ, env, clear=True), mock.patch("sys.stderr"):
            server.main(["--db", self.path])
        self.assertFalse(seen["cfg"].host_allowed(EXTRA_HOST))
        self.assertTrue(seen["cfg"].host_allowed(f"127.0.0.1:{server.DEFAULT_PORT}"))

    def test_other_methods_refused(self):
        with self.serve() as (_cfg, port):
            for m in ("PUT", "DELETE", "PATCH", "OPTIONS"):
                status, _h, _b = self.req(port, m, "/api/sync")
                self.assertEqual(status, 405, m)
            status, h, _b = self.req(port, "GET", "/api/sync")
            self.assertEqual((status, h["allow"]), (405, "POST"))


# --- healthz -----------------------------------------------------------------------------------

class TestHealthz(Base):
    def test_missing_db_is_not_created(self):
        with self.serve() as (_cfg, port):
            status, h, body = self.get_json(port, "/healthz")
        self.assertEqual(status, 200)
        self.assertEqual(h["cache-control"], "no-store")
        self.assertEqual(body, {"ok": True, "db_exists": False, "db_days": 0,
                                "earliest_day": None, "latest_day": None, "last_run_at": None,
                                "last_run_ok": None, "r2_last_sync": None,
                                "r2_configured": True})
        self.assertFalse(os.path.exists(self.path))

    def test_empty_db(self):
        db.open_db(self.path).close()
        body = server.healthz(self.cfg(r2_probe=lambda: False))
        self.assertTrue(body["db_exists"])
        self.assertEqual((body["db_days"], body["last_run_ok"], body["r2_configured"]),
                         (0, None, False))

    def test_populated_db(self):
        seed(self.path)
        body = server.healthz(self.cfg())
        self.assertEqual(body["earliest_day"], "2026-08-01")
        self.assertEqual(body["latest_day"], "2026-12-08")
        self.assertGreater(body["db_days"], 5)
        self.assertEqual(body["last_run_at"], "2026-12-09T03:16:00+00:00")
        self.assertFalse(body["last_run_ok"])            # gsc failed in that run
        self.assertEqual(body["r2_last_sync"], "2026-12-09T03:16:00+00:00")
        self.assertNotIn(SECRET, json.dumps(body))

    def test_no_r2_flag(self):
        cfg = self.cfg(no_r2=True, r2_probe=lambda: self.fail("probed"))
        self.assertFalse(cfg.r2_configured())


# --- overview -----------------------------------------------------------------------------------

class TestOverview(Base):
    def setUp(self):
        super().setUp()
        seed(self.path)

    def test_windows_scopes_and_deltas(self):
        cfg = self.cfg()
        for days, span in (("7", 7), ("30", 30), ("90", 90), ("365", 365), ("all", 130)):
            for scope in ("public", "all"):
                o = server.overview(cfg, days, scope)
                self.assertEqual(o["window"]["end"], "2026-12-08")
                self.assertEqual((o["through_day"], o["today"]), ("2026-12-08", "2026-12-09"))
                self.assertEqual(o["window"]["days"], span, days)
                self.assertEqual(o["previous_window"]["days"], span)
                start = dt.date.fromisoformat(o["window"]["start"])
                pend = dt.date.fromisoformat(o["previous_window"]["end"])
                self.assertEqual(pend, start - dt.timedelta(days=1))
                self.assertEqual(len(o["kpis"]), 9)
                self.assertEqual([f["stage"] for f in o["funnel"]],
                                 ["Discovery", "Website", "Intent", "Downloads", "Active fleet",
                                  "Remote"])
        self.assertEqual(server.overview(cfg, "all", "public")["window"]["start"], "2026-08-01")
        o = server.overview(cfg, "30", "public")
        k = {x["key"]: x for x in o["kpis"]}
        self.assertEqual((k["pageviews"]["current"], k["pageviews"]["previous"],
                          k["pageviews"]["delta_pct"]), (150, 100, 50.0))
        self.assertEqual(k["visitor_days"]["delta_pct"], 50.0)
        self.assertEqual((k["downloads"]["current"], k["downloads"]["delta_pct"]), (30, 50.0))
        self.assertEqual(k["intent"]["current"], 5 + 12)
        f = k["fleet_mau"]
        self.assertEqual((f["current"], f["previous"], f["delta_pct"], f["mau_period"]),
                         (12, None, None, "2026-12"))
        self.assertEqual((f["dau_avg"], f["dau_avg_previous"], f["dau_avg_delta_pct"]),
                         (0.2, 0.1, 100.0))
        self.assertEqual((k["stars"]["current"], k["stars"]["gained"]), (25, 1))
        d30 = k["hub_d30"]
        self.assertEqual((d30["kind"], d30["current"], d30["previous"]), ("pct", 0.6667, 0.5))
        self.assertEqual((d30["delta_pp"], d30["delta_pct"]), (16.7, None))
        self.assertEqual(o["metrics"]["relay"]["retention"]["excluded_initial_day"], "2026-08-01")
        every = {x["key"]: x for x in server.overview(cfg, "30", "all")["kpis"]}
        self.assertEqual(every["downloads"]["current"], 50)   # redpill curl download counted
        self.assertEqual(every["fleet_mau"]["current"], 17)

    def test_todays_synced_stars_show_while_the_window_ends_yesterday(self):
        cfg = self.cfg()
        before = {d: server.overview(cfg, d, "public") for d in server.WINDOWS}
        star_today(self.path)                                    # Sync now, on 2026-12-09
        for days, old in before.items():
            o = server.overview(cfg, days, "public")
            k = {x["key"]: x for x in o["kpis"]}["stars"]
            was = {x["key"]: x for x in old["kpis"]}["stars"]
            # The headline is the count just synced; today's stars are named apart.
            self.assertEqual((was["current"], k["current"]), (25, 28), days)
            self.assertEqual((k["gained"], k["gained_live"], k["live_from"]),
                             (1, 3, "2026-12-09"), days)
            self.assertEqual(o["github_live"], {
                "from_day": "2026-12-09", "stars_total": 28, "new_stars": 3,
                "repos": {"pill-tech/pill": 28}})
            # Everything else, the change included, still ends on the last full day.
            self.assertEqual((o["today"], o["through_day"]), ("2026-12-09", "2026-12-08"))
            self.assertEqual(o["window"], old["window"])
            for f in ("compared", "previous", "delta_pct"):
                self.assertEqual(k[f], was[f], (days, f))
            self.assertEqual([x for x in o["kpis"] if x["key"] != "stars"],
                             [x for x in old["kpis"] if x["key"] != "stars"])
            self.assertEqual(o["metrics"], old["metrics"])
            self.assertEqual(o["funnel"], old["funnel"])
        k = {x["key"]: x for x in server.overview(cfg, "30", "public")["kpis"]}["stars"]
        self.assertEqual((k["compared"], k["previous"], k["delta_pct"]), (25, 10, 150.0))

    def test_first_stars_today_are_no_change_against_an_earlier_window(self):
        """The launch-day case: 0 stars through yesterday, 3 today."""
        path = os.path.join(self.tmp, "launch.sqlite3")
        for i in range(1, 80):
            star_today(path, total=0, new=0, day=(TODAY - dt.timedelta(days=i)).isoformat())
        star_today(path, total=3, new=3)
        o = server.overview(self.cfg(db_path=path), "30", "public")
        k = {x["key"]: x for x in o["kpis"]}["stars"]
        self.assertEqual((k["current"], k["compared"], k["previous"], k["delta_pct"]),
                         (3, 0, 0, None))
        self.assertEqual((k["gained"], k["gained_live"]), (0, 3))

    def test_stars_since_the_last_full_day_when_it_is_older_than_yesterday(self):
        """Past midnight UTC, before the daily snapshot: yesterday's stars are not today's."""
        star_today(self.path)
        o = server.overview(self.cfg(today=dt.date(2026, 12, 10)), "30", "public")
        k = {x["key"]: x for x in o["kpis"]}["stars"]
        self.assertEqual((o["today"], o["through_day"]), ("2026-12-10", "2026-12-08"))
        self.assertEqual((k["current"], k["gained_live"], k["live_from"]), (28, 3, "2026-12-09"))

    def test_spa_names_todays_stars(self):
        with open(os.path.join(server.STATIC_DIR, "app.js"), encoding="utf-8") as f:
            js = f.read()
        self.assertIn('signed(k.gained, 0, "") + " in window", liveStars(k.gained_live, k.live_from)', js)
        self.assertIn('from === state.data.today ? " today" : " since " + shortDay(from)', js)
        self.assertIn("k.previous === 0 && k.compared > 0", js)
        self.assertIn("num(live.repos[name]), num(v.stars_gained)", js)

    def test_github_assets_stand_beside_unique_downloads(self):
        c = db.open_db(self.path)
        for name, n in (("Pill-v1.0.0-linux-x86_64.deb", 4), ("Pill-v1.0.0-macos-universal.dmg", 2),
                        ("SHA256SUMS", 50), ("manifest.json", 30),
                        ("pill-vm-image-v1.0.0-linux-aarch64.tar.gz", 9),
                        ("pill-vm-image-v1.0.0-linux-x86_64.tar.gz", 7),
                        ("pill-vm-source-v1.0.0-linux-aarch64.json", 3),
                        ("pill-vm-gpl-sources-v1.0.0-linux-aarch64.tar", 2),
                        ("Pill-v1.0.0-linux-x86_64.deb.sig", 8)):
            db.upsert(c, "gh_release_assets_daily", {"day": "2026-12-03", "repo": "pill-tech/pill",
                                                     "tag": "v1.0.0", "asset_name": name,
                                                     "download_count": n, "daily_delta": n})
        c.commit()
        c.close()
        o = server.overview(self.cfg(), "30", "public")
        k = {x["key"]: x for x in o["kpis"]}
        # Website intent and unique downloads are separate, labelled KPIs.
        self.assertEqual((k["intent"]["label"], k["downloads"]["label"], k["fleet_mau"]["label"]),
                         ("Download intent (website)", "Unique downloads",
                          "Confirmed installs"))
        self.assertEqual(k["intent"]["current"], 5 + 12)
        # 30 from releases.pill.dev. The 6 installable GitHub assets (checksums, manifests,
        # VM images and signatures are not even those) are named, never added.
        self.assertEqual((k["downloads"]["current"], k["downloads"]["homebrew"]), (30, 0))
        dl = o["metrics"]["downloads"]
        self.assertEqual(dl["github_release_downloads"], 6)
        self.assertEqual({x["os"]: x["downloads"] for x in dl["by_os"]}, {"macos": 30})
        self.assertEqual(dl["github_release_by_os"], [{"os": "linux", "downloads": 4},
                                                      {"os": "macos", "downloads": 2}])
        self.assertEqual(sum(v for _d, v in o["metrics"]["series"]["downloads"]), 30)
        funnel = {f["stage"]: (f["value"], f["detail"]) for f in o["funnel"]}
        self.assertEqual(funnel["Downloads"], (30, "Unique downloads"))
        with open(os.path.join(server.STATIC_DIR, "app.js"), encoding="utf-8") as f:
            js = f.read()
        self.assertIn('bars("gh-files", dl.github_release_by_os', js)
        with open(os.path.join(server.STATIC_DIR, "index.html"), encoding="utf-8") as f:
            page = f.read()
        self.assertIn('id="gh-files"', page)
        self.assertNotIn("by-source", js + page)

    def test_every_download_figure_is_the_same_unique_downloads(self):
        today_so_far(self.path)
        c = db.open_db(self.path)
        # One day is counted (its files hold 40 more people than it had), the others are not.
        db.upsert(c, "wae_releases_daily", {
            "day": "2026-12-03", "kind": "artifact_download", "channel": "stable",
            "version": "0.3.0", "os": "linux", "arch": "x86_64", "format": "deb",
            "ua_version": "brew", "country": "DE", "events_count": 999, "unique_day_hashes": 48,
            "bytes_sum": 0})
        count_downloads(c, "2026-12-03", {"all": 8, "os:linux": 8, "client:brew": 3})
        c.commit()
        self.addCleanup(c.close)
        requests = {7 * 30, 7 * 20, 7 * 50, 999, 7 * 30 + 999, 11, 7 * 30 + 999 + 11}

        def numbers(v):
            if isinstance(v, (dict, list, tuple)):
                return {n for x in (v.values() if isinstance(v, dict) else v) for n in numbers(x)}
            return {v} if isinstance(v, (int, float)) and not isinstance(v, bool) else set()
        for days, live, want, brew in (("30", False, 38, 3), ("30", True, 40, 3),
                                       ("7", False, 8, 3), ("today", True, 2, 0),
                                       ("all", False, 58, 23)):
            o = server.overview(self.cfg(), days, "public", live)
            k = {x["key"]: x for x in o["kpis"]}["downloads"]
            dl, w = o["metrics"]["downloads"], o["window"]
            data = investor.build(c, w["start"], w["end"])
            self.assertEqual({
                "kpi": k["current"], "card": dl["unique_downloads"],
                "chart": sum(n for d, n in o["metrics"]["series"]["downloads"] if d >= w["start"]),
                "funnel": {f["stage"]: f["value"] for f in o["funnel"]}["Downloads"],
                "investor": {x["key"]: x["current"] for x in data["kpis"]}["downloads"],
                "investor funnel": {f["stage"]: f["value"] for f in data["funnel"]}["Downloads"],
                "investor chart": sum(n for _d, n in data["series"]["downloads"]),
            }, dict.fromkeys(("kpi", "card", "chart", "funnel", "investor", "investor funnel",
                              "investor chart"), want), (days, live))
            self.assertEqual((k["homebrew"], dl["homebrew_downloads"]), (brew, brew), days)
            self.assertEqual({x["key"]: x["label"] for x in data["kpis"]}["downloads"], k["label"])
            for part in (k, dl, o["metrics"]["fleet"], o["metrics"]["series"], data):
                self.assertFalse(numbers(part) & requests, (days, live))
        # The change and yesterday's figure are of unique downloads too.
        o = {d: {x["key"]: x for x in server.overview(self.cfg(), d, "public")["kpis"]}["downloads"]
             for d in ("30", "today")}
        self.assertEqual((o["30"]["previous"], o["30"]["delta_pct"]), (20, 90.0))
        self.assertEqual((o["today"]["previous"], o["today"]["compared"]), (0, None))

    def test_todays_new_install_stays_out_of_full_day_windows(self):
        c = db.open_db(self.path)
        for kind, key, start, end, n in (
                ("week", "2026-W50", "2026-12-07", "2026-12-13", 9),
                ("week_to", "2026-12-08", "2026-12-07", "2026-12-08", 8),
                ("week_to", "2026-12-09", "2026-12-07", "2026-12-09", 9),
                ("month", "2026-12", "2026-12-01", "2026-12-31", 13),
                ("month_to", "2026-12-09", "2026-12-01", "2026-12-09", 13)):
            db.upsert(c, "wae_releases_fleet_periods", {
                "period_kind": kind, "period_key": key, "channel": "stable", "unique_hubs": n,
                "period_start": start, "period_end": end, "updated_at": "2026-12-09T15:00:00Z"})
        c.commit()
        c.close()
        for live, want in ((False, (8, 12)), (True, (9, 13))):
            o = server.overview(self.cfg(), "30", "public", live=live)
            f = o["metrics"]["fleet"]
            self.assertEqual((f["wau_total"], f["mau_total"]), want, live)
            k = {x["key"]: x for x in o["kpis"]}["fleet_mau"]
            self.assertEqual((k["current"], k["mau_period"]), (want[1], "2026-12"))
            self.assertEqual({s["stage"]: s["value"] for s in o["funnel"]}["Active fleet"],
                             want[1])

    def test_zero_filled_lookbacks_are_no_data(self):
        path = os.path.join(self.tmp, "lookback.sqlite3")
        c = db.open_db(path)
        for day in db.day_list("2026-11-01", "2026-12-08"):
            db.upsert(c, "gh_traffic_daily", {"day": day, "repo": "pill-tech/pill",
                                              "kind": "views", "count": 0, "uniques": 0})
            if day >= "2026-11-20":
                db.upsert(c, "wae_site_totals_daily", {
                    "day": day, "event": "pageview", "events_count": 10, "unique_sessions": 5,
                    "engaged_ms_sum": 0})
        self.assertEqual(server.store_span(c), (19, "2026-11-20", "2026-12-08"))
        self.assertEqual(server.days_through(c, "2026-11-21"), 2)
        c.commit()
        c.close()
        for days, start, comparable in (("7", "2026-12-02", True), ("30", "2026-11-09", False),
                                        ("90", "2026-09-10", False), ("all", "2026-11-20", False)):
            o = server.overview(self.cfg(db_path=path), days, "public")
            self.assertEqual((o["window"]["start"], o["previous_window"]["comparable"]),
                             (start, comparable), days)
            k = {x["key"]: x for x in o["kpis"]}["pageviews"]
            self.assertEqual(k["previous"], 70 if comparable else None, days)
            self.assertIsNone(o["counting_from"])

    def test_launch_cutoff_from_env(self):
        env = {"GITHUB_TOKEN": SECRET, "PILL_GROWTH_SINCE": "2026-12-01"}
        o = server.overview(self.cfg(env=env), "30", "public")
        self.assertEqual(o["since"], "2026-12-01")
        self.assertEqual(o["window"], {"start": "2026-12-01", "end": "2026-12-08", "days": 8})
        self.assertEqual(o["metrics"]["window"], o["window"])
        self.assertEqual(o["previous_window"], {"start": "2026-11-23", "end": "2026-11-30",
                                                "days": 8, "comparable": False})
        k = {x["key"]: x for x in o["kpis"]}
        # The previous window is before the launch: not comparable, so no figure, no change.
        self.assertEqual((k["pageviews"]["current"], k["pageviews"]["previous"],
                          k["pageviews"]["delta_pct"]), (150, None, None))
        self.assertEqual((k["fleet_mau"]["dau_avg_previous"],
                          k["fleet_mau"]["dau_avg_delta_pct"]), (None, None))
        self.assertEqual(k["downloads"]["current"], 30)
        # Hubs first seen before the launch are no retention cohort.
        self.assertEqual(o["metrics"]["relay"]["retention"]["all"]["size"], 0)
        self.assertEqual(o["metrics"]["relay"]["hubs_mau"], 1)          # h3, active 12-05
        # "all" also starts at the cutoff, not at the store's first day.
        self.assertEqual(server.overview(self.cfg(env=env), "all", "all")["window"]["start"],
                         "2026-12-01")
        # A cutoff after the last full day: an empty window, not an error.
        late = dict(env, PILL_GROWTH_SINCE="2026-12-09")
        o = server.overview(self.cfg(env=late), "7", "public")
        self.assertEqual(o["window"]["days"], 0)
        self.assertEqual({x["key"]: x for x in o["kpis"]}["pageviews"]["current"], 0)
        # Unset: unchanged; invalid: refused, never silently ignored.
        self.assertIsNone(server.overview(self.cfg(), "30", "public")["since"])
        with self.assertRaises(server.GrowthError):
            server.overview(self.cfg(env=dict(env, PILL_GROWTH_SINCE="12/01/2026")), "30",
                            "public")

    def test_previous_window_straddling_since_is_not_compared(self):
        flat = os.path.join(self.tmp, "flat.sqlite3")
        c = db.open_db(flat)
        for d in db.day_list("2026-10-01", "2026-12-08"):
            for ev in ("pageview", "*"):
                db.upsert(c, "wae_site_totals_daily", {"day": d, "event": ev, "events_count": 10,
                                                       "unique_sessions": 10,
                                                       "engaged_ms_sum": 0})
        c.commit()
        c.close()
        env = {"GITHUB_TOKEN": SECRET, "PILL_GROWTH_SINCE": "2026-11-20"}
        cfg = self.cfg(db_path=flat, env=env)
        # 30 days: 11-20..12-08 (19 days); the previous 11-01..11-19 straddles the launch.
        o = server.overview(cfg, "30", "public")
        self.assertEqual(o["window"], {"start": "2026-11-20", "end": "2026-12-08", "days": 19})
        self.assertEqual(o["previous_window"], {"start": "2026-11-01", "end": "2026-11-19",
                                                "days": 19, "comparable": False})
        for k in o["kpis"]:
            self.assertIsNone(k["previous"], k["key"])
            self.assertIsNone(k["delta_pct"], k["key"])
            self.assertIsNone(k["delta_pp"], k["key"])
        self.assertEqual({k["key"]: k for k in o["kpis"]}["pageviews"]["current"], 190)
        # 7 days: 12-02..12-08 against 11-25..12-01, both after the launch: compared, flat.
        o = server.overview(cfg, "7", "public")
        self.assertTrue(o["previous_window"]["comparable"])
        k = {x["key"]: x for x in o["kpis"]}["pageviews"]
        self.assertEqual((k["current"], k["previous"], k["delta_pct"]), (70, 70, 0.0))
        # Without a launch day nothing changes: 300 vs 300 over 30 days.
        k = {x["key"]: x for x in server.overview(self.cfg(db_path=flat), "30",
                                                     "public")["kpis"]}["pageviews"]
        self.assertEqual((k["current"], k["previous"], k["delta_pct"]), (300, 300, 0.0))

    def test_previous_window_straddling_reset_cutoff_is_not_compared_without_since(self):
        # N1: archive-and-reset --before 11-20, PILL_GROWTH_SINCE unset. The cutoff alone
        # decides comparability, as the launch day does.
        flat = os.path.join(self.tmp, "flat-reset.sqlite3")
        c = db.open_db(flat)
        for d in db.day_list("2026-10-01", "2026-12-08"):
            for ev in ("pageview", "*"):
                db.upsert(c, "wae_site_totals_daily", {"day": d, "event": ev, "events_count": 10,
                                                       "unique_sessions": 10,
                                                       "engaged_ms_sum": 0})
        db.prune_before(c, "2026-11-20")
        c.commit()
        c.close()
        cfg = self.cfg(db_path=flat, env={"GITHUB_TOKEN": SECRET})
        o = server.overview(cfg, "30", "public")
        self.assertIsNone(o["since"])
        self.assertEqual(o["counting_from"], "2026-11-20")
        # The window itself is not clamped to the cutoff (only PILL_GROWTH_SINCE does that).
        self.assertEqual(o["window"], {"start": "2026-11-09", "end": "2026-12-08", "days": 30})
        self.assertEqual(o["previous_window"], {"start": "2026-10-10", "end": "2026-11-08",
                                                "days": 30, "comparable": False})
        for k in o["kpis"]:
            self.assertIsNone(k["previous"], k["key"])
            self.assertIsNone(k["delta_pct"], k["key"])
            self.assertIsNone(k["delta_pp"], k["key"])
        self.assertEqual({k["key"]: k for k in o["kpis"]}["pageviews"]["current"], 190)
        # 7 days: 12-02..12-08 against 11-25..12-01, both after the cutoff: compared, flat.
        o = server.overview(cfg, "7", "public")
        self.assertTrue(o["previous_window"]["comparable"])
        k = {x["key"]: x for x in o["kpis"]}["pageviews"]
        self.assertEqual((k["current"], k["previous"], k["delta_pct"]), (70, 70, 0.0))
        # A later PILL_GROWTH_SINCE still wins over the cutoff.
        late = self.cfg(db_path=flat, env={"GITHUB_TOKEN": SECRET,
                                           "PILL_GROWTH_SINCE": "2026-11-28"})
        o = server.overview(late, "7", "public")
        self.assertEqual(o["counting_from"], "2026-11-28")
        self.assertFalse(o["previous_window"]["comparable"])
        # No cutoff and no launch day: nothing to count from.
        self.assertIsNone(server.overview(self.cfg(), "30", "public")["counting_from"])

    def test_app_names_the_counting_day_not_only_since(self):
        with open(os.path.join(HERE, "static", "app.js"), encoding="utf-8") as f:
            js = f.read()
        self.assertIn("since = d.counting_from || d.since", js)
        self.assertIn('"counting since " + longDay(since)', js)

    def test_google_ai_figures_are_inside_its_overall_ones(self):
        before = server.overview(self.cfg(), "30", "public")
        self.assertIsNone(before["search_ai"])                   # nobody read them: no 0
        c = db.open_db(self.path)
        db.upsert(c, "search_scope_daily", {
            "day": "2026-12-02", "engine": "gsc", "scope": "generativeAi", "clicks": 2,
            "impressions": 16, "ctr": 0.125, "position": None})
        c.commit()
        c.close()
        o = server.overview(self.cfg(), "30", "public")
        self.assertEqual(o["search_ai"], {"clicks": 2, "impressions": 16, "ctr": 0.125})
        self.assertEqual((o["metrics"], o["funnel"]), (before["metrics"], before["funnel"]))
        self.assertIsNone(server.overview(self.cfg(), "today", "public")["search_ai"])

    def test_spa_shows_an_unreported_engine_as_unknown_not_zero(self):
        with open(os.path.join(HERE, "static", "app.js"), encoding="utf-8") as f:
            js = f.read()
        self.assertIn("through[e[0]] >= state.data.window.start ? s[e[0]] : {}", js)

    def test_public_scope_hides_internal_channel(self):
        o = server.overview(self.cfg(), "30", "public")
        self.assertNotIn("redpill", json.dumps(o["metrics"]["fleet"]))
        self.assertNotIn("redpill", json.dumps(o["metrics"]["downloads"]))
        o = server.overview(self.cfg(), "30", "all")
        self.assertIn("redpill", json.dumps(o["metrics"]["fleet"]))

    def add_redpill_hub(self):
        """A dogfood hub: untagged on 11-20 (before it upgraded), 'redpill' on 12-06; plus
        relay events on both channels."""
        c = db.open_db(self.path)
        db.replace_relay_day(c, "2026-11-20", [(REDPILL_HUB, "")])
        db.replace_relay_day(c, "2026-12-06", [(REDPILL_HUB, "redpill")])
        db.recompute_relay_cohorts(c)
        ev = {"day": "2026-12-06", "event": "tunnel_open", "intensity_bucket": "",
              "country": "US", "unique_hubs": 1, "avg_active_clients": 0, "avg_duration_ms": 0}
        for ch, n in (("redpill", 4), ("stable", 6), ("", 1), ("dev", 50)):
            db.upsert(c, "wae_relay_daily", dict(ev, channel=ch, events_count=n))
        db.upsert(c, "wae_relay_daily", dict(ev, event="pair_redirect", channel="",
                                             events_count=22, unique_hubs=0))
        c.commit()
        c.close()

    def test_public_scope_hides_redpill_relay_hubs(self):
        self.add_redpill_hub()
        pub = server.overview(self.cfg(), "30", "public")
        every = server.overview(self.cfg(), "30", "all")
        kp = {x["key"]: x for x in pub["kpis"]}
        ka = {x["key"]: x for x in every["kpis"]}
        self.assertEqual((kp["remote_mau"]["current"], ka["remote_mau"]["current"]), (1, 2))
        self.assertEqual((pub["funnel"][-1]["value"], every["funnel"][-1]["value"]), (1, 2))
        rp, ra = pub["metrics"]["relay"], every["metrics"]["relay"]
        self.assertEqual((rp["new_hubs"], ra["new_hubs"]), (0, 1))
        self.assertEqual((rp["tunnels_opened"], ra["tunnels_opened"]), (7, 11))
        # Redirects carry no hub channel: the ratio is given in All scope only.
        self.assertEqual((rp["pair_redirects"], ra["pair_redirects"]), (22, 22))
        self.assertIsNone(rp["pair_to_tunnel"])
        self.assertEqual(ra["pair_to_tunnel"], 0.5)
        sp = dict(map(tuple, pub["metrics"]["series"]["hubs"]))
        sa = dict(map(tuple, every["metrics"]["series"]["hubs"]))
        # Its untagged day before the upgrade is out of public too.
        self.assertEqual((sp["2026-11-20"], sa["2026-11-20"]), (0, 1))
        self.assertEqual((sp["2026-12-06"], sa["2026-12-06"]), (0, 1))
        self.assertEqual(sp["2026-12-05"], 1)                                  # h3
        self.assertNotIn("redpill", json.dumps(pub["metrics"]["relay"]))
        self.assertNotIn(REDPILL_HUB, json.dumps(every))

    def test_relay_note_explains_public_scope(self):
        with open(os.path.join(HERE, "static", "index.html"), encoding="utf-8") as f:
            html = f.read()
        m = re.search(r'<p class="caption" id="relay-note" hidden>([^<]*)</p>', html)
        self.assertIsNotNone(m)
        self.assertEqual(m.group(1), "Excl. tagged pre-release and dev hubs · Untagged history "
                         "counted until upgrade · Tunnels per pair in All scope")
        self.assertNotIn("redpill", m.group(1).lower())
        with open(os.path.join(HERE, "static", "app.js"), encoding="utf-8") as f:
            js = f.read()
        self.assertIn('$("relay-note").hidden = d.scope !== "public";', js)
        # 789 tunnels over 10 pair redirects is 78.9×, never 7,890.0%.
        self.assertIn('["Tunnels per pair", times(r.pair_to_tunnel)]', js)
        self.assertNotIn("pct(r.pair_to_tunnel)", js)

    def test_reads_an_unmigrated_v1_store(self):
        """The live collector's store may still be v1 when a new dashboard starts: it reads
        an in-memory, migrated copy and never writes the file."""
        c = sqlite3.connect(self.path)
        with c:
            c.execute("BEGIN")
            for t, cols, pk in (
                    ("wae_relay_daily", "day, event, intensity_bucket, country, events_count, "
                     "unique_hubs, avg_active_clients, avg_duration_ms",
                     "day, event, intensity_bucket, country"),
                    ("relay_active_days", "day, hub_cohort_hash", "day, hub_cohort_hash"),
                    ("relay_cohorts", "hub_cohort_hash, first_seen_day", "hub_cohort_hash")):
                c.execute(f"CREATE TABLE {t}_v1 AS SELECT {cols} FROM {t}")
                c.execute(f"DROP TABLE {t}")
                c.execute(f"CREATE TABLE {t} ({cols}, PRIMARY KEY ({pk}))")
                c.execute(f"INSERT INTO {t} SELECT * FROM {t}_v1")
                c.execute(f"DROP TABLE {t}_v1")
            c.execute("PRAGMA user_version = 1")
        c.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        c.close()
        before = file_state(self.path)
        for scope in ("public", "all"):
            o = server.overview(self.cfg(), "30", scope)
            self.assertEqual(o["metrics"]["relay"]["hubs_mau"], 1)              # h3
            self.assertEqual({x["key"]: x for x in o["kpis"]}["hub_d30"]["current"], 0.6667)
        self.assertEqual(file_state(self.path), before)
        c = sqlite3.connect(self.path)
        self.assertEqual(c.execute("PRAGMA user_version").fetchone()[0], 1)
        c.close()

    def test_inbound_links_and_email_links(self):
        # Before any inbound or email_link row: the fields are there, zero and empty.
        w = server.overview(self.cfg(), "30", "public")["metrics"]["website"]
        self.assertEqual((w["inbound_clicks"], w["email_links_sent"], w["inbound_links"]),
                         (0, 0, []))
        c = db.open_db(self.path)
        base = {"path": "/", "target": "", "referrer_host": "", "utm_source": "",
                "utm_campaign": "", "os": "ios", "country": "AE", "engaged_ms_sum": 0}
        for event, n, u, kw in (
                ("inbound", 8, 7, {"path": "/x", "target": "x", "utm_source": "x",
                                   "referrer_host": "t.co"}),
                ("inbound", 2, 2, {"path": "/github", "target": "github",
                                   "utm_source": "github"}),
                ("pageview", 6, 5, {"utm_source": "x"}),
                ("download", 2, 2, {"utm_source": "x", "target": "mac"}),
                ("email_link", 3, 3, {"utm_source": "x", "target": "hero"}),
                ("email_link", 1, 1, {"target": "download"})):
            db.upsert(c, "wae_site_daily", dict(base, day="2026-11-20", event=event,
                                                events_count=n, unique_sessions=u, **kw))
        for event, n, u in (("inbound", 10, 9), ("email_link", 4, 4)):
            db.upsert(c, "wae_site_totals_daily", {"day": "2026-11-20", "event": event,
                                                   "events_count": n, "unique_sessions": u,
                                                   "engaged_ms_sum": 0})
        c.commit()
        c.close()
        with self.serve() as (_cfg, port):
            status, h, body = self.get_json(port, "/api/overview?days=30")
        self.assertEqual((status, h["cache-control"]), (200, "no-store"))
        w = body["metrics"]["website"]
        self.assertEqual((w["inbound_clicks"], w["inbound_sessions"]), (10, 9))
        self.assertEqual((w["email_links_sent"], w["email_link_sessions"]), (4, 4))
        self.assertEqual([(r["path"], r["channel"], r["clicks"]) for r in w["inbound_campaigns"]],
                         [("/x", "X", 8), ("/github", "GitHub", 2)])
        self.assertEqual(w["inbound_links"], [
            {"slug": "x", "utm_source": "x", "clicks": 8, "click_sessions": 7, "pageviews": 6,
             "visitor_days": 5, "downloads": 2, "email_links": 3},
            {"slug": "github", "utm_source": "github", "clicks": 2, "click_sessions": 2,
             "pageviews": 0, "visitor_days": 0, "downloads": 0, "email_links": 0}])
        intent = {k["key"]: k for k in body["kpis"]}["intent"]
        self.assertEqual(intent["email_links_sent"], 4)
        self.assertEqual(intent["current"], 5 + 12)       # emailed links are not counted in
        # A window without those days: zero and empty again (7 days: 12-02..12-08).
        self.assertEqual(server.overview(self.cfg(), "7", "all")["metrics"]["website"]
                         ["inbound_links"], [])

    def test_a_store_visit_stands_apart(self):
        """An app store's page opened from pill.dev: its own figure, and no other one moves."""
        was = {d: server.overview(self.cfg(), d, "public") for d in ("7", "30", "today")}
        app = {"target": "ios", "id": "app_store", "store": "App Store", "via": "/dl/ios"}
        self.assertEqual(was["30"]["metrics"]["website"]["store_clicks"],
                         [dict(app, clicks=0, sessions=0)])
        c = db.open_db(self.path)
        for day, n, u in (("2026-12-01", 40, 31), ("2026-12-09", 9, 8)):       # today too
            db.upsert(c, "wae_site_totals_daily", {
                "day": day, "event": "store:ios", "events_count": n, "unique_sessions": u,
                "engaged_ms_sum": 0})
            db.upsert(c, "wae_site_daily", {
                "day": day, "event": "download", "path": "/dl/ios", "target": "ios",
                "referrer_host": "", "utm_source": "", "utm_campaign": "", "os": "ios",
                "country": "AE", "events_count": n, "unique_sessions": u, "engaged_ms_sum": 0})
        c.commit()
        c.close()
        for days, n, u in (("7", 0, 0), ("30", 40, 31), ("today", 9, 8)):
            with self.subTest(days=days):
                o = server.overview(self.cfg(), days, "public")
                self.assertEqual(o["metrics"]["website"]["store_clicks"],
                                 [dict(app, clicks=n, sessions=u)])
                self.assertEqual((o["kpis"], o["funnel"]), (was[days]["kpis"], was[days]["funnel"]))
        self.assertEqual({k["key"]: k for k in was["30"]["kpis"]}["intent"]["current"], 5 + 12)

    def test_app_downloads_stand_apart_from_the_desktop_ones(self):
        was = {d: server.overview(self.cfg(), d, "public") for d in ("7", "30", "today")}
        for o in was.values():                                # nothing read yet: unknown, not 0
            self.assertEqual((o["app_kpi"]["current"], o["metrics"]["app_downloads"]["total"],
                              o["metrics"]["combined_downloads"]["total"]), (None, None, None))
            self.assertEqual({v for _d, v in o["metrics"]["series"]["app_downloads"]}, {None})
        app_stores(self.path)
        now = {d: server.overview(self.cfg(), d, "public") for d in was}
        for d, o in now.items():                              # and no other figure moves
            self.assertEqual((o["kpis"], o["funnel"], o["metrics"]["downloads"]["unique_downloads"]),
                             (was[d]["kpis"], was[d]["funnel"],
                              was[d]["metrics"]["downloads"]["unique_downloads"]))
        apps = now["7"]["metrics"]["app_downloads"]             # 2026-12-02 to 12-08
        self.assertEqual((apps["total"], apps["whole"], apps["through"]),
                         (7 * 5 + 5 * 2, False, "2026-12-06"))
        by = {x["store"]: x for x in apps["stores"]}
        self.assertEqual(set(by), set(report.APP_STORES))
        self.assertEqual(by["fdroid"], {
            "store": "fdroid", "label": "F-Droid", "platform": "android",
            "figure": "unsplit_downloads", "count": 77, "in_total": False, "redownloads": None,
            "updates": None, "uninstalls": None, "days": 7, "last_day": "2026-12-08"})
        self.assertEqual((by["honor"]["figure"], by["honor"]["count"], by["honor"]["last_day"]),
                         (None, None, None))
        series = now["7"]["metrics"]["series"]
        self.assertEqual([v for _d, v in series["app_downloads"]], [7, 7, 7, 7, 7, 5, 5])
        self.assertEqual([v for _d, v in series["app_downloads_google_play"]],
                         [2, 2, 2, 2, 2, None, None])
        # Google Play is two days behind: no change is shown until it reaches the window's end.
        k = now["7"]["app_kpi"]
        self.assertEqual((k["current"], k["previous"], k["delta_pct"], k["whole"]),
                         (45, None, None, False))
        self.assertEqual(now["today"]["app_kpi"]["current"], None)
        c = db.open_db(self.path)
        for day in ("2026-12-07", "2026-12-08"):
            db.upsert(c, "store_daily", {"day": day, "store": "google_play",
                                         "metric": "first_downloads", "value": 2})
        c.commit()
        c.close()
        for live, cur, prev, delta in ((False, 7 * 7, 7 + 6 * 5, 32.4),
                                       (True, 6 * 7, 2 * 7 + 4 * 5, 23.5)):      # six full days
            k = server.overview(self.cfg(), "7", "public", live)["app_kpi"]
            self.assertEqual((k["current"], k["compared"], k["previous"], k["delta_pct"],
                              k["through"], k["whole"]),
                             (cur, cur, prev, delta, "2026-12-08", True))
        self.assertNotIn("app_downloads", [x["key"] for x in now["7"]["kpis"]])

    def test_spa_renders_inbound_links_as_text(self):
        with open(os.path.join(HERE, "static", "index.html"), encoding="utf-8") as f:
            html_doc = f.read()
        self.assertIn('<table class="tbl" id="inbound"></table>', html_doc)
        self.assertLess(html_doc.index('id="utm"'), html_doc.index('id="inbound"'))
        with open(os.path.join(HERE, "static", "app.js"), encoding="utf-8") as f:
            js = f.read()
        # Clicks on /dl for a desktop file: never called downloads.
        self.assertIn('table("inbound", ["{Inbound }Links", "Clicks", "Views", "/dl", "Emails"]', js)
        self.assertIn("k.email_links_sent", js)

    def test_spa_renders_inbound_campaigns_as_text(self):
        with open(os.path.join(HERE, "static", "index.html"), encoding="utf-8") as f:
            html_doc = f.read()
        self.assertIn('<table class="tbl" id="inbound-campaigns"></table>', html_doc)
        self.assertLess(html_doc.index('id="inbound"'), html_doc.index('id="inbound-campaigns"'))
        with open(os.path.join(HERE, "static", "app.js"), encoding="utf-8") as f:
            js = f.read()
        self.assertIn('table("inbound-campaigns", ["{Inbound }Campaigns", "Channel", "Clicks", '
                      '"Views", "/dl", "Emails"]', js)
        self.assertIn("(w.inbound_campaigns || [])", js)

    def test_overview_carries_funnel_actions(self):
        c = db.open_db(self.path)
        base = {"day": "2026-11-20", "path": "/", "target": "", "referrer_host": "",
                "utm_source": "go", "utm_campaign": "show-hn", "os": "mac", "country": "EE",
                "engaged_ms_sum": 0}
        for event, n, kw in (("inbound", 9, {"path": "/go/show-hn", "target": "go"}),
                             ("pageview", 8, {}), ("outbound", 2, {"target": "footer:discord"})):
            db.upsert(c, "wae_site_daily", dict(base, event=event, events_count=n,
                                                unique_sessions=n, **kw))
        c.commit()
        c.close()
        with self.serve() as (_cfg, port):
            _status, _h, body = self.get_json(port, "/api/overview?days=30")
        fa = body["metrics"]["website"]["funnel_actions"]
        self.assertEqual(fa["campaigns"][0], {
            "source": "go", "campaign": "show-hn", "short_link_visits": 9, "home_views": 8,
            "page_views": 8, "download_requests": 0, "emails_accepted": 0})
        self.assertIn({"source": "go", "campaign": "show-hn", "event": "outbound",
                       "target": "footer:discord", "action": "Discord", "placement": "Footer",
                       "page": "/", "os": "mac", "count": 2}, fa["rows"])
        # Names the scrubber must leave alone, every one.
        self.assertEqual([(a["event"], a["target"]) for a in fa["actions"]],
                         [a[:2] for a in server.report.FUNNEL_ACTIONS])

    def test_funnel_totals_keep_the_os_apart(self):
        """A pair's short-link visits on iOS are not there under macOS, its clicks there are."""
        c = db.open_db(self.path)
        base = {"day": "2026-11-20", "path": "/", "target": "", "referrer_host": "",
                "utm_source": "via", "utm_campaign": "acme", "os": "ios", "country": "EE",
                "engaged_ms_sum": 0}
        for event, n, kw in (("inbound", 42, {"path": "/via/acme", "target": "via"}),
                             ("outbound", 4, {"path": "/support/", "os": "mac",
                                              "target": "support:discord"})):
            db.upsert(c, "wae_site_daily", dict(base, event=event, events_count=n,
                                                unique_sessions=n, **kw))
        c.commit()
        c.close()
        fa = server.overview(self.cfg(), "30", "public")["metrics"]["website"]["funnel_actions"]
        mine = [t for t in fa["totals"] if (t["source"], t["campaign"]) == ("via", "acme")]
        self.assertEqual({t["os"]: t["short_link_visits"] for t in mine}, {"ios": 42})
        self.assertEqual([(r["os"], r["action"], r["count"]) for r in fa["rows"]
                          if r["campaign"] == "acme"], [("mac", "Discord", 4)])

    def test_spa_renders_funnel_actions(self):
        with open(os.path.join(HERE, "static", "index.html"), encoding="utf-8") as f:
            html_doc = f.read()
        self.assertIn('id="funnel-actions"></table>', html_doc)
        for sel in ("fa-campaign", "fa-page", "fa-os"):
            self.assertIn(f'<select id="{sel}">', html_doc)
        # The page filter offers exactly the pages the report tells apart.
        block = html_doc.split('<select id="fa-page">')[1].split("</select>")[0]
        self.assertEqual(re.findall(r'value="([^"]+)"', block),
                         list(server.report.FUNNEL_PAGES) + ["other"])
        with open(os.path.join(HERE, "static", "app.js"), encoding="utf-8") as f:
            js = f.read()
        self.assertIn('table("funnel-actions", ["Source", "Campaign", "Action", "Placement", '
                      '"Count"]', js)
        self.assertIn("renderActions(m.website.funnel_actions)", js)
        # No visits under the filters is all the numbers can say, not how a link was made.
        self.assertIn('"0 short-link visits for these filters"', js)
        self.assertNotRegex(js, r"tagged (without|by hand)")

    def test_hub_ua_label(self):
        for scope in ("public", "all"):
            v = server.overview(self.cfg(), "30", scope)["metrics"]["fleet"]["version_adoption"]
            versions = [x["version"] for x in v]
            self.assertIn("hub (version unknown)", versions)
            self.assertNotIn("hub", versions)

    def test_no_hashes_secrets_or_ips_leave(self):
        for days in ("30", "all"):
            for scope in ("public", "all"):
                text = json.dumps(server.overview(self.cfg(), days, scope))
                for bad in HUB_HASHES + (STAR_HASH, PLANTED_HEX, SECRET, PLANTED_IP,
                                         PLANTED_IP6, "star_salt"):
                    self.assertNotIn(bad, text)
                self.assertIsNone(investor.HEX_RE.search(text))
                self.assertIsNone(server.IPV4_RE.search(text))
                self.assertIn("news.ycombinator.com", text)
                self.assertIn("[redacted]", text)
        a = server.overview(self.cfg(), "30", "public")["archive_status"]
        self.assertEqual([s["name"] for s in a["last_run"]["sources"] if s["status"] == "error"],
                         ["gsc"])
        self.assertTrue(all(set(s) == {"name", "status"} for s in a["last_run"]["sources"]))
        self.assertEqual(a["r2_last_sync"], "2026-12-09T03:16:00+00:00")
        self.assertGreater(a["r2_archived_days"], 0)

    def test_hostile_query_is_returned_as_data_only(self):
        with self.serve() as (_cfg, port):
            status, h, body = self.req(port, "GET", "/api/overview?days=30")
        self.assertEqual(status, 200)
        self.assertEqual(h["content-type"], "application/json; charset=utf-8")
        self.assertEqual(h["x-content-type-options"], "nosniff")
        self.assertEqual(h["cache-control"], "no-store")
        queries = json.loads(body)["metrics"]["discovery"]["search"]["gsc"]["top_queries"]
        self.assertIn(XSS, [q["query"] for q in queries])

    def test_invalid_params(self):
        with self.serve() as (_cfg, port):
            for q in ("days=14", "days=", "scope=everything", "days=30&days=7", "scope=Public",
                      "days=all;drop"):
                status, h, body = self.get_json(port, "/api/overview?" + q)
                self.assertEqual(status, 400, q)
                self.assertFalse(body["ok"])
                self.assertEqual(h["cache-control"], "no-store")
            status, _h, body = self.get_json(port, "/api/overview")
            self.assertEqual((status, body["days"], body["scope"]), (200, "30", "public"))

    def test_empty_and_missing_store_render_zeros(self):
        missing = self.cfg(db_path=os.path.join(self.tmp, "none.sqlite3"))
        o = server.overview(missing, "all", "public")
        self.assertTrue(o["empty"])
        self.assertEqual(o["window"]["days"], 30)
        self.assertTrue(all(k["current"] in (0, 0.0, None) for k in o["kpis"]))
        self.assertTrue(all(k["delta_pct"] is None and k["delta_pp"] is None for k in o["kpis"]))
        self.assertEqual(len(o["metrics"]["series"]["pageviews"]), 30)
        self.assertFalse(os.path.exists(missing.db_path))
        empty_path = os.path.join(self.tmp, "empty.sqlite3")
        db.open_db(empty_path).close()
        o = server.overview(self.cfg(db_path=empty_path), "7", "all")
        self.assertTrue(o["empty"])
        self.assertIsNone(o["archive_status"]["last_run"])

    def test_reads_never_touch_the_store_file(self):
        before = file_state(self.path)
        with self.serve() as (_cfg, port):
            for path in ("/healthz", "/api/overview?days=all&scope=all", "/api/overview",
                         "/api/investor-report?from=2026-11-10&to=2026-12-09&format=json"):
                status, _h, _b = self.req(port, "GET", path)
                self.assertEqual(status, 200, path)
        self.assertEqual(file_state(self.path), before)
        self.assertEqual(wal_frames(self.path), 0)

    def test_r2_restore_between_reads(self):
        cfg = self.cfg()
        pv = lambda: {k["key"]: k for k in  # noqa: E731
                      server.overview(cfg, "30", "public")["kpis"]}["pageviews"]["current"]
        self.assertEqual(pv(), 150)
        # ops/growth's own restore path: checkpoint, keep the old file, rename the new one in,
        # drop the old side files. The dashboard holds no connection that could interfere.
        new = os.path.join(self.tmp, "restored.sqlite3")
        c = db.open_db(new)
        db.upsert(c, "wae_site_totals_daily", {"day": "2026-12-03", "event": "pageview",
                                               "events_count": 999, "unique_sessions": 1})
        c.commit()
        c.close()
        with db.write_lock(self.path):
            kept = server.r2.install_db_file(new, self.path, "20261209T120000Z")
        self.assertTrue(os.path.exists(kept))
        restored = file_state(self.path)
        self.assertEqual(pv(), 999)
        self.assertEqual(server.healthz(cfg)["latest_day"], "2026-12-03")
        self.assertEqual(file_state(self.path), restored)
        self.assertEqual(wal_frames(self.path), 0)
        # And the restored file still opens read-write for the next snapshot.
        c = db.open_db(self.path)
        self.assertEqual(c.execute("PRAGMA integrity_check").fetchone()[0], "ok")
        c.close()


# --- sync -----------------------------------------------------------------------------------------

SYNC_OK = json.dumps({"run_id": "r", "day": "2026-12-09", "db": "/x", "sources": {
    "github": {"status": "ok", "summary": {"repos": 2}},
    "bing": {"status": "skipped", "reason": "set BING_WEBMASTER_API_KEY"},
    "r2_archive": {"status": "ok", "summary": {"snapshot": "v1/x"}}}})


class TestSourceStatus(Base):
    """The footer's sources: where each one stands, whatever the last run was for."""
    HOURLY = {"homebrew": "404", "r2_archive": "--no-r2", "stores": "pending"}

    def runs(self, *runs):
        c = db.open_db(self.path)
        for at, ok, skipped, errors in runs:
            db.start_run(c, at, at + ":00+00:00")
            if ok is not None:
                db.finish_run(c, at, at + ":30+00:00", ok, skipped, errors)
        c.commit()
        a = server.archive_status(c, self.cfg())
        c.close()
        return a, {s["name"]: s["status"] for s in a["sources"]}

    def test_partial_runs_do_not_flip_sources(self):
        daily = ("2026-12-08T03:15", ["github", "gsc", "bing", "wae", "r2_archive"],
                 {"homebrew": "404", "stores": "pending"}, {})
        want = {"github": "ok", "gsc": "ok", "bing": "ok", "wae": "ok", "r2_archive": "ok",
                "homebrew": "skipped", "stores": "skipped"}
        self.assertEqual(self.runs(daily)[1], want)
        # The hourly sync (no archive), Links' Cloudflare pull, a hand-picked subset.
        self.assertEqual(self.runs(("2026-12-08T04:15", ["github", "gsc", "bing", "wae"],
                                    self.HOURLY, {}))[1], want)
        a, got = self.runs(("2026-12-08T05:00", ["wae"], {"r2_archive": "--no-r2"}, {}))
        self.assertEqual(got, want)
        self.assertEqual((a["last_run"]["sources_ok"], a["last_run"]["sources_skipped"]), (1, 1))
        # One still running says nothing yet.
        self.assertEqual(self.runs(("2026-12-08T06:15", None, None, None))[1], want)

    def test_the_newest_pull_decides_and_old_ones_expire(self):
        self.runs(("2026-12-05T03:15", ["gsc", "r2_archive", "wae"], {}, {}),
                  ("2026-12-08T03:15", ["wae"], self.HOURLY, {"gsc": f"HTTP 401 {SECRET}"}))
        a, got = self.runs(("2026-12-08T04:15", ["wae"], dict(self.HOURLY, gsc="no key"), {}))
        # A failure stands until a pull works; an archive three days old is no longer ok.
        self.assertEqual(got, {"wae": "ok", "gsc": "error", "r2_archive": "skipped",
                               "homebrew": "skipped", "stores": "skipped"})
        self.assertNotIn(SECRET, json.dumps(a))                     # names and states only
        self.assertEqual(self.runs(("2026-12-08T05:15", ["wae", "gsc"], self.HOURLY, {}))[1]
                         ["gsc"], "ok")

    def test_footer_reads_the_standing_status(self):
        with open(os.path.join(server.STATIC_DIR, "app.js"), encoding="utf-8") as f:
            js = f.read()
        foot = js[js.index("function renderFoot("):js.index("function sourceNames(")]
        self.assertIn('sourceNames(a.sources, "skipped")', foot)
        self.assertNotIn("r.sources", foot)
        self.assertEqual(server.archive_status(db.open_db(self.path), self.cfg())["sources"], [])

    def test_a_store_import_is_no_snapshot(self):
        daily = ("2026-12-05T03:15", ["github", "wae"], self.HOURLY, {})
        a, got = self.runs(daily, ("2026-12-12T06:05", ["stores"], {}, {}))
        self.assertEqual((got["github"], got["stores"]), ("ok", "ok"))
        self.assertEqual((a["last_run"]["started_at"], a["synced"]["stores"]["day"]),
                         ("2026-12-05T03:15:00+00:00", "2026-12-12"))

    def test_an_x_import_is_no_snapshot(self):
        daily = ("2026-12-05T03:15", ["github", "wae"], dict(self.HOURLY, x="import-x"), {})
        self.assertEqual(self.runs(daily)[1]["x"], "skipped")
        # A week of imports after the last snapshot: the others stand as it left them.
        a, got = self.runs(("2026-12-06T06:05", ["x"], {}, {}), ("2026-12-12T06:05", ["x"], {}, {}))
        self.assertEqual((got["github"], got["wae"], got["stores"], got["x"]),
                         ("ok", "ok", "skipped", "ok"))
        self.assertEqual((a["last_run"]["started_at"], a["last_run"]["sources_ok"]),
                         ("2026-12-05T03:15:00+00:00", 2))
        self.assertEqual(a["synced"]["x"]["day"], "2026-12-12")
        # Only ever imports: no snapshot yet, and X stands.
        c = db.open_db(self.path)
        c.execute("DELETE FROM runs WHERE sources_ok != '[\"x\"]'")
        c.commit()
        c.close()
        a, got = self.runs()
        self.assertEqual((a["last_run"], got), (None, {"x": "ok"}))

    def test_launch_agent_templates_pull_the_same_sources(self):
        jobs = {}
        for name in ("snapshot", "sync-hourly"):
            with open(os.path.join(HERE, f"com.pill.growth-{name}.plist"), "rb") as f:
                p = plistlib.load(f)
            self.assertEqual(p["Label"], f"com.pill.growth-{name}")
            jobs[name] = p
        daily, hourly = jobs["snapshot"], jobs["sync-hourly"]
        self.assertEqual([a for a in hourly["ProgramArguments"] if a != "--no-r2"],
                         daily["ProgramArguments"])
        self.assertNotIn("--no-r2", daily["ProgramArguments"])
        self.assertEqual(hourly["EnvironmentVariables"], daily["EnvironmentVariables"])
        self.assertEqual((hourly["StartInterval"], daily["StartCalendarInterval"]),
                         (3600, {"Hour": 7, "Minute": 15}))


class TestLive(Base):
    """live=True ends a window on today, and "today" is today alone. Neither ever sets part
    of a day against a whole one."""

    def kpis(self, o):
        return {k["key"]: k for k in o["kpis"]}

    def flat(self, today_views=30, runs=True):
        """100 pageviews a day through yesterday, then a day still being counted."""
        c = db.open_db(self.path)
        for i in range(0, 400):
            n = today_views if i == 0 else 100
            for ev in ("pageview", "*"):
                db.upsert(c, "wae_site_totals_daily", {
                    "day": (TODAY - dt.timedelta(days=i)).isoformat(), "event": ev,
                    "events_count": n, "unique_sessions": n // 10})
        if runs:
            db.start_run(c, "r1", "2026-12-09T15:00:00+00:00")
            db.finish_run(c, "r1", "2026-12-09T15:01:00+00:00", ["wae", "github"], {}, {})
        c.commit()
        c.close()

    def test_live_windows_count_today_and_compare_full_days_only(self):
        self.flat()
        for days in ("7", "30", "90"):
            o = server.overview(self.cfg(), days, "public", live=True)
            n = int(days)
            self.assertEqual((o["live"], o["synced_today"], o["through_day"]),
                             (True, True, "2026-12-08"))
            self.assertEqual((o["window"]["end"], o["window"]["days"]), ("2026-12-09", n))
            self.assertEqual((o["previous_window"]["days"], o["previous_window"]["comparable"]),
                             (n - 1, True))
            k = self.kpis(o)["pageviews"]
            self.assertEqual((k["current"], k["compared"], k["previous"], k["delta_pct"]),
                             (100 * (n - 1) + 30, 100 * (n - 1), 100 * (n - 1), 0.0), days)
            self.assertEqual(self.kpis(o)["visitor_days"]["delta_pct"], 0.0)
            series = o["metrics"]["series"]["pageviews"]
            self.assertEqual((len(series), series[-1]), (n, ["2026-12-09", 30]))
        o = server.overview(self.cfg(), "all", "public", live=True)
        self.assertEqual(self.kpis(o)["pageviews"]["current"], 100 * 399 + 30)

    def test_complete_windows_are_as_before(self):
        seed(self.path)
        cfg = self.cfg()
        before = {(d, s): server.overview(cfg, d, s) for d in server.WINDOWS
                  for s in server.SCOPES}
        today_so_far(self.path)
        for (d, s), old in before.items():
            o = server.overview(cfg, d, s)
            self.assertFalse(o["live"])
            for key in ("window", "previous_window", "funnel", "metrics", "trend_window"):
                self.assertEqual(o[key], old[key], (d, s, key))
            for k, was in zip(o["kpis"], old["kpis"]):
                if k["key"] != "stars":
                    self.assertEqual(k, was)
                    self.assertTrue(k["key"] == "fleet_mau" or k["compared"] == k["current"])

    def test_every_section_counts_today_in_live(self):
        seed(self.path)
        today_so_far(self.path)
        cfg = self.cfg()
        full, live = (server.overview(cfg, "30", "public", live=v) for v in (False, True))
        a, b = self.kpis(full), self.kpis(live)
        for key, more in (("visitor_days", 12), ("pageviews", 30), ("intent", 3),
                          ("downloads", 2)):
            self.assertEqual(b[key]["current"], a[key]["current"] + more, key)
        self.assertEqual((a["stars"]["current"], a["stars"]["gained"], a["stars"]["gained_live"]),
                         (28, 1, 3))
        self.assertEqual((b["stars"]["current"], b["stars"]["gained"], b["stars"]["gained_live"]),
                         (28, 4, 0))
        self.assertEqual(b["stars"]["delta_pct"], a["stars"]["delta_pct"])
        m, n = full["metrics"], live["metrics"]
        self.assertIn("t.co", [r["referrer_host"] for r in n["website"]["top_referrers"]])
        self.assertEqual(n["downloads"]["by_os"][0]["downloads"],
                         m["downloads"]["by_os"][0]["downloads"] + 2)
        self.assertEqual((m["fleet"]["dau_total"], n["fleet"]["dau_total"]), (6, 4))
        self.assertEqual((m["relay"]["hubs_dau"], n["relay"]["hubs_dau"]), (0, 1))
        f, g = ({s["stage"]: s["value"] for s in o["funnel"]} for o in (full, live))
        self.assertEqual((g["Website"] - f["Website"], g["Downloads"] - f["Downloads"]), (12, 2))
        # Averages and day-N rates stop at the last full day.
        self.assertEqual(n["fleet"]["dau_avg_total"], round(6 / 29, 1))
        self.assertEqual(n["relay"]["retention"]["as_of"], "2026-12-08")
        self.assertEqual(n["relay"]["retention"]["all"]["d30"],
                         m["relay"]["retention"]["all"]["d30"])

    def test_today_alone_has_yesterday_for_reference_and_no_change(self):
        self.flat()
        o = server.overview(self.cfg(), "today", "public")
        self.assertTrue(o["live"])
        self.assertEqual(o["window"], {"start": "2026-12-09", "end": "2026-12-09", "days": 1})
        self.assertEqual(o["previous_window"], {"start": "2026-12-08", "end": "2026-12-08",
                                                "days": 1, "comparable": True})
        k = self.kpis(o)["pageviews"]
        self.assertEqual((k["current"], k["compared"], k["previous"], k["delta_pct"]),
                         (30, None, 100, None))
        for k in o["kpis"]:
            self.assertEqual((k["delta_pct"], k["delta_pp"]), (None, None), k["key"])
        self.assertIsNone(self.kpis(o)["fleet_mau"]["dau_avg_delta_pct"])
        self.assertEqual(o["trend_window"], {"start": "2026-12-03", "end": "2026-12-09"})
        self.assertEqual(o["metrics"]["series"]["pageviews"],
                         [[f"2026-12-0{d}", 100] for d in range(3, 9)] + [["2026-12-09", 30]])
        self.assertEqual(o["metrics"]["window"]["days"], 1)

    def test_today_not_synced_is_unknown_not_zero(self):
        seed(self.path)
        star_today(self.path)
        o = server.overview(self.cfg(today=dt.date(2026, 12, 10)), "today", "public")
        k = self.kpis(o)
        self.assertFalse(o["synced_today"])
        for key in server.FLOW_KPIS:
            self.assertIsNone(k[key]["current"], key)
        self.assertEqual(k["stars"]["current"], 28)              # a level: still the newest
        self.assertIsNone(k["stars"]["gained"])
        self.assertIsNone(k["fleet_mau"]["dau_avg"])
        for key, points in o["metrics"]["series"].items():       # no point, not a drop to 0
            self.assertEqual(points[-1], ["2026-12-10", None], key)
            self.assertEqual(points[-2][1] is None, key in server.SPARSE_SERIES, key)
        # 2026-12-09 is only partly stored, so it is no reference either.
        self.assertFalse(o["previous_window"]["comparable"])
        self.assertIsNone(k["pageviews"]["previous"])
        o = server.overview(self.cfg(today=dt.date(2026, 12, 10)), "7", "public", live=True)
        self.assertEqual((o["window"]["end"], o["previous_window"]["days"]), ("2026-12-10", 5))
        self.assertIsNotNone(self.kpis(o)["pageviews"]["current"])
        self.assertIsNone(o["metrics"]["series"]["pageviews"][-1][1])
        # Only GitHub was pulled today: its stars are known, the site's figures are not.
        c = db.open_db(self.path)
        db.start_run(c, "gh", "2026-12-10T01:00:00+00:00")
        db.finish_run(c, "gh", "2026-12-10T01:01:00+00:00", ["github"], {}, {"wae": "HTTP 500"})
        c.commit()
        c.close()
        o = server.overview(self.cfg(today=dt.date(2026, 12, 10)), "today", "public")
        self.assertEqual((o["synced_today"], self.kpis(o)["stars"]["gained"]), (False, 0))
        self.assertEqual([o["metrics"]["series"][k][-1][1] for k in ("pageviews", "stars")],
                         [None, 0])

    def test_live_on_launch_day_and_after_an_outage(self):
        self.flat()
        env = {"PILL_GROWTH_SINCE": "2026-12-09"}
        for days in ("today", "30", "all"):
            o = server.overview(self.cfg(env=env), days, "public", live=True)
            self.assertEqual(o["window"], {"start": "2026-12-09", "end": "2026-12-09",
                                           "days": 1}, days)
            k = self.kpis(o)["pageviews"]
            self.assertEqual((k["current"], k["previous"], k["delta_pct"]), (30, None, None))
            self.assertEqual(o["metrics"]["series"]["pageviews"], [["2026-12-09", 30]])
        o = server.overview(self.cfg(env=dict(env, PILL_GROWTH_SINCE="2026-12-20")), "7",
                            "public", live=True)
        self.assertEqual((o["window"]["days"], self.kpis(o)["pageviews"]["current"]), (0, 0))
        # No Cloudflare pull for two weeks: no full day in the last 7, so no change.
        o = server.overview(self.cfg(today=dt.date(2026, 12, 23)), "7", "public", live=True)
        self.assertFalse(o["previous_window"]["comparable"])
        self.assertIsNone(self.kpis(o)["pageviews"]["delta_pct"])

    def test_http_params_and_clean_output(self):
        seed(self.path)
        today_so_far(self.path)
        with self.serve() as (_cfg, port):
            for q, want in (("days=today", (True, "today")), ("days=7&live=1", (True, "7")),
                            ("days=7&live=true", (True, "7")), ("days=7&live=0", (False, "7"))):
                status, _h, o = self.get_json(port, "/api/overview?" + q)
                self.assertEqual((status, o["live"], o["days"]), (200,) + want, q)
                self.assertNotRegex(json.dumps(o), server.HEX_RE)
                self.assertNotIn(SECRET, json.dumps(o))
            for q in ("live=yes", "live=", "live=1&live=0", "days=1", "days=Today"):
                self.assertEqual(self.get_json(port, "/api/overview?" + q)[0], 400, q)

    def test_empty_store(self):
        for days in ("today", "7", "all"):
            o = server.overview(self.cfg(), days, "public", live=True)
            self.assertTrue(o["empty"])
            self.assertFalse(o["synced_today"])


class TestConfirmedInstalls(Base):
    """The turn of a month, where the update checker's hash starts over."""

    def at(self, days, scope="public", live=False, today=NEW_YEAR):
        return server.overview(self.cfg(today=today, env=LAUNCH_ENV), days, scope, live)

    @staticmethod
    def fleet_kpi(o):
        return {k["key"]: k for k in o["kpis"]}["fleet_mau"]

    def test_new_years_day_still_leads_with_december(self):
        rollover(self.path)
        for days, live in (("7", True), ("30", True), ("all", True), ("today", True),
                           ("30", False), ("all", False)):
            o = self.at(days, live=live)
            f, k = o["metrics"]["fleet"], self.fleet_kpi(o)
            self.assertEqual((k["label"], k["current"], k["mau_period"], f["lead"]),
                             ("Confirmed installs", 32, "2026-12", "2026-12"), (days, live))
            step = {s["stage"]: s for s in o["funnel"]}["Active fleet"]
            self.assertEqual((step["value"], step["detail"]), (32, "Update checker · Dec 2026"))
            if live:
                now, before = f["confirmed"], f["prior_month"]
                self.assertEqual((now["period"], now["total"], now["active"], now["inactive"]),
                                 ("2027-01", 3, 3, 0))
                self.assertEqual((before["period"], before["total"], before["active"],
                                  before["inactive"], before["active_day"]),
                                 ("2026-12", 32, 5, 27, "2026-12-31"))
                self.assertEqual([m["period"] for m in f["months"]], ["2027-01", "2026-12"])
            else:               # complete: December is the window's own month, over
                self.assertEqual((f["confirmed"]["period"], f["confirmed"]["complete"],
                                  f["prior_month"]), ("2026-12", True, None))

    def test_scopes_keep_the_dogfood_hubs_apart(self):
        rollover(self.path)
        for scope, want in (("public", (3, 32)), ("all", (4, 36))):
            f = self.at("30", scope, True)["metrics"]["fleet"]
            self.assertEqual((f["confirmed"]["total"], f["prior_month"]["total"]), want)
            self.assertEqual("redpill" in f["confirmed"]["by_channel"], scope == "all")
        self.assertNotIn("redpill", json.dumps(self.at("30", "public", True)["metrics"]["fleet"]))

    def test_before_the_first_sync_of_the_year_january_is_unknown(self):
        before_the_first_sync(self.path)
        for days in ("today", "7"):
            o = self.at(days, live=True)
            f = o["metrics"]["fleet"]
            self.assertFalse(o["synced_today"])
            self.assertEqual([f["confirmed"][k] for k in ("total", "active", "inactive")],
                             [None] * 3)
            self.assertEqual((f["lead"], self.fleet_kpi(o)["current"]), ("2026-12", 32))
            # Nor does its column of Active hubs have December's.
            self.assertEqual((f["mau"], f["mau_total"]), ({}, None))
            ever = o["metrics"]["relay"]["confirmed_all_time"]
            self.assertEqual((ever["total"], ever["active_1d"], ever["inactive_1d"]),
                             (14, None, None))
            # Nobody has looked today yet: how many remote hubs there are is no 0 either.
            self.assertIsNone(o["metrics"]["relay"]["hubs_dau"])
        self.assertEqual(self.at("7")["metrics"]["relay"]["hubs_dau"], 0)

    def test_what_was_half_read_is_unknown_and_what_was_not_read_too(self):
        half_read(self.path)
        o = self.at("7", live=True, today=LAST_DAY)
        now, relay = o["metrics"]["fleet"]["confirmed"], o["metrics"]["relay"]
        self.assertEqual([now[k] for k in ("total", "active", "inactive")], [None, 5, None])
        self.assertIsNone(self.fleet_kpi(o)["current"])
        kpis, steps = ({k["key"]: k for k in o["kpis"]}, {s["stage"]: s for s in o["funnel"]})
        self.assertEqual([kpis["remote_mau"]["current"], steps["Remote"]["value"],
                          relay["hubs_dau_avg"], relay["confirmed_all_time"]["total"]], [None] * 4)

    def test_remote_hubs_of_all_time(self):
        rollover(self.path)
        live = self.at("7", live=True)["metrics"]["relay"]["confirmed_all_time"]
        self.assertEqual(live, {"since": "2026-12-25", "total": 14, "active_7d": 9,
                                "inactive_7d": 5, "active_1d": 2, "inactive_1d": 12})
        # The window does not change what all time is.
        self.assertEqual(self.at("today")["metrics"]["relay"]["confirmed_all_time"], live)
        self.assertEqual(self.at("30", "all", True)["metrics"]["relay"]["confirmed_all_time"]
                         ["total"], 15)

    def test_the_investor_report_leads_with_the_whole_month(self):
        rollover(self.path)
        params = server.report_params({"from": "2026-12-26", "to": "2027-01-01", "format": "md"})
        md = server.investor_report(self.cfg(today=NEW_YEAR, env=LAUNCH_ENV), params)
        self.assertIn("| Confirmed installs, 2026-12 | 32 | n/a | n/a |", md)
        self.assertIn("**Active fleet**: 32 (confirmed installs, 2026-12)", md)
        self.assertIn("| 2027-01 to date | 3 | 3 | 0 | 2027-01-01 |", md)
        self.assertIn("| 2026-12 | 32 | 5 | 27 | 2026-12-31 | 7.7 |", md)


class TestInstallsAcrossMonths(Base):
    """fleet.cumulative beside the month, and then in its place."""

    def at(self, days, scope="public", live=False, today=None, **env):
        return server.overview(self.cfg(today=today, env=dict(LAUNCH_ENV, **env)), days, scope, live)

    def headline(self, o):
        k = TestConfirmedInstalls.fleet_kpi(o)
        step = {s["stage"]: s for s in o["funnel"]}["Active fleet"]
        self.assertEqual(step["value"], k["current"])
        self.assertIsNone(k["delta_pct"])
        return k["current"], k["mau_period"], k["since_day"], step["detail"]

    def december(self, o):
        """The last whole month before the count across months began, as `months` has it."""
        want = {"period": "2026-12", "period_start": "2026-12-01", "period_end": "2026-12-31",
                "complete": True, "total": 32, "active": 5, "inactive": 27,
                "active_day": "2026-12-31", "avg_daily": 7.7}
        self.assertIn([m for m in o["metrics"]["fleet"]["months"] if m["period"] == "2026-12"],
                      ([], [want]))
        return want

    def test_there_is_no_baseline_without_a_whole_month_before_the_count(self):
        rollover(self.path)                                     # no lasting hash yet
        self.assertIsNone(self.at("30", live=True, today=NEW_YEAR)["metrics"]["fleet"]["baseline"])
        path = self.path + "-later"
        across_months(path, ACROSS)                             # counting starts after December
        o = server.overview(self.cfg(today=ACROSS, env={"PILL_GROWTH_SINCE": "2027-01-02"},
                                     db_path=path), "30", "public", True)
        self.assertEqual(o["metrics"]["fleet"]["cumulative"]["since_day"], "2027-01-04")
        self.assertIsNone(o["metrics"]["fleet"]["baseline"])

    def test_december_leads_until_the_count_across_months_has_reached_it(self):
        across_months(self.path, CATCHING_UP)
        for days, live in (("7", True), ("30", True), ("30", False), ("all", True), ("today", True)):
            o = self.at(days, live=live, today=CATCHING_UP)
            self.assertEqual(self.headline(o), (32, "2026-12", None, "Update checker · Dec 2026"))
            ever = o["metrics"]["fleet"]["cumulative"]
            self.assertEqual((ever["since_day"], ever["total"], ever["leads"]),
                             ("2027-01-04", 3, False), (days, live))
            self.assertEqual(o["metrics"]["fleet"]["baseline"], self.december(o))

    def test_then_it_is_the_headline_and_the_months_stay(self):
        across_months(self.path, ACROSS)
        for days, live in (("7", True), ("30", True), ("all", True), ("today", True)):
            o = self.at(days, live=live, today=ACROSS)
            self.assertEqual(self.headline(o), (41, None, "2027-01-04",
                                                "Update checker · since 4 Jan 2027"))
            f = o["metrics"]["fleet"]
            self.assertEqual(f["cumulative"], {
                "since_day": "2027-01-04", "total": 41, "active_1d": 18, "inactive_1d": 23,
                "active_7d": 21, "inactive_7d": 20, "active_30d": 39, "inactive_30d": 2,
                "leads": True})
            self.assertEqual((f["lead"], f["confirmed"]["total"], f["prior_month"]["total"]),
                             ("2027-01", 25, 33))
            # December is in no window of these but the longest: the count is still read against it.
            self.assertEqual(f["baseline"], self.december(o))
        # Today leads with today's hubs, and yesterday's for reference.
        k = TestConfirmedInstalls.fleet_kpi(o)
        self.assertEqual((k["dau_avg"], k["dau_avg_previous"]), (18, 20))
        self.assertEqual(self.at("30", "all", True, ACROSS)["metrics"]["fleet"]["cumulative"]
                         ["total"], 47)
        public = json.dumps(self.at("30", "public", True, ACROSS)["metrics"]["fleet"])
        self.assertNotIn("redpill", public)

    def test_the_headline_never_falls_while_months_fill_up(self):
        """The fall of 1 January, 32 to 3, on any later day either."""
        seen = []
        for n, day in enumerate(("01-06", "01-07", "01-20", "01-31", "02-01", "02-04", "02-12")):
            path, today = f"{self.path}-{n}", dt.date.fromisoformat("2027-" + day)
            across_months(path, today)
            o = server.overview(self.cfg(today=today, env=LAUNCH_ENV, db_path=path), "30", "public",
                                True)
            seen.append(self.headline(o)[:3])
        self.assertEqual(seen, [
            (32, "2026-12", None), (32, "2026-12", None), (32, "2026-12", None),
            (32, "2027-01", None), (33, "2027-01", None), (33, None, "2027-01-04"),
            (41, None, "2027-01-04")])

    def test_december_leads_until_january_has_reached_it_or_was_read_to_its_end(self):
        """Its last day, and the day after that before the sync that reads it in full, close nothing."""
        jan30, jan31, feb1 = (dt.date(2027, 1, 30), CLOSING, UNCLOSED)
        december, so_far, over = ((32, "2026-12", None, "Update checker · Dec 2026"),
                                  (32, "2027-01", None, "Update checker · Jan 2027 so far"),
                                  (31, "2027-01", None, "Update checker · Jan 2027"))
        for synced, today, count, want in (
                (jan30, jan31, 31, december),               # not synced on its last day
                (jan31, jan31, 31, december),               # synced part way through it
                (jan31, jan31, 32, so_far),                 # and by then as many as in December
                (jan30, feb1, 31, december),                # its last day never synced
                (jan31, feb1, 31, december),                # nor since that day ended
                (jan31, feb1, 32, so_far),
                (feb1, feb1, 31, over)):                    # read to its end: lower, and it leads
            case = (synced, today, count)
            path = self.path + "-".join(map(str, case))
            across_months(path, synced)
            c = db.open_db(path)
            c.execute("UPDATE wae_releases_fleet_periods SET unique_hubs = ? WHERE channel = 'stable' "
                      "AND period_kind IN ('month', 'month_to') AND period_start = '2027-01-01'",
                      (count,))
            c.commit()
            c.close()
            for days, live in (("7", True), ("7", False), ("30", True), ("30", False), ("all", True),
                               ("all", False), ("today", True)):
                o = server.overview(self.cfg(today=today, env=LAUNCH_ENV, db_path=path), days,
                                    "public", live)
                f = o["metrics"]["fleet"]
                months = {m["period"]: m for m in f["months"]}
                self.assertEqual(self.headline(o), want, (case, days, live))
                self.assertEqual(f["baseline"], self.december(o))
                self.assertEqual((months["2027-01"]["total"], months["2027-01"]["complete"]),
                                 (count, want == over), (case, days, live))
                self.assertIn(f["lead"], months)

    def test_before_the_days_first_sync_nobody_is_called_inactive_today(self):
        across_months(self.path, ACROSS)
        o = self.at("today", today=ACROSS + dt.timedelta(days=1))
        self.assertFalse(o["synced_today"])
        ever = o["metrics"]["fleet"]["cumulative"]
        self.assertEqual([ever[k] for k in ("total", "active_1d", "inactive_1d")], [41, None, None])

    def test_no_hash_leaves_the_server(self):
        across_months(self.path, ACROSS)
        for scope in server.SCOPES:
            self.assertNotRegex(json.dumps(self.at("all", scope, True, ACROSS)), r"(00[0-9a-f]{2}){4}")

    def test_the_investor_report_stays_with_the_months(self):
        """It is for a period already over, which a count that runs on cannot be read back for."""
        across_months(self.path, ACROSS)
        params = server.report_params({"from": "2027-01-01", "to": "2027-01-31", "format": "md"})
        md = server.investor_report(self.cfg(today=ACROSS, env=LAUNCH_ENV), params)
        self.assertIn("**Active fleet**: 33 (confirmed installs, 2027-01)", md)
        self.assertNotIn("across months", md)


class TestX(Base):
    """The X account beside the rest: as last read, unknown where nobody read it."""

    def setUp(self):
        super().setUp()
        seed(self.path)

    def x(self, days="30", live=False, **kw):
        o = server.overview(self.cfg(**kw), days, "public", live)
        return {k["key"]: k for k in o["kpis"]}["x_followers"], o["metrics"]["discovery"]["x"], o

    def pick(self, obj, *names):
        return [obj[n] for n in names]

    HEAD = ("current", "compared", "previous", "delta_pct", "gained", "gained_from", "gained_live",
            "live_from", "day")

    def test_the_headline_is_the_last_count_and_the_change_full_days(self):
        x_snapshots(self.path)
        k, x, o = self.x()
        self.assertEqual((k["label"], self.pick(k, *self.HEAD)), ("X followers", [
            1264, 1259, 1049, 20.0, 210, "2026-11-08", 5, "2026-12-08", "2026-12-09"]))
        self.assertEqual(self.pick(o["x_live"], "followers", "posts_total", "captured_at"),
                         [1264, 79, "2026-12-09T06:05:00Z"])
        # 29 of the 30 days, 11-20 being unknown; today's 44 impressions are not in yet.
        self.assertEqual(self.pick(x, "impressions", "profile_visits", "engagements", "likes",
                                   "replies", "reposts", "bookmarks", "new_follows",
                                   "content_days", "posts_total_gained"),
                         [12360, 174, 580, 232, 87, 58, 116, 203, 29, 30])
        s = o["metrics"]["series"]
        self.assertEqual([dict(map(tuple, s[k]))["2026-11-20"] for k in server.X_SERIES], [None] * 2)
        self.assertEqual((s["x_followers"][-1], s["x_impressions"][-1]),
                         (["2026-12-08", 1259], ["2026-12-08", 570]))

    def test_live_and_today(self):
        x_snapshots(self.path)
        today_so_far(self.path)
        k, x, o = self.x(live=True)
        self.assertEqual(self.pick(k, *self.HEAD), [
            1264, 1259, 1056, 19.2, 208, "2026-11-09", None, "2026-12-09", "2026-12-09"])
        self.assertEqual((x["impressions"], x["content_days"]), (12360 - 280 + 44, 29))
        self.assertEqual(o["metrics"]["series"]["x_impressions"][-1], ["2026-12-09", 44])
        k, x, o = self.x("today")
        self.assertEqual(self.pick(k, *self.HEAD), [
            1264, None, 1259, None, 5, "2026-12-08", None, "2026-12-09", "2026-12-09"])
        self.assertEqual((x["impressions"], x["likes"], x["replies"]), (44, 1, None))
        self.assertEqual([v for _d, v in o["metrics"]["series"]["x_followers"]],
                         [1224 + 7 * i for i in range(6)] + [1264])
        # The morning after, before anyone read it: the last count, and nothing said of today.
        k, x, o = self.x("today", today=dt.date(2026, 12, 10))
        self.assertEqual(self.pick(k, *self.HEAD), [
            1264, None, None, None, None, "2026-12-09", None, "2026-12-09", "2026-12-09"])
        self.assertEqual((x["impressions"], x["content_days"]), (None, 0))
        self.assertEqual(o["metrics"]["series"]["x_followers"][-1], ["2026-12-10", None])

    def test_yesterday_is_yesterdays_own_count(self):
        x_snapshots(self.path, last="2026-12-06")
        k, _x, _o = self.x("today")
        self.assertEqual(self.pick(k, "current", "previous", "gained", "gained_from"),
                         [1264, None, 19, "2026-12-06"])

    def test_no_snapshot_is_unknown_everywhere(self):
        for days, live in (("30", False), ("30", True), ("today", True), ("all", False)):
            k, x, o = self.x(days, live)
            self.assertEqual({k[n] for n in self.HEAD}, {None}, days)
            self.assertEqual({v for n, v in x.items() if n not in ("handle", "content_days")}, {None})
            self.assertEqual(set(o["x_live"].values()), {None})
            for key in server.X_SERIES:
                self.assertEqual({v for _d, v in o["metrics"]["series"][key]}, {None}, (days, key))

    def test_counting_from_the_launch_day(self):
        x_snapshots(self.path)
        env = {"PILL_GROWTH_SINCE": "2026-12-01"}
        k, x, _o = self.x(env=env)
        self.assertEqual(self.pick(k, "current", "previous", "gained", "gained_from"),
                         [1264, None, 56, "2026-11-30"])
        self.assertEqual((x["content_days"], x["promoted_impressions"]), (8, 33000))
        self.assertEqual(self.x("all", env=env)[1], x)

    def test_promoted_moves_no_other_figure(self):
        x_snapshots(self.path)
        before = self.x()[2]
        c = db.open_db(self.path)
        put_x(c, {"day": "2026-12-05", "promoted_impressions": 50000}, "2026-12-09T07:00:00Z")
        c.commit()
        c.close()
        after = self.x()[2]
        for o, want in ((before, 33000), (after, 83000)):
            self.assertEqual(o["metrics"]["discovery"]["x"].pop("promoted_impressions"), want)
            for part in (o["metrics"]["discovery"]["x"], o["x_live"]):
                part.pop("captured_at")                          # the last read moved on
            o.pop("generated_at")
        self.assertEqual(after, before)
        self.assertNotIn("83000", json.dumps(after))

    def test_the_rest_of_the_dashboard_does_not_move(self):
        want = {(d, live): self.x(d, live)[2] for d in ("7", "30", "all") for live in (False, True)}
        x_snapshots(self.path)
        for (d, live), old in want.items():
            o = self.x(d, live)[2]
            self.assertEqual(o["funnel"], old["funnel"])
            self.assertEqual([k for k in o["kpis"] if k["key"] != "x_followers"],
                             [k for k in old["kpis"] if k["key"] != "x_followers"])
            for part in ("website", "downloads", "fleet", "relay"):
                self.assertEqual(o["metrics"][part], old["metrics"][part])

    def test_an_import_while_the_dashboard_runs_and_a_sync_without_one(self):
        """What the daily routine does, then what Sync now does with no file to read."""
        sources = {"wae": {"status": "ok"}, "x": {"status": "skipped", "reason": "import-x"}}
        cfg = self.cfg(sync_runner=lambda *_a: (0, json.dumps({"day": "2026-12-09",
                                                               "sources": sources}), ""))
        with self.serve(cfg) as (_cfg, port):
            read = lambda: self.get_json(port, "/api/overview?days=30")[2]["x_live"]  # noqa: E731
            self.assertIsNone(read()["followers"])
            x_snapshots(self.path)
            self.assertEqual(read()["followers"], 1264)
            status, body = server.run_sync(cfg)
            self.assertEqual((status, body["ok"], body["sources_skipped"]), (200, True, 1))


class TestSync(Base):
    def post_sync(self, port, headers):
        status, h, body = self.req(port, "POST", "/api/sync", body=b"", headers=headers)
        return status, h, json.loads(body.decode())

    def same_origin(self, port, **extra):
        return dict({"X-Pill-Growth": "1", "Origin": f"http://127.0.0.1:{port}",
                     "Sec-Fetch-Site": "same-origin"}, **extra)

    def test_csrf_guards(self):
        calls = []
        cfg = self.cfg(sync_runner=lambda *a: calls.append(a) or (0, SYNC_OK, ""))
        with self.serve(cfg) as (_cfg, port):
            for headers in ({}, {"X-Pill-Growth": "0"},
                            {"Origin": f"http://127.0.0.1:{port}"},
                            self.same_origin(port, Origin="https://evil.example"),
                            self.same_origin(port, Origin=f"https://127.0.0.1:{port}.evil"),
                            self.same_origin(port, Origin="null"),
                            self.same_origin(port, **{"Sec-Fetch-Site": "cross-site"}),
                            self.same_origin(port, **{"Sec-Fetch-Site": "same-site"})):
                status, h, body = self.post_sync(port, headers)
                self.assertEqual(status, 403, headers)
                self.assertFalse(body["ok"])
                self.assertEqual(h["cache-control"], "no-store")
            self.assertEqual(calls, [])
            # Header only (curl on the box: no Origin, no Sec-Fetch-Site) is allowed.
            status, _h, body = self.post_sync(port, {"X-Pill-Growth": "1"})
            self.assertEqual(status, 200)
            status, _h, body = self.post_sync(port, self.same_origin(port))
            self.assertEqual(status, 200)
        self.assertEqual(len(calls), 2)
        self.assertEqual(calls[0][0], self.path)
        self.assertTrue(body["ok"])
        self.assertFalse(body["partial"])
        self.assertEqual((body["sources_ok"], body["sources_skipped"], body["sources_error"]),
                         (2, 1, 0))
        self.assertNotIn("summary", json.dumps(body))
        self.assertNotIn("/x", json.dumps(body))

    def test_behind_tailnet_name_origin(self):
        cfg = self.cfg(sync_runner=lambda *a: (0, SYNC_OK, ""), allowed_hosts=[EXTRA_HOST])
        with self.serve(cfg) as (_cfg, port):
            status, _h, _b = self.post_sync(port, {"Host": EXTRA_HOST, "X-Pill-Growth": "1",
                                                   "Origin": f"https://{EXTRA_HOST}",
                                                   "Sec-Fetch-Site": "same-origin"})
            self.assertEqual(status, 200)

    def test_unconfigured_tailnet_name_refused(self):
        calls = []
        cfg = self.cfg(sync_runner=lambda *a: calls.append(a) or (0, SYNC_OK, ""))
        with self.serve(cfg) as (_cfg, port):
            status, _h, _b = self.req(port, "POST", "/api/sync", body=b"",
                                      headers={"Host": EXTRA_HOST, "X-Pill-Growth": "1",
                                               "Origin": f"https://{EXTRA_HOST}",
                                               "Sec-Fetch-Site": "same-origin"})
            self.assertEqual(status, 421)
        self.assertEqual(calls, [])

    def test_single_flight(self):
        entered, release = threading.Event(), threading.Event()

        def slow(*_a):
            entered.set()
            release.wait(10)
            return 0, SYNC_OK, ""

        cfg = self.cfg(sync_runner=slow)
        with self.serve(cfg) as (_cfg, port):
            first = {}
            t = threading.Thread(target=lambda: first.update(
                r=self.post_sync(port, self.same_origin(port))))
            t.start()
            self.assertTrue(entered.wait(10))
            status, _h, body = self.post_sync(port, self.same_origin(port))
            self.assertEqual((status, body), (409, {"ok": False,
                                                    "error": "sync already in progress"}))
            release.set()
            t.join(10)
            self.assertEqual(first["r"][0], 200)
            status, _h, _b = self.post_sync(port, self.same_origin(port))
            self.assertEqual(status, 200)               # the lock was released

    def test_errors_are_redacted(self):
        bad = (1, "", f"Traceback (most recent call last):\ngrowth: GitHub 401 for {SECRET} at "
                      f"{PLANTED_IP} hash {PLANTED_HEX}")
        cfg = self.cfg(sync_runner=lambda *a: bad)
        with self.serve(cfg) as (_cfg, port):
            status, _h, body = self.post_sync(port, self.same_origin(port))
        self.assertEqual(status, 500)
        self.assertFalse(body["ok"])
        text = json.dumps(body)
        for s in (SECRET, PLANTED_IP, PLANTED_HEX, "Traceback"):
            self.assertNotIn(s, text)
        self.assertIn("GitHub 401", text)

    def test_partial_failure_and_runner_crash(self):
        partial = json.dumps({"day": "2026-12-09", "sources": {
            "github": {"status": "error", "error": f"401 {SECRET} via {PLANTED_IP}"},
            "wae": {"status": "ok"}}})
        cfg = self.cfg(sync_runner=lambda *a: (1, partial, ""))
        with self.serve(cfg) as (_cfg, port):
            status, _h, body = self.post_sync(port, self.same_origin(port))
        self.assertEqual(status, 200)
        self.assertEqual((body["ok"], body["partial"], body["sources_error"]), (False, True, 1))
        self.assertNotIn(SECRET, json.dumps(body))
        self.assertNotIn(PLANTED_IP, json.dumps(body))

        def boom(*_a):
            raise RuntimeError(f"secret {SECRET}")

        with self.serve(self.cfg(sync_runner=boom)) as (_cfg, port):
            status, _h, body = self.post_sync(port, self.same_origin(port))
        self.assertEqual(status, 500)
        self.assertEqual(body, {"ok": False, "error": "snapshot could not start (RuntimeError)"})

    def test_default_runner_command(self):
        seen = {}

        def fake_run(argv, **kw):
            seen.update(argv=argv, kw=kw)

            class P:
                returncode, stdout, stderr = 0, SYNC_OK, ""
            return P()

        orig = server.subprocess.run
        server.subprocess.run = fake_run
        try:
            code, out, _err = server.default_sync_runner("/tmp/g.sqlite3", True, {"A": "1"})
        finally:
            server.subprocess.run = orig
        self.assertEqual(code, 0)
        self.assertEqual(seen["argv"][1:], ["-I", "-B", server.GROWTH_ENTRY, "snapshot", "--json",
                                            "--db", "/tmp/g.sqlite3", "--no-r2"])
        self.assertEqual(seen["kw"]["env"], {"A": "1"})
        with mock.patch.object(server.subprocess, "run", fake_run):
            server.default_sync_runner("/tmp/g.sqlite3", True, {}, sources="wae")
        self.assertEqual(seen["argv"][-3:], ["--sources", "wae", "--no-r2"])


# --- investor report ---------------------------------------------------------------------------------

class TestInvestorReport(Base):
    def setUp(self):
        super().setUp()
        seed(self.path)

    Q = "/api/investor-report?from=2026-11-10&to=2026-12-09"

    def test_formats_headers_and_downloads(self):
        with self.serve() as (_cfg, port):
            for fmt, ctype in (("html", "text/html; charset=utf-8"),
                               ("md", "text/markdown; charset=utf-8"),
                               ("json", "application/json; charset=utf-8"),
                               ("csv", "text/csv; charset=utf-8")):
                status, h, body = self.req(port, "GET", f"{self.Q}&format={fmt}")
                self.assertEqual((status, h["content-type"]), (200, ctype), fmt)
                self.assertNotIn("content-disposition", h)
                self.assertEqual(h["x-frame-options"], "DENY")
                self.assertEqual(h["cache-control"], "no-store")
                text = body.decode()
                self.assertNotIn("redpill", text.lower())
                for bad in HUB_HASHES + (STAR_HASH, SECRET):
                    self.assertNotIn(bad, text)
                self.assertIsNone(investor.HEX_RE.search(text))
                status, h, _ = self.req(port, "GET", f"{self.Q}&format={fmt}&download=1")
                self.assertEqual(h["content-disposition"],
                                 f'attachment; filename="pill-growth-2026-11-10-to-2026-12-09.'
                                 f'{fmt}"')
            status, h, body = self.req(port, "GET", self.Q)   # html by default
            self.assertEqual(h["content-type"], "text/html; charset=utf-8")
            data = json.loads(self.req(port, "GET", self.Q + "&format=json")[2])
            self.assertEqual(data["scope"], "public")
            k = {x["key"]: x for x in data["kpis"]}
            self.assertEqual(k["downloads"]["current"], 30)    # redpill download left out

    def test_launch_cutoff_from_env(self):
        p = server.report_params({"from": "2026-10-20", "to": "2026-12-09", "format": "json"})
        k = lambda d: {x["key"]: x["current"] for x in d["kpis"]}  # noqa: E731
        before = json.loads(server.investor_report(self.cfg(), p))
        self.assertEqual(k(before)["pageviews"], 250)
        env = {"GITHUB_TOKEN": SECRET, "PILL_GROWTH_SINCE": "2026-12-01"}
        after = json.loads(server.investor_report(self.cfg(env=env), p))
        self.assertEqual(after["period"]["from"], "2026-12-01")
        self.assertEqual(k(after)["pageviews"], 150)

    def test_todays_stars_stay_out_of_an_earlier_period(self):
        star_today(self.path)
        def stars(to):
            p = server.report_params({"from": "2026-11-09", "to": to, "format": "json"})
            d = json.loads(server.investor_report(self.cfg(), p))
            k = {x["key"]: x["current"] for x in d["kpis"]}
            return k["github_stars"], k["new_stars"], [g["stars"] for g in d["github"]]
        self.assertEqual(stars("2026-12-08"), (25, 1, [25]))     # through the last full day
        self.assertEqual(stars("2026-12-04"), (10, 0, [10]))
        self.assertEqual(stars("2026-12-09"), (28, 4, [28]))     # today only when asked for

    def test_embed_allows_same_origin_framing_only(self):
        with self.serve() as (_cfg, port):
            _s, h, _b = self.req(port, "GET", self.Q + "&format=html&embed=1")
            self.assertEqual(h["x-frame-options"], "SAMEORIGIN")
            self.assertIn("frame-ancestors 'self'", h["content-security-policy"])
            _s, h, _b = self.req(port, "GET", self.Q + "&format=json&embed=1")
            self.assertEqual(h["x-frame-options"], "DENY")
            self.assertIn("frame-ancestors 'none'", h["content-security-policy"])

    def test_scope_all_and_bad_params_refused(self):
        with self.serve() as (_cfg, port):
            for q in ("&scope=all", "&scope=everything", "&format=pdf", "&title=" + "x" * 121):
                status, _h, body = self.get_json(port, self.Q + q)
                self.assertEqual(status, 400, q)
                self.assertFalse(body["ok"])
            for q in ("from=2026-12-09&to=2026-11-10", "from=2026-13-01&to=2026-12-01",
                      "from=2025-01-01&to=2026-12-09", "to=2026-12-09", "from=x&to=y",
                      "from=2026-11-10&from=2026-11-11&to=2026-12-09"):
                status, _h, _b = self.req(port, "GET", "/api/investor-report?" + q)
                self.assertEqual(status, 400, q)
            status, _h, _b = self.req(port, "GET", self.Q + "&scope=public&format=md")
            self.assertEqual(status, 200)

    def test_title_and_note_are_escaped(self):
        title, note = XSS, '<img src=x onerror="alert(1)"> & "quoted"'
        with self.serve() as (_cfg, port):
            path = (self.Q + "&format=html&title=" + _q(title) + "&note=" + _q(note))
            status, _h, body = self.req(port, "GET", path)
        self.assertEqual(status, 200)
        text = body.decode()
        self.assertNotIn("<script>alert", text)
        self.assertNotIn("<img src=x", text)
        self.assertIn("&lt;script&gt;alert(1)&lt;/script&gt;", text)
        self.assertIn("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;", text)
        self.assertNotIn("<script", text)

    def test_post_json_and_form(self):
        with self.serve() as (_cfg, port):
            body = json.dumps({"from": "2026-11-10", "to": "2026-12-09", "format": "md",
                               "title": "Q4", "note": "Hi", "download": True}).encode()
            status, h, out = self.req(port, "POST", "/api/investor-report", body=body,
                                      headers={"Content-Type": "application/json",
                                               "Origin": f"http://127.0.0.1:{port}"})
            self.assertEqual((status, h["content-type"]), (200, "text/markdown; charset=utf-8"))
            self.assertIn("attachment", h["content-disposition"])
            self.assertTrue(out.decode().startswith("# Q4"))
            form = b"from=2026-11-10&to=2026-12-09&format=csv"
            status, h, _ = self.req(port, "POST", "/api/investor-report", body=form,
                                    headers={"Content-Type":
                                             "application/x-www-form-urlencoded"})
            self.assertEqual((status, h["content-type"]), (200, "text/csv; charset=utf-8"))
            for headers, want in (({"Content-Type": "application/json",
                                    "Origin": "https://evil.example"}, 403),
                                  ({"Content-Type": "application/json",
                                    "Sec-Fetch-Site": "cross-site"}, 403),
                                  ({"Content-Type": "text/xml"}, 415)):
                status, _h, _ = self.req(port, "POST", "/api/investor-report", body=body,
                                         headers=headers)
                self.assertEqual(status, want, headers)
            status, _h, _ = self.req(port, "POST", "/api/investor-report",
                                     body=json.dumps({"from": "2026-11-10", "to": "2026-12-09",
                                                      "scope": "all"}).encode(),
                                     headers={"Content-Type": "application/json"})
            self.assertEqual(status, 400)
            status, _h, _ = self.req(port, "POST", "/api/investor-report", body=b"[1]",
                                     headers={"Content-Type": "application/json"})
            self.assertEqual(status, 400)

    def test_fail_closed_guard_is_inherited(self):
        with self.serve() as (_cfg, port):
            for q in ("&title=" + PLANTED_HEX, "&note=" + _q(SECRET), "&note=redpill+build"):
                status, h, body = self.get_json(port, self.Q + "&format=md" + q)
                self.assertEqual(status, 422, q)
                self.assertFalse(body["ok"])
                self.assertIn("refusing", body["error"])
                self.assertNotIn(SECRET, json.dumps(body))
                self.assertEqual(h["content-type"], "application/json; charset=utf-8")

    def test_report_params_unit(self):
        p = server.report_params({"from": "2026-11-10", "to": "2026-12-09", "embed": "1",
                                  "format": "md"})
        self.assertFalse(p["embed"])                    # only html is ever framed
        p = server.report_params({"from": "2026-01-01", "to": "2026-12-31"})
        self.assertEqual((p["format"], p["title"], p["download"]), ("html", None, False))
        with self.assertRaises(server.BadRequest):
            server.report_params({"from": "2026-01-01", "to": "2026-12-31", "title": "a\x07b"})


class TestLastFullDay(Base):
    def test_flat_series_with_an_empty_today_is_flat(self):
        """P1-1: today is still being collected; it must not pull the change down."""
        c = db.open_db(self.path)
        for i in range(1, 201):
            day = (TODAY - dt.timedelta(days=i)).isoformat()
            for ev in ("pageview", "*"):
                db.upsert(c, "wae_site_totals_daily", {"day": day, "event": ev,
                                                       "events_count": 100,
                                                       "unique_sessions": 10})
        c.commit()
        c.close()
        for days in ("7", "30", "90"):
            o = server.overview(self.cfg(), days, "public")
            k = {x["key"]: x for x in o["kpis"]}
            self.assertEqual(o["window"]["end"], "2026-12-08")
            self.assertEqual(k["pageviews"]["current"], 100 * int(days))
            self.assertEqual(k["pageviews"]["delta_pct"], 0.0, days)
            self.assertEqual(k["visitor_days"]["delta_pct"], 0.0, days)
            self.assertNotIn(TODAY.isoformat(), [d for d, _v in o["metrics"]["series"]["pageviews"]])


    def flat_store(self, partial_day):
        """100 pageviews a day up to partial_day, which holds only 30 (still collecting)."""
        c = db.open_db(self.path)
        for i in range(0, 200):
            day = partial_day - dt.timedelta(days=i)
            n = 30 if i == 0 else 100
            for ev in ("pageview", "*"):
                db.upsert(c, "wae_site_totals_daily", {"day": day.isoformat(), "event": ev,
                                                       "events_count": n,
                                                       "unique_sessions": n // 10})
        c.commit()
        return c

    def add_run(self, c, run_id, started, ok, finished=True):
        db.start_run(c, run_id, started)
        if finished:
            db.finish_run(c, run_id, started[:11] + "03:20:00+00:00", ok, {}, {})
        c.commit()

    def check_flat(self, today, through):
        cfg = self.cfg(today=today)
        for days in ("7", "30", "90"):
            o = server.overview(cfg, days, "public")
            k = {x["key"]: x for x in o["kpis"]}
            self.assertEqual((o["through_day"], o["window"]["end"]), (through, through), days)
            self.assertEqual(k["pageviews"]["current"], 100 * int(days), days)
            self.assertEqual(k["pageviews"]["delta_pct"], 0.0, days)

    def test_window_ends_before_the_latest_wae_snapshot_day(self):
        """Review 2 P2: between midnight UTC and the daily snapshot, yesterday is partial."""
        today = dt.date(2026, 12, 10)
        c = self.flat_store(dt.date(2026, 12, 9))          # 2026-12-09 holds 30 of 100
        self.add_run(c, "r1", "2026-12-09T03:15:00Z", ["wae", "github"])
        # Ignored: a run still going, and a later run whose WAE pull failed.
        self.add_run(c, "r2", "2026-12-10T03:15:00Z", ["wae"], finished=False)
        self.add_run(c, "r3", "2026-12-10T02:00:00Z", ["github"])
        c.close()
        self.check_flat(today, "2026-12-08")
        # The next snapshot finishes: 2026-12-09 is now whole.
        c = db.open_db(self.path)
        db.upsert(c, "wae_site_totals_daily", {"day": "2026-12-09", "event": "pageview",
                                               "events_count": 100, "unique_sessions": 10})
        db.finish_run(c, "r2", "2026-12-10T03:20:00+00:00", ["wae"], {}, {})
        c.commit()
        c.close()
        self.check_flat(today, "2026-12-09")

    def test_never_later_than_yesterday(self):
        c = self.flat_store(dt.date(2026, 12, 9))
        self.add_run(c, "r1", "2026-12-12T03:15:00Z", ["wae"])  # a clock ahead never passes yesterday
        c.close()
        self.assertEqual(server.overview(self.cfg(today=dt.date(2026, 12, 10)), "7", "public")
                         ["through_day"], "2026-12-09")


class TestHardening(Base):
    def test_scrub_keys(self):
        out = server.scrub({PLANTED_IP: 1, "deadbeef" * 3: {SECRET: 2}, "ok": 3}, [SECRET])
        self.assertEqual(out, {"[redacted]": {"***": 2}, "ok": 3})

    def test_r2_presence_never_reads_a_secret(self):
        full = dict.fromkeys(server.R2_ENVS, "x")
        self.assertTrue(server.r2_present(full, run=lambda *a, **k: self.fail("ran")))
        self.assertFalse(server.r2_present({}, platform="linux"))
        calls = []

        def run(argv, **kw):
            calls.append(argv)

            class P:
                returncode = 0
            return P()

        self.assertTrue(server.r2_present({"R2_GROWTH_ENDPOINT": "x"}, run=run, platform="darwin"))
        self.assertEqual([c[-1] for c in calls], ["access_key_id", "secret_access_key"])
        for argv in calls:
            self.assertNotIn("-w", argv)
            self.assertNotIn("-g", argv)
        missing = lambda argv, **kw: type("P", (), {"returncode": 44})()  # noqa: E731
        self.assertFalse(server.r2_present({}, run=missing, platform="darwin"))
        cfg = server.Config(db_path=self.path, env=full)
        self.assertTrue(cfg.r2_configured())
        self.assertFalse(hasattr(cfg, "_r2_secret"))

    def test_bind_host_must_be_loopback_or_tailnet(self):
        for ok in ("127.0.0.1", "127.8.0.1", "::1", "[::1]", "100.64.0.1", "100.127.255.254",
                   "fd7a:115c:a1e0::1", "localhost"):
            server.check_bind_host(ok)
        for bad in ("0.0.0.0", "::", "192.168.1.5", "10.0.0.2", "8.8.8.8", "100.128.0.1",
                    "fd00::1", "example.com", EXTRA_HOST, ""):
            with self.assertRaises(ValueError, msg=bad):
                server.check_bind_host(bad)
        with self.assertRaises(SystemExit):
            with mock.patch("sys.stderr"):
                server.main(["--host", "0.0.0.0", "--port", "8499"])
        with self.assertRaises(ValueError):
            server.make_server(self.cfg(), "0.0.0.0", 0)

    def test_ipv6_loopback_server(self):
        try:
            probe = socket.socket(socket.AF_INET6, socket.SOCK_STREAM)
            probe.bind(("::1", 0))
            probe.close()
        except OSError:
            self.skipTest("no IPv6 loopback here")
        cfg = self.cfg()
        srv = server.make_server(cfg, "::1", 0)
        cfg.port = srv.server_address[1]
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        try:
            conn = http.client.HTTPConnection("::1", cfg.port, timeout=10)
            conn.request("GET", "/healthz")
            r = conn.getresponse()
            self.assertEqual(r.status, 200)
            r.read()
            conn.close()
        finally:
            srv.shutdown()
            srv.server_close()

    def raw(self, port, data):
        with socket.create_connection(("127.0.0.1", port), timeout=10) as sock:
            sock.sendall(data)
            out = b""
            while True:
                chunk = sock.recv(65536)
                if not chunk:
                    break
                out += chunk
        return out

    def test_malformed_and_oversized_request_lines(self):
        with self.serve() as (_cfg, port):
            for data, code in ((b"GARBAGE\r\n\r\n", b"400"),
                               # exactly one byte over the limit, so nothing is left unread (no RST)
                               (b"GET /" + b"a" * (65537 - 5), b"414"),
                               (b"GET / HTTP/9.9\r\nHost: 127.0.0.1\r\n\r\n", b"505")):
                out = self.raw(port, data)
                head = out.split(b"\r\n\r\n")[0].lower()
                self.assertTrue(out.startswith(b"HTTP/1.1 " + code), out[:80])
                self.assertIn(b"x-content-type-options: nosniff", head)
                self.assertIn(b"connection: close", head)
                self.assertNotIn(b"traceback", out.lower())
            status, _h, _b = self.req(port, "GET", "/healthz")     # still serving
            self.assertEqual(status, 200)

    def test_refused_methods_and_hosts_close_the_connection(self):
        with self.serve() as (_cfg, port):
            for method in ("PUT", "PATCH", "DELETE", "OPTIONS"):
                status, h, _b = self.req(port, method, "/api/sync", body=b"GET /healthz HTTP/1.1",
                                         headers={"Content-Length": "21"})
                self.assertEqual((status, h.get("connection")), (405, "close"), method)
            for method in ("GET", "POST", "PUT"):
                status, h, _b = self.req(port, method, "/healthz",
                                         headers={"Host": "evil.example"})
                self.assertEqual((status, h.get("connection")), (421, "close"), method)

    def test_get_with_a_body_closes_the_connection(self):
        with self.serve() as (_cfg, port):
            _s, h, _b = self.req(port, "GET", "/healthz", body=b"x",
                                 headers={"Content-Length": "1"})
            self.assertEqual(h.get("connection"), "close")
            _s, h, _b = self.req(port, "GET", "/healthz")
            self.assertNotEqual(h.get("connection"), "close")

    def test_sync_lock_busy_is_409(self):
        busy = (1, "", "growth: another growth.py run is using /x/g.sqlite3; try again when it ends")
        with self.serve(self.cfg(sync_runner=lambda *a: busy)) as (_cfg, port):
            status, _h, body = self.req(port, "POST", "/api/sync", body=b"",
                                        headers={"X-Pill-Growth": "1"})
        self.assertEqual(status, 409)
        self.assertEqual(json.loads(body), {"ok": False, "error": "a snapshot is already running"})

    def test_store_error_is_500_and_refusal_is_422(self):
        seed(self.path)
        q = "/api/investor-report?from=2026-11-09&to=2026-12-08&format=md"
        with self.serve() as (_cfg, port):
            with mock.patch.object(server.investor, "build",
                                   side_effect=server.GrowthError("database is locked")):
                status, _h, body = self.get_json(port, q)
            self.assertEqual((status, body["ok"]), (500, False))
            status, _h, body = self.get_json(port, q + "&note=redpill")
            self.assertEqual(status, 422)


class TestScrub(unittest.TestCase):
    def test_scrub(self):
        obj = {"referrer": "10.1.2.3", "v6": "fe80::1ff:fe23:4567:890a", "version": "1.2.3.4",
               "when": "2026-12-09T12:00:00+00:00", "h": "x" + "ab" * 10,
               "list": [f"token {SECRET}", "fine"], "n": 5}
        out = server.scrub(obj, [SECRET])
        self.assertEqual(out["referrer"], "[redacted]")
        self.assertEqual(out["v6"], "[redacted]")
        self.assertEqual(out["version"], "1.2.3.4")
        self.assertEqual(out["when"], "2026-12-09T12:00:00+00:00")
        self.assertEqual(out["list"], ["token ***", "fine"])
        self.assertEqual(out["n"], 5)
        self.assertEqual(server.scrub_text("hash " + "0" * 16), "hash [redacted]")


def _q(s):
    import urllib.parse
    return urllib.parse.quote(s, safe="")


if __name__ == "__main__":
    unittest.main()
