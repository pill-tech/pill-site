"""Shareable investor reports: HTML (print-to-PDF), Markdown, JSON and CSV.

Built only from report.metrics() aggregates for a chosen period and the period of equal
length just before it. Default scope is `public`: the internal dogfood channel is left
out of downloads, the active fleet and version adoption. Every rendering passes
`assert_clean` before it is returned: no hash-like strings, no secrets, and (public
scope) no internal channel name, or the export fails closed.

Public API: build(conn, start, end, scope, title, note) render(data, fmt) assert_clean
"""
import csv
import datetime as _dt
import html
import io
import json
import re

from . import report
from .net import GrowthError

FORMATS = ("html", "md", "json", "csv")
HEX_RE = re.compile(r"(?<![0-9A-Za-z])[0-9a-fA-F]{16,}(?![0-9A-Za-z])")
INK, INK2, GRAPHITE, ASH, PAPER, PAPER2, SIGNAL = ("#121311", "#1D1E1B", "#5A5C54", "#9FA197",
                                                   "#F4F4F1", "#E7E7E2", "#FF4019")
METHODOLOGY = (
    "The pill.dev app sends no telemetry: nothing here comes from inside the product. "
    "Website figures come from a first-party, cookie-free counter on pill.dev (no cookies, "
    "no fingerprinting, no raw IP addresses; sessions are salted hashes that rotate daily). "
    "Downloads and active installs are counted at the edge of releases.pill.dev from "
    "update checks and file requests, keyed by salted hashes that rotate every day, week "
    "and month, so an install is counted without being identified. pill.link figures count "
    "remote hubs by a keyed one-way hash; retention is the share of hubs active exactly N "
    "days after they were first seen. GitHub, search and Homebrew figures come from their "
    "public or owner APIs. Edge counts are weighted for sampling and distinct counts are "
    "estimates. Website session hashes rotate daily, so over a multi-day period the "
    "visitor figure is a sum of daily unique visitors (visitor-days), not distinct people. "
    "Unique downloads are summed over days the same way: on each day, everyone (a salted hash "
    "of their network address) who fetched a file from releases.pill.dev with a browser, curl "
    "or Homebrew counts once, however many files or retries it took; someone who fetched files "
    "for two platforms is in both, and hubs updating themselves are left out. "
    "GitHub counts every fetch of a release file, mirrors and scrapers included: "
    "those are listed with the repository and never added to downloads. Install copies are "
    "copied install commands and download links. Changes compare "
    "with the period of equal length just before; retention changes are in percentage "
    "points.")
X_NOTE = (" X figures are the company account's own. Followers and posts are as last read. "
          "Impressions, profile visits and engagements are those of the Content panel of X's "
          "account analytics, over the days that were read; what X reports as promoted is a "
          "separate count and is not in them.")
APP_NOTE = (" App downloads are the mobile app's first-time downloads as its app stores count them, "
            "summed over the days read; redownloads and updates are apart. A store that does not "
            "say which downloads are first-time is listed with its own count and is not in the "
            "sum. They are never part of unique downloads.")
CONFIRMED_NOTE = (" Confirmed installs are hubs whose update checker asked releases.pill.dev in a "
                  "calendar month: active ones did on the last day counted, inactive ones only "
                  "earlier in it. Their hash is new each month, so months are never added up. "
                  "Until a new month has 7 days counted, or more installs, the month before leads.")
PUBLIC_NOTE = ("Internal dogfood builds are excluded from downloads, active installs and "
               "pill.link remote-hub figures. A remote hub that ever reports the internal "
               "dogfood channel is excluded for its whole history; hubs from before the relay "
               "recorded a channel, and never seen on it since, are counted.")


def _kpi(key, label, cur, prev, kind="int"):
    """A headline figure. Rates (kind "pct") change in percentage points, counts in %."""
    if kind == "pct":
        pp = None if cur is None or prev is None else round((cur - prev) * 100.0, 1)
        return {"key": key, "label": label, "current": cur, "previous": prev,
                "delta_pct": None, "delta_pp": pp, "kind": kind}
    return {"key": key, "label": label, "current": cur, "previous": prev,
            "delta_pct": report.pct_delta(cur, prev), "delta_pp": None, "kind": kind}


def _search_clicks(m):
    return sum(v["clicks"] or 0 for v in m["discovery"]["search"].values())


def _gh_views(m):
    return sum((v.get("views") or {}).get("count") or 0
               for v in m["discovery"]["github_traffic"].values())


def _x_section(m):
    """The X account over a period, or None when nothing was read by its end."""
    x, win = m["discovery"]["x"], m["window"]
    if not x["captured_at"]:
        return None
    eve = _dt.date.fromisoformat(win["start"]) - _dt.timedelta(days=1)
    late = x["followers_gained"] is not None and x["followers_from"] != eve.isoformat()
    return {"account": "@" + x["handle"], "followers": x["followers"],
            "followers_gained": x["followers_gained"],
            # Named when the change does not start where the period does.
            "counted_from": x["followers_from"] if late else None,
            "posts": x["posts_total"], "impressions": x["impressions"],
            "profile_visits": x["profile_visits"], "engagements": x["engagements"],
            "days_read": x["content_days"], "days": win["days"]}


X_COLUMNS = (("followers", "Followers"), ("followers_gained", "Gained"), ("posts", "Posts"),
             ("impressions", "Impressions"), ("profile_visits", "Profile visits"),
             ("engagements", "Engagements"))


def _x_basis(x):
    """What the X row stands on, where it is less than the whole period."""
    return " · ".join(
        ([f"Gained since {x['counted_from']}"] if x["counted_from"] else []) +
        ([f"Impressions, visits and engagements: {x['days_read']} of {x['days']} days"]
         if x["days_read"] < x["days"] else []))


def _app_section(m):
    """The app stores over a period, or None when none was read in it."""
    apps = m["app_downloads"]
    stores = [{k: x[k] for k in ("store", "label", "platform", "figure", "count", "in_total",
                                 "redownloads", "updates", "days", "last_day")}
              for x in apps["stores"] if x["days"]]
    return {"total": apps["total"], "whole": apps["whole"], "days": m["window"]["days"],
            "stores": stores} if stores else None


APP_COLUMNS = ("Store", "First-time downloads", "Not split", "Redownloads", "Updates", "Days read")


def _app_rows(a):
    """The app stores' table, but for its header. A store fills one of the first two columns."""
    return [[x["label"], _val(x["count"]) if x["in_total"] else "n/a",
             "n/a" if x["in_total"] else _val(x["count"]), _val(x["redownloads"]),
             _val(x["updates"]), f"{x['days']} of {a['days']}"] for x in a["stores"]]


def _confirmed_kpi(cur, prev):
    """Confirmed installs of the month that leads (report.lead_month), named with it. The change
    is between two whole calendar months: no month is set against itself or a part of one."""
    lead = report.confirmed_lead(cur["fleet"])
    before = report.confirmed_lead(prev["fleet"]) if prev is not None else None
    fair = before and lead["complete"] and before["complete"] and before["period"] < lead["period"]
    return _kpi("active_installs", f"Confirmed installs, {_month(lead)}", lead["total"],
                before["total"] if fair else None)


def _month(m):
    return m["period"] + ("" if m["complete"] else " to date")


CONFIRMED_COLUMNS = ("Month", "Confirmed", "Active", "Inactive", "Active on", "Avg daily")


def _confirmed_rows(months):
    return [[_month(m), _val(m["total"]), _val(m["active"]), _val(m["inactive"]),
             m["active_day"] or "n/a", _val(m["avg_daily"])] for m in months]


def build(conn, start, end, scope="public", title=None, note=None, cohort_start=None,
          since=None):
    report.check_scope(scope)
    if isinstance(start, str):
        start = _dt.date.fromisoformat(start)
    if isinstance(end, str):
        end = _dt.date.fromisoformat(end)
    if end < start:
        raise GrowthError("--to is before --from")
    if since:
        # The period shown starts no earlier than the launch day (metrics clamps it too).
        since = _dt.date.fromisoformat(since) if isinstance(since, str) else since
        if start < since <= end:
            start = since
    span = (end - start).days + 1
    pstart, pend = start - _dt.timedelta(days=span), start - _dt.timedelta(days=1)
    cur = report.metrics(conn, start, end, scope, cohort_start, since)
    # A previous period reaching back before the launch day or the reset cutoff is not
    # comparable: no previous figures and no change, never a full period set against a
    # shortened one. Nor is one from before anything was counted.
    counting_from = report.effective_since(conn, since)
    floor = report.comparison_floor(conn, since)
    comparable = report.previous_comparable(pstart, floor)
    prev = report.metrics(conn, pstart, pend, scope, cohort_start, since) if comparable else None

    def both(fn):
        return fn(cur), (fn(prev) if prev is not None else None)

    x = _x_section(cur)
    x_kpis = [] if x is None else [
        _kpi("x_followers", "X followers", *both(lambda m: m["discovery"]["x"]["followers"])),
        _kpi("new_x_followers", "New X followers",
             *both(lambda m: m["discovery"]["x"]["followers_gained"])),
        _kpi("x_impressions", "X impressions",
             *both(lambda m: m["discovery"]["x"]["impressions"]))]
    apps = _app_section(cur)
    app_kpis = [] if apps is None or apps["total"] is None else [
        _kpi("app_downloads", "App downloads (mobile)", *report.app_downloads_pair(cur, prev))]
    d30 = both(lambda m: m["relay"]["retention"]["all"]["d30"]["rate"])
    kpis = [
        _kpi("website_visitor_days", "Website visitor-days",
             *both(lambda m: m["website"]["visitor_days"])),
        _kpi("pageviews", "Pageviews", *both(lambda m: m["website"]["pageviews"])),
        _kpi("search_clicks", "Search clicks", *both(_search_clicks)),
        _kpi("install_copies", "Install copies",
             *both(lambda m: m["website"]["install_command_copies"])),
        _kpi("downloads", "Unique downloads",
             *both(lambda m: m["downloads"]["unique_downloads"])),
        *app_kpis,
        _kpi("install_script_fetches", "Install-script fetches",
             *both(lambda m: m["downloads"]["install_script_fetches"])),
        _confirmed_kpi(cur, prev),
        _kpi("daily_active_installs", "Avg daily active installs",
             *both(lambda m: m["fleet"]["dau_avg_total"])),
        _kpi("github_stars", "GitHub stars", *both(lambda m: m["discovery"]["stars_total"])),
        _kpi("new_stars", "New GitHub stars", *both(lambda m: m["discovery"]["new_stars"])),
        *x_kpis,
        _kpi("remote_hubs", "Monthly active remote hubs", *both(lambda m: m["relay"]["hubs_mau"])),
        _kpi("hub_d30", "Hub D30 retention", d30[0], d30[1], "pct"),
    ]
    w, dl = cur["website"], cur["downloads"]
    lead = report.confirmed_lead(cur["fleet"])
    months = [{k: m[k] for k in ("period", "complete", "total", "active", "inactive", "active_day",
                                 "avg_daily")}
              for m in cur["fleet"]["months"] if m["total"] is not None]
    funnel = [
        {"stage": "Discovery", "detail": "search clicks + GitHub views",
         "value": _search_clicks(cur) + _gh_views(cur)},
        {"stage": "Website", "detail": "visitor-days", "value": w["visitor_days"]},
        {"stage": "Intent", "detail": "install copies + desktop download clicks",
         "value": w["install_command_copies"] + w["download_clicks"]},
        {"stage": "Downloads", "detail": "unique downloads, hub auto-updates left out",
         "value": dl["unique_downloads"]},
        {"stage": "Active fleet", "detail": f"confirmed installs, {_month(lead)}",
         "value": lead["total"]},
        {"stage": "Remote", "detail": "monthly active pill.link hubs",
         "value": cur["relay"]["hubs_mau"]},
    ]
    gh = [{"repo": repo, "stars": v["stars"], "stars_gained": v["stars_gained"],
           "forks": v["forks"],
           "views": (cur["discovery"]["github_traffic"].get(repo, {}).get("views") or {}).get("count"),
           "clones": (cur["discovery"]["github_traffic"].get(repo, {}).get("clones") or {}).get("count"),
           "release_files": dl["github_release_by_repo"].get(repo, 0)}
          for repo, v in cur["discovery"]["github_repos"].items()]
    ret = cur["relay"]["retention"]
    data = {
        "format": "pill-growth-investor/1",
        "title": (title or "pill.dev growth update").strip(),
        "note": (note or "").strip(),
        "company": "Pill Technologies OÜ",
        "period": {"from": start.isoformat(), "to": end.isoformat(), "days": span},
        "previous_period": {"from": pstart.isoformat(), "to": pend.isoformat(),
                            "comparable": comparable},
        "since": since.isoformat() if since else None,
        "counting_from": counting_from.isoformat() if counting_from else None,
        "comparable_from": floor.isoformat() if floor else None,
        "scope": scope,
        "kpis": kpis,
        "funnel": funnel,
        "downloads_by_os": [{"os": x["os"] or "unknown", "downloads": x["downloads"]}
                            for x in dl["by_os"]],
        "downloads_by_arch": [{"arch": x["arch"] or "unknown", "downloads": x["downloads"]}
                              for x in dl["by_arch"]],
        "app_downloads": apps,
        "confirmed_installs": months,
        "github": gh,
        "x": x,
        "retention": {"as_of": ret["as_of"], "offsets": ret["offsets"],
                      "cohorts": ret["cohorts"], "all": ret["all"],
                      "excluded_initial_day": ret.get("excluded_initial_day")},
        "series": {"pageviews": cur["series"]["pageviews"],
                   "downloads": cur["series"]["downloads"],
                   **({"app_downloads": cur["series"]["app_downloads"]} if app_kpis else {})},
        "methodology": METHODOLOGY + (CONFIRMED_NOTE if months else "") + (
            APP_NOTE if apps else "") + (X_NOTE if x else "") + (" " + PUBLIC_NOTE if scope == "public" else "") + (
            f" Hubs first seen on {ret['excluded_initial_day']}, the first day of relay data, "
            f"are left out of retention and new hubs: their real start date is unknown."
            if ret.get("excluded_initial_day") else ""),
    }
    return data


# --- guards ---------------------------------------------------------------------------

def assert_clean(text, scope, secrets=()):
    """Refuse an export holding a hash-like string, a secret, or (public) the internal channel."""
    if HEX_RE.search(text):
        raise GrowthError("investor export would contain a hash-like string; refusing it")
    for s in secrets:
        if s and s in text:
            raise GrowthError("investor export would contain a secret; refusing it")
    if scope == "public" and report.INTERNAL_CHANNEL in text.lower():
        raise GrowthError("public investor export mentions the internal channel; refusing it")
    return text


# --- renderers ---------------------------------------------------------------------

def _val(v, kind="int"):
    return report.fmt(v, kind)


def _delta(k):
    """A KPI's change: "+12.5%" for counts, "+3.2 pp" for rates."""
    if k.get("kind") == "pct":
        d = k.get("delta_pp")
        return "n/a" if d is None else f"{'+' if d >= 0 else ''}{d:.1f} pp"
    d = k.get("delta_pct")
    return "n/a" if d is None else f"{'+' if d >= 0 else ''}{d:.1f}%"


def _versus(data):
    """What the changes compare with: the previous period, or why there is none."""
    pp = data["previous_period"]
    if pp.get("comparable", True):
        return f"vs {pp['from']} → {pp['to']}"
    return ("no comparable previous period (counting starts "
            f"{data.get('comparable_from') or data['period']['from']})")


def render_md(data):
    p = data["period"]
    out = [f"# {data['title']}", "",
           f"**{p['from']} → {p['to']}** ({p['days']} days) · {_versus(data)}", ""]
    if data["note"]:
        out += [data["note"], ""]
    out += ["## Headlines", "", "| Metric | This period | Previous | Change |", "|---|---|---|---|"]
    for k in data["kpis"]:
        out.append(f"| {k['label']} | {_val(k['current'], k['kind'])} | "
                   f"{_val(k['previous'], k['kind'])} | {_delta(k)} |")
    out += ["", "## Funnel", ""]
    out += [f"{i + 1}. **{f['stage']}**: {_val(f['value'])} ({f['detail']})"
            for i, f in enumerate(data["funnel"])]
    if data["downloads_by_os"]:
        out += ["", "## Unique downloads by platform", "", "| OS | Unique downloads |",
                "|---|---|"]
        out += [f"| {x['os']} | {_val(x['downloads'])} |" for x in data["downloads_by_os"]]
    if data["app_downloads"]:
        out += ["", "## Mobile app stores", "", "| " + " | ".join(APP_COLUMNS) + " |",
                "|" + "---|" * len(APP_COLUMNS)]
        out += ["| " + " | ".join(r) + " |" for r in _app_rows(data["app_downloads"])]
    if data["confirmed_installs"]:
        out += ["", "## Confirmed installs by month", "",
                "| " + " | ".join(CONFIRMED_COLUMNS) + " |", "|" + "---|" * len(CONFIRMED_COLUMNS)]
        out += ["| " + " | ".join(r) + " |" for r in _confirmed_rows(data["confirmed_installs"])]
    if data["github"]:
        out += ["", "## GitHub", "", "| Repo | Stars | Gained | Views | Clones | Release files |",
                "|---|---|---|---|---|---|"]
        out += [f"| {g['repo']} | {_val(g['stars'])} | {_val(g['stars_gained'])} | "
                f"{_val(g['views'])} | {_val(g['clones'])} | {_val(g['release_files'])} |"
                for g in data["github"]]
    if data["x"]:
        x = data["x"]
        out += ["", f"## X ({x['account']})", "",
                "| " + " | ".join(label for _k, label in X_COLUMNS) + " |",
                "|" + "---|" * len(X_COLUMNS),
                "| " + " | ".join(_val(x[k]) for k, _label in X_COLUMNS) + " |"]
        out += ["", _x_basis(x)] if _x_basis(x) else []
    out += ["", "## Remote hub retention", "", report.retention_table(data["retention"]).rstrip(),
            "", "---", "", f"_Methodology: {data['methodology']}_", "",
            f"_{data['company']}_"]
    return "\n".join(out) + "\n"


def render_json(data):
    return json.dumps(data, indent=2, sort_keys=True) + "\n"


def render_csv(data):
    buf = io.StringIO()
    out = csv.writer(buf, lineterminator="\n")

    class _Rows:
        @staticmethod
        def writerow(cells):
            out.writerow(list(cells) + [""] * (7 - len(cells)))
    wr = _Rows()
    wr.writerow(["section", "metric", "dimension", "current", "previous", "delta_pct",
                 "delta_pp"])
    wr.writerow(["period", "from", "", data["period"]["from"], data["previous_period"]["from"], ""])
    wr.writerow(["period", "to", "", data["period"]["to"], data["previous_period"]["to"], ""])
    wr.writerow(["period", "scope", "", data["scope"], "", ""])
    wr.writerow(["period", "previous_comparable", "", "",
                 "yes" if data["previous_period"].get("comparable", True) else "no", ""])
    for k in data["kpis"]:
        wr.writerow(["kpi", k["key"], "", _csvv(k["current"]), _csvv(k["previous"]),
                     _csvv(k["delta_pct"]), _csvv(k["delta_pp"])])
    for f in data["funnel"]:
        wr.writerow(["funnel", f["stage"], f["detail"], _csvv(f["value"]), "", ""])
    for x in data["downloads_by_os"]:
        wr.writerow(["downloads_by_os", "downloads", x["os"], _csvv(x["downloads"]), "", ""])
    for x in data["downloads_by_arch"]:
        wr.writerow(["downloads_by_arch", "downloads", x["arch"], _csvv(x["downloads"]), "", ""])
    for a in (data["app_downloads"] or {"stores": ()})["stores"]:
        for key in ("count", "redownloads", "updates", "days"):
            wr.writerow(["app_downloads", a["figure"] if key == "count" else key, a["label"],
                         _csvv(a[key]), "", ""])
    for m in data["confirmed_installs"]:
        for key in ("total", "active", "inactive", "active_day", "avg_daily"):
            wr.writerow(["confirmed_installs", key, m["period"], _csvv(m[key]), "", ""])
    for g in data["github"]:
        for key in ("stars", "stars_gained", "forks", "views", "clones", "release_files"):
            wr.writerow(["github", key, g["repo"], _csvv(g[key]), "", ""])
    if data["x"]:
        for key in [k for k, _label in X_COLUMNS] + ["days_read"]:
            wr.writerow(["x", key, data["x"]["account"], _csvv(data["x"][key]), "", ""])
    ret = data["retention"]
    for c in ret["cohorts"] + [ret["all"]]:
        wr.writerow(["retention", "hubs", c["cohort"], c["size"], "", ""])
        for n in ret["offsets"]:
            wr.writerow(["retention", f"d{n}", c["cohort"], _csvv(c[f"d{n}"]["rate"]), "", ""])
    for name, series in data["series"].items():
        for day, v in series:
            wr.writerow(["daily", name, day, _csvv(v), "", ""])
    return buf.getvalue()


def _csvv(v):
    return "" if v is None else v


# --- HTML -----------------------------------------------------------------------------

def _e(s):
    return html.escape(str(s), quote=True)


def _spark(series, label, w=520, h=120):
    vals = [v for _, v in series]
    if not vals:
        return ""
    top = max(vals) or 1
    n = len(vals)
    step = w / max(n - 1, 1)
    pts = [(i * step, h - 8 - (v / top) * (h - 24)) for i, v in enumerate(vals)]
    line = " ".join(f"{x:.1f},{y:.1f}" for x, y in pts)
    area = f"0,{h - 8} " + line + f" {pts[-1][0]:.1f},{h - 8}"
    total = sum(vals)
    return (f'<figure class="chart"><figcaption>{_e(label)} <b>{_e(report.fmt(total))}</b>'
            f'</figcaption><svg viewBox="0 0 {w} {h}" role="img" aria-label="{_e(label)} per '
            f'day, {_e(series[0][0])} to {_e(series[-1][0])}, peak {_e(report.fmt(top))}">'
            f'<line x1="0" y1="{h - 8}" x2="{w}" y2="{h - 8}" stroke="{PAPER2}"/>'
            f'<polygon points="{area}" fill="{PAPER2}"/>'
            f'<polyline points="{line}" fill="none" stroke="{INK}" stroke-width="2" '
            f'stroke-linejoin="round"/></svg>'
            f'<div class="axis"><span>{_e(series[0][0])}</span><span>{_e(series[-1][0])}</span>'
            f'</div></figure>')


def _bars(items, label_key, value_key, w=520):
    items = [x for x in items if x.get(value_key)]
    if not items:
        return '<p class="muted">No data yet.</p>'
    top = max(x[value_key] for x in items) or 1
    row_h, h = 30, 30 * len(items)
    out = [f'<svg viewBox="0 0 {w} {h}" role="img" aria-label="{_e(label_key)} breakdown">']
    for i, x in enumerate(items):
        y = i * row_h
        bw = max(2, (w - 220) * x[value_key] / top)
        out.append(f'<text x="0" y="{y + 19}" class="lbl">{_e(x[label_key])}</text>'
                   f'<rect x="140" y="{y + 6}" width="{bw:.1f}" height="18" rx="9" fill="{INK}"/>'
                   f'<text x="{140 + bw + 8:.1f}" y="{y + 19}" class="num">'
                   f'{_e(report.fmt(x[value_key]))}</text>')
    out.append("</svg>")
    return "".join(out)


CSS = f"""
@page {{ size: A4; margin: 14mm; }}
* {{ box-sizing: border-box; }}
html {{ -webkit-print-color-adjust: exact; print-color-adjust: exact; }}
body {{ margin: 0; background: {PAPER}; color: {INK};
  font: 15px/1.5 "Instrument Sans", ui-sans-serif, system-ui, -apple-system, "Segoe UI",
  Roboto, sans-serif; font-variant-numeric: tabular-nums; }}
main {{ max-width: 860px; margin: 0 auto; padding: 48px 32px 64px; }}
header {{ display: flex; align-items: center; gap: 12px; margin-bottom: 8px; }}
.mark {{ display: inline-block; width: 30px; height: 14px; border-radius: 7px;
  background: {SIGNAL}; }}
.brand {{ font-weight: 600; letter-spacing: -0.01em; }}
h1 {{ font-size: 32px; line-height: 1.15; letter-spacing: -0.02em; margin: 24px 0 4px; }}
h2 {{ font-size: 19px; margin: 40px 0 12px; letter-spacing: -0.01em; }}
.period, .muted, figcaption, .axis, .detail {{ color: {GRAPHITE}; }}
.note {{ margin: 16px 0 0; max-width: 64ch; }}
.kpis {{ display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-top: 28px; }}
.kpi {{ background: {PAPER2}; border-radius: 14px; padding: 14px 16px; break-inside: avoid; }}
.kpi .label {{ font-size: 13px; color: {GRAPHITE}; font-weight: 500; }}
.kpi .value {{ font-size: 26px; font-weight: 600; letter-spacing: -0.02em; }}
.kpi .delta {{ font-size: 13px; color: {GRAPHITE}; }}
section {{ break-inside: avoid; }}
table {{ width: 100%; border-collapse: collapse; font-size: 14px; }}
th, td {{ text-align: right; padding: 7px 8px; border-bottom: 1px solid {PAPER2}; }}
th:first-child, td:first-child {{ text-align: left; }}
th {{ font-weight: 500; color: {GRAPHITE}; font-size: 13px; }}
.even {{ table-layout: fixed; }}
.basis {{ font-size: 13px; margin: 8px 0 0; }}
.funnel li {{ display: grid; grid-template-columns: 140px 1fr 90px; align-items: center;
  gap: 12px; padding: 6px 0; }}
.funnel ol {{ list-style: none; padding: 0; margin: 0; }}
.funnel .bar {{ height: 18px; border-radius: 9px; background: {INK}; min-width: 2px; }}
.funnel .n {{ text-align: right; font-weight: 600; }}
.grid2 {{ display: grid; grid-template-columns: 1fr 1fr; gap: 24px; }}
figure.chart {{ margin: 0; }}
svg {{ width: 100%; height: auto; display: block; }}
svg .lbl, svg .num {{ font: 13px "Instrument Sans", ui-sans-serif, system-ui, sans-serif;
  fill: {INK}; }}
.axis {{ display: flex; justify-content: space-between; font-size: 12px; }}
footer {{ margin-top: 56px; padding: 16px 18px; border-radius: 14px; background: {PAPER2};
  font-size: 12px; color: {GRAPHITE}; }}
@media (max-width: 640px) {{ .kpis {{ grid-template-columns: 1fr 1fr; }}
  .grid2 {{ grid-template-columns: 1fr; }} main {{ padding: 32px 18px; }} }}
@media print {{ body {{ background: #fff; }} main {{ padding: 0; max-width: none; }}
  .kpi, footer {{ background: {PAPER}; }} }}
"""


def render_html(data):
    p, pp = data["period"], data["previous_period"]
    compared = (f"compared with {pp['from']} to {pp['to']}" if pp.get("comparable", True)
                else _versus(data))
    kpis = "".join(
        f'<div class="kpi"><div class="label">{_e(k["label"])}</div>'
        f'<div class="value">{_e(_val(k["current"], k["kind"]))}</div>'
        f'<div class="delta">{_e(_delta(k))} vs {_e(_val(k["previous"], k["kind"]))}'
        f'</div></div>' for k in data["kpis"])
    top = max([f["value"] or 0 for f in data["funnel"]] + [1])
    funnel = "".join(
        f'<li><span><b>{_e(f["stage"])}</b><br><span class="detail">{_e(f["detail"])}</span>'
        f'</span><span class="bar" style="width:{max(0.5, 100 * (f["value"] or 0) / top):.1f}%">'
        f'</span><span class="n">{_e(report.fmt(f["value"]))}</span></li>'
        for f in data["funnel"])
    ret = data["retention"]
    offs = ret["offsets"]
    ret_rows = "".join(
        f"<tr><td>{_e(c['cohort'])}</td><td>{_e(report.fmt(c['size']))}</td>" + "".join(
            f"<td>{_e(report.fmt(c[f'd{n}']['rate'], 'pct') if c[f'd{n}']['eligible'] else 'n/a')}"
            f"</td>" for n in offs) + "</tr>" for c in ret["cohorts"] + [ret["all"]])
    gh_rows = "".join(
        f"<tr><td>{_e(g['repo'])}</td><td>{_e(report.fmt(g['stars']))}</td>"
        f"<td>{_e(report.fmt(g['stars_gained']))}</td><td>{_e(report.fmt(g['views']))}</td>"
        f"<td>{_e(report.fmt(g['clones']))}</td>"
        f"<td>{_e(report.fmt(g['release_files']))}</td></tr>" for g in data["github"])
    apps = data["app_downloads"]
    app_section = "" if not apps else (
        '\n<section><h2>Mobile app stores</h2>\n<table><thead><tr>'
        + "".join(f"<th>{_e(c)}</th>" for c in APP_COLUMNS) + "</tr></thead><tbody>"
        + "".join("<tr>" + "".join(f"<td>{_e(c)}</td>" for c in r) + "</tr>"
                  for r in _app_rows(apps)) + "</tbody></table></section>")
    months = data["confirmed_installs"]
    confirmed_section = "" if not months else (
        '\n<section><h2>Confirmed installs by month</h2>\n<table><thead><tr>'
        + "".join(f"<th>{_e(c)}</th>" for c in CONFIRMED_COLUMNS) + "</tr></thead><tbody>"
        + "".join("<tr>" + "".join(f"<td>{_e(c)}</td>" for c in r) + "</tr>"
                  for r in _confirmed_rows(months)) + "</tbody></table></section>")
    x, x_section = data["x"], ""
    if x:
        x_section = (
            f"\n<section><h2>X ({_e(x['account'])})</h2>\n<table class=\"even\"><thead><tr>"
            + "".join(f"<th>{_e(label)}</th>" for _k, label in X_COLUMNS)
            + "</tr></thead><tbody><tr>"
            + "".join(f"<td>{_e(_val(x[k]))}</td>" for k, _label in X_COLUMNS)
            + "</tr></tbody></table>"
            + (f'<p class="muted basis">{_e(_x_basis(x))}</p>' if _x_basis(x) else "")
            + "</section>")
    note = f'<p class="note">{_e(data["note"])}</p>' if data["note"] else ""
    doc = f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{_e(data['title'])} · {_e(p['from'])} to {_e(p['to'])}</title>
<style>{CSS}</style></head>
<body><main>
<header><span class="mark" aria-hidden="true"></span><span class="brand">pill.dev</span></header>
<h1>{_e(data['title'])}</h1>
<div class="period">{_e(p['from'])} to {_e(p['to'])} · {_e(p['days'])} days · {_e(compared)}</div>
{note}
<div class="kpis">{kpis}</div>
<section class="funnel"><h2>Funnel</h2><ol>{funnel}</ol></section>
<section><h2>Daily trend</h2><div class="grid2">
{_spark(data['series']['pageviews'], 'Pageviews')}
{_spark(data['series']['downloads'], 'Unique downloads')}
</div></section>
<section><h2>Unique downloads by platform</h2><div class="grid2">
<div>{_bars(data['downloads_by_os'], 'os', 'downloads')}</div>
<div>{_bars(data['downloads_by_arch'], 'arch', 'downloads')}</div></div></section>{app_section}{confirmed_section}
<section><h2>GitHub</h2>
<table><thead><tr><th>Repository</th><th>Stars</th><th>Gained</th><th>Views</th><th>Clones</th>
<th>Release files</th></tr></thead><tbody>{gh_rows or '<tr><td colspan="6" class="muted">No data yet.</td></tr>'}
</tbody></table></section>{x_section}
<section><h2>Remote hub retention</h2>
<table><thead><tr><th>First seen</th><th>Hubs</th>{''.join(f'<th>D{n}</th>' for n in offs)}
</tr></thead><tbody>{ret_rows}</tbody></table></section>
<footer><p>{_e(data['methodology'])}</p><p>{_e(data['company'])}</p></footer>
</main></body></html>
"""
    return doc


def render(data, fmt, secrets=()):
    if fmt not in FORMATS:
        raise GrowthError(f"format must be one of {', '.join(FORMATS)}")
    text = {"html": render_html, "md": render_md, "json": render_json,
            "csv": render_csv}[fmt](data)
    return assert_clean(text, data["scope"], secrets)
