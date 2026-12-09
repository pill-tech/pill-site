"""Offline tests for ops/growth: fake HTTP, temporary SQLite, no network.

Run: python3 -I -m unittest discover -s ops/growth -p 'test_*.py' -v
"""
import contextlib
import datetime as dt
import gzip
import hashlib
import importlib
import io
import json
import os
import re
import sqlite3
import stat
import subprocess
import sys
import tempfile
import unittest
import urllib.parse

HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location("growth_entry", os.path.join(HERE, "growth.py"))
_entry = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_entry)
_entry.load()
P = _entry.PACKAGE
net = importlib.import_module(P + ".net")
db = importlib.import_module(P + ".db")
sources = importlib.import_module(P + ".sources")
wae = importlib.import_module(P + ".wae")
r2 = importlib.import_module(P + ".r2")
report = importlib.import_module(P + ".report")
investor = importlib.import_module(P + ".investor")
cli = importlib.import_module(P + ".cli")

UTC = dt.timezone.utc
NOW = dt.datetime(2026, 12, 9, 12, 0, 0, tzinfo=UTC)
GH = "https://api.github.com"


def J(obj, status=200, headers=None):
    return status, dict(headers or {}), json.dumps(obj).encode()


class FakeHTTP:
    """Routes by method + longest URL prefix; records every call."""

    def __init__(self):
        self.routes, self.calls = [], []

    def add(self, method, prefix, answer):
        self.routes.append((method, prefix, answer))
        return self

    def __call__(self, method, url, headers, body, timeout):
        self.calls.append((method, url, headers, body))
        best = None
        for m, p, a in self.routes:
            if m == method and url.startswith(p) and (best is None or len(p) > len(best[0])):
                best = (p, a)
        if best is None:
            raise AssertionError(f"unexpected {method} {url}")
        a = best[1]
        return a(method, url, headers, body) if callable(a) else a


def make_ctx(http=None, env=None, now=NOW, run=None):
    sleeps = []
    ctx = net.Ctx(transport=http or FakeHTTP(), env=dict(env or {}), now=lambda: now_box[0],
                  sleep=sleeps.append, run=run or no_cli, home=tempfile.mkdtemp())
    now_box = [now]
    ctx.sleeps, ctx.now_box = sleeps, now_box
    return ctx


def no_cli(argv, **kw):
    raise FileNotFoundError(argv[0])


class TmpDir(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.dbpath = os.path.join(self.tmp.name, "state", "growth.sqlite3")

    def conn(self):
        c = db.open_db(self.dbpath)
        self.addCleanup(c.close)
        return c


def table_rows(conn):
    out = {}
    for t, (cols, _pk, _d) in db.TABLES.items():
        out[t] = [tuple(r) for r in conn.execute(
            f"SELECT {', '.join(cols)} FROM {t} ORDER BY {', '.join(cols)}")]
    return out


# --- token hygiene --------------------------------------------------------------------

class TestTokens(unittest.TestCase):
    def test_clean_token(self):
        self.assertEqual(net.clean_token("  tok_123\n", "T"), "tok_123")
        for bad in ("a b", "a\nb", "a\x00b", "töken", "", "   "):
            with self.assertRaises(net.GrowthError) as e:
                net.clean_token(bad, "T")
            if bad.strip():
                self.assertNotIn(bad.strip(), str(e.exception))

    def test_redact_plain_and_url_encoded(self):
        s = "k+y/=1"
        text = f"url?apikey={urllib.parse.quote(s, safe='')} raw {s}"
        out = net.redact(text, [s])
        self.assertNotIn(s, out)
        self.assertNotIn(urllib.parse.quote(s, safe=""), out)

    def test_bad_header_error_hides_value(self):
        def boom(*a):
            raise ValueError("Invalid header value b'Bearer sekrit\\n'")
        ctx = make_ctx(http=boom)
        with self.assertRaises(net.GrowthError) as e:
            ctx.request("GET", "https://example.com/x", {"Authorization": "Bearer sekrit"})
        self.assertNotIn("sekrit", str(e.exception))

    def test_gh_cli_token_is_cleaned(self):
        class R:
            returncode, stdout = 0, "  gho_abc123  \n"
        ctx = make_ctx(run=lambda argv, **kw: R())
        self.assertEqual(sources.github_token(ctx), ("gho_abc123", "gh auth token"))
        ctx = make_ctx()
        with self.assertRaises(net.NotConfigured):
            sources.github_token(ctx)


# --- SQLite store --------------------------------------------------------------------

class TestDb(TmpDir):
    def test_open_creates_private_folder_and_wal(self):
        c = self.conn()
        mode = stat.S_IMODE(os.stat(os.path.dirname(self.dbpath)).st_mode)
        self.assertEqual(mode, 0o700)
        self.assertEqual(c.execute("PRAGMA journal_mode").fetchone()[0], "wal")
        self.assertEqual(c.execute("PRAGMA user_version").fetchone()[0], db.SCHEMA_VERSION)

    def test_newer_schema_refused(self):
        c = self.conn()
        c.execute("PRAGMA user_version = 99")
        with self.assertRaises(net.GrowthError):
            db.migrate(c)

    def test_upsert_idempotent(self):
        c = self.conn()
        row = {"day": "2026-12-09", "cask": "pill", "installs_30d": 5, "installs_90d": 6,
               "installs_365d": 7}
        db.upsert(c, "homebrew_daily", row)
        db.upsert(c, "homebrew_daily", dict(row, installs_30d=9))
        self.assertEqual(tuple(c.execute("SELECT COUNT(*), MAX(installs_30d) FROM homebrew_daily")
                         .fetchone()), (1, 9))
        with self.assertRaises(net.GrowthError):
            db.upsert(c, "homebrew_daily", dict(row, bogus=1))
        with self.assertRaises(net.GrowthError):
            db.upsert(c, "nope", row)

    def test_asset_delta_math(self):
        c = self.conn()

        def put(day, n):
            db.upsert(c, "gh_release_assets_daily", {
                "day": day, "repo": "o/r", "tag": "v1", "asset_name": "a.dmg",
                "download_count": n, "daily_delta": db.asset_delta(c, "o/r", "v1", "a.dmg", day, n)})
            return c.execute("SELECT daily_delta FROM gh_release_assets_daily WHERE day = ?",
                             (day,)).fetchone()[0]
        self.assertEqual(put("2026-12-01", 100), 0)      # first observation
        self.assertEqual(put("2026-12-02", 130), 30)
        self.assertEqual(put("2026-12-02", 135), 35)     # same day re-run: vs previous day
        self.assertEqual(put("2026-12-03", 4), 4)        # asset replaced: count reset
        self.assertEqual(put("2026-12-04", 4), 0)

    def test_memory_copy_never_writes(self):
        c = self.conn()
        db.upsert(c, "store_daily", {"day": "2026-12-01", "store": "app_store", "metric": "units",
                                     "value": 3})
        c.commit()
        m = db.open_memory_copy(self.dbpath)
        db.upsert(m, "store_daily", {"day": "2026-12-02", "store": "app_store",
                                     "metric": "units", "value": 4})
        m.commit()
        self.assertEqual(c.execute("SELECT COUNT(*) FROM store_daily").fetchone()[0], 1)
        self.assertEqual(m.execute("SELECT COUNT(*) FROM store_daily").fetchone()[0], 2)


# --- GitHub ---------------------------------------------------------------------------

def github_fake(state):
    http = FakeHTTP()
    repo = f"{GH}/repos/o/r"
    http.add("GET", repo, lambda *a: J({"stargazers_count": state["stars"], "forks_count": 4,
                                        "watchers_count": state["stars"], "open_issues_count": 2,
                                        "subscribers_count": 3}))
    http.add("GET", repo + "/traffic/views", lambda *a: J({"views": state["views"]}))
    http.add("GET", repo + "/traffic/clones", lambda *a: J({"clones": state["clones"]}))
    http.add("GET", repo + "/traffic/popular/referrers",
             lambda *a: J([{"referrer": "news.ycombinator.com", "count": 40, "uniques": 30}]))
    http.add("GET", repo + "/traffic/popular/paths",
             lambda *a: J([{"path": "/o/r", "title": "r", "count": 50, "uniques": 20}]))
    p2 = f"{GH}/repositories/1/releases?per_page=100&page=2"
    http.add("GET", repo + "/releases?per_page=100", lambda *a: J(
        [{"tag_name": "v2", "draft": False, "assets": [
            {"name": "pill-v2-macos-universal.dmg", "download_count": state["dl_v2"]}]},
         {"tag_name": "v-draft", "draft": True, "assets": [{"name": "x", "download_count": 9}]}],
        headers={"Link": f'<{p2}>; rel="next", <{p2}>; rel="last"'}))
    http.add("GET", p2, lambda *a: J([{"tag_name": "v1", "assets": [
        {"name": "pill-v1-linux-x86_64.tar.gz", "download_count": state["dl_v1"]}]}]))
    s1 = f"{GH}/repos/o/r/stargazers?per_page=100"
    s2 = f"{GH}/repositories/1/stargazers?per_page=100&page=2"

    def star(login, at):
        return {"starred_at": at, "user": {"login": login}}
    http.add("GET", s1, lambda *a: J(state["stargazers"][:2], headers={
        "Link": f'<{s2}>; rel="next", <{s2}>; rel="last"'}))
    http.add("GET", s2, lambda *a: J(state["stargazers"][2:], headers={
        "Link": f'<{s1}>; rel="prev", <{s1}>; rel="first"'}))
    state.setdefault("stargazers", [star("alice", "2026-12-01T10:00:00Z"),
                                    star("bob", "2026-12-02T10:00:00Z"),
                                    star("carol", "2026-12-08T09:00:00Z")])
    state["star"] = star
    return http


def traffic(start, n, count):
    d0 = dt.date.fromisoformat(start)
    return [{"timestamp": f"{d0 + dt.timedelta(days=i)}T00:00:00Z", "count": count + i,
             "uniques": 1 + i} for i in range(n)]


class TestGitHub(TmpDir):
    def run_day(self, ctx, conn, day):
        ctx.now_box[0] = dt.datetime.combine(dt.date.fromisoformat(day), dt.time(12), UTC)
        out = sources.pull_github(ctx, conn, ctx.today(), ["o/r"])
        conn.commit()
        return out

    def test_two_days_merge_deltas_and_stars(self):
        state = {"stars": 10, "dl_v1": 50, "dl_v2": 7,
                 "views": traffic("2026-11-25", 14, 100), "clones": traffic("2026-11-25", 14, 5)}
        http = github_fake(state)
        ctx = make_ctx(http, env={"GITHUB_TOKEN": "ghp_test_token"})
        c = self.conn()
        out = self.run_day(ctx, c, "2026-12-08")
        self.assertEqual(out["o/r"]["new_stars"], 3)
        self.assertEqual(out["o/r"]["oldest_day"], "2026-12-01")
        self.assertEqual(out["o/r"]["assets"], 2)           # draft skipped, page 2 followed

        # Day 2: GitHub's 14-day window moved by one day and today's count grew.
        state.update(stars=13, dl_v1=58, dl_v2=12, views=traffic("2026-11-26", 14, 200),
                     clones=traffic("2026-11-26", 14, 6))
        state["stargazers"].append(state["star"]("dave", "2026-12-09T08:00:00Z"))
        out = self.run_day(ctx, c, "2026-12-09")
        self.run_day(ctx, c, "2026-12-09")                  # idempotent re-run
        self.assertEqual(out["o/r"]["new_stars"], 1)

        self.assertEqual(tuple(c.execute("SELECT stars, stars_delta FROM gh_repo_daily WHERE day = "
                                   "'2026-12-09'").fetchone()), (13, 3))
        # 15 distinct days: 2026-11-25 survives GitHub dropping it.
        self.assertEqual(c.execute("SELECT COUNT(*) FROM gh_traffic_daily WHERE kind = 'views'")
                         .fetchone()[0], 15)
        self.assertEqual(c.execute("SELECT count FROM gh_traffic_daily WHERE kind = 'views' AND "
                                   "day = '2026-11-25'").fetchone()[0], 100)
        self.assertEqual(c.execute("SELECT count FROM gh_traffic_daily WHERE kind = 'views' AND "
                                   "day = '2026-11-26'").fetchone()[0], 200)
        deltas = dict(c.execute("SELECT tag, daily_delta FROM gh_release_assets_daily WHERE day "
                                "= '2026-12-09'").fetchall())
        self.assertEqual(deltas, {"v1": 8, "v2": 5})
        self.assertEqual(c.execute("SELECT COUNT(*) FROM gh_stargazers").fetchone()[0], 4)
        # No login is stored: only salted hashes.
        dump = "\n".join(c.iterdump())
        for login in ("alice", "bob", "carol", "dave"):
            self.assertNotIn(login, dump)
        # Token only ever sent to api.github.com
        for _m, url, headers, _b in http.calls:
            self.assertTrue(url.startswith(GH + "/"))
            self.assertEqual(headers["Authorization"], "Bearer ghp_test_token")

    def test_rate_limit_waits_then_retries(self):
        n = {"calls": 0}

        def answer(*a):
            n["calls"] += 1
            if n["calls"] == 1:
                return J({"message": "rate"}, 403, {"X-RateLimit-Remaining": "0",
                                                    "X-RateLimit-Reset": str(NOW.timestamp() + 5)})
            return J({"ok": 1})
        ctx = make_ctx(FakeHTTP().add("GET", GH, answer))
        data, _ = sources.GitHub(ctx, "t").json("/repos/o/r")
        self.assertEqual(data, {"ok": 1})
        self.assertEqual(ctx.sleeps, [5.0])

    def test_rate_limit_too_long_fails(self):
        ctx = make_ctx(FakeHTTP().add("GET", GH, J({}, 403, {
            "X-RateLimit-Remaining": "0", "X-RateLimit-Reset": str(NOW.timestamp() + 3600)})))
        with self.assertRaisesRegex(net.GrowthError, "rate limited"):
            sources.GitHub(ctx, "t").json("/repos/o/r")

    def test_token_never_leaves_github(self):
        ctx = make_ctx(FakeHTTP().add("GET", GH, J([], headers={
            "Link": '<https://evil.example.com/steal>; rel="next"'})))
        with self.assertRaisesRegex(net.GrowthError, "outside api.github.com"):
            list(sources.GitHub(ctx, "t").pages(GH + "/repos/o/r/releases"))

    def test_error_body_redacts_token(self):
        ctx = make_ctx(FakeHTTP().add("GET", GH, (500, {}, b"echo Bearer ghp_LEAKY oops")))
        with self.assertRaises(net.GrowthError) as e:
            sources.GitHub(ctx, ctx.secret("ghp_LEAKY")).json("/repos/o/r")
        self.assertNotIn("ghp_LEAKY", str(e.exception))

    def test_bad_repo_names(self):
        self.assertEqual(sources.parse_repos("a/b, c-d/e.f"), ["a/b", "c-d/e.f"])
        for bad in ("a", "a/b/c", "../x", "a/b?x=1"):
            with self.assertRaises(net.GrowthError):
                sources.parse_repos(bad)


# --- Homebrew, Search Console, Bing, stores -------------------------------------------------

class TestOtherSources(TmpDir):
    def test_homebrew_404_is_skipped(self):
        ctx = make_ctx(FakeHTTP().add("GET", "https://formulae.brew.sh/", (404, {}, b"")))
        with self.assertRaisesRegex(net.NotConfigured, "not published"):
            sources.pull_homebrew(ctx, self.conn(), NOW.date(), ["pill"])

    def test_homebrew_parse_and_foreign_cask(self):
        body = {"homepage": "https://pill.dev/", "analytics": {"install": {
            "30d": {"pill": 12}, "90d": {"pill": 30}, "365d": {"pill": 31}}}}
        ctx = make_ctx(FakeHTTP().add("GET", "https://formulae.brew.sh/", J(body)))
        c = self.conn()
        sources.pull_homebrew(ctx, c, NOW.date(), ["pill"])
        self.assertEqual(tuple(c.execute("SELECT installs_30d, installs_90d, installs_365d FROM "
                                   "homebrew_daily").fetchone()), (12, 30, 31))
        ctx = make_ctx(FakeHTTP().add("GET", "https://formulae.brew.sh/",
                                      J(dict(body, homepage="https://other.example.com"))))
        with self.assertRaises(net.NotConfigured):
            sources.pull_homebrew(ctx, c, NOW.date(), ["pill"])

    def test_gsc_refresh_and_parse(self):
        http = FakeHTTP()
        http.add("POST", "https://oauth2.googleapis.com/token", J({"access_token": "ya29.x"}))

        def query(method, url, headers, body):
            self.assertIn(urllib.parse.quote("sc-domain:pill.dev", safe=""), url)
            self.assertEqual(headers["Authorization"], "Bearer ya29.x")
            req = json.loads(body)
            if req["dimensions"] == ["date"]:
                return J({"rows": [{"keys": ["2026-12-05"], "clicks": 9, "impressions": 300,
                                    "ctr": 0.03, "position": 7.5}]})
            return J({"rows": [{"keys": ["2026-12-05", "pill dev"], "clicks": 4,
                                "impressions": 20, "ctr": 0.2, "position": 1.4}]})
        http.add("POST", "https://www.googleapis.com/webmasters/", query)
        ctx = make_ctx(http, env={"GSC_CLIENT_ID": "id", "GSC_CLIENT_SECRET": "sec",
                                  "GSC_REFRESH_TOKEN": "ref"})
        c = self.conn()
        out = sources.pull_gsc(ctx, c, NOW.date())
        self.assertEqual(out["rows"], 2)
        rows = c.execute("SELECT query, clicks, impressions FROM search_daily ORDER BY query") \
            .fetchall()
        self.assertEqual([tuple(r) for r in rows], [("*", 9, 300), ("pill dev", 4, 20)])
        with self.assertRaises(net.NotConfigured):
            sources.gsc_config(make_ctx())

    def test_bing_parse_and_key_redaction(self):
        key = "BINGKEY+/123"
        http = FakeHTTP()
        http.add("GET", "https://ssl.bing.com/webmaster/api.svc/json/GetRankAndTrafficStats",
                 J({"d": [{"Date": "/Date(1764979200000)/", "Clicks": 3, "Impressions": 50}]}))
        http.add("GET", "https://ssl.bing.com/webmaster/api.svc/json/GetQueryStats",
                 J({"d": [{"Date": "/Date(1764979200000-0800)/", "Query": "pill.dev",
                           "Clicks": 2, "Impressions": 10, "AvgImpressionPosition": 2.5}]}))
        ctx = make_ctx(http, env={"BING_WEBMASTER_API_KEY": key})
        c = self.conn()
        sources.pull_bing(ctx, c, NOW.date())
        rows = [tuple(r) for r in c.execute(
            "SELECT day, query, clicks, impressions, ctr FROM search_daily ORDER BY query")]
        self.assertEqual(rows, [("2025-12-06", "*", 3, 50, 0.06),
                                ("2025-12-06", "pill.dev", 2, 10, 0.2)])
        echo = FakeHTTP().add("GET", "https://ssl.bing.com/", lambda m, url, h, b: (
            500, {}, f"bad request {url}".encode()))
        ctx = make_ctx(echo, env={"BING_WEBMASTER_API_KEY": key})
        with self.assertRaises(net.GrowthError) as e:
            sources.pull_bing(ctx, c, NOW.date())
        self.assertNotIn(key, str(e.exception))
        self.assertNotIn(urllib.parse.quote_plus(key), str(e.exception))

    def test_store_export(self):
        path = os.path.join(self.tmp.name, "stores.json")
        with open(path, "w") as f:
            json.dump({"rows": [{"day": "2026-12-01", "store": "app_store", "metric": "units",
                                 "value": 7}]}, f)
        c = self.conn()
        self.assertEqual(sources.pull_stores(make_ctx(env={"PILL_GROWTH_STORE_EXPORT": path}),
                                             c, NOW.date())["rows"], 1)
        with self.assertRaises(net.NotConfigured):
            sources.pull_stores(make_ctx(), c, NOW.date())
        with open(path, "w") as f:
            json.dump({"rows": [{"day": "x", "store": "app_store", "metric": "u", "value": 1}]}, f)
        with self.assertRaises(net.GrowthError):
            sources.pull_stores(make_ctx(env={"PILL_GROWTH_STORE_EXPORT": path}), c, NOW.date())


# --- WAE -------------------------------------------------------------------------------

ACCOUNT = "0" * 31 + "a"


def wae_answer(sql, day="2026-12-08"):
    ts = f"{day} 00:00:00"
    if "blob4 AS referrer_host" in sql:
        return [{"day": ts, "event": "pageview", "path": "/", "target": "", "referrer_host":
                 "news.ycombinator.com", "utm_source": "hn", "utm_campaign": "launch",
                 "os": "mac", "country": "US", "events_count": "120", "unique_sessions": "50",
                 "engaged_ms_sum": "0"},
                {"day": ts, "event": "copy", "path": "/", "target": "install_cmd",
                 "referrer_host": "", "utm_source": "", "utm_campaign": "", "os": "mac",
                 "country": "US", "events_count": "15", "unique_sessions": "14",
                 "engaged_ms_sum": "0"},
                {"day": ts, "event": "click", "path": "/", "target": "hero_download",
                 "referrer_host": "", "utm_source": "", "utm_campaign": "", "os": "mac",
                 "country": "US", "events_count": "22", "unique_sessions": "20",
                 "engaged_ms_sum": "0"}]
    if "double1 AS depth" in sql:
        return [{"day": ts, "depth": d, "events_count": str(n), "unique_sessions": str(n)}
                for d, n in ((25, 40), (50, 30), (75, 20), (100, 10))]
    if "quantileWeighted" in sql:
        return [{"median_ms": "42000", "events_count": "30"}]
    if "FROM pill_site_analytics" in sql and "blob1 AS event" in sql:
        return [{"day": ts, "event": e, "events_count": str(n), "unique_sessions": str(u),
                 "engaged_ms_sum": str(ms)} for e, n, u, ms in (
                    ("pageview", 120, 50, 0), ("engaged", 30, 30, 1800000), ("download", 10, 10, 0),
                    ("copy", 15, 14, 0), ("demo", 6, 5, 0), ("outbound", 4, 4, 0),
                    ("click", 22, 20, 0), ("install_sh", 3, 3, 0))]
    if "FROM pill_site_analytics" in sql:
        return [{"day": ts, "events_count": "210", "unique_sessions": "55",
                 "engaged_ms_sum": "1800000"}]
    if "blob7 AS ua_version" in sql:
        rows = []
        for kind, chan, ver, os_, fmt_, n, u in (
                ("artifact_download", "stable", "0.3.0", "macos", "tar.gz", 30, 25),
                ("artifact_download", "stable", "0.3.0", "linux", "tar.gz", 10, 9),
                ("artifact_download", "redpill", "0.3.1-redpill.2", "macos", "dmg", 20, 4),
                ("install_script", "unknown", "", "unknown", "sh", 5, 5),
                ("channel_check", "stable", "", "macos", "json", 300, 40),
                ("channel_check", "redpill", "", "macos", "json", 90, 3)):
            rows.append({"day": ts, "kind": kind, "channel": chan, "version": ver, "os": os_,
                         "arch": "universal", "format": fmt_,
                         "ua_version": "0.3.0" if chan == "stable" else
                         ("0.3.1-redpill.2" if chan == "redpill" else ""),
                         "country": "US", "events_count": str(n),
                         "unique_day_hashes": str(u), "bytes_sum": "1000"})
        return rows
    if "COUNT(DISTINCT blob9) AS unique_hubs" in sql:
        return [{"day": ts, "channel": "stable", "unique_hubs": "40"},
                {"day": ts, "channel": "redpill", "unique_hubs": "3"}]
    if "COUNT(DISTINCT blob10)" in sql:
        return [{"channel": "stable", "unique_hubs": "70"}, {"channel": "redpill", "unique_hubs": "3"}]
    if "COUNT(DISTINCT blob11)" in sql:
        return [{"channel": "stable", "unique_hubs": "120"},
                {"channel": "redpill", "unique_hubs": "4"}]
    if "active_clients_sum" in sql:
        return [{"day": ts, "event": "hub_heartbeat", "intensity_bucket": "light", "country": "US",
                 "events_count": "40", "unique_hubs": "6", "active_clients_sum": "80",
                 "duration_ms_sum": "0"},
                {"day": ts, "event": "tunnel_open", "intensity_bucket": "", "country": "US",
                 "events_count": "9", "unique_hubs": "5", "active_clients_sum": "0",
                 "duration_ms_sum": "0"},
                {"day": ts, "event": "pair_redirect", "intensity_bucket": "", "country": "US",
                 "events_count": "12", "unique_hubs": "0", "active_clients_sum": "0",
                 "duration_ms_sum": "0"}]
    if "blob2 AS hub" in sql:
        return [{"day": ts, "hub": f"{i:016x}"} for i in range(1, 7)]
    raise AssertionError("unexpected SQL " + sql)


def wae_http(answer=wae_answer, log=None):
    def handle(method, url, headers, body):
        assert headers["Authorization"] == "Bearer cf_tok"
        sql = body.decode()
        if log is not None:
            log.append(sql)
        rows = answer(sql)
        return J({"meta": [], "data": rows, "rows": len(rows)})
    return FakeHTTP().add("POST", f"{wae.API}/accounts/{ACCOUNT}/analytics_engine/sql", handle)


WAE_ENV = {"PILL_GROWTH_CF_ACCOUNT": ACCOUNT, "CLOUDFLARE_API_TOKEN": " cf_tok "}


class TestWaeSql(unittest.TestCase):
    def test_locked_columns(self):
        site = wae.site_rollup_sql("2026-12-01", "2026-12-02")
        for frag in ("blob1 AS event", "blob2 AS path", "blob3 AS target",
                     "blob4 AS referrer_host", "blob5 AS utm_source", "blob7 AS utm_campaign",
                     "blob9 AS os", "blob8 AS country", "SUM(_sample_interval) AS events_count",
                     "COUNT(DISTINCT blob12) AS unique_sessions",
                     "SUM(_sample_interval * double2) AS engaged_ms_sum",
                     "FROM pill_site_analytics"):
            self.assertIn(frag, site)
        self.assertIn("double1 AS depth", wae.site_scroll_sql("2026-12-01", "2026-12-02"))
        rel = wae.releases_rollup_sql("2026-12-01", "2026-12-02")
        for frag in ("blob1 AS kind", "blob2 AS channel", "blob3 AS version", "blob4 AS os",
                     "blob5 AS arch", "blob6 AS format", "blob7 AS ua_version",
                     "blob8 AS country", "COUNT(DISTINCT blob9)", "_sample_interval * double1",
                     "FROM pill_releases_analytics"):
            self.assertIn(frag, rel)
        self.assertIn("COUNT(DISTINCT blob10)", wae.fleet_period_sql("week", "2026-12-07",
                                                                     "2026-12-14"))
        self.assertIn("COUNT(DISTINCT blob11)", wae.fleet_period_sql("month", "2026-12-01",
                                                                     "2027-01-01"))
        relay = wae.relay_rollup_sql("2026-12-01", "2026-12-02")
        for frag in ("blob1 AS event", "blob3 AS intensity_bucket", "blob4 AS country",
                     "COUNT(DISTINCT blob2) AS unique_hubs", "_sample_interval * double2",
                     "_sample_interval * double1", "FROM pill_relay_analytics"):
            self.assertIn(frag, relay)
        pairs = wae.relay_pairs_sql("2026-12-01", "2026-12-02")
        self.assertIn("blob2 AS hub", pairs)
        self.assertIn("blob1 IN ('hub_online', 'hub_heartbeat', 'tunnel_open')", pairs)

    def test_allowlist_and_validation(self):
        for bad in ("users", "pill_site_analytics; DROP", "pill_other_analytics", None):
            with self.assertRaises(net.GrowthError):
                wae.dataset(bad)
        for bad in (0, 366, -1, True, "7", 7.0):
            with self.assertRaises(net.GrowthError):
                wae.check_days(bad)
        self.assertIn("INTERVAL '30' DAY", wae.last_days(30))
        for bad in ("2026-12-01' OR 1=1 --", "2026-13-01", "yesterday"):
            with self.assertRaises(Exception):
                wae.time_range(bad, "2026-12-02")
        with self.assertRaises(net.GrowthError):
            wae.fleet_period_sql("year", "2026-01-01", "2027-01-01")

    def test_config_and_parsing(self):
        with self.assertRaises(net.NotConfigured):
            wae.config(make_ctx())
        with self.assertRaises(net.GrowthError):
            wae.WaeClient(make_ctx(), "not-an-account", "t")
        client = wae.from_env(make_ctx(wae_http(), env=WAE_ENV))
        rows = client.query("SELECT ... quantileWeighted")
        self.assertEqual(wae.num(rows[0]["median_ms"]), 42000.0)
        with self.assertRaises(net.GrowthError):
            wae.num("abc")
        denied = FakeHTTP().add("POST", wae.API, J({"errors": ["no"]}, 403))
        with self.assertRaisesRegex(net.GrowthError, "Account Analytics"):
            wae.from_env(make_ctx(denied, env=WAE_ENV)).query("SELECT 1")


class TestWaeRollups(TmpDir):
    def test_sync_writes_rollups_and_keeps_old_history(self):
        c = self.conn()
        old = (NOW.date() - dt.timedelta(days=200)).isoformat()
        db.upsert(c, "wae_site_totals_daily", {"day": old, "event": "pageview",
                                               "events_count": 5, "unique_sessions": 5})
        db.upsert(c, "wae_site_totals_daily", {"day": "2026-12-07", "event": "pageview",
                                               "events_count": 99, "unique_sessions": 9})
        c.commit()
        log = []
        ctx = make_ctx(wae_http(log=log), env=WAE_ENV)
        out = wae.sync_rollups(c, wae.from_env(ctx), NOW.date(), days=90)
        c.commit()
        self.assertEqual(out["days"], 90)
        self.assertEqual(out["relay_pairs"], 6)
        # Older than WAE keeps: untouched. Inside the window: replaced by WAE's answer.
        self.assertEqual(c.execute("SELECT events_count FROM wae_site_totals_daily WHERE day = ?",
                                   (old,)).fetchone()[0], 5)
        self.assertIsNone(c.execute("SELECT 1 FROM wae_site_totals_daily WHERE day = "
                                    "'2026-12-07'").fetchone())
        self.assertEqual(tuple(c.execute("SELECT events_count, unique_sessions FROM "
                                   "wae_site_totals_daily WHERE day = '2026-12-08' AND event = "
                                   "'*'").fetchone()), (210, 55))
        self.assertEqual(c.execute("SELECT avg_active_clients FROM wae_relay_daily WHERE event = "
                                   "'hub_heartbeat'").fetchone()[0], 2.0)
        weeks = c.execute("SELECT COUNT(DISTINCT period_key) FROM wae_releases_fleet_periods "
                          "WHERE period_kind = 'week'").fetchone()[0]
        self.assertGreaterEqual(weeks, 12)
        self.assertIsNone(c.execute(
            "SELECT 1 FROM wae_releases_fleet_periods WHERE period_kind != 'day' AND "
            "period_start < ?", ((NOW.date() - dt.timedelta(days=89)).isoformat(),)).fetchone())
        self.assertEqual(c.execute("SELECT COUNT(*) FROM relay_cohorts").fetchone()[0], 6)
        # Re-running is idempotent.
        wae.sync_rollups(c, wae.from_env(ctx), NOW.date(), days=90)
        c.commit()
        self.assertEqual(c.execute("SELECT COUNT(*) FROM wae_site_daily").fetchone()[0], 3)
        for sql in log:
            self.assertNotIn(";", sql)


# --- retention -------------------------------------------------------------------------

def retention_pairs():
    a = ["2026-01-01", "2026-01-02", "2026-01-08", "2026-01-31", "2026-04-01", "2026-06-30"]
    return ([(d, "hubA") for d in a] + [("2026-01-01", "hubB"), ("2026-01-02", "hubB")] +
            [("2026-01-15", "hubC"), ("2026-01-22", "hubC")] +
            [("2026-12-01", "hubD"), ("2026-12-02", "hubD")])


class TestRetention(TmpDir):
    def check(self, ret):
        jan = ret["cohorts"][0]
        self.assertEqual((jan["cohort"], jan["size"]), ("2026-01", 3))
        self.assertEqual(jan["d1"], {"eligible": 3, "retained": 2, "rate": 0.6667})
        self.assertEqual(jan["d7"], {"eligible": 3, "retained": 2, "rate": 0.6667})
        self.assertEqual(jan["d30"], {"eligible": 3, "retained": 1, "rate": 0.3333})
        self.assertEqual(jan["d90"]["rate"], 0.3333)       # past WAE's 90-day window
        self.assertEqual(jan["d180"]["rate"], 0.3333)
        self.assertEqual(jan["d365"], {"eligible": 0, "retained": 0, "rate": None})
        dec = ret["cohorts"][1]
        self.assertEqual((dec["d1"]["rate"], dec["d7"]["rate"], dec["d30"]["eligible"]),
                         (1.0, 0.0, 0))
        self.assertEqual(ret["all"]["d1"]["rate"], 0.75)
        self.assertEqual(ret["all"]["d7"]["rate"], 0.5)
        self.assertEqual(ret["all"]["d30"], {"eligible": 3, "retained": 1, "rate": 0.3333})

    def test_pairs_and_sqlite_agree(self):
        self.check(db.retention_from_pairs(retention_pairs(), "2026-12-09"))
        c = self.conn()
        # Delivered out of order and in pieces, as daily syncs would.
        for p in reversed(retention_pairs()):
            db.record_relay_activity(c, [p])
        c.commit()
        self.assertEqual(c.execute("SELECT first_seen_day FROM relay_cohorts WHERE "
                                   "hub_cohort_hash = 'hubA'").fetchone()[0], "2026-01-01")
        ret = db.retention(c, "2026-12-09")
        self.check(ret)
        self.assertNotIn("hub", json.dumps(ret).replace("hubs", ""))


# --- reports ----------------------------------------------------------------------------

def seeded(conn, scale=1.0, day="2026-12-08"):
    """Write one WAE day through the real rollup sync, plus GitHub rows."""
    ctx = make_ctx(wae_http(lambda sql: wae_answer(sql, day)), env=WAE_ENV)
    wae.sync_rollups(conn, wae.from_env(ctx), dt.date.fromisoformat(day) + dt.timedelta(days=1),
                     days=2)
    conn.commit()


class TestReport(TmpDir):
    def test_founder_metrics(self):
        c = self.conn()
        seeded(c)
        db.upsert(c, "gh_repo_daily", {"day": "2026-12-01", "repo": "o/r", "stars": 10,
                                       "forks": 1, "watchers": 10, "open_issues": 0,
                                       "subscribers": 2})
        db.upsert(c, "gh_repo_daily", {"day": "2026-12-09", "repo": "o/r", "stars": 25,
                                       "forks": 2, "watchers": 25, "open_issues": 0,
                                       "subscribers": 3})
        c.commit()
        m = report.build(c, NOW.date(), 7, "all")
        w = m["website"]
        self.assertEqual((w["pageviews"], w["sessions"], w["pageview_sessions"]), (120, 55, 50))
        self.assertEqual(w["engaged_avg_ms"], 60000)
        self.assertEqual(w["install_command_copies"], 15)
        self.assertEqual(w["download_conversion"], 0.2)
        self.assertEqual([s["rate"] for s in w["scroll_funnel"]], [0.8, 0.6, 0.4, 0.2])
        self.assertEqual(w["top_referrers"][0]["referrer_host"], "news.ycombinator.com")
        dl = m["downloads"]
        self.assertEqual(dl["releases_artifact_downloads"], 60)
        self.assertEqual(dl["install_script_fetches"], 5)
        f = m["fleet"]
        self.assertEqual(f["dau"]["stable"]["installs"], 40)
        self.assertEqual(f["dau"]["redpill"]["installs"], 3)
        self.assertEqual(f["tarball_macos_linux_ratio"], 3.0)
        r = m["relay"]
        self.assertEqual((r["tunnels_opened"], r["pair_redirects"], r["devices_per_hub"]),
                         (9, 12, 2.0))
        self.assertEqual(r["pair_to_tunnel"], 0.75)
        self.assertEqual(r["hubs_wau"], 6)
        self.assertEqual(m["discovery"]["github_repos"]["o/r"]["stars_gained"], 15)

        pub = report.metrics(c, NOW.date() - dt.timedelta(days=6), NOW.date(), "public")
        self.assertEqual(pub["downloads"]["releases_artifact_downloads"], 40)
        self.assertNotIn("redpill", pub["fleet"]["dau"])
        self.assertNotIn("redpill", json.dumps(pub["fleet"]["version_adoption"]))

        md = report.render_md(m)
        for h in ("## 1. Discovery", "## 2. Website", "## 3. Downloads", "## 4. Active installed",
                  "## 5. pill.link", "D30"):
            self.assertIn(h, md)
        self.assertEqual(json.loads(report.render_json(m))["window"]["days"], 7)
        with self.assertRaises(net.GrowthError):
            report.check_scope("everything")

    def test_pct_delta(self):
        self.assertEqual(report.pct_delta(150, 100), 50.0)
        self.assertEqual(report.pct_delta(1, 3), -66.7)
        self.assertIsNone(report.pct_delta(5, 0))
        self.assertIsNone(report.pct_delta(None, 3))


class TestInvestor(TmpDir):
    def seed(self):
        c = self.conn()
        for day, pv, sess in (("2026-11-10", 150, 60), ("2026-10-10", 100, 40)):
            db.upsert(c, "wae_site_totals_daily", {"day": day, "event": "pageview",
                                                   "events_count": pv, "unique_sessions": sess})
            db.upsert(c, "wae_site_totals_daily", {"day": day, "event": "*",
                                                   "events_count": pv, "unique_sessions": sess})
        for day, chan, ver, n in (("2026-11-10", "stable", "0.3.0", 30),
                                  ("2026-11-10", "redpill", "0.3.1-redpill.2", 20),
                                  ("2026-10-10", "stable", "0.2.0", 20)):
            db.upsert(c, "wae_releases_daily", {
                "day": day, "kind": "artifact_download", "channel": chan, "version": ver,
                "os": "macos", "arch": "universal", "format": "dmg", "ua_version": ver,
                "country": "US", "events_count": n, "unique_day_hashes": n, "bytes_sum": 0})
        for key, start, end, chan, n in (("2026-11", "2026-11-01", "2026-11-30", "stable", 12),
                                         ("2026-11", "2026-11-01", "2026-11-30", "redpill", 5),
                                         ("2026-10", "2026-10-01", "2026-10-31", "stable", 10)):
            db.upsert(c, "wae_releases_fleet_periods", {
                "period_kind": "month", "period_key": key, "channel": chan, "unique_hubs": n,
                "period_start": start, "period_end": end, "updated_at": "x"})
        db.record_relay_activity(c, [("2026-11-02", "a1b2c3d4e5f60718"),
                                     ("2026-11-03", "a1b2c3d4e5f60718")])
        db.upsert(c, "gh_stargazers", {"repo": "o/r", "login_hash": "f" * 32,
                                       "starred_at": "2026-11-05T00:00:00Z", "day": "2026-11-05"})
        c.commit()
        return c

    def test_public_scope_deltas_and_formats(self):
        c = self.seed()
        data = investor.build(c, "2026-11-01", "2026-11-30", "public", "Q4 update", "Hello")
        k = {x["key"]: x for x in data["kpis"]}
        self.assertEqual(data["previous_period"], {"from": "2026-10-02", "to": "2026-10-31"})
        self.assertEqual((k["pageviews"]["current"], k["pageviews"]["previous"],
                          k["pageviews"]["delta_pct"]), (150, 100, 50.0))
        self.assertEqual(k["website_visitors"]["delta_pct"], 50.0)
        self.assertEqual((k["downloads"]["current"], k["downloads"]["delta_pct"]), (30, 50.0))
        self.assertEqual((k["active_installs"]["current"], k["active_installs"]["delta_pct"]),
                         (12, 20.0))
        self.assertEqual(k["new_stars"]["current"], 1)
        every = investor.build(c, "2026-11-01", "2026-11-30", "all")
        ke = {x["key"]: x for x in every["kpis"]}
        self.assertEqual((ke["downloads"]["current"], ke["downloads"]["delta_pct"]), (50, 150.0))
        self.assertEqual(ke["active_installs"]["current"], 17)

        for fmt in investor.FORMATS:
            text = investor.render(data, fmt, ["cf_tok"])
            self.assertNotIn("redpill", text.lower())
            self.assertNotIn("a1b2c3d4e5f60718", text)
            self.assertNotIn("f" * 32, text)
            self.assertIsNone(investor.HEX_RE.search(text))
        html_doc = investor.render(data, "html")
        self.assertIn("@page", html_doc)
        self.assertIn("<svg", html_doc)
        self.assertIn("Q4 update", html_doc)
        self.assertIn("sends no telemetry", html_doc)
        for ext in ("http://", "https://", "<link", "@import", "url(", "<script", "<img"):
            self.assertNotIn(ext, html_doc)
        # The brand accent appears exactly once: the mark.
        self.assertEqual(html_doc.count(investor.SIGNAL), 1)
        self.assertEqual(json.loads(investor.render(data, "json"))["scope"], "public")
        rows = list(csv_rows(investor.render(data, "csv")))
        self.assertEqual(rows[0], ["section", "metric", "dimension", "current", "previous",
                                   "delta_pct"])
        self.assertIn(["kpi", "pageviews", "", "150", "100", "50.0"], rows)
        md = investor.render(data, "md")
        self.assertIn("| Pageviews | 150 | 100 | +50.0% |", md)

    def test_html_escapes_user_text(self):
        c = self.seed()
        data = investor.build(c, "2026-11-01", "2026-11-30", title="<b>x</b>",
                              note='"><script>alert(1)</script>')
        doc = investor.render(data, "html")
        self.assertNotIn("<script>", doc)
        self.assertIn("&lt;b&gt;x&lt;/b&gt;", doc)

    def test_guard_fails_closed(self):
        with self.assertRaisesRegex(net.GrowthError, "hash-like"):
            investor.assert_clean("hub 0123456789abcdef0", "all")
        with self.assertRaisesRegex(net.GrowthError, "secret"):
            investor.assert_clean("token s3cr3t-value", "all", ["s3cr3t-value"])
        with self.assertRaisesRegex(net.GrowthError, "internal channel"):
            investor.assert_clean("Redpill builds", "public")
        investor.assert_clean("Redpill builds", "all")
        c = self.seed()
        data = investor.build(c, "2026-11-01", "2026-11-30", note="our redpill track")
        with self.assertRaises(net.GrowthError):
            investor.render(data, "md")


def csv_rows(text):
    import csv
    return csv.reader(io.StringIO(text))


# --- R2 ------------------------------------------------------------------------------

class TestSigV4(unittest.TestCase):
    AK, SK = "AKIAIOSFODNN7EXAMPLE", "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"

    def test_aws_get_object_vector(self):
        h = {"host": "examplebucket.s3.amazonaws.com", "range": "bytes=0-9",
             "x-amz-content-sha256": r2.EMPTY_SHA256, "x-amz-date": "20130524T000000Z"}
        auth = r2.sign("GET", "https://examplebucket.s3.amazonaws.com/test.txt", h,
                       r2.EMPTY_SHA256, self.AK, self.SK, "20130524T000000Z", "us-east-1")
        self.assertEqual(auth, "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/"
                         "us-east-1/s3/aws4_request, SignedHeaders=host;range;"
                         "x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5"
                         "d6ed310bd44f0170aba48dd91039c6036bdb41")

    def test_aws_list_objects_vector(self):
        h = {"host": "examplebucket.s3.amazonaws.com",
             "x-amz-content-sha256": r2.EMPTY_SHA256, "x-amz-date": "20130524T000000Z"}
        auth = r2.sign("GET", "https://examplebucket.s3.amazonaws.com/?max-keys=2&prefix=J", h,
                       r2.EMPTY_SHA256, self.AK, self.SK, "20130524T000000Z", "us-east-1")
        self.assertTrue(auth.endswith("Signature=34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db66"
                                      "70ed5711ef69dc6f7"))


class FakeR2:
    """An in-memory S3/R2 bucket that checks every request is signed."""

    def __init__(self, bucket="pill-growth-archive"):
        self.bucket, self.objects, self.puts = bucket, {}, []

    def __call__(self, method, url, headers, body, timeout):
        assert re.match(r"AWS4-HMAC-SHA256 Credential=AKID/\d{8}/auto/s3/aws4_request, "
                        r"SignedHeaders=[a-z0-9;-]+, Signature=[0-9a-f]{64}$",
                        headers["authorization"])
        assert headers["x-amz-content-sha256"] == hashlib.sha256(body or b"").hexdigest()
        p = urllib.parse.urlsplit(url)
        assert p.path.startswith(f"/{self.bucket}")
        key = urllib.parse.unquote(p.path[len(self.bucket) + 2:])
        if method == "PUT":
            self.objects[key] = (body, headers.get("x-amz-meta-sha256"))
            self.puts.append(key)
            return 200, {}, b""
        if method == "GET" and not key:
            q = dict(urllib.parse.parse_qsl(p.query))
            keys = sorted(k for k in self.objects if k.startswith(q["prefix"]))
            start = int(q.get("continuation-token", "0"))
            page = keys[start:start + 1]                  # one key per page: pagination
            more = start + 1 < len(keys)
            ns = "http://s3.amazonaws.com/doc/2006-03-01/"
            xml = (f'<ListBucketResult xmlns="{ns}"><IsTruncated>{str(more).lower()}'
                   f'</IsTruncated>' + "".join(f"<Contents><Key>{k}</Key></Contents>"
                                               for k in page) +
                   (f"<NextContinuationToken>{start + 1}</NextContinuationToken>" if more else "")
                   + "</ListBucketResult>")
            return 200, {}, xml.encode()
        if method in ("GET", "HEAD"):
            if key not in self.objects:
                return 404, {}, b""
            data, sha = self.objects[key]
            return 200, {"x-amz-meta-sha256": sha or ""}, data if method == "GET" else b""
        raise AssertionError(method)


R2_ENV = {"R2_GROWTH_ENDPOINT": "https://acct.r2.cloudflarestorage.com",
          "R2_GROWTH_ACCESS_KEY_ID": "AKID", "R2_GROWTH_SECRET_ACCESS_KEY": "SECRETKEY/xyz"}


class TestR2(TmpDir):
    def r2ctx(self, fake, day=NOW):
        ctx = make_ctx(fake, env=R2_ENV, now=day)
        return ctx

    def test_config(self):
        with self.assertRaises(net.NotConfigured):
            r2.config(make_ctx())
        with self.assertRaises(net.GrowthError):
            r2.config(make_ctx(env=dict(R2_ENV, R2_GROWTH_ENDPOINT="http://x.example.com")))
        with self.assertRaises(net.GrowthError):
            r2.config(make_ctx(env=dict(R2_ENV, R2_GROWTH_BUCKET="Bad_Bucket")))
        with self.assertRaises(net.GrowthError) as e:
            r2.config(make_ctx(env=dict(R2_ENV, R2_GROWTH_SECRET_ACCESS_KEY="SECRET KEY")))
        self.assertNotIn("SECRET KEY", str(e.exception))

        class R:
            returncode = 0

            def __init__(self, argv):
                self.stdout = {"endpoint": "https://acct.r2.cloudflarestorage.com",
                               "access_key_id": "AK2", "secret_access_key": "SK2"}[argv[5]]
        ctx = make_ctx(env={"PILL_GROWTH_FORCE_KEYCHAIN": "1"}, run=lambda argv, **kw: R(argv))
        cfg = r2.config(ctx)
        self.assertEqual((cfg.source, cfg.access_key, cfg.bucket), ("keychain", "AK2",
                                                                    "pill-growth-archive"))

    def test_archive_restore_rebuild_roundtrip(self):
        fake = FakeR2()
        c = self.conn()
        seeded(c, day="2026-12-07")
        db.record_relay_activity(c, retention_pairs())
        db.upsert(c, "gh_stargazers", {"repo": "o/r", "login_hash": "h1",
                                       "starred_at": "2025-01-01T00:00:00Z", "day": "2025-01-01"})
        c.commit()
        ctx = self.r2ctx(fake, dt.datetime(2026, 12, 8, 12, tzinfo=UTC))
        first = r2.archive_run(ctx, c, dt.date(2026, 12, 8), "2026-11-24", "run1")
        self.assertEqual(first["since"], "0000-01-01")       # first archive: everything
        # Day 2: new rows, and WAE re-rolls day 2026-12-07 with different numbers.
        seeded(c, day="2026-12-08")
        db.upsert(c, "wae_site_totals_daily", {"day": "2026-12-07", "event": "pageview",
                                               "events_count": 999, "unique_sessions": 77})
        c.commit()
        ctx.now_box[0] = NOW
        second = r2.archive_run(ctx, c, NOW.date(), "2026-11-25", "run2")
        self.assertEqual(second["snapshot"], "v1/snapshots/2026/12/2026-12-09.json.gz")
        self.assertIn("v1/sqlite/growth-2026-12.sqlite3.gz", fake.objects)
        manifest = json.loads(fake.objects[r2.MANIFEST_KEY][0])
        self.assertEqual(sorted(manifest["snapshots"]), ["2026-12-08", "2026-12-09"])
        body = fake.objects[second["snapshot"]][0]
        self.assertEqual(manifest["snapshots"]["2026-12-09"]["sha256"],
                         hashlib.sha256(body).hexdigest())
        bundle = json.loads(gzip.decompress(body))
        self.assertNotIn("meta", bundle["tables"])           # star salt never archived
        want = table_rows(c)

        # sync-from-r2 swaps the backup in, keeping the old file.
        target = os.path.join(self.tmp.name, "restore", "g.sqlite3")
        os.makedirs(os.path.dirname(target))
        with open(target, "wb") as f:
            f.write(b"")
        out = r2.sync_from_r2(ctx, target)
        self.assertTrue(os.path.exists(out["previous_kept_as"]))
        rc = sqlite3.connect(target)
        self.assertEqual(table_rows(rc), want)
        rc.close()
        self.assertEqual(stat.S_IMODE(os.stat(target).st_mode), 0o600)

        # rebuild-from-r2 replays the two bundles into the same tables.
        rebuilt = os.path.join(self.tmp.name, "rebuilt.sqlite3")
        out = r2.rebuild_from_r2(ctx, rebuilt)
        self.assertEqual(out["bundles"], 2)
        rc = sqlite3.connect(rebuilt)
        got = table_rows(rc)
        rc.close()
        self.assertEqual(got, want)
        rb = db.open_db(rebuilt)
        self.assertEqual(db.retention(rb, "2026-12-09")["all"]["d30"]["rate"], 0.3333)
        rb.close()

        # A corrupted backup is refused and the target is left alone.
        data, sha = fake.objects[r2.LATEST_SQLITE_KEY]
        fake.objects[r2.LATEST_SQLITE_KEY] = (data[:-1] + b"x", sha)
        before = open(target, "rb").read()
        with self.assertRaisesRegex(net.GrowthError, "SHA-256"):
            r2.sync_from_r2(ctx, target)
        self.assertEqual(open(target, "rb").read(), before)

    def test_gunzip_limit_and_secret_redaction(self):
        with self.assertRaisesRegex(net.GrowthError, "size limit"):
            r2.gunzip(gzip.compress(b"0" * 5000), limit=100)
        with self.assertRaises(net.GrowthError):
            r2.gunzip(b"not gzip")
        echo = FakeHTTP().add("PUT", "https://acct.r2", lambda m, u, h, b: (
            403, {}, f"denied {h['authorization']} SECRETKEY/xyz".encode()))
        ctx = make_ctx(echo, env=R2_ENV)
        client = r2.R2(ctx, r2.config(ctx))
        with self.assertRaises(net.GrowthError) as e:
            client.put("k", b"x")
        self.assertNotIn("SECRETKEY/xyz", str(e.exception))


# --- CLI ------------------------------------------------------------------------------

def run_cli(argv, ctx):
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = cli.main(argv, ctx)
    return code, out.getvalue(), err.getvalue()


class TestCli(TmpDir):
    def test_snapshot_isolates_sources(self):
        state = {"stars": 10, "dl_v1": 50, "dl_v2": 7,
                 "views": traffic("2026-11-26", 14, 100), "clones": traffic("2026-11-26", 14, 5)}
        http = github_fake(state)
        http.add("GET", "https://formulae.brew.sh/", (404, {}, b""))
        http.add("GET", f"{GH}/repos/o/broken", (500, {}, b"server sad ghp_SECRET_TOKEN"))
        ctx = make_ctx(http, env={"GITHUB_TOKEN": "ghp_SECRET_TOKEN"})
        code, out, err = run_cli(["snapshot", "--db", self.dbpath, "--repos", "o/r,o/broken",
                                  "--json"], ctx)
        self.assertEqual(code, 1)                           # GitHub o/broken failed
        res = json.loads(out)["sources"]
        self.assertEqual(res["github"]["status"], "error")
        self.assertNotIn("ghp_SECRET_TOKEN", out + err)
        for name in ("homebrew", "gsc", "bing", "stores", "wae", "r2_archive"):
            self.assertEqual(res[name]["status"], "skipped", name)
        c = self.conn()
        # o/r's rows survive o/broken's failure (per-repo savepoints).
        self.assertEqual(c.execute("SELECT COUNT(*) FROM gh_repo_daily").fetchone()[0], 1)
        run = c.execute("SELECT sources_ok, sources_skipped, errors_json FROM runs").fetchone()
        self.assertIn("github", json.loads(run[2]))
        self.assertIn("wae", json.loads(run[1]))

    def test_all_unconfigured_is_exit_zero_and_dry_run_writes_nothing(self):
        http = FakeHTTP().add("GET", "https://formulae.brew.sh/", (404, {}, b""))
        code, out, _ = run_cli(["snapshot", "--db", self.dbpath, "--dry-run"], make_ctx(http))
        self.assertEqual(code, 0)
        self.assertIn("[dry run]", out)
        self.assertFalse(os.path.exists(self.dbpath))

    def test_snapshot_with_wae_and_r2(self):
        fake = FakeR2()
        waeh = wae_http()

        def both(method, url, headers, body, timeout):
            if url.startswith(wae.API):
                return waeh(method, url, headers, body, timeout)
            if url.startswith("https://formulae.brew.sh/"):
                return 404, {}, b""
            return fake(method, url, headers, body, timeout)
        env = dict(WAE_ENV, **R2_ENV)
        code, out, err = run_cli(["snapshot", "--db", self.dbpath, "--sources", "wae,homebrew",
                                  "--wae-days", "90", "--json"], make_ctx(both, env=env))
        self.assertEqual(code, 0, out + err)
        res = json.loads(out)["sources"]
        self.assertEqual(res["wae"]["status"], "ok")
        self.assertEqual(res["r2_archive"]["status"], "ok")
        self.assertIn("v1/snapshots/2026/12/2026-12-09.json.gz", fake.objects)
        for secret in ("cf_tok", "SECRETKEY/xyz"):
            self.assertNotIn(secret, out + err)
        code, out, _ = run_cli(["report", "--db", self.dbpath, "--no-wae", "--days", "30"],
                               make_ctx(env=env))
        self.assertEqual(code, 0)
        self.assertIn("news.ycombinator.com", out)
        code, out, _ = run_cli(["report", "--db", self.dbpath, "--format", "json", "--days", "7"],
                               make_ctx(wae_http(), env=WAE_ENV))
        self.assertEqual(json.loads(out)["website"]["engaged_median_ms"], 42000)
        dest = os.path.join(self.tmp.name, "inv.html")
        code, out, _ = run_cli(["investor-report", "--db", self.dbpath, "--from", "2026-12-01",
                                "--to", "2026-12-09", "--out", dest], make_ctx(env=env))
        self.assertEqual(code, 0)
        self.assertNotIn("redpill", open(dest).read().lower())
        code, _, err = run_cli(["investor-report", "--db", self.dbpath, "--from", "2026-12-10",
                                "--to", "2026-12-01"], make_ctx())
        self.assertEqual(code, 1)
        self.assertIn("--to is before --from", err)

    def test_check_config_prints_no_secrets(self):
        env = dict(WAE_ENV, **R2_ENV, GITHUB_TOKEN="ghp_CHECKME", BING_WEBMASTER_API_KEY="bingk",
                   GSC_ACCESS_TOKEN="ya29.secret")
        code, out, err = run_cli(["check-config", "--json", "--db", self.dbpath], make_ctx(env=env))
        self.assertEqual(code, 0)
        checks = json.loads(out)
        for name in ("github", "gsc", "bing", "wae", "r2_archive"):
            self.assertEqual(checks[name]["status"], "ready", name)
        self.assertEqual(checks["stores"]["status"], "optional")
        for secret in ("ghp_CHECKME", "bingk", "ya29.secret", "cf_tok", "SECRETKEY/xyz", "AKID"):
            self.assertNotIn(secret, out + err)
        self.assertFalse(os.path.exists(self.dbpath))

    def test_bad_arguments(self):
        with self.assertRaises(SystemExit):
            with contextlib.redirect_stderr(io.StringIO()):
                cli.parser().parse_args(["report", "--days", "0"])
        code, _, err = run_cli(["snapshot", "--db", self.dbpath, "--sources", "github,nope"],
                               make_ctx())
        self.assertEqual(code, 1)
        self.assertIn("unknown source", err)
        code, _, err = run_cli(["snapshot", "--db", self.dbpath, "--wae-days", "120"], make_ctx())
        self.assertEqual(code, 1)
        self.assertEqual(cli.parse_sources("search,wae_cohorts"), ["gsc", "bing", "wae"])


class TestPackaging(unittest.TestCase):
    def test_importable_as_package_and_runnable_as_script(self):
        ops = os.path.dirname(HERE)
        r = subprocess.run([sys.executable, "-I", "-c",
                            f"import sys; sys.path.insert(0, {ops!r}); "
                            "from growth import db, report, investor, r2, wae, sources; "
                            "print(db.SCHEMA_VERSION, callable(report.metrics))"],
                           capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout.strip(), f"{db.SCHEMA_VERSION} True")
        r = subprocess.run([sys.executable, "-I", os.path.join(HERE, "growth.py"), "--help"],
                           capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr)
        for cmd in ("snapshot", "report", "investor-report", "check-config", "sync-to-r2",
                    "sync-from-r2", "rebuild-from-r2"):
            self.assertIn(cmd, r.stdout)

    def test_stdlib_only(self):
        allowed = set(sys.stdlib_module_names) if hasattr(sys, "stdlib_module_names") else None
        for name in os.listdir(HERE):
            if not name.endswith(".py"):
                continue
            src = open(os.path.join(HERE, name)).read()
            for m in re.finditer(r"^\s*(?:import|from)\s+([A-Za-z_][\w]*)", src, re.M):
                mod = m.group(1)
                if allowed is not None and mod not in ("growth_entry", "growth"):
                    self.assertIn(mod, allowed, f"{name} imports {mod}")


if __name__ == "__main__":
    unittest.main()
