"""Offline tests for the Growth and Links View actions: temp stores, a stub sync runner.

Run: python3 -I -m unittest discover -s ops/growth-dashboard -p 'test_*.py' -v
"""
import contextlib
import datetime as dt
import importlib.util
import io
import json
import os
import re
import runpy
import sys
import unittest
import unittest.mock as mock

HERE = os.path.dirname(os.path.abspath(__file__))


def _load(name):
    spec = importlib.util.spec_from_file_location(f"growth_{name}_under_test",
                                                  os.path.join(HERE, name + ".py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


views, fixtures = _load("views"), _load("test_dashboard")
server, db, report = views.server, views.db, views.report
TODAY = fixtures.TODAY


def packed(obj):
    return json.dumps(obj, separators=(",", ":"))


class Base(fixtures.Base):
    def cfg(self, **kw):
        kw.setdefault("db_path", self.path)
        kw.setdefault("env", {"GITHUB_TOKEN": fixtures.SECRET})
        kw.setdefault("today", TODAY)
        kw.setdefault("r2_probe", lambda: True)
        return views.server.Config(**kw)

    def seeded(self):
        fixtures.seed(self.path)
        fixtures.today_so_far(self.path)
        fixtures.x_snapshots(self.path)
        fixtures.app_stores(self.path)
        return self.cfg()


class TestGrowthOverview(Base):
    def test_every_window_is_the_dashboards_own(self):
        """Put back together as the View does, each window is server.overview's answer."""
        self.hold_to_the_dashboard(self.seeded())

    def test_nor_do_they_differ_while_the_month_before_is_still_open(self):
        fixtures.still_open(self.path)
        december, january = ("2026-12", 32, True), ("2027-01", 31, False)
        for today, want in ((fixtures.CLOSING, [december]), (fixtures.UNCLOSED, [january, december])):
            b = self.hold_to_the_dashboard(self.cfg(today=today, env=fixtures.LAUNCH_ENV))
            self.assertEqual([(m["period"], m["total"], m["complete"])
                              for m in b["fleet_months"]["public"]], want)

    def hold_to_the_dashboard(self, cfg):
        b = views.growth_overview(cfg)
        self.assertEqual(set(b["scopes"]["public"]), set(server.WINDOWS))
        self.assertEqual(set(b["live"]["public"]), {"today"} | set(server.WINDOWS))
        for part, live in (("scopes", False), ("live", True)):
            for scope in server.SCOPES:
                for days, o in b[part][scope].items():
                    want = server.overview(cfg, days, scope, live)
                    past, span = want.pop("previous_series"), want["previous_window"]
                    self.assertEqual(past is not None, span["comparable"])
                    for k, points in (past or {}).items():       # the View cuts them out itself
                        have = dict(map(tuple, {**b["series"][scope], **b["app_series"]}[k]))
                        none = None if k in server.SPARSE_SERIES else 0
                        self.assertEqual(points, [[d, have.get(d, none)] for d in db.day_list(
                            span["start"], span["end"])], (part, scope, days, k))
                    site = want["metrics"]["website"]
                    site.pop("funnel_actions")
                    site.pop("top_utm_campaigns")
                    want["metrics"]["downloads"].pop("by_version")
                    site["inbound_campaigns"] = [{f: r[f] for f in views.CAMPAIGN_FIELDS}
                                                 for r in site["inbound_campaigns"]]
                    f, start = o["metrics"]["fleet"], o["window"]["start"]
                    want["metrics"]["fleet"]["confirmed"].pop("by_channel")
                    before = [x for x in b["fleet_months"][scope]
                              if x["period"] < f["confirmed"]["period"]]
                    f["months"] = [f["confirmed"]] + [
                        x for i, x in enumerate(before) if not i or not before[i - 1]["complete"]
                        or x["period_end"] >= start]
                    t = o["trend_window"]
                    o["metrics"]["series"] = {
                        k: [[d, dict(map(tuple, v)).get(d, None if k in server.SPARSE_SERIES else 0)]
                            for d in
                            (db.day_list(t["start"], t["end"]) if t["start"] <= t["end"] else [])]
                        for k, v in {**b["series"][scope], **b["app_series"]}.items()}
                    o = dict(o, archive_status=b["archive_status"],
                             generated_at=want["generated_at"])
                    self.assertEqual(o, want, (part, scope, days))
        return b

    def test_each_series_adds_up_to_the_headline_it_is_drawn_under(self):
        b = views.growth_overview(self.seeded())
        for part in ("scopes", "live"):
            for scope in server.SCOPES:
                for days, o in b[part][scope].items():
                    k = {x["key"]: x for x in o["kpis"]}
                    w, full = o["window"], min(o["window"]["end"], o["through_day"])
                    n = lambda key, end: sum(v for d, v in b["series"][scope][key]   # noqa: E731
                                             if w["start"] <= d <= end)
                    for key, kpi in (("visitors", "visitor_days"), ("intent", "intent"),
                                     ("pageviews", "pageviews"), ("downloads", "downloads")):
                        self.assertEqual(n(key, w["end"]), k[kpi]["current"], (part, days, key))
                    if days != "today":            # active hubs: the daily average's own sum
                        span = (dt.date.fromisoformat(full) - dt.date.fromisoformat(w["start"])).days + 1
                        self.assertAlmostEqual(n("installs", full) / span,
                                               k["fleet_mau"]["dau_avg"], delta=0.1001)

    def test_a_day_no_app_store_was_read_for_is_left_out_and_never_0(self):
        b = views.growth_overview(self.seeded())
        for scope in server.SCOPES:
            got = dict(map(tuple, b["series"][scope]["app_downloads"]))
            self.assertEqual((got["2026-12-06"], got["2026-12-07"], got.get("2026-12-09")),
                             (7, 5, None))
            self.assertNotIn("2026-12-09", got)
        self.assertEqual(set(b["app_series"]), {f"app_downloads_{s}" for s in report.APP_STORES})
        self.assertEqual(b["app_series"]["app_downloads_huawei"], [])
        self.assertIn('/^(x|app)_/.test(key) ? null : 0', self.page())
        # A store nobody set up is no 0 either.
        c = db.open_db(self.path)
        c.execute("DELETE FROM store_daily")
        c.commit()
        c.close()
        b = views.growth_overview(self.cfg())
        self.assertEqual(b["series"]["public"]["app_downloads"], [])
        apps = b["scopes"]["public"]["30"]["metrics"]["app_downloads"]
        self.assertEqual((apps["total"], apps["last_day"], apps["configured_stores"]),
                         (None, None, []))

    @staticmethod
    def page():
        with open(os.path.join(HERE, "view", "growth.html"), encoding="utf-8") as f:
            return f.read()

    def test_nothing_private_leaves(self):
        text = packed(views.growth_overview(self.seeded()))
        self.assertNotRegex(text, server.HEX_RE)
        for s in (fixtures.SECRET, fixtures.STAR_HASH, fixtures.PLANTED_IP) + fixtures.HUB_HASHES:
            self.assertNotIn(s, text)

    def test_a_busy_two_year_store_stays_well_under_the_dataset_limit(self):
        c = db.open_db(self.path)
        days = [(TODAY - dt.timedelta(days=i)).isoformat() for i in range(730)]

        def put(table, rows):
            cols = list(rows[0])
            c.executemany(f"INSERT OR REPLACE INTO {table} ({', '.join(cols)}) VALUES "
                          f"({', '.join('?' * len(cols))})", [tuple(r[k] for k in cols)
                                                              for r in rows])
        put("wae_site_totals_daily", [
            {"day": d, "event": e, "events_count": 123456, "unique_sessions": 54321,
             "engaged_ms_sum": 9} for d in days for e in ("pageview", "*", "download")])
        site = {"path": "/", "os": "macos", "country": "US", "engaged_ms_sum": 0,
                "events_count": 12345, "unique_sessions": 5432}
        put("wae_site_daily", [
            dict(site, day=d, event=e, target="via" if e == "inbound" else "",
                 referrer_host=f"a-rather-long-referrer-{j}.example.com",
                 utm_source="via", utm_campaign=f"a-partner-campaign-name-{j}")
            for d in days[::7] for j in range(60) for e in ("inbound", "pageview", "download")])
        put("wae_releases_daily", [
            {"day": d, "kind": k, "channel": "stable", "version": f"1.{j}.0", "os": "linux",
             "arch": "x86_64", "format": "deb", "ua_version": u, "country": "US",
             "events_count": 4321, "unique_day_hashes": 4321, "bytes_sum": 0}
            for d in days[::3] for j in range(20)
            for k, u in (("artifact_download", "browser"), ("channel_check", f"1.{j}.0"))])
        put("gh_stargazers", [{"repo": "o/r", "login_hash": f"{i:032x}", "day": d,
                               "starred_at": d + "T00:00:00Z"} for i, d in enumerate(days)])
        put("gh_repo_daily", [{"day": d, "repo": f"o/repo-{j}", "stars": 12345, "forks": 9}
                              for d in days for j in range(6)])
        put("search_daily", [{"day": d, "engine": e, "query": f"a long search query no {j}",
                              "clicks": 99, "impressions": 9999}
                             for d in days[::5] for e in ("gsc", "bing") for j in range(12)])
        put("x_daily", [dict({k: 12345 for k in db.X_COUNTERS + db.X_FLOWS}, day=d,
                             handle="pilldotdev", captured_at="2026-12-31T00:00:00Z")
                        for d in days])
        put("store_daily", [{"day": d, "store": s, "metric": m, "value": 12345} for d in days
                            for s in report.APP_STORES for m in report.STORE_METRICS])
        put("wae_releases_fleet_periods", [
            {"period_kind": k, "period_key": key, "channel": ch, "unique_hubs": 12345,
             "period_start": a, "period_end": b, "updated_at": "2026-12-09T03:15:00Z"}
            for ch in ("stable", "redpill") for k, key, a, b in
            [("day", d, d, d) for d in days] + sorted({
                ("month", d[:7], d[:7] + "-01", report._month_end(
                    dt.date.fromisoformat(d)).isoformat()) for d in days})])
        db.record_relay_activity(c, [(d, f"{j:016x}") for j in range(30)
                                     for d in days[j * 20::9]])
        for d in days[-300:]:
            db.replace_fleet_day(c, d, [(f"{j:016x}", "stable") for j in range(40)])
        db.recompute_fleet_cohorts(c)
        c.commit()
        c.close()
        b = views.growth_overview(self.cfg())
        self.assertGreaterEqual(len(b["fleet_months"]["public"]), 23)
        self.assertEqual(b["live"]["public"]["30"]["metrics"]["fleet"]["cumulative"]["total"], 40)
        size = len(packed(b))
        self.assertGreater(size, 200 * 1024)          # a store with something in it
        # Of the 1 MiB Pill allows, with all seven app stores read every day for two years.
        self.assertLess(size, 850 * 1024)

    def test_empty_store(self):
        b = views.growth_overview(self.cfg())
        self.assertFalse(b["archive_status"]["db_exists"])
        self.assertTrue(b["live"]["public"]["today"]["empty"])
        self.assertFalse(os.path.exists(self.path))


class TestGrowthView(Base):
    """view/growth.html, the page Pill keeps as the Growth View, beside the dashboard's own."""

    def setUp(self):
        super().setUp()
        self.pages = {}
        for name in ("view/growth.html", "static/index.html", "static/app.js"):
            with open(os.path.join(HERE, name), encoding="utf-8") as f:
                self.pages[name] = f.read()

    def test_unique_downloads_are_the_only_desktop_download_figure(self):
        for name in ("view/growth.html", "static/index.html"):
            self.assertRegex(self.pages[name], r'<h2 id="(gr-)?dl-h">Desktop downloads</h2>')
            self.assertRegex(self.pages[name], r'<h2 id="(gr-)?app-h">Mobile app downloads</h2>')
        for name in ("view/growth.html", "static/app.js"):
            self.assertIn('downloads: { label: "Desktop downloads"', self.pages[name], name)
            self.assertIn('app_downloads: { label: "Mobile app downloads"', self.pages[name], name)
        for name, page in self.pages.items():
            for gone in ("Confirmed downloads", "Fetches", "Unique, up to", "Up to ", "unique_max",
                         "total_downloads", "downloads_by_source"):
                self.assertNotIn(gone, page, name)

    def section(self, name, first, after):
        page = self.pages[name]
        return page[page.index(f"function {first}("):page.index(f"function {after}(")]

    def test_the_download_cards_read_only_what_the_dataset_has(self):
        m = views.growth_overview(self.seeded())["live"]["public"]["today"]["metrics"]
        for name in ("view/growth.html", "static/app.js"):
            card = self.section(name, "renderDownloads",
                                "renderWebsite" if name.startswith("view") else "renderFleet")
            self.assertIn("dl.unique_downloads", card, name)
            self.assertLessEqual(set(re.findall(r"\bdl\.(\w+)", card)), set(m["downloads"]), name)
            self.assertLessEqual(set(re.findall(r"\bf\.(\w+)", card)), set(m["fleet"]), name)
            # The mobile app is its stores' own count: no click and no GitHub file is near it.
            apps = self.section(name, "renderApps", "renderDownloads")
            total = apps[:re.search(r"(const|var) clicks = ", apps).start()]
            self.assertIn("a.total", total, name)
            self.assertNotRegex(total, r"clicks|github|unique_downloads", name)
            self.assertLessEqual(set(re.findall(r"\ba\.(\w+)", total)), set(m["app_downloads"]), name)
            self.assertLessEqual(set(re.findall(r"\bs\.(\w+)", total)),
                                 set(m["app_downloads"]["stores"][0]), name)

    def test_both_pages_have_the_same_tiles_places_and_metrics(self):
        def labels(page, opening):
            block = page[page.index(opening):]
            return re.findall(r'(\w+): \{ label: "([^"]+)"', block[:block.index("};")])
        view, app, html = (self.pages[n] for n in ("view/growth.html", "static/app.js",
                                                   "static/index.html"))
        self.assertEqual(labels(view, "const METRICS = {"), labels(app, "var METRICS = {"))
        self.assertEqual(re.findall(r'\{ metric: "(\w+)", kpi: "(\w+)", label: "([^"]+)" \}', view),
                         re.findall(r'\["(\w+)", "(\w+)", "([A-Z{][^"]+)"\]',
                                    app[app.index("var HEADS"):app.index("var state")]))
        tabs = re.compile(r'data-tab="(\w+)"[^>]*>(.+?)</button>')
        self.assertEqual(tabs.findall(view), tabs.findall(html))
        self.assertEqual(len(tabs.findall(view)), 5)
        # Every metric a page can draw is in the dataset, but the curve drawn from the cohorts.
        b = views.growth_overview(self.seeded())
        have = set(b["series"]["public"]) | set(b["app_series"]) | {"retention"}
        self.assertLessEqual({k for k, _l in labels(view, "const METRICS = {")}, have)

    def test_both_pages_say_the_same_of_a_store_and_of_a_step(self):
        view, app = self.pages["view/growth.html"], self.pages["static/app.js"]
        for name in ("STORE_SHORT", "STORE_DAYS", "UNITS", "PLATFORMS"):
            got = [re.search(r"(?:const|var) " + name + r" = (\{.+\});", p).group(1)
                   for p in (view, app)]
            self.assertEqual(got[0], got[1], name)
        # Every step of the funnel names its own unit, and none is a share of the one before.
        o = server.overview(self.cfg(), "30", "public")
        # Confirmed installs' is the month they are of, in the headline's own words.
        for step in o["funnel"]:
            if step["stage"] != "Active fleet":
                self.assertRegex(view, r"UNITS = \{.*" + step["stage"] + r'"?: "')
        for page in (view, app):
            self.assertRegex(page, r's\.stage === "Active fleet" \? installsOf\(d, true\) : UNITS\[')
            self.assertRegex(page, r"return everLeads\(d\) \? sinceDay\([^:]+ : [^:]*inMonth\([^:]+lead, brief\)")
        for name, page in self.pages.items():
            self.assertNotIn("vs step before", page, name)
            self.assertNotIn("complete to ", page, name)

    def test_a_gap_in_one_stores_days_is_in_the_dataset(self):
        """Both stores reach 8 Dec, one was not read on the 3rd: `through` alone would call the sum
        whole. The pages tell which days are from each store's own series."""
        fixtures.app_stores(self.path, gap="2026-12-03")
        b = views.growth_overview(self.cfg())
        a = b["scopes"]["public"]["30"]["metrics"]["app_downloads"]
        self.assertEqual((a["through"], a["last_day"], a["whole"]), ("2026-12-08", "2026-12-08", False))
        days = {s: [d for d, _n in b["app_series"][f"app_downloads_{s}"]]
                for s in ("app_store", "google_play")}
        self.assertIn("2026-12-03", days["app_store"])
        self.assertNotIn("2026-12-03", days["google_play"])
        self.assertIn(["2026-12-03", 5], b["series"]["public"]["app_downloads"])
        o = server.overview(self.cfg(), "30", "public")["metrics"]["series"]
        self.assertIn(["2026-12-03", None], [list(p) for p in o["app_downloads_google_play"]])

    def test_confirmed_installs_read_only_what_the_dataset_has_and_say_the_same(self):
        fixtures.rollover(self.path)
        b = views.growth_overview(self.cfg(today=fixtures.NEW_YEAR, env=fixtures.LAUNCH_ENV))
        m = b["live"]["public"]["7"]["metrics"]
        month, ever = set(b["fleet_months"]["public"][0]), set(m["relay"]["confirmed_all_time"])
        said = {}
        for name in ("view/growth.html", "static/app.js"):
            sub = self.section(name, "installMonths", "tileSub")
            card = self.section(name, "monthRow", "renderFleet")
            relay = self.section(name, "renderRelay", "retentionTier" if name.startswith("view")
                                 else "renderRetention")
            self.assertLessEqual(set(re.findall(r"\bf\.(\w+)", sub)), set(m["fleet"]), name)
            self.assertLessEqual(set(re.findall(r"\b(?:x|m|m\.lead|m\.now)\.(\w+)", sub + card)),
                                 month | {"lead", "other", "now", "before"}, name)
            self.assertLessEqual(set(re.findall(r"\bever\.(\w+)", relay)), ever, name)
            said[name] = [re.findall(r'"([^"]*)"', re.sub(r"(gr-|u-)", "", t))
                          for t in (sub[sub.index("function inMonth"):sub.index("function monthSub")],)]
            said[name].append(re.findall(r'\["(Confirmed|Active|Inactive|All-time)", ([\w.]+)', card + relay))
        self.assertEqual(said["view/growth.html"], said["static/app.js"])
        for page in ("view/growth.html", "static/index.html"):
            text = self.pages[page]
            self.assertIn("Confirmed installs <small>update checker</small>", text, page)
            self.assertIn('role="group" aria-label="Remote hubs, all-time"', text, page)

    def test_installs_across_months_say_the_same_and_what_they_count(self):
        fixtures.across_months(self.path, fixtures.ACROSS)
        b = views.growth_overview(self.cfg(today=fixtures.ACROSS, env=fixtures.LAUNCH_ENV))
        have = set(b["live"]["public"]["7"]["metrics"]["fleet"]["cumulative"])
        self.assertIn(b["live"]["public"]["7"]["metrics"]["fleet"]["baseline"],
                      b["fleet_months"]["public"])
        said = []
        for name in ("view/growth.html", "static/app.js"):
            sub = self.section(name, "installsEver", "tileSub")
            card = self.section(name, "monthRow", "renderFleet")
            used = set(re.findall(r"\bever\.(\w+)", sub + card))
            self.assertLessEqual(used, have, name)
            self.assertLessEqual({"total", "active_7d", "inactive_7d", "inactive_1d"}, used, name)
            # What it is read against is the dataset's own month, and says what it is.
            self.assertIn("base = leads ? d.metrics.fleet.baseline : null;", card, name)
            self.assertIn('monthRow(base, "baseline")', card, name)
            said.append([re.search(r"BY_ADDRESS = (\[.+\]);", sub).group(1)]
                        + re.findall(r'"([^"]*)"', re.sub(r"\bgr-", "", sub[sub.index("BY_ADDRESS"):])))
            self.assertIn('parts(ever ? BY_ADDRESS : ["Resets monthly"])', card, name)
            self.assertRegex(self.pages[name], r"node\.title = installsEver\(d\) \? BY_ADDRESS", name)
        self.assertEqual(said[0], said[1])
        # A hash of an address: never said to be an install, or anyone's id.
        self.assertIn("By IP address", said[0][0])
        for name, page in self.pages.items():
            self.assertNotRegex(page, r"(?i)install(ation)? id\b|unique installs", name)

    def test_the_view_keeps_to_kit_2(self):
        page = self.pages["view/growth.html"]
        self.assertNotRegex(page, r"#[0-9a-fA-F]{3,8}\b(?=[;\s])(?<!&#)|rgba?\(|box-shadow|gradient\(")
        self.assertNotRegex(page, r"<h1|position:\s*fixed|100vh|https?://|navigator\.clipboard")
        self.assertNotRegex(page, r"\son[a-z]+=\"|pill\.ui\.(tabs|groupedList|splitButton|ago)\b")

    def test_the_x_card_reads_only_what_the_dataset_has(self):
        o = views.growth_overview(self.seeded())["live"]["public"]["today"]
        kpi = {k["key"]: k for k in o["kpis"]}["x_followers"]
        for name in ("view/growth.html", "static/app.js"):
            page = self.pages[name]
            card = page[page.index("function renderX("):page.index("function renderDiscovery(")]
            self.assertLessEqual(set(re.findall(r"\bx\.(\w+)", card)),
                                 set(o["metrics"]["discovery"]["x"]), name)
            self.assertLessEqual(set(re.findall(r"\bnow\.(\w+)", card)), set(o["x_live"]), name)
            sub = page[page.index("function xFollowersSub("):page.index("function xFollowersSub(") + 700]
            self.assertLessEqual(set(re.findall(r"\bk\.(\w+)", sub[:sub.index("Counting since")])),
                                 set(kpi), name)
        for name, page in self.pages.items():                 # X names no figure of its so
            self.assertNotIn("organic", page.lower(), name)


class TestSyncs(Base):
    def runner(self, out=None):
        def run(path, no_r2, _env, sources=None):
            self.asked = (no_r2, sources)
            fixtures.today_so_far(path)
            return 0, out or json.dumps({"day": "2026-12-09", "sources": {
                "wae": {"status": "ok"}, "github": {"status": "ok"}}}), ""
        return run

    def test_growth_sync_answers_with_todays_figures(self):
        fixtures.seed(self.path)
        r = views.growth_sync(self.cfg(sync_runner=self.runner()))
        self.assertEqual((r["status"], r["sync"]["ok"], self.asked), (200, True, (False, None)))
        k = {x["key"]: x for x in r["bundle"]["live"]["public"]["today"]["kpis"]}
        self.assertEqual((k["pageviews"]["current"], k["stars"]["current"]), (30, 28))

    def test_a_failed_sync_still_answers_with_the_stored_figures(self):
        fixtures.seed(self.path)
        r = views.growth_sync(self.cfg(sync_runner=lambda *_a: (1, "", "growth: no")))
        self.assertEqual((r["status"], r["sync"]["ok"]), (500, False))
        self.assertIn("30", r["bundle"]["scopes"]["public"])

    def test_links_sync_pulls_cloudflare_only(self):
        fixtures.seed(self.path)
        r = views.links_sync(self.cfg(sync_runner=self.runner()))
        self.assertEqual((r["status"], self.asked), (200, (True, "wae")))
        self.assertEqual(set(r["stats"]["windows"]), {"today", "7d", "30d", "90d", "all"})


class TestLinkStats(Base):
    def test_windows_run_through_today(self):
        cfg = self.seeded()
        c = db.open_db(self.path)
        row = {"path": "/x/launch", "referrer_host": "", "utm_source": "x", "os": "ios",
               "utm_campaign": "launch", "country": "AE", "engaged_ms_sum": 0}
        for day, n in (("2026-12-09", 5), ("2026-12-08", 7), ("2026-11-20", 11),
                       ("2026-08-01", 13)):
            for event, target in (("inbound", "x"), ("pageview", "")):
                db.upsert(c, "wae_site_daily", dict(row, day=day, event=event, target=target,
                                                    events_count=n, unique_sessions=n))
        for target, n in (("ios", 6), ("mac", 2)):         # the App Store's page is no download
            db.upsert(c, "wae_site_daily", dict(row, day="2026-12-09", event="download",
                                                target=target, events_count=n, unique_sessions=n))
        c.commit()
        c.close()
        s = views.link_stats(cfg)
        self.assertEqual({k: [r["clicks"] for r in v] for k, v in s["windows"].items()},
                         {"today": [5], "7d": [12], "30d": [23], "90d": [23], "all": [36]})
        self.assertEqual(s["windows"]["today"], [{
            "slug": "x", "campaign": "launch", "clicks": 5, "click_sessions": 5, "pageviews": 5,
            "visitor_days": 5, "downloads": 2, "email_links": 0}])
        self.assertEqual((s["today"], s["synced_today"], s["synced_at"]),
                         ("2026-12-09", True, "2026-12-09T03:16:00+00:00"))
        late = views.link_stats(self.cfg(today=dt.date(2026, 12, 10)))
        self.assertEqual((late["synced_today"], late["windows"]["today"]), (False, []))
        since = views.link_stats(self.cfg(env={"PILL_GROWTH_SINCE": "2026-12-01"}))
        self.assertEqual([r["clicks"] for r in since["windows"]["all"]], [12])

    def test_scanner_probes_are_in_neither_view(self):
        cfg = self.seeded()
        c = db.open_db(self.path)
        for camp, n in ((".env", 4), ("org", 2)):
            db.upsert(c, "wae_site_daily", {
                "day": "2026-12-08", "event": "inbound", "path": f"/github/{camp}",
                "target": "github", "referrer_host": "", "utm_source": "github",
                "utm_campaign": camp, "os": "other", "country": "US", "events_count": n,
                "unique_sessions": n, "engaged_ms_sum": 0})
        c.commit()
        c.close()
        for key, rows in views.link_stats(cfg)["windows"].items():
            self.assertEqual([(r["campaign"], r["clicks"]) for r in rows],
                             [] if key == "today" else [("org", 2)], key)
        self.assertNotIn(".env", json.dumps(views.growth_overview(cfg)))


class TestAction(Base):
    def test_env_names_and_path(self):
        env = views.action_env({"GROWTH_DB": "/d", "GROWTH_REPOS": "o/r", "GROWTH_SINCE": " ",
                                "GROWTH_CF_ACCOUNT": "acct", "PATH": "/usr/bin:/usr/local/bin",
                                "HOME": "/h"})
        self.assertEqual((env["PILL_GROWTH_DB"], env["PILL_GROWTH_REPOS"],
                          env["PILL_GROWTH_CF_ACCOUNT"]), ("/d", "o/r", "acct"))
        self.assertNotIn("PILL_GROWTH_SINCE", env)
        path = env["PATH"].split(os.pathsep)
        self.assertEqual(path[:2], ["/usr/bin", "/usr/local/bin"])
        self.assertIn("/opt/homebrew/bin", path)
        self.assertEqual(len(path), len(set(path)))

    def test_main(self):
        self.seeded()
        out = io.StringIO()
        self.assertEqual(views.main(["link_stats"], {"GROWTH_DB": self.path}, out), 0)
        self.assertIn("today", json.loads(out.getvalue())["windows"])
        with mock.patch("sys.stderr", new_callable=io.StringIO):
            self.assertEqual(views.main(["nope"], {}, out), 2)
            self.assertEqual(views.main([], {}, out), 2)

    def test_the_script_pill_keeps_runs_the_named_action(self):
        self.seeded()
        out = io.StringIO()
        env = {"GROWTH_DASHBOARD": HERE, "GROWTH_ACTION": "growth_overview",
               "GROWTH_DB": self.path}
        with mock.patch.dict(os.environ, env), mock.patch.object(sys, "argv", ["script.py"]), \
                mock.patch.object(sys, "dont_write_bytecode", True), \
                contextlib.redirect_stdout(out), self.assertRaises(SystemExit) as done:
            runpy.run_path(os.path.join(HERE, "view_action.py"), run_name="__main__")
        self.assertEqual(done.exception.code, 0)
        self.assertEqual(set(json.loads(out.getvalue())), {
            "generated_at", "today", "archive_status", "series", "app_series", "scopes",
            "live", "fleet_months"})


if __name__ == "__main__":
    unittest.main()
