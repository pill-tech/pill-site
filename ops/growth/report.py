"""The founder growth funnel: one metrics pass over the store, rendered as Markdown or JSON.

`metrics(conn, start, end, scope)` is the single source of numbers for the founder
report, the investor report and the growth dashboard. It reads only aggregates: no
cohort hash, stargazer hash or session hash ever leaves it.

scope: `all` counts every release channel; `public` drops the internal dogfood
channel (`redpill`) from downloads, the active fleet and version adoption.
"""
import datetime as _dt
import json

from . import db
from .net import GrowthError

SCOPES = ("public", "all")
INTERNAL_CHANNEL = "redpill"
SCROLL_DEPTHS = (25, 50, 75, 100)


def check_scope(scope):
    if scope not in SCOPES:
        raise GrowthError(f"scope must be one of {', '.join(SCOPES)}")
    return scope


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


def ratio(a, b, digits=4):
    return round(a / b, digits) if b else None


def pct_delta(cur, prev):
    """Exact period-over-period change in percent (one decimal); None when prev is 0."""
    if cur is None or prev is None or not prev:
        return None
    return round((cur - prev) * 100.0 / prev, 1)


def metrics(conn, start, end, scope="all"):
    check_scope(scope)
    if isinstance(start, str):
        start = _dt.date.fromisoformat(start)
    if isinstance(end, str):
        end = _dt.date.fromisoformat(end)
    if end < start:
        raise GrowthError("window end is before its start")
    s, e = start.isoformat(), end.isoformat()
    days = (end - start).days + 1
    w = (s, e)
    chan = f" AND channel != '{INTERNAL_CHANNEL}'" if scope == "public" else ""

    # 1. Discovery ---------------------------------------------------------------
    search = {}
    for eng in ("gsc", "bing"):
        tot = _rows(conn, "SELECT SUM(clicks) c, SUM(impressions) i FROM search_daily WHERE "
                    "engine = ? AND query = '*' AND day BETWEEN ? AND ?", (eng, s, e))[0]
        if tot["i"] is None:
            tot = _rows(conn, "SELECT SUM(clicks) c, SUM(impressions) i FROM search_daily WHERE "
                        "engine = ? AND query != '*' AND day BETWEEN ? AND ?", (eng, s, e))[0]
        brand = _rows(conn, "SELECT SUM(clicks) c, SUM(impressions) i FROM search_daily WHERE "
                      "engine = ? AND query != '*' AND lower(query) LIKE '%pill%' AND "
                      "day BETWEEN ? AND ?", (eng, s, e))[0]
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
        repos[repo] = {"stars": last["stars"], "forks": last["forks"],
                       "watchers": last["subscribers"], "open_issues": last["open_issues"],
                       "stars_gained": None if not base else last["stars"] - base[0]["stars"],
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
        "new_stars": new_stars, "stars_per_day": round(new_stars / days, 2),
        "peak_star_day": star_days[0] if star_days else None,
    }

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
    install_copies = _one(conn, "SELECT SUM(events_count) FROM wae_site_daily WHERE event = "
                          "'copy' AND lower(target) LIKE '%install%' AND day BETWEEN ? AND ?", w)
    website = {
        "pageviews": evn("pageview"), "sessions": evn("*", "sessions"),
        "pageview_sessions": pv_sessions,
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
        "download_clicks": evn("download"), "download_sessions": evn("download", "sessions"),
        "download_conversion": ratio(evn("download", "sessions"), pv_sessions),
        "install_sh_fetches": evn("install_sh"),
    }

    # 3. Downloads & installs ------------------------------------------------------
    def rel_by(col, kind="artifact_download"):
        return [{col: r["k"], "downloads": _n(r["n"])} for r in _rows(
            conn, f"SELECT {col} k, SUM(events_count) n FROM wae_releases_daily WHERE kind = ? "
            f"AND day BETWEEN ? AND ?{chan} GROUP BY {col} ORDER BY n DESC, {col} LIMIT 15",
            (kind, s, e))]

    artifact = _one(conn, f"SELECT SUM(events_count) FROM wae_releases_daily WHERE kind = "
                    f"'artifact_download' AND day BETWEEN ? AND ?{chan}", w)
    scripts = _one(conn, f"SELECT SUM(events_count) FROM wae_releases_daily WHERE kind = "
                   f"'install_script' AND day BETWEEN ? AND ?{chan}", w)
    gh_assets = _rows(conn, "SELECT repo, SUM(daily_delta) n FROM gh_release_assets_daily WHERE "
                      "day BETWEEN ? AND ? GROUP BY repo ORDER BY repo", w)
    brew = _rows(conn, "SELECT cask, installs_30d, installs_90d, installs_365d FROM "
                 "homebrew_daily h WHERE day = (SELECT MAX(day) FROM homebrew_daily WHERE "
                 "cask = h.cask AND day BETWEEN ? AND ?) ORDER BY cask", w)
    stores = _rows(conn, "SELECT store, metric, SUM(value) value FROM store_daily WHERE day "
                   "BETWEEN ? AND ? GROUP BY store, metric ORDER BY store, metric", w)
    gh_total = sum(_n(r["n"]) for r in gh_assets)
    downloads = {
        "releases_artifact_downloads": _n(artifact), "install_script_fetches": _n(scripts),
        "github_release_downloads": gh_total,
        "github_release_by_repo": {r["repo"]: _n(r["n"]) for r in gh_assets},
        "total_downloads": _n(artifact) + _n(scripts) + gh_total,
        "by_os": rel_by("os"), "by_arch": rel_by("arch"), "by_format": rel_by("format"),
        "by_version": rel_by("version"),
        "homebrew": [dict(r) for r in brew],
        "stores": [{"store": r["store"], "metric": r["metric"], "value": _n(r["value"])}
                   for r in stores],
    }

    # 4. Active installed fleet ------------------------------------------------------
    def period(kind):
        out = {}
        for r in _rows(conn, f"SELECT channel, unique_hubs, period_key FROM "
                       f"wae_releases_fleet_periods p WHERE period_kind = ? AND period_start = "
                       f"(SELECT MAX(period_start) FROM wae_releases_fleet_periods WHERE "
                       f"period_kind = ? AND period_start <= ? AND period_end >= ?){chan} "
                       f"ORDER BY channel", (kind, kind, e, s)):
            out[r["channel"]] = {"installs": r["unique_hubs"], "period": r["period_key"]}
        return out

    dau_avg = {r["channel"]: round(r["n"] / days, 1) for r in _rows(
        conn, f"SELECT channel, SUM(unique_hubs) n FROM wae_releases_fleet_periods WHERE "
        f"period_kind = 'day' AND period_key BETWEEN ? AND ?{chan} GROUP BY channel "
        f"ORDER BY channel", w)}
    last_check = _one(conn, f"SELECT MAX(day) FROM wae_releases_daily WHERE kind = "
                      f"'channel_check' AND day BETWEEN ? AND ?{chan}", w) or None
    adoption = _rows(conn, f"SELECT ua_version version, channel, SUM(unique_day_hashes) "
                     f"installs FROM wae_releases_daily WHERE kind = 'channel_check' AND day = "
                     f"?{chan} GROUP BY ua_version, channel ORDER BY installs DESC, version "
                     f"LIMIT 15", (last_check,)) if last_check else []
    tar = {r["os"]: _n(r["n"]) for r in _rows(
        conn, f"SELECT os, SUM(events_count) n FROM wae_releases_daily WHERE kind = "
        f"'artifact_download' AND format = 'tar.gz' AND day BETWEEN ? AND ?{chan} GROUP BY os",
        w)}
    dau, wau, mau = period("day"), period("week"), period("month")
    fleet = {
        "dau": dau, "wau": wau, "mau": mau, "dau_avg": dau_avg,
        "dau_total": sum(v["installs"] for v in dau.values()),
        "wau_total": sum(v["installs"] for v in wau.values()),
        "mau_total": sum(v["installs"] for v in mau.values()),
        "dau_avg_total": round(sum(dau_avg.values()), 1),
        "version_adoption_day": last_check,
        "version_adoption": [{"version": r["version"] or "unknown", "channel": r["channel"],
                              "installs": r["installs"]} for r in adoption],
        "tarball_macos": tar.get("macos", 0), "tarball_linux": tar.get("linux", 0),
        "tarball_macos_linux_ratio": ratio(tar.get("macos", 0), tar.get("linux", 0), 2),
    }

    # 5. pill.link remote usage & retention -------------------------------------------
    def hubs_since(n):
        since = (end - _dt.timedelta(days=n - 1)).isoformat()
        return _one(conn, "SELECT COUNT(DISTINCT hub_cohort_hash) FROM relay_active_days "
                    "WHERE day BETWEEN ? AND ?", (since, e))

    relay_ev = {r["event"]: r for r in _rows(
        conn, "SELECT event, SUM(events_count) n, SUM(events_count * avg_active_clients) ac "
        "FROM wae_relay_daily WHERE day BETWEEN ? AND ? GROUP BY event", w)}

    def rn(name):
        return _n((relay_ev.get(name) or {}).get("n") or 0)

    hb = relay_ev.get("hub_heartbeat") or {}
    intensity = _rows(conn, "SELECT intensity_bucket bucket, SUM(events_count) windows FROM "
                      "wae_relay_daily WHERE event = 'hub_heartbeat' AND intensity_bucket != '' "
                      "AND day BETWEEN ? AND ? GROUP BY intensity_bucket", w)
    order = {"idle": 0, "light": 1, "moderate": 2, "heavy": 3}
    intensity.sort(key=lambda r: order.get(r["bucket"], 9))
    hub_days = _one(conn, "SELECT COUNT(*) FROM relay_active_days WHERE day BETWEEN ? AND ?", w)
    relay = {
        "hubs_dau": hubs_since(1), "hubs_wau": hubs_since(7), "hubs_mau": hubs_since(30),
        "hubs_dau_avg": round(hub_days / days, 1),
        "new_hubs": _one(conn, "SELECT COUNT(*) FROM relay_cohorts WHERE first_seen_day "
                         "BETWEEN ? AND ?", w),
        "tunnels_opened": rn("tunnel_open"), "pair_redirects": rn("pair_redirect"),
        "pair_to_tunnel": ratio(rn("tunnel_open"), rn("pair_redirect")),
        "devices_per_hub": round(hb["ac"] / hb["n"], 2) if hb.get("n") else None,
        "intensity": [{"bucket": r["bucket"], "windows": _n(r["windows"])} for r in intensity],
        "retention": db.retention(conn, end, cohort_since=end - _dt.timedelta(days=365)),
    }

    series = {
        "pageviews": _series(conn, "SELECT day, SUM(events_count) v FROM wae_site_totals_daily "
                             "WHERE event = 'pageview' AND day BETWEEN ? AND ? GROUP BY day", w,
                             start, end),
        "downloads": _series(conn, f"SELECT day, SUM(events_count) v FROM wae_releases_daily "
                             f"WHERE kind IN ('artifact_download', 'install_script') AND day "
                             f"BETWEEN ? AND ?{chan} GROUP BY day", w, start, end),
        "hubs": _series(conn, "SELECT day, COUNT(*) v FROM relay_active_days WHERE day BETWEEN "
                        "? AND ? GROUP BY day", w, start, end),
        "stars": _series(conn, "SELECT day, COUNT(*) v FROM gh_stargazers WHERE day BETWEEN ? "
                         "AND ? GROUP BY day", w, start, end),
    }
    return {"window": {"start": s, "end": e, "days": days}, "scope": scope,
            "discovery": discovery, "website": website, "downloads": downloads,
            "fleet": fleet, "relay": relay, "series": series}


def _series(conn, sql, args, start, end):
    got = {r["day"]: _n(r["v"]) for r in _rows(conn, sql, args)}
    return [[d, got.get(d, 0)] for d in db.day_list(start, end)]


# --- the founder report ---------------------------------------------------------------

def build(conn, today, days=7, scope="all", live=None):
    """The founder report: the last `days` days ending today (UTC)."""
    if days not in (7, 30, 90) and not (isinstance(days, int) and 1 <= days <= 365):
        raise GrowthError("days must be 1..365")
    start = today - _dt.timedelta(days=days - 1)
    m = metrics(conn, start, today, scope)
    m["title"] = "pill.dev founder growth funnel"
    m["generated_at"] = today.isoformat()
    m["live"] = live or {"wae": "off"}
    if live and live.get("engaged_median_ms") is not None:
        m["website"]["engaged_median_ms"] = _n(live["engaged_median_ms"])
    return m


def fmt(v, kind="int"):
    if v is None:
        return "n/a"
    if kind == "pct":
        return f"{v * 100:.1f}%"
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
    out.append(_table(["Repo", "Stars", "Gained", "Views", "Clones", "Unique cloners"], [
        [repo, fmt(v["stars"]), fmt(v["stars_gained"]),
         fmt(d["github_traffic"].get(repo, {}).get("views", {}).get("count")),
         fmt(d["github_traffic"].get(repo, {}).get("clones", {}).get("count")),
         fmt(d["github_traffic"].get(repo, {}).get("clones", {}).get("daily_uniques"))]
        for repo, v in d["github_repos"].items()]))
    peak = d["peak_star_day"]
    out.append(f"Star velocity: **{d['stars_per_day']}/day** ({fmt(d['new_stars'])} new)"
               + (f", peak {peak['day']} (+{peak['n']})" if peak else "") + "\n")
    if d["github_top_referrers"]:
        out += ["GitHub referrers (14-day):", "", _table(["Referrer", "Views", "Uniques"], [
            [x["referrer"], fmt(x["count"]), fmt(x["uniques"])]
            for x in d["github_top_referrers"]])]

    out += ["## 2. Website (pill.dev)", "",
            _table(["Pageviews", "Sessions", "Avg engaged", "Median engaged", "Demo",
                    "Install copies", "Outbound", "/dl conversion"], [[
                        fmt(w["pageviews"]), fmt(w["sessions"]), fmt(w["engaged_avg_ms"], "ms"),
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
    if w["top_ctas"]:
        out += ["Top CTAs:", "", _table(["Target", "Clicks"], [
            [x["target"], fmt(x["events"])] for x in w["top_ctas"]])]

    out += ["## 3. Downloads & installs", "",
            _table(["releases.pill.dev", "install.sh", "GitHub Releases", "Total"], [[
                fmt(dl["releases_artifact_downloads"]), fmt(dl["install_script_fetches"]),
                fmt(dl["github_release_downloads"]), fmt(dl["total_downloads"])]])]
    for key, label in (("by_os", "os"), ("by_arch", "arch"), ("by_format", "format"),
                       ("by_version", "version")):
        if dl[key]:
            out += [_table([label.capitalize(), "Downloads"],
                           [[x[label] or "unknown", fmt(x["downloads"])] for x in dl[key]])]
    if dl["homebrew"]:
        out.append(_table(["Cask", "30d", "90d", "365d"], [
            [b["cask"], fmt(b["installs_30d"]), fmt(b["installs_90d"]), fmt(b["installs_365d"])]
            for b in dl["homebrew"]]))
    if dl["stores"]:
        out.append(_table(["Store", "Metric", "Value"], [
            [x["store"], x["metric"], fmt(x["value"])] for x in dl["stores"]]))

    out += ["## 4. Active installed fleet", ""]
    chans = sorted(set(f["dau"]) | set(f["wau"]) | set(f["mau"]))
    out.append(_table(["Channel", "DAU", "WAU", "MAU", "Avg DAU"], [
        [c, fmt((f["dau"].get(c) or {}).get("installs")), fmt((f["wau"].get(c) or {}).get("installs")),
         fmt((f["mau"].get(c) or {}).get("installs")), fmt(f["dau_avg"].get(c))] for c in chans]))
    if f["version_adoption"]:
        out += [f"Version adoption ({f['version_adoption_day']}):", "", _table(
            ["Version", "Channel", "Installs"],
            [[x["version"], x["channel"], fmt(x["installs"])] for x in f["version_adoption"]])]
    out.append(f"Tarballs macOS : Linux = {fmt(f['tarball_macos'])} : {fmt(f['tarball_linux'])}"
               + (f" ({f['tarball_macos_linux_ratio']})" if f["tarball_macos_linux_ratio"]
                  is not None else "") + "\n")

    out += ["## 5. pill.link remote usage & retention", "",
            _table(["Hubs DAU", "WAU", "MAU", "New hubs", "Tunnels", "Pair → tunnel",
                    "Devices/hub"], [[
                        fmt(r["hubs_dau"]), fmt(r["hubs_wau"]), fmt(r["hubs_mau"]),
                        fmt(r["new_hubs"]), fmt(r["tunnels_opened"]),
                        fmt(r["pair_to_tunnel"], "pct"), fmt(r["devices_per_hub"])]])]
    if r["intensity"]:
        out.append("Intensity: " + ", ".join(f"{x['bucket']} {fmt(x['windows'])}"
                                             for x in r["intensity"]) + "\n")
    out += ["Hub cohort retention (day N after first seen):", "",
            retention_table(r["retention"])]
    return "\n".join(out).rstrip() + "\n"


def render_json(m):
    return json.dumps(m, indent=2, sort_keys=True) + "\n"
