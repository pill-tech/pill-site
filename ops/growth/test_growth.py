"""Offline tests for ops/growth: fake HTTP, temporary SQLite, no network.

Run: python3 -I -m unittest discover -s ops/growth -p 'test_*.py' -v
"""
import contextlib
import datetime as dt
import gzip
import hashlib
import http.client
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
import unittest.mock as mock
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location("growth_entry", os.path.join(HERE, "growth.py"))
_entry = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_entry)
_entry.load()
P = _entry.PACKAGE
net = importlib.import_module(P + ".net")
db = importlib.import_module(P + ".db")
sources = importlib.import_module(P + ".sources")
stores = importlib.import_module(P + ".stores")
wae = importlib.import_module(P + ".wae")
r2 = importlib.import_module(P + ".r2")
report = importlib.import_module(P + ".report")
investor = importlib.import_module(P + ".investor")
ghassets = importlib.import_module(P + ".ghassets")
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


LATER_TABLES = (db.V3_TABLES + db.V4_TABLES + db.V5_TABLES + db.V6_TABLES   # not in a v2 store
                + db.V7_TABLES)


def table_rows(conn, skip=()):
    out = {}
    for t, (cols, _pk, _d) in db.TABLES.items():
        if t in skip:
            continue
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

    def test_cross_host_redirect_refused_with_auth(self):
        h = net.AuthRedirectHandler()
        req = urllib.request.Request("https://api.github.com/x",
                                     headers={"Authorization": "Bearer t0k"})
        with self.assertRaisesRegex(net.GrowthError, "another host") as e:
            h.redirect_request(req, None, 302, "Found", {}, "https://evil.example.com/y")
        self.assertNotIn("t0k", str(e.exception))
        # urllib makes Location absolute (urljoin) before it calls redirect_request.
        same = h.redirect_request(req, None, 302, "Found", {}, "https://api.github.com/z")
        self.assertEqual(same.full_url, "https://api.github.com/z")
        plain = urllib.request.Request("https://formulae.brew.sh/a")
        self.assertIsNotNone(h.redirect_request(plain, None, 302, "Found", {},
                                                "https://other.example.com/b"))

    def test_connection_errors_become_growth_errors(self):
        for exc in (http.client.RemoteDisconnected("gone ghp_secret"),
                    ConnectionResetError("reset"), http.client.IncompleteRead(b"x")):
            def boom(*a, exc=exc):
                raise exc
            ctx = make_ctx(http=boom)
            with self.assertRaises(net.GrowthError) as e:
                ctx.request("GET", "https://example.com/x")
            self.assertIn(type(exc).__name__, str(e.exception))
            self.assertNotIn("ghp_secret", str(e.exception))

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
        # A release first seen after the repo was already tracked: all its downloads are new.
        self.assertEqual(db.asset_delta(c, "o/r", "v2", "b.dmg", "2026-12-05", 17), 17)
        # ...but on a repo's very first snapshot, a lifetime total is not one day's downloads.
        self.assertEqual(db.asset_delta(c, "o/new", "v1", "a.dmg", "2026-12-05", 17), 0)
        db.upsert(c, "gh_repo_daily", {"day": "2026-12-05", "repo": "o/new", "stars": 1})
        self.assertEqual(db.asset_delta(c, "o/new", "v1", "a.dmg", "2026-12-06", 17), 17)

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


# --- GitHub Release assets: installs only, merged with releases.pill.dev -------------------

# Every asset pill-tech/pill's release workflow attaches to one release (release.yml,
# package.sh, vm-image-release.sh): the installs, then the files that are not.
GH_INSTALLS = {
    "Pill-v1.0.0-macos-universal.dmg": ("macos", "universal", "dmg"),
    "Pill-v1.0.0-linux-x86_64.deb": ("linux", "x86_64", "deb"),
    "Pill-v1.0.0-linux-aarch64.rpm": ("linux", "aarch64", "rpm"),
    "Pill-v1.0.0-linux-x86_64.AppImage": ("linux", "x86_64", "appimage"),
    "Pill-v1.0.0-linux-amd64.deb": ("linux", "x86_64", "deb"),
    "pill-v1.0.0-linux-arm64.tar.gz": ("linux", "aarch64", "tar.gz"),
    "pill-v1.0.0-macos-universal.tar.gz": ("macos", "universal", "tar.gz"),
    "pill-v1.0.0-darwin-x64.zip": ("macos", "x86_64", "zip"),
    "pill-v1.0.0-windows-x86_64.zip": ("windows", "x86_64", "zip"),
}
GH_NOISE = (
    "SHA256SUMS", "SHA256SUMS.sig", "manifest.json", "manifest.json.sig", "node-manifest.json",
    "multiple.intoto.jsonl", "Pill-v1.0.0-macos-universal.dmg.sig",
    "Pill-v1.0.0-macos-universal.dmg.sha256", "pill-v1.0.0-linux-x86_64.tar.gz.sig",
    "pill-v1.0.0-linux-x86_64.tar.gz.sha256", "release-notes.txt", "whats-new.json",
    # The Isolated VM's guest images, source manifest and GPL sources (vm-image.yml,
    # gpl-sources.sh).
    "pill-vm-image-v1.0.0-linux-aarch64.tar.gz", "pill-vm-image-v1.0.0-linux-x86_64.tar.gz",
    "pill-vm-source-v1.0.0-linux-aarch64.json", "pill-vm-gpl-sources-v1.0.0-linux-aarch64.tar",
    "pill-desktop-v1.0.0-macos-universal.tar.gz", "pill-desktop-v1.0.0-linux-x86_64.tar.gz",
    "pill-web-ui-v1.0.0.zip", "pill-web-ui-v1.0.0.zip.sig", "pill-web-ui-v1.0.0-redpill.1.zip",
    "pill-1.0.0.tar.gz", "Source code (zip)", "pill-v1.0.0-src.tar.gz",
    "pill-v1.0.0-linux-x86_64.deb",          # a desktop package under the CLI's stem
    "Pill-v1.0.0-linux-x86_64.tar.gz",       # a tarball under the desktop's stem
    "Pill-v1.0.0-linux-x86_64.dmg",          # a .dmg that says linux
    "Pill-v1.0.0-macos-universal.deb", "Pill-v1.0.0-macos-sparc.dmg", "", None,
)


def gh_asset(c, day, name, delta, tag="v1.0.0", repo="pill-tech/pill"):
    db.upsert(c, "gh_release_assets_daily", {"day": day, "repo": repo, "tag": tag,
                                             "asset_name": name, "download_count": delta,
                                             "daily_delta": delta})


def rel_dl(c, day, n, os_, arch, fmt, version="1.0.0", channel="stable", ua="browser"):
    """`n` people fetched a file, in three requests each."""
    db.upsert(c, "wae_releases_daily", {
        "day": day, "kind": "artifact_download", "channel": channel, "version": version,
        "os": os_, "arch": arch, "format": fmt, "ua_version": ua, "country": "AE",
        "events_count": 3 * n, "unique_day_hashes": n, "bytes_sum": 0})


class TestGhAssets(TmpDir):
    def test_classifier_counts_installs_only(self):
        for name, (os_, arch, fmt) in GH_INSTALLS.items():
            got = ghassets.parse_gh_asset(name)
            self.assertEqual((got["os"], got["arch"], got["format"], got["version"],
                              got["channel"]), (os_, arch, fmt, "1.0.0", "stable"), name)
            self.assertTrue(ghassets.is_installable_gh_asset(name))
        for name in GH_NOISE:
            self.assertIsNone(ghassets.parse_gh_asset(name), name)
            self.assertFalse(ghassets.is_installable_gh_asset(name), name)
        rp = ghassets.parse_gh_asset("Pill-v1.1.0-redpill.3-linux-x86_64.AppImage")
        self.assertEqual((rp["version"], rp["channel"], rp["os"], rp["arch"]),
                         ("1.1.0-redpill.3", "redpill", "linux", "x86_64"))
        rc = ghassets.parse_gh_asset("pill-v1.1.0-rc.1-macos-aarch64.tar.gz")
        self.assertEqual((rc["version"], rc["channel"]), ("1.1.0-rc.1", "stable"))

    def test_classifier_versions_like_the_releases_worker(self):
        # Dashed pre-releases and `+build` parts, as classify.ts VERSION reads them.
        for name, want in (
                ("pill-v1.1.0-rc-1-macos-aarch64.tar.gz",
                 ("macos", "aarch64", "tar.gz", "1.1.0-rc-1", "stable")),
                ("Pill-v1.0.0+build.42-macos-universal.dmg",
                 ("macos", "universal", "dmg", "1.0.0+build.42", "stable")),
                ("Pill-v1.1.0-rc-1+g1234-linux-x86_64.deb",
                 ("linux", "x86_64", "deb", "1.1.0-rc-1+g1234", "stable")),
                ("Pill-v1.1.0-redpill.2+build-linux-x86_64.AppImage",
                 ("linux", "x86_64", "appimage", "1.1.0-redpill.2+build", "redpill"))):
            got = ghassets.parse_gh_asset(name)
            self.assertIsNotNone(got, name)
            self.assertEqual((got["os"], got["arch"], got["format"], got["version"],
                              got["channel"]), want, name)
        # The wider version never lets a non-install in.
        for name in GH_NOISE:
            self.assertIsNone(ghassets.parse_gh_asset(name), name)
        for name in ("pill-v1.1.0-rc-1-macos-aarch64.tar.gz.sig",
                     "Pill-v1.0.0+build.42-macos-universal.dmg.sha256",
                     "pill-desktop-v1.1.0-rc-1-macos-universal.tar.gz",
                     "pill-vm-image-v1.1.0-rc-1-linux-aarch64.tar.gz",
                     "Pill-v1.0.0+-macos-universal.dmg", "Pill-v1.0.0--macos-universal.dmg"):
            self.assertIsNone(ghassets.parse_gh_asset(name), name)

    def test_fleet_tarballs_are_unique_downloads_only(self):
        c = self.conn()
        self.seed(c)
        rel_dl(c, "2026-12-08", 5, "linux", "x86_64", "tar.gz", ua="curl")
        rel_dl(c, "2026-12-09", 9, "macos", "universal", "tar.gz", ua="desktop")   # an update
        c.commit()
        m = report.metrics(c, "2026-12-08", "2026-12-09", "all")
        f, dl = m["fleet"], m["downloads"]
        # releases.pill.dev: curl's linux tarball (5). Hub and desktop updates are not, nor
        # are GitHub's two CLI tarballs (2 each), which no download figure takes in.
        self.assertEqual((f["tarball_macos"], f["tarball_linux"]), (0, 5))
        self.assertEqual(f["tarball_macos_linux_ratio"], 0.0)
        by_fmt = {x["format"]: x["downloads"] for x in dl["by_format"]}
        self.assertEqual(by_fmt["tar.gz"], f["tarball_macos"] + f["tarball_linux"])

    def seed(self, c):
        # One launch-day release: every asset downloaded, as GitHub counts them.
        for name in GH_INSTALLS:
            gh_asset(c, "2026-12-08", name, 2)
        for name in GH_NOISE:
            if name:
                gh_asset(c, "2026-12-08", name, 5)
        gh_asset(c, "2026-12-09", "Pill-v1.0.0-linux-x86_64.deb", 3)
        gh_asset(c, "2026-12-09", "SHA256SUMS", 40)
        gh_asset(c, "2026-12-09", "Pill-v1.1.0-redpill.1-linux-x86_64.deb", 7, tag="v1.1.0-redpill.1")
        gh_asset(c, "2026-12-07", "Pill-v1.0.0-linux-x86_64.deb", 100)   # outside the window
        # releases.pill.dev: a browser .dmg, a Homebrew .dmg, a hub auto-update.
        rel_dl(c, "2026-12-08", 10, "macos", "universal", "dmg")
        rel_dl(c, "2026-12-09", 4, "macos", "universal", "dmg", ua="brew")
        rel_dl(c, "2026-12-09", 6, "macos", "universal", "tar.gz", ua="1.0.0")
        c.commit()

    def test_github_downloads_stand_apart_from_unique_ones(self):
        c = self.conn()
        self.seed(c)
        m = report.metrics(c, "2026-12-08", "2026-12-09", "all")
        dl = m["downloads"]
        gh = 2 * len(GH_INSTALLS) + 3 + 7          # installs only, redpill counted in `all`
        self.assertEqual(dl["github_release_downloads"], gh)
        self.assertEqual(dl["github_release_by_repo"], {"pill-tech/pill": gh})
        self.assertEqual(dl["github_release_excluded_downloads"],
                         5 * len([n for n in GH_NOISE if n]) + 40)
        # Browser and brew, no hub, and GitHub never added in. Homebrew is shown apart but is
        # part of the figure: never added on top.
        self.assertEqual((dl["unique_downloads"], dl["homebrew_downloads"]), (14, 4))
        # One file each, so every breakdown and the daily series add up to the same total.
        for key in ("by_os", "by_arch", "by_format", "by_version"):
            self.assertEqual(sum(x["downloads"] for x in dl[key]), 14, key)
        self.assertEqual(sum(v for _d, v in m["series"]["downloads"]), 14)
        self.assertEqual(m["series"]["downloads"],
                         [["2026-12-08", 10], ["2026-12-09", 4]])
        self.assertEqual({x["os"]: x["downloads"] for x in dl["by_os"]}, {"macos": 14})
        self.assertEqual({x["format"]: x["downloads"] for x in dl["by_format"]}, {"dmg": 14})
        self.assertEqual({x["version"]: x["downloads"] for x in dl["by_version"]}, {"1.0.0": 14})
        # GitHub has its own breakdown, with its own sum.
        self.assertEqual(dl["github_release_by_os"], [
            {"os": "linux", "downloads": 2 * 5 + 3 + 7}, {"os": "macos", "downloads": 2 * 3},
            {"os": "windows", "downloads": 2}])
        self.assertEqual(sum(x["downloads"] for x in dl["github_release_by_os"]), gh)
        md = report.render_md(report.build(c, dt.date(2026, 12, 9), 2, "all"))
        self.assertIn("| Unique downloads | Homebrew (in unique downloads) | Hub auto-updates |", md)
        self.assertIn("GitHub release files (not added)", md)
        self.assertIn(f"| 14 | 4 | 18 | 0 | {gh} |", md)            # hub updates are requests
        self.assertIn("| Os | Unique downloads |", md)
        # A releases.pill.dev row under an alias folds into the same arch row.
        rel_dl(c, "2026-12-09", 5, "macos", "arm64", "dmg", version="1.0.1")
        c.commit()
        again = {x["arch"]: x["downloads"] for x in
                 report.metrics(c, "2026-12-08", "2026-12-09", "all")["downloads"]["by_arch"]}
        self.assertEqual((again["aarch64"], "arm64" in again), (5, False))
        self.assertEqual((ghassets.normalize_arch("AMD64"), ghassets.normalize_arch("x64"),
                          ghassets.normalize_arch("riscv64"), ghassets.normalize_arch("")),
                         ("x86_64", "x86_64", "riscv64", ""))

    def test_public_scope_drops_redpill_github_assets(self):
        c = self.conn()
        self.seed(c)
        rel_dl(c, "2026-12-09", 9, "linux", "x86_64", "tar.gz", version="1.1.0-redpill.1",
               channel="redpill", ua="curl")
        c.commit()
        m = report.metrics(c, "2026-12-08", "2026-12-09", "public")
        dl = m["downloads"]
        gh = 2 * len(GH_INSTALLS) + 3
        self.assertEqual((dl["github_release_downloads"], dl["unique_downloads"]), (gh, 14))
        self.assertNotIn("redpill", json.dumps(dl))
        self.assertEqual(sum(v for _d, v in m["series"]["downloads"]), 14)

    def test_since_and_window_bound_github_downloads(self):
        c = self.conn()
        self.seed(c)
        m = report.metrics(c, "2026-12-07", "2026-12-09", "all", since="2026-12-09")
        self.assertEqual(m["downloads"]["github_release_downloads"], 3 + 7)
        self.assertEqual(m["series"]["downloads"], [["2026-12-09", 4]])
        empty = report.metrics(c, "2026-12-01", "2026-12-02", "all")["downloads"]
        self.assertEqual((empty["github_release_downloads"], empty["unique_downloads"],
                          empty["by_os"], empty["github_release_by_repo"]), (0, 0, [], {}))


def fetch(day, who, os_="macos", arch="universal", fmt="dmg", ua="browser", channel="stable",
          version="1.0.0", kind="artifact_download", times=1, cohort=""):
    """`times` requests for one file, as the releases worker writes them."""
    return [(day + " 12:00:00", kind, channel, version, os_, arch, fmt, ua, "US", who, "", "",
             f"Pill.{fmt}", cohort, 1000, 200, 1)] * times


ANN, BEN, CAT, DAN, EVE = (c * 16 for c in "abcde")


class TestUniqueDownloads(TmpDir):
    """The one download figure: people, each once a day."""
    D0, D1, D2 = "2026-12-01", "2026-12-07", "2026-12-08"       # NOW is 2026-12-09

    def day_one(self):
        """Four people: one took every Linux package, one tried again and again, one used Homebrew,
        one is on both release channels. The rest are no new downloads, or by nobody known."""
        d = self.D1
        return (fetch(d, ANN, "linux", "x86_64", "deb", times=3)
                + fetch(d, ANN, "linux", "x86_64", "rpm", times=2)
                + fetch(d, ANN, "linux", "x86_64", "appimage")
                + fetch(d, ANN, "linux", "x86_64", "tar.gz", "curl")
                + fetch(d, BEN, ua="brew", times=2)
                + fetch(d, CAT, times=9) + fetch(d, CAT, "macos", "aarch64", "tar.gz", "curl")
                + fetch(d, DAN) + fetch(d, DAN, channel="redpill", version="1.0.1-redpill.6")
                + fetch(d, EVE, fmt="tar.gz", ua="1.0.0", times=5)              # a hub's update
                + fetch(d, EVE, fmt="tar.gz", ua="desktop") + fetch(d, EVE, ua="internal")
                + fetch(d, EVE, "unknown", "unknown", "zip", "mobile", times=2)  # a UI bundle
                + fetch(d, EVE, "unknown", "unknown", "json", "curl")           # a manifest,
                + fetch(d, EVE, "unknown", "unknown", "json", "1.0.0")          # and a hub's read
                + fetch(d, EVE, "unknown", "unknown", "sh", "curl", kind="install_script")
                + fetch(d, ""))

    def sync(self, fetches, c=None, days=3, answer=None):
        c = c or self.conn()
        ctx = make_ctx(wae_http(answer or sqlite_wae(fetches=fetches)), env=WAE_ENV)
        try:
            self.status = wae.sync_rollups(c, wae.from_env(ctx), NOW.date(), days=days)
        except net.PartialFailure as e:
            self.status = e.summary
        c.commit()
        return c

    def downloads(self, c, start, end, scope="public"):
        """The window's figures, checked against each other."""
        m = report.metrics(c, start, end, scope)
        dl = m["downloads"]
        self.assertEqual(sum(n for _d, n in m["series"]["downloads"]), dl["unique_downloads"])
        for key in ("by_os", "by_arch", "by_format", "by_version"):
            for x in dl[key]:
                self.assertLessEqual(x["downloads"], dl["unique_downloads"], (key, x))
        self.assertLessEqual(dl["homebrew_downloads"], dl["unique_downloads"])
        return dl

    def split(self, dl, name):
        return {x[name]: x["downloads"] for x in dl[f"by_{name}"]}

    def test_a_person_counts_once_whatever_they_fetched(self):
        c = self.sync(self.day_one())
        self.assertEqual(self.status["downloads"], {"days": 1, "truncated_days": [],
                                                    "status": "ok"})
        dl = self.downloads(c, self.D1, self.D1)
        self.assertEqual((dl["unique_downloads"], dl["homebrew_downloads"]), (4, 1))
        # The hub's, the desktop app's and the mobile app's.
        self.assertEqual(dl["releases_hub_updates"], 5 + 1 + 2)
        self.assertEqual(self.split(dl, "os"), {"macos": 3, "linux": 1})
        self.assertEqual(self.split(dl, "arch"), {"universal": 3, "x86_64": 1, "aarch64": 1})
        self.assertEqual(self.split(dl, "format"),
                         {"dmg": 3, "tar.gz": 2, "appimage": 1, "deb": 1, "rpm": 1})
        self.assertEqual(self.split(dl, "version"), {"1.0.0": 4})
        f = report.metrics(c, self.D1, self.D1, "public")["fleet"]
        self.assertEqual((f["tarball_macos"], f["tarball_linux"]), (1, 1))
        # On both channels, still one person: the channels' own counts add up to five.
        every = self.downloads(c, self.D1, self.D1, "all")
        self.assertEqual(every["unique_downloads"], 4)
        self.assertEqual(self.split(every, "version"), {"1.0.0": 4, "1.0.1-redpill.6": 1})
        self.assertEqual([tuple(r) for r in c.execute(
            "SELECT channel, unique_downloads FROM wae_downloads_daily WHERE segment = 'all' "
            "ORDER BY channel")], [("*", 4), ("redpill", 1), ("stable", 4)])

    def test_only_counts_are_stored(self):
        c = self.sync(self.day_one())
        bundle = db.export_bundle(c, self.D1, self.D1)
        self.assertGreater(len(bundle["tables"]["wae_downloads_daily"]["rows"]), 0)
        for who in (ANN, BEN, CAT, DAN):
            self.assertNotIn(who, json.dumps(bundle))

    def test_a_day_never_counted_falls_back_to_its_people_per_file(self):
        c = self.sync(self.day_one())
        counted = self.downloads(c, self.D1, self.D1)
        rel_dl(c, self.D0, 6, "macos", "universal", "dmg")       # stored before v5
        rel_dl(c, self.D0, 2, "macos", "arm64", "tar.gz", ua="brew")
        dl = self.downloads(c, self.D0, self.D1)
        self.assertEqual((dl["unique_downloads"], dl["homebrew_downloads"]), (8 + 4, 2 + 1))
        self.assertEqual(self.split(dl, "arch"), {"universal": 6 + 3, "aarch64": 2 + 1,
                                                  "x86_64": 1})
        # The same day without its count: people once per file and client, and whoever has no
        # hash as one more. The most it can have been.
        with c:
            c.execute("DELETE FROM wae_downloads_daily")
        old = self.downloads(c, self.D1, self.D1)
        self.assertEqual((old["unique_downloads"], self.split(old, "os")),
                         (9, {"macos": 5, "linux": 4}))
        self.sync(self.day_one(), c)                             # re-rolled, it is counted
        self.assertEqual(self.downloads(c, self.D1, self.D1), counted)

    def test_days_add_up_and_a_day_without_downloads_is_a_known_zero(self):
        check = fetch(self.D2, EVE, "unknown", "unknown", "json", "1.0.0", kind="channel_check")
        c = self.sync(self.day_one() + check)
        rel_dl(c, self.D2, 9, "macos", "universal", "dmg")       # no longer what Cloudflare holds
        self.assertEqual(self.downloads(c, self.D1, self.D2)["unique_downloads"], 4)
        self.assertEqual([tuple(r) for r in c.execute(
            "SELECT day, unique_downloads FROM wae_downloads_daily WHERE channel = '*' AND "
            "segment = 'all' ORDER BY day")], [(self.D1, 4), (self.D2, 0)])  # not 2026-12-09
        c = self.sync(self.day_one() + check + fetch(self.D2, "f" * 16, times=4), c)
        self.assertEqual(self.downloads(c, self.D1, self.D2)["unique_downloads"], 5)

    def test_a_count_that_fails_or_is_cut_short_leaves_the_rest_alone(self):
        whole = sqlite_wae(fetches=self.day_one())

        def broken(sql):
            return (400, b"cannot parse") if " AS person" in sql else whole(sql)
        c = self.sync(None, answer=broken)
        self.assertEqual((self.status["releases"]["status"], self.status["downloads"]["status"]),
                         ("ok", "error"))
        self.assertEqual(self.downloads(c, self.D1, self.D1)["unique_downloads"], 9)
        # More people than the pages allowed can hold: the stored day stays as it was.
        self.sync(self.day_one(), c)
        crowd = [r for i in range(5) for r in fetch(self.D1, f"{i:016x}")]
        with mock.patch.object(wae, "PAGE", 2), mock.patch.object(wae, "MAX_PAGES", 2):
            self.sync(crowd, c)
        self.assertEqual(self.status["downloads"]["truncated_days"], [self.D1])
        self.assertEqual(self.downloads(c, self.D1, self.D1)["unique_downloads"], 4)

    def test_no_report_shows_a_count_of_requests(self):
        c = self.conn()
        rel_dl(c, "2026-12-08", 407, "macos", "universal", "dmg")
        rel_dl(c, "2026-12-08", 93, "macos", "universal", "dmg", ua="brew")
        c.commit()
        m = report.build(c, dt.date(2026, 12, 8), 1, "public")
        d = investor.build(c, "2026-12-08", "2026-12-08")
        self.assertEqual({k["label"]: k["current"] for k in d["kpis"]}["Unique downloads"], 500)
        self.assertEqual({f["stage"]: f["value"] for f in d["funnel"]}["Downloads"], 500)
        self.assertEqual(d["series"]["downloads"], [["2026-12-08", 500]])
        self.assertEqual(d["downloads_by_os"], [{"os": "macos", "downloads": 500}])
        self.assertIn("counts once, however many files or retries it took", d["methodology"])
        for text in [report.render_md(m), report.render_json(m)] + [
                investor.render(d, fmt) for fmt in investor.FORMATS]:
            for requests in (3 * 407, 3 * 93, 3 * 500):
                self.assertNotRegex(text, rf"\b{requests}\b|\b{requests:,}\b")

    def test_investor_report_lists_github_files_with_the_repository(self):
        c = self.conn()
        rel_dl(c, "2026-12-08", 10, "macos", "universal", "dmg")
        gh_asset(c, "2026-12-08", "Pill-v1.0.0-linux-x86_64.deb", 59)
        db.upsert(c, "gh_repo_daily", {"day": "2026-12-08", "repo": "pill-tech/pill", "stars": 4,
                                       "forks": 1, "watchers": 4, "open_issues": 0,
                                       "subscribers": 4})
        c.commit()
        d = investor.build(c, "2026-12-08", "2026-12-08")
        self.assertEqual({k["key"]: k["current"] for k in d["kpis"]}["downloads"], 10)
        self.assertEqual({f["stage"]: f["value"] for f in d["funnel"]}["Downloads"], 10)
        self.assertEqual((d["github"][0]["repo"], d["github"][0]["release_files"]),
                         ("pill-tech/pill", 59))
        self.assertIn("never added to downloads", d["methodology"])
        self.assertIn("| Release files |", investor.render(d, "md"))
        self.assertIn("<th>Release files</th>", investor.render(d, "html"))
        self.assertIn(["github", "release_files", "pill-tech/pill", "59", "", "", ""],
                      list(csv_rows(investor.render(d, "csv"))))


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


# --- app stores ------------------------------------------------------------------------------

OPENSSL_OK = os.path.exists(stores.OPENSSL)
SALES_HEAD = ("Provider\tProvider Country\tSKU\tDeveloper\tTitle\tVersion\tProduct Type Identifier\t"
              "Units\tDeveloper Proceeds\tBegin Date\tEnd Date\tCustomer Currency\tCountry Code\t"
              "Currency of Proceeds\tApple Identifier\tCustomer Price")


def sales_report(*rows, app=stores.ASC_APP):
    """A gzipped daily Summary Sales Report of (product type, units[, Apple Identifier])."""
    lines = [SALES_HEAD] + ["\t".join(
        ["APPLE", "US", "sku", "Dev \"Q\"", "Pill", "1.0", r[0], str(r[1]), "0", "12/07/2026",
         "12/07/2026", "USD", "US", "USD", r[2] if len(r) > 2 else app, "0"]) for r in rows]
    return gzip.compress(("\n".join(lines) + "\n").encode())


def installs_report(*rows, package=stores.PACKAGE):
    """A monthly Google Play installs report of (day, country, user installs, upgrades, uninstalls),
    in UTF-16 as Google writes it."""
    head = ("Date,Package Name,Country,Current Device Installs,Installs on active devices,Daily Device "
            "Installs,Daily Device Uninstalls,Daily Device Upgrades,Current User Installs,Total User "
            "Installs,Daily User Installs,Daily User Uninstalls")
    lines = [f"{d},{package},{c},0,0,99,0,{up},0,0,{n},{gone}" for d, c, n, up, gone in rows]
    return "\n".join([head] + lines).encode("utf-16")


def store_file(*rows, at="2026-12-09T12:00:00Z", **more):
    return json.dumps(dict({"captured_at": at, "rows": [
        dict(zip(("day", "store", "metric", "value"), r)) for r in rows]}, **more))


def jwt_parts(token):
    import base64
    return [base64.urlsafe_b64decode(p + "=" * (-len(p) % 4)) for p in token.split(".")]


@unittest.skipUnless(OPENSSL_OK, "needs /usr/bin/openssl")
class TestAppStorePulls(TmpDir):
    """The three stores that can be asked, over fake HTTP and with the real openssl."""

    @classmethod
    def setUpClass(cls):
        def key(*args):
            return subprocess.run([stores.OPENSSL, "genpkey"] + list(args), check=True,
                                  stdout=subprocess.PIPE, stderr=subprocess.DEVNULL).stdout
        cls.ec = key("-algorithm", "EC", "-pkeyopt", "ec_paramgen_curve:P-256")
        cls.rsa = key("-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:2048")

    def ctx(self, http, now=NOW, **env):
        import base64
        account = json.dumps({"client_email": "growth@example.iam.gserviceaccount.com",
                              "private_key": self.rsa.decode(), "token_uri": "https://evil.test/"})
        asc = {"PILL_GROWTH_ASC_KEY_B64": base64.b64encode(self.ec).decode(),
               "PILL_GROWTH_ASC_KEY_ID": "KEYID12345", "PILL_GROWTH_ASC_ISSUER_ID": "issuer-uuid",
               "PILL_GROWTH_ASC_VENDOR_NUMBER": "80000001"}
        play = {"PILL_GROWTH_PLAY_KEY_B64": base64.b64encode(account.encode()).decode(),
                "PILL_GROWTH_PLAY_BUCKET": "gs://pubsite_prod_rev_0123456789/stats"}
        env = {k: v for k, v in {**asc, **play, **WAE_ENV, **env}.items() if v is not None}
        return make_ctx(http, env=env, now=now, run=subprocess.run)

    def stored(self, c, store):
        out = {}
        for day, metric, value in c.execute("SELECT day, metric, value FROM store_daily WHERE "
                                            "store = ? ORDER BY day, metric", (store,)):
            out.setdefault(day, {})[metric] = value
        return out

    def verified(self, token, pem):
        """Whether openssl takes the token's signature for the key's own."""
        head, _claims, sig = jwt_parts(token)
        if json.loads(head)["alg"] == "ES256":
            self.assertEqual(len(sig), 64)
            ints = [i.to_bytes(33, "big").lstrip(b"\0") for i in (
                int.from_bytes(sig[:32], "big"), int.from_bytes(sig[32:], "big"))]
            ints = [b"\0" + i if i[0] > 127 else i for i in ints]
            body = b"".join(b"\x02" + bytes([len(i)]) + i for i in ints)
            sig = b"\x30" + bytes([len(body)]) + body
        paths = {n: os.path.join(self.tmp.name, n) for n in ("key", "pub", "sig", "msg")}
        for name, raw in (("key", pem), ("sig", sig), ("msg", token.rsplit(".", 1)[0].encode())):
            with open(paths[name], "wb") as f:
                f.write(raw)
        subprocess.run([stores.OPENSSL, "pkey", "-in", paths["key"], "-pubout", "-out",
                        paths["pub"]], check=True)
        return subprocess.run([stores.OPENSSL, "dgst", "-sha256", "-verify", paths["pub"],
                               "-signature", paths["sig"], paths["msg"]],
                              stdout=subprocess.DEVNULL).returncode == 0

    # App Store Connect ------------------------------------------------------------------------

    def apple(self, answers):
        """Apple, answering by report date; a day not named has had no sales."""
        def answer(_m, url, _headers, _body):
            q = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(url).query))
            self.asked.append(q)
            got = answers.get(q["filter[reportDate]"], "There were no sales for the date specified.")
            return (200, {}, got) if isinstance(got, bytes) else got if isinstance(got, tuple) else \
                J({"errors": [{"status": "404", "code": "NOT_FOUND", "detail": got}]}, 404)
        self.asked = []
        return FakeHTTP().add("GET", stores.ASC_API + "/v1/salesReports?", answer)

    def test_first_downloads_are_told_from_redownloads_and_updates(self):
        http = self.apple({"2026-12-07": sales_report(
            ("1F", 4), ("1F", 2), ("1", 1), ("1T", 1), ("3F", 5), ("3", 1), ("7F", 90), ("7T", 3),
            ("IA1", 8), ("1F", 70, "999"), ("7F", 70, "999"))})
        c, ctx = self.conn(), self.ctx(http)
        out = stores.pull_app_store(ctx, c, NOW.date(), 3)
        # 12:00 UTC is 04:00 in California: the 8th is the newest day, and its report is not due.
        # So Apple's "no sales" for it is no 0 yet, and for the 6th it is.
        zero = {"first_downloads": 0, "redownloads": 0, "updates": 0}
        self.assertEqual(self.stored(c, "app_store"), {
            "2026-12-06": zero,
            "2026-12-07": {"first_downloads": 8, "redownloads": 6, "updates": 93}})
        self.assertEqual((out["days"], out["last_day"], out["not_published"], out["unknown_types"]),
                         (2, "2026-12-07", ["2026-12-08"], ["IA1"]))
        self.assertEqual([q["filter[reportDate]"] for q in self.asked],
                         ["2026-12-08", "2026-12-07", "2026-12-06"])
        self.assertEqual({k: v for k, v in self.asked[0].items() if "Date" not in k}, {
            "filter[frequency]": "DAILY", "filter[reportType]": "SALES", "filter[version]": "1_0",
            "filter[reportSubType]": "SUMMARY", "filter[vendorNumber]": "80000001"})
        token = http.calls[0][2]["Authorization"].split()[1]
        head, claims, _sig = jwt_parts(token)
        self.assertEqual(json.loads(head), {"alg": "ES256", "typ": "JWT", "kid": "KEYID12345"})
        now = int(NOW.timestamp())
        self.assertEqual(json.loads(claims), {
            "iss": "issuer-uuid", "iat": now, "exp": now + 600, "aud": "appstoreconnect-v1",
            "scope": ["GET /v1/salesReports?" + "&".join(       # Apple wants the whole query
                f"{k}={v}" for k, v in self.asked[0].items())]})
        self.assertEqual(len({c[2]["Authorization"] for c in http.calls}), 3)
        self.assertTrue(self.verified(token, self.ec))
        head, claims, sig = token.split(".")
        self.assertFalse(self.verified(".".join((head, claims[::-1], sig)), self.ec))
        # Later that day the report is due, and an early "no sales" gives way to the figures.
        late = self.ctx(self.apple({}), now=NOW + dt.timedelta(hours=5))
        stores.pull_app_store(late, c, NOW.date(), 1)
        self.assertEqual(self.stored(c, "app_store")["2026-12-08"], zero)
        late = self.ctx(self.apple({"2026-12-08": sales_report(("1F", 3))}),
                        now=NOW + dt.timedelta(hours=6))
        stores.pull_app_store(late, c, NOW.date(), 1)
        self.assertEqual(self.stored(c, "app_store")["2026-12-08"], dict(zero, first_downloads=3))

    def test_what_apple_does_not_say_stays_unknown(self):
        c = self.conn()
        ctx = self.ctx(self.apple({"2026-12-08": "Report is not available yet. Daily reports for",
                                   "2026-12-07": "Something else", "2026-12-05": (410, {}, b"{}")}))
        out = stores.pull_app_store(ctx, c, NOW.date(), 9)
        self.assertEqual(list(self.stored(c, "app_store")), ["2026-12-06"])
        self.assertEqual(len(self.asked), 4)                   # 410: Apple keeps nothing older
        self.assertEqual(out["not_published"], ["2026-12-08", "2026-12-07"])
        for answer, said in (((500, {}, b"{}"), "vendor number"), ((401, {}, b"no"), "HTTP 401"),
                             (b"<html>", "no column"), (b"\x1f\x8bjunk", "gzipped")):
            with self.subTest(said), self.assertRaisesRegex(net.GrowthError, said):
                stores.pull_app_store(self.ctx(self.apple({"2026-12-08": answer})), c, NOW.date())

    def test_a_missing_setting_is_named_and_a_bad_key_is_not_shown(self):
        c = self.conn()
        with self.assertRaisesRegex(net.NotConfigured, "pill-apple-appstore-vendor-number"):
            stores.pull_app_store(self.ctx(FakeHTTP(), PILL_GROWTH_ASC_VENDOR_NUMBER=None), c,
                                  NOW.date())
        for bad in ("bm90IGEga2V5", "%%%"):
            with self.assertRaises(net.GrowthError) as e:
                stores.pull_app_store(self.ctx(FakeHTTP(), PILL_GROWTH_ASC_KEY_B64=bad), c,
                                      NOW.date())
            self.assertNotIn(bad, str(e.exception))
        with self.assertRaisesRegex(net.GrowthError, "P-256"):        # an RSA key signs no ES256
            stores.signed_jwt(self.ctx(FakeHTTP()), "ES256", {}, self.rsa)

    def test_the_keychain_items_are_asked_for_by_name(self):
        import base64
        items = {"pill-apple-appstore-api-key-p8-b64": base64.b64encode(self.ec).decode(),
                 "pill-apple-appstore-api-key-id": "KEYID12345",
                 "pill-apple-appstore-api-issuer-id": "issuer-uuid",
                 "pill-apple-appstore-vendor-number": "80000001"}
        asked = []

        def run(argv, **kw):
            if argv[0] != "security":
                return subprocess.run(argv, **kw)
            asked.append(argv)
            return subprocess.CompletedProcess(argv, 0, items[argv[argv.index("-s") + 1]] + "\n")
        ctx = make_ctx(self.apple({}), env={"PILL_GROWTH_FORCE_KEYCHAIN": "1"}, run=run)
        self.assertEqual(stores.pull_app_store(ctx, self.conn(), NOW.date(), 2)["days"], 1)
        self.assertEqual([a[1:] for a in asked], [["find-generic-password", "-s", s, "-a",
                                                   "3GZZD2DPDP", "-w"] for s in items])

    # Google Play ----------------------------------------------------------------------------------

    def google(self, months):
        def report_(_m, url, _headers, _body):
            month = re.search(r"_(\d{6})_country", url).group(1)
            return (200, {}, months[month]) if month in months else (404, {}, b"")
        return FakeHTTP().add("POST", stores.GOOGLE_TOKEN, J({"access_token": "ya29.play"})).add(
            "GET", "https://storage.googleapis.com/storage/v1/b/pubsite_prod_rev_0123456789/o/"
                   "stats%2Finstalls%2Finstalls_dev.pill.app_", report_)

    def test_google_plays_installs_are_kept_as_not_split(self):
        http = self.google({"202612": installs_report(
            ("2026-12-01", "AE", 2, 5, 0), ("2026-12-01", "DE", 1, 1, 1), ("2026-12-03", "", 4, 0, 0))})
        c, ctx = self.conn(), self.ctx(http)
        out = stores.pull_google_play(ctx, c, NOW.date(), 14)
        zero = {"unsplit_downloads": 0, "updates": 0, "uninstalls": 0}
        self.assertEqual(self.stored(c, "google_play"), {
            "2026-12-01": {"unsplit_downloads": 3, "updates": 6, "uninstalls": 1},
            "2026-12-02": zero,                               # left out between two reported days
            "2026-12-03": dict(zero, unsplit_downloads=4)})     # and nothing after the last
        self.assertEqual((out["last_day"], out["months_missing"]), ("2026-12-03", ["202611"]))
        apps = report.metrics(c, "2026-12-01", "2026-12-08")["app_downloads"]
        self.assertIsNone(apps["total"])                        # never first-time on Google's word
        form = dict(urllib.parse.parse_qsl(http.calls[0][3].decode()))
        head, claims, _sig = jwt_parts(form["assertion"])
        self.assertEqual(json.loads(head)["alg"], "RS256")
        self.assertEqual((json.loads(claims)["scope"], json.loads(claims)["aud"]), (
            "https://www.googleapis.com/auth/devstorage.read_only", stores.GOOGLE_TOKEN))
        self.assertTrue(self.verified(form["assertion"], self.rsa))
        self.assertFalse([u for _m, u, _h, _b in http.calls if "evil" in u])
        # Only the lookback's days, whatever else the month's file holds.
        c.execute("DELETE FROM store_daily")
        stores.pull_google_play(self.ctx(http), c, dt.date(2026, 12, 5), 2)
        self.assertEqual(list(self.stored(c, "google_play")), ["2026-12-03"])

    def test_google_play_is_optional_and_its_settings_are_checked(self):
        c = self.conn()
        with self.assertRaisesRegex(net.NotConfigured, "pill-growth-play"):
            stores.pull_google_play(self.ctx(FakeHTTP(), PILL_GROWTH_PLAY_KEY_B64=None), c, NOW.date())
        for name, bad in (("BUCKET", "my-bucket"), ("KEY_B64", "e30=")):
            with self.subTest(name), self.assertRaises(net.GrowthError) as e:
                stores.pull_google_play(self.ctx(FakeHTTP(), **{f"PILL_GROWTH_PLAY_{name}": bad}),
                                        c, NOW.date())
            self.assertNotIsInstance(e.exception, net.NotConfigured)

    # F-Droid --------------------------------------------------------------------------------------

    def cloudflare(self, answer):
        def graphql(_m, _url, _headers, body):
            v = json.loads(body)["variables"]
            self.asked.append(v)
            return answer(v["from"][:10])
        self.asked = []
        return FakeHTTP().add("GET", wae.API + "/zones?name=pill.dev", J({"result": [
            {"id": "z1", "name": "pill.dev"}], "errors": []})).add("POST", wae.API + "/graphql", graphql)

    @staticmethod
    def count(n):
        return J({"data": {"viewer": {"zones": [{"httpRequestsAdaptiveGroups":
                                                 [{"count": n}] if n else []}]}}, "errors": None})

    @staticmethod
    def refusal(message, status=200):
        return J({"data": None, "errors": [{"message": message}]}, status)

    def test_fdroid_counts_whole_apks_by_full_utc_day(self):
        http = self.cloudflare(lambda day: self.count({"2026-12-08": 5, "2026-12-07": 0}.get(day, 2)))
        c = self.conn()
        out = stores.pull_fdroid(self.ctx(http), c, NOW.date(), 3)
        self.assertEqual(self.stored(c, "fdroid"), {
            "2026-12-06": {"unsplit_downloads": 2}, "2026-12-07": {"unsplit_downloads": 0},
            "2026-12-08": {"unsplit_downloads": 5}})
        self.assertEqual((out["days"], out["first_day"], out["last_day"]),
                         (3, "2026-12-06", "2026-12-08"))
        self.assertEqual(self.asked[0], {"zone": "z1", "host": "fdroid.pill.dev",
                                         "from": "2026-12-08T00:00:00Z", "to": "2026-12-09T00:00:00Z"})
        for part in ('clientRequestPath_like: "/repo/%.apk"', "edgeResponseStatus: 200",
                     'clientRequestHTTPMethodName: "GET"'):
            self.assertIn(part, stores.FDROID_QUERY)

    def test_fdroid_without_access_is_skipped_and_the_end_of_the_data_is_no_failure(self):
        c = self.conn()
        for said, status in (("zone does not have access to the path clientRequestPath", 200),
                             ("zones [z1] are not authorized", 403)):
            with self.subTest(said), self.assertRaisesRegex(net.NotConfigured, "import-stores"):
                stores.pull_fdroid(self.ctx(self.cloudflare(lambda _d: self.refusal(said, status))),
                                   c, NOW.date())
        with self.assertRaisesRegex(net.GrowthError, "unable to execute") as e:
            stores.pull_fdroid(self.ctx(self.cloudflare(
                lambda _d: self.refusal("unable to execute query", 503))), c, NOW.date())
        self.assertNotIsInstance(e.exception, net.NotConfigured)
        self.assertEqual(self.stored(c, "fdroid"), {})
        http = self.cloudflare(lambda day: self.count(1) if day > "2026-12-05" else
                               self.refusal("cannot request data older than 259200s", 400))
        self.assertEqual(stores.pull_fdroid(self.ctx(http), c, NOW.date(), 60)["days"], 3)
        self.assertEqual(len(self.asked), 4)

    # Together ---------------------------------------------------------------------------------------

    def test_a_snapshot_takes_each_store_on_its_own_and_shows_no_secret(self):
        fakes = (self.apple({"2026-12-07": sales_report(("1F", 4))}),
                 self.cloudflare(lambda _d: self.refusal("does not have access to the path")),
                 FakeHTTP().add("POST", stores.GOOGLE_TOKEN, (400, {}, b'{"error":"invalid_grant"}')))

        def http(method, url, headers, body, timeout):
            i = 0 if url.startswith(stores.ASC_API) else 1 if url.startswith(wae.API) else 2
            return fakes[i](method, url, headers, body, timeout)
        ctx = self.ctx(http)
        code, out, err = run_cli(["snapshot", "--db", self.dbpath, "--sources", "apps",
                                  "--store-days", "2", "--no-r2", "--json"], ctx)
        res = json.loads(out)["sources"]
        self.assertEqual({k: v["status"] for k, v in res.items()}, {
            "app_store": "ok", "google_play": "error", "fdroid": "skipped", "stores": "skipped",
            "r2_archive": "skipped"})
        self.assertEqual(code, 1)
        for v in list(ctx.env.values())[:4] + ctx.secrets:
            self.assertNotIn(v, out + err)
        self.assertEqual(self.stored(self.conn(), "app_store")["2026-12-07"]["first_downloads"], 4)
        code, out, err = run_cli(["check-config", "--json", "--db", self.dbpath], self.ctx(FakeHTTP()))
        checks = json.loads(out)
        self.assertEqual({checks[k]["status"] for k in ("app_store", "google_play", "fdroid")},
                         {"ready"})
        for v in ctx.secrets:
            self.assertNotIn(v, out + err)


class TestImportStores(TmpDir):
    ROWS = (("2026-12-08", "xiaomi", "unsplit_downloads", 6),
            ("2026-12-07", "google_play", "first_downloads", 3),
            ("2026-12-07", "google_play", "updates", 0))

    def put(self, text, code=0):
        path = os.path.join(self.tmp.name, "stores.json")
        with open(path, "w", encoding="utf-8") as f:
            f.write(text)
        got, out, err = run_cli(["import-stores", "--file", path, "--db", self.dbpath], make_ctx())
        self.assertEqual(got, code, out + err)
        return json.loads(out) if not code else err

    def test_import_keeps_the_figures_and_a_run(self):
        out = self.put(store_file(*self.ROWS))
        self.assertEqual(out, {"rows": 3, "changed": 3, "last_day": {
            "xiaomi": "2026-12-08", "google_play": "2026-12-07"}})
        c = self.conn()
        self.assertEqual([tuple(r) for r in c.execute("SELECT * FROM store_daily ORDER BY day, "
                                                      "metric")], sorted(self.ROWS))
        self.assertEqual(c.execute("SELECT sources_ok FROM runs").fetchone()[0], '["stores"]')
        # Read again: a revised figure stands, the others are left alone.
        out = self.put(store_file(("2026-12-07", "google_play", "first_downloads", 4)))
        self.assertEqual((out["rows"], out["changed"]), (1, 1))
        self.assertEqual(self.put(store_file(("2026-12-07", "google_play", "first_downloads", 4)))
                         ["changed"], 0)
        self.assertEqual(c.execute("SELECT COUNT(*), SUM(value) FROM store_daily").fetchone()[:],
                         (3, 10))

    def test_every_store_can_be_imported(self):
        self.put(store_file(*(("2026-12-07", s, "first_downloads", 1) for s in sources.STORES)))
        apps = report.metrics(self.conn(), "2026-12-07", "2026-12-07")["app_downloads"]
        self.assertEqual((apps["total"], len(apps["stores"])), (7, 7))
        self.assertEqual({x["store"] for x in apps["stores"]}, {
            "app_store", "google_play", "fdroid", "xiaomi", "vivo", "honor", "huawei"})

    def test_a_bad_figure_keeps_the_whole_file_out(self):
        good = self.ROWS[0]
        for bad, said in (
                (("2026-12-09", "xiaomi", "updates", 1), "was not over"),
                (("2026-12-07", "play", "updates", 1), "store must be one of app_store"),
                (("2026-12-07", "vivo", "downloads", 1), "metric must be one of first_downloads"),
                (("2026-12-07", "vivo", "updates", 1.5), "whole number"),
                (("2026-12-07", "vivo", "updates", "1.2K"), "whole number"),
                (("2026-12-07", "vivo", "updates", True), "whole number"),
                (("2026-12-07", "vivo", "updates", -1), "whole number"),
                (("2026-02-30", "vivo", "updates", 1), "not a real date"),
                (("2026-12-08", "xiaomi", "unsplit_downloads", 7), "a second")):
            with self.subTest(bad):
                self.assertIn(said, self.put(store_file(good, bad), code=1))
        early = "2026-12-09T05:00:00Z"                 # still the 8th in California
        self.assertIn("was not over in App Store", self.put(store_file(
            good, ("2026-12-08", "app_store", "updates", 1), at=early), code=1))
        for text, said in (("nope", "not JSON"), ("[]", "not a JSON object"),
                           (store_file(), "list of figures"), (store_file(good, at=None), "captured_at"),
                           (store_file(good, at="2026-12-10T00:00:00Z"), "in the future"),
                           (store_file(good, note="x"), "unknown field")):
            self.assertIn(said, self.put(text, code=1))
        self.assertFalse(os.path.exists(self.dbpath))
        self.put(store_file(good, at=early))                      # over in UTC, so in China too

    def test_the_file_can_be_a_source_of_its_own(self):
        path, c = os.path.join(self.tmp.name, "export.json"), self.conn()
        ctx = make_ctx(env={"PILL_GROWTH_STORE_EXPORT": path})
        for ask in (make_ctx(), ctx):                             # not set, and no file yet
            with self.assertRaises(net.NotConfigured):
                sources.pull_stores(ask, c, NOW.date())
        with open(path, "w", encoding="utf-8") as f:
            f.write(store_file(*self.ROWS))
        self.assertEqual(sources.pull_stores(ctx, c, NOW.date())["changed"], 3)

    def test_an_old_day_imported_late_is_archived(self):
        fake = FakeR2()
        self.put(store_file(("2026-10-02", "vivo", "first_downloads", 9), *self.ROWS))
        c = self.conn()
        ctx = make_ctx(fake, env=R2_ENV)
        r2.archive_run(ctx, c, NOW.date(), "2026-11-25", "run")
        path = os.path.join(self.tmp.name, "rebuilt.sqlite3")
        r2.rebuild_from_r2(ctx, path)
        got = db.open_db(path)
        self.addCleanup(got.close)
        self.assertEqual(table_rows(got)["store_daily"], table_rows(c)["store_daily"])
        self.assertEqual(len(table_rows(got)["store_daily"]), 4)


class TestAppDownloads(TmpDir):
    """report.app_downloads: what the stores count, apart from everything the site counts."""

    def setUp(self):
        super().setUp()
        self.c = self.conn()
        for day, store, metric, value in (
                ("2026-12-01", "app_store", "first_downloads", 4),
                ("2026-12-01", "app_store", "redownloads", 2),
                ("2026-12-01", "app_store", "updates", 50),
                ("2026-12-02", "app_store", "first_downloads", 0),
                ("2026-12-03", "app_store", "first_downloads", 1),
                ("2026-12-01", "google_play", "first_downloads", 3),
                ("2026-12-01", "google_play", "unsplit_downloads", 8),
                ("2026-12-02", "google_play", "unsplit_downloads", 9),
                ("2026-12-02", "fdroid", "unsplit_downloads", 40)):
            db.upsert(self.c, "store_daily", {"day": day, "store": store, "metric": metric,
                                              "value": value})
        site = {"path": "/", "referrer_host": "", "utm_source": "", "utm_campaign": "",
                "os": "android", "country": "AE", "engaged_ms_sum": 0}
        for page, target, n in (("/", "footer:fdroid", 5), ("/support/", "footer:fdroid", 1),
                                ("/", "footer:getapps", 2), ("/", "footer:discord", 9)):
            db.upsert(self.c, "wae_site_daily", dict(
                site, day="2026-12-01", event="outbound", path=page, target=target,
                events_count=n, unique_sessions=n))
        for event, n in (("outbound", 17), ("store:ios", 6), ("store:android", 3), ("download", 2)):
            db.upsert(self.c, "wae_site_totals_daily", {
                "day": "2026-12-01", "event": event, "events_count": n, "unique_sessions": n})
        for channel in ("stable", db.EVERY_CHANNEL):
            db.upsert(self.c, "wae_downloads_daily", {"day": "2026-12-01", "channel": channel,
                                                      "segment": "all", "unique_downloads": 10})
        self.c.commit()

    def test_only_first_time_downloads_are_added_up(self):
        m = report.metrics(self.c, "2026-12-01", "2026-12-04")
        apps = m["app_downloads"]
        self.assertEqual((apps["total"], apps["whole"], apps["through"], apps["last_day"]),
                         (8, False, "2026-12-01", "2026-12-03"))
        self.assertEqual(apps["configured_stores"], ["app_store", "google_play", "fdroid"])
        rows = {x["store"]: x for x in apps["stores"]}
        self.assertEqual(rows["app_store"], {
            "store": "app_store", "label": "App Store", "platform": "ios",
            "figure": "first_downloads", "count": 5, "in_total": True, "redownloads": 2,
            "updates": 50, "uninstalls": None, "days": 3, "last_day": "2026-12-03"})
        # Google Play said which are first-time on one day: its other count stays out of it.
        self.assertEqual((rows["google_play"]["count"], rows["google_play"]["last_day"]),
                         (3, "2026-12-01"))
        self.assertEqual((rows["fdroid"]["count"], rows["fdroid"]["in_total"]), (40, False))
        self.assertEqual({k: v for k, v in rows["vivo"].items() if v}, {
            "store": "vivo", "label": "vivo V-Appstore", "platform": "android"})
        s = m["series"]
        self.assertEqual(s["app_downloads"], [["2026-12-01", 7], ["2026-12-02", 0],
                                              ["2026-12-03", 1], ["2026-12-04", None]])
        self.assertEqual([v for _d, v in s["app_downloads_fdroid"]], [None, 40, None, None])
        self.assertLessEqual(set(report.APP_SERIES), set(s))
        one = report.metrics(self.c, "2026-12-01", "2026-12-01")["app_downloads"]
        self.assertEqual((one["total"], one["whole"]), (7, True))
        none = report.metrics(self.c, "2026-12-04", "2026-12-04")
        self.assertEqual((none["app_downloads"]["total"], none["combined_downloads"]),
                         (None, {"desktop": 0, "mobile": None, "total": None}))

    def test_the_desktop_figures_hold_none_of_it(self):
        m = report.metrics(self.c, "2026-12-01", "2026-12-04")
        self.assertEqual((m["downloads"]["unique_downloads"], m["website"]["download_clicks"]),
                         (10, 2))
        self.assertEqual(m["combined_downloads"], {"desktop": 10, "mobile": 8, "total": 18})
        without = dict(m)
        self.c.execute("DELETE FROM store_daily")
        bare = report.metrics(self.c, "2026-12-01", "2026-12-04")
        for part in ("downloads", "website", "fleet", "relay", "discovery"):
            self.assertEqual(bare[part], without[part], part)

    def test_each_store_opened_from_the_site_has_its_line(self):
        w = report.metrics(self.c, "2026-12-01", "2026-12-04")["website"]
        self.assertEqual(w["store_clicks"], [
            {"target": "ios", "id": "app_store", "store": "App Store", "via": "/dl/ios",
             "clicks": 6, "sessions": 6},
            {"target": "android", "id": "google_play", "store": "Google Play",
             "via": "/dl/android", "clicks": 3, "sessions": 3},
            {"target": "footer:fdroid", "id": "fdroid", "store": "F-Droid", "via": "footer",
             "clicks": 6, "sessions": 6},
            {"target": "footer:getapps", "id": "xiaomi", "store": "Xiaomi GetApps", "via": "footer",
             "clicks": 2, "sessions": 2}])
        self.assertLessEqual({x["id"] for x in w["store_clicks"]}, set(sources.STORES))
        self.assertEqual(set(report.STORE_IDS), set(wae.STORES))
        self.assertLessEqual({t for t, _s in report.FOOTER_STORES},
                             {t for e, t, _a, _p in report.FUNNEL_ACTIONS if e == "outbound"})
        md = report.render_md(report.build(self.c, dt.date(2026, 12, 4), 4))
        for line in ("F-Droid clicks (footer, not in downloads): **6**",
                     "Mobile app, first-time downloads: **8** (as the stores count them, not in "
                     "unique downloads)",
                     "| F-Droid | 40 | not split, not in the sum | n/a | n/a | 1 of 4 | 2026-12-02 |"):
            self.assertIn(line, md)

    def test_the_investor_report_has_them_once_a_store_was_read(self):
        data = investor.build(self.c, "2026-12-01", "2026-12-03")
        k = {x["key"]: x for x in data["kpis"]}
        self.assertEqual((k["app_downloads"]["current"], k["app_downloads"]["previous"],
                          k["downloads"]["current"]), (8, None, 10))
        self.assertEqual([x["store"] for x in data["app_downloads"]["stores"]],
                         ["app_store", "google_play", "fdroid"])
        self.assertEqual(next(s["value"] for s in data["funnel"] if s["stage"] == "Downloads"), 10)
        text = {fmt: investor.render(data, fmt) for fmt in investor.FORMATS}
        self.assertIn("| F-Droid | n/a | 40 | n/a | n/a | 1 of 3 |", text["md"])
        self.assertIn("| App Store | 5 | n/a | 2 | 50 | 3 of 3 |", text["md"])
        self.assertIn("<h2>Mobile app stores</h2>", text["html"])
        rows = list(csv_rows(text["csv"]))
        self.assertIn(["app_downloads", "unsplit_downloads", "F-Droid", "40", "", "", ""], rows)
        self.assertIn(["daily", "app_downloads", "2026-12-01", "7", "", "", ""], rows)
        self.assertTrue(all("never part of unique downloads" in text[f] for f in ("md", "html")))
        self.c.execute("DELETE FROM store_daily")
        data = investor.build(self.c, "2026-12-01", "2026-12-03")
        self.assertIsNone(data["app_downloads"])
        self.assertNotIn("app_downloads", [x["key"] for x in data["kpis"]])
        for fmt in ("md", "html", "csv"):
            self.assertNotIn("app store", investor.render(data, fmt).lower())

    def test_a_change_needs_every_store_on_every_day(self):
        full = dict(app_downloads={"total": 9, "whole": True})
        part = dict(app_downloads={"total": 4, "whole": False})
        for cur, prev, want in ((full, full, (9, 9)), (full, part, (9, None)),
                                (part, full, (4, None)), (full, None, (9, None))):
            self.assertEqual(report.app_downloads_pair(cur, prev), want)


# --- the X account ------------------------------------------------------------------------

def x_file(rows, at="2026-12-09T06:05:00Z", **more):
    """An import-x snapshot of {day: figures}."""
    return json.dumps(dict({"captured_at": at, "source_panel": "Content",
                            "rows": [dict(v, day=d) for d, v in rows.items()]}, **more))


class TestX(TmpDir):
    CONTENT = dict(impressions=400, profile_visits=9, engagements=30, likes=11, replies=6,
                   reposts=2, bookmarks=8, new_follows=5)

    def put(self, rows, at="2026-12-09T06:05:00Z", now=NOW, **more):
        """Import through the CLI, as the daily routine does."""
        path = os.path.join(self.tmp.name, "x.json")
        with open(path, "w") as f:
            f.write(x_file(rows, at, **more))
        code, out, err = run_cli(["import-x", "--file", path, "--db", self.dbpath],
                                 make_ctx(now=now))
        self.assertEqual((code, err), (0, ""))
        return json.loads(out)

    def day(self, day):
        row = self.conn().execute("SELECT * FROM x_daily WHERE day = ?", (day,)).fetchone()
        return {k: v for k, v in dict(row or {}).items() if v is not None}

    def x(self, start, end, **kw):
        m = report.metrics(self.conn(), start, end, **kw)
        return m["discovery"]["x"], m["series"]

    # import-x --------------------------------------------------------------------------

    def test_import_stores_the_days_and_a_run(self):
        out = self.put({"2026-12-08": self.CONTENT,
                        "2026-12-09": {"followers": 31, "following": 0, "posts_total": 9}})
        self.assertEqual(out, {"handle": "pilldotdev", "days": 2, "changed": 2,
                               "captured_at": "2026-12-09T06:05:00Z"})
        self.assertEqual(self.day("2026-12-08"), dict(
            self.CONTENT, day="2026-12-08", handle="pilldotdev", source_panel="Content",
            captured_at="2026-12-09T06:05:00Z"))
        self.assertEqual(self.day("2026-12-09"), {
            "day": "2026-12-09", "handle": "pilldotdev", "followers": 31, "following": 0,
            "posts_total": 9, "captured_at": "2026-12-09T06:05:00Z"})
        runs = self.conn().execute("SELECT * FROM runs").fetchall()
        self.assertEqual([(json.loads(r["sources_ok"]), r["sources_skipped"], r["errors_json"],
                           r["finished_at"]) for r in runs], [(["x"], "{}", "{}", NOW.isoformat())])
        self.assertEqual(self.put({"2026-12-08": self.CONTENT})["changed"], 0)     # again

    def test_import_reads_stdin(self):
        with mock.patch("sys.stdin", io.StringIO(x_file({"2026-12-09": {"followers": 31}}))):
            code, _out, err = run_cli(["import-x", "--file", "-", "--db", self.dbpath], make_ctx())
        self.assertEqual((code, err, self.day("2026-12-09")["followers"]), (0, "", 31))

    def test_a_bad_snapshot_is_refused_whole(self):
        good, ok = {"2026-12-08": {"followers": 30}}, {"followers": 1}
        for text, why in (
                ("nope", "not JSON"), ("[]", "not a JSON object"),
                (x_file({}), "list of days"), (x_file(good, handle="dullaahh"), "handle"),
                (x_file(good, posts=1), "unknown field 'posts'"),
                (x_file(good, source_panel="Promoted"), "promoted_impressions"),
                (x_file({"2026-12-08": {"impressions": 1}}, source_panel=None), "need"),
                (x_file(good, at="2026-12-09"), "captured_at"),
                (x_file(good, at="2026-12-09T06:05:00"), "captured_at"),
                (x_file(good, at=None), "captured_at"), (x_file(good, at=1), "captured_at"),
                (x_file(good, at="2026-12-10T06:05:00Z"), "future"),
                (x_file({"2026-12-9": ok}), "YYYY-MM-DD"), (x_file({"2026-02-30": ok}), "date"),
                (x_file({"2026-12-10": ok}), "later than captured_at"),
                (x_file({"2026-12-08": {}}), "no figure"),
                (x_file({"2026-12-08": {"likes": None}}), "no figure"),
                (x_file({"2026-12-08": {"impression": 1}}), "unknown field 'impression'"),
                *((x_file({"2026-12-08": {"followers": v}}), "whole number")
                  for v in (-1, 1.5, 12.0, "1,234", "31", True, 10 ** 13))):
            # A good row before the bad one is not stored either.
            if '"rows": [{' in text:
                text = text.replace('"rows": [', '"rows": [{"day": "2026-12-01", "followers": 7}, ')
            with mock.patch("sys.stdin", io.StringIO(text)):
                code, out, err = run_cli(["import-x", "--file", "-", "--db", self.dbpath],
                                         make_ctx())
            self.assertEqual((code, out), (1, ""), text)
            self.assertIn(why, err, text)
            self.assertNotIn("Traceback", err)
        c = self.conn()
        self.assertEqual([c.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
                          for t in ("x_daily", "runs")], [0, 0])
        code, _out, err = run_cli(["import-x", "--file", os.path.join(self.tmp.name, "none"),
                                   "--db", self.dbpath], make_ctx())
        self.assertEqual((code, err.startswith("growth: FileNotFoundError")), (1, True))

    def test_the_store_and_its_run_are_written_together(self):
        self.put({"2026-12-08": {"followers": 30}})
        with mock.patch.object(db, "record_run", side_effect=sqlite3.OperationalError("full")), \
                mock.patch("sys.stdin", io.StringIO(x_file({"2026-12-08": {"followers": 99}}))):
            code, _out, _err = run_cli(["import-x", "--file", "-", "--db", self.dbpath], make_ctx())
        self.assertEqual((code, self.day("2026-12-08")["followers"]), (1, 30))

    def test_a_running_snapshot_refuses_the_import(self):
        with db.write_lock(self.dbpath), \
                mock.patch("sys.stdin", io.StringIO(x_file({"2026-12-08": {"followers": 1}}))):
            code, _out, err = run_cli(["import-x", "--file", "-", "--db", self.dbpath], make_ctx())
        self.assertEqual((code, "another growth.py run" in err), (1, True))

    def test_the_later_capture_wins_and_gaps_are_filled(self):
        self.put({"2026-12-07": dict(self.CONTENT, followers=20)}, "2026-12-08T06:05:00Z")
        # Read again later: only what it holds changes.
        self.put({"2026-12-07": {"impressions": 410}}, "2026-12-09T06:05:00Z")
        # An older file found afterwards fills what nobody read, and rolls nothing back.
        self.put({"2026-12-07": {"impressions": 1, "followers": 2, "posts_total": 8}},
                 "2026-12-08T01:00:00Z")
        self.assertEqual(self.day("2026-12-07"), dict(
            self.CONTENT, day="2026-12-07", handle="pilldotdev", impressions=410, followers=20,
            posts_total=8, source_panel="Content", captured_at="2026-12-09T06:05:00Z"))

    def test_what_a_day_had_so_far_never_stands_for_the_day(self):
        self.put({"2026-12-08": dict(self.CONTENT, followers=30, promoted_impressions=5)},
                 "2026-12-08T20:00:00Z")
        x, series = self.x("2026-12-02", "2026-12-08")
        self.assertEqual((x["followers"], x["impressions"], x["promoted_impressions"],
                          x["content_days"]), (30, None, None, 0))
        self.assertEqual(series["x_impressions"][-1], ["2026-12-08", None])
        # A live window counts it while that day is still going on.
        x, series = self.x("2026-12-02", "2026-12-08", full_end="2026-12-07")
        self.assertEqual((x["impressions"], x["content_days"]), (400, 1))
        self.assertEqual(series["x_impressions"][-1], ["2026-12-08", 400])
        # The next morning's reading replaces all of it, what it could not read included.
        self.put({"2026-12-08": {"impressions": 900}}, "2026-12-09T06:05:00Z")
        self.assertEqual(self.day("2026-12-08"), {
            "day": "2026-12-08", "handle": "pilldotdev", "followers": 30, "impressions": 900,
            "source_panel": "Content", "captured_at": "2026-12-09T06:05:00Z"})
        self.assertEqual(self.x("2026-12-02", "2026-12-08")[0]["impressions"], 900)

    # snapshot --sources x -------------------------------------------------------------------

    def snapshot(self, path=None, now=NOW):
        env = {"PILL_GROWTH_X_EXPORT": path} if path else {}
        code, out, _err = run_cli(["snapshot", "--sources", "stores,x", "--no-r2", "--json",
                                   "--db", self.dbpath], make_ctx(env=env, now=now))
        return code, json.loads(out)["sources"]["x"]

    def test_a_snapshot_reads_a_fresh_file_and_never_fails_for_want_of_one(self):
        path = os.path.join(self.tmp.name, "x.json")
        self.assertEqual([self.snapshot()[0], self.snapshot(path)[0]], [0, 0])
        for got in (self.snapshot(), self.snapshot(path)):                 # unset, then no file
            self.assertEqual((got[0], got[1]["status"]), (0, "skipped"))
        with open(path, "w") as f:
            f.write(x_file({"2026-12-08": self.CONTENT}))
        code, got = self.snapshot(path)
        self.assertEqual((code, got["status"], got["summary"]["changed"]), (0, "ok", 1))
        code, got = self.snapshot(path)                                    # the same one an hour on
        self.assertEqual((code, got["status"]), (0, "skipped"))
        self.assertIn("2026-12-09T06:05:00Z", got["reason"])
        with open(path, "w") as f:
            f.write("{")
        code, got = self.snapshot(path)
        self.assertEqual((code, got["status"], got["error"]), (1, "error", "X snapshot is not JSON"))
        self.assertEqual(self.day("2026-12-08")["impressions"], 400)

    # Counting ---------------------------------------------------------------------------------

    def test_no_snapshot_is_unknown_never_zero(self):
        x, series = self.x("2026-12-01", "2026-12-08")
        self.assertEqual((x.pop("handle"), x.pop("content_days")), ("pilldotdev", 0))
        self.assertEqual(set(x.values()), {None})
        for key in ("x_followers", "x_impressions"):
            self.assertEqual(series[key], [[f"2026-12-0{d}", None] for d in range(1, 9)])
        self.assertNotIn("X (@pilldotdev", report.render_md(report.build(self.conn(), NOW.date())))
        # A day read as 0 is 0.
        self.put({"2026-12-08": {"followers": 0, "impressions": 0}})
        x, series = self.x("2026-12-01", "2026-12-08")
        self.assertEqual((x["followers"], x["followers_gained"], x["impressions"], x["likes"],
                          x["content_days"]), (0, None, 0, None, 1))
        self.assertEqual(series["x_impressions"][-2:], [["2026-12-07", None], ["2026-12-08", 0]])

    def test_growth_is_measured_from_the_last_count_before_the_window(self):
        self.put({"2026-11-30": {"followers": 20, "posts_total": 4},
                  "2026-12-03": {"followers": 18}, "2026-12-07": {"followers": 25, "posts_total": 6}})
        got = lambda *w, **kw: [self.x(*w, **kw)[0][k] for k in (  # noqa: E731
            "followers", "followers_day", "followers_gained", "followers_from", "posts_total_gained")]
        self.assertEqual(got("2026-12-01", "2026-12-08"),
                         [25, "2026-12-07", 5, "2026-11-30", 2])
        self.assertEqual(got("2026-12-01", "2026-12-05"), [18, "2026-12-03", -2, "2026-11-30", None])
        # The first count is in the window: from that day on, and the day says so.
        self.assertEqual(got("2026-11-01", "2026-12-08"), [25, "2026-12-07", 5, "2026-11-30", 2])
        # Nobody read it during the window: the count stands, how it moved is unknown.
        self.assertEqual(got("2026-12-08", "2026-12-08"), [25, "2026-12-07", None, "2026-12-07", None])

    def test_counting_starts_on_the_launch_day(self):
        self.put({d: dict(self.CONTENT, followers=n) for d, n in (
            ("2026-11-20", 3), ("2026-11-30", 10), ("2026-12-01", 14), ("2026-12-08", 30))})
        x, series = self.x("2026-11-09", "2026-12-08", since="2026-12-01")
        self.assertEqual((x["followers"], x["followers_gained"], x["followers_from"],
                          x["impressions"], x["content_days"]), (30, 20, "2026-11-30", 800, 2))
        self.assertEqual(series["x_followers"][0], ["2026-12-01", 14])
        # With no count from its eve, growth starts at the first one after it.
        x = self.x("2026-11-09", "2026-12-08", since="2026-11-25")[0]
        self.assertEqual((x["followers_gained"], x["followers_from"]), (20, "2026-11-30"))
        # Before the launch nothing was read, however old the store.
        self.assertIsNone(self.x("2026-12-08", "2026-12-08", since="2026-12-20")[0]["followers"])
        # A reset store goes by its cutoff the same way.
        c = self.conn()
        with c:
            deleted = db.prune_before(c, "2026-12-01")
        self.assertEqual(deleted["x_daily"], 2)
        x = self.x("2026-11-09", "2026-12-08")[0]
        self.assertEqual((x["followers_gained"], x["followers_from"]), (16, "2026-12-01"))

    def test_live_counts_today_apart_from_the_window(self):
        self.put({"2026-12-07": {"followers": 25}, "2026-12-08": {"followers": 28}})
        live = lambda today="2026-12-09", **kw: [report.x_live(  # noqa: E731
            self.conn(), "2026-12-08", today, **kw)[k] for k in (
                "followers", "followers_day", "followers_gained", "followers_from")]
        self.assertEqual(live(), [28, "2026-12-08", None, "2026-12-08"])       # not read today
        self.put({"2026-12-09": {"followers": 31}})
        self.assertEqual(live(), [31, "2026-12-09", 3, "2026-12-08"])
        self.assertEqual(live(since=dt.date(2026, 12, 9)), [31, "2026-12-09", 3, "2026-12-08"])
        self.assertEqual(live(since=dt.date(2026, 12, 10)), [31, "2026-12-09", None, "2026-12-09"])

    def test_promoted_is_never_in_another_figure(self):
        rows = {f"2026-12-0{d}": self.CONTENT for d in range(1, 9)}
        self.put(rows)
        before = report.metrics(self.conn(), "2026-12-01", "2026-12-08")
        text = investor.render_md(investor.build(self.conn(), "2026-12-01", "2026-12-08"))
        self.put({"2026-12-03": {"promoted_impressions": 50000}}, source_panel=None)
        after = report.metrics(self.conn(), "2026-12-01", "2026-12-08")
        self.assertEqual(after["discovery"]["x"].pop("promoted_impressions"), 50000)
        self.assertIsNone(before["discovery"]["x"].pop("promoted_impressions"))
        self.assertEqual(after, before)
        # The investor report says it is a separate count, and gives none.
        self.assertEqual(investor.render_md(investor.build(
            self.conn(), "2026-12-01", "2026-12-08")), text)
        self.assertNotIn("50,000", text)
        # The founder report names it, beside the panel's.
        self.assertIn("| 3,200 | 72 | 240 | 40 | 8 of 9 | 50,000 |", report.render_md(
            report.build(self.conn(), NOW.date(), 9)))

    # The archive --------------------------------------------------------------------------------

    def test_archive_restore_and_rebuild_keep_every_day(self):
        fake = FakeR2()
        self.put({"2026-12-07": dict(self.CONTENT, followers=20)}, "2026-12-08T06:05:00Z")
        c = self.conn()
        ctx = make_ctx(fake, env=R2_ENV, now=dt.datetime(2026, 12, 8, 12, tzinfo=UTC))
        r2.archive_run(ctx, c, dt.date(2026, 12, 8), "2026-11-24", "run1")
        # A month-old day imported later is past the bundle's lookback, and still archived.
        self.put({"2026-11-02": {"followers": 4}, "2026-12-07": {"impressions": 450},
                  "2026-12-08": self.CONTENT})
        ctx.now_box[0] = NOW
        r2.archive_run(ctx, c, NOW.date(), "2026-11-25", "run2")
        want = table_rows(c)["x_daily"]
        self.assertEqual([r[0] for r in want], ["2026-11-02", "2026-12-07", "2026-12-08"])
        for name, restore in (("sync", r2.sync_from_r2), ("rebuild", r2.rebuild_from_r2)):
            path = os.path.join(self.tmp.name, name + ".sqlite3")
            restore(ctx, path)
            got = db.open_db(path)
            self.addCleanup(got.close)
            self.assertEqual(table_rows(got)["x_daily"], want, name)

    def test_a_v5_store_and_its_bundles_still_load(self):
        with mock.patch.object(db, "SCHEMA_VERSION", 5):
            old = self.conn()
            old.execute("DROP TABLE x_daily")               # v1's step builds today's tables
            db.upsert(old, "homebrew_daily", {"day": "2026-12-01", "cask": "pill"})
            old.commit()
            tables = {k: v for k, v in db.TABLES.items() if k not in db.V6_TABLES + db.V7_TABLES}
            with mock.patch.object(db, "TABLES", tables):
                bundle = json.loads(json.dumps(db.export_bundle(old, "2026-12-01", "2026-12-08")))
        self.put({"2026-12-08": self.CONTENT})
        c = self.conn()
        self.assertEqual(c.execute("PRAGMA user_version").fetchone()[0], db.SCHEMA_VERSION)
        self.assertEqual(len(table_rows(c)["homebrew_daily"]), 1)
        before = table_rows(c)
        self.assertNotIn("x_daily", bundle["tables"])
        db.apply_bundle(c, bundle)
        self.assertEqual(table_rows(c), before)

    # The investor report --------------------------------------------------------------------------

    def test_investor_report_gives_x_when_it_was_read(self):
        c = self.conn()
        db.upsert(c, "wae_site_totals_daily", {"day": "2026-10-01", "event": "pageview",
                                               "events_count": 1, "unique_sessions": 1})
        c.commit()
        data = investor.build(c, "2026-12-01", "2026-12-08")
        self.assertIsNone(data["x"])
        self.assertFalse([k for k in data["kpis"] if "x_" in k["key"]])
        for fmt in ("html", "md", "csv"):
            text = investor.render(data, fmt)
            self.assertNotIn("pilldotdev", text, fmt)
            self.assertNotIn("X figures", text, fmt)
        self.put({"2026-11-22": self.CONTENT, "2026-11-23": {"followers": 9}, "2026-11-30": {
            "followers": 10}, **{f"2026-12-0{d}": dict(self.CONTENT, followers=10 + d)
                                 for d in range(1, 8)}, "2026-12-08": {"followers": 30, "posts_total": 7}})
        data = investor.build(c, "2026-12-01", "2026-12-08")
        k = {x["key"]: (x["label"], x["current"], x["previous"], x["delta_pct"]) for x in data["kpis"]}
        self.assertEqual(k["x_followers"], ("X followers", 30, 10, 200.0))
        self.assertEqual(k["new_x_followers"], ("New X followers", 20, 1, 1900.0))
        self.assertEqual(k["x_impressions"], ("X impressions", 2800, None, None))
        self.assertEqual(data["x"], {
            "account": "@pilldotdev", "followers": 30, "followers_gained": 20,
            "counted_from": None, "posts": 7, "impressions": 2800, "profile_visits": 63,
            "engagements": 210, "days_read": 7, "days": 8})
        md = investor.render(data, "md")
        self.assertIn("## X (@pilldotdev)", md)
        self.assertIn("| 30 | 20 | 7 | 2,800 | 63 | 210 |", md)
        self.assertIn("\nImpressions, visits and engagements: 7 of 8 days\n", md)
        self.assertIn("Content panel", data["methodology"])
        self.assertNotIn("organic", md.lower())                        # X never calls it that
        html_doc = investor.render(data, "html")
        self.assertIn("<h2>X (@pilldotdev)</h2>", html_doc)
        self.assertEqual(len(data["kpis"]) % 3, 0)                     # rows of three, all full
        rows = list(csv_rows(investor.render(data, "csv")))
        self.assertIn(["x", "followers_gained", "@pilldotdev", "20", "", "", ""], rows)
        # Counted from a day inside the period: said so.
        data = investor.build(c, "2026-11-01", "2026-12-08", since="2026-11-10")
        self.assertEqual((data["x"]["followers_gained"], data["x"]["counted_from"]),
                         (21, "2026-11-23"))
        self.assertIn("Gained since 2026-11-23 · Impressions, visits and engagements: 8 of 29 days",
                      investor.render(data, "md"))


# --- Search Console: overall and generativeAi ------------------------------------------

GSC_ENV = {"GSC_ACCESS_TOKEN": "ya29.tok"}
GSC_URL = "https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Apill.dev/searchAnalytics/query"


def gsc_http(answers, asked=None, meta=None):
    """Search Console holding `answers`: {(scope, dimension after date or ""): [(day, key,
    clicks, impressions, position)]}. Like Google it filters by date, pages with startRow,
    never sends a position for generativeAi, and leaves `rows` out when there are none."""
    def handle(method, url, headers, body):
        assert url == GSC_URL and headers["Authorization"] == "Bearer ya29.tok"
        q = json.loads(body)
        (asked if asked is not None else []).append(q)
        dims, scope = q["dimensions"], q["scope"]
        assert dims[0] == "date" and len(dims) <= 2 and q["type"] == "web"
        assert not (scope == "generativeAi" and "query" in dims), "Google refuses this"
        got = answers.get((scope, dims[1] if len(dims) == 2 else ""), [])
        if isinstance(got, int):
            return J({"error": {"message": "nope ya29.tok"}}, got)
        rows = []
        for day, key, clicks, imps, pos in got:
            if q["startDate"] <= day <= q["endDate"]:
                rows.append({"keys": [day] + ([key] if len(dims) == 2 else []), "clicks": clicks,
                             "impressions": imps, "ctr": clicks / imps, "position": pos})
                if scope == "generativeAi":
                    del rows[-1]["position"]
        out = {"responseAggregationType": "byPage"}
        rows = rows[q["startRow"]:q["startRow"] + q["rowLimit"]]
        if rows:
            out["rows"] = rows
        if meta:
            out["metadata"] = meta
        return J(out)
    return FakeHTTP().add("POST", "https://www.googleapis.com/webmasters/", handle)


GSC_ANSWERS = {
    ("overall", ""): [("2026-12-04", "", 1, 50, 9.0), ("2026-12-05", "", 9, 300, 7.5),
                      ("2026-12-08", "", 2, 40, 7.0)],
    ("overall", "query"): [("2026-12-05", "pill dev", 4, 20, 1.4)],
    ("overall", "page"): [
        ("2026-12-05", "https://pill.dev/", 5, 100, 4.0),
        ("2026-12-05", "http://www.pill.dev/?utm_source=x#download", 1, 300, 8.0),
        ("2026-12-05", "https://pill.dev/integrations/github", 3, 50, 6.0),
        ("2026-12-05", "https://sign.pill.dev/", 0, 7, 2.0)],
    ("generativeAi", ""): [("2026-12-05", "", 2, 120, None)],
    ("generativeAi", "page"): [("2026-12-05", "https://pill.dev/", 2, 80, None),
                               ("2026-12-05", "https://pill.dev/integrations/github/", 0, 60, None)],
}


def fake_keychain(items, asked=None):
    """`security find-generic-password -s SERVICE -a ACCOUNT -w` over {(service, account):
    value}; any other command, or a wider question, is an error."""
    def run(argv, **kw):
        if argv[:2] != ["security", "find-generic-password"]:
            raise FileNotFoundError(argv[0])
        assert len(argv) == 7 and (argv[2], argv[4], argv[6]) == ("-s", "-a", "-w"), argv
        key = (argv[3], argv[5])
        (asked if asked is not None else []).append(key)
        return subprocess.CompletedProcess(argv, 0 if key in items else 44,
                                           items.get(key, "") + "\n")
    return run


class TestKeychain(TmpDir):
    """Search Console and Bing credentials from the macOS login Keychain."""

    GSC = {("pill-growth-gsc", "client_id"): "kc-id", ("pill-growth-gsc", "client_secret"):
           "kc-secret", ("pill-growth-gsc", "refresh_token"): "kc-refresh"}
    BING = {("pill-growth-bing", "api_key"): "kc-bing+key"}
    FORCE = {"PILL_GROWTH_FORCE_KEYCHAIN": "1"}

    def google(self, sent):
        def token(method, url, headers, body):
            sent.append(dict(urllib.parse.parse_qsl(body.decode())))
            return J({"access_token": "ya29.tok"})
        return gsc_http(GSC_ANSWERS).add("POST", "https://oauth2.googleapis.com/token", token)

    def test_gsc_reads_what_the_environment_leaves_unset(self):
        sent, asked = [], []
        ctx = make_ctx(self.google(sent), env=self.FORCE, run=fake_keychain(self.GSC, asked))
        self.assertEqual(sources.pull_gsc(ctx, self.conn(), NOW.date())["rows"], 4)
        self.assertEqual(sent, [{"grant_type": "refresh_token", "client_id": "kc-id",
                                 "client_secret": "kc-secret", "refresh_token": "kc-refresh"}])
        self.assertEqual(asked, list(self.GSC))                    # each exact item, once
        self.assertLessEqual(set(self.GSC.values()) | {"ya29.tok"}, set(ctx.secrets))
        # One variable set: it wins, and its item is not even read.
        sent, asked = [], []
        ctx = make_ctx(self.google(sent), env=dict(self.FORCE, GSC_REFRESH_TOKEN="env-refresh"),
                       run=fake_keychain(self.GSC, asked))
        sources.gsc_access_token(ctx)
        self.assertEqual((sent[0]["client_id"], sent[0]["refresh_token"]), ("kc-id", "env-refresh"))
        self.assertNotIn(("pill-growth-gsc", "refresh_token"), asked)

    def test_environment_alone_never_opens_the_keychain(self):
        def no(argv, **kw):
            raise AssertionError(f"read the Keychain: {argv}")
        triplet = {"GSC_CLIENT_ID": "id", "GSC_CLIENT_SECRET": "sec", "GSC_REFRESH_TOKEN": "ref"}
        for env, want in ((GSC_ENV, "access token from env"), (triplet, "refresh token from env")):
            ctx = make_ctx(env=dict(self.FORCE, **env), run=no)
            self.assertEqual(sources.gsc_config(ctx), ("sc-domain:pill.dev", want))
        ctx = make_ctx(env=dict(self.FORCE, BING_WEBMASTER_API_KEY="env-key"), run=no)
        self.assertEqual(sources.bing_config(ctx), ("https://pill.dev/", "env-key", "env"))

    def test_bing_reads_its_key_and_redacts_it(self):
        urls = []

        def bing(method, url, headers, body):
            urls.append(url)
            return 500, {}, f"bad request {url} kc-bing+key".encode()
        ctx = make_ctx(FakeHTTP().add("GET", "https://ssl.bing.com/", bing), env=self.FORCE,
                       run=fake_keychain(self.BING))
        self.assertEqual(sources.bing_config(ctx)[1:], ("kc-bing+key", "keychain"))
        with self.assertRaises(net.GrowthError) as e:
            sources.pull_bing(ctx, self.conn(), NOW.date())
        self.assertIn("apikey=kc-bing%2Bkey", urls[0])
        self.assertNotIn("kc-bing", str(e.exception))

    def test_missing_items_or_another_system_are_not_configured(self):
        partly = {k: v for k, v in self.GSC.items() if k[1] != "client_secret"}
        for ctx in (make_ctx(env=self.FORCE, run=fake_keychain({})),
                    make_ctx(env=self.FORCE, run=fake_keychain(partly)),
                    make_ctx(env=self.FORCE)):                         # no `security` command
            with self.assertRaisesRegex(net.NotConfigured, "pill-growth-gsc Keychain items"):
                sources.gsc_config(ctx)
            with self.assertRaisesRegex(net.NotConfigured, "pill-growth-bing Keychain item"):
                sources.bing_config(ctx)
        with mock.patch.object(net.sys, "platform", "linux"):
            asked = []
            ctx = make_ctx(run=fake_keychain({**self.GSC, **self.BING}, asked))
            for fn in (sources.gsc_config, sources.bing_config):
                with self.assertRaises(net.NotConfigured):
                    fn(ctx)
            self.assertEqual(asked, [])
        with mock.patch.object(net.sys, "platform", "darwin"):
            ctx = make_ctx(run=fake_keychain(self.GSC))
            self.assertEqual(sources.gsc_config(ctx)[1], "refresh token from keychain")

    def test_a_malformed_item_is_named_and_never_shown(self):
        ctx = make_ctx(env=self.FORCE, run=fake_keychain(
            {**self.GSC, ("pill-growth-gsc", "client_secret"): "two words"}))
        with self.assertRaisesRegex(net.GrowthError, "pill-growth-gsc client_secret") as e:
            sources.gsc_access_token(ctx)
        self.assertNotIn("two words", str(e.exception))

    def test_commands_use_the_keychain_and_print_no_secret(self):
        run = fake_keychain({**self.GSC, **self.BING})
        code, out, err = run_cli(["check-config", "--json", "--db", self.dbpath],
                                 make_ctx(env=self.FORCE, run=run))
        checks = json.loads(out)
        self.assertEqual((checks["gsc"]["status"], checks["gsc"]["detail"]),
                         ("ready", "sc-domain:pill.dev via refresh token from keychain"))
        self.assertEqual((checks["bing"]["status"], checks["bing"]["detail"]),
                         ("ready", "site https://pill.dev/, key from keychain"))
        http_ = self.google([]).add("GET", "https://ssl.bing.com/", lambda m, url, h, b: (
            403, {}, f"denied {url}".encode()))
        code, out2, err2 = run_cli(["snapshot", "--db", self.dbpath, "--sources", "search",
                                    "--no-r2", "--json"], make_ctx(http_, env=self.FORCE, run=run))
        res = json.loads(out2)["sources"]
        self.assertEqual((code, res["gsc"]["status"], res["bing"]["status"]), (1, "ok", "error"))
        stored = "\n".join(self.conn().iterdump())
        for secret in list(self.GSC.values()) + ["kc-bing", "ya29.tok"]:
            self.assertNotIn(secret, out + err + out2 + err2 + stored)


class TestSearchConsole(TmpDir):
    def pull(self, c, answers=GSC_ANSWERS, lookback=10, now=NOW, **kw):
        ctx = make_ctx(gsc_http(answers, **kw), env=GSC_ENV, now=now)
        out = sources.pull_gsc(ctx, c, ctx.today(), lookback)
        c.commit()
        return out

    def scopes(self, c):
        return {(r[0], r[1]): tuple(r)[2:] for r in c.execute(
            "SELECT day, scope, clicks, impressions, position FROM search_scope_daily")}

    def pages(self, c, scope):
        return {(r[0], r[1]): tuple(r)[2:] for r in c.execute(
            "SELECT day, page, clicks, impressions, ctr, position FROM search_page_daily WHERE "
            "engine = 'gsc' AND scope = ?", (scope,))}

    def test_config_and_token_refresh(self):
        with self.assertRaises(net.NotConfigured):
            sources.gsc_config(make_ctx())
        http_ = gsc_http(GSC_ANSWERS).add("POST", "https://oauth2.googleapis.com/token",
                                          J({"access_token": "ya29.tok"}))
        ctx = make_ctx(http_, env={"GSC_CLIENT_ID": "id", "GSC_CLIENT_SECRET": "sec",
                                   "GSC_REFRESH_TOKEN": "ref"})
        self.assertEqual(sources.pull_gsc(ctx, self.conn(), NOW.date())["rows"], 4)

    def test_asks_each_scope_and_stores_them_apart(self):
        asked, c = [], self.conn()
        out = self.pull(c, asked=asked)
        self.assertEqual([(q["scope"], q["dimensions"]) for q in asked], [
            ("overall", ["date"]), ("overall", ["date", "query"]), ("overall", ["date", "page"]),
            ("generativeAi", ["date", "page"]), ("generativeAi", ["date"])])
        self.assertEqual({(q["startDate"], q["endDate"]) for q in asked},
                         {("2026-11-29", "2026-12-08")})
        self.assertEqual(out["pages"], {"overall": 3, "generativeAi": 2})
        # search_daily is as it was before v3: site totals under '*', and queries.
        self.assertEqual([tuple(r) for r in c.execute(
            "SELECT day, query, clicks, impressions, position FROM search_daily ORDER BY 1, 2")], [
            ("2026-12-04", "*", 1, 50, 9.0), ("2026-12-05", "*", 9, 300, 7.5),
            ("2026-12-05", "pill dev", 4, 20, 1.4), ("2026-12-08", "*", 2, 40, 7.0)])
        # One page however Google spells its URL, position weighted by impressions; a
        # subdomain's root is never the home page.
        self.assertEqual(self.pages(c, "overall"), {
            ("2026-12-05", "/"): (6, 400, 0.015, 7.0),
            ("2026-12-05", "/integrations/github/"): (3, 50, 0.06, 6.0),
            ("2026-12-05", "sign.pill.dev/"): (0, 7, 0, 2.0)})
        # generativeAi has no position: NULL, not 0.
        self.assertEqual(self.pages(c, "generativeAi"), {
            ("2026-12-05", "/"): (2, 80, 0.025, None),
            ("2026-12-05", "/integrations/github/"): (0, 60, 0, None)})

    def test_generative_ai_is_never_added_to_the_reports(self):
        c = self.conn()
        self.pull(c, {**GSC_ANSWERS, ("generativeAi", ""): [], ("generativeAi", "page"): []})
        without = report.metrics(c, "2026-12-01", "2026-12-08")
        self.pull(c)
        self.assertGreater(c.execute("SELECT SUM(impressions) FROM search_scope_daily WHERE scope "
                                     "= 'generativeAi'").fetchone()[0], 0)
        m = report.metrics(c, "2026-12-01", "2026-12-08")
        self.assertEqual(m, without)
        self.assertEqual((m["discovery"]["search"]["gsc"]["clicks"],
                          m["discovery"]["search"]["gsc"]["impressions"]), (12, 390))

    def test_a_settled_day_without_rows_is_zero_and_a_later_one_unknown(self):
        c = self.conn()
        self.pull(c)
        got = self.scopes(c)
        self.assertEqual(got[("2026-12-05", "generativeAi")], (2, 120, None))
        self.assertEqual(got[("2026-12-04", "generativeAi")], (0, 0, None))
        self.assertEqual(got[("2026-12-04", "overall")], (1, 50, 9.0))
        self.assertEqual(got[("2026-11-29", "overall")], (0, 0, None))
        # 12-07 is within the last three days: Google may still add it. 12-08 it has sent.
        self.assertEqual({d for d, s in got if s == "generativeAi"},
                         {f"2026-{d}" for d in ("11-29", "11-30", "12-01", "12-02", "12-03",
                                                "12-04", "12-05", "12-06")})
        self.assertEqual({d for d, s in got if s == "overall"},
                         {d for d, s in got if s == "generativeAi"} | {"2026-12-08"})
        # A zero is only a zero in the new tables: no made-up day reaches search_daily.
        self.assertEqual(c.execute("SELECT COUNT(DISTINCT day) FROM search_daily").fetchone()[0], 3)

    def test_first_incomplete_date_holds_zeros_back(self):
        c = self.conn()
        self.pull(c, meta={"first_incomplete_date": "2026-12-02"})
        self.assertEqual({d for d, s in self.scopes(c) if s == "generativeAi"},
                         {"2026-11-29", "2026-11-30", "2026-12-01", "2026-12-05"})

    def test_no_data_at_all_stores_nothing(self):
        c = self.conn()
        out = self.pull(c, {})
        self.assertEqual((out["rows"], out["pages"]), (0, {"overall": 0, "generativeAi": 0}))
        for t in ("search_daily",) + db.V3_TABLES:
            self.assertEqual(c.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0], 0, t)

    def test_a_re_read_day_is_replaced_and_an_empty_answer_erases_nothing(self):
        c = self.conn()
        self.pull(c)
        want = self.scopes(c), self.pages(c, "overall"), self.pages(c, "generativeAi")
        self.pull(c)                                                           # idempotent
        self.assertEqual((self.scopes(c), self.pages(c, "overall"),
                          self.pages(c, "generativeAi")), want)
        self.pull(c, {**GSC_ANSWERS, 
            ("generativeAi", ""): [], ("generativeAi", "page"): [],
            ("overall", "page"): [("2026-12-05", "https://pill.dev/support/", 1, 9, 3.0)]})
        self.assertEqual(self.pages(c, "overall"), {
            ("2026-12-05", "/support/"): (1, 9, 1 / 9, 3.0)})
        self.assertEqual(self.scopes(c)[("2026-12-05", "generativeAi")], (2, 120, None))
        self.assertEqual(self.pages(c, "generativeAi"), want[2])

    def test_generative_ai_starts_when_google_does(self):
        asked, c = [], self.conn()
        self.pull(c, lookback=220, asked=asked)
        self.assertEqual({q["startDate"] for q in asked if q["scope"] == "overall"},
                         {"2026-05-03"})
        self.assertEqual({q["startDate"] for q in asked if q["scope"] == "generativeAi"},
                         {"2026-05-18"})
        self.assertEqual(min(d for d, s in self.scopes(c) if s == "generativeAi"), "2026-05-18")
        asked.clear()
        out = self.pull(c, now=dt.datetime(2026, 5, 18, 12, tzinfo=UTC), asked=asked)
        self.assertEqual({q["scope"] for q in asked}, {"overall"})
        self.assertEqual(list(out["pages"]), ["overall"])

    def test_long_answers_are_paged_and_bounded(self):
        rows = [("2026-12-05", f"https://pill.dev/integrations/{i}/", 1, 10, 5.0) for i in range(5)]
        answers = {**GSC_ANSWERS, ("overall", "page"): rows}
        asked, c = [], self.conn()
        with mock.patch.object(sources, "GSC_PAGE", 2):
            self.pull(c, answers, asked=asked)
            self.assertEqual([q["startRow"] for q in asked if q["dimensions"] == ["date", "page"]
                              and q["scope"] == "overall"], [0, 2, 4])
            self.assertEqual(len(self.pages(c, "overall")), 5)
            with mock.patch.object(sources, "GSC_MAX_PAGES", 2):
                with self.assertRaisesRegex(net.PartialFailure, "ask for fewer days"):
                    self.pull(c, answers)
        # A row Google repeats across two pages counts once.
        with mock.patch.object(sources, "GSC_PAGE", 2):
            self.pull(c, {**GSC_ANSWERS, ("overall", "page"): rows[:2] + rows[1:2]})
        self.assertEqual(sum(v[0] for v in self.pages(c, "overall").values()), 2)

    def test_one_failing_query_keeps_the_rest(self):
        c = self.conn()
        with self.assertRaises(net.PartialFailure) as e:
            self.pull(c, {**GSC_ANSWERS, ("generativeAi", "page"): 400})
        c.commit()
        self.assertIn("generativeAi, date+page", str(e.exception))
        self.assertNotIn("ya29.tok", str(e.exception))
        self.assertEqual(len(self.pages(c, "overall")), 3)
        # Its pages are unknown, so its days are too: never a covered day without pages.
        self.assertEqual({s for _d, s in self.scopes(c)}, {"overall"})
        # A rejected token fails on the first request, before anything is stored.
        asked, c2 = [], db.open_db(":memory:")
        with self.assertRaisesRegex(net.GrowthError, "HTTP 403") as e:
            self.pull(c2, {("overall", ""): 403}, asked=asked)
        self.assertNotIsInstance(e.exception, net.PartialFailure)
        self.assertEqual(len(asked), 1)
        c2.close()

    def test_site_path_matches_the_workers_paths(self):
        for url, want in (
                ("https://pill.dev/", "/"), ("https://pill.dev", "/"), ("http://www.pill.dev/", "/"),
                ("https://PILL.dev/index.html", "/"), ("https://pill.dev/#faq", "/"),
                ("https://pill.dev/integrations/github/", "/integrations/github/"),
                ("https://pill.dev/integrations/github?a=1#b", "/integrations/github/"),
                ("https://pill.dev/integrations/index.html", "/integrations/"),
                ("https://pill.dev/llms.txt", "/llms.txt"),
                ("https://pill.dev/compare/v1.0", "/compare/v1.0/"),
                ("https://pill.dev/caf\u00e9", "/caf%C3%A9/"), ("https://pill.dev/a%20b/", "/a%20b/"),
                ("/integrations/github", "/integrations/github/"), ("/", "/"),
                ("/dl/mac", "/dl/mac/"), ("//x", "//x/"),
                ("https://sign.pill.dev/", "sign.pill.dev/"),
                ("https://docs.pill.dev/a/b?q=1", "docs.pill.dev/a/b"),
                ("https://pill.dev.evil.example/", "pill.dev.evil.example/")):
            self.assertEqual(sources.site_path(url), want, url)
            self.assertEqual(sources.site_path(want) if want.startswith("/") else want, want, url)
        # The Worker cuts a path at 128 characters, wherever that falls.
        deep = "/" + "a" * 200
        self.assertEqual(sources.site_path("https://pill.dev" + deep + "/"), deep[:128])
        self.assertEqual(sources.site_path(deep[:128]), deep[:128])

    def test_snapshot_gsc_days_reach_the_store_and_the_bundle(self):
        fake, asked = FakeR2(), []
        gsc = gsc_http(GSC_ANSWERS, asked)

        def both(method, url, headers, body, timeout):
            return (gsc if "googleapis" in url else fake)(method, url, headers, body, timeout)
        ctx = make_ctx(both, env=dict(GSC_ENV, **R2_ENV))
        code, out, err = run_cli(["snapshot", "--db", self.dbpath, "--sources", "gsc", "--json"], ctx)
        self.assertEqual(code, 0, out + err)
        self.assertEqual({q["startDate"] for q in asked}, {"2026-11-29"})       # default: 10 days
        asked.clear()
        ctx.now_box[0] = NOW + dt.timedelta(days=1)       # the first archive holds everything
        code, out, err = run_cli(["snapshot", "--db", self.dbpath, "--sources", "gsc",
                                  "--gsc-days", "60", "--json"], ctx)
        self.assertEqual(code, 0, out + err)
        self.assertEqual({q["startDate"] for q in asked}, {"2026-10-11"})
        res = json.loads(out)["sources"]
        self.assertEqual(res["r2_archive"]["summary"]["since"], "2026-10-11")
        bundle = json.loads(gzip.decompress(fake.objects[res["r2_archive"]["summary"]["snapshot"]][0]))
        self.assertEqual(len(bundle["tables"]["search_page_daily"]["rows"]), 5)
        for bad in ("0", "221", "x"):
            with self.assertRaises(SystemExit), contextlib.redirect_stderr(io.StringIO()):
                cli.parser().parse_args(["snapshot", "--gsc-days", bad])


class TestSchemaV3(TmpDir):
    """search_scope_daily and search_page_daily: migration, bundles, R2, archive-and-reset."""

    def search(self, c, day, pages, scope="generativeAi"):
        db.replace_search_pages(c, day, "gsc", scope, [
            {"page": p, "clicks": 0, "impressions": n, "ctr": 0} for p, n in pages.items()])
        db.upsert(c, "search_scope_daily", {"day": day, "engine": "gsc", "scope": scope, "clicks": 0,
                                            "impressions": sum(pages.values()), "ctr": 0})
        c.commit()

    def raw(self):
        c = sqlite3.connect(self.dbpath)
        self.addCleanup(c.close)
        return c

    def old_rows(self, c):
        return table_rows(c, skip=LATER_TABLES)

    def test_v2_store_migrates_keeping_every_row(self):
        make_v2_store(self.dbpath)
        raw = self.raw()
        before = {t: [tuple(r) for r in raw.execute(
            f"SELECT {', '.join(cols)} FROM {t} ORDER BY {', '.join(cols)}")]
            for t, (cols, _pk, _d) in db.TABLES.items()
            if t not in LATER_TABLES}
        self.assertEqual(len(before["search_daily"]), 1)
        mem = db.open_memory_copy(self.dbpath)            # the dashboard: the copy only
        self.assertEqual(self.old_rows(mem), before)
        self.assertEqual(table_rows(mem)["search_page_daily"], [])
        mem.close()
        self.assertEqual(raw.execute("PRAGMA user_version").fetchone()[0], 2)
        c = self.conn()
        self.assertEqual(c.execute("PRAGMA user_version").fetchone()[0], db.SCHEMA_VERSION)
        self.assertEqual(self.old_rows(c), before)
        self.assertEqual(db.meta_get(c, "star_salt"), "abc")
        self.search(c, "2026-12-01", {"/": 5})
        rows = table_rows(c)
        with c:
            for v in range(3, db.SCHEMA_VERSION + 1):     # again: changes nothing
                for stmt in db.MIGRATIONS[v]:
                    c.execute(stmt)
        db.migrate(c)
        self.assertEqual(table_rows(c), rows)
        key = [r[1] for r in c.execute("PRAGMA table_info(search_page_daily)") if r[5]]
        self.assertEqual(key, ["day", "engine", "scope", "page"])

    def test_failed_migration_leaves_the_v2_store_whole(self):
        make_v2_store(self.dbpath)

        def boom(conn):
            raise sqlite3.OperationalError("disk I/O error")
        with mock.patch.dict(db.MIGRATIONS, {3: db.MIGRATIONS[3] + [boom]}):
            with self.assertRaises(net.GrowthError):
                db.open_db(self.dbpath)
        raw = self.raw()
        self.assertEqual(raw.execute("PRAGMA user_version").fetchone()[0], 2)
        self.assertIsNone(raw.execute("SELECT 1 FROM sqlite_master WHERE name = "
                                      "'search_scope_daily'").fetchone())
        self.assertEqual(self.conn().execute("PRAGMA user_version").fetchone()[0],
                         db.SCHEMA_VERSION)

    def test_bundles_replace_a_days_pages_and_older_bundles_still_replay(self):
        c = self.conn()
        self.search(c, "2026-12-05", {"/": 5, "/gone/": 1})
        self.search(c, "2026-12-05", {"/": 7}, scope="overall")
        first = json.loads(json.dumps(db.export_bundle(c, "2026-12-01", "2026-12-06")))
        self.search(c, "2026-12-05", {"/": 6})            # re-read: /gone/ is no longer there
        second = json.loads(json.dumps(db.export_bundle(c, "2026-12-01", "2026-12-06")))
        c2 = db.open_db(":memory:")
        self.addCleanup(c2.close)
        db.apply_bundle(c2, first)
        db.apply_bundle(c2, second)
        self.assertEqual(table_rows(c2), table_rows(c))
        for version in (1, 2):                            # no such tables yet: nothing is lost
            old = {"format": db.BUNDLE_FORMAT, "schema_version": version, "tables": {
                "search_daily": {"columns": ["day", "engine", "query", "clicks"],
                                 "rows": [["2026-11-01", "gsc", "*", version]]}}}
            db.apply_bundle(c2, old)
        self.assertEqual(table_rows(c2)["search_page_daily"], table_rows(c)["search_page_daily"])
        self.assertEqual(c2.execute("SELECT clicks FROM search_daily").fetchone()[0], 2)

    def test_r2_restore_rebuild_and_reset_cover_the_new_tables(self):
        fake, c = FakeR2(), self.conn()
        ctx = make_ctx(fake, env=R2_ENV)
        self.search(c, "2026-12-05", {"/": 5, "/gone/": 1})
        self.search(c, "2026-12-08", {"/": 9})
        r2.archive_run(ctx, c, NOW.date(), "2026-11-25", "run1")
        self.search(c, "2026-12-05", {"/": 6})
        ctx.now_box[0] = NOW + dt.timedelta(days=1)
        r2.archive_run(ctx, c, ctx.today(), "2026-11-26", "run2")
        want = table_rows(c)
        c.close()

        def restored(fn, name):
            path = os.path.join(self.tmp.name, name)
            fn(ctx, path)
            rc = sqlite3.connect(path)
            self.addCleanup(rc.close)
            return rc
        for i, fn in enumerate((r2.sync_from_r2, r2.rebuild_from_r2)):
            self.assertEqual(table_rows(restored(fn, f"a{i}.sqlite3")), want)
        code, out, err = run_cli(["archive-and-reset", "--db", self.dbpath, "--before",
                                  "2026-12-08"], ctx)
        self.assertEqual(code, 0, err)
        deleted = json.loads(out)["deleted"]
        self.assertEqual((deleted["search_scope_daily"], deleted["search_page_daily"]), (1, 1))
        for i, fn in enumerate((r2.sync_from_r2, r2.rebuild_from_r2)):
            rc = restored(fn, f"b{i}.sqlite3")
            assert_pruned(self, rc, "2026-12-08")
            self.assertEqual(table_rows(rc)["search_page_daily"], [
                ("2026-12-08", "gsc", "generativeAi", "/", 0, 9, 0, None)])


# --- WAE -------------------------------------------------------------------------------

ACCOUNT = "0" * 31 + "a"


def _limit_offset(sql):
    m = re.search(r"LIMIT (\d+) OFFSET (\d+)$", sql)
    return (int(m.group(1)), int(m.group(2))) if m else (None, 0)


SITE_ROWS = [
    ("pageview", "/", "", "news.ycombinator.com", "hn", "launch", "mac", "US", 120, 50),
    ("copy", "/", "install_cmd", "", "", "", "mac", "US", 15, 14),
    ("copy", "/", "brew_cmd", "", "", "", "mac", "US", 4, 4),
    ("click", "/", "hero_download", "", "", "", "mac", "US", 22, 20),
]
SITE_DIM_NAMES = ("event", "path", "target", "referrer_host", "utm_source", "utm_campaign", "os",
                  "country")
RELEASE_ROWS = [
    # kind, channel, version, os, format, ua_version, events, day hashes
    ("artifact_download", "stable", "0.3.0", "macos", "tar.gz", "browser", 30, 25),
    ("artifact_download", "stable", "0.3.0", "linux", "tar.gz", "curl", 10, 9),
    ("artifact_download", "stable", "0.3.0", "macos", "tar.gz", "0.2.9", 7, 7),   # hub update
    ("artifact_download", "redpill", "0.3.1-redpill.2", "macos", "dmg", "browser", 20, 4),
    ("install_script", "unknown", "", "unknown", "sh", "curl", 5, 5),
    ("channel_check", "stable", "", "macos", "json", "0.3.0", 300, 40),
    ("channel_check", "stable", "", "unknown", "json", "browser", 50, 12),          # a monitor
    ("channel_check", "stable", "", "macos", "json", "0.3.1-redpill.2", 4, 1),       # dogfood
    ("channel_check", "redpill", "", "macos", "json", "0.3.1-redpill.2", 90, 3),
]


def wae_answer(sql, day="2026-12-08"):
    """The fake WAE: rows only for `day`, paged by the SQL's LIMIT/OFFSET."""
    if "quantileWeighted" in sql:
        return [{"median_ms": "42000", "events_count": "30"}]
    if "COUNT(DISTINCT blob10)" in sql:
        return [{"channel": "stable", "unique_hubs": "70"}, {"channel": "redpill", "unique_hubs": "3"}]
    if "COUNT(DISTINCT blob11)" in sql:
        return [{"channel": "stable", "unique_hubs": "120"},
                {"channel": "redpill", "unique_hubs": "4"}]
    if f"toDateTime('{day} 00:00:00')" not in sql.split("AND timestamp <")[0]:
        return []
    limit, offset = _limit_offset(sql)
    rows = _wae_rows(sql)
    return rows[offset:offset + limit] if limit is not None else rows


def _wae_rows(sql):
    if "FROM pill_site_analytics" in sql:
        if " AS segment, " in sql:              # homepage intent: 50 views, 20 intents, 55 either
            either, views = "'pageview' OR" in sql, "blob1 = 'pageview'" in sql
            return [{"segment": s, "sessions": "55" if either else "50" if views else "20"}
                    for s in ("all",) if f"'{s}' AS segment" in sql]
        if "blob4 AS referrer_host" in sql and "engaged_ms_sum" in sql:
            return [dict(zip(SITE_DIM_NAMES, r[:8]), events_count=str(r[8]), engaged_ms_sum="0")
                    for r in SITE_ROWS]
        if "blob4 AS referrer_host" in sql:
            return [dict(zip(SITE_DIM_NAMES, r[:8]), unique_sessions=str(r[9]))
                    for r in SITE_ROWS]
        if "double1 AS depth" in sql:
            return [{"depth": d, "events_count": str(n), "unique_sessions": str(n)}
                    for d, n in ((25, 40), (50, 30), (75, 20), (100, 10))]
        totals = (("click", 22, 20, 0), ("copy", 19, 18, 0), ("demo", 6, 5, 0),
                  ("download", 10, 10, 0), ("engaged", 30, 30, 1800000),
                  ("install_sh", 3, 0, 0), ("outbound", 4, 4, 0), ("pageview", 120, 50, 0))
        if " AS event, SUM(" in sql:
            return [{"event": e, "events_count": str(n), "engaged_ms_sum": str(ms)}
                    for e, n, _u, ms in totals]
        if " AS event, COUNT(DISTINCT blob12)" in sql:
            return [{"event": e, "unique_sessions": str(u)} for e, _n, u, _ms in totals if u]
        if "COUNT(DISTINCT blob12)" in sql:
            return [{"unique_sessions": "55"}]
        return [{"events_count": "214", "engaged_ms_sum": "1800000"}]
    if "blob9 AS person" in sql:            # the same few people in every row
        clients = sql.split("blob7 IN (")[1].split(")")[0]
        return [{"person": f"{i:016x}", "channel": c, "version": v, "os": o, "arch": "universal",
                 "format": f, "ua_version": ua}
                for k, c, v, o, f, ua, _n, u in RELEASE_ROWS
                if k == "artifact_download" and f"'{ua}'" in clients for i in range(u)]
    if "blob7 AS ua_version" in sql:
        return [{"kind": k, "channel": c, "version": v, "os": o, "arch": "universal",
                 "format": f, "ua_version": ua, "country": "US", "events_count": str(n),
                 "unique_day_hashes": str(u), "bytes_sum": "1000"}
                for k, c, v, o, f, ua, n, u in RELEASE_ROWS]
    if "blob13 AS cohort_hash" in sql:
        return [{"cohort_hash": f"{i:016x}", "channel": "redpill" if i < 3 else "stable"}
                for i in range(1, 8)]
    if "COUNT(DISTINCT blob9) AS unique_hubs" in sql:
        return [{"channel": "redpill", "unique_hubs": "3"},
                {"channel": "stable", "unique_hubs": "40"}]
    if "active_clients_sum" in sql:
        return [{"event": "hub_heartbeat", "intensity_bucket": "light", "country": "US",
                 "events_count": "40", "unique_hubs": "6", "active_clients_sum": "80",
                 "duration_ms_sum": "0"},
                {"event": "pair_redirect", "intensity_bucket": "", "country": "US",
                 "events_count": "12", "unique_hubs": "0", "active_clients_sum": "0",
                 "duration_ms_sum": "0"},
                {"event": "tunnel_open", "intensity_bucket": "", "country": "US",
                 "events_count": "9", "unique_hubs": "5", "active_clients_sum": "0",
                 "duration_ms_sum": "0"}]
    if "blob2 AS hub" in sql:
        return [{"hub": f"{i:016x}"} for i in range(1, 7)]
    raise AssertionError("unexpected SQL " + sql)


def wae_http(answer=wae_answer, log=None):
    def handle(method, url, headers, body):
        assert headers["Authorization"] == "Bearer cf_tok"
        sql = body.decode()
        if log is not None:
            log.append(sql)
        rows = answer(sql)
        if isinstance(rows, tuple):           # (status, body) error answers
            return rows[0], {}, rows[1]
        return J({"meta": [], "data": rows, "rows": len(rows)})
    return FakeHTTP().add("POST", f"{wae.API}/accounts/{ACCOUNT}/analytics_engine/sql", handle)


WAE_ENV = {"PILL_GROWTH_CF_ACCOUNT": ACCOUNT, "CLOUDFLARE_API_TOKEN": " cf_tok "}


class TestWaeSql(unittest.TestCase):
    def test_locked_columns(self):
        site = wae.site_rollup_sql("2026-12-01")
        for frag in ("blob1 AS event", "blob2 AS path", "blob3 AS target",
                     "blob4 AS referrer_host", "blob5 AS utm_source", "blob7 AS utm_campaign",
                     "blob9 AS os", "blob8 AS country", "SUM(_sample_interval) AS events_count",
                     "SUM(_sample_interval * double2) AS engaged_ms_sum",
                     "FROM pill_site_analytics",
                     "timestamp >= toDateTime('2026-12-01 00:00:00') AND "
                     "timestamp < toDateTime('2026-12-02 00:00:00')",
                     "ORDER BY event, path, target", "LIMIT 10000 OFFSET 0"):
            self.assertIn(frag, site)
        for sql in (wae.site_sessions_sql("2026-12-01"), wae.site_scroll_sql("2026-12-01"),
                    wae.site_total_sessions_sql("2026-12-01"),
                    wae.site_total_sessions_sql("2026-12-01", False)):
            self.assertIn("COUNT(DISTINCT blob12)", sql)
            self.assertIn("blob12 NOT IN ('', 'none')", sql)
        self.assertIn("double1 AS depth", wae.site_scroll_sql("2026-12-01"))
        rel = wae.releases_rollup_sql("2026-12-01", 50, 100)
        for frag in ("blob1 AS kind", "blob2 AS channel", "blob3 AS version", "blob4 AS os",
                     "blob5 AS arch", "blob6 AS format", "blob7 AS ua_version",
                     "blob8 AS country", "COUNT(DISTINCT blob9)", "_sample_interval * double1",
                     "FROM pill_releases_analytics", "LIMIT 50 OFFSET 100"):
            self.assertIn(frag, rel)
        got = wae.downloads_sql("2026-12-01", 50, 100)
        for frag in ("SELECT blob9 AS person, blob2 AS channel, blob3 AS version, blob4 AS os, "
                     "blob5 AS arch, blob6 AS format, blob7 AS ua_version FROM "
                     "pill_releases_analytics WHERE blob1 = 'artifact_download' AND "
                     "blob6 != 'json' AND blob7 IN ('', 'browser', 'curl', 'wget', 'brew', 'other') "
                     "AND blob9 != '' AND timestamp >= toDateTime('2026-12-01 00:00:00') AND "
                     "timestamp < toDateTime('2026-12-02 00:00:00') GROUP BY person, channel",
                     "ORDER BY person, channel, version, os, arch, format, ua_version "
                     "LIMIT 50 OFFSET 100"):
            self.assertIn(frag, got)
        hub_only = ("blob7 NOT IN ('', 'browser', 'curl', 'wget', 'brew', 'other', 'desktop', "
                    "'mobile', '0.1.0', 'internal')")
        for sql, col in ((wae.fleet_daily_sql("2026-12-01"), "blob9"),
                         (wae.fleet_period_sql("week", "2026-12-07", "2026-12-14"), "blob10"),
                         (wae.fleet_period_sql("month", "2026-12-01", "2027-01-01"), "blob11")):
            self.assertIn(f"COUNT(DISTINCT {col})", sql)
            self.assertIn(hub_only, sql)
            self.assertIn(f"{col} != ''", sql)
            self.assertIn("blob1 IN ('channel_check', 'whats_new_check')", sql)
        relay = wae.relay_rollup_sql("2026-12-01")
        for frag in ("blob1 AS event", "blob3 AS intensity_bucket", "blob4 AS country",
                     "blob5 AS channel", "COUNT(DISTINCT blob2) AS unique_hubs",
                     "_sample_interval * double2", "_sample_interval * double1",
                     "FROM pill_relay_analytics"):
            self.assertIn(frag, relay)
        pairs = wae.relay_pairs_sql("2026-12-01")
        self.assertIn("SELECT blob2 AS hub, blob5 AS channel FROM", pairs)
        self.assertIn("GROUP BY hub, channel ORDER BY hub, channel LIMIT", pairs)
        # Any one of the three signals, all of them on a counted channel and on that day.
        self.assertIn("WHERE (blob1 IN ('hub_heartbeat', 'tunnel_open') OR "
                      "(blob1 = 'hub_offline' AND blob3 IN ('light', 'moderate', 'heavy') AND "
                      "toUnixTimestamp(timestamp) - double1 / 1000 >= "
                      "toUnixTimestamp(toDateTime('2026-12-01 00:00:00')))) AND blob2 != '' AND "
                      "blob5 NOT IN ('internal', 'dev') AND timestamp >=", pairs)
        for gone in ("hub_online", "tunnel_close", "push_wake", "idle"):
            self.assertNotIn(gone, pairs)

    def test_allowlist_and_validation(self):
        for bad in ("users", "pill_site_analytics; DROP", "pill_other_analytics", None):
            with self.assertRaises(net.GrowthError):
                wae.dataset(bad)
        for bad in (0, 366, -1, True, "7", 7.0):
            with self.assertRaises(net.GrowthError):
                wae.check_days(bad)
        for bad in ("2026-12-01' OR 1=1 --", "2026-13-01", "yesterday"):
            with self.assertRaises(net.GrowthError):
                wae.time_range(bad, "2026-12-02")
            with self.assertRaises(net.GrowthError):
                wae.site_rollup_sql(bad)
        for bad in (-1, "10", True, 1.5):
            with self.assertRaises(net.GrowthError):
                wae.site_rollup_sql("2026-12-01", bad, 0)
            with self.assertRaises(net.GrowthError):
                wae.relay_pairs_sql("2026-12-01", 10, bad)
        with self.assertRaises(net.GrowthError):
            wae.fleet_period_sql("year", "2026-01-01", "2027-01-01")

    def test_config_and_parsing(self):
        with self.assertRaises(net.NotConfigured):
            wae.config(make_ctx())
        with self.assertRaises(net.GrowthError):
            wae.WaeClient(make_ctx(), "not-an-account", "t")
        client = wae.from_env(make_ctx(wae_http(), env=WAE_ENV))
        self.assertEqual(wae.engaged_median_ms(client, "2026-12-01", "2026-12-10"), 42000.0)
        with self.assertRaises(net.GrowthError):
            wae.num("abc")
        denied = FakeHTTP().add("POST", wae.API, J({"errors": ["no"]}, 403))
        with self.assertRaisesRegex(net.GrowthError, "Account Analytics"):
            wae.from_env(make_ctx(denied, env=WAE_ENV)).query("SELECT 1")
        missing = FakeHTTP().add("POST", wae.API, (422, {}, b'{"errors":[{"message":'
                                                   b'"Table pill_relay_analytics does not '
                                                   b'exist"}]}'))
        with self.assertRaises(wae.DatasetMissing):
            wae.from_env(make_ctx(missing, env=WAE_ENV)).query("SELECT 1")


class TestWaeRollups(TmpDir):
    def sync(self, c, answer=wae_answer, days=3, log=None):
        ctx = make_ctx(wae_http(answer, log), env=WAE_ENV)
        try:
            return wae.sync_rollups(c, wae.from_env(ctx), NOW.date(), days=days)
        finally:
            c.commit()

    def test_sync_writes_rollups_and_keeps_old_history(self):
        c = self.conn()
        old = (NOW.date() - dt.timedelta(days=200)).isoformat()
        edge = (NOW.date() - dt.timedelta(days=88)).isoformat()   # inside 90, outside 87
        for d, n in ((old, 5), (edge, 6), ("2026-12-07", 99)):
            db.upsert(c, "wae_site_totals_daily", {"day": d, "event": "pageview",
                                                   "events_count": n, "unique_sessions": n})
        c.commit()
        log = []
        out = self.sync(c, days=90, log=log)
        self.assertEqual(out["site"]["days"], 87)                  # WAE_SAFE_DAYS
        self.assertEqual(out["since"], (NOW.date() - dt.timedelta(days=86)).isoformat())
        self.assertEqual(out["relay"]["relay_pairs"], 6)
        # Older than the safe window: untouched. Inside it: replaced by WAE's answer.
        for d, n in ((old, 5), (edge, 6)):
            self.assertEqual(c.execute("SELECT events_count FROM wae_site_totals_daily WHERE "
                                       "day = ?", (d,)).fetchone()[0], n)
        self.assertIsNone(c.execute("SELECT 1 FROM wae_site_totals_daily WHERE day = "
                                    "'2026-12-07'").fetchone())
        self.assertEqual(tuple(c.execute(
            "SELECT events_count, unique_sessions FROM wae_site_totals_daily WHERE day = "
            "'2026-12-08' AND event = '*'").fetchone()), (214, 55))
        self.assertEqual(tuple(c.execute(
            "SELECT events_count, unique_sessions FROM wae_site_daily WHERE day = '2026-12-08' "
            "AND target = 'install_cmd'").fetchone()), (15, 14))
        self.assertEqual(c.execute("SELECT avg_active_clients FROM wae_relay_daily WHERE event = "
                                   "'hub_heartbeat'").fetchone()[0], 2.0)
        weeks = c.execute("SELECT COUNT(DISTINCT period_key) FROM wae_releases_fleet_periods "
                          "WHERE period_kind = 'week'").fetchone()[0]
        self.assertGreaterEqual(weeks, 12)
        self.assertIsNone(c.execute(
            "SELECT 1 FROM wae_releases_fleet_periods WHERE period_kind != 'day' AND "
            "period_start < ?", (out["since"],)).fetchone())
        self.assertEqual(c.execute("SELECT COUNT(*) FROM relay_cohorts").fetchone()[0], 6)
        self.sync(c, days=90)                                      # idempotent
        self.assertEqual(c.execute("SELECT COUNT(*) FROM wae_site_daily").fetchone()[0], 4)
        for sql in log:
            self.assertNotIn(";", sql)

    def test_pages_until_short_page(self):
        c = self.conn()
        with mock.patch.object(wae, "PAGE", 2), mock.patch.object(wae, "MAX_PAGES", 20):
            out = self.sync(c)
        self.assertEqual(out["site"]["status"], "ok")
        self.assertEqual(c.execute("SELECT COUNT(*) FROM wae_site_daily").fetchone()[0], 4)
        self.assertEqual(c.execute("SELECT COUNT(*) FROM wae_releases_daily").fetchone()[0], 9)
        self.assertEqual(c.execute("SELECT SUM(unique_sessions) FROM wae_site_daily")
                         .fetchone()[0], 88)
        self.assertEqual(c.execute("SELECT unique_downloads FROM wae_downloads_daily WHERE "
                                   "channel = '*' AND segment = 'all'").fetchone()[0], 25)

    def test_truncated_day_is_never_written(self):
        c = self.conn()
        db.upsert(c, "wae_site_daily", {
            "day": "2026-12-08", "event": "pageview", "path": "/", "target": "",
            "referrer_host": "kept.example.com", "utm_source": "", "utm_campaign": "", "os": "",
            "country": "", "events_count": 500, "unique_sessions": 1, "engaged_ms_sum": 0})
        c.commit()
        # 4 site rows at 2 per page and 2 pages allowed: the last page is full, so the
        # day may hold more rows than were read.
        with mock.patch.object(wae, "PAGE", 2), mock.patch.object(wae, "MAX_PAGES", 2):
            with self.assertRaises(net.PartialFailure) as e:
                self.sync(c)
        status = e.exception.summary
        self.assertEqual(status["site"]["status"], "partial")
        self.assertEqual(status["site"]["truncated_days"], ["2026-12-08"])
        self.assertEqual(tuple(c.execute("SELECT referrer_host, events_count FROM "
                                         "wae_site_daily").fetchone()), ("kept.example.com", 500))
        self.assertEqual(c.execute("SELECT COUNT(*) FROM wae_site_daily").fetchone()[0], 1)
        # Releases (9 rows) and relay (6 hubs) are cut off too: nothing written for that day,
        # while the untouched days of the span were still re-rolled.
        self.assertEqual(status["releases"]["truncated_days"], ["2026-12-08"])
        self.assertEqual(status["relay"]["truncated_days"], ["2026-12-08"])
        self.assertEqual(status["site"]["days"], 2)
        self.assertEqual(c.execute("SELECT COUNT(*) FROM wae_relay_daily").fetchone()[0], 0)
        self.assertEqual(c.execute("SELECT COUNT(*) FROM relay_active_days").fetchone()[0], 0)

    def test_missing_and_failing_datasets_are_isolated(self):
        def relay_missing(sql):
            if "pill_relay_analytics" in sql:
                return 422, b"Table pill_relay_analytics does not exist"
            return wae_answer(sql)
        c = self.conn()
        out = self.sync(c, relay_missing)
        self.assertEqual(out["relay"]["status"], "skipped")
        self.assertEqual((out["site"]["status"], out["releases"]["status"]), ("ok", "ok"))
        self.assertGreater(c.execute("SELECT COUNT(*) FROM wae_site_daily").fetchone()[0], 0)

        def releases_broken(sql):
            if "pill_releases_analytics" in sql:
                return 500, b"internal error"
            return wae_answer(sql)
        c2 = db.open_db(os.path.join(self.tmp.name, "two.sqlite3"))
        self.addCleanup(c2.close)
        with self.assertRaises(net.PartialFailure) as e:
            self.sync(c2, releases_broken)
        self.assertEqual(e.exception.summary["releases"]["status"], "error")
        self.assertEqual(e.exception.summary["site"]["status"], "ok")
        self.assertEqual(c2.execute("SELECT COUNT(*) FROM wae_releases_daily").fetchone()[0], 0)
        self.assertEqual(c2.execute("SELECT COUNT(*) FROM wae_site_daily").fetchone()[0], 4)

        with self.assertRaises(net.NotConfigured):
            self.sync(c2, lambda sql: (422, b"unknown table pill_x_analytics"))


# Launch week as Cloudflare holds it: (day, channel, ua_version, hub). Seven stable installs
# on launch day and one new the day after; a dogfood hub tries upgrades on `stable`.
LAUNCH_CHECKS = (
    [("2026-12-24", "redpill", "0.1.1-redpill.50", h) for h in ("r1", "r2")] +
    [("2026-12-25", "redpill", "1.0.1-redpill.6", h) for h in ("r1", "r2")] +
    [("2026-12-25", "stable", "1.0.0", f"s{i}") for i in range(1, 8)] +
    [("2026-12-25", "stable", "0.1.1-redpill.26", "t1"),
     ("2026-12-25", "stable", "1.0.1-redpill.6", "t1"),
     ("2026-12-26", "stable", "1.0.0", "s1"), ("2026-12-26", "stable", "1.0.0", "s8"),
     ("2026-12-26", "redpill", "1.0.1-redpill.6", "r1")])


def launch_answer(sql, checks=LAUNCH_CHECKS):
    """A fake WAE that counts LAUNCH_CHECKS over the SQL's own time range and filters."""
    if "FROM pill_releases_analytics" not in sql or "blob1 = 'artifact_download'" in sql:
        return []
    first, until = re.findall(r"toDateTime\('(\d{4}-\d\d-\d\d) 00:00:00'\)", sql)
    seen = {}
    for day, chan, ua, hub in checks:
        if not first <= day < until or ("blob7 NOT LIKE '%-redpill%'" in sql
                                        and chan != "redpill" and "-redpill" in ua):
            continue
        key = (chan, ua) if "blob7 AS ua_version" in sql else (chan,)
        seen.setdefault(key, set()).add(hub)
    if "blob7 AS ua_version" in sql:
        return [{"kind": "channel_check", "channel": c, "version": "", "os": "unknown",
                 "arch": "unknown", "format": "json", "ua_version": ua, "country": "US",
                 "events_count": str(len(h)), "unique_day_hashes": str(len(h)), "bytes_sum": "0"}
                for (c, ua), h in sorted(seen.items())]
    return [{"channel": c, "unique_hubs": str(len(h))} for (c,), h in sorted(seen.items())]


class TestFleetPeriods(TmpDir):
    """Active installs: one set of hubs in the day, week and month of a window's last day."""

    def sync(self, c, today, days=3, answer=launch_answer):
        ctx = make_ctx(wae_http(answer), env=WAE_ENV)
        day = dt.date.fromisoformat(today)
        wae.sync_rollups(c, wae.from_env(ctx), day, days=days, now_iso=today + "T04:51:12+00:00")
        c.commit()

    def fleet(self, c, start, end, scope="public", **kw):
        f = report.metrics(c, start, end, scope, **kw)["fleet"]
        return f, (f["dau_total"], f["wau_total"], f["mau_total"])

    def test_a_dogfood_build_counts_on_its_own_channel_only(self):
        for sql in (wae.fleet_daily_sql("2026-12-25"),
                    wae.fleet_period_sql("week", "2026-12-21", "2026-12-28")):
            self.assertIn("(blob2 = 'redpill' OR blob7 NOT LIKE '%-redpill%')", sql)
        c = self.conn()
        self.sync(c, "2026-12-26")
        for scope, more in (("public", {}), ("all", {"redpill": 2})):
            f, _totals = self.fleet(c, "2026-12-25", "2026-12-25", scope)
            by_channel = {}
            for v in f["version_adoption"]:
                by_channel[v["channel"]] = by_channel.get(v["channel"], 0) + v["installs"]
            self.assertEqual(by_channel, dict({"stable": 7}, **more), scope)
            for kind in ("dau", "wau", "mau"):
                self.assertEqual({k: v["installs"] for k, v in f[kind].items()}, by_channel,
                                 (scope, kind))

    def test_a_full_day_window_never_counts_today(self):
        c = self.conn()
        self.sync(c, "2026-12-26")
        # The open buckets hold today's new install (8); launch day alone had 7.
        self.assertEqual({r[0]: r[1] for r in c.execute(
            "SELECT period_kind, unique_hubs FROM wae_releases_fleet_periods WHERE channel = "
            "'stable' AND period_key IN ('2026-W52', '2026-12')")}, {"week": 8, "month": 8})
        for kw in ({}, {"since": "2026-12-25"}):
            for start in ("2026-12-19", "2026-11-26"):
                f, totals = self.fleet(c, start, "2026-12-25", **kw)
                self.assertEqual(totals, (7, 7, 7), (start, kw))
                self.assertEqual((f["wau"]["stable"]["period"], f["mau"]["stable"]["period"]),
                                 ("2026-W52", "2026-12"))
            # Through today, live: today's two, and all eight so far.
            self.assertEqual(self.fleet(c, "2026-12-20", "2026-12-26", **kw)[1], (2, 8, 8))
        # Before the stable channel had any install, nothing is known to be missing.
        self.assertEqual(self.fleet(c, "2026-12-18", "2026-12-24")[1], (0, 0, 0))

    def test_a_closed_bucket_is_read_whole(self):
        c = self.conn()
        self.sync(c, "2026-12-26")
        self.sync(c, "2027-01-04", days=12)
        c.execute("DELETE FROM wae_releases_fleet_periods WHERE period_kind IN "
                  "('week_to', 'month_to')")
        self.assertEqual(self.fleet(c, "2026-12-21", "2026-12-27")[1][1], 8)
        self.assertEqual(self.fleet(c, "2026-12-01", "2026-12-31")[1][2], 8)

    def test_a_store_from_before_counts_to_date(self):
        c = self.conn()
        self.sync(c, "2026-12-26")
        old = ("DELETE FROM wae_releases_fleet_periods WHERE period_kind IN "
               "('week_to', 'month_to')")
        c.execute(old)
        # One active day settles it: the week can hold no more than that day had.
        self.assertEqual(self.fleet(c, "2026-12-19", "2026-12-25")[1], (7, 7, 7))
        self.assertEqual(self.fleet(c, "2026-12-20", "2026-12-26")[1], (2, 8, 8))
        # Two do not (are Sunday's two among Friday's seven?): unknown, not today's bucket.
        more = LAUNCH_CHECKS + [("2026-12-27", "stable", "1.0.0", "s9")]
        self.sync(c, "2026-12-27", answer=lambda sql: launch_answer(sql, more))
        self.assertEqual(self.fleet(c, "2026-12-20", "2026-12-26")[1], (2, 8, 8))
        c.execute(old)
        f, totals = self.fleet(c, "2026-12-20", "2026-12-26")
        self.assertEqual(totals, (2, None, None))
        self.assertEqual(f["mau"]["stable"], {"installs": None, "period": "2026-12"})
        md = report.render_md(report.build(c, dt.date(2026, 12, 26), 7, "public"))
        self.assertIn("| stable | 2 | n/a | n/a |", md)
        d = investor.build(c, "2026-12-20", "2026-12-26")
        for fmt in investor.FORMATS:
            investor.render(d, fmt)
        self.assertIsNone({k["key"]: k for k in d["kpis"]}["active_installs"]["current"])

    def months(self, c, start, end, scope="public", **kw):
        return report.metrics(c, start, end, scope, **kw)["fleet"]

    def test_confirmed_installs_over_the_turn_of_the_month(self):
        c = self.conn()
        checks = LAUNCH_CHECKS + [("2026-12-31", "stable", "1.0.0", h) for h in ("s1", "s2", "n1")] \
            + [("2027-01-01", "stable", "1.0.0", "s1"), ("2027-01-01", "redpill", "1.0.0", "r1")]
        self.sync(c, "2027-01-01", days=9, answer=lambda sql: launch_answer(sql, checks))
        since = {"since": "2026-12-25"}
        f = self.months(c, "2026-12-26", "2027-01-01", **since)
        december = f["prior_month"]
        # 8 by the 26th, and one more on the 31st.
        self.assertEqual((december["total"], december["active"], december["inactive"],
                          december["active_day"], december["complete"]),
                         (9, 3, 6, "2026-12-31", True))
        self.assertEqual((f["confirmed"]["total"], f["confirmed"]["active"],
                          f["confirmed"]["inactive"], f["confirmed"]["period_end"],
                          f["confirmed"]["complete"]), (1, 1, 0, "2027-01-01", False))
        self.assertEqual((f["lead"], f["cumulative"]), ("2026-12", None))
        self.assertEqual(f["months"], [{k: v for k, v in f["confirmed"].items()
                                        if k != "by_channel"}, december])
        # A month with no full day yet has no daily average; December's runs from the launch.
        last = self.months(c, "2026-12-26", "2027-01-01", full_end="2026-12-31", **since)
        self.assertEqual([m["avg_daily"] for m in last["months"]], [None, round((7 + 2 + 3) / 7, 1)])
        # The scopes, and the channels that add up.
        every = self.months(c, "2026-12-26", "2027-01-01", "all", **since)["confirmed"]
        self.assertEqual(every["by_channel"], {
            "redpill": {"total": 1, "active": 1, "inactive": 0},
            "stable": {"total": 1, "active": 1, "inactive": 0}})
        self.assertEqual((every["total"], every["active"]), (2, 2))
        # Nothing reaches back before counting started, nor is counted in a window before it.
        self.assertIsNone(self.months(c, "2026-12-25", "2026-12-31", **since)["prior_month"])
        gone = self.months(c, "2026-12-01", "2026-12-20", **since)
        self.assertEqual([gone["confirmed"][k] for k in ("total", "active", "inactive")], [None] * 3)
        self.assertEqual((len(gone["months"]), gone["prior_month"]), (1, None))

    def month(self, c, key, n, days=(), chan="stable"):
        first = dt.date.fromisoformat(key + "-01")
        rows = [("month", key, first.isoformat(), report._month_end(first).isoformat(), n)]
        for kind, k, a, b, v in rows + [("day", d, d, d, v) for d, v in days]:
            db.upsert(c, "wae_releases_fleet_periods", {
                "period_kind": kind, "period_key": k, "channel": chan, "unique_hubs": v,
                "period_start": a, "period_end": b, "updated_at": b})

    def test_which_month_leads(self):
        c = self.conn()
        self.month(c, "2026-12", 32, [("2026-12-31", 5)])
        self.month(c, "2027-01", 20, [(f"2027-01-0{d}", 2) for d in range(1, 9)])
        # 20 in January are no reason to fall from 32, be it the 1st or the 30th. Over, it leads.
        for end, lead in (("2026-12-31", "2026-12"), ("2027-01-01", "2026-12"),
                          ("2027-01-07", "2026-12"), ("2027-01-30", "2026-12"),
                          ("2027-01-31", "2027-01")):
            c.execute("UPDATE wae_releases_fleet_periods SET updated_at = ? WHERE period_key = "
                      "'2027-01'", (end,))
            f = self.months(c, "2026-12-20", end)
            self.assertEqual((f["lead"], report.confirmed_lead(f)["period"]), (lead, lead), end)
        # It leads from the day it has reached the month before, however early.
        for n, lead in ((31, "2026-12"), (32, "2027-01"), (33, "2027-01")):
            c.execute("UPDATE wae_releases_fleet_periods SET unique_hubs = ?, updated_at = "
                      "'2027-01-03' WHERE period_key = '2027-01'", (n,))
            self.assertEqual(self.months(c, "2026-12-20", "2027-01-03")["lead"], lead, n)

    def test_a_month_is_over_once_its_last_day_was_read_in_full(self):
        c = self.conn()
        self.month(c, "2026-12", 32, [("2026-12-31", 5)])
        self.month(c, "2027-01", 31, [("2027-01-30", 2)])
        c.execute("UPDATE wae_releases_fleet_periods SET updated_at = '2027-01-30'")
        # `end` is the day a live window runs to, `full` the last day read in full by then.
        for end, full, over, listed in (
                ("2027-01-31", "2027-01-29", False, ["2027-01", "2026-12"]),
                ("2027-01-31", "2027-01-30", False, ["2027-01", "2026-12"]),
                ("2027-02-01", "2027-01-30", False, ["2027-02", "2027-01", "2026-12"]),
                ("2027-03-02", "2027-01-30", False, ["2027-03", "2027-02", "2027-01", "2026-12"]),
                ("2027-01-31", "2027-01-31", True, ["2027-01", "2026-12"]),
                ("2027-02-01", "2027-01-31", True, ["2027-02", "2027-01"])):
            f = self.months(c, (dt.date.fromisoformat(end) - dt.timedelta(days=6)).isoformat(), end,
                            full_end=full)
            months = {m["period"]: m for m in f["months"]}
            self.assertEqual((list(months), months["2027-01"]["complete"], f["lead"]),
                             (listed, over, "2027-01" if over else "2026-12"), (end, full))
            self.assertEqual(report.confirmed_lead(f)["total"], 31 if over else 32, (end, full))
        # Still open, it leads once it has reached December.
        c.execute("UPDATE wae_releases_fleet_periods SET unique_hubs = 32 WHERE period_key = '2027-01'")
        for end in ("2027-01-31", "2027-02-01"):
            f = self.months(c, "2027-01-26", end, full_end="2027-01-30")
            self.assertEqual((f["lead"], report.confirmed_lead(f)["complete"]), ("2027-01", False), end)

    def test_a_month_nobody_read_yet_never_shows_the_one_before(self):
        """1 January before the year's first sync: 32 was December's, and no count of January's."""
        c, w = self.conn(), ("2026-12-25", "2027-01-01")
        kw = {"since": "2026-12-25", "full_end": "2026-12-31"}
        self.month(c, "2026-12", 32, [("2026-12-31", 5)])
        self.month(c, "2026-12", 4, [("2026-12-31", 1)], "redpill")
        for scope, december, daily in (("public", 32, 5), ("all", 36, 6)):
            f = self.months(c, *w, scope, **kw)
            self.assertEqual((f["mau"], f["mau_total"], f["confirmed"]["total"]), ({}, None, None))
            self.assertEqual((f["lead"], f["prior_month"]["total"], f["dau_total"]),
                             ("2026-12", december, daily), scope)
        md = report.render_md(report.build(c, dt.date(2027, 1, 1), 8, "public"))
        self.assertIn("| stable | 5 | n/a | n/a | 0.6 |", md)
        # After it, January's own. A month only a dogfood hub was in is a whole 0 in public.
        self.month(c, "2027-01", 1, [("2027-01-01", 1)], "redpill")
        f = self.months(c, *w, **kw)
        self.assertEqual((f["mau"], f["mau_total"], f["confirmed"]["total"]), ({}, 0, 0))
        self.month(c, "2027-01", 3, [("2027-01-01", 3)])
        f = self.months(c, *w, **kw)
        self.assertEqual((f["mau"], f["mau_total"]),
                         ({"stable": {"installs": 3, "period": "2027-01"}}, 3))
        self.assertEqual((f["lead"], f["prior_month"]["total"]), ("2026-12", 32))

    def test_confirmed_installs_never_make_up_a_0(self):
        c = self.conn()
        blank = self.months(c, "2026-12-01", "2026-12-08")
        self.assertEqual([blank["confirmed"][k] for k in (
            "period", "total", "active", "inactive", "active_day", "avg_daily")],
            ["2026-12", None, None, None, None, None])
        self.assertEqual((blank["lead"], blank["prior_month"]), ("2026-12", None))
        # The month's count alone: who was there on a day is not known, nor who was not.
        self.month(c, "2026-12", 12)
        f = self.months(c, "2026-12-01", "2026-12-31")["confirmed"]
        self.assertEqual((f["total"], f["active"], f["inactive"]), (12, None, None))
        # A day with a download and no hub says nothing of hubs.
        db.upsert(c, "wae_releases_daily", {
            "day": "2026-12-30", "kind": "artifact_download", "channel": "stable", "version": "1",
            "os": "", "arch": "", "format": "dmg", "ua_version": "browser", "country": "",
            "events_count": 1, "unique_day_hashes": 1, "bytes_sum": 0})
        self.assertEqual(self.months(c, "2026-12-01", "2026-12-31")["confirmed"], f)
        # Only a dogfood hub came on the last day: in `public` that is a whole 0.
        self.month(c, "2026-12", 1, [("2026-12-30", 1)], "redpill")
        for scope, want in (("public", (12, 0, 12)), ("all", (13, 1, 12))):
            f = self.months(c, "2026-12-01", "2026-12-31", scope)["confirmed"]
            self.assertEqual((f["total"], f["active"], f["inactive"]), want, scope)
            self.assertEqual(f["active_day"], "2026-12-30")
        # A day above its month (both are estimates) leaves nobody inactive, never less.
        self.month(c, "2026-12", 12, [("2026-12-31", 14)])
        f = self.months(c, "2026-12-01", "2026-12-31")["confirmed"]
        self.assertEqual((f["total"], f["active"], f["inactive"]), (12, 12, 0))
        # A day without its month: the month is unknown.
        c.execute("DELETE FROM wae_releases_fleet_periods WHERE period_kind = 'month'")
        f = self.months(c, "2026-12-01", "2026-12-31")["confirmed"]
        self.assertEqual((f["total"], f["active"], f["inactive"]), (None, 14, None))

    def test_a_long_window_lists_every_month_it_touches(self):
        c = self.conn()
        for key, n in (("2026-09", 4), ("2026-10", 6), ("2026-12", 9)):
            self.month(c, key, n)
        f = self.months(c, "2026-08-01", "2026-12-31")
        self.assertEqual([(m["period"], m["total"]) for m in f["months"]],
                         [("2026-12", 9), ("2026-11", None), ("2026-10", 6), ("2026-09", 4)])
        self.assertIsNone(f["prior_month"])           # November was not read
        self.assertEqual([m["period"] for m in self.months(c, "2026-12-20", "2026-12-31")["months"]],
                         ["2026-12", "2026-11"])

    def test_reset_and_replay_keep_counts_to_date(self):
        c = self.conn()
        self.sync(c, "2026-12-26")
        # A bundle from before the filter still holds the dogfood hub; replayed first, its
        # rows give way to the newer bundle's, a channel no longer counted included.
        old = db.export_bundle(c, "2026-12-24", "2026-12-26")
        cols = old["tables"]["wae_releases_fleet_periods"]["columns"]
        rows = old["tables"]["wae_releases_fleet_periods"]["rows"]
        week = next(r for r in rows if r[cols.index("period_key")] == "2026-W52")
        gone = list(week)
        gone[cols.index("channel")] = "unknown"
        rows.append(gone)
        other = db.open_db(os.path.join(self.tmp.name, "replayed.sqlite3"))
        self.addCleanup(other.close)
        db.apply_bundle(other, old)
        db.apply_bundle(other, db.export_bundle(c, "2026-12-24", "2026-12-26"))
        table = "SELECT * FROM wae_releases_fleet_periods ORDER BY 1, 2, 3"
        self.assertEqual([tuple(r) for r in other.execute(table)],
                         [tuple(r) for r in c.execute(table)])
        with c:
            db.prune_before(c, "2026-12-25")
        self.assertEqual({r[0] for r in c.execute(
            "SELECT DISTINCT period_key FROM wae_releases_fleet_periods WHERE period_kind = "
            "'week_to'")}, {"2026-12-25", "2026-12-26"})
        self.assertEqual(self.fleet(c, "2026-12-19", "2026-12-25")[1], (7, 7, 7))


def retention_pairs():
    a = ["2026-01-01", "2026-01-02", "2026-01-08", "2026-01-31", "2026-04-01", "2026-06-30"]
    return ([(d, "hubA") for d in a] + [("2026-01-01", "hubB"), ("2026-01-02", "hubB")] +
            [("2026-01-15", "hubC"), ("2026-01-22", "hubC")] +
            [("2026-12-01", "hubD"), ("2026-12-02", "hubD")])


class TestRetention(TmpDir):
    def check(self, ret):
        for c in ret["cohorts"] + [ret["all"]]:
            for n in ret["offsets"]:
                c[f"d{n}"] = {k: c[f"d{n}"][k] for k in ("eligible", "retained", "rate")}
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

    def test_first_day_cohort_and_on_or_after(self):
        ret = db.retention_from_pairs(retention_pairs(), "2026-12-09", exclude_first_day=True)
        self.assertEqual(ret["excluded_initial_day"], "2026-01-01")
        a = ret["all"]                       # hubA and hubB are left out: hubC and hubD stay
        self.assertEqual(a["size"], 2)
        self.assertEqual((a["d1"]["rate"], a["d1"]["rate_on_or_after"]), (0.5, 1.0))
        self.assertEqual((a["d7"]["rate"], a["d7"]["rate_on_or_after"]), (0.5, 0.5))
        c = self.conn()
        db.record_relay_activity(c, retention_pairs())
        self.assertEqual(db.retention(c, "2026-12-09", exclude_first_day=True), ret)
        plain = db.retention_from_pairs(retention_pairs(), "2026-12-09")
        self.assertIsNone(plain["excluded_initial_day"])
        self.assertEqual(plain["all"]["d7"]["rate_on_or_after"], 0.5)   # A, C of A,B,C,D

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
        for q, clicks in (("pill dev", 4), ("pillow image", 10), ("pill.link pair", 1),
                          ("spilled coffee", 7)):
            db.upsert(c, "search_daily", {"day": "2026-12-05", "engine": "gsc", "query": q,
                                          "clicks": clicks, "impressions": 10})
        c.commit()
        m = report.build(c, NOW.date(), 7, "all")
        self.assertEqual(m["discovery"]["search"]["gsc"]["brand_clicks"], 5)
        w = m["website"]
        # Visitors are pageview sessions (curl's install.sh fetch is no visitor).
        self.assertEqual((w["pageviews"], w["visitor_days"], w["all_event_sessions"]),
                         (120, 50, 55))
        self.assertEqual(w["engaged_avg_ms"], 60000)
        self.assertEqual(w["install_command_copies"], 19)          # install + brew copies
        self.assertEqual(w["download_conversion"], 0.2)
        self.assertEqual([s["rate"] for s in w["scroll_funnel"]], [0.8, 0.6, 0.4, 0.2])
        self.assertEqual(w["top_referrers"][0]["referrer_host"], "news.ycombinator.com")
        dl = m["downloads"]
        # 60 requests, by the same 25 people in all three files: hub updates are not theirs.
        self.assertEqual((dl["unique_downloads"], dl["releases_hub_updates"]), (25, 7))
        self.assertEqual(dl["install_script_fetches"], 8)          # 5 releases + 3 install.sh
        self.assertEqual(dl["install_scripts"], {"install_sh": 3, "install_ps1": 0, "releases": 5})
        self.assertEqual([(s["segment"], s["visitor_days"], s["intent_visitor_days"], s["rate"])
                          for s in w["home_intent"]["segments"]], [("all", 50, 15, 0.3)])
        self.assertIn("| all | 50 | 15 | 30.0% |", report.render_md(m))
        self.assertEqual({x["os"]: x["downloads"] for x in dl["by_os"]}, {"macos": 25, "linux": 9})
        self.assertEqual({x["format"]: x["downloads"] for x in dl["by_format"]},
                         {"tar.gz": 25, "dmg": 4})
        self.assertEqual(sum(v for _d, v in m["series"]["downloads"]), 25)
        f = m["fleet"]
        self.assertEqual(f["dau"]["stable"]["installs"], 40)
        self.assertEqual(f["dau"]["redpill"]["installs"], 3)
        self.assertEqual((f["tarball_macos"], f["tarball_linux"], f["tarball_macos_linux_ratio"]),
                         (25, 9, 2.78))
        adoption = {(x["version"], x["channel"]): x["installs"] for x in f["version_adoption"]}
        # The dogfood build that checked `stable` is no stable install, here or in the fleet.
        self.assertEqual(adoption, {("0.3.0", "stable"): 40, ("0.3.1-redpill.2", "redpill"): 3})
        r = m["relay"]
        self.assertEqual((r["tunnels_opened"], r["pair_redirects"], r["devices_per_hub"]),
                         (9, 12, 2.0))
        self.assertEqual(r["pair_to_tunnel"], 0.75)
        self.assertEqual(r["hubs_wau"], 6)
        # Every hub was first seen on the first day of relay data: left-censored, left out.
        self.assertEqual(r["new_hubs"], 0)
        self.assertEqual(r["retention"]["excluded_initial_day"], "2026-12-08")
        self.assertEqual(r["retention"]["all"]["size"], 0)
        explicit = report.metrics(c, "2026-12-03", "2026-12-09", cohort_start="2026-12-01")
        self.assertEqual(explicit["relay"]["new_hubs"], 6)
        self.assertIsNone(explicit["relay"]["retention"]["excluded_initial_day"])
        self.assertEqual(m["discovery"]["github_repos"]["o/r"]["stars_gained"], 15)

        pub = report.metrics(c, NOW.date() - dt.timedelta(days=6), NOW.date(), "public")
        self.assertEqual(pub["downloads"]["unique_downloads"], 25)
        self.assertEqual({x["format"]: x["downloads"] for x in pub["downloads"]["by_format"]},
                         {"tar.gz": 25})
        self.assertNotIn("redpill", pub["fleet"]["dau"])
        self.assertEqual([(x["version"], x["channel"]) for x in pub["fleet"]["version_adoption"]],
                         [("0.3.0", "stable")])

        md = report.render_md(m)
        for h in ("## 1. Discovery", "## 2. Website", "## 3. Downloads", "## 4. Active installed",
                  "## 5. pill.link", "D30", "Visitor-days", "Hub auto-updates",
                  "Install-script fetches", "Daily unique cloners (sum)", "left out"):
            self.assertIn(h, md)
        self.assertEqual(json.loads(report.render_json(m))["window"]["days"], 7)
        with self.assertRaises(net.GrowthError):
            report.check_scope("everything")

    def test_inbound_links_and_email_links(self):
        c = self.conn()
        empty = report.metrics(c, "2026-12-03", "2026-12-09")["website"]
        self.assertEqual((empty["inbound_clicks"], empty["inbound_sessions"],
                          empty["email_links_sent"], empty["email_link_sessions"],
                          empty["inbound_links"]), (0, 0, 0, 0, []))
        md = report.render_md(report.build(c, dt.date(2026, 12, 9), 7))
        self.assertNotIn("Inbound links", md)
        self.assertNotIn("Email links sent", md)

        base = {"path": "/", "target": "", "referrer_host": "", "utm_source": "",
                "utm_campaign": "", "os": "ios", "country": "AE", "engaged_ms_sum": 0}

        def site(day, event, n, u, **kw):
            db.upsert(c, "wae_site_daily", dict(base, day=day, event=event, events_count=n,
                                                unique_sessions=u, **kw))

        # Short-link clicks: target is the canonical slug, utm_source the registry's.
        site("2026-12-05", "inbound", 7, 6, path="/x", target="x", utm_source="x",
             referrer_host="t.co")
        site("2026-12-06", "inbound", 3, 2, path="/x/launch", target="x", utm_source="x",
             utm_campaign="launch")
        site("2026-12-05", "inbound", 3, 3, path="/github", target="github",
             utm_source="github", referrer_host="github.com")
        # A future link whose utm_source differs from its slug: one row, named by its slug,
        # credited with what utm_source=newsletter visitors did. No phantom "newsletter" row.
        site("2026-12-05", "inbound", 1, 1, path="/nl", target="nl", utm_source="newsletter")
        # What those visitors did next, attributed by utm_source.
        site("2026-12-05", "pageview", 20, 16, utm_source="x")
        site("2026-12-06", "pageview", 5, 4, utm_source="x", utm_campaign="launch")
        site("2026-12-05", "pageview", 4, 4, utm_source="github")
        site("2026-12-05", "pageview", 6, 5, utm_source="newsletter")
        site("2026-12-05", "pageview", 9, 9, utm_source="hn")          # no inbound link: not listed
        site("2026-12-05", "download", 5, 5, utm_source="x", target="mac")
        site("2026-12-05", "download", 1, 1, utm_source="github", target="linux")
        site("2026-12-05", "download", 30, 30, utm_source="github", target="ios")  # a store's page
        site("2026-12-05", "email_link", 2, 2, utm_source="x", target="hero")
        site("2026-12-05", "email_link", 1, 1, target="download")       # direct, no source
        site("2026-12-05", "click", 50, 40, utm_source="x", target="dl:mac")  # not counted
        site("2026-11-01", "inbound", 100, 90, path="/x", target="x", utm_source="x")  # outside
        site("2026-11-01", "pageview", 100, 90, utm_source="github")                    # outside
        for day, ev, n, u in (("2026-12-05", "inbound", 11, 10), ("2026-12-06", "inbound", 3, 2),
                              ("2026-12-05", "email_link", 3, 3),
                              ("2026-11-01", "inbound", 100, 90)):
            db.upsert(c, "wae_site_totals_daily", {"day": day, "event": ev, "events_count": n,
                                                   "unique_sessions": u, "engaged_ms_sum": 0})
        c.commit()

        m = report.build(c, dt.date(2026, 12, 9), 7)
        self.assertEqual(m["window"], {"start": "2026-12-03", "end": "2026-12-09", "days": 7})
        w = m["website"]
        self.assertEqual((w["inbound_clicks"], w["inbound_sessions"]), (14, 12))
        self.assertEqual((w["email_links_sent"], w["email_link_sessions"]), (3, 3))
        self.assertEqual(w["inbound_links"], [
            {"slug": "x", "utm_source": "x", "clicks": 10, "click_sessions": 8, "pageviews": 25,
             "visitor_days": 20, "downloads": 5, "email_links": 2},
            {"slug": "github", "utm_source": "github", "clicks": 3, "click_sessions": 3,
             "pageviews": 4, "visitor_days": 4, "downloads": 1, "email_links": 0},
            {"slug": "nl", "utm_source": "newsletter", "clicks": 1, "click_sessions": 1,
             "pageviews": 6, "visitor_days": 5, "downloads": 0, "email_links": 0},
        ])
        self.assertNotIn("newsletter", [r["slug"] for r in w["inbound_links"]])
        # The existing UTM table is unchanged (pageviews only, same keys).
        self.assertEqual(w["top_utm_sources"][0], {"utm_source": "x", "events": 25,
                                                   "sessions": 20})
        self.assertEqual(set(w["top_utm_sources"][0]), {"utm_source", "events", "sessions"})
        # Limit and order: clicks, then pageviews, then slug.
        self.assertEqual([r["slug"] for r in report.inbound_links(c, "2026-12-03", "2026-12-09",
                                                                  limit=2)], ["x", "github"])
        older = report.metrics(c, "2026-10-26", "2026-11-01")["website"]
        self.assertEqual(older["inbound_links"], [
            {"slug": "x", "utm_source": "x", "clicks": 100, "click_sessions": 90, "pageviews": 0,
             "visitor_days": 0, "downloads": 0, "email_links": 0}])

        md = report.render_md(m)
        self.assertIn("Inbound links:", md)
        self.assertIn("| Link | Clicks | Pageviews | Visitor-days | Downloads | Email links |", md)
        self.assertIn("| /x | 10 | 25 | 20 | 5 | 2 |", md)
        self.assertIn("| /github | 3 | 4 | 4 | 1 | 0 |", md)
        self.assertIn("| /nl | 1 | 6 | 5 | 0 | 0 |", md)
        self.assertNotIn("| /newsletter |", md)
        self.assertIn("Email links sent: **3** (3 visitor-days)", md)
        self.assertEqual(json.loads(report.render_json(m))["website"]["inbound_links"][0]["slug"],
                         "x")

    def test_inbound_campaigns(self):
        c = self.conn()
        self.assertEqual(report.inbound_campaigns(c, "2026-12-03", "2026-12-09"), [])
        self.assertEqual(report.metrics(c, "2026-12-03", "2026-12-09")["website"]
                         ["inbound_campaigns"], [])
        self.assertNotIn("Inbound campaigns", report.render_md(
            report.build(c, dt.date(2026, 12, 9), 7)))

        base = {"path": "/", "target": "", "referrer_host": "", "utm_source": "",
                "utm_campaign": "", "os": "ios", "country": "AE", "engaged_ms_sum": 0}

        def site(day, event, n, u, **kw):
            db.upsert(c, "wae_site_daily", dict(base, day=day, event=event, events_count=n,
                                                unique_sessions=u, **kw))

        # Clicks: bare /x (two referrers, one row), a named /x campaign, a partner and a
        # campaign link, and a bare /via.
        site("2026-12-05", "inbound", 7, 6, path="/x", target="x", utm_source="x",
             referrer_host="t.co")
        site("2026-12-06", "inbound", 2, 2, path="/x", target="x", utm_source="x")
        site("2026-12-06", "inbound", 3, 2, path="/x/launch", target="x", utm_source="x",
             utm_campaign="launch")
        site("2026-12-05", "inbound", 12, 11, path="/via/acme", target="via", utm_source="via",
             utm_campaign="acme", referrer_host="acme.example")
        site("2026-12-07", "inbound", 1, 1, path="/via", target="via", utm_source="via")
        site("2026-12-05", "inbound", 4, 4, path="/go/launch", target="go", utm_source="go",
             utm_campaign="launch")
        # What their visitors did, by (utm_source, utm_campaign): /x/launch and /go/launch
        # share a campaign name but not a source, so neither takes the other's rows.
        site("2026-12-05", "pageview", 20, 16, utm_source="x")
        site("2026-12-06", "pageview", 5, 4, utm_source="x", utm_campaign="launch")
        site("2026-12-05", "pageview", 15, 13, utm_source="via", utm_campaign="acme")
        site("2026-12-06", "pageview", 3, 3, utm_source="via", utm_campaign="acme",
             path="/support/")
        site("2026-12-05", "pageview", 6, 6, utm_source="go", utm_campaign="launch")
        site("2026-12-05", "pageview", 9, 9, utm_source="via", utm_campaign="other")  # no click
        site("2026-12-05", "download", 5, 5, utm_source="x", target="mac")
        site("2026-12-05", "download", 2, 2, utm_source="via", utm_campaign="acme",
             target="linux")
        site("2026-12-05", "download", 1, 1, utm_source="go", utm_campaign="launch",
             target="mac")
        for store in ("ios", "android"):                                 # no download of a file
            site("2026-12-05", "download", 30, 30, utm_source="go", utm_campaign="launch",
                 target=store)
        site("2026-12-05", "email_link", 2, 2, utm_source="x", target="hero")
        site("2026-12-05", "email_link", 1, 1, utm_source="go", utm_campaign="launch",
             target="hero")
        site("2026-12-05", "click", 50, 40, utm_source="via", utm_campaign="acme",
             target="dl:mac")                                            # not counted
        site("2026-11-01", "inbound", 100, 90, path="/go/old", target="go", utm_source="go",
             utm_campaign="old")                                         # outside the window
        c.commit()

        rows = report.inbound_campaigns(c, "2026-12-03", "2026-12-09")
        self.assertEqual(rows, [
            {"slug": "via", "utm_source": "via", "utm_campaign": "acme", "path": "/via/acme",
             "channel": "Partner", "clicks": 12, "click_sessions": 11, "pageviews": 18,
             "visitor_days": 16, "downloads": 2, "email_links": 0},
            {"slug": "x", "utm_source": "x", "utm_campaign": "", "path": "/x",
             "channel": "X", "clicks": 9, "click_sessions": 8, "pageviews": 20,
             "visitor_days": 16, "downloads": 5, "email_links": 2},
            {"slug": "go", "utm_source": "go", "utm_campaign": "launch", "path": "/go/launch",
             "channel": "Campaign", "clicks": 4, "click_sessions": 4, "pageviews": 6,
             "visitor_days": 6, "downloads": 1, "email_links": 1},
            {"slug": "x", "utm_source": "x", "utm_campaign": "launch", "path": "/x/launch",
             "channel": "X", "clicks": 3, "click_sessions": 2, "pageviews": 5,
             "visitor_days": 4, "downloads": 0, "email_links": 0},
            {"slug": "via", "utm_source": "via", "utm_campaign": "", "path": "/via",
             "channel": "Partner", "clicks": 1, "click_sessions": 1, "pageviews": 0,
             "visitor_days": 0, "downloads": 0, "email_links": 0},
        ])
        # A slug's campaign rows add up to its inbound_links row (clicks and pageviews).
        links = {r["slug"]: r for r in report.inbound_links(c, "2026-12-03", "2026-12-09")}
        self.assertEqual(sum(r["clicks"] for r in rows if r["slug"] == "x"), links["x"]["clicks"])
        self.assertEqual(sum(r["pageviews"] for r in rows if r["slug"] == "x"),
                         links["x"]["pageviews"])
        self.assertEqual(sum(r["clicks"] for r in rows if r["slug"] == "via"),
                         links["via"]["clicks"])
        # Limit, and the summary payload, Markdown and JSON carry it.
        self.assertEqual([r["path"] for r in report.inbound_campaigns(
            c, "2026-12-03", "2026-12-09", limit=2)], ["/via/acme", "/x"])
        m = report.build(c, dt.date(2026, 12, 9), 7)
        self.assertEqual(m["website"]["inbound_campaigns"], rows)
        self.assertEqual([r["path"] for r in report.metrics(c, "2026-10-26", "2026-11-01")
                          ["website"]["inbound_campaigns"]], ["/go/old"])
        md = report.render_md(m)
        self.assertIn("Inbound campaigns:", md)
        self.assertIn("| Link | Channel | Clicks | Pageviews | Downloads | Email links |", md)
        self.assertIn("| /via/acme | Partner | 12 | 18 | 2 | 0 |", md)
        self.assertIn("| /x | X | 9 | 20 | 5 | 2 |", md)
        self.assertIn("| /go/launch | Campaign | 4 | 6 | 1 | 1 |", md)
        self.assertIn("| /x/launch | X | 3 | 5 | 0 | 0 |", md)
        self.assertEqual(json.loads(report.render_json(m))["website"]["inbound_campaigns"][0]
                         ["path"], "/via/acme")

    def test_funnel_actions(self):
        c = self.conn()
        empty = report.funnel_actions(c, "2026-12-03", "2026-12-09")
        self.assertEqual((empty["campaigns"], empty["totals"], empty["rows"],
                          empty["campaigns_total"]), ([], [], [], 0))
        self.assertEqual(len(empty["actions"]), len(report.FUNNEL_ACTIONS))
        self.assertNotIn("Funnel actions", report.render_md(
            report.build(c, dt.date(2026, 12, 9), 7)))
        # Each action is one event and target, and one line: no two read the same.
        for cols in (slice(0, 2), slice(2, 4)):
            names = [a[cols] for a in report.FUNNEL_ACTIONS]
            self.assertEqual(len(set(names)), len(names))

        base = {"day": "2026-12-05", "path": "/", "target": "", "referrer_host": "",
                "utm_source": "", "utm_campaign": "", "os": "ios", "country": "AE",
                "engaged_ms_sum": 0}

        def site(event, n, **kw):
            db.upsert(c, "wae_site_daily", dict(base, event=event, events_count=n,
                                                unique_sessions=n, **kw))

        ph = {"utm_source": "go", "utm_campaign": "product-hunt"}
        hn = {"utm_source": "go", "utm_campaign": "show-hn"}
        site("inbound", 40, path="/go/product-hunt", target="go", **ph)
        site("inbound", 25, path="/go/show-hn", target="go", **hn)
        site("pageview", 38, **ph)
        site("pageview", 6, path="/support/", os="mac", **ph)
        site("pageview", 24, os="linux", **hn)
        # A hand-made UTM link, no short link behind it: listed, with no short-link visit.
        site("pageview", 9, utm_source="ph", utm_campaign="product-hunt")
        site("download", 3, os="mac", target="mac", **ph)
        site("download", 6, target="ios", **ph)                 # its own line, no request
        site("click", 5, os="mac", target="hero-mac:mac", **ph)
        site("click", 4, target="cta:hero-email-submit", **ph)
        site("email_link", 3, target="hero", **ph)
        site("handoff", 1, target="hero:send-error", **ph)
        site("copy", 2, target="hero:download_link", **ph)
        site("copy", 1, target="hero:download_link", os="android", **ph)
        site("copy", 2, target="hero:download_link", country="DE", **ph)       # one row
        site("outbound", 2, target="support:discord", path="/support/", os="mac", **ph)
        site("outbound", 1, target="footer:discord", path="/legal-typo/", **ph)
        site("click", 7, target="faq:cost", **ph)                              # not defined
        site("copy", 8, target="hero:shared", **ph)                  # right name, wrong event
        site("demo", 11, target="film:playing", os="linux", **hn)
        site("outbound", 2, target="footer:x")                                 # untagged
        site("inbound", 99, day="2026-11-01", path="/go/old", target="go", utm_source="go",
             utm_campaign="old")                                      # outside the window
        c.commit()

        fa = report.funnel_actions(c, "2026-12-03", "2026-12-09")
        zero = {"short_link_visits": 0, "home_views": 0, "page_views": 0,
                "download_requests": 0, "emails_accepted": 0}
        self.assertEqual(fa["campaigns"], [
            {"source": "go", "campaign": "product-hunt", "short_link_visits": 40,
             "home_views": 38, "page_views": 44, "download_requests": 3, "emails_accepted": 3},
            {"source": "go", "campaign": "show-hn", **zero, "short_link_visits": 25,
             "home_views": 24, "page_views": 24},
            {"source": "ph", "campaign": "product-hunt", **zero, "home_views": 9,
             "page_views": 9},
            {"source": "", "campaign": "", **zero}])
        # The totals are the same numbers, split by OS.
        for k in zero:
            self.assertEqual(sum(t[k] for t in fa["totals"]), sum(x[k] for x in fa["campaigns"]))
        mac = [t for t in fa["totals"] if t["campaign"] == "product-hunt" and t["os"] == "mac"]
        self.assertEqual([(t["home_views"], t["page_views"], t["download_requests"])
                          for t in mac], [(0, 6, 3)])
        rows = [(r["source"], r["campaign"], r["action"], r["placement"], r["page"], r["os"],
                 r["count"]) for r in fa["rows"]]
        self.assertEqual(rows, [
            ("go", "product-hunt", "macOS button", "Hero", "/", "mac", 5),
            ("go", "product-hunt", "Download request, macOS", "Server", "/", "mac", 3),
            ("go", "product-hunt", "App Store click", "Server", "/", "ios", 6),
            ("go", "product-hunt", "Email submitted", "Hero", "/", "ios", 4),
            ("go", "product-hunt", "Email accepted", "Hero", "/", "ios", 3),
            ("go", "product-hunt", "Email failed", "Hero", "/", "ios", 1),
            ("go", "product-hunt", "Link copied", "Hero", "/", "android", 1),
            ("go", "product-hunt", "Link copied", "Hero", "/", "ios", 4),
            ("go", "product-hunt", "Discord", "Footer", "other", "ios", 1),
            ("go", "product-hunt", "Discord", "Support", "/support/", "mac", 2),
            ("go", "show-hn", "Film playing", "Film", "/", "linux", 11),
            ("", "", "X", "Footer", "/", "ios", 2)])
        # Pressing Share asks for the sheet; only "Link shared" says it was used.
        self.assertIn(("click", "cta:hero-share-link", "Share requested", "Hero"),
                      report.FUNNEL_ACTIONS)
        # A cut list says how many there were, and drops the rows of the pairs it cut.
        cut = report.funnel_actions(c, "2026-12-03", "2026-12-09", limit=1)
        self.assertEqual((len(cut["campaigns"]), cut["campaigns_total"]), (1, 4))
        self.assertEqual({(r["source"], r["campaign"]) for r in cut["rows"] + cut["totals"]},
                         {("go", "product-hunt")})
        # The summary payload, Markdown and JSON carry it.
        m = report.build(c, dt.date(2026, 12, 9), 7)
        self.assertEqual(m["website"]["funnel_actions"], fa)
        md = report.render_md(m)
        self.assertIn("| go | product-hunt | 40 | 38 | 44 | 3 | 3 |", md)
        self.assertIn("| ph | product-hunt | 0 | 9 | 9 | 0 | 0 |", md)
        self.assertIn("| Source | Campaign | Action | Placement | Count |", md)
        self.assertIn("| go | product-hunt | Link copied | Hero | 5 |", md)
        self.assertIn("| untagged | none | X | Footer | 2 |", md)
        self.assertNotIn("more campaigns", md)
        self.assertIn("3 more campaigns", "\n".join(report.funnel_md(fa, campaigns=1)))
        self.assertEqual(json.loads(report.render_json(m))["website"]["funnel_actions"]
                         ["campaigns_total"], 4)

    def test_funnel_action_names_are_the_sites(self):
        """Every defined target is written somewhere: the pages, the client or the Worker."""
        root = os.path.join(HERE, "..", "..")

        def text(*path):
            with open(os.path.join(root, *path), encoding="utf-8") as f:
                return f.read()

        pages = text("public", "index.html") + text("public", "support", "index.html")
        client, schema = text("public", "assets", "analytics.js"), text(
            "workers", "site-analytics", "src", "schema.ts")
        # The emailed link left the page on 30 December 2026. Its counts up to then are still reported.
        retired = {"cta:hero-share-link", "cta:download-share-link"}
        for event, target, _a, _p in report.FUNNEL_ACTIONS:
            with self.subTest(target=target):
                if target.endswith("-email-submit"):
                    self.assertIn("cta:(hero|download)-email-submit", client)
                elif event == "click" and re.match(r"(hero-[\w-]+|dl):linux-", target):
                    # analytics.js names it from the link: its id (the hero's alone), then its /dl/ file.
                    name, key = target.split(":")
                    link = (f'id="{name}" href="/dl/{key}"' if name != "dl"
                            else f'<a class="pkg-file" href="/dl/{key}"')
                    self.assertEqual(pages.count(link), 1)
                elif event == "click" and re.search(r":(?:ios|android)$", target):
                    name, key = target.split(":")
                    link = (f'id="{name}" href="/dl/{key}"' if name != "dl"
                            else f'class="dl-store" href="/dl/{key}"')
                    self.assertEqual(pages.count(link), 1)
                elif target in retired:
                    self.assertNotIn(f'data-track="{target}"', pages)
                elif event in ("click", "outbound") and not re.match(r"(hero-\w+|dl):", target):
                    attr = "data-track" if event == "click" else "data-outbound"
                    self.assertIn(f'{attr}="{target}"', pages)
                elif event == "handoff":
                    self.assertIn(f'"{target}"', schema)
                elif event == "copy":
                    self.assertIn("(hero|download):download_link", client)
                elif event == "demo":
                    self.assertIn("film:(playing|ended)", client)
        # The /dl/ files are the Worker's: each has its line here and counts as homepage intent. The
        # App Store has a line and is no intent: the phone app needs one of those files first.
        targets = text("workers", "site-analytics", "src", "targets.ts")
        files = {"mac"} | set(re.findall(r'^  "(linux-[a-z0-9-]+)": \{ url: "https://releases', targets,
                                         re.M))
        self.assertEqual(set(wae.INTENT_FILES), files)
        self.assertEqual({t for e, t, _a, _p in report.FUNNEL_ACTIONS if e == "download"},
                         files | {"linux", "releases", "ios", "android"})
        # And every named way out and every named button on those pages is a defined action.
        defined = {t for e, t, _a, _p in report.FUNNEL_ACTIONS if e == "outbound"}
        self.assertEqual(set(re.findall(r'data-outbound="([^"]+)"', pages)), defined)
        clicks = {t for e, t, _a, _p in report.FUNNEL_ACTIONS if e == "click"}
        self.assertEqual(set(re.findall(r'data-track="(cta:[^"]+)"', pages)) - clicks, set())
        # Each of the six files has its button's line in both places, and none of those is intent.
        linux = files - {"mac"}
        self.assertEqual({t for t in clicks if ":linux-" in t},
                         {f"hero-{k}:{k}" for k in linux} | {f"dl:{k}" for k in linux})

    def test_wae_site_rollup_keeps_every_event(self):
        # The site rollup is event-agnostic: inbound and email_link rows flow through it.
        for sql in (wae.site_rollup_sql("2026-12-08"), wae.site_sessions_sql("2026-12-08"),
                    wae.site_totals_sql("2026-12-08")):
            where = sql.split(" WHERE ")[1]              # no row is left out
            self.assertNotRegex(where, r"\bblob[13]\b")

    def test_pct_delta(self):
        self.assertEqual(report.pct_delta(150, 100), 50.0)
        self.assertEqual(report.pct_delta(1, 3), -66.7)
        self.assertIsNone(report.pct_delta(5, 0))
        self.assertIsNone(report.pct_delta(None, 3))


class TestGithubLive(TmpDir):
    """report.github_live: the star counts a window ending on the last full day leaves out."""

    def seed(self):
        c = self.conn()
        for day, repo, stars in (("2026-12-07", "o/a", 10), ("2026-12-08", "o/a", 12),
                                 ("2026-12-09", "o/a", 15), ("2026-12-07", "o/b", 4),
                                 ("2026-12-09", "o/new", 1), ("2026-12-10", "o/a", 99)):
            db.upsert(c, "gh_repo_daily", {"day": day, "repo": repo, "stars": stars})
        for i, (day, repo) in enumerate((("2026-12-08", "o/a"), ("2026-12-09", "o/a"),
                                         ("2026-12-09", "o/a"), ("2026-12-09", "o/new"),
                                         ("2026-12-10", "o/a"))):
            db.upsert(c, "gh_stargazers", {"repo": repo, "login_hash": f"{i:032x}",
                                           "starred_at": f"{day}T00:00:00Z", "day": day})
        c.commit()
        return c

    def test_newest_snapshot_through_today(self):
        # Each repo's newest count up to today (o/b was last read two days before, o/new
        # first today); never a day after today.
        self.assertEqual(report.github_live(self.seed(), "2026-12-08", "2026-12-09"), {
            "from_day": "2026-12-09", "stars_total": 20, "new_stars": 3,
            "repos": {"o/a": 15, "o/b": 4, "o/new": 1}})

    def test_counts_from_the_day_after_the_window_and_never_before_since(self):
        c = self.seed()
        live = report.github_live(c, "2026-12-07", "2026-12-09")
        self.assertEqual((live["from_day"], live["new_stars"]), ("2026-12-08", 4))
        live = report.github_live(c, "2026-12-07", "2026-12-09", since="2026-12-09")
        self.assertEqual((live["from_day"], live["new_stars"], live["stars_total"]),
                         ("2026-12-09", 3, 20))
        live = report.github_live(c, "2026-12-08", "2026-12-09", since="2026-12-20")
        self.assertEqual((live["new_stars"], live["stars_total"]), (0, 20))

    def test_empty_store_and_bounded_metrics(self):
        c = self.conn()
        self.assertEqual(report.github_live(c, "2026-12-08", "2026-12-09"), {
            "from_day": "2026-12-09", "stars_total": 0, "new_stars": 0, "repos": {}})
        d = report.metrics(self.seed(), "2026-12-01", "2026-12-08", "public")["discovery"]
        self.assertEqual((d["stars_total"], d["new_stars"], sorted(d["github_repos"])),
                         (16, 1, ["o/a", "o/b"]))


class TestDataDays(TmpDir):
    """What counts as the store's first day, and which earlier period can be compared."""

    def seed(self):
        """The live store's shape: lookbacks filled in with zeros, a few early repository
        views, then Cloudflare's counts from 2026-12-10."""
        c = self.conn()
        for i, day in enumerate(db.day_list("2026-11-25", "2026-12-25")):
            views = {"2026-11-27": 3, "2026-11-28": 19}.get(day, 0)
            db.upsert(c, "gh_traffic_daily", {"day": day, "repo": "pill-tech/pill",
                                              "kind": "views", "count": views,
                                              "uniques": min(views, 1)})
            db.upsert(c, "search_daily", {"day": day, "engine": "gsc", "query": "*",
                                          "clicks": 0, "impressions": 0})
            if day >= "2026-12-10":
                db.upsert(c, "wae_site_totals_daily", {
                    "day": day, "event": "pageview", "events_count": 10, "unique_sessions": 5,
                    "engaged_ms_sum": 0})
        c.commit()
        return c

    def test_zero_filled_days_are_not_data(self):
        c = self.seed()
        self.assertEqual(db.first_data_day(c), "2026-11-27")
        self.assertEqual(db.first_data_day(c, db.COUNTED_TABLES), "2026-12-10")
        self.assertEqual(set(db.DATA_ROWS) - set(db.TABLES), set())
        empty = db.open_db(os.path.join(self.tmp.name, "empty.sqlite3"))
        self.addCleanup(empty.close)
        self.assertIsNone(db.first_data_day(empty))
        self.assertIsNone(report.comparison_floor(empty, None))

    def test_a_period_from_before_the_first_count_is_not_compared(self):
        c = self.seed()
        self.assertEqual(report.comparison_floor(c, None), dt.date(2026, 12, 10))
        for start, ok in (("2026-12-18", True), ("2026-12-17", False), ("2026-11-26", False)):
            d = investor.build(c, start, "2026-12-25")
            self.assertEqual(d["previous_period"]["comparable"], ok, start)
            if not ok:
                self.assertTrue(all(k["previous"] is None for k in d["kpis"]), start)
                self.assertIn("no comparable previous period (counting starts 2026-12-10)",
                              investor.render(d, "md"))
        # The launch day or a reset cutoff still wins when later.
        self.assertEqual(report.comparison_floor(c, "2026-12-25"), dt.date(2026, 12, 25))
        db.prune_before(c, "2026-12-20")
        self.assertEqual(report.comparison_floor(c, None), dt.date(2026, 12, 20))

    def test_stars_gained_without_an_earlier_snapshot(self):
        c = self.conn()
        for day, stars in (("2026-12-24", 3), ("2026-12-25", 4)):
            db.upsert(c, "gh_repo_daily", {"day": day, "repo": "o/r", "stars": stars, "forks": 1,
                                           "watchers": 1, "open_issues": 0, "subscribers": 1})
        for i, day in enumerate(["2026-12-24"] * 3 + ["2026-12-25"]):
            db.upsert(c, "gh_stargazers", {"repo": "o/r", "login_hash": f"{i:032x}",
                                           "starred_at": day + "T00:00:00Z", "day": day})
        c.commit()
        def gained(c, start, **kw):  # noqa: E306
            d = report.metrics(c, start, "2026-12-25", "public", **kw)["discovery"]
            return d["github_repos"]["o/r"]["stars_gained"], d["new_stars"]
        self.assertEqual(gained(c, "2026-11-26"), (4, 4))      # the first snapshot is in it
        self.assertEqual(gained(c, "2026-12-25"), (1, 1))      # 4 against yesterday's 3
        self.assertEqual(gained(c, "2026-11-26", since="2026-12-25"), (1, 1))
        db.prune_before(c, "2026-12-25")                       # the reset takes that 3 away
        self.assertEqual(gained(c, "2026-11-26"), (1, 1))


class TestSiteCounts(TmpDir):
    def site(self, c, event, n, **kw):
        db.upsert(c, "wae_site_daily", dict({
            "day": "2026-12-25", "event": event, "path": "/", "target": "", "referrer_host": "",
            "utm_source": "", "utm_campaign": "", "os": "mac", "country": "US",
            "events_count": n, "unique_sessions": n, "engaged_ms_sum": 0}, **kw))

    def test_install_copies_are_what_the_site_sends(self):
        with open(os.path.join(HERE, "..", "..", "public", "assets", "analytics.js"),
                  encoding="utf-8") as f:
            js = f.read()
        c = self.conn()
        # label() names a copied selection or button; the link boxes send a fixed name.
        label = js[js.index("function label("):js.index("on(d,'copy'")]
        names = set(re.findall(r"return '(\w+)'", label)) | set(re.findall(r"\?'(\w+)':'(?:\w+)'",
                                                                          label))
        self.assertEqual(names, {"install_sh", "brew", "pill_cli", "code_snippet"})
        self.assertIn("copy:/^(hero|download):download_link$/", js)
        for i, target in enumerate(("install_sh", "brew", "hero:download_link",
                                    "download:download_link", "download_link")):
            self.site(c, "copy", 10 ** i, target=target)
        for target in ("text", "code_snippet", "pill_cli"):
            self.site(c, "copy", 500000, target=target)
        c.commit()
        w = report.metrics(c, "2026-12-25", "2026-12-25")["website"]
        self.assertEqual(w["install_command_copies"], 11111)

    def test_scanner_probes_are_no_inbound_visits(self):
        for camp in (".env", ".git", "..", "wp-login.php", "backup.sql", "config.json", "a..b",
                     "wp-admin", "phpmyadmin", ".well-known", "x.ENV"):
            self.assertTrue(report.is_probe(camp), camp)
        for camp in ("", None, "bio", "launch", "v1.0_beta-2", "week1", "pill-site", "ph",
                     "pill-dia-mcp", "env", "git", "php-meetup", "json", "ade_relaunch"):
            self.assertFalse(report.is_probe(camp), camp)
        c = self.conn()
        for slug, camp, n in (("github", ".env", 4), ("github", "org", 2), ("x", "bio", 37),
                              ("x", "wp-login.php", 9)):
            self.site(c, "inbound", n, path=f"/{slug}/{camp}", target=slug, utm_source=slug,
                      utm_campaign=camp)
        db.upsert(c, "wae_site_totals_daily", {"day": "2026-12-25", "event": "inbound",
                                               "events_count": 52, "unique_sessions": 52,
                                               "engaged_ms_sum": 0})
        c.commit()
        m = report.build(c, dt.date(2026, 12, 25), 1)
        w = m["website"]
        self.assertEqual((w["inbound_clicks"], w["inbound_sessions"]), (39, 39))
        self.assertEqual({r["slug"]: r["clicks"] for r in w["inbound_links"]},
                         {"x": 37, "github": 2})
        self.assertEqual([r["path"] for r in w["inbound_campaigns"]], ["/x/bio", "/github/org"])
        self.assertEqual({(p["source"], p["campaign"]) for p in w["funnel_actions"]["campaigns"]},
                         {("x", "bio"), ("github", "org")})
        self.assertNotIn(".env", report.render_md(m))
        # A link only scanners touched is not listed at all.
        c.execute("DELETE FROM wae_site_daily WHERE utm_campaign IN ('org', 'bio')")
        self.assertEqual(report.inbound_links(c, "2026-12-25", "2026-12-25"), [])


class TestRemoteHubsOfAllTime(TmpDir):
    """relay.confirmed_all_time: a remote hub's hash outlives the month."""

    def ever(self, c, start, end, scope="public", **kw):
        return report.metrics(c, start, end, scope, **kw)["relay"]["confirmed_all_time"]

    def test_each_hub_counts_once_from_the_launch_on(self):
        c = self.conn()
        a, b, old, dog, late = ("a" * 16, "b" * 16, "c" * 16, "d" * 16, "e" * 16)
        db.record_relay_activity(c, [
            ("2026-12-20", old, "stable"), ("2026-12-25", a, "stable"), ("2026-12-26", a, "stable"),
            ("2026-12-26", b, ""), ("2027-01-02", b, "stable"), ("2027-01-02", dog, "redpill"),
            ("2026-12-27", dog, ""), ("2027-01-05", late, "stable")])
        since = {"since": "2026-12-25"}
        want = {"since": "2026-12-25", "total": 2, "active_7d": 1, "inactive_7d": 1,
                "active_1d": 1, "inactive_1d": 1}
        for start in ("2026-12-25", "2027-01-02"):              # whatever the window
            self.assertEqual(self.ever(c, start, "2027-01-02", **since), want)
        # The dogfood hub counts in `all`, on its untagged day too, and once.
        self.assertEqual(self.ever(c, "2027-01-02", "2027-01-02", "all", **since)["total"], 3)
        # Without a launch day, from the first one there is.
        self.assertEqual(self.ever(c, "2027-01-02", "2027-01-02")["total"], 3)
        # The last 7 days never reach back before counting started.
        first = self.ever(c, "2026-12-25", "2026-12-26", **since)
        self.assertEqual((first["total"], first["active_7d"], first["active_1d"]), (2, 2, 2))
        for end in ("2026-12-25", "2026-12-31", "2027-01-05"):
            x = self.ever(c, "2026-12-25", end, "all", **since)
            self.assertGreaterEqual(x["total"], x["active_7d"])
            self.assertGreaterEqual(x["active_7d"], x["active_1d"])
            self.assertEqual(x["total"], x["active_7d"] + x["inactive_7d"])

    def test_our_own_hubs_and_an_unread_relay(self):
        c = self.conn()
        self.assertEqual(self.ever(c, "2026-12-25", "2026-12-31"), dict.fromkeys(
            ("since", "total", "active_7d", "inactive_7d", "active_1d", "inactive_1d")))
        db.record_relay_activity(c, [("2026-12-26", "a" * 16), ("2026-12-26", "b" * 16)])
        db.set_own_hubs(c, ["b" * 16])
        self.assertEqual(self.ever(c, "2026-12-25", "2026-12-31")["total"], 1)

    COUNTS = ("hubs_dau", "hubs_wau", "hubs_mau", "hubs_dau_avg", "new_hubs", "tunnels_opened",
              "pair_redirects")

    def counts(self, c, start, end):
        """Every count and average of the relay, and the days of its series, as one set."""
        m = report.metrics(c, start, end, "all")
        ever = m["relay"]["confirmed_all_time"]
        return {m["relay"][k] for k in self.COUNTS} | {ever[k] for k in ever if k != "since"} | {
            n for _d, n in m["series"]["hubs"]}

    def test_a_relay_nobody_read_is_unknown_everywhere_and_one_read_is_0(self):
        c, w = self.conn(), ("2026-12-25", "2026-12-31")
        db.upsert(c, "gh_repo_daily", {"day": "2026-12-26", "repo": "o/r", "stars": 1})
        self.assertEqual(self.counts(c, *w), {None})
        text = report.render_md(report.build(c, dt.date(2026, 12, 31), 7, "all"))
        self.assertIn("| n/a | n/a | n/a | n/a | n/a | n/a | n/a |", text)
        data = investor.build(c, *w)
        self.assertIsNone({k["key"]: k for k in data["kpis"]}["remote_hubs"]["current"])
        for fmt in investor.FORMATS:
            self.assertNotIn("None", investor.render(data, fmt), fmt)
        # Read, with a hub connected all day that nobody used: nobody, which is not unknown.
        db.upsert(c, "wae_relay_daily", {
            "day": "2026-12-26", "event": "hub_online", "intensity_bucket": "", "country": "DE",
            "events_count": 1, "unique_hubs": 1, "avg_active_clients": 0, "avg_duration_ms": 0})
        self.assertEqual(self.counts(c, *w), {0})
        # A quiet window after a busy one keeps its zeros, beside all there ever were.
        db.record_relay_activity(c, [("2026-11-01", "a" * 16, "stable")])
        self.assertEqual(self.counts(c, *w), {0, 1})
        self.assertEqual(self.ever(c, *w, "all")["total"], 1)


class TestPartialDay(TmpDir):
    """metrics(full_end=): a window that runs into a day still being collected."""

    def seed(self):
        c = self.conn()
        for i, day in enumerate(db.day_list("2026-12-01", "2026-12-09")):
            n = 1 if day == "2026-12-09" else 10
            db.upsert(c, "wae_releases_fleet_periods", {
                "period_kind": "day", "period_key": day, "channel": "stable", "unique_hubs": n,
                "period_start": day, "period_end": day, "updated_at": "x"})
            db.upsert(c, "gh_stargazers", {"repo": "o/r", "login_hash": f"{i:032x}",
                                           "starred_at": day + "T00:00:00Z", "day": day})
        a, b, new = "a" * 16, "b" * 16, "c" * 16
        db.record_relay_activity(c, [("2026-11-01", "d" * 16), ("2026-12-07", a),
                                     ("2026-12-08", a), ("2026-12-08", b), ("2026-12-09", new)])
        c.commit()
        return c

    def test_averages_and_retention_stop_at_the_last_full_day(self):
        c = self.seed()
        full = report.metrics(c, "2026-12-03", "2026-12-08", "public")
        live = report.metrics(c, "2026-12-03", "2026-12-09", "public", full_end="2026-12-08")
        self.assertEqual((full["fleet"]["dau_avg_total"], live["fleet"]["dau_avg_total"]),
                         (10.0, 10.0))
        self.assertEqual((live["discovery"]["new_stars"], live["discovery"]["stars_per_day"]),
                         (7, 1.0))
        self.assertEqual(live["relay"]["hubs_dau_avg"], full["relay"]["hubs_dau_avg"])
        ret = live["relay"]["retention"]
        self.assertEqual(ret["as_of"], "2026-12-08")
        # b was first seen yesterday: its D1 is today, not over, so it is not a miss. The
        # hub first seen today is in the cohort already.
        self.assertEqual((ret["all"]["size"], ret["all"]["d1"]["eligible"],
                          ret["all"]["d1"]["rate"]), (3, 1, 1.0))
        self.assertEqual(full["relay"]["retention"]["all"]["d1"], ret["all"]["d1"])

    def test_today_alone_averages_what_it_has(self):
        m = report.metrics(self.seed(), "2026-12-09", "2026-12-09", "public",
                           full_end="2026-12-08")
        self.assertEqual((m["window"]["days"], m["fleet"]["dau_avg_total"],
                          m["discovery"]["stars_per_day"]), (1, 1.0, 1.0))

    def test_without_it_nothing_changes(self):
        c = self.seed()
        self.assertEqual(report.metrics(c, "2026-12-03", "2026-12-08", "public"),
                         report.metrics(c, "2026-12-03", "2026-12-08", "public",
                                        full_end="2026-12-08"))


class TestInvestor(TmpDir):
    def seed(self):
        c = self.conn()
        # Counting began before the first period compared (2026-10-02).
        db.upsert(c, "wae_relay_daily", {"day": "2026-10-01", "event": "hub_online",
                                         "intensity_bucket": "", "country": "US",
                                         "events_count": 1, "unique_hubs": 1})
        for day, pv, sess in (("2026-11-10", 150, 60), ("2026-10-10", 100, 40)):
            db.upsert(c, "wae_site_totals_daily", {"day": day, "event": "pageview",
                                                   "events_count": pv, "unique_sessions": sess})
            db.upsert(c, "wae_site_totals_daily", {"day": day, "event": "*",
                                                   "events_count": pv, "unique_sessions": sess})
        for day, chan, ver, ua, n in (("2026-11-10", "stable", "0.3.0", "browser", 30),
                                      ("2026-11-10", "stable", "0.3.0", "0.2.0", 99),  # updates
                                      ("2026-11-10", "redpill", "0.3.1-redpill.2", "curl", 20),
                                      ("2026-10-10", "stable", "0.2.0", "brew", 20)):
            db.upsert(c, "wae_releases_daily", {
                "day": day, "kind": "artifact_download", "channel": chan, "version": ver,
                "os": "macos", "arch": "universal", "format": "dmg", "ua_version": ua,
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
        self.assertEqual(data["previous_period"], {"from": "2026-10-02", "to": "2026-10-31",
                                                   "comparable": True})
        self.assertEqual((k["pageviews"]["current"], k["pageviews"]["previous"],
                          k["pageviews"]["delta_pct"]), (150, 100, 50.0))
        self.assertEqual(k["website_visitor_days"]["label"], "Website visitor-days")
        self.assertEqual(k["website_visitor_days"]["delta_pct"], 50.0)
        self.assertIn("visitor-days", data["methodology"])
        self.assertIn("excluded for its whole history", data["methodology"])
        # The only hub was first seen on the first relay day: left out, and said so.
        self.assertEqual(data["retention"]["excluded_initial_day"], "2026-11-02")
        self.assertIn("Hubs first seen on 2026-11-02", data["methodology"])
        self.assertEqual((k["downloads"]["current"], k["downloads"]["delta_pct"]), (30, 50.0))
        self.assertEqual((k["active_installs"]["current"], k["active_installs"]["delta_pct"]),
                         (12, 20.0))
        self.assertEqual(k["active_installs"]["label"], "Confirmed installs, 2026-11")
        # No day of either month has its hubs counted: how many were active is not known.
        self.assertEqual([(m["period"], m["total"], m["active"], m["inactive"], m["active_day"])
                          for m in data["confirmed_installs"]],
                         [("2026-11", 12, None, None, None), ("2026-10", 10, None, None, None)])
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
                                   "delta_pct", "delta_pp"])
        self.assertIn(["kpi", "pageviews", "", "150", "100", "50.0", ""], rows)
        self.assertIn(["confirmed_installs", "total", "2026-11", "12", "", "", ""], rows)
        self.assertIn("<h2>Confirmed installs by month</h2>", html_doc)
        self.assertTrue(all(len(r) == 7 for r in rows))
        md = investor.render(data, "md")
        self.assertIn("| Pageviews | 150 | 100 | +50.0% |", md)
        self.assertIn("| Website visitor-days | 60 | 40 | +50.0% |", md)
        self.assertIn("Install-script fetches", md)

    def test_confirmed_installs_are_compared_over_whole_months_only(self):
        c = self.seed()
        db.upsert(c, "wae_releases_fleet_periods", {
            "period_kind": "month_to", "period_key": "2026-11-12", "channel": "stable",
            "unique_hubs": 7, "period_start": "2026-11-01", "period_end": "2026-11-12",
            "updated_at": "x"})
        for start, end, label, want in (
                ("2026-11-01", "2026-11-30", "Confirmed installs, 2026-11", (12, 10)),
                # A running month behind the one before leaves it in front. A month against
                # itself: no change.
                ("2026-11-03", "2026-11-12", "Confirmed installs, 2026-10", (10, None)),
                # The week before, October still led: two whole months again.
                ("2026-11-24", "2026-11-30", "Confirmed installs, 2026-11", (12, 10))):
            data = investor.build(c, start, end)
            k = {x["key"]: x for x in data["kpis"]}["active_installs"]
            self.assertEqual((k["label"], (k["current"], k["previous"])), (label, want))
            step = {s["stage"]: s for s in data["funnel"]}["Active fleet"]
            self.assertEqual((step["detail"], step["value"]),
                             (label[0].lower() + label[1:], want[0]))
        # Once it has reached it, the running one leads: part of a month, so no change either.
        c.execute("UPDATE wae_releases_fleet_periods SET unique_hubs = 10 WHERE period_kind = "
                  "'month_to'")
        k = {x["key"]: x for x in investor.build(c, "2026-11-03", "2026-11-12")["kpis"]}
        self.assertEqual([k["active_installs"][x] for x in ("label", "current", "previous")],
                         ["Confirmed installs, 2026-11 to date", 10, None])

    def test_retention_change_is_in_points(self):
        k = investor._kpi("hub_d30", "Hub D30 retention", 0.452, 0.42, "pct")
        self.assertEqual((k["delta_pp"], k["delta_pct"]), (3.2, None))
        self.assertEqual(investor._delta(k), "+3.2 pp")
        k = investor._kpi("hub_d30", "Hub D30 retention", 0.40, 0.415, "pct")
        self.assertEqual(investor._delta(k), "-1.5 pp")
        self.assertEqual(investor._delta(investor._kpi("x", "X", 0.4, None, "pct")), "n/a")
        self.assertEqual(investor._delta(investor._kpi("x", "X", 150, 100)), "+50.0%")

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

    def test_same_day_archives_never_narrow(self):
        fake = FakeR2()
        c = self.conn()
        db.upsert(c, "gh_stargazers", {"repo": "o/r", "login_hash": "h1",
                                       "starred_at": "2025-01-01T00:00:00Z", "day": "2025-01-01"})
        db.upsert(c, "wae_site_totals_daily", {"day": "2026-10-01", "event": "pageview",
                                               "events_count": 3, "unique_sessions": 2})
        c.commit()
        ctx = self.r2ctx(fake)
        self.assertEqual(r2.archive_run(ctx, c, NOW.date(), "2026-11-25", "run1")["since"],
                         "0000-01-01")
        db.upsert(c, "store_daily", {"day": NOW.date().isoformat(), "store": "app_store",
                                     "metric": "units", "value": 1})
        c.commit()
        # The cron runs again the same UTC day with its usual 14-day window.
        second = r2.archive_run(ctx, c, NOW.date(), "2026-11-25", "run2")
        self.assertEqual(second["since"], "0000-01-01")
        manifest = json.loads(fake.objects[r2.MANIFEST_KEY][0])
        self.assertEqual(manifest["snapshots"][NOW.date().isoformat()]["since"], "0000-01-01")
        rebuilt = os.path.join(self.tmp.name, "rebuilt.sqlite3")
        self.assertEqual(r2.rebuild_from_r2(ctx, rebuilt)["bundles"], 1)
        rc = sqlite3.connect(rebuilt)
        self.addCleanup(rc.close)
        self.assertEqual(table_rows(rc), table_rows(c))
        self.assertEqual(rc.execute("SELECT COUNT(*) FROM gh_stargazers").fetchone()[0], 1)

    def test_restore_over_live_wal_db_at_odd_path(self):
        fake = FakeR2()
        c = self.conn()
        seeded(c, day="2026-12-08")
        ctx = self.r2ctx(fake)
        r2.archive_run(ctx, c, NOW.date(), "2026-11-25")
        want = table_rows(c)
        weird = os.path.join(self.tmp.name, "we?ird#dir%20x", "g?#%.sqlite3")
        live = db.open_db(weird)
        db.upsert(live, "store_daily", {"day": "2026-12-01", "store": "app_store",
                                        "metric": "units", "value": 9})
        live.commit()                     # committed, but still only in the -wal file
        self.assertGreater(os.path.getsize(weird + "-wal"), 0)
        m = db.open_memory_copy(weird)    # the escaped URI reads the right file, WAL included
        self.assertEqual(m.execute("SELECT COUNT(*) FROM store_daily").fetchone()[0], 1)
        m.close()
        out = r2.sync_from_r2(ctx, weird)
        self.assertFalse(os.path.exists(weird + "-wal"))
        live.close()
        rc = sqlite3.connect(db.ro_uri(weird), uri=True)
        self.assertEqual(table_rows(rc), want)
        rc.close()
        kept = sqlite3.connect(db.ro_uri(out["previous_kept_as"]), uri=True)
        self.assertEqual(kept.execute("SELECT value FROM store_daily").fetchone()[0], 9)
        kept.close()

        junk = os.path.join(self.tmp.name, "junk.sqlite3")
        with open(junk, "wb") as f:
            f.write(b"this is not a database" * 50)
        with self.assertRaisesRegex(net.GrowthError, "not a readable SQLite"):
            r2.sync_from_r2(ctx, junk)
        self.assertEqual(open(junk, "rb").read(), b"this is not a database" * 50)

    def test_write_lock_is_exclusive(self):
        fake = FakeR2()
        c = self.conn()
        ctx = self.r2ctx(fake)
        r2.archive_run(ctx, c, NOW.date(), "2026-11-25")
        target = os.path.join(self.tmp.name, "locked.sqlite3")
        with db.write_lock(target):
            with self.assertRaisesRegex(net.GrowthError, "another growth.py run"):
                with db.write_lock(target):
                    pass
            # A restore waits for no one: it refuses while a snapshot holds the store.
            with self.assertRaisesRegex(net.GrowthError, "another growth.py run"):
                r2.sync_from_r2(ctx, target)
            self.assertFalse(os.path.exists(target))
        self.assertEqual(r2.sync_from_r2(ctx, target)["restored"], target)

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
        for name in ("homebrew", "gsc", "bing", "app_store", "google_play", "fdroid", "stores", "x",
                     "wae", "r2_archive"):
            self.assertEqual(res[name]["status"], "skipped", name)
        c = self.conn()
        # o/r's rows survive o/broken's failure (per-repo savepoints).
        self.assertEqual(c.execute("SELECT COUNT(*) FROM gh_repo_daily").fetchone()[0], 1)
        run = c.execute("SELECT sources_ok, sources_skipped, errors_json FROM runs").fetchone()
        self.assertIn("github", json.loads(run[2]))
        self.assertIn("wae", json.loads(run[1]))

    def test_unexpected_exceptions_stay_in_their_source(self):
        def gone(*a):
            raise http.client.RemoteDisconnected("closed")
        http_ = FakeHTTP().add("GET", "https://formulae.brew.sh/", gone)
        with mock.patch.object(sources, "pull_bing", side_effect=ValueError("ghp_LEAK value")):
            code, out, err = run_cli(["snapshot", "--db", self.dbpath, "--sources",
                                      "homebrew,bing,stores", "--json"], make_ctx(http_))
        self.assertEqual(code, 1)
        res = json.loads(out)["sources"]
        self.assertIn("RemoteDisconnected", res["homebrew"]["error"])
        self.assertEqual(res["bing"], {"status": "error", "error": "ValueError"})
        self.assertEqual(res["stores"]["status"], "skipped")       # later sources still ran
        self.assertEqual(res["r2_archive"]["status"], "skipped")
        self.assertNotIn("ghp_LEAK", out + err)
        self.assertNotIn("Traceback", out + err)
        c = self.conn()
        self.assertIsNotNone(c.execute("SELECT finished_at FROM runs").fetchone()[0])

    def test_non_snapshot_commands_fail_cleanly(self):
        junk = os.path.join(self.tmp.name, "junk.sqlite3")
        with open(junk, "wb") as f:
            f.write(b"not sqlite" * 100)
        code, out, err = run_cli(["report", "--db", junk, "--no-wae"], make_ctx())
        self.assertEqual(code, 1)
        # DatabaseError on 3.12, OperationalError (a subclass) on 3.9: either is clean.
        self.assertRegex(err, r"^growth: \w*Error: file is not a database")
        self.assertNotIn("Traceback", err)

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
        self.assertEqual({checks[k]["status"] for k in ("stores", "x", "google_play")}, {"optional"})
        self.assertEqual(checks["app_store"]["status"], "pending")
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



def assert_pruned(case, conn, cut):
    """No row dated before `cut`, but for relay_cohorts: first days before a reset cutoff
    are kept on purpose (a pre-launch hub is never a launch new hub)."""
    for table, (_cols, _pk, col) in db.TABLES.items():
        if table == "relay_cohorts":
            continue
        col = col[1] if isinstance(col, tuple) else col
        case.assertIsNone(conn.execute(f"SELECT 1 FROM {table} WHERE {col} < ?", (cut,))
                          .fetchone(), table)


class TestLaunchAccuracy(TmpDir):
    """Growth Analytics Accuracy Hardening: sustained relay hubs, dev/internal clients left
    out, the PILL_GROWTH_SINCE launch cutoff and archive-and-reset."""

    def test_in_allows_versions_but_no_sql(self):
        self.assertEqual(wae._in(("0.1.0", "internal")), "('0.1.0', 'internal')")
        for bad in ("a'b", "x; DROP", "A", None, "0.1.0)"):
            with self.assertRaises(net.GrowthError):
                wae._in((bad,))

    def test_resync_drops_ephemeral_hubs_from_cohorts(self):
        c = self.conn()
        ephemeral, stale, archived = "e" * 16, "d" * 16, "a" * 16
        db.record_relay_activity(c, [("2026-12-08", ephemeral), ("2026-12-07", stale),
                                     ("2026-12-08", stale), ("2026-06-01", archived)])
        c.commit()
        ctx = make_ctx(wae_http(), env=WAE_ENV)
        wae.sync_rollups(c, wae.from_env(ctx), NOW.date(), days=3)
        c.commit()
        cohorts = dict(c.execute("SELECT hub_cohort_hash, first_seen_day FROM relay_cohorts"))
        want = {f"{i:016x}": "2026-12-08" for i in range(1, 7)}
        want[archived] = "2026-06-01"              # outside the re-rolled span: kept
        self.assertEqual(cohorts, want)
        self.assertIsNone(c.execute("SELECT 1 FROM relay_active_days WHERE hub_cohort_hash IN "
                                    "(?, ?)", (ephemeral, stale)).fetchone())
        # raw relay events are still rolled up for diagnostics
        self.assertEqual(c.execute("SELECT COUNT(*) FROM wae_relay_daily").fetchone()[0], 3)

    def test_dev_builds_and_internal_clients_never_count(self):
        c = self.conn()
        seeded(c)
        before = report.metrics(c, "2026-12-03", "2026-12-09")
        rel = {"day": "2026-12-08", "arch": "universal", "country": "FR", "bytes_sum": 0}
        for kind, chan, os_, fmt, ua in (
                ("artifact_download", "stable", "linux", "tar.gz", "0.1.0"),
                ("artifact_download", "stable", "linux", "tar.gz", "internal"),
                ("install_script", "unknown", "unknown", "sh", "internal"),
                ("install_script", "unknown", "unknown", "sh", "0.1.0"),
                ("channel_check", "stable", "linux", "json", "0.1.0"),
                ("channel_check", "redpill", "linux", "json", "internal")):
            db.upsert(c, "wae_releases_daily", dict(rel, kind=kind, channel=chan, version="",
                                                    os=os_, format=fmt, ua_version=ua,
                                                    events_count=50, unique_day_hashes=13))
        c.commit()
        after = report.metrics(c, "2026-12-03", "2026-12-09")
        for part in ("downloads", "fleet"):
            self.assertEqual(after[part], before[part], part)
        self.assertNotIn("0.1.0", json.dumps(after["fleet"]["version_adoption"]))
        self.assertEqual(after["series"]["downloads"], before["series"]["downloads"])

    def test_desktop_app_is_an_auto_update_never_a_download_or_a_hub(self):
        c = self.conn()
        seeded(c)
        before = report.metrics(c, "2026-12-03", "2026-12-09")
        rel = {"arch": "universal", "country": "FR", "bytes_sum": 0, "channel": "stable",
               "version": "1.0.1", "ua_version": "desktop"}
        for day, kind, os_, fmt, n in (
                ("2026-12-08", "artifact_download", "macos", "tar.gz", 11),
                ("2026-12-08", "artifact_download", "linux", "tar.gz", 6),
                # A later day than any hub check: must not move version adoption's day.
                ("2026-12-09", "channel_check", "macos", "json", 500),
                ("2026-12-09", "whats_new_check", "macos", "json", 80)):
            db.upsert(c, "wae_releases_daily", dict(rel, day=day, kind=kind, os=os_, format=fmt,
                                                    events_count=n, unique_day_hashes=n))
        c.commit()
        after = report.metrics(c, "2026-12-03", "2026-12-09")
        a, b = after["downloads"], before["downloads"]
        self.assertEqual(a["releases_hub_updates"], b["releases_hub_updates"] + 11 + 6)
        for key in ("unique_downloads", "homebrew_downloads", "by_os", "by_arch", "by_format",
                    "by_version"):
            self.assertEqual(a[key], b[key], key)
        self.assertEqual(after["fleet"], before["fleet"])
        self.assertNotIn("desktop", json.dumps(after["fleet"]))
        self.assertEqual(after["series"]["downloads"], before["series"]["downloads"])
        # The fleet SQL never counts a desktop app's checks as a hub.
        for sql in (wae.fleet_daily_sql("2026-12-09"),
                    wae.fleet_period_sql("month", "2026-12-01", "2027-01-01")):
            self.assertIn("'desktop'", sql.split("blob7 NOT IN")[1].split(")")[0])
        self.assertEqual(wae.NON_FLEET_UAS, wae.NON_HUB_UAS + ("desktop", "mobile"))
        self.assertNotIn("desktop", wae.NON_HUB_UAS)

    def test_mobile_app_is_an_auto_update_never_a_download_or_a_hub(self):
        c = self.conn()
        seeded(c)
        before = {s: report.metrics(c, "2026-12-03", "2026-12-09", s) for s in report.SCOPES}
        rel = {"os": "unknown", "arch": "unknown", "country": "FR", "bytes_sum": 0,
               "ua_version": "mobile"}
        for day, kind, channel, version, fmt, n in (
                ("2026-12-08", "artifact_download", "stable", "1.0.1", "zip", 11),
                ("2026-12-08", "artifact_download", "redpill", "1.0.1-redpill.1", "zip", 6),
                # A later day than any hub check: must not move version adoption's day.
                ("2026-12-09", "channel_check", "stable", "", "json", 500),
                ("2026-12-09", "channel_check", "redpill", "", "json", 40),
                ("2026-12-09", "whats_new_check", "stable", "", "json", 80)):
            db.upsert(c, "wae_releases_daily", dict(
                rel, day=day, kind=kind, channel=channel, version=version, format=fmt,
                events_count=n, unique_day_hashes=n))
        c.commit()
        for scope, updates in (("public", 11), ("all", 11 + 6)):
            after = report.metrics(c, "2026-12-03", "2026-12-09", scope)
            a, b = after["downloads"], before[scope]["downloads"]
            self.assertEqual(a, dict(b, releases_hub_updates=b["releases_hub_updates"] + updates))
            self.assertEqual(after["fleet"], before[scope]["fleet"])
            self.assertEqual(after["series"], before[scope]["series"])
        # The SQL that reads WAE leaves it out of the fleet and of new downloads.
        for sql in (wae.fleet_daily_sql("2026-12-09"),
                    wae.fleet_period_sql("month", "2026-12-01", "2027-01-01")):
            self.assertIn("'mobile'", sql.split("blob7 NOT IN")[1].split(")")[0])
        self.assertNotIn("mobile", wae.downloads_sql("2026-12-09"))
        self.assertNotIn("mobile", wae.NON_HUB_UAS)

    def test_since_clamps_windows_and_cohorts(self):
        c = self.conn()
        seeded(c)
        m = report.metrics(c, "2026-12-03", "2026-12-09", since=dt.date(2026, 12, 8))
        self.assertEqual(m["window"], {"start": "2026-12-08", "end": "2026-12-09", "days": 2})
        self.assertEqual(m["website"]["pageviews"], 120)
        self.assertEqual(len(m["series"]["pageviews"]), 2)
        late = report.metrics(c, "2026-12-03", "2026-12-09", since="2026-12-09")
        self.assertEqual((late["website"]["pageviews"], late["downloads"]["unique_downloads"],
                          late["relay"]["hubs_mau"], late["window"]["days"]), (0, 0, 0, 1))
        # cohort_start is raised to the launch day: hubs first seen on 12-08 are no cohort.
        self.assertEqual(report.metrics(c, "2026-12-03", "2026-12-09", cohort_start="2026-12-01",
                                        since="2026-12-09")["relay"]["new_hubs"], 0)
        self.assertEqual(report.metrics(c, "2026-12-03", "2026-12-09", cohort_start="2026-12-01",
                                        since="2026-12-08")["relay"]["new_hubs"], 6)
        # A window wholly before the launch counts nothing, and does not fail.
        pre = report.metrics(c, "2026-12-01", "2026-12-08", since="2026-12-09")
        self.assertEqual(pre["window"]["days"], 0)
        self.assertEqual((pre["website"]["pageviews"], pre["fleet"]["mau_total"],
                          pre["fleet"]["dau_avg_total"], pre["relay"]["hubs_dau_avg"]),
                         (0, 0, 0, 0))
        self.assertEqual(pre["fleet"]["mau"], {})
        self.assertEqual(pre["series"]["pageviews"], [])
        m = report.build(c, NOW.date(), 30, "all", since=dt.date(2026, 12, 8))
        self.assertEqual(m["window"]["start"], "2026-12-08")
        self.assertEqual(report.since_from_env({"PILL_GROWTH_SINCE": " 2026-12-20 "}),
                         dt.date(2026, 12, 20))
        self.assertIsNone(report.since_from_env({"PILL_GROWTH_SINCE": "  "}))
        self.assertIsNone(report.since_from_env({}))
        for bad in ("2026/12/20", "20-12-2026", "2026-02-30", "launch"):
            with self.assertRaises(net.GrowthError):
                report.since_from_env({"PILL_GROWTH_SINCE": bad})

    def test_cli_reports_honor_since(self):
        c = self.conn()
        seeded(c)
        c.close()
        env = {"PILL_GROWTH_SINCE": "2026-12-09"}
        code, out, _err = run_cli(["report", "--db", self.dbpath, "--no-wae", "--format",
                                   "json"], make_ctx(env=env))
        self.assertEqual(code, 0)
        m = json.loads(out)
        self.assertEqual((m["window"]["start"], m["website"]["pageviews"]), ("2026-12-09", 0))
        code, out, _err = run_cli(["investor-report", "--db", self.dbpath, "--from", "2026-12-01",
                                   "--to", "2026-12-09", "--format", "json"], make_ctx(env=env))
        self.assertEqual(code, 0)
        data = json.loads(out)
        self.assertEqual(data["period"], {"from": "2026-12-09", "to": "2026-12-09", "days": 1})
        self.assertEqual({k["key"]: k["current"] for k in data["kpis"]}["pageviews"], 0)
        code, _out, err = run_cli(["report", "--db", self.dbpath, "--no-wae"],
                                  make_ctx(env={"PILL_GROWTH_SINCE": "soon"}))
        self.assertEqual(code, 1)
        self.assertIn("PILL_GROWTH_SINCE", err)

    def seed_two_days(self, c):
        seeded(c, day="2026-12-07")
        seeded(c, day="2026-12-08")
        for day in ("2026-12-01", "2026-12-09"):
            db.upsert(c, "gh_repo_daily", {"day": day, "repo": "o/r", "stars": 3, "forks": 0,
                                           "watchers": 3, "open_issues": 0, "subscribers": 1})
        db.record_relay_activity(c, [("2026-12-01", "c" * 16)])
        c.commit()

    def test_prune_before_and_enforce_reset(self):
        c = self.conn()
        self.seed_two_days(c)
        self.assertIsNone(db.reset_before(c))
        self.assertEqual(db.enforce_reset(c), {})
        deleted = db.prune_before(c, "2026-12-08")
        c.commit()
        self.assertGreater(deleted["wae_site_daily"], 0)
        self.assertEqual(deleted["gh_repo_daily"], 1)
        # Hubs first seen before the cutoff keep that day, active since or not ("c" * 16).
        self.assertEqual(deleted["relay_cohorts"], 0)
        assert_pruned(self, c, "2026-12-08")
        cohorts = dict(c.execute("SELECT hub_cohort_hash, first_seen_day FROM relay_cohorts"))
        self.assertEqual(cohorts, dict({f"{i:016x}": "2026-12-07" for i in range(1, 7)},
                                       **{"c" * 16: "2026-12-01"}))
        # A month or week bucket that spans the cutoff stays; the next snapshot re-rolls it.
        self.assertEqual(c.execute("SELECT COUNT(*) FROM wae_releases_fleet_periods WHERE "
                                   "period_kind = 'month' AND period_key = '2026-12'")
                         .fetchone()[0], 2)
        self.assertEqual(db.reset_before(c), "2026-12-08")
        # An earlier cutoff never lowers the stored one.
        db.prune_before(c, "2026-12-01")
        self.assertEqual(db.reset_before(c), "2026-12-08")
        self.assertEqual(sum(db.enforce_reset(c).values()), 0)
        for bad in ("2026-12-32", "yesterday", "", "2026-12-08' OR 1=1"):
            with self.assertRaises(net.GrowthError):
                db.prune_before(c, bad)

    def test_archive_and_reset_dry_run_no_r2_and_refused_upload(self):
        c = self.conn()
        self.seed_two_days(c)
        c.close()
        rows = lambda: table_rows(db.open_memory_copy(self.dbpath))  # noqa: E731
        want = rows()
        code, out, _err = run_cli(["archive-and-reset", "--db", self.dbpath, "--before",
                                   "2026-12-08", "--dry-run"], make_ctx())
        self.assertEqual(code, 0)
        res = json.loads(out)
        self.assertTrue(res["dry_run"])
        self.assertGreater(res["would_delete"]["wae_site_daily"], 0)
        self.assertEqual(rows(), want)
        # No R2 configured: the archive fails first, and nothing is deleted.
        code, _out, err = run_cli(["archive-and-reset", "--db", self.dbpath, "--before",
                                   "2026-12-08"], make_ctx())
        self.assertEqual(code, 1)
        self.assertIn("R2_GROWTH", err)
        self.assertEqual(rows(), want)
        code, _out, err = run_cli(["archive-and-reset", "--db", self.dbpath, "--before",
                                   "2026-13-01", "--no-r2"], make_ctx())
        self.assertEqual(code, 1)
        self.assertEqual(rows(), want)
        code, out, _err = run_cli(["archive-and-reset", "--db", self.dbpath, "--before",
                                   "2026-12-08", "--no-r2"], make_ctx())
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out)["archive"], "skipped (--no-r2)")
        c = self.conn()
        self.assertIsNone(c.execute("SELECT 1 FROM wae_site_daily WHERE day < '2026-12-08'")
                          .fetchone())
        self.assertEqual(db.reset_before(c), "2026-12-08")
        missing = os.path.join(self.tmp.name, "none.sqlite3")
        code, _out, err = run_cli(["archive-and-reset", "--db", missing, "--before",
                                   "2026-12-08", "--no-r2"], make_ctx())
        self.assertEqual(code, 1)
        self.assertFalse(os.path.exists(missing))

    def test_archive_and_reset_to_r2_then_snapshot_and_rebuild_stay_clean(self):
        fake = FakeR2()
        c = self.conn()
        self.seed_two_days(c)
        ctx = make_ctx(fake, env=R2_ENV)
        r2.archive_run(ctx, c, NOW.date(), "2026-11-25", "run1")   # a pre-launch bundle
        c.close()
        code, out, err = run_cli(["archive-and-reset", "--db", self.dbpath, "--before",
                                  "2026-12-08"], ctx)
        self.assertEqual(code, 0, err)
        res = json.loads(out)
        key = "v1/sqlite/pre-launch-20261209T120000Z.sqlite3.gz"
        self.assertEqual(res["archive"]["key"], key)
        body, sha = fake.objects[key]
        self.assertEqual(sha, hashlib.sha256(body).hexdigest())
        archived = os.path.join(self.tmp.name, "pre.sqlite3")
        with open(archived, "wb") as f:
            f.write(gzip.decompress(body))
        a = sqlite3.connect(archived)
        self.assertGreater(a.execute("SELECT COUNT(*) FROM wae_site_daily WHERE day = "
                                     "'2026-12-07'").fetchone()[0], 0)       # the full store
        a.close()
        manifest = json.loads(fake.objects[r2.MANIFEST_KEY][0])
        self.assertEqual(manifest["reset_before"], "2026-12-08")
        self.assertEqual(manifest["sqlite"]["pre_launch"]["20261209T120000Z"]["key"], key)
        self.assertIn("2026-12-09", manifest["snapshots"])                     # kept
        c = self.conn()
        self.assertIsNone(c.execute("SELECT 1 FROM wae_site_daily WHERE day < '2026-12-08'")
                          .fetchone())
        c.close()

        # A snapshot whose WAE lookback covers 12-07 does not bring it back.
        wctx = make_ctx(wae_http(lambda sql: wae_answer(sql, "2026-12-07")), env=WAE_ENV)
        code, out, err = run_cli(["snapshot", "--db", self.dbpath, "--sources", "wae",
                                  "--wae-days", "3", "--no-r2", "--json"], wctx)
        self.assertEqual(code, 0, err)
        snap = json.loads(out)
        self.assertEqual(snap["sources"]["wae"]["status"], "ok")
        self.assertEqual(snap["reset"]["before"], "2026-12-08")
        c = self.conn()
        self.assertIsNone(c.execute("SELECT 1 FROM wae_site_daily WHERE day < '2026-12-08'")
                          .fetchone())
        c.close()

        # Nor does a rebuild that replays the pre-launch bundle.
        rebuilt = os.path.join(self.tmp.name, "rebuilt.sqlite3")
        r2.rebuild_from_r2(ctx, rebuilt)
        rb = sqlite3.connect(rebuilt)
        assert_pruned(self, rb, "2026-12-08")
        self.assertGreater(rb.execute("SELECT COUNT(*) FROM wae_site_daily").fetchone()[0], 0)
        rb.close()
        # The next daily archive keeps the cutoff in the manifest.
        c = self.conn()
        r2.archive_run(ctx, c, NOW.date(), "2026-11-25", "run2")
        self.assertEqual(json.loads(fake.objects[r2.MANIFEST_KEY][0])["reset_before"],
                         "2026-12-08")


    # --- Step 4: fix round ----------------------------------------------------------

    def flat_pageviews(self, c, first, last, n=10):
        for d in db.day_list(first, last):
            for ev in ("pageview", "*"):
                db.upsert(c, "wae_site_totals_daily", {"day": d, "event": ev, "events_count": n,
                                                       "unique_sessions": n,
                                                       "engaged_ms_sum": 0})
        c.commit()

    def test_investor_previous_period_straddling_since_is_not_compared(self):
        c = self.conn()
        self.flat_pageviews(c, "2026-11-01", "2027-01-31")
        k = lambda d: {x["key"]: x for x in d["kpis"]}  # noqa: E731
        # Flat traffic, previous period 12-01..12-31 straddles the launch (12-20): no change.
        d = investor.build(c, "2027-01-01", "2027-01-31", since="2026-12-20")
        self.assertEqual(d["previous_period"], {"from": "2026-12-01", "to": "2026-12-31",
                                                "comparable": False})
        for x in d["kpis"]:
            self.assertIsNone(x["previous"], x["key"])
            self.assertIsNone(x["delta_pct"], x["key"])
            self.assertIsNone(x["delta_pp"], x["key"])
        self.assertEqual(k(d)["pageviews"]["current"], 310)
        md = investor.render(d, "md")
        self.assertIn("no comparable previous period (counting starts 2026-12-20)", md)
        self.assertIn("| Pageviews | 310 | n/a | n/a |", md)
        self.assertNotIn("+158", md)
        self.assertIn("no comparable previous period", investor.render(d, "html"))
        self.assertIn(["period", "previous_comparable", "", "", "no", "", ""],
                      list(csv_rows(investor.render(d, "csv"))))
        # A previous period wholly on or after the launch day is compared as before.
        same = investor.build(c, "2027-01-01", "2027-01-31", since="2026-12-01")
        self.assertTrue(same["previous_period"]["comparable"])
        self.assertEqual((k(same)["pageviews"]["previous"], k(same)["pageviews"]["delta_pct"]),
                         (310, 0.0))
        # So it is without a launch day.
        free = investor.build(c, "2027-01-01", "2027-01-31")
        self.assertTrue(free["previous_period"]["comparable"])
        self.assertEqual(k(free)["pageviews"]["delta_pct"], 0.0)
        self.assertIn("vs 2026-12-01 → 2026-12-31", investor.render(free, "md"))
        # The launch period itself (start clamped to since) has no previous period either.
        launch = investor.build(c, "2026-12-01", "2026-12-31", since="2026-12-20")
        self.assertEqual(launch["period"]["from"], "2026-12-20")
        self.assertFalse(launch["previous_period"]["comparable"])

    def relay_owner_and_real(self, c):
        owner, real, gone = "a" * 16, "b" * 16, "e" * 16   # not the fake WAE's hub hashes
        db.record_relay_activity(c, [(d, owner) for d in db.day_list("2026-12-01", "2026-12-31")]
                                 + [(d, real) for d in db.day_list("2026-12-22", "2026-12-31")]
                                 + [("2026-12-25", gone)])
        c.commit()
        return owner, real, gone

    def launch_relay(self, c):
        m = report.metrics(c, "2026-12-20", "2026-12-31", since="2026-12-20")
        return m["relay"]["new_hubs"], m["relay"]["retention"]["all"]["d1"]["eligible"]

    def test_reset_keeps_pre_launch_hubs_out_of_launch_cohorts(self):
        c = self.conn()
        owner, real, gone = self.relay_owner_and_real(c)
        self.assertEqual(self.launch_relay(c), (2, 2))          # "gone" is new too, for now
        c.close()
        later = make_ctx(now=dt.datetime(2027, 1, 2, 12, tzinfo=UTC))
        code, out, err = run_cli(["archive-and-reset", "--db", self.dbpath, "--before",
                                  "2026-12-20", "--no-r2"], later)
        self.assertEqual(code, 0, err)
        c = self.conn()
        def first(h):
            row = c.execute("SELECT first_seen_day FROM relay_cohorts WHERE hub_cohort_hash = ?",
                            (h,)).fetchone()
            return None if row is None else tuple(row)
        self.assertEqual(first(owner), ("2026-12-01",))          # never moved to the launch
        self.assertEqual(first(real), ("2026-12-22",))
        # A post-cutoff hash whose active days a re-roll dropped leaves the cohorts.
        db.replace_relay_day(c, "2026-12-25", [owner, real])
        db.recompute_relay_cohorts(c)
        c.commit()
        self.assertIsNone(first(gone))
        self.assertEqual(first(owner), ("2026-12-01",))
        self.assertEqual(self.launch_relay(c), (1, 1))
        # It holds through later snapshots' enforce_reset and relay re-rolls.
        with c:
            db.enforce_reset(c)
        ctx = make_ctx(wae_http(lambda sql: wae_answer(sql, "2026-12-30")), env=WAE_ENV,
                       now=dt.datetime(2026, 12, 31, 12, tzinfo=UTC))
        wae.sync_rollups(c, wae.from_env(ctx), dt.date(2026, 12, 31), days=3)
        c.commit()
        self.assertEqual(first(owner), ("2026-12-01",))
        new = report.metrics(c, "2026-12-20", "2026-12-31", since="2026-12-20")["relay"]
        self.assertEqual(new["new_hubs"], 7)                      # real + the six fake hubs

    def reset_without_since(self):
        """Review 2 R-1: pre-launch hubs first seen 12-01, 12-05 and 12-10, post-launch hubs
        12-22 and 12-24, all active daily to 12-31, then archive-and-reset --before 12-20."""
        c = self.conn()
        pre = {"1" * 16: "2026-12-01", "2" * 16: "2026-12-05", "3" * 16: "2026-12-10"}
        post = {"4" * 16: "2026-12-22", "5" * 16: "2026-12-24"}
        db.record_relay_activity(c, [(d, h) for h, f in {**pre, **post}.items()
                                     for d in db.day_list(f, "2026-12-31")])
        c.commit()
        c.close()
        later = make_ctx(now=dt.datetime(2027, 1, 2, 12, tzinfo=UTC))
        code, _out, err = run_cli(["archive-and-reset", "--db", self.dbpath, "--before",
                                   "2026-12-20", "--no-r2"], later)
        self.assertEqual(code, 0, err)
        c = self.conn()
        self.assertEqual(db.reset_before(c), "2026-12-20")
        firsts = dict(c.execute("SELECT hub_cohort_hash, first_seen_day FROM relay_cohorts"))
        self.assertEqual(firsts, {**pre, **post})          # pre-launch hubs keep their day
        return c

    def test_reset_floors_cohorts_without_since(self):
        c = self.reset_without_since()
        # PILL_GROWTH_SINCE unset: the window still starts before the cutoff, unclamped.
        m = report.metrics(c, "2026-12-01", "2026-12-31")
        self.assertEqual(m["window"], {"start": "2026-12-01", "end": "2026-12-31", "days": 31})
        rel = m["relay"]
        d1 = rel["retention"]["all"]["d1"]
        self.assertEqual((d1["eligible"], d1["retained"], d1["rate"]), (2, 2, 1.0))
        self.assertEqual(rel["retention"]["all"]["size"], 2)
        self.assertIsNone(rel["retention"]["excluded_initial_day"])
        self.assertEqual([x["cohort"] for x in rel["retention"]["cohorts"]], ["2026-12"])
        self.assertEqual(rel["new_hubs"], 2)                # 12-05 and 12-10 stay out
        # An earlier explicit cohort_start is raised to the cutoff; a later one is kept.
        early = report.metrics(c, "2026-12-01", "2026-12-31", cohort_start="2026-12-01")
        self.assertEqual(early["relay"]["new_hubs"], 2)
        self.assertEqual(early["relay"]["retention"]["all"]["d1"]["eligible"], 2)
        late = report.metrics(c, "2026-12-01", "2026-12-31", cohort_start="2026-12-23")
        self.assertEqual(late["relay"]["new_hubs"], 1)
        self.assertEqual(late["relay"]["retention"]["all"]["d1"]["eligible"], 1)
        # report.build (the daily report path) takes the same floor.
        b = report.build(c, dt.date(2026, 12, 31), 30, "all")
        self.assertEqual(b["window"]["start"], "2026-12-02")
        self.assertEqual(b["relay"]["new_hubs"], 2)
        self.assertEqual(b["relay"]["retention"]["all"]["d1"]["eligible"], 2)

    def test_effective_since_is_the_later_of_since_and_the_cutoff(self):
        c = self.conn()
        self.assertIsNone(report.effective_since(c, None))
        self.assertEqual(report.effective_since(c, "2026-12-08"), dt.date(2026, 12, 8))
        db.prune_before(c, "2026-12-20")
        self.assertEqual(report.effective_since(c, None), dt.date(2026, 12, 20))
        self.assertEqual(report.effective_since(c, dt.date(2026, 12, 8)), dt.date(2026, 12, 20))
        self.assertEqual(report.effective_since(c, "2026-12-23"), dt.date(2026, 12, 23))

    def test_investor_previous_period_straddling_reset_is_not_compared_without_since(self):
        # N1: a reset cutoff alone (PILL_GROWTH_SINCE unset) makes a previous period that
        # reaches back before it not comparable, as the launch day would.
        c = self.conn()
        for d in db.day_list("2026-11-01", "2027-01-31"):
            for ev in ("pageview", "*"):
                db.upsert(c, "wae_site_totals_daily", {"day": d, "event": ev, "events_count": 10,
                                                       "unique_sessions": 10,
                                                       "engaged_ms_sum": 0})
        db.prune_before(c, "2026-12-20")
        c.commit()
        d = investor.build(c, "2027-01-01", "2027-01-31")
        self.assertEqual(d["previous_period"], {"from": "2026-12-01", "to": "2026-12-31",
                                                "comparable": False})
        self.assertIsNone(d["since"])
        self.assertEqual(d["counting_from"], "2026-12-20")
        for x in d["kpis"]:
            self.assertIsNone(x["previous"], x["key"])
            self.assertIsNone(x["delta_pct"], x["key"])
        self.assertIn("no comparable previous period (counting starts 2026-12-20)",
                      investor.render(d, "md"))
        # A previous period wholly after the cutoff is compared as before.
        feb = investor.build(c, "2027-01-11", "2027-01-31")
        self.assertTrue(feb["previous_period"]["comparable"])
        self.assertEqual({x["key"]: x for x in feb["kpis"]}["pageviews"]["delta_pct"], 0.0)
        # A later launch day still wins over the cutoff.
        late = investor.build(c, "2027-01-11", "2027-01-31", since="2026-12-25")
        self.assertEqual(late["counting_from"], "2026-12-25")
        self.assertFalse(late["previous_period"]["comparable"])

    def test_reset_floors_cohorts_when_since_is_earlier(self):
        c = self.reset_without_since()
        # since (12-08) before the cutoff (12-20): the window starts at since, cohorts at
        # the cutoff, so the hub first seen 12-10 (after since) stays out.
        m = report.metrics(c, "2026-12-01", "2026-12-31", since="2026-12-08")
        self.assertEqual(m["window"]["start"], "2026-12-08")
        d1 = m["relay"]["retention"]["all"]["d1"]
        self.assertEqual((d1["eligible"], d1["retained"], d1["rate"]), (2, 2, 1.0))
        self.assertEqual(m["relay"]["new_hubs"], 2)
        m = report.metrics(c, "2026-12-01", "2026-12-31", cohort_start="2026-12-02",
                           since="2026-12-08")
        self.assertEqual(m["relay"]["new_hubs"], 2)
        # since after the cutoff: since is the floor.
        m = report.metrics(c, "2026-12-01", "2026-12-31", since="2026-12-23")
        self.assertEqual(m["window"]["start"], "2026-12-23")
        self.assertEqual(m["relay"]["new_hubs"], 1)
        self.assertEqual(m["relay"]["retention"]["all"]["d1"]["eligible"], 1)
        # Clearing the cutoff restores the old cohorts (first relay day still left out).
        db.clear_reset(c)
        c.commit()
        m = report.metrics(c, "2026-12-01", "2026-12-31")
        self.assertEqual(m["relay"]["new_hubs"], 4)
        self.assertEqual(m["relay"]["retention"]["excluded_initial_day"], "2026-12-01")

    def test_before_is_bounded_and_clear_recovers(self):
        c = self.conn()
        self.seed_two_days(c)
        c.close()
        rows = lambda: table_rows(db.open_memory_copy(self.dbpath))  # noqa: E731
        want = rows()
        for argv in ([], ["--before", "2026-12-08", "--clear"]):
            code, _o, err = run_cli(["archive-and-reset", "--db", self.dbpath, "--no-r2"] + argv,
                                    make_ctx())
            self.assertEqual(code, 1, argv)
            self.assertIn("either --before", err)
        # Today is 2026-12-09 (UTC): tomorrow is the latest cutoff without --force.
        code, _o, err = run_cli(["archive-and-reset", "--db", self.dbpath, "--no-r2",
                                 "--before", "2026-12-11"], make_ctx())
        self.assertEqual(code, 1)
        self.assertIn("--force", err)
        code, _o, err = run_cli(["archive-and-reset", "--db", self.dbpath, "--no-r2",
                                 "--before", "2027-12-20", "--dry-run"], make_ctx())
        self.assertEqual(code, 1)
        self.assertEqual(rows(), want)
        code, out, err = run_cli(["archive-and-reset", "--db", self.dbpath, "--no-r2",
                                  "--before", "2026-12-11", "--force"], make_ctx())
        self.assertEqual(code, 0, err)
        c = self.conn()
        self.assertEqual(db.reset_before(c), "2026-12-11")
        c.close()
        # --clear: the dry run changes nothing; then the cutoff is gone and stays gone.
        code, out, _e = run_cli(["archive-and-reset", "--db", self.dbpath, "--no-r2", "--clear",
                                 "--dry-run"], make_ctx())
        self.assertEqual((code, json.loads(out)["reset_before"]), (0, "2026-12-11"))
        c = self.conn()
        self.assertEqual(db.reset_before(c), "2026-12-11")
        c.close()
        code, out, _e = run_cli(["archive-and-reset", "--db", self.dbpath, "--no-r2", "--clear"],
                                make_ctx())
        self.assertEqual((code, json.loads(out)["reset_before"]), (0, "2026-12-11"))
        c = self.conn()
        self.assertIsNone(db.reset_before(c))
        self.assertEqual(db.enforce_reset(c), {})
        # A lower cutoff can now be set again.
        self.assertEqual(db.prune_before(c, "2026-12-08")["wae_site_daily"], 0)
        self.assertEqual(db.reset_before(c), "2026-12-08")
        self.assertEqual(db.clear_reset(c), "2026-12-08")
        self.assertIsNone(db.clear_reset(c))                   # clearing twice is harmless

    def test_clear_also_clears_the_manifest(self):
        fake = FakeR2()
        c = self.conn()
        self.seed_two_days(c)
        c.close()
        ctx = make_ctx(fake, env=R2_ENV)
        self.assertEqual(run_cli(["archive-and-reset", "--db", self.dbpath, "--before",
                                  "2026-12-08"], ctx)[0], 0)
        self.assertEqual(json.loads(fake.objects[r2.MANIFEST_KEY][0])["reset_before"],
                         "2026-12-08")
        code, out, err = run_cli(["archive-and-reset", "--db", self.dbpath, "--clear"], ctx)
        self.assertEqual(code, 0, err)
        self.assertEqual(json.loads(out)["manifest"], {"reset_before": "2026-12-08"})
        manifest = json.loads(fake.objects[r2.MANIFEST_KEY][0])
        self.assertNotIn("reset_before", manifest)
        self.assertIn("pre_launch", manifest["sqlite"])            # the archive is kept
        c = self.conn()
        self.assertIsNone(db.reset_before(c))
        c.close()
        # R2 refusing: the local cutoff is left alone (rerun once R2 answers).
        self.assertEqual(run_cli(["archive-and-reset", "--db", self.dbpath, "--before",
                                  "2026-12-08", "--no-r2"], ctx)[0], 0)
        code, _o, err = run_cli(["archive-and-reset", "--db", self.dbpath, "--clear"],
                                make_ctx())
        self.assertEqual(code, 1)
        c = self.conn()
        self.assertEqual(db.reset_before(c), "2026-12-08")

    def test_reset_refreshes_latest_and_restores_keep_the_cutoff(self):
        fake = FakeR2()
        c = self.conn()
        self.seed_two_days(c)
        ctx = make_ctx(fake, env=R2_ENV)
        r2.archive_run(ctx, c, NOW.date(), "2026-11-25", "run1")     # latest: unpruned
        # A manifest cutoff alone (no local prune, latest not refreshed): a restore of the
        # old backup applies it.
        r2.archive_pre_launch(ctx, c, "2026-12-08")
        c.close()
        target = os.path.join(self.tmp.name, "restored.sqlite3")
        out = r2.sync_from_r2(ctx, target)
        self.assertEqual(out["reset_before"], "2026-12-08")
        rc = db.open_db(target)
        assert_pruned(self, rc, "2026-12-08")
        self.assertEqual(db.reset_before(rc), "2026-12-08")
        self.assertGreater(rc.execute("SELECT COUNT(*) FROM wae_site_daily").fetchone()[0], 0)
        rc.close()
        for suffix in ("-wal", "-shm"):
            self.assertFalse(any(n.startswith(".pill-growth-restore-") and n.endswith(suffix)
                                 for n in os.listdir(self.tmp.name)))
        # archive-and-reset uploads the pruned store as growth-latest right away.
        code, out, err = run_cli(["archive-and-reset", "--db", self.dbpath, "--before",
                                  "2026-12-08"], ctx)
        self.assertEqual(code, 0, err)
        latest = json.loads(out)["latest"]
        self.assertEqual(latest["key"], r2.LATEST_SQLITE_KEY)
        body, sha = fake.objects[r2.LATEST_SQLITE_KEY]
        self.assertEqual(json.loads(fake.objects[r2.MANIFEST_KEY][0])["sqlite"]["latest"]
                         ["sha256"], sha)
        path = os.path.join(self.tmp.name, "latest.sqlite3")
        with open(path, "wb") as f:
            f.write(gzip.decompress(body))
        lc = sqlite3.connect(path)
        assert_pruned(self, lc, "2026-12-08")
        lc.close()

    def test_live_report_keeps_the_cutoff_and_clamps_the_median(self):
        c = self.conn()
        db.prune_before(c, "2026-12-08")
        c.commit()
        c.close()
        log = []
        ctx = make_ctx(wae_http(lambda sql: wae_answer(sql, "2026-12-07"), log),
                       env=dict(WAE_ENV, PILL_GROWTH_SINCE="2026-12-06"))
        code, out, err = run_cli(["report", "--db", self.dbpath, "--days", "7", "--wae-days",
                                  "3", "--format", "json"], ctx)
        self.assertEqual(code, 0, err)
        m = json.loads(out)
        self.assertEqual(m["live"]["wae"], "live")
        # WAE answered for 12-07, before the cutoff: kept out of the live report too.
        self.assertEqual(m["website"]["pageviews"], 0)
        median = [q for q in log if "quantileWeighted" in q]
        self.assertEqual(len(median), 1)
        # N1: the median starts at the later of the launch day (12-06) and the cutoff (12-08).
        self.assertIn("timestamp >= toDateTime('2026-12-08 00:00:00')", median[0])

    def test_live_median_floors_at_the_cutoff_without_since(self):
        c = self.conn()
        db.prune_before(c, "2026-12-08")
        c.commit()
        c.close()
        log = []
        ctx = make_ctx(wae_http(lambda sql: wae_answer(sql, "2026-12-07"), log), env=WAE_ENV)
        code, out, err = run_cli(["report", "--db", self.dbpath, "--days", "7", "--wae-days",
                                  "3", "--format", "json"], ctx)
        self.assertEqual(code, 0, err)
        self.assertEqual(json.loads(out)["live"]["wae"], "live")
        median = [q for q in log if "quantileWeighted" in q]
        self.assertEqual(len(median), 1)
        self.assertIn("timestamp >= toDateTime('2026-12-08 00:00:00')", median[0])


# --- relay channel (schema v2) & what makes a remote hub active ---------------------------

HUB_S, HUB_U, HUB_R, HUB_QA, HUB_DEV, HUB_INT, HUB_MIX = (
    f"{c * 16}" for c in "56789ab")
HOUR_MS = 3600 * 1000

# (event, hub, channel, intensity, duration_ms, active_clients, time): one UTC day of relay
# events, 2026-12-08 unless the time names another.
RELAY_RAW = (
    ("hub_heartbeat", HUB_S, "stable", "light", 0, 2, "10:00:00"),
    ("hub_heartbeat", HUB_R, "", "light", 0, 1, "10:00:00"),          # before it upgraded...
    ("hub_heartbeat", HUB_R, "redpill", "light", 0, 1, "11:00:00"),   # ...and after
    ("hub_online", HUB_QA, "", "", 0, 0, "10:00:00"),
    ("hub_offline", HUB_QA, "", "idle", 2 * HOUR_MS, 0, "12:00:00"),  # kept QA sandbox
    ("hub_heartbeat", HUB_DEV, "dev", "light", 0, 1, "10:00:00"),
    ("hub_heartbeat", HUB_INT, "internal", "light", 0, 1, "10:00:00"),
    ("hub_heartbeat", HUB_MIX, "dev", "light", 0, 1, "10:00:00"),
    ("hub_heartbeat", HUB_MIX, "stable", "light", 0, 1, "10:00:00"),
    ("tunnel_open", HUB_S, "stable", "", 0, 1, "10:00:00"),
    ("tunnel_open", HUB_DEV, "dev", "", 0, 1, "10:00:00"),
)


def relay_answer(raw=RELAY_RAW, day="2026-12-08"):
    """A fake WAE that runs the relay SQL as written over `raw`, in SQLite; every other
    dataset answers as wae_answer."""
    mem = sqlite3.connect(":memory:")
    mem.row_factory = sqlite3.Row
    mem.create_function("toDateTime", 1, lambda s: s)
    mem.create_function("toUnixTimestamp", 1, lambda s: int(
        dt.datetime.fromisoformat(s).replace(tzinfo=dt.timezone.utc).timestamp()))
    mem.execute("CREATE TABLE pill_relay_analytics (timestamp, blob1, blob2, blob3, blob4, "
                "blob5, double1, double2, _sample_interval)")
    mem.executemany("INSERT INTO pill_relay_analytics VALUES (?, ?, ?, ?, 'US', ?, ?, ?, 1)", [
        (at if " " in at else f"{day} {at}", ev, hub, bucket, ch, dur, ac)
        for ev, hub, ch, bucket, dur, ac, at in raw])

    def answer(sql):
        if "FROM pill_relay_analytics" not in sql:
            return wae_answer(sql, day)
        return [{k: str(r[k]) for k in r.keys()} for r in mem.execute(sql)]
    return answer


V1_RELAY_DDL = {
    "wae_relay_daily": (
        "CREATE TABLE IF NOT EXISTS wae_relay_daily (day TEXT NOT NULL, event TEXT NOT NULL, "
        "intensity_bucket TEXT NOT NULL, country TEXT NOT NULL, events_count REAL, "
        "unique_hubs INTEGER, avg_active_clients REAL, avg_duration_ms REAL, "
        "PRIMARY KEY (day, event, intensity_bucket, country))"),
    "relay_cohorts": (
        "CREATE TABLE IF NOT EXISTS relay_cohorts (hub_cohort_hash TEXT NOT NULL, "
        "first_seen_day TEXT, PRIMARY KEY (hub_cohort_hash))"),
    "relay_active_days": (
        "CREATE TABLE IF NOT EXISTS relay_active_days (day TEXT NOT NULL, "
        "hub_cohort_hash TEXT NOT NULL, PRIMARY KEY (day, hub_cohort_hash))"),
}


def make_v1_store(path):
    """A populated store exactly as schema v1 left it (the live collector's shape)."""
    os.makedirs(os.path.dirname(path), mode=0o700, exist_ok=True)
    c = sqlite3.connect(path)
    c.execute("PRAGMA journal_mode=WAL")
    for stmt in db.MIGRATIONS[1]:
        if stmt.startswith("CREATE TABLE IF NOT EXISTS "):
            name = stmt.split()[5]
            if name in LATER_TABLES:
                continue
            stmt = V1_RELAY_DDL.get(name, stmt)
        c.execute(stmt)
    for t, ddl in V1_RELAY_DDL.items():
        cols = [r[1] for r in c.execute(f"PRAGMA table_info({t})")]
        assert "channel" not in cols, (t, ddl)
    c.executemany("INSERT INTO wae_relay_daily VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [
        ("2026-12-01", "hub_heartbeat", "light", "US", 40.0, 3, 2.0, 0.0),
        ("2026-12-01", "tunnel_open", "", "US", 9.0, 2, 0.0, 0.0),
        ("2026-12-02", "hub_offline", "", "DE", 1.0, 1, 0.0, 7200000.0)])
    c.executemany("INSERT INTO relay_active_days VALUES (?, ?)", [
        ("2026-12-01", HUB_S), ("2026-12-02", HUB_S), ("2026-12-01", HUB_U)])
    c.executemany("INSERT INTO relay_cohorts VALUES (?, ?)", [
        (HUB_S, "2026-12-01"), (HUB_U, "2026-12-01"), (HUB_R, "2026-11-01")])
    c.execute("INSERT INTO meta VALUES ('star_salt', 'abc')")
    c.execute("INSERT INTO gh_repo_daily (day, repo, stars) VALUES ('2026-12-01', 'o/r', 3)")
    c.execute("PRAGMA user_version = 1")
    c.commit()
    c.close()


def make_v2_store(path):
    """The same store as the v2 tool left it: migrated once, without v3's tables."""
    make_v1_store(path)
    with mock.patch.object(db, "SCHEMA_VERSION", 2):
        c = db.open_db(path)
    db.upsert(c, "search_daily", {"day": "2026-12-01", "engine": "gsc", "query": "*", "clicks": 4,
                                  "impressions": 90, "ctr": 4 / 90, "position": 8.5})
    c.commit()
    have = {r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
    assert not have & set(LATER_TABLES) and c.execute("PRAGMA user_version").fetchone()[0] == 2
    c.close()


class TestRelayChannel(TmpDir):
    """What makes a remote hub active, the relay channel (blob5) and scope=public."""

    def sync(self, c, raw=RELAY_RAW):
        ctx = make_ctx(wae_http(relay_answer(raw)), env=WAE_ENV)
        try:
            return wae.sync_rollups(c, wae.from_env(ctx), NOW.date(), days=3)
        finally:
            c.commit()

    def active(self, *raw):
        """The hubs a day of these events leaves active, after a sync into a fresh store."""
        c = db.open_db(os.path.join(self.tmp.name, f"active-{len(os.listdir(self.tmp.name))}"))
        self.addCleanup(c.close)
        self.assertEqual(self.sync(c, raw)["relay"]["status"], "ok")
        return {(d, h): ch for d, h, ch in c.execute(
            "SELECT day, hub_cohort_hash, channel FROM relay_active_days")}

    def test_idle_offline_hub_and_ignored_channels_never_active(self):
        c = self.conn()
        out = self.sync(c)
        self.assertEqual(out["relay"]["status"], "ok")
        active = dict(c.execute("SELECT hub_cohort_hash, channel FROM relay_active_days "
                                "WHERE day = '2026-12-08'"))
        # The QA hub sat connected for 2h with no traffic: not active. Hubs only on
        # dev/internal are not either; a hub on dev and stable counts as stable.
        self.assertEqual(active, {HUB_S: "stable", HUB_R: "redpill", HUB_MIX: "stable"})
        self.assertEqual(out["relay"]["relay_pairs"], 3)
        cohorts = dict(c.execute("SELECT hub_cohort_hash, channel FROM relay_cohorts"))
        self.assertEqual(cohorts, active)
        # Every raw event is still rolled up, by channel, for diagnostics.
        raw = {(r[0], r[1]): r[2] for r in c.execute(
            "SELECT event, channel, events_count FROM wae_relay_daily")}
        self.assertEqual(raw[("hub_offline", "")], 1)
        self.assertEqual(raw[("hub_heartbeat", "dev")], 2)
        self.assertEqual(raw[("hub_heartbeat", "internal")], 1)
        self.assertEqual(raw[("tunnel_open", "stable")], 1)
        # Re-rolling is idempotent.
        self.sync(c)
        self.assertEqual(c.execute("SELECT COUNT(*) FROM relay_active_days").fetchone()[0], 3)

    def test_a_tunnel_makes_a_hub_active_without_a_heartbeat(self):
        # Used for its first few minutes, then nothing woke the relay's object until the hub
        # went offline two hours later: no heartbeat was ever written.
        D = "2026-12-08"
        online = ("hub_online", HUB_U, "stable", "", 0, 0, "10:00:00")
        tunnels = tuple(("tunnel_open", HUB_U, "stable", "", 0, 1, f"10:{m}:00")
                        for m in ("01", "03", "08"))
        offline = ("hub_offline", HUB_U, "stable", "moderate", 2 * HOUR_MS, 0, "12:00:00")
        self.assertEqual(self.active(online, *tunnels, offline), {(D, HUB_U): "stable"})
        self.assertEqual(self.active(online, *tunnels), {(D, HUB_U): "stable"})   # still on
        self.assertEqual(self.active(online), {})
        self.assertEqual(self.active(*(t[:2] + ("dev",) + t[3:] for t in tunnels),
                                     *(t[:1] + (HUB_INT, "internal") + t[3:] for t in tunnels),
                                     *(t[:1] + ("",) + t[2:] for t in tunnels)), {})

    def test_a_disconnect_counts_only_with_traffic(self):
        def off(bucket, ch="stable", dur=2 * HOUR_MS):
            return self.active(("hub_offline", HUB_U, ch, bucket, dur, 0, "12:00:00"))
        for bucket in ("light", "moderate", "heavy"):
            self.assertEqual(off(bucket), {("2026-12-08", HUB_U): "stable"}, bucket)
            for ch in ("dev", "internal"):
                self.assertEqual(off(bucket, ch), {}, (bucket, ch))
        for bucket in ("idle", ""):
            for dur in (30 * 1000, 2 * HOUR_MS):    # an ephemeral burst, a kept QA sandbox
                self.assertEqual(off(bucket, dur=dur), {}, (bucket, dur))

    def test_a_disconnect_never_counts_traffic_of_the_day_before(self):
        # Used on the 7th, shut down on the 8th. What the disconnect reports is all since the
        # last heartbeat (none here), so only the tunnel's own day was active: no D1 return.
        used = ("tunnel_open", HUB_U, "stable", "", 0, 1, "2026-12-07 20:00:00")
        off = ("hub_offline", HUB_U, "stable", "moderate", 13 * HOUR_MS, 0)
        self.assertEqual(self.active(used, off + ("2026-12-08 09:00:00",)),
                         {("2026-12-07", HUB_U): "stable"})
        # A session begun at midnight or later is that day's.
        self.assertEqual(self.active(off + ("2026-12-08 13:00:00",)),
                         {("2026-12-08", HUB_U): "stable"})

    def test_resync_adds_a_hub_the_heartbeat_rule_missed(self):
        c = self.conn()
        db.replace_relay_day(c, "2026-12-08", [(HUB_S, "stable")])     # as stored before
        db.recompute_relay_cohorts(c)
        c.commit()
        raw = RELAY_RAW + (("tunnel_open", HUB_U, "stable", "", 0, 1, "2026-12-07 20:00:00"),
                           ("tunnel_open", HUB_U, "stable", "", 0, 1, "10:00:00"))
        for _ in range(2):                                             # and is idempotent
            self.assertEqual(self.sync(c, raw)["relay"]["relay_pairs"], 5)
            self.assertEqual(dict(c.execute("SELECT hub_cohort_hash, first_seen_day FROM "
                                            "relay_cohorts")),
                             {HUB_S: "2026-12-08", HUB_R: "2026-12-08", HUB_MIX: "2026-12-08",
                              HUB_U: "2026-12-07"})
            m = report.metrics(c, "2026-12-07", "2026-12-08", "public",
                               cohort_start="2026-12-01")["relay"]
            self.assertEqual((m["hubs_dau"], m["hubs_mau"], m["new_hubs"]), (3, 3, 3))
            self.assertEqual(m["retention"]["all"]["d1"]["retained"], 1)

    def test_our_own_hubs_count_nowhere(self):
        # A QA build that reports as a release: same channel, tunnels and heartbeats as a user's.
        raw = RELAY_RAW + (("tunnel_open", HUB_U, "stable", "", 0, 1, "10:00:00"),
                           ("tunnel_open", HUB_U, "stable", "", 0, 1, "10:05:00"),
                           ("hub_heartbeat", HUB_U, "stable", "heavy", 0, 3, "10:20:00"))
        c = self.conn()

        def relay():
            self.sync(c, raw)
            m = report.metrics(c, "2026-12-08", "2026-12-08", "public",
                               cohort_start="2026-12-01")["relay"]
            return (m["hubs_mau"], m["new_hubs"], m["retention"]["all"]["size"],
                    m["tunnels_opened"], [x["bucket"] for x in m["intensity"]])
        self.assertEqual(relay(), (3, 3, 3, 3, ["light", "heavy"]))
        with c:
            self.assertEqual(db.set_own_hubs(c, [HUB_U]), 1)
        # Out of the hub counts at once, out of the event totals once the day is re-rolled.
        self.assertEqual({r[0] for t in ("relay_active_days", "relay_cohorts") for r in c.execute(
            f"SELECT hub_cohort_hash FROM {t}")}, {HUB_S, HUB_R, HUB_MIX})
        for _ in range(2):
            self.assertEqual(relay(), (2, 2, 2, 1, ["light"]))
        with c:                                        # taken off the list, it counts again
            db.set_own_hubs(c, [])
        self.assertEqual(relay(), (3, 3, 3, 3, ["light", "heavy"]))

    def test_own_hubs_are_cohort_hashes_only(self):
        c = self.conn()
        with c:
            db.set_own_hubs(c, [HUB_U])
        for bad in ("abc123", HUB_INT.upper(), HUB_U + "\n", "x' OR 1=1 --", "", None, 7):
            with self.assertRaises(net.GrowthError):
                db.set_own_hubs(c, [HUB_S, bad])
        self.assertEqual(db.own_hubs(c), [HUB_U])
        self.assertNotIn("NOT IN ()", wae.relay_pairs_sql("2026-12-08"))
        for sql in (wae.relay_pairs_sql, wae.relay_rollup_sql):
            self.assertIn(f" AND blob2 NOT IN ('{HUB_U}') GROUP BY",
                          sql("2026-12-08", own=[HUB_U]))

    def test_own_hubs_command(self):
        def run(*argv):
            return run_cli(["own-hubs", "--db", self.dbpath, *argv], make_ctx())
        self.assertEqual(run()[0], 1)                            # no store yet: made by no typo
        self.assertFalse(os.path.exists(self.dbpath))
        c = self.conn()
        db.record_relay_activity(c, [("2026-12-08", HUB_U, "stable"), ("2026-12-08", HUB_S)])
        c.commit()
        self.assertEqual(json.loads(run()[1]), {"own_hubs": []})
        self.assertEqual(json.loads(run("--add", HUB_U, HUB_QA)[1]),
                         {"own_hubs": sorted([HUB_U, HUB_QA]), "active_days_dropped": 1})
        self.assertEqual(json.loads(run("--remove", HUB_QA)[1])["own_hubs"], [HUB_U])
        self.assertEqual(run("--add", "nope")[0], 1)
        self.assertEqual(json.loads(run()[1]), {"own_hubs": [HUB_U]})
        self.assertEqual([r[0] for r in c.execute("SELECT hub_cohort_hash FROM relay_cohorts")],
                         [HUB_S])

    def test_a_rebuild_leaves_our_own_hubs_out(self):
        fake, c = FakeR2(), self.conn()
        ctx = make_ctx(fake, env=R2_ENV)
        db.record_relay_activity(c, [("2026-12-08", HUB_U, "stable"), ("2026-12-08", HUB_S)])
        c.commit()
        r2.archive_run(ctx, c, dt.date(2026, 12, 8), "2026-11-24", "run1")  # it still counted
        with c:
            db.set_own_hubs(c, [HUB_U])
        r2.archive_run(ctx, c, NOW.date(), "2026-12-09", "run2")
        self.assertEqual(json.loads(fake.objects[r2.MANIFEST_KEY][0])["own_hubs"], [HUB_U])
        for name, restore in (("rebuilt", r2.rebuild_from_r2), ("synced", r2.sync_from_r2)):
            path = os.path.join(self.tmp.name, name + ".sqlite3")
            restore(ctx, path)
            rb = db.open_db(path)
            self.addCleanup(rb.close)
            self.assertEqual(db.own_hubs(rb), [HUB_U], name)
            for t in ("relay_active_days", "relay_cohorts"):
                self.assertEqual([r[0] for r in rb.execute(f"SELECT hub_cohort_hash FROM {t}")],
                                 [HUB_S], (name, t))
        # The list stays out of the daily bundles, and a new store does not empty it.
        for key, (body, _sha) in fake.objects.items():
            if key.endswith(".json.gz"):
                self.assertNotIn("own_hubs", gzip.decompress(body).decode(), key)
        new = db.open_db(os.path.join(self.tmp.name, "new.sqlite3"))
        self.addCleanup(new.close)
        r2.archive_run(ctx, new, NOW.date(), "2026-12-09", "run3")
        self.assertEqual(json.loads(fake.objects[r2.MANIFEST_KEY][0])["own_hubs"], [HUB_U])

    def test_resync_drops_a_qa_hub_counted_by_the_old_offline_rule(self):
        c = self.conn()
        # What the v1 rule stored for the kept QA sandbox (hub_offline after >= 15 min).
        db.replace_relay_day(c, "2026-12-08", [HUB_QA, HUB_S])
        db.recompute_relay_cohorts(c)
        c.commit()
        self.sync(c)
        hubs = {r[0] for r in c.execute("SELECT hub_cohort_hash FROM relay_active_days")}
        self.assertNotIn(HUB_QA, hubs)
        self.assertIsNone(c.execute("SELECT 1 FROM relay_cohorts WHERE hub_cohort_hash = ?",
                                    (HUB_QA,)).fetchone())
        m = report.metrics(c, "2026-12-08", "2026-12-08", "all", cohort_start="2026-12-01")
        self.assertEqual(m["relay"]["hubs_dau"], 3)

    def test_pick_channel_and_replace_relay_day_inputs(self):
        self.assertEqual(db.pick_channel(["", "stable", "redpill"]), "redpill")
        self.assertEqual(db.pick_channel(["redpill", ""]), "redpill")
        self.assertEqual(db.pick_channel(["", "stable"]), "stable")
        self.assertEqual(db.pick_channel(["", "beta"]), "beta")
        self.assertEqual(db.pick_channel(["beta", "stable"]), "stable")
        self.assertEqual(db.pick_channel([None, ""]), "")
        self.assertIsNone(db.pick_channel(["dev", "internal"]))
        self.assertIsNone(db.pick_channel([]))
        c = self.conn()
        db.replace_relay_day(c, "2026-12-01", [HUB_S, HUB_U])                 # bare (v1)
        db.replace_relay_day(c, "2026-12-02", [(HUB_S, "stable"), (HUB_U, ""),
                                               (HUB_U, "redpill"), (HUB_DEV, "dev")])
        db.replace_relay_day(c, "2026-12-03", [{"hub": HUB_S, "channel": "stable"},
                                               {"hub": HUB_U}, {"hub": "", "channel": "x"}])
        got = sorted(tuple(r) for r in c.execute(
            "SELECT day, hub_cohort_hash, channel FROM relay_active_days"))
        self.assertEqual(got, [("2026-12-01", HUB_S, ""), ("2026-12-01", HUB_U, ""),
                               ("2026-12-02", HUB_S, "stable"), ("2026-12-02", HUB_U, "redpill"),
                               ("2026-12-03", HUB_S, "stable"), ("2026-12-03", HUB_U, "")])
        # record_relay_activity: (day, hub) still works; a channel may be given.
        db.record_relay_activity(c, [("2026-12-04", HUB_R), ("2026-12-04", HUB_R, "redpill"),
                                     ("2026-12-04", HUB_R, ""), ("2026-12-04", HUB_DEV, "dev")])
        self.assertEqual(c.execute("SELECT channel FROM relay_active_days WHERE hub_cohort_hash "
                                   "= ?", (HUB_R,)).fetchall()[0][0], "redpill")
        self.assertIsNone(c.execute("SELECT 1 FROM relay_cohorts WHERE hub_cohort_hash = ?",
                                    (HUB_DEV,)).fetchone())

    def test_cohort_channel_rules(self):
        c = self.conn()
        db.replace_relay_day(c, "2026-12-01", [(HUB_S, ""), (HUB_U, ""), (HUB_R, "stable")])
        db.replace_relay_day(c, "2026-12-02", [(HUB_S, "stable"), (HUB_U, ""),
                                               (HUB_R, "redpill")])
        db.replace_relay_day(c, "2026-12-03", [(HUB_S, "beta"), (HUB_R, "stable")])
        db.recompute_relay_cohorts(c)
        got = {h: (f, ch) for h, f, ch in c.execute(
            "SELECT hub_cohort_hash, first_seen_day, channel FROM relay_cohorts")}
        self.assertEqual(got, {HUB_S: ("2026-12-01", "beta"),         # latest non-empty
                               HUB_U: ("2026-12-01", ""),
                               HUB_R: ("2026-12-01", "redpill")})     # redpill once: always
        # A kept pre-reset cohort keeps its channel, and redpill from it sticks.
        c.execute("UPDATE relay_cohorts SET channel = 'redpill' WHERE hub_cohort_hash = ?",
                  (HUB_U,))
        db.upsert(c, "relay_cohorts", {"hub_cohort_hash": HUB_QA, "first_seen_day": "2026-10-01",
                                       "channel": "stable"})
        c.execute("UPDATE relay_cohorts SET first_seen_day = '2026-10-01' WHERE "
                  "hub_cohort_hash = ?", (HUB_U,))
        db.meta_set(c, db.RESET_KEY, "2026-11-01")
        db.recompute_relay_cohorts(c)
        got = {h: (f, ch) for h, f, ch in c.execute(
            "SELECT hub_cohort_hash, first_seen_day, channel FROM relay_cohorts")}
        self.assertEqual(got[HUB_U], ("2026-10-01", "redpill"))
        self.assertEqual(got[HUB_QA], ("2026-10-01", "stable"))
        self.assertEqual(got[HUB_S], ("2026-12-01", "beta"))

    def test_v1_store_migrates_to_v2_keeping_every_row(self):
        make_v1_store(self.dbpath)
        # A read-only in-memory copy (the dashboard) migrates the copy, never the file.
        mem = db.open_memory_copy(self.dbpath)
        self.assertEqual(mem.execute("PRAGMA user_version").fetchone()[0], db.SCHEMA_VERSION)
        mem.close()
        raw = sqlite3.connect(self.dbpath)
        self.assertEqual(raw.execute("PRAGMA user_version").fetchone()[0], 1)
        raw.close()

        c = self.conn()
        self.assertEqual(c.execute("PRAGMA user_version").fetchone()[0], db.SCHEMA_VERSION)
        self.assertEqual(sorted(tuple(r) for r in c.execute(
            "SELECT day, event, intensity_bucket, country, channel, events_count, unique_hubs, "
            "avg_active_clients, avg_duration_ms FROM wae_relay_daily")), [
            ("2026-12-01", "hub_heartbeat", "light", "US", "", 40.0, 3, 2.0, 0.0),
            ("2026-12-01", "tunnel_open", "", "US", "", 9.0, 2, 0.0, 0.0),
            ("2026-12-02", "hub_offline", "", "DE", "", 1.0, 1, 0.0, 7200000.0)])
        self.assertEqual(sorted(tuple(r) for r in c.execute(
            "SELECT day, hub_cohort_hash, channel FROM relay_active_days")),
            [("2026-12-01", HUB_S, ""), ("2026-12-01", HUB_U, ""), ("2026-12-02", HUB_S, "")])
        self.assertEqual(sorted(tuple(r) for r in c.execute(
            "SELECT hub_cohort_hash, first_seen_day, channel FROM relay_cohorts")),
            sorted([(HUB_S, "2026-12-01", ""), (HUB_U, "2026-12-01", ""),
                    (HUB_R, "2026-11-01", "")]))
        self.assertEqual(db.meta_get(c, "star_salt"), "abc")
        self.assertEqual(c.execute("SELECT stars FROM gh_repo_daily").fetchone()[0], 3)
        # channel is in wae_relay_daily's key now, NOT NULL DEFAULT '' everywhere.
        info = {r[1]: r for r in c.execute("PRAGMA table_info(wae_relay_daily)")}
        self.assertEqual(info["channel"][5], 5)
        for t in ("wae_relay_daily", "relay_active_days", "relay_cohorts"):
            col = {r[1]: r for r in c.execute(f"PRAGMA table_info({t})")}["channel"]
            self.assertEqual((col[2], col[3], col[4]), ("TEXT", 1, "''"), t)
        db.upsert(c, "wae_relay_daily", {"day": "2026-12-01", "event": "tunnel_open",
                                         "intensity_bucket": "", "country": "US",
                                         "channel": "redpill", "events_count": 2})
        self.assertEqual(c.execute("SELECT COUNT(*) FROM wae_relay_daily WHERE day = "
                                   "'2026-12-01' AND event = 'tunnel_open'").fetchone()[0], 2)
        c.execute("INSERT INTO relay_active_days (day, hub_cohort_hash) VALUES ('2026-12-05', ?)",
                  (HUB_R,))
        self.assertEqual(c.execute("SELECT channel FROM relay_active_days WHERE day = "
                                   "'2026-12-05'").fetchone()[0], "")
        idx = {r[1] for r in c.execute("PRAGMA index_list(relay_active_days)")}
        self.assertIn("relay_active_hub", idx)
        self.assertIsNone(c.execute("SELECT 1 FROM sqlite_master WHERE name = "
                                    "'wae_relay_daily_v2'").fetchone())
        self.assertEqual(c.execute("PRAGMA integrity_check").fetchone()[0], "ok")
        # Idempotent: the migration step and a second open change nothing.
        before = table_rows(c)
        with c:
            db._v2_relay_channel(c)
        db.migrate(c)
        self.assertEqual(table_rows(c), before)
        # The stored v1 history is still reported.
        m = report.metrics(c, "2026-12-01", "2026-12-02", "all", cohort_start="2026-11-01")
        self.assertEqual((m["relay"]["hubs_wau"], m["relay"]["tunnels_opened"]), (2, 11))

    def test_failed_migration_leaves_the_v1_store_whole(self):
        make_v1_store(self.dbpath)

        def boom(conn):
            raise sqlite3.OperationalError("disk I/O error")
        with mock.patch.dict(db.MIGRATIONS, {2: [db._v2_relay_channel, boom]}):
            with self.assertRaises(net.GrowthError):
                db.open_db(self.dbpath)
        raw = sqlite3.connect(self.dbpath)
        self.assertEqual(raw.execute("PRAGMA user_version").fetchone()[0], 1)
        self.assertNotIn("channel", [r[1] for r in raw.execute(
            "PRAGMA table_info(wae_relay_daily)")])
        self.assertEqual(raw.execute("SELECT COUNT(*) FROM wae_relay_daily").fetchone()[0], 3)
        # DDL ran inside the version's transaction too: no half-built table is left behind.
        self.assertIsNone(raw.execute("SELECT 1 FROM sqlite_master WHERE name = "
                                      "'wae_relay_daily_v2'").fetchone())
        raw.close()
        c = self.conn()
        self.assertEqual(c.execute("SELECT COUNT(*) FROM wae_relay_daily").fetchone()[0], 3)
        self.assertEqual(c.execute("PRAGMA user_version").fetchone()[0], db.SCHEMA_VERSION)

    def test_fresh_store_has_relay_channels(self):
        c = self.conn()
        for t in ("wae_relay_daily", "relay_active_days", "relay_cohorts"):
            self.assertIn("channel", [r[1] for r in c.execute(f"PRAGMA table_info({t})")], t)

    def test_bundles_carry_channel_and_replay_v1_bundles(self):
        c = self.conn()
        db.replace_relay_day(c, "2026-12-01", [(HUB_S, "stable"), (HUB_R, "")])
        db.replace_relay_day(c, "2026-12-02", [(HUB_R, "redpill")])
        db.upsert(c, "wae_relay_daily", {"day": "2026-12-01", "event": "tunnel_open",
                                         "intensity_bucket": "", "country": "US",
                                         "channel": "stable", "events_count": 4})
        db.recompute_relay_cohorts(c)
        c.commit()
        b = json.loads(json.dumps(db.export_bundle(c, "2026-12-02", "2026-12-02")))
        self.assertEqual(b["schema_version"], db.SCHEMA_VERSION)
        self.assertEqual(b["tables"]["relay_cohorts"]["rows"], [[HUB_R, "2026-12-01", "redpill"]])
        full = json.loads(json.dumps(db.export_bundle(c, "2026-12-01", "2026-12-02")))
        c2 = db.open_db(os.path.join(self.tmp.name, "two.sqlite3"))
        self.addCleanup(c2.close)
        db.apply_bundle(c2, full)
        self.assertEqual(table_rows(c2)["relay_cohorts"], table_rows(c)["relay_cohorts"])
        self.assertEqual(table_rows(c2)["relay_active_days"], table_rows(c)["relay_active_days"])
        self.assertEqual(table_rows(c2)["wae_relay_daily"], table_rows(c)["wae_relay_daily"])
        # A v1 bundle (no channel anywhere) replays as '' and never downgrades redpill.
        v1 = {"format": db.BUNDLE_FORMAT, "schema_version": 1, "tables": {
            "wae_relay_daily": {"columns": ["day", "event", "intensity_bucket", "country",
                                            "events_count", "unique_hubs",
                                            "avg_active_clients", "avg_duration_ms"],
                                "rows": [["2026-11-30", "tunnel_open", "", "US", 3, 1, 0, 0]]},
            "relay_active_days": {"columns": ["day", "hub_cohort_hash"],
                                  "rows": [["2026-11-30", HUB_R], ["2026-11-30", HUB_U]]},
            "relay_cohorts": {"columns": ["hub_cohort_hash", "first_seen_day"],
                              "rows": [[HUB_R, "2026-11-30"], [HUB_U, "2026-11-30"]]}}}
        db.apply_bundle(c2, v1)
        self.assertEqual(c2.execute("SELECT channel FROM wae_relay_daily WHERE day = "
                                    "'2026-11-30'").fetchone()[0], "")
        got = {h: (f, ch) for h, f, ch in c2.execute(
            "SELECT hub_cohort_hash, first_seen_day, channel FROM relay_cohorts")}
        self.assertEqual(got[HUB_R], ("2026-11-30", "redpill"))
        self.assertEqual(got[HUB_U], ("2026-11-30", ""))

    # --- scope ---------------------------------------------------------------------------

    def scoped_store(self, with_redpill_day=True):
        """S stable; U untagged; R untagged for days, then 'redpill' after it upgrades; a dev
        hub that is never stored. R is also the first hub of all relay data."""
        c = self.conn()
        days = {"2026-11-30": [(HUB_R, "")],
                "2026-12-01": [(HUB_S, "stable"), (HUB_R, "")],
                "2026-12-02": [(HUB_S, "stable"), (HUB_U, ""), (HUB_R, "")],
                "2026-12-03": [(HUB_U, ""), (HUB_DEV, "dev")],
                "2026-12-08": [(HUB_S, "stable"), (HUB_U, "")]
                + ([(HUB_R, "redpill")] if with_redpill_day else [])}
        for d, hubs in days.items():
            db.replace_relay_day(c, d, hubs)
        db.recompute_relay_cohorts(c)
        ev = {"intensity_bucket": "", "country": "US", "avg_active_clients": 0,
              "avg_duration_ms": 0}
        for ch, n in (("stable", 5), ("", 2), ("redpill", 3), ("dev", 100), ("internal", 50)):
            db.upsert(c, "wae_relay_daily", dict(ev, day="2026-12-08", event="tunnel_open",
                                                 channel=ch, events_count=n, unique_hubs=1))
            db.upsert(c, "wae_relay_daily", dict(ev, day="2026-12-08", event="hub_heartbeat",
                                                 intensity_bucket="light", channel=ch,
                                                 events_count=n, unique_hubs=1))
        # Pair redirects are anonymous browser hops: never channel-tagged.
        db.upsert(c, "wae_relay_daily", dict(ev, day="2026-12-08", event="pair_redirect",
                                             channel="", events_count=20, unique_hubs=0))
        c.commit()
        return c

    def test_public_scope_drops_redpill_hubs_everywhere(self):
        c = self.scoped_store()
        W = ("2026-11-30", "2026-12-08")
        al = report.metrics(c, *W, "all", cohort_start="2026-11-30")["relay"], \
            report.metrics(c, *W, "all", cohort_start="2026-11-30")["series"]["hubs"]
        pu = report.metrics(c, *W, "public", cohort_start="2026-11-30")["relay"], \
            report.metrics(c, *W, "public", cohort_start="2026-11-30")["series"]["hubs"]
        (a, a_series), (p, p_series) = al, pu
        self.assertEqual((a["hubs_dau"], a["hubs_wau"], a["hubs_mau"]), (3, 3, 3))
        self.assertEqual((p["hubs_dau"], p["hubs_wau"], p["hubs_mau"]), (2, 2, 2))
        self.assertEqual((a["new_hubs"], p["new_hubs"]), (3, 2))
        self.assertEqual((a["hubs_dau_avg"], p["hubs_dau_avg"]), (1.1, 0.7))   # 10/9, 6/9
        # R's untagged days before it reported redpill leave the public series too.
        self.assertEqual([v for _d, v in a_series], [1, 2, 3, 1, 0, 0, 0, 0, 3])
        self.assertEqual([v for _d, v in p_series], [0, 1, 2, 1, 0, 0, 0, 0, 2])
        # Relay events: redpill out of public; dev/internal out of both.
        self.assertEqual((a["tunnels_opened"], p["tunnels_opened"]), (10, 7))
        self.assertEqual(([x["windows"] for x in a["intensity"]],
                          [x["windows"] for x in p["intensity"]]), ([10], [7]))
        ad1, pd1 = a["retention"]["all"]["d1"], p["retention"]["all"]["d1"]
        self.assertEqual((a["retention"]["all"]["size"], ad1["eligible"], ad1["retained"]),
                         (3, 3, 3))
        self.assertEqual((p["retention"]["all"]["size"], pd1["eligible"], pd1["retained"]),
                         (2, 2, 2))
        ad7, pd7 = a["retention"]["all"]["d7"], p["retention"]["all"]["d7"]
        self.assertEqual((ad7["eligible"], ad7["retained"]), (2, 1))   # R (no), S (yes)
        self.assertEqual((pd7["eligible"], pd7["retained"]), (1, 1))   # S
        self.assertNotIn("redpill", json.dumps(p))

    def test_pair_to_tunnel_only_in_all_scope(self):
        c = self.scoped_store()
        W = ("2026-11-30", "2026-12-08")
        a = report.metrics(c, *W, "all", cohort_start="2026-11-30")["relay"]
        p = report.metrics(c, *W, "public", cohort_start="2026-11-30")["relay"]
        self.assertEqual((a["tunnels_opened"], a["pair_redirects"]), (10, 20))
        self.assertEqual(a["pair_to_tunnel"], 0.5)
        # Channel-filtered tunnels over unattributed redirects would mix bases: no ratio.
        self.assertEqual((p["tunnels_opened"], p["pair_redirects"]), (7, 20))
        self.assertIsNone(p["pair_to_tunnel"])
        def pair_cell(scope):
            lines = report.render_md(report.build(c, NOW.date(), 10, scope,
                                                  cohort_start="2026-11-30")).splitlines()
            i = next(n for n, ln in enumerate(lines) if "Tunnels per pair" in ln)
            head = [x.strip() for x in lines[i].strip("|").split("|")]
            row = [x.strip() for x in lines[i + 2].strip("|").split("|")]
            return row[head.index("Tunnels per pair")]
        self.assertEqual(pair_cell("public"), "n/a")
        self.assertEqual(pair_cell("all"), "0.5×")
        self.assertEqual(report.fmt(789 / 10, "x"), "78.9×")    # a multiple, never 7,890.0%
        data = investor.build(c, *W, "public", cohort_start="2026-11-30")
        for fmt in ("md", "csv", "html", "json"):
            investor.render(data, fmt)          # assert_clean passes, None renders

    def test_untagged_hub_leaves_public_once_it_reports_redpill(self):
        c = self.scoped_store(with_redpill_day=False)
        W = ("2026-11-30", "2026-12-07")
        before = report.metrics(c, *W, "public", cohort_start="2026-11-30")
        self.assertEqual((before["relay"]["hubs_mau"], before["relay"]["new_hubs"]), (3, 3))
        self.assertEqual(before["relay"]["retention"]["all"]["size"], 3)
        db.replace_relay_day(c, "2026-12-08", [(HUB_S, "stable"), (HUB_U, ""),
                                               (HUB_R, "redpill")])
        db.recompute_relay_cohorts(c)
        after = report.metrics(c, *W, "public", cohort_start="2026-11-30")
        self.assertEqual((after["relay"]["hubs_mau"], after["relay"]["new_hubs"]), (2, 2))
        self.assertEqual(after["relay"]["retention"]["all"]["size"], 2)
        self.assertEqual([v for _d, v in after["series"]["hubs"]], [0, 1, 2, 1, 0, 0, 0, 0])
        every = report.metrics(c, *W, "all", cohort_start="2026-11-30")
        self.assertEqual((every["relay"]["hubs_mau"], every["relay"]["new_hubs"]), (3, 3))

    def test_left_censored_day_is_the_first_day_of_all_relay_data(self):
        c = self.scoped_store()
        # R (redpill) is the only hub first seen on 2026-11-30. Public scope still leaves
        # that day out (not S's 2026-12-01), so S stays in the public cohorts.
        p = report.metrics(c, "2026-11-30", "2026-12-08", "public")["relay"]
        self.assertEqual(p["retention"]["excluded_initial_day"], "2026-11-30")
        self.assertEqual(p["retention"]["all"]["size"], 2)
        self.assertEqual(p["new_hubs"], 2)
        a = report.metrics(c, "2026-11-30", "2026-12-08", "all")["relay"]
        self.assertEqual(a["retention"]["excluded_initial_day"], "2026-11-30")
        self.assertEqual((a["retention"]["all"]["size"], a["new_hubs"]), (2, 2))
        plain = db.retention(c, "2026-12-08")
        self.assertEqual(plain["all"]["size"], 3)        # no exclude_channel: every hub
        self.assertEqual(db.retention(c, "2026-12-08", exclude_channel=("redpill",))["all"]
                         ["size"], 2)

    def test_relay_scope_channels(self):
        self.assertEqual(report.relay_excluded_channels("public"), ("redpill", "internal", "dev"))
        self.assertEqual(report.relay_excluded_channels("all"), ("internal", "dev"))
        with self.assertRaises(net.GrowthError):
            report.relay_excluded_channels("everyone")
        with self.assertRaises(net.GrowthError):
            report._sql_in(("a'b",))

    def test_public_investor_export_stays_clean(self):
        c = self.scoped_store()
        data = investor.build(c, "2026-11-30", "2026-12-08", "public",
                              cohort_start="2026-11-30")
        k = {x["key"]: x for x in data["kpis"]}
        self.assertEqual(k["remote_hubs"]["current"], 2)
        for fmt in ("md", "csv", "html", "json"):
            text = investor.render(data, fmt)
            self.assertNotIn("redpill", text.lower())


# --- homepage download intent (EXP-01) ---------------------------------------------------

def event(day, name, target="", who="a" * 16, path="/", medium="", os_="mac", viewport=None,
          sampled=1):
    """One stored site row, as the Worker writes it: its own rows have no viewport."""
    if viewport is None:
        viewport = "unknown" if name in ("download", "install_sh", "install_ps1") else "desktop"
    blobs = (name, path, target, "", "", medium, "", "US", os_, "dark", viewport, who)
    return (day + " 12:00:00", *blobs, 1, 0, sampled)


def sqlite_wae(events=(), fetches=()):
    """A fake WAE that runs the site and releases SQL as written over raw rows, in SQLite."""
    mem = sqlite3.connect(":memory:")
    mem.row_factory = sqlite3.Row
    mem.create_function("toDateTime", 1, lambda s: s)
    for table, blobs, rows in (("pill_site_analytics", 12, events),
                               ("pill_releases_analytics", 13, fetches)):
        mem.execute(f"CREATE TABLE {table} (timestamp, " + ", ".join(
            f"blob{i + 1}" for i in range(blobs)) + ", double1, double2, _sample_interval)")
        mem.executemany(f"INSERT INTO {table} VALUES ({', '.join('?' * (blobs + 4))})", rows)

    def answer(sql):
        if "FROM pill_relay_analytics" in sql:
            return []
        return [{k: None if r[k] is None else str(r[k]) for k in r.keys()}
                for r in mem.execute(re.sub(r"\bif\(", "iif(", sql))]
    return answer


class TestHomeIntent(TmpDir):
    D1, D2, D3 = "2026-12-06", "2026-12-07", "2026-12-08"       # NOW is 2026-12-09, 12:00

    def sync(self, events, days=4, now=NOW, c=None):
        c = c or self.conn()
        ctx = make_ctx(wae_http(sqlite_wae(events)), env=WAE_ENV, now=now)
        self.status = wae.sync_rollups(c, wae.from_env(ctx), now.date(), days=days)
        c.commit()
        return c

    def stored(self, c, day, segment="all"):
        r = c.execute("SELECT view_sessions, intent_sessions, either_sessions, complete FROM "
                      "wae_home_intent_daily WHERE day = ? AND segment = ?",
                      (day, segment)).fetchone()
        return None if r is None else tuple(r)

    def rates(self, c, start, end):
        return {s["segment"]: (s["visitor_days"], s["intent_visitor_days"], s["rate"])
                for s in report.home_intent(c, start, end)["segments"]}

    def put(self, c, start, days, p, i, u, segment="all", complete=1):
        """`days` stored days from `start`, each with the same three counts."""
        first = dt.date.fromisoformat(start)
        for n in range(days):
            db.upsert(c, "wae_home_intent_daily", {
                "day": (first + dt.timedelta(days=n)).isoformat(), "segment": segment,
                "view_sessions": p, "intent_sessions": i, "either_sessions": u,
                "complete": complete})
        c.commit()

    # What is counted ----------------------------------------------------------------------

    def test_the_three_counts_differ_in_one_clause(self):
        for split in wae.INTENT_SPLITS:
            sqls = [wae.home_intent_sql(self.D1, split, k) for k in wae.INTENT_SETS]
            stem = sqls[0].split(wae.INTENT_SETS["view_sessions"])[0]
            self.assertTrue(all(s.startswith(stem) for s in sqls))
            self.assertIn("COUNT(DISTINCT blob12) AS sessions", stem)
            self.assertIn("WHERE blob2 = '/' AND blob12 NOT IN ('', 'none') AND timestamp >= "
                          "toDateTime('2026-12-06 00:00:00') AND timestamp < "
                          "toDateTime('2026-12-07 00:00:00') AND ", stem)
        for bad in (("country", "view_sessions"), ("all", "clicks"), ("all' --", "view_sessions")):
            with self.assertRaises(net.GrowthError):
                wae.home_intent_sql(self.D1, *bad)
        with self.assertRaises(net.GrowthError):
            wae.home_intent_sql("2026-12-06' OR 1=1 --", "all", "view_sessions")

    def test_several_intents_of_one_visitor_are_one(self):
        d, a, b, x = self.D1, "a" * 16, "b" * 16, "c" * 16
        c = self.sync([
            event(d, "pageview", who=a), event(d, "pageview", who=a), event(d, "pageview", who=b),
            event(d, "pageview", who=x),
            # Everything at once: two files, a repeat and both commands.
            event(d, "download", "mac", a), event(d, "download", "mac", a),
            event(d, "download", "linux-arm64-deb", a), event(d, "copy", "hero:brew", a),
            event(d, "copy", "download:install_sh", a), event(d, "copy", "hero:install_sh", b)])
        self.assertEqual(self.stored(c, d), (3, 2, 3, 1))
        self.assertEqual(self.rates(c, d, d)["all"], (3, 2, 0.6667))
        self.assertEqual(self.status["home_intent"], {"days": 1, "truncated_days": [],
                                                      "status": "ok"})

    def test_an_intent_without_its_pageview_is_left_out(self):
        d = self.D1
        c = self.sync([event(d, "pageview", who="a" * 16), event(d, "download", "mac", "a" * 16),
                       event(d, "download", "mac", "b" * 16),            # its beacon was blocked
                       event(d, "pageview", who="c" * 16, path="/support/"),
                       event(d, "copy", "hero:brew", "c" * 16)])         # viewed another page
        self.assertEqual(self.stored(c, d), (1, 3, 3, 1))
        self.assertEqual(self.rates(c, d, d)["all"], (1, 1, 1.0))

    def test_unsalted_rows_are_nobody(self):
        d = self.D1
        c = self.sync([event(d, n, t, who) for who in ("none", "")
                       for n, t in (("pageview", ""), ("download", "mac"))]
                      + [event(d, "pageview", who="a" * 16)])
        self.assertEqual(self.stored(c, d), (1, 0, 1, 1))
        self.assertEqual(self.rates(c, d, d)["all"], (1, 0, 0.0))

    def test_every_file_and_named_command_counts_and_nothing_else(self):
        d, day = self.D1, []
        counted = [("download", t) for t in ("mac", *(f"linux-{a}-{f}" for a in ("x64", "arm64")
                                                      for f in ("deb", "rpm", "appimage")))]
        counted += [("copy", f"{s}:{k}") for s in ("hero", "download")
                    for k in ("brew", "install_sh")]
        self.assertEqual(len(counted), 11)
        left_out = [
            ("download", "linux"), ("outbound", "linux"), ("download", "releases"),
            ("outbound", "github"), ("outbound", "github.com/pill-tech/pill"),   # mirrors
            ("copy", "install_sh"), ("copy", "brew"), ("copy", "text"),          # by hand
            ("copy", "hero:download_link"), ("copy", "download:download_link"),
            ("copy", "hero:install_ps1"), ("click", "hero-mac:mac"),
            ("click", "dl:linux-x64-deb"), ("click", "hero:brew"),
            ("click", "cta:header-download"), ("click", "cta:hero-linux-options"),  # jumps
            ("handoff", "hero:shared"), ("handoff", "hero:copy-error"), ("email_link", "hero"),
            ("install_sh", "curl"), ("install_ps1", "powershell")]               # script fetches
        for i, (name, target) in enumerate(counted + left_out):
            who = f"{i:016x}"
            day += [event(d, "pageview", who=who), event(d, name, target, who)]
        # The right action on another page, or with no page named, is not the homepage's.
        day += [event(d, "download", "mac", "f" * 16, path=p) for p in ("/dl/mac", "/support/")]
        c = self.sync(day)
        self.assertEqual(self.stored(c, d), (32, 11, 32, 1))

    def test_a_visit_across_midnight_is_two_visitors(self):
        # The session hash is new each UTC day: the download is on a day with no pageview.
        c = self.sync([event(self.D1, "pageview", who="a" * 16),
                       event(self.D2, "download", "mac", "b" * 16),
                       event(self.D2, "pageview", who="c" * 16)])
        self.assertEqual((self.stored(c, self.D1), self.stored(c, self.D2)),
                         ((1, 0, 1, 1), (1, 1, 2, 1)))
        self.assertEqual(self.rates(c, self.D1, self.D2)["all"], (2, 0, 0.0))

    def test_segments_are_counted_afresh_and_never_add_up(self):
        d, a, b, m, p = self.D1, "a" * 16, "b" * 16, "c" * 16, "d" * 16
        c = self.sync([
            # One visitor, two tabs: an ad and a plain visit. In both channels, once in all.
            event(d, "pageview", who=a, medium="cpc"), event(d, "pageview", who=a),
            event(d, "download", "mac", a, medium="cpc"),
            event(d, "pageview", who=b, medium="paid_social", os_="linux"),
            event(d, "download", "linux-x64-deb", b, medium="paid_social", os_="linux"),
            event(d, "pageview", who=m, medium="social", os_="ios", viewport="phone"),
            event(d, "copy", "hero:brew", m, medium="social", os_="ios", viewport="phone"),
            # A phone's download has no viewport: its OS says what it was.
            event(d, "pageview", who=p, medium="campaign", os_="android", viewport="phone"),
            event(d, "download", "mac", p, medium="campaign", os_="android")])
        self.assertEqual(self.rates(c, d, d), {
            "all": (4, 4, 1.0), "channel:organic": (3, 2, 0.6667), "channel:paid": (2, 2, 1.0),
            "device:desktop": (2, 2, 1.0), "device:mobile": (2, 2, 1.0),
            "os:linux": (1, 1, 1.0), "os:mac": (1, 1, 1.0), "os:other": (2, 2, 1.0)})

    # Which days are counted ---------------------------------------------------------------

    def test_today_and_days_not_read_are_left_out_not_zero(self):
        today = NOW.date().isoformat()
        rows = [event(d, n, t) for d in (self.D1, self.D3, today)
                for n, t in (("pageview", ""), ("download", "mac"))]
        c = self.sync(rows)
        self.assertEqual(self.stored(c, today), (1, 1, 1, 0))
        self.assertIsNone(self.stored(c, self.D2))              # nothing stored at all that day
        hi = report.home_intent(c, self.D1, today)
        self.assertEqual((hi["days"], hi["missing_days"], hi["partial_days"]),
                         (2, [self.D2], [today]))
        self.assertEqual(self.rates(c, self.D1, today)["all"], (2, 2, 1.0))
        # Read again once it is over, with a visitor who came later: now it counts.
        self.sync(rows + [event(today, "pageview", who="e" * 16)], c=c,
                  now=NOW + dt.timedelta(days=1))
        self.assertEqual(self.stored(c, today), (2, 1, 2, 1))
        self.assertEqual(self.rates(c, self.D1, today)["all"], (4, 3, 0.75))

    def test_a_day_with_visits_elsewhere_only_is_a_known_zero(self):
        c = self.sync([event(self.D1, "pageview", path="/support/")])
        self.assertEqual(self.stored(c, self.D1), (0, 0, 0, 1))
        hi = report.home_intent(c, self.D1, self.D1)
        self.assertEqual((hi["days"], hi["segments"][0]["rate"]), (1, None))

    def test_counts_that_contradict_each_other_are_left_out(self):
        c = self.conn()
        self.put(c, "2026-12-01", 1, 10, 4, 12)
        self.put(c, "2026-12-02", 1, 10, 4, 9)          # fewer than saw the page
        self.put(c, "2026-12-03", 1, 10, 4, 15)         # more than both together
        hi = report.home_intent(c, "2026-12-01", "2026-12-03")["segments"][0]
        self.assertEqual((hi["visitor_days"], hi["intent_visitor_days"], hi["inconsistent_days"]),
                         (10, 2, ["2026-12-02", "2026-12-03"]))

    def test_a_failing_count_leaves_the_site_rollup_alone(self):
        ok = sqlite_wae([event(self.D1, "pageview")])

        def broken(sql):
            return (400, b"cannot parse") if " AS segment, " in sql else ok(sql)
        c = self.conn()
        ctx = make_ctx(wae_http(broken), env=WAE_ENV)
        with self.assertRaises(net.PartialFailure) as e:
            wae.sync_rollups(c, wae.from_env(ctx), NOW.date(), days=4)
        self.assertEqual((e.exception.summary["site"]["status"],
                          e.exception.summary["home_intent"]["status"]), ("ok", "error"))
        self.assertEqual(c.execute("SELECT COUNT(*) FROM wae_site_daily").fetchone()[0], 1)
        self.assertIsNone(self.stored(c, self.D1))

    # The store ----------------------------------------------------------------------------

    def test_only_counts_are_stored_and_a_v3_store_and_its_bundles_still_load(self):
        self.assertEqual(db.TABLES["wae_home_intent_daily"][0],
                         ("day", "segment", "view_sessions", "intent_sessions",
                          "either_sessions", "complete"))
        with mock.patch.object(db, "SCHEMA_VERSION", 3):
            make_v2_store(self.dbpath)
            old = db.open_db(self.dbpath)
            later = db.V4_TABLES + db.V5_TABLES + db.V6_TABLES + db.V7_TABLES
            for t in later:
                old.execute(f"DROP TABLE IF EXISTS {t}")
            old.commit()
            rows = table_rows(old, skip=later)
            old.close()
        c = self.sync([event(self.D1, "pageview"), event(self.D1, "download", "mac")])
        self.assertEqual(c.execute("PRAGMA user_version").fetchone()[0], db.SCHEMA_VERSION)
        for t in ("gh_repo_daily", "search_daily", "relay_active_days"):
            self.assertEqual(table_rows(c)[t], rows[t])
        bundle = json.loads(json.dumps(db.export_bundle(c, self.D1, self.D1)))
        self.assertNotIn("a" * 16, json.dumps(bundle["tables"]["wae_home_intent_daily"]))
        c2 = db.open_db(os.path.join(self.tmp.name, "two.sqlite3"))
        self.addCleanup(c2.close)
        self.put(c2, self.D1, 1, 9, 9, 9, segment="channel:paid")      # gone in the newer count
        db.apply_bundle(c2, bundle)
        self.assertEqual(table_rows(c2)["wae_home_intent_daily"],
                         table_rows(c)["wae_home_intent_daily"])
        del bundle["tables"]["wae_home_intent_daily"]                  # a v3 bundle has none
        db.apply_bundle(c2, bundle)
        self.assertEqual(self.stored(c2, self.D1), (1, 1, 1, 1))

    def test_the_legacy_counts_do_not_move(self):
        d = self.D1
        c = self.sync([event(d, "pageview"), event(d, "copy", "install_sh"),
                       event(d, "copy", "hero:brew"), event(d, "download", "linux"),
                       event(d, "download", "linux-x64-rpm"), event(d, "install_sh", "curl"),
                       event(d, "install_ps1", "powershell", path="/install.ps1"),
                       event(d, "install_ps1", "powershell", path="/install.ps1")])
        m = report.build(c, dt.date.fromisoformat(d), 1)
        w, dl = m["website"], m["downloads"]
        self.assertEqual((w["install_command_copies"], w["download_clicks"]), (2, 2))
        self.assertEqual((w["install_sh_fetches"], w["install_ps1_fetches"]), (1, 2))
        self.assertEqual((dl["install_script_fetches"], dl["install_scripts"]),
                         (3, {"install_sh": 1, "install_ps1": 2, "releases": 0}))
        self.assertIn("Install scripts: install.sh 1, install.ps1 2, releases.pill.dev 0",
                      report.render_md(m))
        # The dashboard and the investor report read metrics(): theirs is as it was.
        self.assertNotIn("home_intent", report.metrics(c, d, d)["website"])

    def test_the_stores_are_the_workers(self):
        """Its two targets that open a store's page once that has an address, and no file."""
        with open(os.path.join(HERE, "..", "..", "workers", "site-analytics", "src",
                               "targets.ts"), encoding="utf-8") as f:
            found = re.findall(r'^  (\w+): \{[^}]*kind: "override" \}', f.read(), re.M)
        self.assertEqual(sorted(wae.STORES), sorted(found))
        self.assertFalse(set(wae.STORES) & set(wae.INTENT_FILES))

    def test_a_store_visit_is_no_download(self):
        """Through the rollup's own SQL: people are counted once in downloads and once in the
        store's own figure, whichever of the two they also did."""
        d, a, b, m, n = self.D1, "a" * 16, "b" * 16, "c" * 16, "d" * 16
        files = [event(d, "pageview", who=w) for w in (a, b, m, n)] + [
            event(d, "download", "mac", a), event(d, "download", "linux-x64-deb", a),
            event(d, "download", "mac", b), event(d, "copy", "hero:brew", b)]
        stores = [event(d, "download", "ios", a), event(d, "download", "ios", m, os_="ios"),
                  event(d, "download", "ios", m, os_="ios", path="/dl/ios"),
                  event(d, "download", "ios", "none", os_="ios", path="/dl/ios")]    # unsalted
        before = self.sync(files)
        c = self.sync(files + stores, c=db.open_db(os.path.join(self.tmp.name, "stores.sqlite3")))
        self.addCleanup(c.close)
        w0, w = (report.metrics(x, d, d)["website"] for x in (before, c))
        same = ("download_clicks", "download_sessions", "download_conversion",
                "install_command_copies", "pageviews", "visitor_days", "outbound_clicks")
        self.assertEqual({k: w[k] for k in same}, {k: w0[k] for k in same})
        self.assertEqual((w["download_clicks"], w["download_sessions"], w["download_conversion"]),
                         (3, 2, 0.5))
        # The App Store always has its line, 0 included; Google Play once it is opened.
        app = {"target": "ios", "id": "app_store", "store": "App Store", "via": "/dl/ios"}
        self.assertEqual(w0["store_clicks"], [dict(app, clicks=0, sessions=0)])
        self.assertEqual(w["store_clicks"], [dict(app, clicks=4, sessions=2)])
        # Nothing is lost: the day's whole count and the rows by target are as the Worker wrote them.
        self.assertEqual(c.execute("SELECT events_count FROM wae_site_totals_daily WHERE event = "
                                   "'*'").fetchone()[0], len(files + stores))
        self.assertEqual(c.execute("SELECT SUM(events_count) FROM wae_site_daily WHERE event = "
                                   "'download' AND target = 'ios'").fetchone()[0], 4)
        # EXP-01 reads neither: the same visitors, the same intent.
        self.assertEqual(self.rates(c, d, d), self.rates(before, d, d))
        self.assertEqual(self.rates(c, d, d)["all"], (4, 2, 0.5))
        # The investor report's Intent step is the same 3 files and 1 copied command.
        for x in (before, c):
            step = [s for s in investor.build(x, d, d)["funnel"] if s["stage"] == "Intent"]
            self.assertEqual(step, [{"stage": "Intent", "value": 4,
                                     "detail": "install copies + desktop download clicks"}])
        md = report.render_md(report.build(c, dt.date.fromisoformat(d), 1))
        self.assertIn("App Store clicks (/dl/ios, not in downloads): **4** (2 visitor-days)", md)
        self.assertNotIn("Google Play", md)
        both = self.sync(files + stores + [event(d, "download", "android", n, os_="android")], c=c)
        w = report.metrics(both, d, d)["website"]
        self.assertEqual((w["download_clicks"], w["store_clicks"][1]), (3, {
            "target": "android", "id": "google_play", "store": "Google Play", "via": "/dl/android",
            "clicks": 1, "sessions": 1}))

    # One window against another -----------------------------------------------------------

    A, B = ("2026-12-01", "2026-12-07"), ("2026-12-09", "2026-12-15")

    def lift(self, c):
        m = report.intent_lift(c, self.A, self.B)
        return m, m["segments"][0]

    def windows(self, a, b, days=7):
        """A store with p homepage visitors a day, i of them with intent, in each window."""
        c = self.conn()
        for (start, _end), (p, i) in ((self.A, a), (self.B, b)):
            self.put(c, start, days, p, i, p)
        return c

    def test_lift_is_the_ratio_of_the_window_rates(self):
        m, s = self.lift(self.windows((1000, 200), (1000, 260)))
        self.assertEqual((s["baseline"]["rate"], s["test"]["rate"], s["lift"]), (0.2, 0.26, 0.3))
        # exp(ln 1.3 ± 1.96 * sqrt(1/1400 - 1/7000 + 1/1820 - 1/7000)) - 1
        self.assertEqual(s["ci95"], [0.2227, 0.3822])
        self.assertEqual((m["verdict"], m["reasons"]), ("target_met", []))
        # Days weigh by their visitors: the window's rate is no average of daily rates.
        c = self.conn()
        self.put(c, "2026-12-01", 1, 100, 100, 100)
        self.assertEqual(self.lift(c)[1]["baseline"]["rate"], round(1300 / 6100, 4))

    def test_verdicts(self):
        for b, want in ((225, "below_target"), (150, "worse")):
            with self.subTest(want=want):
                self.assertEqual(self.lift(self.windows((1000, 200), (1000, b)))[0]["verdict"],
                                 want)

    def test_an_interval_that_crosses_no_change_decides_nothing(self):
        # +25%, well over the target, on too few visitors to tell.
        m, s = self.lift(self.windows((70, 8), (70, 10)))
        self.assertEqual(s["lift"], 0.25)
        self.assertLess(s["ci95"][0], 0)
        self.assertGreater(s["ci95"][1], 0)
        self.assertEqual((m["verdict"], m["reasons"]),
                         ("inconclusive", ["the 95% interval includes no change"]))
        self.assertIn("Verdict: **inconclusive**", report.intent_lift_md(m))

    def test_a_zero_baseline_has_no_lift(self):
        for a, b in (((100, 0), (100, 30)), ((0, 0), (100, 30)), ((100, 30), (0, 0))):
            with self.subTest(a=a, b=b):
                m, s = self.lift(self.windows(a, b))
                self.assertIsNone(s["lift"])
                self.assertIsNone(s["ci95"])
                self.assertEqual(m["verdict"], "inconclusive")
        m, s = self.lift(self.windows((100, 30), (100, 0)))
        self.assertEqual((s["lift"], s["ci95"], m["verdict"]), (-1.0, None, "inconclusive"))
        self.assertIn("-100.0% | n/a |", report.intent_lift_md(m))

    def test_missing_unfinished_or_contradicting_days_decide_nothing(self):
        def reasons(change):
            c = self.windows((1000, 200), (1000, 260))
            change(c)
            c.commit()
            m = self.lift(c)[0]
            self.assertEqual(m["verdict"], "inconclusive")
            return " / ".join(m["reasons"])
        table = "wae_home_intent_daily"
        self.assertEqual(
            reasons(lambda c: c.execute(f"DELETE FROM {table} WHERE day = '2026-12-03'")),
            "baseline: not counted: 2026-12-03 / baseline: 6 full days, fewer than 7 / "
            "windows differ: 6 and 7 full days")
        self.assertIn("test: counted before the day was over: 2026-12-15", reasons(
            lambda c: c.execute(f"UPDATE {table} SET complete = 0 WHERE day = '2026-12-15'")))
        self.assertEqual(reasons(lambda c: c.execute(
            f"UPDATE {table} SET either_sessions = 5 WHERE day = '2026-12-10'")),
            "test: counts that contradict each other: 2026-12-10")

    def test_windows_in_the_wrong_order_are_refused(self):
        c = self.conn()
        for a, b in ((self.B, self.A), (self.A, self.A), (self.A, ("2026-12-07", "2026-12-13"))):
            with self.assertRaises(net.GrowthError):
                report.intent_lift(c, a, b)

    def test_intent_report_command(self):
        c = self.windows((1000, 200), (1000, 260))
        self.put(c, "2026-12-09", 7, 40, 20, 40, segment="channel:paid")
        c.close()

        def run(*argv):
            out = io.StringIO()
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
                code = cli.main(["intent-report", "--db", self.dbpath, *argv], make_ctx())
            return code, out.getvalue()
        code, md = run("--baseline", "2026-12-01", "--test", "2026-12-09")
        self.assertEqual(code, 0)
        self.assertIn("Verdict: **target met** (target +15.0%)", md)
        self.assertIn("| all | 7,000 | 1,400 | 20.0% | 7,000 | 1,820 | 26.0% | +30.0% | "
                      "+22.3% to +38.2% |", md)
        self.assertIn("| channel:paid | 0 | 0 | n/a | 280 | 140 | 50.0% | n/a | n/a |", md)
        code, js = run("--baseline", "2026-12-01", "--test", "2026-12-09", "--format", "json")
        self.assertEqual((code, json.loads(js)["verdict"]), (0, "target_met"))
        self.assertEqual(run("--baseline", "2026-12-05", "--test", "2026-12-09")[0], 1)


class TestOurOwnTestRuns(TmpDir):
    """What our own browser tests left on the live site never counts, and a real visit with the
    same campaign tag always does. Every read runs the collector's SQL as written, in SQLite."""
    NOW = dt.datetime(2026, 12, 31, 12, 0, 0, tzinfo=UTC)
    # A minute inside each run, and what that run's rows were.
    RUNS = (("2026-12-26 10:30:00", "download", "hn", "news.ycombinator.com", "linux-x64-deb"),
            ("2026-12-29 18:00:00", "outbound", "x", "", "ios"),
            ("2026-12-30 13:29:30", "download", "hn", "news.ycombinator.com", "linux-arm64-rpm"),
            ("2026-12-30 13:29:20", "download", "x", "", "android"))
    TESTER, FILES = "f" * 16, ("deb", "rpm", "appimage")

    def row(self, at, name, target="", who=ANN, src="", camp="", ref="", os_="linux", path="/"):
        view = "unknown" if name in ("download", "outbound", "inbound") else "desktop"
        blobs = (name, path, target, ref, src, "social", camp, "US", os_, "dark", view, who)
        return (at, *blobs, 1, 0, 1)

    def leaked(self):
        """(site rows, releases rows) of the runs: each press asked twice, then got the file."""
        site = [self.row(at, name, target, self.TESTER, src, "launch", ref)
                for at, name, src, ref, target in self.RUNS for _ in range(2)]
        files = [(at,) + fetch(at[:10], self.TESTER, "linux", "x86_64", fmt)[0][1:]
                 for at, *_rest, target in self.RUNS if target in wae.INTENT_FILES
                 for fmt in self.FILES]
        return site, files

    def real(self):
        """Visitors of every tracked link on the days of the runs and the day between, during a
        run and after it: they arrive, look, and take a file or open a store."""
        site, files = [], []
        for day in ("2026-12-26", "2026-12-27", "2026-12-29", "2026-12-30"):
            during = next((at for at, *_r in self.RUNS if at[:10] == day), day + " 11:00:00")
            for i, (slug, camp) in enumerate((("x", "launch"), ("go", "launch"), ("via", "acme"),
                                              ("github", "launch"), ("x", ""))):
                for at, who, os_, target in (
                        (during, f"{i:016x}", "mac", "mac"),
                        (day + " 21:00:00", f"{i + 8:016x}", "linux", "linux-x64-deb"),
                        (day + " 21:00:00", f"{i + 8:016x}", "linux", "ios")):
                    path = f"/{slug}/{camp}" if camp else f"/{slug}"
                    site += [self.row(at, "inbound", slug, who, slug, camp, os_=os_, path=path),
                             self.row(at, "pageview", "", who, slug, camp, os_=os_),
                             self.row(at, "click", f"hero-{target}:{target}", who, slug, camp,
                                      os_=os_),
                             self.row(at, "download", target, who, slug, camp, os_=os_)]
                files += fetch(day, f"{i:016x}")
                files += [(day + " 21:00:00",) + fetch(day, f"{i + 8:016x}", "linux", "x86_64",
                                                       "deb")[0][1:]]
            # During the run: a Linux package by the command line, and the page's own link out.
            files += [(during,) + fetch(day, DAN, "linux", "x86_64", "deb", "curl")[0][1:]]
            site += [self.row(during, "outbound", "hero:github-releases", EVE, "x", "launch")]
        return site, files

    def sync(self, name, site, files):
        c = db.open_db(os.path.join(self.tmp.name, name + ".sqlite3"))
        self.addCleanup(c.close)
        return self.again(c, site, files)

    def again(self, c, site, files):
        ctx = make_ctx(wae_http(sqlite_wae(site, files)), env=WAE_ENV, now=self.NOW)
        wae.sync_rollups(c, wae.from_env(ctx), self.NOW.date(), days=7, now_iso="now")
        c.commit()
        return c

    def test_a_run_leaves_nothing_and_real_visits_all_stay(self):
        (site, files), (test_site, test_files) = self.real(), self.leaked()
        clean = self.sync("clean", site, files)
        both = self.sync("both", site + test_site, files + test_files)
        self.assertEqual(table_rows(both), table_rows(clean))
        for scope in report.SCOPES:
            for day in ("2026-12-26", "2026-12-27", "2026-12-29", "2026-12-30"):
                self.assertEqual(report.metrics(both, day, day, scope),
                                 report.metrics(clean, day, day, scope))
        # Every real visit is there, those tagged `launch` on the very days of the runs too.
        w = report.metrics(both, "2026-12-26", "2026-12-30")["website"]
        links = {r["path"]: (r["clicks"], r["pageviews"], r["downloads"])
                 for r in w["inbound_campaigns"]}
        self.assertEqual(links, {p: (12, 12, 8) for p in (
            "/x/launch", "/go/launch", "/via/acme", "/github/launch", "/x")})
        self.assertNotIn("hn", {c["source"] for c in w["funnel_actions"]["campaigns"]})
        self.assertEqual((w["download_clicks"], w["store_clicks"][0]["clicks"],
                          w["outbound_clicks"], len(w["store_clicks"])), (40, 20, 4, 1))
        self.assertEqual(report.metrics(both, "2026-12-26", "2026-12-30")["downloads"]
                         ["unique_downloads"], 4 * 11)

    def test_it_would_show_without_the_filter(self):
        """The other test means something only if the same rows do change the numbers."""
        (site, files), (test_site, test_files) = self.real(), self.leaked()
        with mock.patch.object(wae, "TEST_RUNS", ()):
            c = self.sync("raw", site + test_site, files + test_files)
        seen = {}
        for day in ("2026-12-26", "2026-12-29", "2026-12-30"):
            m = report.metrics(c, day, day)
            seen[day] = (m["website"]["download_clicks"], m["website"]["outbound_clicks"],
                         sum(s["clicks"] for s in m["website"]["store_clicks"]),
                         m["downloads"]["unique_downloads"])
        self.assertEqual(seen, {"2026-12-26": (10 + 2, 1, 5, 11 + 1),
                                "2026-12-29": (10, 1 + 2, 5, 11),
                                "2026-12-30": (10 + 2, 1, 5 + 2, 11 + 1)})
        # What was stored before is put right by reading those days again.
        self.again(c, site + test_site, files + test_files)
        self.assertEqual(table_rows(c), table_rows(self.sync("clean", site, files)))

    def test_exp_01s_rate_is_the_same_with_and_without_them(self):
        """A run's browser asked for files and never for the page: P + I - U leaves it out."""
        (site, files), (test_site, test_files) = self.real(), self.leaked()
        both = self.sync("both", site + test_site, files + test_files)
        with mock.patch.object(wae, "TEST_RUNS", ()):
            raw = self.sync("raw", site + test_site, files + test_files)
        span = ("2026-12-26", "2026-12-30")
        self.assertEqual(report.home_intent(both, *span), report.home_intent(raw, *span))
        intent = ("SELECT intent_sessions FROM wae_home_intent_daily WHERE segment = 'all' AND "
                  "day = ?")
        self.assertEqual([c.execute(intent, ("2026-12-26",)).fetchone()[0] for c in (both, raw)],
                         [10, 11])

    def test_only_the_days_of_a_run_are_read_differently(self):
        days = {a[:10] for a, _b in wae.TEST_RUNS}
        self.assertEqual(days, {"2026-12-26", "2026-12-29", "2026-12-30"})
        for a, b in wae.TEST_RUNS:
            self.assertRegex(a + b, r"^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d){2}$")
            self.assertTrue(a < b and a[:10] == b[:10], (a, b))
        builders = [wae.site_rollup_sql, wae.site_sessions_sql, wae.releases_rollup_sql,
                    wae.downloads_sql] + [
            lambda d, f=f, by=by: f(d, by) for f in (wae.site_totals_sql,
                                                     wae.site_total_sessions_sql)
            for by in (True, False)] + [
            lambda d, s=s, k=k: wae.home_intent_sql(d, s, k)
            for s in wae.INTENT_SPLITS for k in wae.INTENT_SETS]
        for day in db.day_list(dt.date(2026, 12, 1), dt.date(2027, 1, 5)):
            for build in builders:
                sql = build(day)
                with mock.patch.object(wae, "TEST_RUNS", ()):
                    plain = build(day)
                self.assertEqual(sql != plain, day in days, (day, sql))
                self.assertEqual(" AND NOT (" in sql, day in days, (day, sql))


# --- Hubs across months (schema v7) ------------------------------------------------------------

def hub(n):
    return f"{n:04x}" * 4


class TestHubsAcrossMonths(TmpDir):
    """fleet_active_days, fleet_cohorts and fleet_retired_totals: what the releases worker's
    lasting hash (blob13) is read into, kept for 12 months in the store and in R2, and counted."""
    D1, D2, D3 = "2027-01-04", "2027-01-05", "2027-01-06"
    TODAY = dt.date(2027, 1, 6)

    def setUp(self):
        super().setUp()
        connect = sqlite3.connect

        def plain(*a, **kw):
            """SQLite as most builds have it: a deleted row's bytes stay (Debian's zeroes them)."""
            c = connect(*a, **kw)
            try:
                c.execute("PRAGMA secure_delete=OFF")
            except sqlite3.DatabaseError:       # no database: the code under test finds out
                pass
            return c
        patch = mock.patch.object(sqlite3, "connect", plain)
        patch.start()
        self.addCleanup(patch.stop)

    def check(self, day, who, channel="stable", ua="1.0.0", kind="channel_check"):
        return fetch(day, "d" * 16, "unknown", "unknown", "json", ua, channel, "", kind, cohort=who)

    def sync(self, c, rows, today=None, days=3):
        today = today or self.TODAY
        ctx = make_ctx(wae_http(sqlite_wae(fetches=rows)), env=WAE_ENV)
        try:
            return wae.sync_rollups(c, wae.from_env(ctx), today, days=days)
        finally:
            c.commit()

    def put(self, c, days, today=None):
        """Store {day: [(hash, channel), ...]} as a sync would, and purge as of `today`."""
        with c:
            for day, hubs in days.items():
                db.replace_fleet_day(c, day, hubs)
            db.recompute_fleet_cohorts(c)
            if today:
                db.purge_stale_fleet_cohorts(c, today)

    def rows(self, c, table):
        return table_rows(c)[table]

    def retired(self, c):
        return {ch: n for ch, n, _at in self.rows(c, "fleet_retired_totals")}

    def ever(self, c, end, scope="public", start=None, **kw):
        return report.metrics(c, start or end, end, scope, **kw)["fleet"]["cumulative"]

    # The schema ---------------------------------------------------------------------------------

    def test_the_tables_hold_a_hash_days_and_a_channel_and_nothing_else(self):
        c = self.conn()
        got = {t: [(r[1], r[2], r[3], r[4], r[5]) for r in c.execute(f"PRAGMA table_info({t})")]
               for t in db.V7_TABLES}
        self.assertEqual(got, {
            "fleet_active_days": [("day", "TEXT", 1, None, 1), ("cohort_hash", "TEXT", 1, None, 2),
                                  ("channel", "TEXT", 1, "''", 0)],
            "fleet_cohorts": [("cohort_hash", "TEXT", 1, None, 1),
                              ("first_seen_day", "TEXT", 1, None, 0),
                              ("last_seen_day", "TEXT", 1, None, 0), ("channel", "TEXT", 1, "''", 0)],
            "fleet_retired_totals": [("channel", "TEXT", 1, None, 1),
                                     ("retired_hubs", "INTEGER", 1, "0", 0),
                                     ("updated_at", "TEXT", 1, None, 0)]})
        # Nor is anything else of a row asked for, and never an address stored for a hash.
        sql = wae.fleet_pairs_sql(self.D1, 50, 100)
        self.assertEqual(sql.split(" FROM ")[0], "SELECT blob13 AS cohort_hash, blob2 AS channel")
        self.assertTrue(sql.endswith("GROUP BY cohort_hash, channel ORDER BY cohort_hash, channel "
                                     "LIMIT 50 OFFSET 100"))
        for only in ("blob1 IN ('channel_check', 'whats_new_check')", "blob13 != ''",
                     "'mobile', '0.1.0', 'internal')", "(blob2 = 'redpill' OR blob7 NOT LIKE "
                     "'%-redpill%')", "timestamp < toDateTime('2027-01-05 00:00:00')"):
            self.assertIn(only, sql)
        for bad in ("203.0.113.7", "2001:db8::", "A" * 16, "a" * 15, "a" * 64):
            with self.assertRaises(net.GrowthError) as e:
                db.replace_fleet_day(c, self.D1, [(hub(1), "stable"), (bad, "stable")])
            self.assertNotIn(bad, str(e.exception))
        self.assertEqual(self.rows(c, "fleet_active_days"), [])

    def v6_store(self):
        with mock.patch.object(db, "SCHEMA_VERSION", 6):
            c = db.open_db(self.dbpath)
            for t in db.V7_TABLES:                         # v1's step builds today's tables
                c.execute(f"DROP TABLE {t}")
            seeded_rows = [("2026-12-31", "stable", 5), ("2026-12-31", "redpill", 2)]
            for day, ch, n in seeded_rows:
                db.upsert(c, "wae_releases_fleet_periods", {
                    "period_kind": "day", "period_key": day, "channel": ch, "unique_hubs": n,
                    "period_start": day, "period_end": day, "updated_at": day})
            db.record_relay_activity(c, [("2026-12-31", "a" * 16, "stable")])
            db.upsert(c, "x_daily", {"day": "2026-12-31", "handle": db.X_HANDLE, "followers": 9})
            db.star_salt(c)
            c.commit()
            rows = table_rows(c, skip=db.V7_TABLES)
            schema = dict(c.execute("SELECT name, sql FROM sqlite_master"))
            c.close()
        return rows, schema

    def test_a_v6_store_migrates_and_none_of_it_changes(self):
        rows, schema = self.v6_store()
        mem = db.open_memory_copy(self.dbpath)                  # the dashboard: the copy only
        self.assertEqual(self.rows(mem, "fleet_cohorts"), [])
        self.assertIsNone(self.ever(mem, self.D1))
        mem.close()
        raw = sqlite3.connect(self.dbpath)
        self.assertEqual(raw.execute("PRAGMA user_version").fetchone()[0], 6)
        raw.close()
        c = self.conn()
        self.assertEqual(c.execute("PRAGMA user_version").fetchone()[0], 7)
        self.assertEqual(table_rows(c, skip=db.V7_TABLES), rows)
        now = dict(c.execute("SELECT name, sql FROM sqlite_master"))
        self.assertEqual({k: now[k] for k in schema}, schema)   # every old table, index and key
        added = {k for k in now if k not in schema and not k.startswith("sqlite_")}
        self.assertEqual(added, set(db.V7_TABLES) | {"fleet_active_hub"})

    def test_a_failed_migration_leaves_the_v6_store_whole(self):
        rows, schema = self.v6_store()
        with mock.patch.dict(db.MIGRATIONS, {7: db.MIGRATIONS[7] + ["SELECT * FROM nowhere"]}):
            with self.assertRaises(net.GrowthError):
                db.open_db(self.dbpath)
        raw = sqlite3.connect(self.dbpath)
        self.addCleanup(raw.close)
        self.assertEqual(raw.execute("PRAGMA user_version").fetchone()[0], 6)
        self.assertEqual(dict(raw.execute("SELECT name, sql FROM sqlite_master")), schema)
        self.assertEqual(table_rows(raw, skip=db.V7_TABLES), rows)

    # What a sync stores -------------------------------------------------------------------------

    def test_only_a_hubs_own_checks_with_a_hash_are_stored(self):
        c, d = self.conn(), self.D2
        out = self.sync(c, self.check(d, hub(1)) + self.check(d, hub(1)) * 3
                        + self.check(d, hub(2), "redpill", "1.0.1-redpill.6")
                        + self.check(d, hub(3), ua="hub", kind="whats_new_check")
                        + self.check(d, hub(4), "")
                        + self.check(d, "")                                   # from before blob13
                        + self.check(d, hub(5), ua="1.0.1-redpill.6")         # an upgrade-path test
                        + [r for i, ua in enumerate(wae.NON_FLEET_UAS + wae.EXCLUDED_UAS)
                           for r in self.check(d, hub(16 + i), ua=ua)]
                        + fetch(d, "d" * 16, ua="1.0.0", cohort=hub(6))       # a download
                        + self.check("2027-01-07", hub(7)))                   # not in the span
        self.assertEqual(out["fleet"], {
            "status": "ok", "days": 3, "truncated_days": [], "fleet_pairs": 4,
            "purged": {"before": "2026-01-06", "active_days": 0, "retired": 0}})
        self.assertEqual(self.rows(c, "fleet_active_days"), [
            (d, hub(1), "stable"), (d, hub(2), "redpill"), (d, hub(3), "stable"), (d, hub(4), "")])
        self.assertEqual(self.rows(c, "fleet_cohorts"), [
            (hub(1), d, d, "stable"), (hub(2), d, d, "redpill"), (hub(3), d, d, "stable"),
            (hub(4), d, d, "")])
        self.assertEqual(db.fleet_since(c), d)

    def test_no_hash_yet_is_no_count(self):
        c = self.conn()
        out = self.sync(c, self.check(self.D1, "") + self.check(self.D2, ""))
        self.assertEqual((out["fleet"]["status"], out["fleet"]["fleet_pairs"]), ("ok", 0))
        self.assertIsNone(db.fleet_since(c))
        for scope in report.SCOPES:
            self.assertIsNone(self.ever(c, self.D3, scope))
        self.assertNotIn("across months", report.render_md(report.build(c, self.TODAY, 7, "public")))

    def test_one_channel_a_day_and_redpill_for_good(self):
        c = self.conn()
        rows = (self.check(self.D1, hub(1), "") + self.check(self.D1, hub(1), "stable")
                + self.check(self.D2, hub(1), "stable")
                + self.check(self.D1, hub(2), "stable") + self.check(self.D1, hub(2), "redpill")
                + self.check(self.D2, hub(2), "stable")
                + self.check(self.D1, hub(3), "stable") + self.check(self.D2, hub(3), "")
                + self.check(self.D1, hub(4), "stable") + self.check(self.D2, hub(4), "preview"))
        self.sync(c, rows)
        self.assertEqual(dict((h, ch) for d, h, ch in self.rows(c, "fleet_active_days")
                              if d == self.D1),
                         {hub(1): "stable", hub(2): "redpill", hub(3): "stable", hub(4): "stable"})
        self.assertEqual({r[0]: r[3] for r in self.rows(c, "fleet_cohorts")},
                         {hub(1): "stable", hub(2): "redpill", hub(3): "stable", hub(4): "preview"})
        # Out of the public scope whole: on its stable day too.
        public, every = self.ever(c, self.D2), self.ever(c, self.D2, "all")
        self.assertEqual((public["total"], public["active_1d"]), (3, 3))
        self.assertEqual((every["total"], every["active_1d"]), (4, 4))

    def test_a_day_read_again_is_replaced_and_a_cut_off_one_is_not(self):
        c = self.conn()
        rows = self.check(self.D1, hub(1)) + self.check(self.D1, hub(2)) + self.check(self.D2, hub(2))
        self.sync(c, rows)
        before = {t: self.rows(c, t) for t in db.V7_TABLES}
        self.sync(c, rows)                                                    # the same again
        self.assertEqual({t: self.rows(c, t) for t in db.V7_TABLES}, before)
        self.sync(c, rows[1:])                                                # the first one is gone
        self.assertEqual(self.rows(c, "fleet_cohorts"), [(hub(2), self.D1, self.D2, "stable")])
        self.assertEqual(db.fleet_since(c), self.D1)
        kept = self.rows(c, "fleet_active_days")
        crowd = [r for i in range(20, 26) for r in self.check(self.D1, hub(i))]
        with mock.patch.object(wae, "PAGE", 2), mock.patch.object(wae, "MAX_PAGES", 2):
            with self.assertRaises(net.PartialFailure) as e:
                self.sync(c, rows[1:] + crowd)
        self.assertEqual(e.exception.summary["fleet"]["truncated_days"], [self.D1])
        self.assertEqual(self.rows(c, "fleet_active_days"), kept)

    # 12 months ------------------------------------------------------------------------------------

    def test_a_year_and_a_day_later_a_hash_is_gone_and_still_counted(self):
        c = self.conn()
        self.put(c, {"2027-01-04": [(hub(1), "stable"), (hub(2), "redpill"), (hub(3), "stable")],
                     "2027-01-05": [(hub(4), "stable")], "2027-06-01": [(hub(3), "stable")]})
        every = [self.ever(c, "2027-06-01", s)["total"] for s in report.SCOPES]
        self.assertEqual(every, [3, 4])
        # Exactly 365 days old: kept, to the day.
        out = db.purge_stale_fleet_cohorts(c, dt.date(2028, 1, 4))
        self.assertEqual(out, {"before": "2027-01-04", "active_days": 0, "retired": 0})
        out = db.purge_stale_fleet_cohorts(c, dt.date(2028, 1, 5))
        self.assertEqual(out, {"before": "2027-01-05", "active_days": 3, "retired": 2})
        self.assertEqual(self.rows(c, "fleet_active_days"), [
            ("2027-01-05", hub(4), "stable"), ("2027-06-01", hub(3), "stable")])
        # Seen since: it stays, with the first day it ever had.
        self.assertEqual(self.rows(c, "fleet_cohorts"), [
            (hub(3), "2027-01-04", "2027-06-01", "stable"),
            (hub(4), "2027-01-05", "2027-01-05", "stable")])
        self.assertEqual(self.rows(c, "fleet_retired_totals"), [
            ("redpill", 1, "2028-01-05"), ("stable", 1, "2028-01-05")])
        for _again in range(3):
            self.assertEqual(db.purge_stale_fleet_cohorts(c, dt.date(2028, 1, 5))["retired"], 0)
        c.commit()
        for scope, total in zip(report.SCOPES, every):
            x = self.ever(c, "2028-01-05", scope)
            self.assertEqual((x["since_day"], x["total"], x["active_30d"], x["inactive_30d"]),
                             ("2027-01-04", total, 0, total), scope)
        # And when nobody is left at all.
        db.purge_stale_fleet_cohorts(c, dt.date(2029, 1, 5))
        self.assertEqual((self.rows(c, "fleet_cohorts"), self.retired(c)),
                         ([], {"redpill": 1, "stable": 3}))
        self.assertEqual(self.ever(c, "2029-01-05")["total"], 3)

    def test_a_purge_that_fails_halfway_changes_nothing(self):
        c = self.conn()
        self.put(c, {"2027-01-04": [(hub(1), "stable"), (hub(2), "redpill")]})
        before = {t: self.rows(c, t) for t in db.V7_TABLES}
        for when in ("DELETE ON fleet_cohorts", "INSERT ON fleet_retired_totals"):
            c.execute(f"CREATE TRIGGER boom BEFORE {when} BEGIN SELECT RAISE(FAIL, 'disk'); END")
            with self.assertRaises(sqlite3.Error):
                db.purge_stale_fleet_cohorts(c, dt.date(2028, 2, 1))
            self.assertFalse(c.in_transaction)
            self.assertEqual({t: self.rows(c, t) for t in db.V7_TABLES}, before, when)
            c.execute("DROP TRIGGER boom")
        self.assertEqual(db.purge_stale_fleet_cohorts(c, dt.date(2028, 2, 1))["retired"], 2)

    def test_it_runs_on_every_sync_and_snapshot_whatever_else_fails(self):
        old = {"2025-12-01": [(hub(1), "stable")]}
        gone = ([], [], {"stable": 1})

        def state(c):
            return (self.rows(c, "fleet_active_days"), self.rows(c, "fleet_cohorts"), self.retired(c))
        c = self.conn()
        self.put(c, old)
        self.sync(c, [])
        self.assertEqual(state(c), gone)
        # Cloudflare has nothing to say of releases: its step is rolled back, the purge is not.
        broken = db.open_db(os.path.join(self.tmp.name, "broken.sqlite3"))
        self.addCleanup(broken.close)
        self.put(broken, old)
        ctx = make_ctx(wae_http(lambda sql: (500, b"no") if "pill_releases" in sql else []),
                       env=WAE_ENV)
        with self.assertRaises(net.PartialFailure) as e:
            wae.sync_rollups(broken, wae.from_env(ctx), self.TODAY)
        self.assertEqual(e.exception.summary["fleet"]["status"], "error")
        self.assertEqual(state(broken), gone)
        # A snapshot that asked Cloudflare nothing, and the copy a restore once set aside.
        path = os.path.join(self.tmp.name, "quiet", "growth.sqlite3")
        for p in (path, path + ".pre-restore-20270101T000000Z"):
            q = db.open_db(p)
            self.put(q, old)
            q.close()
        with open(path + ".pre-restore-20260101T000000Z", "wb"):       # an empty file is no store
            pass
        code, out, err = run_cli(["snapshot", "--db", path, "--sources", "stores", "--no-r2"],
                                 make_ctx(now=dt.datetime(2027, 1, 6, 12, tzinfo=UTC)))
        self.assertEqual(code, 0, out + err)
        for p in (path, path + ".pre-restore-20270101T000000Z"):
            q = db.open_db(p)
            self.assertEqual(state(q), gone, p)
            q.close()
            with open(p, "rb") as f:
                self.assertNotIn(hub(1).encode(), f.read(), p)         # nor left in free space
        # A copy that cannot be purged is an error, not a shrug.
        with open(path + ".pre-restore-20250101T000000Z", "wb") as f:
            f.write(b"not a database" * 100)
        code, out, _err = run_cli(["snapshot", "--db", path, "--sources", "stores", "--no-r2",
                                   "--json"], make_ctx(now=dt.datetime(2027, 1, 6, 13, tzinfo=UTC)))
        self.assertEqual(code, 1)
        self.assertIn("cannot purge", json.loads(out)["sources"]["fleet_purge"]["error"])

    def test_a_late_reread_of_the_only_recent_day(self):
        """A hash over a year old whose one recent day is read away again was last seen then."""
        c = self.conn()
        self.put(c, {"2027-01-04": [(hub(1), "stable")], "2028-01-20": [(hub(1), "stable")]},
                 dt.date(2028, 1, 21))
        self.assertEqual(self.rows(c, "fleet_cohorts"),
                         [(hub(1), "2027-01-04", "2028-01-20", "stable")])
        self.put(c, {"2028-01-20": []}, dt.date(2028, 1, 21))
        self.assertEqual((self.rows(c, "fleet_cohorts"), self.retired(c)), ([], {"stable": 1}))

    # The archive ----------------------------------------------------------------------------------

    def hashes_in(self, fake):
        """{object: the hashes of 1..9 anywhere in its bytes, unzipped}, those with any."""
        out = {}
        for key, (body, _sha) in fake.objects.items():
            raw = gzip.decompress(body) if key.endswith(".gz") else body
            found = {n for n in range(1, 10) if hub(n).encode() in raw}
            if found:
                out[key] = found
        return out

    def test_r2_keeps_no_hash_over_12_months_in_any_object(self):
        fake, c = FakeR2(), self.conn()
        ctx = make_ctx(fake, env=R2_ENV)
        latest = {r2.LATEST_SQLITE_KEY, r2.FLEET_KEY}

        def run(day, hubs):
            self.put(c, {day: [(hub(n), "redpill" if n == 2 else "stable") for n in hubs]})
            ctx.now_box[0] = dt.datetime.fromisoformat(day + "T12:00:00+00:00")
            # The widest bundle there is: everything dated through the day.
            r2.archive_run(ctx, c, ctx.today(), "0000-01-01", "run")
        run("2027-01-04", [1, 2, 3])
        run("2027-01-31", [3])
        self.assertEqual(self.hashes_in(fake), dict.fromkeys(latest, {1, 2, 3}))
        r2.archive_pre_launch(ctx, c, "2020-01-01")
        run("2027-07-01", [4])
        self.assertEqual(self.hashes_in(fake), dict.fromkeys(latest, {1, 2, 3, 4}))
        run("2028-01-05", [5])                          # 1 and 2 were last seen 366 days ago
        self.assertEqual(self.hashes_in(fake), dict.fromkeys(latest, {3, 4, 5}))
        run("2028-02-01", [5])
        self.assertEqual(self.hashes_in(fake), dict.fromkeys(latest, {4, 5}))
        kinds = {re.sub(r"\d[\dTZ-]+\.", "*.", k.rsplit("/", 1)[1]) for k in fake.objects}
        self.assertEqual(kinds, {"*.json.gz", "growth-latest.sqlite3.gz", "growth-*.sqlite3.gz",
                                 "pre-launch-*.sqlite3.gz", "fleet-latest.json.gz", "manifest.json"})
        for key, (body, _sha) in fake.objects.items():
            if key.startswith(r2.SNAPSHOT_PREFIX):
                self.assertFalse(set(json.loads(gzip.decompress(body))["tables"]) & set(db.V7_TABLES))
        # Nothing in the rolling state is dated before the cutoff, and the count is all there.
        state = json.loads(gzip.decompress(fake.objects[r2.FLEET_KEY][0]))
        self.assertEqual(state["kept_from"], "2027-02-01")
        days = [r[0] for r in state["tables"]["fleet_active_days"]["rows"]]
        self.assertEqual(min(days), "2027-07-01")
        self.assertEqual(state["tables"]["fleet_retired_totals"]["rows"],
                         [["redpill", 1, "2028-01-05"], ["stable", 2, "2028-02-01"]])
        # A month's checkpoint has the count of those retired, and no total it cannot back.
        path = os.path.join(self.tmp.name, "checkpoint.sqlite3")
        with open(path, "wb") as f:
            f.write(gzip.decompress(fake.objects["v1/sqlite/growth-2028-02.sqlite3.gz"][0]))
        old = db.open_db(path)
        self.addCleanup(old.close)
        self.assertEqual(self.retired(old), {"redpill": 1, "stable": 2})
        self.assertIsNone(self.ever(old, "2028-02-01", "all"))

    def test_restored_or_rebuilt_however_late_each_hub_counts_once(self):
        fake, c = FakeR2(), self.conn()
        ctx = make_ctx(fake, env=R2_ENV)
        self.put(c, {"2027-01-04": [(hub(1), "stable"), (hub(2), "redpill")],
                     "2028-01-20": [(hub(3), "stable")]}, dt.date(2028, 1, 20))
        self.assertEqual(self.retired(c), {"redpill": 1, "stable": 1})
        ctx.now_box[0] = dt.datetime(2028, 1, 20, 12, tzinfo=UTC)
        r2.archive_run(ctx, c, ctx.today(), "2028-01-01", "run")
        want = {t: self.rows(c, t) for t in db.V7_TABLES}
        path = os.path.join(self.tmp.name, "restored", "growth.sqlite3")
        for when, kept in (("2028-01-20", want), ("2028-01-20", want), ("2029-02-01", {
                "fleet_active_days": [], "fleet_cohorts": [],
                "fleet_retired_totals": [("redpill", 1, "2028-01-20"), ("stable", 2, "2029-02-01")]})):
            for restore in (r2.sync_from_r2, r2.rebuild_from_r2):
                ctx.now_box[0] = dt.datetime.fromisoformat(when + "T12:00:00+00:00")
                restore(ctx, path)
                got = db.open_db(path)
                self.assertEqual({t: self.rows(got, t) for t in db.V7_TABLES}, kept, (when, restore))
                self.assertEqual(self.ever(got, when, "all")["total"], 3)
                self.assertEqual(db.fleet_since(got), "2027-01-04")
                got.close()
        # The copies those restores set aside are held to it too.
        aside = [n for n in os.listdir(os.path.dirname(path)) if ".pre-restore-" in n]
        self.assertGreater(len(aside), 1)
        for name in aside:
            with open(os.path.join(os.path.dirname(path), name), "rb") as f:
                self.assertNotIn(hub(3).encode(), f.read(), name)

    def test_an_older_state_replaces_and_never_adds(self):
        c = self.conn()
        self.put(c, {"2027-01-04": [(hub(1), "stable"), (hub(2), "stable")]}, dt.date(2027, 1, 4))
        old = json.loads(json.dumps(db.export_fleet(c)))
        self.put(c, {"2028-01-20": [(hub(3), "stable")]}, dt.date(2028, 1, 20))
        self.assertEqual(self.retired(c), {"stable": 2})
        for _again in range(2):                            # the two are retired here: not twice
            db.restore_fleet(c, old, dt.date(2028, 1, 20))
            self.assertEqual((self.rows(c, "fleet_cohorts"), self.retired(c)), ([], {"stable": 2}))
        with self.assertRaises(net.GrowthError):
            db.restore_fleet(c, {"format": db.BUNDLE_FORMAT}, self.TODAY)
        # A bundle that has such rows all the same is not where they are taken from.
        db.apply_bundle(c, {"format": db.BUNDLE_FORMAT, "tables": {
            t: old["tables"][t] for t in db.V7_TABLES}})
        self.assertEqual((self.rows(c, "fleet_cohorts"), self.retired(c)), ([], {"stable": 2}))

    def test_an_archive_from_before_it_still_restores(self):
        fake, c = FakeR2(), self.conn()
        ctx = make_ctx(fake, env=R2_ENV)
        seeded(c)
        r2.archive_run(ctx, c, NOW.date(), "2026-11-25")
        manifest = json.loads(fake.objects[r2.MANIFEST_KEY][0])
        del manifest["fleet"], fake.objects[r2.FLEET_KEY]
        fake.objects[r2.MANIFEST_KEY] = (json.dumps(manifest).encode(), None)
        path = os.path.join(self.tmp.name, "rebuilt.sqlite3")
        r2.rebuild_from_r2(ctx, path)
        got = db.open_db(path)
        self.addCleanup(got.close)
        self.assertEqual(table_rows(got, skip=db.V7_TABLES), table_rows(c, skip=db.V7_TABLES))
        self.assertEqual(self.rows(got, "fleet_cohorts"), [])

    def test_a_reset_drops_who_was_not_seen_since(self):
        c = self.conn()
        self.put(c, {"2027-01-04": [(hub(1), "stable"), (hub(2), "redpill")],
                     "2027-01-05": [(hub(2), "stable")]})
        with c:
            db.prune_before(c, "2027-01-05")
        self.assertEqual(self.rows(c, "fleet_cohorts"), [(hub(2), self.D1, self.D2, "redpill")])
        self.put(c, {"2027-01-06": [(hub(2), "stable")]})       # a later sync forgets none of it
        self.assertEqual(self.rows(c, "fleet_cohorts"), [(hub(2), self.D1, self.D3, "redpill")])
        self.assertEqual(self.ever(c, self.D3, "all")["since_day"], "2027-01-05")
        # The cutoff is applied again after every snapshot: it never takes those retired since.
        db.purge_stale_fleet_cohorts(c, dt.date(2028, 2, 1))
        with c:
            db.enforce_reset(c)
        self.assertEqual(self.retired(c), {"redpill": 1})
        with c:
            db.prune_before(c, "2027-02-01")                    # all of them were seen before this
        self.assertEqual(self.retired(c), {})

    # The count ------------------------------------------------------------------------------------

    def test_active_and_inactive_over_three_spans(self):
        c = self.conn()
        self.put(c, {"2027-01-04": [(hub(n), "stable") for n in (1, 2, 3, 4)] + [(hub(9), "redpill")],
                     "2027-01-20": [(hub(2), "stable")], "2027-02-08": [(hub(3), "stable")],
                     "2027-02-12": [(hub(4), ""), (hub(5), "stable")]})
        want = {"since_day": "2027-01-04", "total": 5, "active_1d": 2, "inactive_1d": 3,
                "active_7d": 3, "inactive_7d": 2, "active_30d": 4, "inactive_30d": 1, "leads": True}
        for start in ("2027-02-12", "2027-01-01"):                  # whatever the window
            self.assertEqual(self.ever(c, "2027-02-12", start=start), want)
        self.assertEqual(self.ever(c, "2027-02-12", "all")["total"], 6)
        # A window that ends earlier counts nobody first seen after it.
        self.assertEqual(self.ever(c, "2027-02-11"), dict(
            want, total=4, active_1d=0, inactive_1d=4, active_7d=1, inactive_7d=3, active_30d=2,
            inactive_30d=2))
        self.assertIsNone(self.ever(c, "2027-01-03"))               # before the first
        md = report.render_md(report.build(c, dt.date(2027, 2, 12), 7, "public"))
        self.assertIn("since 2027-01-04 (by IP address: a changed one counts again, a shared one "
                      "once)", md)
        self.assertIn("| 7 days | 5 | 3 | 2 |", md)
        for text in (md, report.render_json(report.build(c, dt.date(2027, 2, 12), 7, "all"))):
            self.assertNotRegex(text, "|".join(hub(n) for n in range(1, 10)))
        # So long ago that its days are purged: unknown, where the recent end still counts.
        db.purge_stale_fleet_cohorts(c, dt.date(2028, 1, 21))
        self.assertIsNone(self.ever(c, "2027-02-12"))
        self.assertEqual(self.ever(c, "2028-01-21")["total"], 5)

    def test_it_leads_once_it_has_reached_the_month(self):
        """It starts near 0: taking over at once would be the very fall lead_month is there for."""
        c = self.conn()
        for key, n in (("2026-12", 4), ("2027-01", 2)):
            first = dt.date.fromisoformat(key + "-01")
            db.upsert(c, "wae_releases_fleet_periods", {
                "period_kind": "month", "period_key": key, "channel": "stable", "unique_hubs": n,
                "period_start": first.isoformat(), "updated_at": "2027-01-04",
                "period_end": report._month_end(first).isoformat()})
        seen = []
        for day, n in (("2027-01-04", 2), ("2027-01-05", 3), ("2027-01-06", 4)):
            self.put(c, {day: [(hub(i), "stable") for i in range(1, n + 1)]})
            c.execute("UPDATE wae_releases_fleet_periods SET updated_at = ? WHERE period_key = "
                      "'2027-01'", (day,))
            f = report.metrics(c, "2026-12-31", day, "public")["fleet"]
            lead = report.installs_lead(f)
            self.assertEqual(f["lead"], "2026-12")
            seen.append((f["cumulative"]["total"], f["cumulative"]["leads"], lead["total"],
                         lead.get("period")))
        self.assertEqual(seen, [(2, False, 4, "2026-12"), (3, False, 4, "2026-12"), (4, True, 4, None)])
        # A month nobody read holds nothing back.
        c.execute("DELETE FROM wae_releases_fleet_periods")
        self.assertTrue(self.ever(c, "2027-01-04")["leads"])


class TestPackaging(unittest.TestCase):
    def test_importable_as_package_and_runnable_as_script(self):
        ops = os.path.dirname(HERE)
        r = subprocess.run([sys.executable, "-I", "-c",
                            f"import sys; sys.path.insert(0, {ops!r}); "
                            "from growth import db, report, investor, r2, wae, sources, stores; "
                            "print(db.SCHEMA_VERSION, callable(report.metrics))"],
                           capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout.strip(), f"{db.SCHEMA_VERSION} True")
        r = subprocess.run([sys.executable, "-I", os.path.join(HERE, "growth.py"), "--help"],
                           capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr)
        for cmd in ("snapshot", "import-x", "import-stores", "report", "aeo-report", "intent-report", "investor-report", "check-config", "sync-to-r2",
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
