"""The founder growth funnel: one metrics pass over the store, rendered as Markdown or JSON.

`metrics(conn, start, end, scope)` is the single source of numbers for the founder
report, the investor report and the growth dashboard. It reads only aggregates: no
cohort hash, stargazer hash or session hash ever leaves it.

scope: `all` counts every release channel; `public` drops the internal dogfood
channel (`redpill`) from downloads, the active fleet, version adoption and the relay.
On the relay the two kinds of number are filtered differently:
- hub numbers (active hubs DAU/WAU/MAU and their daily average, series.hubs, new hubs,
  retention) go by the hub's cohort channel (db.recompute_relay_cohorts): once a hub
  reports `redpill` on any stored day, every one of its active days and its cohort
  leave the public scope, untagged days from before it upgraded included;
- event rollups (wae_relay_daily: tunnels, pair redirects, intensity, devices per hub)
  go by each event row's own channel tag only, so a dogfood hub's untagged events from
  before it upgraded stay counted.
`pair_redirect` is an anonymous browser redirect with no hub channel, so in `public`
the pair-to-tunnel ratio would set channel-filtered tunnels against unfiltered
redirects: it is None there, and given in `all` only. The relay's never-counted
channels (`internal`, `dev`) are dropped in every scope.

Dev hubs (`ua_version` 0.1.0) and Pill's own CI (`internal`) never count, in any scope. Nor do
the clicks and downloads our own browser tests left on the live site: they never reach the store
(wae.TEST_RUNS), and real visits with the same campaign tag do.

since (PILL_GROWTH_SINCE, the public launch day): no daily count before it is read and no
retention cohort predates it. A previous period that starts before it is not comparable
(previous_comparable): reports show no change against it rather than set a full period
against a shortened one. One exception: weekly and monthly active installs come from
calendar week and month buckets that the releases worker hashes whole, so the bucket
holding the launch day still counts hubs active earlier in that week or month.

Confirmed installs (`fleet.confirmed`, `prior_month`, `months`): hubs whose update checker
asked releases.pill.dev, in one calendar month. The hash that tells them apart is new each
month, so months are never added up, and a new one starts near 0. `fleet.lead` names the
month to lead with (lead_month): the month before, until the running one has reached it, so a
headline does not fall while a month fills up.

`fleet.cumulative` counts the same hubs across months, by a hash that does not rotate, from the
first day there was one (`since_day`). It starts near 0 too, so it takes the headline over from
the month only once it has reached it (`leads`; installs_lead). `fleet.baseline` is the last whole
month before that day: what the count across months is read against, and no part of it.

Every one of these hashes is of an address: a hub whose address changes counts again, and leaves
an inactive one behind, and the hubs behind one address count once. Say so where they are shown.
"""
import datetime as _dt
import json
import math
import re

from . import db
from .ghassets import parse_gh_asset
from .wae import (EXCLUDED_UAS, NON_FLEET_UAS, NON_HUB_UAS, STORES, TO_DATE, download_segments,
                  store_event)
from .net import GrowthError, parse_day
from .sources import STORES as APP_STORES, STORE_METRICS

SCOPES = ("public", "all")
INTERNAL_CHANNEL = "redpill"
SCROLL_DEPTHS = (25, 50, 75, 100)
INBOUND_LIMIT = 20
CAMPAIGN_LIMIT = 50
# The dashboard's channel names for workers/site-analytics/src/inbound.ts INBOUND_LINKS (by
# utm_source, equal to the slug); an unlisted source shows as itself.
CHANNEL_LABELS = {"x": "X", "github": "GitHub", "via": "Partner", "go": "Campaign"}
# The website's funnel actions, in the order a visitor meets them: (event, target, action,
# placement). The targets are the fixed names public/assets/analytics.js and the site Worker
# write, so nothing a visitor typed or followed can become a row. A press and the server's
# count of the same thing are separate lines and are never added up: a download request is
# not an install, and Discord, X and GitHub links are intent, not joins, follows or stars.
FUNNEL_CAMPAIGN_LIMIT = 200
FUNNEL_PAGES = ("/", "/support/", "/privacy/", "/terms/")   # any other path is "other"
FUNNEL_ACTIONS = (
    ("click", "cta:nav-demo", "Demo link", "Header"),
    ("click", "cta:film-open", "Film opened", "Hero"),
    ("demo", "film:playing", "Film playing", "Film"),
    ("demo", "film:ended", "Film finished", "Film"),
    ("click", "cta:film-direct", "Film file opened", "Film"),
    ("click", "cta:header-download", "Jump to download", "Header"),
    ("click", "cta:film-bar-download", "Jump to download", "Film bar"),
    ("click", "cta:film-end-download", "Jump to download", "Film end"),
    ("click", "cta:footer-download", "Jump to download", "Footer"),
    ("click", "hero-mac:mac", "macOS button", "Hero"),
    ("click", "dl:mac", "macOS button", "Download"),
    # The single Linux button until EXP-01: kept for the days that have it.
    ("click", "hero-linux:linux", "Linux button", "Hero"),
    ("click", "dl:linux", "Linux button", "Download"),
    ("click", "hero-ios:ios", "App Store button", "Hero"),
    ("click", "faq-ios:ios", "App Store link", "FAQ"),
    ("click", "support-ios:ios", "App Store link", "Support"),
    ("click", "dl:ios", "App Store button", "Download"),
    ("click", "hero-android:android", "Google Play button", "Hero"),
    ("click", "faq-android:android", "Google Play link", "FAQ"),
    ("click", "support-android:android", "Google Play link", "Support"),
    ("click", "dl:android", "Google Play button", "Download"),
    ("download", "mac", "Download request, macOS", "Server"),
    ("download", "linux", "Download request, Linux", "Server"),
    ("download", "releases", "Download request, all files", "Server"),
    ("download", "linux-x64-deb", "Download request, Linux x64 .deb", "Server"),
    ("download", "linux-x64-rpm", "Download request, Linux x64 .rpm", "Server"),
    ("download", "linux-x64-appimage", "Download request, Linux x64 AppImage", "Server"),
    ("download", "linux-arm64-deb", "Download request, Linux ARM64 .deb", "Server"),
    ("download", "linux-arm64-rpm", "Download request, Linux ARM64 .rpm", "Server"),
    ("download", "linux-arm64-appimage", "Download request, Linux ARM64 AppImage", "Server"),
    # Sent on to a store's page: a line of its own for each store, in no count of download requests.
    ("download", "ios", "App Store click", "Server"),
    ("download", "android", "Google Play click", "Server"),
) + tuple(row for slot, prefix in (("Hero", "hero-{}"), ("Download", "dl")) for row in (
    # The Linux packages: opening them is a look at the six files, a press on one asks for it. Neither
    # is homepage download intent (wae.py): only the Worker's own `download` rows above are.
    ("click", f"cta:{slot.lower()}-linux-options", "Linux packages opened", slot),
    *(("click", f"{prefix.format(key)}:{key}", f"Linux {name} button", slot) for key, name in (
        ("linux-x64-deb", "x64 .deb"), ("linux-x64-rpm", "x64 .rpm"),
        ("linux-x64-appimage", "x64 AppImage"), ("linux-arm64-deb", "ARM64 .deb"),
        ("linux-arm64-rpm", "ARM64 .rpm"), ("linux-arm64-appimage", "ARM64 AppImage"))),
)) + tuple((event, target.format(slot), action, slot.capitalize())
          for slot in ("hero", "download") for event, target, action in (
              ("click", "cta:{}-email-submit", "Email submitted"),
              ("email_link", "{}", "Email accepted"),
              ("handoff", "{}:send-error", "Email failed"),
              ("copy", "{}:download_link", "Link copied"),
              ("handoff", "{}:copy-error", "Copy failed"),
              ("click", "cta:{}-share-link", "Share requested"),
              ("handoff", "{}:shared", "Link shared"))) + (
    ("click", "cta:download-support", "Setup help", "Download"),
    ("click", "cta:footer-support", "Support", "Footer"),
    ("click", "cta:footer-press-kit", "Press kit", "Footer"),
    ("outbound", "hero:github-releases", "GitHub Releases mirror", "Hero"),
    ("outbound", "download:github-releases", "GitHub Releases mirror", "Download"),
    ("outbound", "download:discord", "Discord", "Download"),
    ("outbound", "footer:discord", "Discord", "Footer"),
    ("outbound", "footer:fdroid", "F-Droid", "Footer"),
    ("outbound", "footer:getapps", "Xiaomi GetApps", "Footer"),
    ("outbound", "support:discord", "Discord", "Support"),
    ("outbound", "header:github", "GitHub", "Header"),
    ("outbound", "footer:github", "GitHub", "Footer"),
    ("outbound", "support:issues", "GitHub Issues", "Support"),
    ("outbound", "support:docs", "Docs", "Support"),
    ("outbound", "footer:x", "X", "Footer"),
)
# A search query is about pill.dev when "pill" is a word of it: pill.dev, pill-hub,
# "pill cli"... but not pillow or spilled.
BRAND_RE = re.compile(r"(?<![a-z0-9])pill(?![a-z0-9])")
_NON_HUB = "(" + ", ".join(f"'{u}'" for u in NON_HUB_UAS) + ")"
_NON_FLEET = "(" + ", ".join(f"'{u}'" for u in NON_FLEET_UAS) + ")"
_COUNTED = "ua_version NOT IN (" + ", ".join(f"'{u}'" for u in EXCLUDED_UAS) + ")"
# As wae._fleet_where: a dogfood build is an install on its own channel only.
_FLEET_BUILD = f"(channel = '{INTERNAL_CHANNEL}' OR ua_version NOT LIKE '%-{INTERNAL_CHANNEL}%')"
# A file people install: the releases worker counts a release's .json manifests too.
_ARTIFACT = "kind = 'artifact_download' AND format != 'json'"
# One fetched by a non-hub client (browser, curl, brew...) is a new download. By a hub
# (pill-hub/<ver>), the desktop app (`desktop`) or the mobile app (`mobile`) it is an auto-update
# of an existing install.
_NEW_DOWNLOAD = f"{_ARTIFACT} AND ua_version IN {_NON_HUB}"
# What public/assets/analytics.js names a copied install command (`install_sh`, `brew`) or
# download link (`hero:download_link`; `download_link` before the box had a name). Never
# `text`, `code_snippet` or `pill_cli`: a sentence or a command for a hub already installed.
INSTALL_COPY = ("(target LIKE '%install%' OR target LIKE '%brew%' OR "
                "target = 'download_link' OR target LIKE '%:download_link')")
# A `download` row of wae_site_daily that is a visit to an app store's page (wae.STORES), so no
# download of a file: left out wherever those rows are counted as downloads.
STORE_CLICK = ("(event = 'download' AND target IN (" + ", ".join(f"'{t}'" for t in STORES) + "))")
# The stores only the site's footer links to: a press on the link (`outbound`), which has no /dl/
# address of its own. (target, the store's key in APP_STORES)
FOOTER_STORES = (("footer:fdroid", "fdroid"), ("footer:getapps", "xiaomi"))
STORE_IDS = {"ios": "app_store", "android": "google_play"}      # wae.STORES, by the same keys
# The daily series of the app stores: all of them together, then each. A day nobody read is None.
APP_SERIES = ("app_downloads",) + tuple(f"app_downloads_{s}" for s in APP_STORES)
# An inbound "campaign" that is a scanner's probe (/github/.env, /x/wp-login.php), never a
# link someone shared. The site Worker (inbound.ts validCampaign) refuses most of these now;
# the days it stored before, and what still comes in as ?utm_campaign=, are dropped here.
PROBE_RE = re.compile(
    r"^\.|\.\.|\.$|^(?:wp-(?:admin|content|includes|json|login)|cgi-bin|phpmyadmin)\b|"
    r"\.(?:env|php|git|ya?ml|json|xml|sql|bak|ini|conf|config|log|txt|zip|tar|gz|sh|cgi|aspx?|"
    r"jsp)$", re.I)
# EXP-01's stop rules: the relative lift to reach, and the fewest full days on each side.
INTENT_TARGET_LIFT = 0.15
INTENT_MIN_DAYS = 7
SINCE_ENV = "PILL_GROWTH_SINCE"


def since_from_env(env):
    """PILL_GROWTH_SINCE as a date (YYYY-MM-DD), or None when unset or blank."""
    v = (env.get(SINCE_ENV) or "").strip()
    return parse_day(v, SINCE_ENV) if v else None


def effective_since(conn, since):
    """The day counting starts: the later of `since` (PILL_GROWTH_SINCE) and the
    archive-and-reset cutoff (db.reset_before), as a date; None when neither is set.
    Retention cohorts, previous-period comparability and the live engaged-median floor
    all go by it, so a reset store needs no PILL_GROWTH_SINCE pinned for any of them."""
    return max(filter(None, (_date(since), _date(db.reset_before(conn)))), default=None)


def comparison_floor(conn, since):
    """The first day a previous period may start on: the later of effective_since and the
    first day the store counted anything (visits, downloads, installs or hubs; any data
    at all in a store without those). None for an empty store."""
    first = db.first_data_day(conn, db.COUNTED_TABLES) or db.first_data_day(conn)
    return max(filter(None, (effective_since(conn, since), _date(first))), default=None)


def previous_comparable(pstart, since):
    """Whether a previous period starting on `pstart` can be compared with the one after
    it: only when it lies wholly on or after `since` (pass comparison_floor, so a reset
    cutoff and the first day counted do too). One that starts earlier would be counted
    from `since` only, a shorter span set against a full one."""
    return not since or _date(pstart) >= _date(since)


def clamp_window(start, end, since):
    """[start, end] with start moved up to `since`. A window wholly before it comes back
    empty, as (since, end) with since > end."""
    if since and start < since:
        start = since
    return start, end


def check_scope(scope):
    if scope not in SCOPES:
        raise GrowthError(f"scope must be one of {', '.join(SCOPES)}")
    return scope


def relay_excluded_channels(scope):
    """The relay channels a scope leaves out: the never-counted ones always, and the
    dogfood channel too in `public`."""
    never = tuple(db.RELAY_IGNORED_CHANNELS)
    return ((INTERNAL_CHANNEL,) + never) if check_scope(scope) == "public" else never


def _sql_in(values):
    """('a', 'b') for constant channel names only (no caller text reaches the SQL)."""
    for v in values:
        if not re.match(r"^[a-z0-9_.-]+$", v):
            raise GrowthError(f"bad channel literal {v!r}")
    return "(" + ", ".join(f"'{v}'" for v in values) + ")"


def _rows(conn, sql, args=()):
    return [dict(r) for r in conn.execute(sql, args).fetchall()]


def _one(conn, sql, args=()):
    r = conn.execute(sql, args).fetchone()
    return 0 if r is None or r[0] is None else r[0]


def _n(v):
    """Counts as ints when whole (WAE weighted sums arrive as floats)."""
    if v is None:
        return 0
    return int(round(v)) if abs(v - round(v)) < 1e-9 else round(v, 2)


def is_probe(campaign):
    """Whether an inbound link's campaign is a scanner's probe (PROBE_RE)."""
    return bool(PROBE_RE.search(campaign or ""))


def _sum_known(values):
    """Their sum, or None when any is unknown (None): a total never leaves one out."""
    values = list(values)
    return None if None in values else sum(values)


def ratio(a, b, digits=4):
    return round(a / b, digits) if b else None


def pct_delta(cur, prev):
    """Exact period-over-period change in percent (one decimal); None when prev is 0 or less."""
    if cur is None or prev is None or prev <= 0:     # a net change can be below 0
        return None
    return round((cur - prev) * 100.0 / prev, 1)


def _date(v):
    return _dt.date.fromisoformat(v) if isinstance(v, str) else v


def metrics(conn, start, end, scope="all", cohort_start=None, since=None, full_end=None):
    """Every funnel number for [start, end] (UTC days, inclusive).

    cohort_start: retention counts only hubs first seen on or after this day. Without it,
    the left-censored cohort of the first day of relay data is left out.
    since: the launch day (PILL_GROWTH_SINCE). The window starts no earlier, and
    cohort_start is at least it. A window wholly before it counts nothing.
    cohort_start is also at least the archive-and-reset cutoff (db.reset_before), so hubs
    first seen before it stay out of retention and new_hubs even without since. The
    window itself is not clamped to the cutoff.
    full_end: the last full day, when the window runs into days still being collected (the
    dashboard's Live windows). Totals run through `end`. What part of a day would
    understate stops at full_end: per-day averages (unless the window holds no full day)
    and day-N retention, whose cohorts still list hubs first seen since.
    """
    check_scope(scope)
    start, end, since = _date(start), _date(end), _date(since)
    if end < start:
        raise GrowthError("window end is before its start")
    start, end = clamp_window(start, end, since)
    floor = effective_since(conn, since)
    if floor:
        cohort_start = max(_date(cohort_start) or floor, floor)
    s, e = start.isoformat(), end.isoformat()
    days = max((end - start).days + 1, 0)
    w = (s, e)
    full_end = min(_date(full_end) or end, end)
    avg_end = full_end if full_end >= start else end    # per-day averages: full days only
    avg_w, per_day = (s, avg_end.isoformat()), max((avg_end - start).days + 1, 1)
    chan = f" AND channel != '{INTERNAL_CHANNEL}'" if scope == "public" else ""
    no_relay = relay_excluded_channels(scope)
    relay_chan = f" AND channel NOT IN {_sql_in(no_relay)}"
    # An active hub-day counts when neither it nor its hub's cohort is on an excluded channel.
    hub_ok = (f"a.channel NOT IN {_sql_in(no_relay)} AND NOT EXISTS (SELECT 1 FROM "
              f"relay_cohorts c WHERE c.hub_cohort_hash = a.hub_cohort_hash AND c.channel IN "
              f"{_sql_in(no_relay)})")

    # 1. Discovery ---------------------------------------------------------------
    search = {}
    for eng in ("gsc", "bing"):
        tot = _rows(conn, "SELECT SUM(clicks) c, SUM(impressions) i FROM search_daily WHERE "
                    "engine = ? AND query = '*' AND day BETWEEN ? AND ?", (eng, s, e))[0]
        if tot["i"] is None:
            tot = _rows(conn, "SELECT SUM(clicks) c, SUM(impressions) i FROM search_daily WHERE "
                        "engine = ? AND query != '*' AND day BETWEEN ? AND ?", (eng, s, e))[0]
        brand = {"c": 0, "i": 0}
        for r in _rows(conn, "SELECT query, SUM(clicks) c, SUM(impressions) i FROM search_daily "
                       "WHERE engine = ? AND query != '*' AND day BETWEEN ? AND ? "
                       "GROUP BY query", (eng, s, e)):
            if BRAND_RE.search((r["query"] or "").lower()):
                brand["c"] += r["c"] or 0
                brand["i"] += r["i"] or 0
        top = _rows(conn, "SELECT query, SUM(clicks) clicks, SUM(impressions) impressions FROM "
                    "search_daily WHERE engine = ? AND query != '*' AND day BETWEEN ? AND ? "
                    "GROUP BY query ORDER BY clicks DESC, impressions DESC, query LIMIT 10",
                    (eng, s, e))
        search[eng] = {"clicks": _n(tot["c"]), "impressions": _n(tot["i"]),
                       "ctr": ratio(tot["c"] or 0, tot["i"] or 0),
                       "brand_clicks": _n(brand["c"]), "brand_impressions": _n(brand["i"]),
                       "top_queries": [{"query": r["query"], "clicks": _n(r["clicks"]),
                                        "impressions": _n(r["impressions"])} for r in top]}

    traffic = {}
    for r in _rows(conn, "SELECT repo, kind, SUM(count) c, SUM(uniques) u FROM gh_traffic_daily "
                   "WHERE day BETWEEN ? AND ? GROUP BY repo, kind ORDER BY repo, kind", w):
        traffic.setdefault(r["repo"], {})[r["kind"]] = {"count": _n(r["c"]),
                                                       "daily_uniques": _n(r["u"])}
    gh_refs = _rows(conn, "SELECT referrer, SUM(count) count, SUM(uniques) uniques FROM "
                    "gh_referrers_daily WHERE day = (SELECT MAX(day) FROM gh_referrers_daily "
                    "WHERE day BETWEEN ? AND ?) GROUP BY referrer ORDER BY count DESC, referrer "
                    "LIMIT 10", w)
    repos = {}
    for (repo,) in conn.execute("SELECT DISTINCT repo FROM gh_repo_daily WHERE day <= ? "
                                "ORDER BY repo", (e,)):
        last = _rows(conn, "SELECT stars, forks, subscribers, open_issues FROM gh_repo_daily "
                     "WHERE repo = ? AND day <= ? ORDER BY day DESC LIMIT 1", (repo, e))[0]
        base = _rows(conn, "SELECT stars, forks FROM gh_repo_daily WHERE repo = ? AND day < ? "
                     "ORDER BY day DESC LIMIT 1", (repo, s))
        # No snapshot before the window (the first one is in it): the stars given in it, as
        # new_stars counts them.
        gained = last["stars"] - base[0]["stars"] if base else _one(
            conn, "SELECT COUNT(*) FROM gh_stargazers WHERE repo = ? AND day BETWEEN ? AND ?",
            (repo, s, e))
        repos[repo] = {"stars": last["stars"], "forks": last["forks"],
                       "watchers": last["subscribers"], "open_issues": last["open_issues"],
                       "stars_gained": gained,
                       "forks_gained": None if not base else last["forks"] - base[0]["forks"]}
    star_days = _rows(conn, "SELECT day, COUNT(*) n FROM gh_stargazers WHERE day BETWEEN ? AND ? "
                      "GROUP BY day ORDER BY n DESC, day", w)
    new_stars = sum(r["n"] for r in star_days)
    discovery = {
        "search": search, "github_traffic": traffic,
        "github_top_referrers": [{"referrer": r["referrer"], "count": _n(r["count"]),
                                  "uniques": _n(r["uniques"])} for r in gh_refs],
        "github_repos": repos,
        "stars_total": sum(v["stars"] or 0 for v in repos.values()),
        "new_stars": new_stars,
        "stars_per_day": round(sum(r["n"] for r in star_days if r["day"] <= avg_w[1])
                               / per_day, 2),
        "peak_star_day": star_days[0] if star_days else None,
    }
    discovery["x"], x_series = x_account(conn, start, end, floor, full_end)

    # 2. Website --------------------------------------------------------------------
    ev = {r["event"]: r for r in _rows(
        conn, "SELECT event, SUM(events_count) events, SUM(unique_sessions) sessions, "
        "SUM(engaged_ms_sum) engaged FROM wae_site_totals_daily WHERE day BETWEEN ? AND ? "
        "GROUP BY event", w)}

    def evn(name, field="events"):
        return _n((ev.get(name) or {}).get(field) or 0)

    pv_sessions = evn("pageview", "sessions")

    def top_site(col, event, extra="", limit=10):
        return [{col: r["k"], "events": _n(r["n"]), "sessions": _n(r["u"])} for r in _rows(
            conn, f"SELECT {col} k, SUM(events_count) n, SUM(unique_sessions) u FROM "
            f"wae_site_daily WHERE event = ? AND {col} != '' {extra} AND day BETWEEN ? AND ? "
            f"GROUP BY {col} ORDER BY n DESC, {col} LIMIT {int(limit)}", (event, s, e))]

    scroll = {int(r["depth"]): r for r in _rows(
        conn, "SELECT depth, SUM(unique_sessions) sessions FROM wae_site_scroll_daily WHERE "
        "day BETWEEN ? AND ? GROUP BY depth", w)}
    engaged_n = (ev.get("engaged") or {}).get("events") or 0
    install_copies = _one(conn, f"SELECT SUM(events_count) FROM wae_site_daily WHERE event = "
                          f"'copy' AND {INSTALL_COPY} AND day BETWEEN ? AND ?", w)
    probes, probe_sessions = inbound_probes(conn, s, e)
    website = {
        # Session hashes rotate daily: a sum over days counts visitor-days, not people.
        # Pageview sessions only: curl fetching install.sh is not a visitor.
        "pageviews": evn("pageview"), "visitor_days": pv_sessions,
        "pageview_sessions": pv_sessions, "all_event_sessions": evn("*", "sessions"),
        "top_referrers": top_site("referrer_host", "pageview"),
        "top_utm_sources": top_site("utm_source", "pageview"),
        "top_utm_campaigns": top_site("utm_campaign", "pageview"),
        "top_paths": top_site("path", "pageview"),
        "scroll_funnel": [{"depth": d, "sessions": _n((scroll.get(d) or {}).get("sessions") or 0),
                           "rate": ratio((scroll.get(d) or {}).get("sessions") or 0, pv_sessions)}
                          for d in SCROLL_DEPTHS],
        "engaged_avg_ms": _n(((ev.get("engaged") or {}).get("engaged") or 0) / engaged_n)
        if engaged_n else None,
        "engaged_median_ms": None,
        "demo_interactions": evn("demo"), "cta_clicks": evn("click"),
        "top_ctas": top_site("target", "click"),
        "copy_clicks": evn("copy"), "install_command_copies": _n(install_copies),
        "outbound_clicks": evn("outbound"), "top_outbound": top_site("target", "outbound", limit=5),
        # Files for a computer. A visit to an app store's page is in none of the three.
        "download_clicks": evn("download"), "download_sessions": evn("download", "sessions"),
        "download_conversion": ratio(evn("download", "sessions"), pv_sessions),
        # Looks at a store's page, never installs (app_downloads has those). The App Store always
        # has its line; another store once somebody opened its page.
        "store_clicks": [{"target": t, "id": STORE_IDS[t], "store": name, "via": f"/dl/{t}",
                          "clicks": evn(store_event(t)),
                          "sessions": evn(store_event(t), "sessions")}
                         for t, name in STORES.items() if t == "ios" or evn(store_event(t))]
        + footer_store_clicks(conn, s, e),
        "install_sh_fetches": evn("install_sh"), "install_ps1_fetches": evn("install_ps1"),
        # Inbound short links (pill.dev/x, /github...) and emailed download links (site worker).
        # Scanner probes left out, as in the tables below.
        "inbound_clicks": _n(max(evn("inbound") - probes, 0)),
        "inbound_sessions": _n(max(evn("inbound", "sessions") - probe_sessions, 0)),
        "email_links_sent": evn("email_link"),
        "email_link_sessions": evn("email_link", "sessions"),
        "inbound_links": inbound_links(conn, s, e),
        "inbound_campaigns": inbound_campaigns(conn, s, e),
        "funnel_actions": funnel_actions(conn, s, e),
    }

    # 3. Downloads & installs ------------------------------------------------------
    # Unique downloads are the one download figure: people, not requests, which a retry or a
    # resumed download multiplies. GitHub only gives a count per asset, and mirrors and
    # scrapers fetch every asset of a release alike, so GitHub's figure is kept apart: never
    # in the total, the breakdowns or the daily series.
    people = unique_downloads(conn, s, e, scope)

    def unique(segment):
        return _n(sum(people.get(segment, {}).values()))

    def split(name):
        got = [(k.split(":", 1)[1], unique(k)) for k in people if k.startswith(name + ":")]
        rows = sorted((kv for kv in got if kv[1]), key=lambda kv: (-kv[1], kv[0]))
        return [{name: k, "downloads": v} for k, v in rows[:15]]

    hub_updates = _n(_one(conn, f"SELECT SUM(events_count) FROM wae_releases_daily WHERE "
                                f"{_ARTIFACT} AND ua_version NOT IN {_NON_HUB} AND {_COUNTED} "
                                f"AND day BETWEEN ? AND ?{chan}", w))
    scripts = _n(_one(conn, f"SELECT SUM(events_count) FROM wae_releases_daily WHERE kind = "
                            f"'install_script' AND {_COUNTED} AND day BETWEEN ? AND ?{chan}", w))
    gh = gh_release_downloads(conn, s, e, scope)
    brew = _rows(conn, "SELECT cask, installs_30d, installs_90d, installs_365d FROM "
                 "homebrew_daily h WHERE day = (SELECT MAX(day) FROM homebrew_daily WHERE "
                 "cask = h.cask AND day BETWEEN ? AND ?) ORDER BY cask", w)
    gh_by_os = {}
    for r in gh["rows"]:
        gh_by_os[r["os"]] = gh_by_os.get(r["os"], 0) + r["n"]
    downloads = {
        "unique_downloads": unique("all"),
        # Homebrew's cask fetches its .dmg from releases.pill.dev: already inside
        # unique_downloads, shown apart and never added on top.
        "homebrew_downloads": unique("client:brew"),
        "releases_hub_updates": hub_updates,
        # install.sh and install.ps1 on pill.dev (site worker) and install scripts on
        # releases.pill.dev (releases worker). Not added to downloads: the binary each
        # install fetches is already counted there.
        "install_script_fetches": scripts + evn("install_sh") + evn("install_ps1"),
        "install_scripts": {"install_sh": evn("install_sh"), "install_ps1": evn("install_ps1"),
                            "releases": scripts},
        # Installable packages only (ghassets): checksums, signatures, manifests,
        # provenance, VM images and the desktop and mobile update payloads are not downloads.
        "github_release_downloads": _n(gh["total"]),
        "github_release_by_repo": {k: _n(v) for k, v in sorted(gh["by_repo"].items())},
        "github_release_by_os": [{"os": k, "downloads": _n(v)} for k, v in sorted(
            gh_by_os.items(), key=lambda kv: (-kv[1], kv[0]))],
        "github_release_excluded_downloads": _n(gh["excluded"]),
        "by_os": split("os"), "by_arch": split("arch"), "by_format": split("format"),
        "by_version": split("version"),
        "homebrew": [dict(r) for r in brew],
    }

    # The mobile app, as its stores count it: a figure of its own. unique_downloads is people who
    # fetched a file from releases.pill.dev, which no store does.
    apps, app_series = app_downloads(conn, start, end)
    combined = {"desktop": downloads["unique_downloads"], "mobile": apps["total"],
                "total": None if apps["total"] is None
                else downloads["unique_downloads"] + apps["total"]}

    # 4. Active installed fleet ------------------------------------------------------
    def period(kind):
        # A window wholly before `since` has no bucket of its own.
        return fleet_period(conn, kind, s, e, chan) if days else {}

    dau_avg = {r["channel"]: round(r["n"] / per_day, 1) for r in _rows(
        conn, f"SELECT channel, SUM(unique_hubs) n FROM wae_releases_fleet_periods WHERE "
        f"period_kind = 'day' AND period_key BETWEEN ? AND ?{chan} GROUP BY channel "
        f"ORDER BY channel", avg_w)}
    hub_only = f" AND ua_version NOT IN {_NON_FLEET} AND {_COUNTED} AND {_FLEET_BUILD}"
    last_check = _one(conn, f"SELECT MAX(day) FROM wae_releases_daily WHERE kind = "
                      f"'channel_check' AND day BETWEEN ? AND ?{chan}{hub_only}", w) or None
    adoption = _rows(conn, f"SELECT ua_version version, channel, SUM(unique_day_hashes) "
                     f"installs FROM wae_releases_daily WHERE kind = 'channel_check' AND day = "
                     f"?{chan}{hub_only} GROUP BY ua_version, channel ORDER BY installs DESC, "
                     f"version LIMIT 15", (last_check,)) if last_check else []
    tar_macos, tar_linux = unique("tarball:macos"), unique("tarball:linux")
    dau, wau, mau = period("day"), period("week"), period("month")
    fleet = {
        "dau": dau, "wau": wau, "mau": mau, "dau_avg": dau_avg,
        "dau_total": _sum_known(v["installs"] for v in dau.values()),
        "wau_total": _sum_known(v["installs"] for v in wau.values()),
        "mau_total": _sum_known(v["installs"] for v in mau.values()) if _month_read(
            conn, end) else None,
        "dau_avg_total": round(sum(dau_avg.values()), 1),
        "version_adoption_day": last_check,
        "version_adoption": [{"version": r["version"] or "unknown", "channel": r["channel"],
                              "installs": r["installs"]} for r in adoption],
        "tarball_macos": tar_macos, "tarball_linux": tar_linux,
        "tarball_macos_linux_ratio": ratio(tar_macos, tar_linux, 2),
        **confirmed_installs(conn, start, end, full_end, floor, chan),
    }

    # 5. pill.link remote usage & retention -------------------------------------------
    def hubs_since(n):
        first = end - _dt.timedelta(days=n - 1)
        if since and first < since:
            first = since
        return _one(conn, f"SELECT COUNT(DISTINCT a.hub_cohort_hash) FROM relay_active_days a "
                    f"WHERE a.day BETWEEN ? AND ? AND {hub_ok}", (first.isoformat(), e))

    relay_ev = {r["event"]: r for r in _rows(
        conn, f"SELECT event, SUM(events_count) n, SUM(events_count * avg_active_clients) ac "
        f"FROM wae_relay_daily WHERE day BETWEEN ? AND ?{relay_chan} GROUP BY event", w)}

    def rn(name):
        return _n((relay_ev.get(name) or {}).get("n") or 0)

    hb = relay_ev.get("hub_heartbeat") or {}
    intensity = _rows(conn, f"SELECT intensity_bucket bucket, SUM(events_count) windows FROM "
                      f"wae_relay_daily WHERE event = 'hub_heartbeat' AND intensity_bucket != '' "
                      f"AND day BETWEEN ? AND ?{relay_chan} GROUP BY intensity_bucket", w)
    order = {"idle": 0, "light": 1, "moderate": 2, "heavy": 3}
    intensity.sort(key=lambda r: order.get(r["bucket"], 9))
    hub_days = _one(conn, f"SELECT COUNT(*) FROM relay_active_days a WHERE a.day BETWEEN ? "
                    f"AND ? AND {hub_ok}", avg_w)
    if cohort_start:
        cs = cohort_start if isinstance(cohort_start, _dt.date) else \
            _dt.date.fromisoformat(cohort_start)
        ret = db.retention(conn, full_end, cohort_since=max(cs, end - _dt.timedelta(days=365)),
                           cohort_until=end, exclude_channel=no_relay)
        new_hubs = _one(conn, f"SELECT COUNT(*) FROM relay_cohorts WHERE first_seen_day "
                        f"BETWEEN ? AND ? AND first_seen_day >= ?{relay_chan}",
                        w + (cs.isoformat(),))
    else:
        ret = db.retention(conn, full_end, cohort_since=end - _dt.timedelta(days=365),
                           cohort_until=end, exclude_first_day=True, exclude_channel=no_relay)
        new_hubs = _one(conn, f"SELECT COUNT(*) FROM relay_cohorts WHERE first_seen_day "
                        f"BETWEEN ? AND ? AND first_seen_day != ?{relay_chan}",
                        w + (db.first_relay_day(conn) or "",))

    def hubs_ever(first):
        """Distinct remote hubs active from `first` on, never from before counting started."""
        first = max(filter(None, (first, floor)), default=_dt.date.min)
        return _one(conn, f"SELECT COUNT(DISTINCT a.hub_cohort_hash) FROM relay_active_days a "
                    f"WHERE a.day BETWEEN ? AND ? AND {hub_ok}", (first.isoformat(), e))

    # Nothing ever read of the relay is unknown, not 0. Read with nobody on it, it is 0.
    unread = db.first_relay_day(conn) is None and not _one(
        conn, "SELECT EXISTS (SELECT 1 FROM wae_relay_daily)")

    def read(n):
        return None if unread else n

    ever, week, day = map(read, (
        hubs_ever(None), hubs_ever(end - _dt.timedelta(days=6)), hubs_ever(end)))
    relay = {
        "hubs_dau": read(hubs_since(1)), "hubs_wau": read(hubs_since(7)),
        "hubs_mau": read(hubs_since(30)),
        # A hub keeps its cohort hash from month to month, so these do not start over. Whatever
        # the window, they count from counting's own start through its last day.
        "confirmed_all_time": {
            "since": floor.isoformat() if floor else None, "total": ever,
            "active_7d": week, "inactive_7d": _less(ever, week),
            "active_1d": day, "inactive_1d": _less(ever, day)},
        "hubs_dau_avg": read(round(hub_days / per_day, 1)),
        "new_hubs": read(new_hubs),
        "tunnels_opened": read(rn("tunnel_open")), "pair_redirects": read(rn("pair_redirect")),
        # Tunnels opened per pair redirect: a multiple, not a rate (one pairing opens many).
        # Redirects carry no hub channel: a public ratio would mix bases (see the module doc).
        "pair_to_tunnel": (None if scope == "public"
                           else ratio(rn("tunnel_open"), rn("pair_redirect"))),
        "devices_per_hub": round(hb["ac"] / hb["n"], 2) if hb.get("n") else None,
        "intensity": [{"bucket": r["bucket"], "windows": _n(r["windows"])} for r in intensity],
        "retention": ret,
    }

    # Each headline's own days: a series adds up to the figure it is drawn under.
    copies = dict(map(tuple, _series(
        conn, f"SELECT day, SUM(events_count) v FROM wae_site_daily WHERE event = 'copy' AND "
        f"{INSTALL_COPY} AND day BETWEEN ? AND ? GROUP BY day", w, start, end)))
    series = {
        "pageviews": _series(conn, "SELECT day, SUM(events_count) v FROM wae_site_totals_daily "
                             "WHERE event = 'pageview' AND day BETWEEN ? AND ? GROUP BY day", w,
                             start, end),
        "visitors": _series(conn, "SELECT day, SUM(unique_sessions) v FROM wae_site_totals_daily "
                            "WHERE event = 'pageview' AND day BETWEEN ? AND ? GROUP BY day", w,
                            start, end),
        "intent": [[d, copies[d] + n] for d, n in _series(
            conn, "SELECT day, SUM(events_count) v FROM wae_site_totals_daily WHERE event = "
            "'download' AND day BETWEEN ? AND ? GROUP BY day", w, start, end)],
        # Hubs that asked for an update that day: over the full days, dau_avg's own sum.
        "installs": _series(conn, f"SELECT period_key day, SUM(unique_hubs) v FROM "
                            f"wae_releases_fleet_periods WHERE period_kind = 'day' AND "
                            f"period_key BETWEEN ? AND ?{chan} GROUP BY period_key", w,
                            start, end),
        "downloads": [[d, _n(people.get("all", {}).get(d))] for d in db.day_list(start, end)],
        "hubs": [[d, read(n)] for d, n in _series(
            conn, f"SELECT a.day day, COUNT(*) v FROM relay_active_days a WHERE "
            f"a.day BETWEEN ? AND ? AND {hub_ok} GROUP BY a.day", w, start, end)],
        "stars": _series(conn, "SELECT day, COUNT(*) v FROM gh_stargazers WHERE day BETWEEN ? "
                         "AND ? GROUP BY day", w, start, end),
        # A day nobody read is unknown (None), never 0.
        **{k: [[d, by_day.get(d)] for d in db.day_list(start, end)]
           for k, by_day in {**x_series, **app_series}.items()},
    }
    return {"window": {"start": s, "end": e, "days": days}, "scope": scope,
            "discovery": discovery, "website": website, "downloads": downloads,
            "app_downloads": apps, "combined_downloads": combined,
            "fleet": fleet, "relay": relay, "series": series}


def footer_store_clicks(conn, s, e):
    """website.store_clicks's rows of the stores in FOOTER_STORES that were opened. They are
    `outbound` events too, and in no download figure. `sessions` is added up over pages and
    referrers, so somebody who pressed one link on two pages is in it twice."""
    got = {r["target"]: r for r in _rows(
        conn, "SELECT target, SUM(events_count) n, SUM(unique_sessions) u FROM wae_site_daily "
        "WHERE event = 'outbound' AND target IN (?, ?) AND day BETWEEN ? AND ? GROUP BY target",
        tuple(t for t, _store in FOOTER_STORES) + (s, e))}
    return [{"target": t, "id": store, "store": APP_STORES[store][0], "via": "footer",
             "clicks": _n(got[t]["n"]), "sessions": _n(got[t]["u"])}
            for t, store in FOOTER_STORES if t in got and got[t]["n"]]


def app_downloads(conn, start, end):
    """The mobile app's downloads in [start, end] as its stores count them, from store_daily:
    (figures, {series: {day: count}}).

    Every store of APP_STORES has a row, one nobody read yet included:

      figure     what `count` is: `first_downloads`, or `unsplit_downloads` for a store that does
                 not say which are first-time (they may hold updates); None when nothing was read
      count      its sum over the window's days that were read (`days`), None when none was
      in_total   whether it is in `total`: first-time downloads only
      redownloads, updates, uninstalls    beside it, as the store gives them, else None
      last_day   the newest day read by the window's end: how fresh the store is

    `total` is None when no counted store was read in the window. `whole` says that each of them
    was read on every day of it. `last_day` is the newest day any of them was read, and `through`
    the last one all of them reach: after it, a day's sum still lacks a store. `configured_stores`
    are those with a figure of their own, counted or not. Days are each store's own (Pacific Time for Apple and Google).
    """
    s, e = start.isoformat(), end.isoformat()
    span = max((end - start).days + 1, 0)
    known = dict(conn.execute(
        "SELECT store, MAX(metric = 'first_downloads') FROM store_daily WHERE metric IN "
        "('first_downloads', 'unsplit_downloads') GROUP BY store").fetchall())
    last = {(r[0], r[1]): r[2] for r in conn.execute(
        "SELECT store, metric, MAX(day) FROM store_daily WHERE day <= ? GROUP BY store, metric",
        (e,))}
    got, series = {}, {k: {} for k in APP_SERIES}
    for day, store, metric, value in conn.execute(
            "SELECT day, store, metric, value FROM store_daily WHERE day BETWEEN ? AND ? "
            "ORDER BY day", (s, e)):
        got.setdefault((store, metric), {})[day] = value
    rows, total = [], []
    for store, (label, platform) in APP_STORES.items():
        first = known.get(store)
        figure = None if first is None else STORE_METRICS[0 if first else 1]
        by_day = got.get((store, figure), {})
        beside = {m: got.get((store, m)) for m in STORE_METRICS[2:]}
        rows.append({
            "store": store, "label": label, "platform": platform, "figure": figure,
            "count": _n(sum(by_day.values())) if by_day else None, "in_total": bool(first),
            **{m: _n(sum(days.values())) if days else None for m, days in beside.items()},
            "days": len(by_day), "last_day": last.get((store, figure))})
        series[f"app_downloads_{store}"] = {d: _n(v) for d, v in by_day.items()}
        if first:
            total.append(rows[-1])
            for d, v in by_day.items():
                series["app_downloads"][d] = _n(series["app_downloads"].get(d, 0) + v)
    counts = [r["count"] for r in total if r["count"] is not None]
    reach = [r["last_day"] for r in total]
    return {"total": sum(counts) if counts else None, "stores": rows,
            "configured_stores": [r["store"] for r in rows if r["figure"]],
            "last_day": max(filter(None, reach), default=None),
            "whole": bool(total) and span > 0 and all(r["days"] == span for r in total),
            "through": min(reach) if reach and None not in reach else None}, series


def app_downloads_pair(cur, prev):
    """(this window's app downloads, the ones of the window before) to set side by side. The
    second is None unless the stores were read on every day of both: a day still to come from a
    store is no fall. Takes two metrics(), `prev` None when there is no comparable window."""
    apps = cur["app_downloads"]
    past = prev["app_downloads"] if prev is not None else None
    return apps["total"], past["total"] if past and apps["whole"] and past["whole"] else None


def fleet_period(conn, kind, s, e, chan=""):
    """{channel: {installs, period}} of the day, week or month that holds the window's last
    day `e`, counting no day after it. `chan` is metrics()'s channel filter. With no row for that
    day or week, the latest in the window stands in. Never for a month, which is shown by its
    name: another's count under it would be wrong, so there is none.

    An open week or month is stored whole through its last sync, days after `e` included.
    Unless that sync was no later than `e`, what counts is its count to date
    (wae.TO_DATE). A day rolled up before those were kept is worked out: the count is at
    least the busiest stored day's, and at most the days' sum or the whole bucket. When
    the two meet that is the count, else it is unknown (None), never a figure that takes
    in hubs first seen later.
    """
    table = "wae_releases_fleet_periods"
    rows = _rows(conn, f"SELECT * FROM {table} WHERE period_kind = ? AND period_start = (SELECT "
                 f"MAX(period_start) FROM {table} WHERE period_kind = ? AND period_start <= ? "
                 f"AND period_end >= ?) ORDER BY channel",
                 (kind, kind, e, e if kind == "month" else s))
    if not rows:
        return {}
    key, first, last = (rows[0][k] for k in ("period_key", "period_start", "period_end"))

    def shown(found):
        return {c: {"installs": n, "period": key} for c, n in found}

    def counted(where, args):
        return shown(conn.execute(f"SELECT channel, unique_hubs FROM {table} WHERE {where}{chan} "
                                  f"ORDER BY channel", args).fetchall())

    if last <= e or max(r["updated_at"] or "" for r in rows)[:10] <= e:
        return counted("period_kind = ? AND period_key = ?", (kind, key))
    to_date = conn.execute(f"SELECT MAX(period_key) FROM {table} WHERE period_kind = ? AND "
                           f"period_start = ? AND period_key <= ?",
                           (TO_DATE[kind], first, e)).fetchone()[0]
    if to_date:
        return counted("period_kind = ? AND period_key = ?", (TO_DATE[kind], to_date))
    whole = {r["channel"]: r["unique_hubs"] for r in rows}
    return shown((c, low if low == min(total, whole.get(c, total)) else None)
                 for c, low, total in conn.execute(
        f"SELECT channel, MAX(unique_hubs), SUM(unique_hubs) FROM {table} WHERE period_kind = "
        f"'day' AND period_key BETWEEN ? AND ?{chan} GROUP BY channel ORDER BY channel",
        (first, e)).fetchall())


def _less(total, part):
    """What is left of `total` without `part`; None when either is unknown."""
    return None if total is None or part is None else total - part


def _month_read(conn, day):
    """Whether the month that holds `day` is stored, on any channel. One that is not is unknown,
    one stored for another channel alone is 0."""
    return bool(_one(conn, "SELECT COUNT(*) FROM wae_releases_fleet_periods WHERE period_kind = "
                     "'month' AND period_key = ?", (day.isoformat()[:7],)))


def _month_end(day):
    return (day.replace(day=28) + _dt.timedelta(days=4)).replace(day=1) - _dt.timedelta(days=1)


def month_installs(conn, first, end, full_end, floor=None, chan=""):
    """The hubs the update checker confirmed in the calendar month starting on `first`, no day
    after `end` counted. `chan` is metrics()'s channel filter, `floor` the day counting starts.

      period_end    the last day counted
      complete      whether that is the month's own last, and was read in full (`full_end`): a month
                    is not over on its last day, nor after it while that day is still to be read
      total         distinct hubs seen in the month
      active        those of them seen on `active_day`, the last day any hub was
      inactive      the rest: seen earlier in the month, not on that day
      avg_daily     hubs a day, over the month's full days since counting started
      by_channel    {channel: {total, active, inactive}}, which add up to the three above

    A count nobody read is None, and so is what is worked out from it: never 0.
    """
    table = "wae_releases_fleet_periods"
    last = min(_month_end(first), end)
    over = last == _month_end(first) and last <= full_end
    lo, hi = max(filter(None, (first, floor))).isoformat(), last.isoformat()
    if lo > hi:                             # all of it from before counting started
        return {"period": hi[:7], "period_start": first.isoformat(), "period_end": hi,
                "complete": over, "total": None, "active": None,
                "inactive": None, "active_day": None, "avg_daily": None, "by_channel": {}}
    active_day = _one(conn, f"SELECT MAX(period_key) FROM {table} WHERE period_kind = 'day' AND "
                      f"period_key BETWEEN ? AND ?", (lo, hi)) or None
    on_day = dict(conn.execute(f"SELECT channel, unique_hubs FROM {table} WHERE period_kind = "
                               f"'day' AND period_key = ?{chan}", (active_day,)).fetchall())
    month = {c: v["installs"] for c, v in
             fleet_period(conn, "month", first.isoformat(), hi, chan).items()}
    by_channel = {}
    for c in sorted(set(month) | set(on_day)):
        total, active = month.get(c), on_day.get(c, 0) if active_day else None
        if total is not None and active is not None:
            active = min(active, total)     # both are estimates: a part is never above its whole
        by_channel[c] = {"total": total, "active": active, "inactive": _less(total, active)}
    total = _sum_known(v["total"] for v in by_channel.values()) if _month_read(
        conn, first) else None
    active = _sum_known(v["active"] for v in by_channel.values()) if active_day else None
    full = min(last, full_end)
    days = (full - _date(lo)).days + 1
    hubs = _one(conn, f"SELECT SUM(unique_hubs) FROM {table} WHERE period_kind = 'day' AND "
                f"period_key BETWEEN ? AND ?{chan}", (lo, full.isoformat()))
    return {"period": first.isoformat()[:7], "period_start": first.isoformat(), "period_end": hi,
            "complete": over, "total": total, "active": active,
            "inactive": _less(total, active), "active_day": active_day,
            "avg_daily": round(hubs / days, 1) if days > 0 and active_day else None,
            "by_channel": by_channel}


def confirmed_installs(conn, start, end, full_end, floor=None, chan=""):
    """metrics()'s `fleet` keys on confirmed installs, a calendar month at a time:

      confirmed      month_installs of the month that holds `end`
      prior_month    the month just before it, when counting reaches back that far, else None
      months         every month the window touches and the one before `end`'s, newest first, and
                     on to the last one that is over, which may have to lead
      lead           the period of the one to lead with (lead_month)
      cumulative     cumulative_installs: the count across months, or None
      baseline       the last whole month before `cumulative` began, as in `months`, when counting
                     reaches back that far, else None
    """
    data = _one(conn, "SELECT MIN(period_start) FROM wae_releases_fleet_periods WHERE "
                "period_kind IN ('day', 'month')") or None
    oldest = max(filter(None, (floor, _date(data))), default=None)
    firsts = [end.replace(day=1)]
    while start <= end and data:
        before = (firsts[-1] - _dt.timedelta(days=1)).replace(day=1)
        if _month_end(before) < oldest or (len(firsts) > 1 and _month_end(before) < start
                                           and _month_end(firsts[-1]) <= full_end):
            break
        firsts.append(before)
    months = [month_installs(conn, first, end, full_end, floor, chan) for first in firsts]
    confirmed = months[0]
    months = [{k: v for k, v in m.items() if k != "by_channel"} for m in months]
    prior = months[1] if len(months) > 1 and months[1]["total"] is not None else None
    lead = lead_month(months)
    ever, baseline = cumulative_installs(conn, end, lead["total"], floor, chan), None
    if ever:
        before = _date(ever["since_day"]).replace(day=1) - _dt.timedelta(days=1)
        m = month_installs(conn, before.replace(day=1), end, full_end, floor, chan)
        if m["total"] is not None:
            baseline = {k: v for k, v in m.items() if k != "by_channel"}
    return {"confirmed": confirmed, "prior_month": prior, "months": months,
            "lead": lead["period"], "cumulative": ever, "baseline": baseline}


def cumulative_installs(conn, end, lead, floor=None, chan=""):
    """The hubs the update checker confirmed across months, through `end`. None when it cannot be
    told: no lasting hash by then, or `end` so long ago that its days are purged (db.FLEET_KEEP_DAYS).

      since_day      the first day counted
      total          distinct hashes since then, those purged since included (fleet_retired_totals)
      active_Nd      those seen in the last N days (1, 7 and 30), `end` included
      inactive_Nd    the rest
      leads          whether it is the headline: its total has reached `lead`, the leading month's

    A hash that was ever on the dogfood channel is out of the public scope whole, as on the relay.
    """
    since = max(filter(None, (_date(db.fleet_since(conn)), floor)), default=None)
    if not db.fleet_since(conn) or end < since:
        return None
    e, windows = end.isoformat(), {n: max(end - _dt.timedelta(days=n - 1), since).isoformat()
                                   for n in (1, 7, 30)}
    if windows[30] < (db.fleet_kept_from(conn) or ""):
        return None
    total = _one(conn, f"SELECT COUNT(*) FROM fleet_cohorts WHERE first_seen_day <= ? AND "
                 f"last_seen_day >= ?{chan}", (e, since.isoformat())) + _one(
        conn, f"SELECT SUM(retired_hubs) FROM fleet_retired_totals WHERE 1{chan}")
    out = {"since_day": since.isoformat(), "total": total}
    for n, first in windows.items():
        active = _one(conn, f"SELECT COUNT(DISTINCT cohort_hash) FROM fleet_active_days WHERE day "
                      f"BETWEEN ? AND ? AND cohort_hash IN (SELECT cohort_hash FROM fleet_cohorts "
                      f"WHERE 1{chan})", (first, e))
        out.update({f"active_{n}d": active, f"inactive_{n}d": total - active})
    return dict(out, leads=total >= (lead or 0))


def lead_month(months):
    """Which of `months`, newest first, a headline leads with: one that is over leads, and one that
    is not once it has reached the one that led before it, however long that takes. Until a month's
    last day is read in full, the new one begun or not, that is still the one before."""
    now, older = months[0], months[1:]
    if now["complete"] or not older:
        return now
    before = lead_month(older)
    behind = before["total"] is not None and (
        now["total"] is None or now["total"] < before["total"])
    return before if behind else now


def confirmed_lead(fleet):
    """The month metrics()'s `fleet` leads with."""
    return next(m for m in fleet["months"] if m["period"] == fleet["lead"])


def installs_lead(fleet):
    """What the dashboard's headline of confirmed installs stands on: fleet.cumulative once it
    leads, else the leading month."""
    ever = fleet["cumulative"]
    return ever if ever and ever["leads"] else confirmed_lead(fleet)


def github_live(conn, end, today, since=None):
    """GitHub stars as last synced, today included: what a window ending on `end` (the
    last full day) leaves out.

    A star count is a level, not a daily flow: the newest snapshot is right the moment it
    is stored, so a headline need not wait for the day to end. `stars_total` and `repos`
    (repo -> stars) are the newest snapshot up to `today`; `new_stars` counts the stars
    given from `from_day` (the day after `end`, no earlier than `since`) through `today`,
    on the same basis as metrics()'s new_stars. For the founder dashboard only: reports
    over an explicit period stay with metrics().
    """
    end, today, since = _date(end), _date(today), _date(since)
    from_day = end + _dt.timedelta(days=1)
    if since and from_day < since:
        from_day = since
    f, t = from_day.isoformat(), today.isoformat()
    repos = {r["repo"]: r["stars"] or 0 for r in _rows(
        conn, "SELECT repo, stars FROM gh_repo_daily g WHERE day = (SELECT MAX(day) FROM "
        "gh_repo_daily WHERE repo = g.repo AND day <= ?) ORDER BY repo", (t,))}
    return {"from_day": f, "stars_total": sum(repos.values()), "repos": repos,
            "new_stars": _one(conn, "SELECT COUNT(*) FROM gh_stargazers WHERE day BETWEEN "
                              "? AND ?", (f, t))}


def search_ai(conn, start, end):
    """Google's figures from AI Overviews and AI Mode in [start, end], None when no day of it was
    read for them. They are already inside metrics()'s Google figures: for the founder dashboard
    alone, as a part of those, never on top."""
    r = _rows(conn, "SELECT COUNT(*) n, SUM(clicks) c, SUM(impressions) i FROM search_scope_daily "
              "WHERE engine = 'gsc' AND scope = 'generativeAi' AND day BETWEEN ? AND ?",
              (_date(start).isoformat(), _date(end).isoformat()))[0]
    return {"clicks": _n(r["c"]), "impressions": _n(r["i"]),
            "ctr": ratio(r["c"], r["i"])} if r["n"] else None


def _x_rows(conn, end, floor):
    """The X account's stored days through `end`, oldest first. With a launch day (`floor`),
    none from before its eve: growth since the launch is measured from the count that evening."""
    first = (floor - _dt.timedelta(days=1)).isoformat() if floor else ""
    return _rows(conn, "SELECT * FROM x_daily WHERE handle = ? AND day BETWEEN ? AND ? "
                 "ORDER BY day", (db.X_HANDLE, first, end.isoformat()))


def _x_counts(rows, start):
    """Each count of db.X_COUNTERS as last read in `rows` and on which day (`<name>_day`), with
    its change (`_gained`) since the last one read before `start`, else since the first one
    read (`_from` is that day). One not read, or read once, has no change: None, not 0."""
    out = {}
    for name in db.X_COUNTERS:
        read = [(r["day"], r[name]) for r in rows if r[name] is not None]
        day, count = read[-1] if read else (None, None)
        base = next((b for b in reversed(read) if b[0] < start.isoformat()),
                    read[0] if read else (None, None))
        out.update({name: count, f"{name}_day": day, f"{name}_from": base[0],
                    f"{name}_gained": None if base[0] == day else count - base[1]})
    out["captured_at"] = max((r["captured_at"] for r in rows), default=None)
    return out


def x_account(conn, start, end, floor=None, full_end=None):
    """The company's X account over [start, end], from what import-x stored: (figures, daily
    series).

    Counts are as last read by `end` (_x_counts). The Content panel's figures are sums over the
    days that have them (`content_days`), and promoted_impressions is beside them, never in
    them. A day read only while it was going on had more to come: it counts when it is after
    `full_end`, one of a live window's days so far, and is otherwise unknown.
    """
    rows = _x_rows(conn, end, floor)
    days = {r["day"]: r for r in rows if r["day"] >= start.isoformat()}
    read = [r for d, r in days.items() if db.x_day_over(r) or d > (full_end or end).isoformat()]
    out = dict(_x_counts(rows, start), handle=db.X_HANDLE,
               content_days=sum(any(r[c] is not None for c in db.X_CONTENT) for r in read))
    for c in db.X_FLOWS:
        known = [r[c] for r in read if r[c] is not None]
        out[c] = _n(sum(known)) if known else None
    return out, {"x_followers": {d: r["followers"] for d, r in days.items()},
                 "x_impressions": {r["day"]: _n(r["impressions"]) for r in read
                                   if r["impressions"] is not None}}


def x_live(conn, end, today, since=None):
    """The X account's counts as last read, today included, and their change after `end`, the
    window's last day: as github_live, for the dashboard only."""
    return _x_counts(_x_rows(conn, _date(today), effective_since(conn, since)),
                     _date(end) + _dt.timedelta(days=1))


def inbound_probes(conn, s, e):
    """(clicks, sessions) of the window's inbound rows that are a scanner's (is_probe)."""
    got = [(r["n"] or 0, r["u"] or 0) for r in _rows(
        conn, "SELECT utm_campaign c, SUM(events_count) n, SUM(unique_sessions) u FROM "
        "wae_site_daily WHERE event = 'inbound' AND day BETWEEN ? AND ? GROUP BY utm_campaign",
        (s, e)) if is_probe(r["c"])]
    return sum(n for n, _u in got), sum(u for _n, u in got)


def inbound_links(conn, s, e, limit=INBOUND_LIMIT):
    """Per inbound short link: its clicks, then what visitors who arrived through it went
    on to do (pageviews, /dl downloads but for the app stores', emailed links).

    A link is a (target, utm_source) pair seen on an `inbound` row in the window, shown
    by its slug (the target). Its later activity is attributed by its utm_source, so a
    link whose slug differs from its utm_source (pill.dev/nl -> utm_source=newsletter) is
    one row, and a hand-made ?utm_source=x link counts for /x as well. Scanner probes
    (is_probe) are left out: they are no visit to the link.
    """
    w = (s, e)
    found = {}
    for r in _rows(
            conn, "SELECT target slug, utm_source src, utm_campaign camp, SUM(events_count) n, "
            "SUM(unique_sessions) u FROM wae_site_daily WHERE event = 'inbound' AND target != '' "
            "AND day BETWEEN ? AND ? GROUP BY target, utm_source, utm_campaign", w):
        if not is_probe(r["camp"]):
            link = found.setdefault((r["slug"], r["src"]), dict(r, n=0, u=0))
            link["n"] += r["n"] or 0
            link["u"] += r["u"] or 0
    links = list(found.values())
    if not links:
        return []
    srcs = sorted({r["src"] for r in links if r["src"]})
    after = {}
    if srcs:
        marks = ", ".join("?" * len(srcs))
        after = {(r["event"], r["k"]): r for r in _rows(
            conn, f"SELECT event, utm_source k, SUM(events_count) n, SUM(unique_sessions) u FROM "
            f"wae_site_daily WHERE event IN ('pageview', 'download', 'email_link') AND utm_source "
            f"IN ({marks}) AND NOT {STORE_CLICK} AND day BETWEEN ? AND ? GROUP BY event, utm_source",
            tuple(srcs) + w)}

    def got(event, src, field="n"):
        return _n((after.get((event, src)) or {}).get(field) or 0) if src else 0

    rows = [{"slug": r["slug"], "utm_source": r["src"] or "",
             "clicks": _n(r["n"] or 0), "click_sessions": _n(r["u"] or 0),
             "pageviews": got("pageview", r["src"]), "visitor_days": got("pageview", r["src"], "u"),
             "downloads": got("download", r["src"]), "email_links": got("email_link", r["src"])}
            for r in links]
    rows.sort(key=lambda r: (-r["clicks"], -r["pageviews"], r["slug"], r["utm_source"]))
    return rows[:int(limit)]


def inbound_campaigns(conn, start, end, limit=CAMPAIGN_LIMIT):
    """Per inbound link and campaign: /x and /x/launch, /via/acme, /go/talk-berlin each
    get a row with their clicks, then what visitors who arrived through exactly that
    (utm_source, utm_campaign) did next (pageviews, /dl downloads but for the app stores',
    emailed links).

    A row is a (target, utm_source, utm_campaign) seen on an `inbound` row in the window;
    the bare link (no campaign) only counts untagged visits, so the rows of one slug add
    up to its inbound_links row. Scanner probes are left out of both.
    """
    w = (start, end)
    links = [r for r in _rows(
        conn, "SELECT target slug, utm_source src, utm_campaign camp, SUM(events_count) n, "
        "SUM(unique_sessions) u FROM wae_site_daily WHERE event = 'inbound' AND target != '' "
        "AND day BETWEEN ? AND ? GROUP BY target, utm_source, utm_campaign", w)
        if not is_probe(r["camp"])]
    if not links:
        return []
    srcs = sorted({r["src"] for r in links if r["src"]})
    after = {}
    if srcs:
        marks = ", ".join("?" * len(srcs))
        after = {(r["event"], r["k"], r["c"]): r for r in _rows(
            conn, f"SELECT event, utm_source k, utm_campaign c, SUM(events_count) n, "
            f"SUM(unique_sessions) u FROM wae_site_daily WHERE event IN ('pageview', 'download', "
            f"'email_link') AND utm_source IN ({marks}) AND NOT {STORE_CLICK} AND day BETWEEN ? AND ? "
            f"GROUP BY event, utm_source, utm_campaign", tuple(srcs) + w)}

    def got(event, src, camp, field="n"):
        return _n((after.get((event, src, camp)) or {}).get(field) or 0) if src else 0

    rows = []
    for r in links:
        src, camp = r["src"] or "", r["camp"] or ""
        rows.append({
            "slug": r["slug"], "utm_source": src, "utm_campaign": camp,
            "path": f"/{r['slug']}/{camp}" if camp else f"/{r['slug']}",
            "channel": CHANNEL_LABELS.get(src, src),
            "clicks": _n(r["n"] or 0), "click_sessions": _n(r["u"] or 0),
            "pageviews": got("pageview", src, camp), "visitor_days": got("pageview", src, camp, "u"),
            "downloads": got("download", src, camp), "email_links": got("email_link", src, camp)})
    rows.sort(key=lambda r: (-r["clicks"], -r["pageviews"], r["slug"], r["utm_campaign"],
                             r["utm_source"]))
    return rows[:int(limit)]


def funnel_actions(conn, start, end, limit=FUNNEL_CAMPAIGN_LIMIT):
    """What visitors of each (utm_source, utm_campaign) did on the site, for the "Funnel
    actions" table. Unlike inbound_campaigns it starts from every pair seen in the window,
    so a hand-made ?utm_source=ph link with no short link behind it is listed too, with its
    short-link visits at 0.

      actions    every defined action, in order: event, target, action, placement
      campaigns  the pairs, most short-link visits first (`campaigns_total` counts them all)
      totals     per pair and os: short-link visits, home and all-page views, download
                 requests (an app store's page is none), emails accepted
      rows       per pair, page, os and action: its count (only those that happened)

    Counts are events, never people; no line follows one visitor to the next. A pair whose
    campaign is a scanner's probe is left out.
    """
    w = (start, end)
    totals, rows = {}, []
    for r in _rows(
            conn, f"SELECT utm_source s, utm_campaign c, os, event, path = '/' home, "
            "SUM(events_count) n FROM wae_site_daily WHERE (event IN ('pageview', 'download', "
            f"'email_link') OR (event = 'inbound' AND target != '')) AND NOT {STORE_CLICK} AND "
            "day BETWEEN ? AND ? GROUP BY s, c, os, event, home", w):
        if is_probe(r["c"]):
            continue
        t = totals.setdefault((r["s"] or "", r["c"] or "", r["os"] or "other"), {
            "short_link_visits": 0, "home_views": 0, "page_views": 0,
            "download_requests": 0, "emails_accepted": 0})
        n = r["n"] or 0
        if r["event"] == "pageview":
            t["page_views"] += n
            t["home_views"] += n if r["home"] else 0
        else:
            t[{"inbound": "short_link_visits", "download": "download_requests",
               "email_link": "emails_accepted"}[r["event"]]] += n
    names = {(e, t): i for i, (e, t, _a, _p) in enumerate(FUNNEL_ACTIONS)}
    marks = ", ".join("(?, ?)" for _ in names)
    pages = ", ".join("?" * len(FUNNEL_PAGES))
    for r in _rows(
            conn, f"SELECT utm_source s, utm_campaign c, os, event, target, CASE WHEN path IN "
            f"({pages}) THEN path ELSE 'other' END page, SUM(events_count) n FROM "
            f"wae_site_daily WHERE (event, target) IN (VALUES {marks}) AND day BETWEEN ? AND ? "
            f"GROUP BY s, c, os, event, target, page",
            FUNNEL_PAGES + tuple(v for pair in names for v in pair) + w):
        if is_probe(r["c"]):
            continue
        rows.append(((r["s"] or "", r["c"] or ""), names[r["event"], r["target"]], r["page"],
                     r["os"] or "other", _n(r["n"] or 0)))
    pairs = {}
    for (src, camp, _os), t in totals.items():
        p = pairs.setdefault((src, camp), dict.fromkeys(t, 0))
        for k, v in t.items():
            p[k] += v
    for pair, *_rest in rows:
        pairs.setdefault(pair, {"short_link_visits": 0, "home_views": 0, "page_views": 0,
                                "download_requests": 0, "emails_accepted": 0})
    order = sorted(pairs, key=lambda k: (-pairs[k]["short_link_visits"], -pairs[k]["home_views"],
                                         -pairs[k]["page_views"], k))
    shown = order[:int(limit)]
    rank = {k: i for i, k in enumerate(shown)}

    def named(src, camp, more):
        return dict({"source": src, "campaign": camp}, **{
            k: _n(v) if isinstance(v, (int, float)) else v for k, v in more.items()})

    return {
        "actions": [{"event": e, "target": t, "action": a, "placement": p}
                    for e, t, a, p in FUNNEL_ACTIONS],
        "campaigns_total": len(order),
        "campaigns": [named(*k, pairs[k]) for k in shown],
        "totals": [named(src, camp, dict(t, os=os_)) for (src, camp, os_), t in sorted(
            totals.items(), key=lambda x: (rank.get(x[0][:2], -1), x[0][2])) if (src, camp) in rank],
        "rows": [named(*pair, {"event": FUNNEL_ACTIONS[i][0], "target": FUNNEL_ACTIONS[i][1],
                               "action": FUNNEL_ACTIONS[i][2], "placement": FUNNEL_ACTIONS[i][3],
                               "page": page, "os": os_, "count": n})
                 for pair, i, page, os_, n in sorted(
                     (r for r in rows if r[0] in rank),
                     key=lambda r: (rank[r[0]], r[1], r[2], r[3]))]}


# --- homepage download intent (EXP-01) ------------------------------------------------

def home_intent(conn, start, end):
    """The share of homepage visitor-days that asked for a file or copied an install command.

    Over the full days of [start, end] that were counted: visitor_days = sum of P (sessions
    with a homepage pageview), intent_visitor_days = sum of P + I - U (those that also showed
    intent, see wae.home_intent_sql), rate = the second over the first. Sessions rotate daily,
    so it says what happened on the same day: not in what order, nor how many people over days.

    Each segment has its own counts. They overlap, so no two are ever added up.

      missing_days       no count is stored: not known, which is not 0
      partial_days       last counted while the day was still going on: left out
      inconsistent_days  per segment: the three counts contradict each other (Cloudflare
                         may sample each query on its own): left out
    """
    span = db.day_list(_date(start), _date(end)) if _date(start) <= _date(end) else []
    days = {}
    for r in _rows(conn, "SELECT day, segment, view_sessions p, intent_sessions i, "
                   "either_sessions u, complete FROM wae_home_intent_daily WHERE day BETWEEN ? "
                   "AND ? ORDER BY day, segment", (str(start), str(end))):
        days.setdefault(r["day"], {})[r["segment"]] = r
    full = [d for d in span if days.get(d, {}).get("all", {}).get("complete")]
    segments = []
    for name in sorted({"all"}.union(*(days[d] for d in full)), key=lambda s: (s != "all", s)):
        views = both = 0
        bad = []
        for d in full:
            r = days[d].get(name)
            if r is None:                 # counted that day, with nobody in this segment
                continue
            if not max(r["p"], r["i"]) <= r["u"] <= r["p"] + r["i"]:
                bad.append(d)
                continue
            views += r["p"]
            both += r["p"] + r["i"] - r["u"]
        segments.append({"segment": name, "visitor_days": views, "intent_visitor_days": both,
                         "rate": ratio(both, views), "inconsistent_days": bad})
    return {"start": str(start), "end": str(end), "days": len(full),
            "missing_days": [d for d in span if "all" not in days.get(d, {})],
            "partial_days": [d for d in span if "all" in days.get(d, {}) and d not in full],
            "segments": segments}


def _lift(a, b):
    """(relative lift, its approximate 95% interval) of b's rate over a's. The interval is the
    log ratio's, taking visitor-days as independent. None where a side has nothing to divide."""
    n1, x1, n2, x2 = (s[k] for s in (a, b) for k in ("visitor_days", "intent_visitor_days"))
    if not (n1 and x1 and n2):
        return None, None
    lift = (x2 / n2) / (x1 / n1) - 1
    if not x2:
        return lift, None
    se = math.sqrt(max(1 / x1 - 1 / n1 + 1 / x2 - 1 / n2, 0))
    return round(lift, 4), [round((1 + lift) * math.exp(z * se) - 1, 4) for z in (-1.96, 1.96)]


def intent_lift(conn, baseline, test):
    """EXP-01's reading: home_intent over the (first day, last day) of `test` against that of
    `baseline`, with the relative lift of each segment.

    verdict (of `all` alone): `inconclusive` with the `reasons`, else `target_met`,
    `below_target` (up, by less than INTENT_TARGET_LIFT) or `worse`. It knows nothing of the
    guardrails, or of a change in where visitors came from: `channel:*` is there to check.
    """
    if not baseline[0] <= baseline[1] < test[0] <= test[1]:
        raise GrowthError("the baseline window must end before the test window starts")
    a, b = home_intent(conn, *baseline), home_intent(conn, *test)
    empty = {"visitor_days": 0, "intent_visitor_days": 0, "rate": None, "inconsistent_days": []}
    by = [{s["segment"]: s for s in w["segments"]} for w in (a, b)]
    segments = []
    for name in sorted(set(by[0]) | set(by[1]), key=lambda s: (s != "all", s)):
        x, y = (dict(w.get(name, empty), segment=name) for w in by)
        lift, ci = _lift(x, y)
        segments.append({"segment": name, "baseline": x, "test": y, "lift": lift, "ci95": ci})
    whole = segments[0]
    reasons = []
    for label, w, side in (("baseline", a, whole["baseline"]), ("test", b, whole["test"])):
        for what, got in (("not counted", w["missing_days"]),
                          ("counted before the day was over", w["partial_days"]),
                          ("counts that contradict each other", side["inconsistent_days"])):
            if got:
                reasons.append(f"{label}: {what}: {', '.join(got)}")
        if w["days"] < INTENT_MIN_DAYS:
            reasons.append(f"{label}: {w['days']} full days, fewer than {INTENT_MIN_DAYS}")
    if a["days"] != b["days"]:
        reasons.append(f"windows differ: {a['days']} and {b['days']} full days")
    if whole["lift"] is None:
        reasons.append("no intent in the baseline, or no visitors: a lift cannot be worked out")
    elif whole["ci95"] is None:
        reasons.append("no intent in the test window")
    elif whole["ci95"][0] <= 0 <= whole["ci95"][1]:
        reasons.append("the 95% interval includes no change")
    verdict = ("inconclusive" if reasons else "worse" if whole["lift"] < 0 else
               "target_met" if whole["lift"] >= INTENT_TARGET_LIFT else "below_target")
    return {"title": "Homepage download intent", "target_lift": INTENT_TARGET_LIFT,
            "baseline": a, "test": b, "segments": segments, "verdict": verdict,
            "reasons": reasons}


def intent_lift_md(m):
    def signed(v):
        return "n/a" if v is None else f"{v * 100:+.1f}%"

    def side(s):
        return [fmt(s["visitor_days"]), fmt(s["intent_visitor_days"]), fmt(s["rate"], "pct")]

    a, b = m["baseline"], m["test"]
    out = [f"# {m['title']}",
           f"Baseline **{a['start']} → {a['end']}** ({a['days']} full days) · test "
           f"**{b['start']} → {b['end']}** ({b['days']} full days) · UTC", "",
           f"Verdict: **{m['verdict'].replace('_', ' ')}** (target "
           f"{signed(m['target_lift'])})", ""]
    out += [f"- {r}" for r in m["reasons"]] + ([""] if m["reasons"] else [])
    out += [_table(["Segment", "Baseline visitor-days", "With intent", "Rate",
                    "Test visitor-days", "With intent", "Rate", "Lift", "95% interval"], [
                        [s["segment"], *side(s["baseline"]), *side(s["test"]), signed(s["lift"]),
                         " to ".join(map(signed, s["ci95"])) if s["ci95"] else "n/a"]
                        for s in m["segments"]]),
            "Segments overlap: never add them up. The interval is approximate, and the counts "
            "are estimates when Cloudflare samples. Check the guardrails and the channel mix "
            "before acting on it."]
    return "\n".join(out) + "\n"


def _series(conn, sql, args, start, end):
    got = {r["day"]: _n(r["v"]) for r in _rows(conn, sql, args)}
    return [[d, got.get(d, 0)] for d in db.day_list(start, end)]


def unique_downloads(conn, s, e, scope="all"):
    """Unique downloads from releases.pill.dev in [s, e]: {segment: {day: people}}, segments as
    wae.download_segments names them.

    A person (a network address) counts once a day in `all`, whatever they fetched, and once in
    each segment they fetched something of. So a split can add up to more than `all`, but no
    segment is ever above it. Days add up: someone back the next day counts again, as in
    visitor-days.

    A day rolled up before wae_downloads_daily was kept, and never since, has distinct people
    per file, client and country only (unique_day_hashes). Their sum stands in: the most it can
    have been.
    """
    public = check_scope(scope) == "public"
    chan = f" AND channel != '{INTERNAL_CHANNEL}'" if public else ""
    counted = f"channel {'!=' if public else '='} '{db.EVERY_CHANNEL}'{chan}"
    out = {}
    for r in _rows(conn, f"SELECT day, segment, SUM(unique_downloads) n FROM wae_downloads_daily "
                   f"WHERE {counted} AND day BETWEEN ? AND ? GROUP BY day, segment", (s, e)):
        out.setdefault(r["segment"], {})[r["day"]] = r["n"]
    for r in _rows(conn, f"SELECT day, os, arch, format, version, ua_version, "
                   f"SUM(unique_day_hashes) n FROM wae_releases_daily WHERE {_NEW_DOWNLOAD}{chan} "
                   f"AND day BETWEEN ? AND ? AND day NOT IN (SELECT day FROM wae_downloads_daily) "
                   f"GROUP BY day, os, arch, format, version, ua_version", (s, e)):
        for segment in download_segments(r):
            days = out.setdefault(segment, {})
            days[r["day"]] = days.get(r["day"], 0) + (r["n"] or 0)
    return out


def gh_release_downloads(conn, s, e, scope="all"):
    """GitHub Release downloads in [s, e]: installable assets only (ghassets), by repo, os,
    arch, format and version. `public` leaves out `-redpill.` prereleases like
    it leaves the redpill channel out of releases.pill.dev. `excluded` is what the
    filter dropped (checksums, signatures, manifests, VM images...), for diagnostics.

    Every query of gh_release_assets_daily for a download count goes through here."""
    out = {"total": 0, "excluded": 0, "by_repo": {}, "rows": []}
    for r in _rows(conn, "SELECT repo, asset_name, SUM(daily_delta) n FROM "
                   "gh_release_assets_daily WHERE day BETWEEN ? AND ? GROUP BY repo, asset_name",
                   (s, e)):
        n = r["n"] or 0
        info = parse_gh_asset(r["asset_name"])
        if info is None:
            out["excluded"] += n
            continue
        if scope == "public" and info["channel"] == INTERNAL_CHANNEL:
            continue
        if not n:
            continue
        out["total"] += n
        out["by_repo"][r["repo"]] = out["by_repo"].get(r["repo"], 0) + n
        out["rows"].append(dict(info, n=n))
    return out


# --- the founder report ---------------------------------------------------------------

def build(conn, today, days=7, scope="all", live=None, cohort_start=None, since=None):
    """The founder report: the last `days` days ending today (UTC), from `since` at most."""
    if days not in (7, 30, 90) and not (isinstance(days, int) and 1 <= days <= 365):
        raise GrowthError("days must be 1..365")
    start = today - _dt.timedelta(days=days - 1)
    m = metrics(conn, start, today, scope, cohort_start, since)
    m["title"] = "pill.dev founder growth funnel"
    m["generated_at"] = today.isoformat()
    m["live"] = live or {"wae": "off"}
    m["website"]["home_intent"] = home_intent(conn, m["window"]["start"], m["window"]["end"])
    if live and live.get("engaged_median_ms") is not None:
        m["website"]["engaged_median_ms"] = _n(live["engaged_median_ms"])
    return m


def fmt(v, kind="int"):
    if v is None:
        return "n/a"
    if kind == "pct":
        return f"{v * 100:.1f}%"
    if kind == "x":
        return f"{v:,.1f}×"
    if kind == "ms":
        return f"{v / 1000:.1f}s"
    if isinstance(v, float) and not v.is_integer():
        return f"{v:,.1f}"
    return f"{int(v):,}"


def _table(head, rows):
    if not rows:
        return "_none yet_\n"
    out = ["| " + " | ".join(head) + " |", "|" + "---|" * len(head)]
    out += ["| " + " | ".join(str(c).replace("|", "\\|") for c in r) + " |" for r in rows]
    return "\n".join(out) + "\n"


def retention_table(ret):
    offs = ret["offsets"]
    rows = []
    for c in ret["cohorts"] + [ret["all"]]:
        rows.append([c["cohort"], fmt(c["size"])] + [
            fmt(c[f"d{n}"]["rate"], "pct") if c[f"d{n}"]["eligible"] else "n/a" for n in offs])
    return _table(["Cohort", "Hubs"] + [f"D{n}" for n in offs], rows)


def funnel_md(fa, campaigns=10):
    """The founder report's cut of funnel_actions: the first `campaigns` pairs, every page
    and OS together."""
    top = fa["campaigns"][:campaigns]
    name = lambda c: (c["source"] or "untagged", c["campaign"] or "none")  # noqa: E731
    out = ["Funnel actions:", "", _table(
        ["Source", "Campaign", "Short-link visits", "Home views", "All page views",
         "Download requests", "Emails accepted"], [
            [*name(c), fmt(c["short_link_visits"]), fmt(c["home_views"]), fmt(c["page_views"]),
             fmt(c["download_requests"]), fmt(c["emails_accepted"])] for c in top])]
    keep, sums = {(c["source"], c["campaign"]) for c in top}, {}
    for r in fa["rows"]:
        if (r["source"], r["campaign"]) in keep:
            k = (*name(r), r["action"], r["placement"])
            sums[k] = sums.get(k, 0) + r["count"]
    if sums:
        out.append(_table(["Source", "Campaign", "Action", "Placement", "Count"],
                          [[*k, fmt(_n(n))] for k, n in sums.items()]))
    if fa["campaigns_total"] > len(top):
        out.append(f"{fmt(fa['campaigns_total'] - len(top))} more campaigns are in the JSON "
                   f"report and the dashboard.\n")
    return out


def render_md(m):
    d, w, dl, f, r = m["discovery"], m["website"], m["downloads"], m["fleet"], m["relay"]
    win = m["window"]
    out = [f"# {m['title']}",
           f"Window **{win['start']} → {win['end']}** ({win['days']} days, UTC) · scope "
           f"`{m['scope']}` · live WAE: {m['live'].get('wae', 'off')}", ""]
    out += ["## 1. Discovery", ""]
    out.append(_table(["Engine", "Clicks", "Impressions", "CTR", "Brand clicks"], [
        [k.upper(), fmt(v["clicks"]), fmt(v["impressions"]), fmt(v["ctr"], "pct"),
         fmt(v["brand_clicks"])] for k, v in d["search"].items()]))
    tq = [q for v in d["search"].values() for q in v["top_queries"]][:10]
    if tq:
        out += ["Top queries:", "", _table(["Query", "Clicks", "Impressions"], [
            [q["query"], fmt(q["clicks"]), fmt(q["impressions"])] for q in tq])]
    out.append(_table(["Repo", "Stars", "Gained", "Views", "Clones",
                       "Daily unique cloners (sum)"], [
        [repo, fmt(v["stars"]), fmt(v["stars_gained"]),
         fmt(d["github_traffic"].get(repo, {}).get("views", {}).get("count")),
         fmt(d["github_traffic"].get(repo, {}).get("clones", {}).get("count")),
         fmt(d["github_traffic"].get(repo, {}).get("clones", {}).get("daily_uniques"))]
        for repo, v in d["github_repos"].items()]))
    peak = d["peak_star_day"]
    out.append(f"Star velocity: **{d['stars_per_day']}/day** ({fmt(d['new_stars'])} new)"
               + (f", peak {peak['day']} (+{peak['n']})" if peak else "") + "\n")
    x = d["x"]
    if x["captured_at"]:
        out += [f"X (@{x['handle']}, last read {x['captured_at']}):", "", _table(
            ["Followers", "Gained", "Counted from", "Posts", "Impressions (Content)",
             "Profile visits", "Engagements", "New follows", "Days read",
             "Promoted impressions (not added)"], [[
                 fmt(x["followers"]), fmt(x["followers_gained"]), x["followers_from"] or "n/a",
                 fmt(x["posts_total"]), fmt(x["impressions"]), fmt(x["profile_visits"]),
                 fmt(x["engagements"]), fmt(x["new_follows"]),
                 f"{x['content_days']} of {win['days']}", fmt(x["promoted_impressions"])]])]
    if d["github_top_referrers"]:
        out += ["GitHub referrers (14-day):", "", _table(["Referrer", "Views", "Uniques"], [
            [x["referrer"], fmt(x["count"]), fmt(x["uniques"])]
            for x in d["github_top_referrers"]])]

    out += ["## 2. Website (pill.dev)", "",
            _table(["Pageviews", "Visitor-days", "Avg engaged", "Median engaged", "Demo",
                    "Install copies", "Outbound", "Desktop /dl conversion"], [[
                        fmt(w["pageviews"]), fmt(w["visitor_days"]),
                        fmt(w["engaged_avg_ms"], "ms"),
                        fmt(w["engaged_median_ms"], "ms"), fmt(w["demo_interactions"]),
                        fmt(w["install_command_copies"]), fmt(w["outbound_clicks"]),
                        fmt(w["download_conversion"], "pct")]]),
            "Scroll depth: " + " → ".join(
                f"{s['depth']}% {fmt(s['rate'], 'pct')}" for s in w["scroll_funnel"]) + "\n"]
    if w["top_referrers"]:
        out += ["Top referrers:", "", _table(["Host", "Pageviews"], [
            [x["referrer_host"], fmt(x["events"])] for x in w["top_referrers"]])]
    if w["top_utm_sources"]:
        out += ["UTM sources:", "", _table(["Source", "Pageviews"], [
            [x["utm_source"], fmt(x["events"])] for x in w["top_utm_sources"]])]
    if w.get("inbound_links"):
        out += ["Inbound links:", "", _table(
            ["Link", "Clicks", "Pageviews", "Visitor-days", "Downloads", "Email links"], [
                ["/" + x["slug"], fmt(x["clicks"]), fmt(x["pageviews"]), fmt(x["visitor_days"]),
                 fmt(x["downloads"]), fmt(x["email_links"])] for x in w["inbound_links"]])]
    if w.get("inbound_campaigns"):
        out += ["Inbound campaigns:", "", _table(
            ["Link", "Channel", "Clicks", "Pageviews", "Downloads", "Email links"], [
                [x["path"], x["channel"], fmt(x["clicks"]), fmt(x["pageviews"]),
                 fmt(x["downloads"]), fmt(x["email_links"])] for x in w["inbound_campaigns"]])]
    if (w.get("funnel_actions") or {}).get("campaigns"):
        out += funnel_md(w["funnel_actions"])
    hi = w.get("home_intent")
    if hi and hi["days"]:
        left_out = len(hi["missing_days"]) + len(hi["partial_days"])
        out += [f"Homepage download intent ({hi['days']} full days, {left_out} not counted "
                f"or not over):", "", _table(
                    ["Segment", "Visitor-days", "With intent", "Rate"], [
                        [x["segment"], fmt(x["visitor_days"]), fmt(x["intent_visitor_days"]),
                         fmt(x["rate"], "pct")] for x in hi["segments"]])]
    if w.get("email_links_sent"):
        out.append(f"Email links sent: **{fmt(w['email_links_sent'])}** "
                   f"({fmt(w['email_link_sessions'])} visitor-days)\n")
    out += [f"{x['store']} clicks ({x['via']}, not in downloads): "
            f"**{fmt(x['clicks'])}** ({fmt(x['sessions'])} visitor-days)\n"
            for x in w["store_clicks"]]
    if w["top_ctas"]:
        out += ["Top CTAs:", "", _table(["Target", "Clicks"], [
            [x["target"], fmt(x["events"])] for x in w["top_ctas"]])]

    out += ["## 3. Downloads & installs", "",
            _table(["Unique downloads", "Homebrew (in unique downloads)", "Hub auto-updates",
                    "Install-script fetches", "GitHub release files (not added)"], [[
                fmt(dl["unique_downloads"]), fmt(dl["homebrew_downloads"]),
                fmt(dl["releases_hub_updates"]), fmt(dl["install_script_fetches"]),
                fmt(dl["github_release_downloads"])]])]
    if dl["install_script_fetches"]:
        s = dl["install_scripts"]
        out.append(f"Install scripts: install.sh {fmt(s['install_sh'])}, install.ps1 "
                   f"{fmt(s['install_ps1'])}, releases.pill.dev {fmt(s['releases'])}\n")
    for key, label in (("by_os", "os"), ("by_arch", "arch"), ("by_format", "format"),
                       ("by_version", "version")):
        if dl[key]:
            out += [_table([label.capitalize(), "Unique downloads"],
                           [[x[label] or "unknown", fmt(x["downloads"])] for x in dl[key]])]
    if dl["homebrew"]:
        out.append(_table(["Cask", "30d", "90d", "365d"], [
            [b["cask"], fmt(b["installs_30d"]), fmt(b["installs_90d"]), fmt(b["installs_365d"])]
            for b in dl["homebrew"]]))
    apps = m["app_downloads"]
    read = [x for x in apps["stores"] if x["last_day"]]
    if read:
        out += [f"Mobile app, first-time downloads: **{fmt(apps['total'])}** (as the stores count "
                f"them, not in unique downloads)\n", _table(
                    ["Store", "Downloads", "Counts", "Redownloads", "Updates", "Days read",
                     "Last day"], [
                        [x["label"], fmt(x["count"]), "first-time" if x["in_total"] else
                         "not split, not in the sum", fmt(x["redownloads"]), fmt(x["updates"]),
                         f"{x['days']} of {win['days']}", x["last_day"]] for x in read])]

    out += ["## 4. Active installed fleet", ""]
    chans = sorted(set(f["dau"]) | set(f["wau"]) | set(f["mau"]))
    out.append(_table(["Channel", "DAU", "WAU", "MAU", "Avg DAU"], [
        [c, fmt((f["dau"].get(c) or {}).get("installs")), fmt((f["wau"].get(c) or {}).get("installs")),
         fmt((f["mau"].get(c) or {}).get("installs")), fmt(f["dau_avg"].get(c))] for c in chans]))
    out += ["Confirmed installs (update checker, by calendar month, never added up):", "", _table(
        ["Month", "Confirmed", "Active", "Inactive", "Active on", "Avg daily"], [
            [x["period"] + ("" if x["complete"] else " to date"), fmt(x["total"]),
             fmt(x["active"]), fmt(x["inactive"]), x["active_day"] or "n/a", fmt(x["avg_daily"])]
            for x in f["months"]])]
    ever = f["cumulative"]
    if ever:
        out += [f"Confirmed installs across months, since {ever['since_day']} (by IP address: a "
                f"changed one counts again, a shared one once):", "", _table(
                    ["Seen in the last", "Confirmed", "Active", "Inactive"], [
                        [label, fmt(ever["total"]), fmt(ever[f"active_{n}d"]),
                         fmt(ever[f"inactive_{n}d"])]
                        for n, label in ((1, "day"), (7, "7 days"), (30, "30 days"))])]
    if f["version_adoption"]:
        out += [f"Version adoption ({f['version_adoption_day']}):", "", _table(
            ["Version", "Channel", "Installs"],
            [[x["version"], x["channel"], fmt(x["installs"])] for x in f["version_adoption"]])]
    out.append(f"Tarballs macOS : Linux = {fmt(f['tarball_macos'])} : {fmt(f['tarball_linux'])}"
               + (f" ({f['tarball_macos_linux_ratio']})" if f["tarball_macos_linux_ratio"]
                  is not None else "") + "\n")

    out += ["## 5. pill.link remote usage & retention", "",
            _table(["Hubs DAU", "WAU", "MAU", "New hubs", "Tunnels", "Tunnels per pair",
                    "Devices/hub"], [[
                        fmt(r["hubs_dau"]), fmt(r["hubs_wau"]), fmt(r["hubs_mau"]),
                        fmt(r["new_hubs"]), fmt(r["tunnels_opened"]),
                        fmt(r["pair_to_tunnel"], "x"), fmt(r["devices_per_hub"])]])]
    ever = r["confirmed_all_time"]
    out += [f"Confirmed remote hubs, all time{' since ' + ever['since'] if ever['since'] else ''}:",
            "", _table(["Total", "Active, 7 days", "Inactive"], [
                [fmt(ever["total"]), fmt(ever["active_7d"]), fmt(ever["inactive_7d"])]])]
    if r["intensity"]:
        out.append("Intensity: " + ", ".join(f"{x['bucket']} {fmt(x['windows'])}"
                                             for x in r["intensity"]) + "\n")
    out += ["Hub cohort retention (active exactly day N after first seen):", "",
            retention_table(r["retention"])]
    if r["retention"].get("excluded_initial_day"):
        out.append(f"Hubs first seen on {r['retention']['excluded_initial_day']} (the first "
                   f"day of relay data) are left out: their real start is unknown.\n")
    return "\n".join(out).rstrip() + "\n"


def render_json(m):
    return json.dumps(m, indent=2, sort_keys=True) + "\n"
