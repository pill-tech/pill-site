"""Offline tests for the AEO x conversion report (aeo.py): temporary SQLite, no network.

Run: python3 -I -m unittest discover -s ops/growth -p 'test_*.py' -v
"""
import contextlib
import datetime as dt
import importlib
import importlib.util
import io
import json
import os
import re
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location("growth_entry", os.path.join(HERE, "growth.py"))
_entry = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_entry)
_entry.load()
P = _entry.PACKAGE
net = importlib.import_module(P + ".net")
db = importlib.import_module(P + ".db")
aeo = importlib.import_module(P + ".aeo")
cli = importlib.import_module(P + ".cli")

TODAY = dt.date(2026, 12, 25)
END = dt.date(2026, 12, 22)                 # today less the three days Google may still change
CUR = (dt.date(2026, 11, 25), END)          # the 28-day window, and the one before
PREV = (dt.date(2026, 10, 28), dt.date(2026, 11, 24))


def day(offset):
    """The day `offset` days before the current window's end."""
    return END - dt.timedelta(days=offset)


class Store(unittest.TestCase):
    def setUp(self):
        self.c = db.open_db(":memory:")
        self.addCleanup(self.c.close)

    def cover(self, first, last, sources=aeo.SOURCES):
        """Mark every day read by those sources, with nothing seen on it."""
        for d in db.day_list(first, last):
            for source, scope in (("ai", "generativeAi"), ("search", "overall")):
                if source in sources:
                    self.c.execute("INSERT OR IGNORE INTO search_scope_daily VALUES (?, 'gsc', ?, "
                                   "0, 0, 0, NULL)", (d, scope))
            if "funnel" in sources:
                self.c.execute("INSERT OR IGNORE INTO wae_site_totals_daily VALUES (?, '*', 1, 1, "
                               "0)", (d,))

    def google(self, d, page, ai=None, overall=None):
        """One page's day: ai and overall are (clicks, impressions[, position]). The site
        total grows with it."""
        for scope, v in (("generativeAi", ai), ("overall", overall)):
            if v is None:
                continue
            clicks, imps, pos = (tuple(v) + (None,))[:3]
            db.upsert(self.c, "search_page_daily", {
                "day": str(d), "engine": "gsc", "scope": scope, "page": page, "clicks": clicks,
                "impressions": imps, "ctr": clicks / imps if imps else 0, "position": pos})
            self.c.execute(
                "INSERT INTO search_scope_daily VALUES (?, 'gsc', ?, ?, ?, 0, ?) ON CONFLICT DO "
                "UPDATE SET clicks = clicks + excluded.clicks, impressions = impressions + "
                "excluded.impressions, position = excluded.position",
                (str(d), scope, clicks, imps, pos))

    def funnel(self, d, path, target="", **events):
        for event, n in events.items():
            db.upsert(self.c, "wae_site_daily", {
                "day": str(d), "event": event, "path": path, "target": target, "referrer_host": "",
                "utm_source": "", "utm_campaign": "", "os": "mac", "country": "AE",
                "events_count": n, "unique_sessions": n,
                "engaged_ms_sum": n * 30000 if event == "engaged" else 0})

    def build(self, **kw):
        return aeo.build(self.c, TODAY, **kw)


def by_page(section):
    return {r["page"]: r for r in section["rows"]}


class TestOpportunities(Store):
    def test_windows_end_before_the_lag(self):
        m = self.build()
        self.assertEqual(m["current"]["window"], {"start": "2026-11-25", "end": "2026-12-22",
                                                  "days": 28})
        self.assertEqual(m["previous"]["window"], {"start": "2026-10-28", "end": "2026-11-24",
                                                   "days": 28})
        # A later day never leaks in, and neither does one before the previous window.
        self.cover(PREV[0], TODAY)
        self.google(day(-1), "/", ai=(9, 900))
        self.google(day(0), "/", ai=(1, 100))
        self.google(day(28), "/", ai=(2, 80))
        self.google(day(56), "/", ai=(7, 700))
        got = self.build()["site"]["ai_impressions"]
        self.assertEqual((got["current"], got["previous"], got["pct"]), (100, 80, 25.0))
        got = self.build(days=7, lag_days=2)
        self.assertEqual(got["current"]["window"], {"start": "2026-12-17", "end": "2026-12-23",
                                                    "days": 7})
        self.assertEqual(got["site"]["ai_impressions"]["current"], 1000)

    def test_ai_is_part_of_search_and_never_added_to_it(self):
        self.cover(PREV[0], END)
        self.google(day(1), "/", ai=(3, 100), overall=(10, 400, 4.0))
        self.google(day(2), "/", ai=(0, 100), overall=(10, 100, 9.0))
        self.google(day(2), "/odd/", ai=(0, 60), overall=(0, 40, 5.0))   # Google's top rows only
        m = self.build()
        r = by_page(m["top_ai_pages"])
        self.assertEqual({k: r["/"][k] for k in (
            "ai_clicks", "ai_impressions", "ai_ctr", "search_clicks", "search_impressions",
            "search_position", "ai_share", "non_ai_clicks", "non_ai_impressions")}, {
            "ai_clicks": 3, "ai_impressions": 200, "ai_ctr": 0.015, "search_clicks": 20,
            "search_impressions": 500, "search_position": 5.0, "ai_share": 0.4,
            "non_ai_clicks": 17, "non_ai_impressions": 300})
        self.assertIsNone(r["/odd/"]["ai_share"])
        self.assertEqual(r["/odd/"]["non_ai_impressions"], 0)            # never negative
        self.assertEqual(m["site"]["search_impressions"]["current"], 540)

    def test_top_and_zero_click_pages(self):
        self.cover(PREV[0], END)
        self.google(day(1), "/", ai=(20, 400))
        self.google(day(1), "/integrations/", ai=(0, 50))
        self.google(day(1), "/integrations/github/", ai=(1, 100))     # 1.0%: next to none
        self.google(day(1), "/support/", ai=(0, 49))
        self.google(day(1), "/terms/", overall=(0, 500, 3))           # search only
        m = self.build()
        self.assertEqual([r["page"] for r in m["top_ai_pages"]["rows"]],
                         ["/", "/integrations/github/", "/integrations/", "/support/"])
        self.assertEqual([r["page"] for r in m["zero_click_ai"]["rows"]],
                         ["/integrations/github/", "/integrations/"])
        self.assertEqual([r["page"] for r in self.build(min_ai=60)["zero_click_ai"]["rows"]],
                         ["/integrations/github/"])

    def test_conversions_are_intent_on_the_page(self):
        self.cover(PREV[0], END)
        self.google(day(1), "/integrations/github/", ai=(0, 1))
        self.funnel(day(1), "/integrations/github/", pageview=30, engaged=10)
        self.funnel(day(1), "/integrations/github", pageview=10)       # the same page
        self.funnel(day(1), "/integrations/github/", "mac", download=2)
        self.funnel(day(1), "/integrations/github/", "install_sh", copy=1)
        for reading in ("text", "code_snippet", "pill_cli"):           # not an install command
            self.funnel(day(1), "/integrations/github/", reading, copy=50)
        self.funnel(day(1), "/integrations/github/", "hero", email_link=1)
        self.funnel(day(1), "/integrations/github/", "cta:x", click=9)
        self.funnel(day(1), "/dl/mac", "mac", download=5)              # no page known
        for page in ("/integrations/github/", "/dl/ios"):              # an app store's page
            self.funnel(day(1), page, "ios", download=70)
        r = by_page(self.build()["top_ai_pages"])["/integrations/github/"]
        self.assertEqual({k: r[k] for k in ("pageviews", "downloads", "copies", "email_links",
                                            "conversions", "conversion_rate", "engaged_avg_ms")}, {
            "pageviews": 40, "downloads": 2, "copies": 1, "email_links": 1, "conversions": 4,
            "conversion_rate": 0.1, "engaged_avg_ms": 30000})
        self.assertEqual(self.build()["site"]["conversions"]["current"], 9)

    def test_install_clicks_credit_the_page_and_never_the_site_twice(self):
        self.cover(PREV[0], END)
        gh = "/integrations/github/"
        self.funnel(day(1), gh, pageview=50)
        self.funnel(day(1), "/", pageview=100)
        # The button leads to /#download: the download itself is recorded on "/".
        self.funnel(day(1), gh, "cta:integration-install", click=8)
        self.funnel(day(1), gh, "cta:header-download", click=2)
        self.funnel(day(1), gh, "cta:footer-download", click=1)
        self.funnel(day(1), gh, "cta:nav-demo", click=30)               # not an install
        self.funnel(day(1), gh, "faq:install", click=30)
        self.funnel(day(1), "/", "mac", download=9)
        self.funnel(day(1), "/", "cta:header-download", click=40)       # scrolls down the page
        self.funnel(day(1), "/integrations/", "cta:integrations-install", click=1)
        self.funnel(day(1), "/integrations/", "cta:integrations-install-end", click=1)
        self.funnel(day(1), "/compare/x/", "cta:compare-install", click=1)      # a page to come
        m = self.build()
        r = by_page(m["blind_spots"])
        self.assertEqual({k: r[gh][k] for k in ("conversions", "conversion_rate", "install_clicks",
                                                "intent", "intent_rate", "why")}, {
            "conversions": 0, "conversion_rate": 0, "install_clicks": 11, "intent": 11,
            "intent_rate": 0.22, "why": ["rate", "volume"]})
        self.assertEqual(r[gh]["cta_clicks_per_100_pv"], 22.0)
        self.assertEqual(r[gh]["install_buttons"], {
            "cta:footer-download": {"clicks": 1, "clicks_per_100_pv": 2.0},
            "cta:header-download": {"clicks": 2, "clicks_per_100_pv": 4.0},
            "cta:integration-install": {"clicks": 8, "clicks_per_100_pv": 16.0}})
        self.assertEqual((r["/"]["install_clicks"], r["/"]["intent"]), (0, 9))
        self.assertEqual([x["page"] for x in m["blind_spots"]["rows"]], [gh, "/"])
        self.assertEqual([m["site"][k]["current"] for k in ("conversions", "install_clicks")],
                         [9, 14])
        self.assertNotIn("intent_rate", m["site"])
        x = aeo.experiment(self.c, TODAY, [gh], dt.date(2026, 12, 8))
        self.assertEqual(x["groups"][0]["changes"]["install_clicks"]["current"], 11)
        self.assertIn(f"| {gh} | 0 | 0 | 0 | 11 | 22 | 22.0% | 50 | 0 | 0 | \u2014 | rate + "
                      f"volume |", aeo.render_md(m))

    def test_the_home_page_does_not_set_the_bar_for_the_others(self):
        self.cover(PREV[0], END)
        self.google(day(1), "/", ai=(9, 900))
        self.funnel(day(1), "/", pageview=2500)
        self.funnel(day(1), "/", "mac", download=300)               # 12%, and 9 in 10 of all
        for name, views, clicks in (("slack", 250, 25), ("github", 200, 10), ("notion", 300, 4)):
            self.funnel(day(1), f"/integrations/{name}/", pageview=views)
            self.funnel(day(1), f"/integrations/{name}/", "cta:integration-install", click=clicks)
        b = self.build()["blind_spots"]
        self.assertEqual(b["typical_intent_rate"], round(39 / 750, 4))
        self.assertEqual([(r["page"], r["why"]) for r in b["rows"]],
                         [("/integrations/slack/", ["rate"])])
        # With nothing but the home page to go by, it is its own measure.
        self.c.execute("DELETE FROM wae_site_daily WHERE path != '/'")
        self.c.execute("DELETE FROM search_page_daily")
        b = self.build()["blind_spots"]
        self.assertEqual((b["typical_intent_rate"], [r["page"] for r in b["rows"]]), (0.12, ["/"]))

    def test_outcomes_are_listed_apart(self):
        self.cover(PREV[0], END)
        self.google(day(1), "/", ai=(1, 60), overall=(4, 200, 5))
        self.funnel(day(1), "/", pageview=200)
        self.funnel(day(1), "/", "mac", download=7)
        self.funnel(day(1), "/", "linux", download=1)
        self.funnel(day(1), "/", "brew", copy=2)
        self.funnel(day(1), "/", "hero:download_link", copy=3)
        self.funnel(day(1), "/", "hero", email_link=4)
        # Sharing the link is meant to install, on "/" too; its download button only scrolls.
        self.funnel(day(1), "/", "cta:hero-share-link", click=5)
        self.funnel(day(1), "/", "cta:download-share-link", click=1)
        self.funnel(day(1), "/", "cta:footer-download", click=90)
        m = self.build()
        r = by_page(m["top_ai_pages"])["/"]
        want = {"downloads": 8, "copies": 5, "email_links": 4, "conversions": 17,
                "install_clicks": 6, "cta_clicks_per_100_pv": 3.0}
        self.assertEqual({k: r[k] for k in want}, want)
        self.assertEqual({k: m["site"][k]["current"] for k in want}, want)
        self.assertEqual(r["intent"], 23)
        self.assertIn("| / | 60 | 1 | 1.7% | 30.0% | 4 | 200 | 8 | 5 | 4 | 6 | 3 |",
                      aeo.render_md(m))

    def test_install_buttons_have_the_names_counted(self):
        """Every tracked link to the download section, on any page of the site's source."""
        root = os.path.join(HERE, "..", "..", "src", "landing")
        found = set()
        for folder, _dirs, files in os.walk(root):
            for name in files:
                if name.endswith(".html"):
                    with open(os.path.join(folder, name), encoding="utf-8") as f:
                        for a in re.findall(r"<a\b[^>]*>", f.read()):
                            t = re.search(r'data-track="([^"]+)"', a)
                            if t and "{{p}}#download" in a:
                                found.add(t.group(1))
        self.assertIn("cta:integration-install", found)
        for i, target in enumerate(sorted(found)):
            self.funnel(day(1), f"/p{i}/", target, click=1)
        self.cover(PREV[0], END)
        self.assertEqual(self.build()["site"]["install_clicks"]["current"], len(found), found)

    def test_blind_spots_convert_well_unseen(self):
        self.cover(PREV[0], END)
        for path, views, downloads, ai in (
                ("/", 1000, 60, 30),                 # most conversions, a middling rate
                ("/integrations/github/", 40, 8, 0),            # a high rate, never shown
                ("/integrations/linear/", 40, 8, 60),           # as good, but visible
                ("/integrations/", 400, 4, 0),                  # shown nowhere, hardly converts
                ("/support/", 19, 5, 0), ("/terms/", 40, 2, 0),  # too little to go by
                ("/privacy/", 500, 0, 0)):
            self.funnel(day(1), path, pageview=views)
            if downloads:
                self.funnel(day(1), path, "mac", download=downloads)
            if ai:
                self.google(day(1), path, ai=(0, ai))
        self.funnel(day(1), "/dl/mac", "mac", download=500)
        b = self.build()["blind_spots"]
        self.assertEqual([(r["page"], r["why"]) for r in b["rows"]],
                         [("/", ["rate", "volume"]), ("/integrations/github/", ["rate"])])
        self.assertEqual((b["status"], b["too_little_data"], b["ai_impressions_below"]),
                         ("ok", 2, 50))
        self.assertEqual(b["typical_intent_rate"], round(27 / 1039, 4))     # all but "/"
        self.assertEqual(b["rows"][1]["ai_impressions"], 0)
        self.assertEqual([r["page"] for r in self.build(min_ai=20)["blind_spots"]["rows"]],
                         ["/integrations/github/"])

    def test_winners_losers_and_decay(self):
        self.cover(PREV[0], END)
        for path, before, after in (("/", 1000, 1200), ("/new/", 0, 90), ("/down/", 100, 80),
                                    ("/slip/", 100, 81), ("/gone/", 60, 0), ("/tiny/", 1, 49),
                                    ("/flat/", 70, 70)):
            if before:
                self.google(day(30), path, ai=(0, before), overall=(before // 10, before, 5))
            if after:
                self.google(day(2), path, ai=(0, after), overall=(after // 10, after, 5))
        self.funnel(day(30), "/", pageview=100)
        self.funnel(day(30), "/", "mac", download=20)
        self.funnel(day(2), "/", pageview=100)
        self.funnel(day(2), "/", "mac", download=10)
        self.funnel(day(30), "/few/", pageview=19, download=9)
        self.funnel(day(2), "/few/", pageview=100)
        mv = self.build()["movers"]
        ai = mv["ai_impressions"]
        self.assertEqual([(r["page"], r["delta"], r["pct"]) for r in ai["winners"]],
                         [("/", 200, 20.0), ("/new/", 90, None)])
        self.assertEqual([(r["page"], r["delta"], r["pct"], r["decay"]) for r in ai["losers"]],
                         [("/gone/", -60, -100.0, True), ("/down/", -20, -20.0, True),
                          ("/slip/", -19, -19.0, False)])
        self.assertEqual([r["page"] for r in mv["search_clicks"]["losers"]], ["/down/", "/slip/"])
        rate = mv["intent_rate"]
        self.assertEqual([(r["page"], r["delta"], r["pct"], r["decay"]) for r in rate["losers"]],
                         [("/", -0.1, -50.0, True)])
        self.assertEqual(rate["winners"], [])

    def test_lists_are_cut_but_counted(self):
        self.cover(PREV[0], END)
        for i in range(aeo.LIMIT + 5):
            self.google(day(1), f"/p{i:02d}/", ai=(0, 100 + i))
        m = self.build()
        self.assertEqual((len(m["top_ai_pages"]["rows"]), m["top_ai_pages"]["total"]), (25, 30))
        self.assertEqual((len(m["movers"]["ai_impressions"]["winners"]),
                          m["movers"]["ai_impressions"]["winners_total"]), (25, 30))
        self.assertIn("pages: 25 of 30", aeo.render_md(m))


class TestHonesty(Store):
    """Unknown is never 0, and nothing is compared with a window that was not counted."""

    def test_empty_store_is_pending_everywhere(self):
        m = self.build()
        for w in ("current", "previous"):
            self.assertEqual({v["status"] for v in m[w]["coverage"].values()}, {"pending_data"})
        for k in ("top_ai_pages", "zero_click_ai", "blind_spots"):
            self.assertEqual((m[k]["status"], m[k]["rows"], m[k]["total"]),
                             ("pending_data", [], None), k)
        self.assertEqual({v["status"] for v in m["movers"].values()}, {"pending_data"})
        self.assertEqual({(c["status"], c["current"], c["pct"]) for c in m["site"].values()},
                         {("pending_data", None, None)})
        self.assertEqual(m["blind_spots"]["ai_impressions_below"], 50)
        md = aeo.render_md(m)
        self.assertNotRegex(md, r"\| 0 \||: 0\b|\| [\d.]+%|[+-][\d.]+%|None|nan")
        self.assertIn("Status: `pending_data` \u00b7 pages: \u2014", md)
        json.loads(aeo.render_json(m))

    def test_unread_ai_data_is_not_a_blind_spot(self):
        self.cover(PREV[0], END, ("search", "funnel"))
        self.funnel(day(1), "/", pageview=100)
        self.funnel(day(1), "/", "mac", download=20)
        m = self.build()
        self.assertEqual((m["blind_spots"]["status"], m["blind_spots"]["rows"]),
                         ("pending_data", []))
        self.assertIsNone(m["site"]["ai_share"]["current"])
        self.assertIsNone(m["site"]["non_ai_clicks"]["current"])
        self.cover(PREV[0], END)
        self.assertEqual([r["page"] for r in self.build()["blind_spots"]["rows"]], ["/"])

    def test_partial_window_scales_the_bar_and_compares_nothing(self):
        self.cover(PREV[0], PREV[1])
        self.cover(day(6), END)                                 # 7 of 28 days
        self.google(day(1), "/a/", ai=(0, 12), overall=(1, 40, 5))
        self.google(day(1), "/b/", ai=(0, 13), overall=(1, 40, 5))
        for p in ("/a/", "/b/"):
            self.funnel(day(1), p, pageview=50)
            self.funnel(day(1), p, "mac", download=5)
        m = self.build()
        self.assertEqual(m["current"]["coverage"]["ai"], {"days": 7, "of": 28, "status": "partial"})
        self.assertEqual(m["top_ai_pages"]["status"], "partial")
        b = m["blind_spots"]                                    # 50 a window is 12.5 a week
        self.assertEqual((b["status"], b["ai_impressions_below"]), ("partial", 12.5))
        self.assertEqual([r["page"] for r in b["rows"]], ["/a/"])
        self.assertEqual(m["site"]["ai_impressions"], {
            "status": "pending_data", "current": 25, "previous": 0, "delta": None, "pct": None})
        self.assertEqual(m["movers"]["ai_impressions"]["status"], "pending_data")
        # However low the bar, a page never shown is still a blind spot, and only that.
        self.funnel(day(1), "/c/", pageview=50)
        self.funnel(day(1), "/c/", "mac", download=5)
        b = self.build(min_ai=1)["blind_spots"]
        self.assertEqual((b["ai_impressions_below"], [r["page"] for r in b["rows"]]), (1, ["/c/"]))

    def test_previous_window_before_counting_started(self):
        self.cover(PREV[0], END)
        self.google(day(30), "/", ai=(1, 100), overall=(9, 100, 5))
        self.google(day(1), "/", ai=(1, 200), overall=(9, 200, 5))
        self.assertEqual(self.build()["site"]["ai_impressions"]["pct"], 100.0)
        # Launch day inside the previous window: a shorter span is never compared.
        m = self.build(since=dt.date(2026, 11, 1))
        self.assertEqual(m["counting_from"], "2026-11-01")
        self.assertEqual(m["previous"]["coverage"]["ai"], {"days": 24, "of": 28,
                                                           "status": "partial"})
        self.assertEqual({c["status"] for c in m["site"].values()}, {"not_comparable"})
        self.assertEqual({v["status"] for v in m["movers"].values()}, {"not_comparable"})
        self.assertIn("not_comparable", aeo.render_md(m))
        # The archive-and-reset cutoff counts the same; one in the current window empties
        # the days before it there too.
        db.meta_set(self.c, db.RESET_KEY, "2026-12-20")
        m = self.build()
        self.assertEqual(m["counting_from"], "2026-12-20")
        self.assertEqual(m["current"]["coverage"]["funnel"]["days"], 3)
        self.assertEqual(m["site"]["ai_impressions"]["status"], "pending_data")

    def test_one_source_behind_does_not_hide_the_others(self):
        self.cover(PREV[0], END, ("ai", "search"))
        self.cover(CUR[0], END, ("funnel",))
        self.google(day(1), "/", ai=(1, 60), overall=(9, 200, 5))
        m = self.build()
        self.assertEqual((m["site"]["ai_impressions"]["status"], m["site"]["pageviews"]["status"]),
                         ("ok", "not_comparable"))
        self.assertEqual(m["movers"]["intent_rate"]["status"], "not_comparable")
        r = by_page(m["top_ai_pages"])["/"]
        # Nothing recorded for the page: it may carry no counter, so not 0.
        self.assertIsNone(r["pageviews"])
        self.assertIn("| / | 60 | 1 | 1.7% | 30.0% | 9 |" + " \u2014 |" * 6,
                      aeo.render_md(m))
        self.assertEqual(m["data_through"], {"ai": "2026-12-22", "search": "2026-12-22",
                                             "funnel": "2026-12-22"})


class TestExperiment(Store):
    URLS = ["/integrations/github/", "/integrations/"]

    def check(self, shipped, **kw):
        return aeo.experiment(self.c, TODAY, kw.pop("urls", self.URLS), shipped, **kw)

    def test_equal_windows_around_the_ship_day(self):
        self.cover(dt.date(2026, 10, 1), END)
        shipped = dt.date(2026, 12, 8)
        self.google("2026-12-05", self.URLS[0], ai=(1, 40), overall=(5, 200, 8))
        self.google("2026-12-06", self.URLS[0], ai=(9, 999))        # in neither window
        self.google("2026-12-08", self.URLS[0], ai=(9, 999))        # the ship day itself
        self.google("2026-12-09", self.URLS[0], ai=(3, 60), overall=(8, 300, 5))
        self.google("2026-12-09", self.URLS[1], ai=(0, 10))
        self.google("2026-12-05", "/", ai=(0, 100))
        self.google("2026-12-09", "/", ai=(0, 110))
        self.google("2026-12-09", "sign.pill.dev/", ai=(0, 500))    # not the site
        m = self.check(shipped)
        self.assertEqual((m["days_settled"], m["checkpoint"]), (14, 14))
        self.assertEqual(m["before"]["window"], {"start": "2026-11-22", "end": "2026-12-05",
                                                 "days": 14})
        self.assertEqual(m["after"]["window"], {"start": "2026-12-09", "end": "2026-12-22",
                                                "days": 14})
        g = {x["page"]: x["changes"] for x in m["groups"]}
        self.assertEqual(list(g), self.URLS + ["all of them", "rest of pill.dev"])
        self.assertEqual(g[self.URLS[0]]["ai_impressions"], {
            "status": "ok", "current": 60, "previous": 40, "delta": 20, "pct": 50.0})
        self.assertEqual(g[self.URLS[0]]["search_position"]["delta"], -3.0)
        self.assertEqual((g[self.URLS[1]]["ai_impressions"]["previous"],
                          g[self.URLS[1]]["ai_impressions"]["pct"]), (0, None))
        self.assertEqual(g["all of them"]["ai_impressions"]["current"], 70)
        self.assertEqual(g["rest of pill.dev"]["ai_impressions"]["pct"], 10.0)
        md = aeo.render_md(m)
        self.assertIn("| AI impressions | 40 | 60 | +50.0% |", md)
        self.assertIn("| AI impressions | 0 | 10 | new |", md)
        self.assertIn("Checkpoint: +14d", md)

    def test_one_buttons_rate_before_and_after(self):
        self.cover(dt.date(2026, 11, 1), END)
        page, button = "/integrations/slack/", "cta:integration-install"
        for d, views, clicks, header in (("2026-12-05", 200, 10, 6), ("2026-12-09", 100, 9, 0)):
            self.funnel(d, page, pageview=views)
            self.funnel(d, page, button, click=clicks)
            if header:
                self.funnel(d, page, "cta:header-download", click=header)
        g = self.check(dt.date(2026, 12, 8), urls=[page])["groups"][0]
        self.assertEqual(g["install_buttons_per_100_pv"], {
            button: {"status": "ok", "current": 9.0, "previous": 5.0, "delta": 4.0, "pct": 80.0},
            "cta:header-download": {"status": "ok", "current": 0.0, "previous": 3.0, "delta": -3.0,
                                    "pct": -100.0}})
        self.assertEqual(g["changes"]["cta_clicks_per_100_pv"]["delta"], 1.0)
        md = aeo.render_md(self.check(dt.date(2026, 12, 8), urls=[page]))
        self.assertIn(f"| {button} / 100 views | 5 | 9 | +4.0 |", md)
        g = self.check(TODAY, urls=[page])["groups"][0]["install_buttons_per_100_pv"][button]
        self.assertEqual((g["status"], g["current"]), ("pending_data", None))

    def test_durability_check_reads_the_newest_window(self):
        self.cover(dt.date(2026, 8, 1), END)
        m = self.check(dt.date(2026, 10, 27), urls=["/"])
        self.assertEqual((m["days_settled"], m["checkpoint"]), (56, 56))
        self.assertEqual(m["after"]["window"], {"start": "2026-11-25", "end": "2026-12-22",
                                                "days": 28})
        self.assertEqual(m["before"]["window"], {"start": "2026-09-27", "end": "2026-10-24",
                                                 "days": 28})
        self.assertEqual([x["page"] for x in m["groups"]], ["/", "rest of pill.dev"])

    def test_before_any_settled_day_only_the_baseline_shows(self):
        self.cover(dt.date(2026, 11, 1), END)
        self.google("2026-12-20", "/", ai=(1, 70))
        for shipped in (dt.date(2026, 12, 23), END, TODAY):
            m = self.check(shipped, urls=["/"])
            self.assertIsNone(m["after"])
            self.assertEqual((m["days_settled"], m["checkpoint"]), (0, None))
            self.assertEqual(m["before"]["window"]["days"], 28)
            c = m["groups"][0]["changes"]["ai_impressions"]
            self.assertEqual((c["status"], c["current"], c["pct"]), ("pending_data", None, None))
        self.assertEqual(self.check(dt.date(2026, 12, 23), urls=["/"])["groups"][0]["changes"][
            "ai_impressions"]["previous"], 70)
        self.assertIn("| After | \u2014 | pending_data |", aeo.render_md(m))
        with self.assertRaisesRegex(net.GrowthError, "future"):
            self.check(TODAY + dt.timedelta(days=1))

    def test_a_baseline_from_before_counting_is_not_compared(self):
        self.cover(dt.date(2026, 11, 25), END)
        self.google("2026-12-09", "/", ai=(1, 70))
        m = self.check(dt.date(2026, 12, 8), urls=["/"])
        c = m["groups"][0]["changes"]["ai_impressions"]
        self.assertEqual((c["status"], c["current"], c["pct"]), ("not_comparable", 70, None))
        self.assertEqual(m["before"]["coverage"]["ai"], {"days": 11, "of": 14,
                                                         "status": "partial"})

    def test_urls(self):
        self.assertEqual(aeo.parse_urls(" /integrations/github, https://pill.dev/?a=1,/,"),
                         ["/integrations/github/", "/"])
        for bad in ("", " , ", "integrations", "https://sign.pill.dev/", "pill.dev/x"):
            with self.assertRaises(net.GrowthError):
                aeo.parse_urls(bad)


class TestCommand(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = os.path.join(tmp.name, "g.sqlite3")

    def run_cli(self, *argv, env=None):
        def offline(*a):
            raise AssertionError("aeo-report must not use the network")
        ctx = net.Ctx(transport=offline, env=env or {}, home="/nonexistent",
                      now=dt.datetime(2026, 12, 25, 12, tzinfo=dt.timezone.utc))
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = cli.main(["aeo-report", "--db", self.path] + list(argv), ctx)
        return code, out.getvalue(), err.getvalue()

    def test_reads_only_and_offline(self):
        code, out, _ = self.run_cli()
        self.assertEqual(code, 0)
        self.assertIn("pending_data", out)
        self.assertFalse(os.path.exists(self.path))
        c = db.open_db(self.path)
        c.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        c.close()
        with open(self.path, "rb") as f:
            before = f.read()
        code, out, _ = self.run_cli("--format", "json", "--days", "14", "--lag-days", "5",
                                    "--min-ai-impressions", "500",
                                    env={"PILL_GROWTH_SINCE": "2026-12-01"})
        m = json.loads(out)
        self.assertEqual((code, m["mode"], m["min_ai_impressions"], m["counting_from"]),
                         (0, "opportunities", 500, "2026-12-01"))
        self.assertEqual(m["current"]["window"], {"start": "2026-12-07", "end": "2026-12-20",
                                                  "days": 14})
        with open(self.path, "rb") as f:
            self.assertEqual(f.read(), before)

    def test_experiment_needs_both_flags(self):
        code, out, _ = self.run_cli("--urls", "/", "--since", "2026-12-10", "--format", "json")
        self.assertEqual((code, json.loads(out)["mode"]), (0, "experiment"))
        for argv in (["--urls", "/"], ["--since", "2026-12-10"]):
            code, out, err = self.run_cli(*argv)
            self.assertEqual((code, out), (1, ""))
            self.assertIn("both --urls and --since", err)
        for argv in (["--urls", "/", "--since", "soon"], ["--urls", "x", "--since", "2026-12-10"]):
            self.assertEqual(self.run_cli(*argv)[0], 1)
        for argv in (["--days", "0"], ["--lag-days", "-1"], ["--min-ai-impressions", "0"]):
            with self.assertRaises(SystemExit):
                self.run_cli(*argv)

    def test_help_names_the_flags(self):
        out = io.StringIO()
        with self.assertRaises(SystemExit), contextlib.redirect_stdout(out):
            cli.parser().parse_args(["aeo-report", "--help"])
        flags = set(re.findall(r"--[a-z-]+", out.getvalue()))
        self.assertLessEqual({"--days", "--lag-days", "--min-ai-impressions", "--format", "--urls",
                              "--since"}, flags)


if __name__ == "__main__":
    unittest.main()
