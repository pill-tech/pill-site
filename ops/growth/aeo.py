"""AEO x conversion report: Google's generative AI and overall search per page, next to what
visitors of that page did on pill.dev (the site Worker's WAE rollups). Stored data only.

Terms:
    ai      Search Console scope `generativeAi`: AI Overviews and AI Mode, web search
    search  scope `overall`, which already includes ai: the two are never added up.
            `ai_share` = ai / search impressions; `non_ai_*` = max(0, search - ai)
    funnel  pageviews and conversions by page: downloads, copies of an install command or of
            the download link, and emailed download links. Any other copy (a sentence, a
            snippet) is reading, not a conversion, and an app store's page is no download.
    install clicks  presses of a page's button that leads to the home page's download
            section, or that shares the download link. The download that may follow counts
            for `/`, so without them a page that sends people to install looks idle. That
            visitor's download is already a conversion: the two are added up for one page
            (`intent`), never for the site. On `/` the first kind only scrolls and is not
            counted. `cta_clicks_per_100_pv` is their rate, of events, not of people.

Windows are `days` long and end `lag_days` ago (Google may still change later days); the
previous window is the one of equal length just before. Google's days are Pacific Time and
the funnel's are UTC. Site totals count one impression per search, page rows one per page
shown, so pages can add up to more than the site.

Nothing unknown is shown as 0. A source covers a day only once that day was read
(db search_scope_daily, wae_site_totals_daily), and each section carries a status:
    ok              every day of the window is covered
    partial         some are; the numbers are from those days only
    pending_data    none are (or, for a change, the current window is not complete yet)
    not_comparable  the earlier window is incomplete or starts before counting did
Zero AI impressions means Google reported none. It does not say the page is indexed.

Public API: build(conn, today, ...) experiment(conn, today, urls, shipped, ...)
parse_urls(text) render_md(m) render_json(m)
"""
import datetime as _dt

from . import db, report
from .net import GrowthError
from .report import pct_delta, ratio
from .sources import GSC_LAG_DAYS, GSC_SCOPES, site_path

DAYS = 28
MIN_AI_IMPRESSIONS = 50
LIMIT = 25                  # rows per list; `total` counts them all
LOW_AI_CTR = 0.01           # at or under this, AI impressions bring next to no clicks
MIN_CLICKS = 10             # search clicks in either window before a change is listed
MIN_PAGEVIEWS = 20          # before a page's conversion rate means anything
MIN_INTENT = 3
VOLUME_SHARE = 0.10         # of all pages' intent: high volume, whatever the rate
DECAY_PCT = -20.0           # a drop at least this large is flagged
CHECKPOINTS = (14, 28, 56)  # days after shipping (marketing/aeo/experiment-ledger)
SOURCES = ("ai", "search", "funnel")
# The rows of wae_site_daily that count, by the names the site gives its buttons
# (data-track in src/landing). A new page's install button named cta:<page>-install counts too.
# An install copy is what report.py counts as one.
SHARE_CLICK = "target GLOB 'cta:*-share-link'"
FUNNEL_WHERE = (
    f"((event IN ('pageview', 'download', 'email_link', 'engaged') AND NOT {report.STORE_CLICK}) OR "
    f"(event = 'copy' AND {report.INSTALL_COPY}) OR "
    "(event = 'click' AND (target IN ('cta:header-download', 'cta:footer-download') OR "
    f"target GLOB 'cta:*-install' OR target GLOB 'cta:*-install-*' OR {SHARE_CLICK})))")
# key, label, source, kind: `int` changes in %, `rate` in percentage points, `num` by difference.
METRICS = (
    ("ai_impressions", "AI impressions", "ai", "int"),
    ("ai_clicks", "AI clicks", "ai", "int"),
    ("ai_ctr", "AI CTR", "ai", "rate"),
    ("search_impressions", "All search impressions", "search", "int"),
    ("search_clicks", "All search clicks", "search", "int"),
    ("search_ctr", "All search CTR", "search", "rate"),
    ("search_position", "Avg position", "search", "num"),
    ("ai_share", "AI share of impressions", "ai", "rate"),
    ("non_ai_clicks", "Non-AI search clicks", "ai", "int"),
    ("pageviews", "Pageviews", "funnel", "int"),
    ("conversions", "Conversions", "funnel", "int"),
    ("conversion_rate", "Conversions / pageview", "funnel", "rate"),
    ("downloads", "Downloads", "funnel", "int"),
    ("copies", "Install copies", "funnel", "int"),
    ("email_links", "Email links", "funnel", "int"),
    ("install_clicks", "Install clicks", "funnel", "int"),
    ("cta_clicks_per_100_pv", "Install clicks / 100 views", "funnel", "num"),
    ("engaged_avg_ms", "Avg engaged", "funnel", "ms"),
)
PAGE_METRICS = (("intent_rate", "Intent rate", "funnel", "rate"),)     # one page's only
MOVERS = ("ai_impressions", "search_clicks", "intent_rate")
_LABEL = {k: label for k, label, _s, _k in METRICS + PAGE_METRICS}
_SOURCE = {k: s for k, _l, s, _k in METRICS + PAGE_METRICS}
_KIND = {k: kind for k, _l, _s, kind in METRICS + PAGE_METRICS}


PER_100 = "cta_clicks_per_100_pv"
BUTTON = "button "           # raw sums also hold the clicks of each install button


# --- reading the store ----------------------------------------------------------------

def _window(start, days):
    return start, start + _dt.timedelta(days=days - 1)


def _days(w):
    return (w[1] - w[0]).days + 1


def _span(w, floor):
    """The part of window `w` that counts: nothing before `floor` (launch day or reset)."""
    return (max(w[0], floor) if floor else w[0]).isoformat(), w[1].isoformat()


def coverage(conn, w, floor=None):
    """Per source, how many days of the window were read: {source: {days, of, status}}."""
    span, of = _span(w, floor), _days(w)
    got = {"funnel": conn.execute("SELECT COUNT(DISTINCT day) FROM wae_site_totals_daily WHERE "
                                  "day BETWEEN ? AND ?", span).fetchone()[0]}
    for source, scope in (("search", GSC_SCOPES[0]), ("ai", GSC_SCOPES[1])):
        got[source] = conn.execute("SELECT COUNT(*) FROM search_scope_daily WHERE engine = 'gsc' "
                                   "AND scope = ? AND day BETWEEN ? AND ?",
                                   (scope,) + span).fetchone()[0]
    return {s: {"days": got[s], "of": of, "status": "pending_data" if not got[s] else
                "ok" if got[s] >= of else "partial"} for s in SOURCES}


def _blank():
    return dict.fromkeys(("ai_clicks", "ai_impressions", "clicks", "impressions", "pos_sum",
                          "pos_impressions", "pageviews", "downloads", "copies", "email_links",
                          "install_clicks", "engaged_ms", "engaged_n", "funnel_rows"), 0)


def _add(into, more):
    for k, v in more.items():
        into[k] = into.get(k, 0) + v
    return into


def _raw(conn, w, floor):
    """(site sums, {page: sums}) for the window. A page is a path on pill.dev, or
    'host/path' on a subdomain Google also reports."""
    span, site, pages = _span(w, floor), _blank(), {}

    def search(table, group):
        return conn.execute(
            f"SELECT {group}, scope, SUM(clicks), SUM(impressions), SUM(position * impressions), "
            f"SUM(CASE WHEN position IS NOT NULL THEN impressions END) FROM {table} WHERE "
            f"engine = 'gsc' AND day BETWEEN ? AND ? GROUP BY 1, 2", span)

    for table, group in (("search_scope_daily", "''"), ("search_page_daily", "page")):
        for page, scope, clicks, imps, pos, seen in search(table, group):
            t = pages.setdefault(page, _blank()) if page else site
            if scope == GSC_SCOPES[1]:
                _add(t, {"ai_clicks": clicks or 0, "ai_impressions": imps or 0})
            elif scope == GSC_SCOPES[0]:
                _add(t, {"clicks": clicks or 0, "impressions": imps or 0, "pos_sum": pos or 0,
                         "pos_impressions": seen or 0})
    field = {"pageview": "pageviews", "download": "downloads", "copy": "copies",
             "email_link": "email_links", "engaged": "engaged_n", "click": "install_clicks"}
    for path, event, button, share, n, ms in conn.execute(
            f"SELECT path, event, CASE event WHEN 'click' THEN target END button, {SHARE_CLICK}, "
            f"SUM(events_count), SUM(engaged_ms_sum) FROM wae_site_daily WHERE {FUNNEL_WHERE} AND "
            f"day BETWEEN ? AND ? GROUP BY path, event, button", span):
        page = site_path(path)
        if button and page == "/" and not share:
            continue
        more = {field[event]: n or 0, "engaged_ms": (ms or 0) if event == "engaged" else 0,
                "funnel_rows": 1}
        if button:
            more[BUTTON + button] = n or 0
        _add(site, more)
        _add(pages.setdefault(page, _blank()), more)
    return site, pages


def _metrics(raw, cov):
    """The numbers to show for one page (or the site): None where the source has no day in
    the window, and for the funnel also where it recorded nothing for the page (some pages
    carry no counter)."""
    n = report._n
    out = dict.fromkeys([k for k, *_ in METRICS + PAGE_METRICS] + [
        "non_ai_impressions", "intent", "install_buttons"])
    if cov["ai"]["days"]:
        out.update(ai_impressions=n(raw["ai_impressions"]), ai_clicks=n(raw["ai_clicks"]),
                   ai_ctr=ratio(raw["ai_clicks"], raw["ai_impressions"]))
    if cov["search"]["days"]:
        out.update(search_impressions=n(raw["impressions"]), search_clicks=n(raw["clicks"]),
                   search_ctr=ratio(raw["clicks"], raw["impressions"]),
                   search_position=ratio(raw["pos_sum"], raw["pos_impressions"], 1))
    if cov["ai"]["days"] and cov["ai"]["days"] == cov["search"]["days"]:
        out.update(non_ai_clicks=n(max(0, raw["clicks"] - raw["ai_clicks"])),
                   non_ai_impressions=n(max(0, raw["impressions"] - raw["ai_impressions"])))
        if raw["ai_impressions"] <= raw["impressions"]:   # else Google left the page out of one
            out["ai_share"] = ratio(raw["ai_impressions"], raw["impressions"])
    if cov["funnel"]["days"] and raw["funnel_rows"]:
        conv = raw["downloads"] + raw["copies"] + raw["email_links"]
        intent = conv + raw["install_clicks"]
        out.update(pageviews=n(raw["pageviews"]), downloads=n(raw["downloads"]),
                   copies=n(raw["copies"]), email_links=n(raw["email_links"]),
                   conversions=n(conv), conversion_rate=ratio(conv, raw["pageviews"]),
                   install_clicks=n(raw["install_clicks"]), intent=n(intent),
                   intent_rate=ratio(intent, raw["pageviews"]),
                   cta_clicks_per_100_pv=ratio(raw["install_clicks"] * 100, raw["pageviews"], 1),
                   install_buttons={k[len(BUTTON):]: {
                       "clicks": n(v), "clicks_per_100_pv": ratio(v * 100, raw["pageviews"], 1)}
                       for k, v in sorted(raw.items()) if k.startswith(BUTTON)},
                   engaged_avg_ms=ratio(raw["engaged_ms"], raw["engaged_n"], 0))
    return out


def _load(conn, w, floor):
    cov = coverage(conn, w, floor)
    site, raw = _raw(conn, w, floor)
    return {"window": {"start": w[0].isoformat(), "end": w[1].isoformat(), "days": _days(w)},
            "coverage": cov, "site": _metrics(site, cov), "raw": raw,
            "pages": {p: _metrics(r, cov) for p, r in raw.items()}}


# --- comparing two windows ---------------------------------------------------------------

def _comparable(cur, prev):
    """{source: ok | pending_data | not_comparable} for a change from `prev` to `cur`. A
    window reaching back before counting started is never fully covered."""
    out = {}
    for s in SOURCES:
        if cur["coverage"][s]["status"] != "ok":
            out[s] = "pending_data"
        elif prev["coverage"][s]["status"] != "ok":
            out[s] = "not_comparable"
        else:
            out[s] = "ok"
    return out


def _diff(cur, prev, status):
    """One number's change. `pct` is None from 0 (new) and wherever it cannot be compared."""
    out = {"status": status, "current": cur, "previous": prev, "delta": None, "pct": None}
    if status == "ok" and None not in (cur, prev):
        out.update(delta=round(cur - prev, 4), pct=pct_delta(cur, prev))
    return out


def _change(key, cur, prev, status):
    return _diff(cur[key], prev[key], status[_SOURCE[key]])


def _changes(cur, prev, status):
    return {k: _change(k, cur, prev, status) for k, *_ in METRICS}


def _buttons(cur, prev, status):
    """Each install button's clicks per 100 views, before and after: an experiment on a page
    is often judged by one of them."""
    def rate(w, name):
        if not w["pageviews"]:
            return None
        return w["install_buttons"].get(name, {"clicks_per_100_pv": 0.0})["clicks_per_100_pv"]
    names = set(cur["install_buttons"] or ()) | set(prev["install_buttons"] or ())
    return {b: _diff(rate(cur, b), rate(prev, b), status["funnel"]) for b in sorted(names)}


def _movers(key, cur, prev, status, min_ai):
    """Pages whose `key` rose or fell most, leaving out those too small to tell."""
    out = {"status": status[_SOURCE[key]], "winners": [], "losers": [], "winners_total": None,
           "losers_total": None}
    if out["status"] != "ok":
        return out
    rows, none = [], _metrics(_blank(), cur["coverage"])
    for page in set(cur["pages"]) | set(prev["pages"]):
        a, b = cur["pages"].get(page, none), prev["pages"].get(page, none)
        if key == "intent_rate":
            if min(a["pageviews"] or 0, b["pageviews"] or 0) < MIN_PAGEVIEWS:
                continue
        elif max(a[key], b[key]) < (min_ai if key == "ai_impressions" else MIN_CLICKS):
            continue
        c = _change(key, a, b, status)
        if c["delta"]:
            rows.append({"page": page, "current": a[key], "previous": b[key],
                         "delta": c["delta"], "pct": c["pct"],
                         "decay": c["pct"] is not None and c["pct"] <= DECAY_PCT})
    for name, sign in (("winners", 1), ("losers", -1)):
        got = sorted((r for r in rows if r["delta"] * sign > 0),
                     key=lambda r: (-r["delta"] * sign, r["page"]))
        out[name], out[name + "_total"] = got[:LIMIT], len(got)
    return out


# --- the report --------------------------------------------------------------------------

def _section(status, rows, **more):
    known = status != "pending_data"
    return dict({"status": status, "total": len(rows) if known else None, "rows": rows[:LIMIT]},
                **more)


def _blind_spots(cur, min_ai):
    """Pages whose visitors convert or go on to install, and that Google's AI features hardly
    show, most intent first. "Hardly" is under min_ai for a full window, less in step when
    fewer days are covered. A page needs MIN_PAGEVIEWS and MIN_INTENT to be ranked.

    A rate is high next to that of the pages other than `/`: the home page also takes the
    downloads the others send it, and has most of the views, so an average with it in would
    hide them all."""
    cov = cur["coverage"]
    statuses = {cov["ai"]["status"], cov["funnel"]["status"]}
    status = next(s for s in ("pending_data", "partial", "ok") if s in statuses)
    below = max(min_ai * (cov["ai"]["days"] or cov["ai"]["of"]) / cov["ai"]["of"], 1)
    pages = {p: m for p, m in cur["pages"].items() if m["pageviews"]}
    total = sum(m["intent"] for m in pages.values())
    others = [m for p, m in pages.items() if p != "/"] or list(pages.values())
    typical = ratio(sum(m["intent"] for m in others), sum(m["pageviews"] for m in others))
    rows, thin = [], 0
    if status != "pending_data":
        for page, m in pages.items():
            if not m["intent"] or m["ai_impressions"] >= below:
                continue
            if m["pageviews"] < MIN_PAGEVIEWS or m["intent"] < MIN_INTENT:
                thin += 1
                continue
            why = [name for name, hit in (
                ("rate", m["intent_rate"] >= typical),
                ("volume", m["intent"] >= VOLUME_SHARE * total)) if hit]
            if why:
                rows.append(dict(m, page=page, why=why))
    rows.sort(key=lambda r: (-r["intent"], -r["intent_rate"], r["page"]))
    return _section(status, rows, ai_impressions_below=round(below, 1),
                    typical_intent_rate=typical,
                    too_little_data=None if status == "pending_data" else thin)


def _header(today, days, lag_days, floor):
    if lag_days < 0 or days < 1:
        raise GrowthError("days must be at least 1 and lag days at least 0")
    return {"generated_on": today.isoformat(), "lag_days": lag_days, "days": days,
            "counting_from": floor.isoformat() if floor else None}


def _through(conn):
    """The newest day held per source, whatever the window: a stalled collector shows here."""
    one = lambda sql, *a: conn.execute(sql, a).fetchone()[0]  # noqa: E731
    scope = "SELECT MAX(day) FROM search_scope_daily WHERE engine = 'gsc' AND scope = ?"
    return {"ai": one(scope, GSC_SCOPES[1]), "search": one(scope, GSC_SCOPES[0]),
            "funnel": one("SELECT MAX(day) FROM wae_site_totals_daily")}


def build(conn, today, days=DAYS, lag_days=GSC_LAG_DAYS, min_ai=MIN_AI_IMPRESSIONS, since=None):
    """The weekly opportunity report. `since` is PILL_GROWTH_SINCE; a reset cutoff counts too."""
    floor = report.effective_since(conn, since)
    out = dict(_header(today, days, lag_days, floor), mode="opportunities",
               title="pill.dev AEO x conversions", min_ai_impressions=min_ai,
               low_ai_ctr=LOW_AI_CTR, data_through=_through(conn))
    start = today - _dt.timedelta(days=lag_days + days - 1)
    cur = _load(conn, _window(start, days), floor)
    prev = _load(conn, _window(start - _dt.timedelta(days=days), days), floor)
    status = _comparable(cur, prev)
    seen = sorted((dict(m, page=p) for p, m in cur["pages"].items() if m["ai_impressions"]),
                  key=lambda r: (-r["ai_impressions"], -r["ai_clicks"], r["page"]))
    ai = cur["coverage"]["ai"]["status"]
    out.update(
        current={k: cur[k] for k in ("window", "coverage")},
        previous={k: prev[k] for k in ("window", "coverage")},
        site=_changes(cur["site"], prev["site"], status),
        top_ai_pages=_section(ai, seen),
        zero_click_ai=_section(ai, [r for r in seen if r["ai_impressions"] >= min_ai
                                    and r["ai_ctr"] <= LOW_AI_CTR]),
        movers={k: _movers(k, cur, prev, status, min_ai) for k in MOVERS},
        blind_spots=_blind_spots(cur, min_ai))
    return out


def parse_urls(text):
    """--urls: comma-separated pill.dev paths or URLs, as page paths, each once."""
    out = []
    for part in (p.strip() for p in (text or "").split(",")):
        if not part:
            continue
        path = site_path(part)
        if not path.startswith("/"):
            raise GrowthError(f"bad page {part[:80]!r}: give a path (/integrations/) or a "
                              f"https://pill.dev/ URL")
        if path not in out:
            out.append(path)
    if not out:
        raise GrowthError("--urls names no page")
    return out


def experiment(conn, today, urls, shipped, days=DAYS, lag_days=GSC_LAG_DAYS, since=None):
    """One shipped change, before and after, for its pages, all of them together, and the rest
    of the site (what would have changed anyway).

    After: the newest settled days, at most `days`, none before the day after shipping.
    Before: as many days, ending `lag_days` before shipping (the ledger's baseline). Until a
    day after shipping has settled there is only the baseline, `days` long.
    """
    if shipped > today:
        raise GrowthError(f"--since {shipped.isoformat()} is in the future")
    floor = report.effective_since(conn, since)
    end = today - _dt.timedelta(days=lag_days)
    settled = max((end - shipped).days, 0)
    n = min(settled, days)
    pre_end = shipped - _dt.timedelta(days=lag_days)
    pre = _load(conn, _window(pre_end - _dt.timedelta(days=(n or days) - 1), n or days), floor)
    post = _load(conn, _window(end - _dt.timedelta(days=n - 1), n), floor) if n else None
    status = _comparable(post, pre) if post else dict.fromkeys(SOURCES, "pending_data")
    none = dict.fromkeys(pre["site"])

    def group(name, pick):
        def total(w):
            raw = _blank()
            for page, r in w["raw"].items():
                if pick(page):
                    _add(raw, r)
            return _metrics(raw, w["coverage"])
        now, was = total(post) if post else none, total(pre)
        return {"page": name, "changes": _changes(now, was, status),
                "install_buttons_per_100_pv": _buttons(now, was, status)}

    groups = [group(u, lambda p, u=u: p == u) for u in urls]
    if len(urls) > 1:
        groups.append(group("all of them", lambda p: p in urls))
    groups.append(group("rest of pill.dev", lambda p: p.startswith("/") and p not in urls))
    return dict(_header(today, days, lag_days, floor), mode="experiment",
                title="pill.dev AEO experiment check-in", urls=urls,
                shipped=shipped.isoformat(), days_settled=settled,
                checkpoint=max((c for c in CHECKPOINTS if c <= settled), default=None),
                data_through=_through(conn), status=status,
                before={k: pre[k] for k in ("window", "coverage")},
                after={k: post[k] for k in ("window", "coverage")} if post else None,
                groups=groups)


# --- rendering ----------------------------------------------------------------------------

DASH = "\u2014"


def _show(key, v):
    if v is None:
        return DASH
    kind = _KIND.get(key, "int")
    return report.fmt(v, {"rate": "pct", "ms": "ms"}.get(kind, "int"))


def _delta(key, c):
    """A change: % for counts, points for rates, the difference for a plain number; its
    status when it cannot be compared."""
    if c["status"] != "ok":
        return c["status"]
    if c["delta"] is None:
        return DASH
    if _KIND[key] == "rate":
        return f"{c['delta'] * 100:+.1f} pp"
    if _KIND[key] == "num":
        return f"{c['delta']:+.1f}"
    if c["pct"] is None:
        return "new" if c["delta"] else "0"
    return f"{c['pct']:+.1f}%"


def _pages(rows, keys, head=(), extra=lambda r: ()):
    return report._table(["Page"] + [_LABEL[k] for k in keys] + list(head), [
        [r["page"]] + [_show(k, r[k]) for k in keys] + list(extra(r)) for r in rows])


def _listing(title, section, table, **facts):
    """A heading, its status line, and the table; no table while there is no data."""
    out = [f"## {title}", "", " · ".join([f"Status: `{section['status']}`"] + [
        f"{k.replace('_', ' ')}: {v}" for k, v in facts.items()]), ""]
    if section["status"] != "pending_data":
        out.append(table)
    return out


def _count(section):
    if section["total"] is None:
        return DASH
    shown = len(section["rows"])
    return f"{shown} of {section['total']}" if section["total"] > shown else str(shown)


def _windows(m, names):
    rows = []
    for label, w in names:
        if w:
            cov = w["coverage"]
            rows.append([label, f"{w['window']['start']} to {w['window']['end']}"] + [
                f"{cov[s]['days']}/{cov[s]['of']} {cov[s]['status']}" for s in SOURCES])
        else:
            rows.append([label, DASH] + ["pending_data"] * len(SOURCES))
    rows.append(["Newest day held", ""] + [m["data_through"][s] or DASH for s in SOURCES])
    return report._table(["Window", "Days", "AI search", "All search (AI included)",
                          "Site funnel"], rows)


def _facts(m):
    return (f"Run: {m['generated_on']} · Lag: {m['lag_days']} days · Counting from: "
            f"{m['counting_from'] or DASH}")


def render_md(m):
    out = [f"# {m['title']}", "", _facts(m), ""]
    if m["mode"] == "experiment":
        out += [f"Shipped: {m['shipped']} · Settled days since: {m['days_settled']} · "
                f"Checkpoint: {'+%dd' % m['checkpoint'] if m['checkpoint'] else DASH}", "",
                _windows(m, (("Before", m["before"]), ("After", m["after"])))]
        for g in m["groups"]:
            out += [f"## {g['page']}", "", report._table(["Metric", "Before", "After", "Change"], [
                [_LABEL[k], _show(k, c["previous"]), _show(k, c["current"]), _delta(k, c)]
                for k, c in g["changes"].items()] + [
                [f"{b} / 100 views", _show(PER_100, c["previous"]), _show(PER_100, c["current"]),
                 _delta(PER_100, c)] for b, c in g["install_buttons_per_100_pv"].items()])]
        return "\n".join(out).rstrip() + "\n"

    top, zero, blind = m["top_ai_pages"], m["zero_click_ai"], m["blind_spots"]
    out += ["Conversions: downloads + install copies + email links · Intent rate: (conversions + "
            "install clicks) / pageviews, per page", "",
            _windows(m, (("Current", m["current"]), ("Previous", m["previous"]))),
            "## Site", "", report._table(["Metric", "Previous", "Current", "Change"], [
                [_LABEL[k], _show(k, c["previous"]), _show(k, c["current"]), _delta(k, c)]
                for k, c in m["site"].items()])]
    out += _listing("1. Top AI-visible pages", top, _pages(top["rows"], (
        "ai_impressions", "ai_clicks", "ai_ctr", "ai_share", "search_clicks", "pageviews",
        "downloads", "copies", "email_links", "install_clicks", PER_100)), pages=_count(top))
    out += _listing("2. AI impressions, few or no clicks", zero, _pages(zero["rows"], (
        "ai_impressions", "ai_clicks", "ai_ctr", "search_position", "intent_rate")),
        pages=_count(zero), AI_impressions=f">= {m['min_ai_impressions']}",
        AI_CTR=f"<= {report.fmt(m['low_ai_ctr'], 'pct')}")
    out += ["## 3. Winners and losers", ""]
    for key, mv in m["movers"].items():
        out += [f"### {_LABEL[key]}", "", f"Status: `{mv['status']}` · up: {mv['winners_total']} "
                f"· down: {mv['losers_total']}" if mv["status"] == "ok"
                else f"Status: `{mv['status']}`", ""]
        if mv["status"] == "ok":
            out.append(report._table(["Page", "Previous", "Current", "Change", "Flag"], [
                [r["page"], _show(key, r["previous"]), _show(key, r["current"]),
                 _delta(key, dict(r, status="ok")), "decay" if r["decay"] else ""]
                for r in mv["winners"] + mv["losers"]]))
    out += _listing("4. Commercial blind spots", blind, _pages(
        blind["rows"], ("downloads", "copies", "email_links", "install_clicks", PER_100,
                        "intent_rate", "pageviews", "ai_impressions", "search_impressions",
                        "search_position"), ["High"],
        lambda r: [" + ".join(r["why"])]), pages=_count(blind),
        AI_impressions=f"< {blind['ai_impressions_below']:g}",
        intent_rate_of_pages_but_home=_show("intent_rate", blind["typical_intent_rate"]),
        too_little_data=_show("", blind["too_little_data"]))
    return "\n".join(out).rstrip() + "\n"


render_json = report.render_json
