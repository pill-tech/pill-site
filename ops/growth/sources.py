"""Outbound pullers: GitHub, Homebrew, Google Search Console, Bing Webmaster, stores.

Each `pull_*` function reads one source, writes its rows into the store and returns a
small summary. It raises NotConfigured when the source has no settings yet (the run
records it as skipped) and GrowthError when a configured source fails.
"""
import datetime as _dt
import hashlib
import json
import re
import urllib.parse

from . import db
from .net import DAY_RE, GrowthError, NotConfigured, PartialFailure, clean_token

GH_API = "https://api.github.com"
REPO_RE = re.compile(r"^[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}$")
CASK_RE = re.compile(r"^[a-z0-9][a-z0-9@._+-]{0,99}$")
DEFAULT_REPOS = ("pill-tech/pill", "pill-tech/pill-link")
DEFAULT_CASKS = ("pill",)
MAX_PAGES = 400            # 40,000 stars / releases at 100 per page
RATE_WAIT_LIMIT = 60       # seconds we are willing to sleep for a rate-limit reset
LINK_RE = re.compile(r'<([^>]+)>\s*;\s*rel="([a-z]+)"')


def parse_repos(text):
    repos = [r.strip() for r in (text or "").split(",") if r.strip()]
    for r in repos:
        if not REPO_RE.match(r) or ".." in r:
            raise GrowthError(f"bad repo {r!r}: expected owner/name")
    return repos


def parse_link(header):
    return {rel: url for url, rel in LINK_RE.findall(header or "")}


# --- GitHub ----------------------------------------------------------------------------

def github_token(ctx, use_cli=True):
    tok = ctx.getenv("PILL_GROWTH_GITHUB_TOKEN", "GITHUB_TOKEN", "GH_TOKEN")
    if tok:
        return clean_token(tok, "GITHUB_TOKEN/GH_TOKEN"), "env"
    if use_cli:
        out = ctx.cli_output(["gh", "auth", "token"])
        if out and out.strip():
            return clean_token(out, "`gh auth token` output", "sign in again with `gh auth login`"), \
                "gh auth token"
    raise NotConfigured("set GITHUB_TOKEN or sign in with `gh auth login`")


class GitHub:
    def __init__(self, ctx, token):
        self.ctx, self.token = ctx, ctx.secret(token)

    def get(self, url, accept="application/vnd.github+json", allow=(200,)):
        if url.startswith("/"):
            url = GH_API + url
        if not url.startswith(GH_API + "/"):
            raise GrowthError("refusing to send the GitHub token outside api.github.com")
        headers = {"Authorization": f"Bearer {self.token}", "Accept": accept,
                   "X-GitHub-Api-Version": "2022-11-28"}
        where = f"GitHub {urllib.parse.urlsplit(url).path}"
        for attempt in (1, 2):
            r = self.ctx.request("GET", url, headers, what=where)
            if r.status in (403, 429) and attempt == 1:
                wait = self._rate_wait(r)
                if wait is not None:
                    if wait > RATE_WAIT_LIMIT:
                        raise GrowthError(f"{where} -> rate limited for {int(wait)}s more")
                    self.ctx.sleep(max(1, wait))
                    continue
            break
        if r.status in allow:
            return r
        if r.status in (401,):
            raise self.ctx.fail(f"{where} (token rejected)", r)
        raise self.ctx.fail(where, r)

    def _rate_wait(self, r):
        h = r.headers
        if "retry-after" in h:
            try:
                return float(h["retry-after"])
            except ValueError:
                return None
        if h.get("x-ratelimit-remaining") == "0" and "x-ratelimit-reset" in h:
            try:
                return float(h["x-ratelimit-reset"]) - self.ctx.now().timestamp()
            except ValueError:
                return None
        return None

    def json(self, url, **kw):
        r = self.get(url, **kw)
        return r.json(f"GitHub {url}"), r

    def pages(self, url, accept="application/vnd.github+json"):
        """Every item of a paginated list, following Link rel="next"."""
        n = 0
        while url:
            n += 1
            if n > MAX_PAGES:
                raise GrowthError(f"GitHub {url.split('?')[0]}: more than {MAX_PAGES} pages")
            data, r = self.json(url, accept=accept)
            if not isinstance(data, list):
                raise GrowthError("GitHub list answer is not a list")
            yield from data
            url = parse_link(r.headers.get("link")).get("next")


def _int(v):
    try:
        return int(v or 0)
    except (TypeError, ValueError):
        raise GrowthError(f"expected a number, got {str(v)[:30]!r}")


def pull_github(ctx, conn, today, repos):
    """Repo counters, 14-day traffic, referrers, paths, release assets and new stars."""
    tok, _ = github_token(ctx)
    gh = GitHub(ctx, tok)
    day = today.isoformat()
    summary, errors = {}, {}
    for repo in repos:
        conn.execute("SAVEPOINT repo")
        try:
            summary[repo] = _pull_repo(gh, conn, repo, day)
            conn.execute("RELEASE repo")
            if summary[repo].get("traffic_error"):
                errors[repo] = "traffic: " + summary[repo]["traffic_error"]
        except Exception as e:  # noqa: BLE001 - one repo must not sink the others
            conn.execute("ROLLBACK TO repo")
            conn.execute("RELEASE repo")
            errors[repo] = str(e) if isinstance(e, GrowthError) else type(e).__name__
    if errors:
        raise PartialFailure("; ".join(f"{k}: {v}" for k, v in errors.items()), summary)
    return summary


def _pull_repo(gh, conn, repo, day):
    info, _ = gh.json(f"/repos/{repo}")
    stars = _int(info.get("stargazers_count"))
    prev = db.previous_stars(conn, repo, day)
    db.upsert(conn, "gh_repo_daily", {
        "day": day, "repo": repo, "stars": stars, "forks": _int(info.get("forks_count")),
        "watchers": _int(info.get("watchers_count")),
        "open_issues": _int(info.get("open_issues_count")),
        "subscribers": _int(info.get("subscribers_count")),
        "stars_delta": None if prev is None else stars - prev})
    out = {"stars": stars}

    # Traffic needs push access: a 403 there must not lose the repo's stars and assets.
    conn.execute("SAVEPOINT traffic")
    try:
        _pull_traffic(gh, conn, repo, day, out)
        conn.execute("RELEASE traffic")
    except GrowthError as e:
        conn.execute("ROLLBACK TO traffic")
        conn.execute("RELEASE traffic")
        out["traffic_error"] = str(e)

    assets = 0
    for rel in gh.pages(f"{GH_API}/repos/{repo}/releases?per_page=100"):
        if rel.get("draft"):
            continue
        tag = str(rel.get("tag_name") or "")[:200]
        for a in rel.get("assets") or []:
            name = str(a.get("name") or "")[:300]
            if not tag or not name:
                continue
            count = _int(a.get("download_count"))
            db.upsert(conn, "gh_release_assets_daily", {
                "day": day, "repo": repo, "tag": tag, "asset_name": name,
                "download_count": count,
                "daily_delta": db.asset_delta(conn, repo, tag, name, day, count)})
            assets += 1
    out["assets"] = assets
    out["new_stars"], out["oldest_day"] = _pull_stars(gh, conn, repo)
    return out


def _pull_traffic(gh, conn, repo, day, out):
    # GitHub keeps 14 days of views/clones; every run re-stores all of them.
    for kind in ("views", "clones"):
        data, _ = gh.json(f"/repos/{repo}/traffic/{kind}?per=day")
        for b in data.get(kind) or []:
            d = str(b.get("timestamp", ""))[:10]
            if DAY_RE.match(d):
                db.upsert(conn, "gh_traffic_daily", {"day": d, "repo": repo, "kind": kind,
                                                     "count": _int(b.get("count")),
                                                     "uniques": _int(b.get("uniques"))})
        out[kind] = len(data.get(kind) or [])
    # Referrers and paths are GitHub's 14-day totals as seen on `day`.
    refs, _ = gh.json(f"/repos/{repo}/traffic/popular/referrers")
    conn.execute("DELETE FROM gh_referrers_daily WHERE day = ? AND repo = ?", (day, repo))
    for r in refs or []:
        db.upsert(conn, "gh_referrers_daily", {"day": day, "repo": repo,
                                               "referrer": str(r.get("referrer", ""))[:200],
                                               "count": _int(r.get("count")),
                                               "uniques": _int(r.get("uniques"))})
    paths, _ = gh.json(f"/repos/{repo}/traffic/popular/paths")
    conn.execute("DELETE FROM gh_paths_daily WHERE day = ? AND repo = ?", (day, repo))
    for p in paths or []:
        db.upsert(conn, "gh_paths_daily", {"day": day, "repo": repo,
                                           "path": str(p.get("path", ""))[:300],
                                           "count": _int(p.get("count")),
                                           "uniques": _int(p.get("uniques"))})


def _pull_stars(gh, conn, repo):
    """Store stars newer than the newest one stored, walking back from the last page.

    Logins are kept only as a salted SHA-256 (per-database salt), enough to dedupe.
    """
    accept = "application/vnd.github.star+json"
    salt = db.star_salt(conn)
    latest = db.latest_starred_at(conn, repo)
    first, r = gh.json(f"{GH_API}/repos/{repo}/stargazers?per_page=100", accept=accept)
    links = parse_link(r.headers.get("link"))
    pages = [first]
    if latest is None:
        url = links.get("next")
        n = 1
        while url:
            n += 1
            if n > MAX_PAGES:
                break
            page, r = gh.json(url, accept=accept)
            pages.append(page)
            url = parse_link(r.headers.get("link")).get("next")
    elif "last" in links:
        url, pages, n = links["last"], [], 0
        while url and n < MAX_PAGES:
            n += 1
            page, r = gh.json(url, accept=accept)
            pages.append(page)
            times = [str(s.get("starred_at") or "") for s in page or []]
            if not times or min(times) <= latest:
                break
            url = parse_link(r.headers.get("link")).get("prev")
    added, oldest = 0, None
    for page in pages:
        for s in page or []:
            at = str(s.get("starred_at") or "")
            login = str((s.get("user") or {}).get("login") or "")
            if not at or not login or not DAY_RE.match(at[:10]):
                continue
            if latest is not None and at <= latest:
                continue
            h = hashlib.sha256(f"{salt}\0{repo}\0{login}".encode()).hexdigest()[:32]
            cur = conn.execute("INSERT OR IGNORE INTO gh_stargazers (repo, login_hash, "
                               "starred_at, day) VALUES (?, ?, ?, ?)", (repo, h, at, at[:10]))
            if cur.rowcount:
                added += 1
                oldest = at[:10] if oldest is None or at[:10] < oldest else oldest
    return added, oldest


# --- Homebrew ----------------------------------------------------------------------------

def parse_casks(text):
    casks = [c.strip() for c in (text or "").split(",") if c.strip()]
    for c in casks:
        if not CASK_RE.match(c):
            raise GrowthError(f"bad cask name {c!r}")
    return casks


def pull_homebrew(ctx, conn, today, casks):
    day, out, missing = today.isoformat(), {}, []
    for cask in casks:
        r = ctx.request("GET", f"https://formulae.brew.sh/api/cask/{cask}.json",
                        what=f"Homebrew cask {cask}")
        if r.status == 404:
            missing.append(cask)
            continue
        if r.status != 200:
            raise ctx.fail(f"Homebrew cask {cask}", r)
        data = r.json(f"Homebrew cask {cask}")
        homepage = str(data.get("homepage") or "")
        if "pill.dev" not in homepage:
            raise NotConfigured(f"cask {cask} is not pill.dev's (homepage {homepage[:60]!r}); "
                                f"set PILL_GROWTH_CASKS")
        inst = (data.get("analytics") or {}).get("install") or {}

        def n(period):
            v = inst.get(period) or {}
            return _int(v.get(cask, sum(_int(x) for x in v.values()) if v else 0))
        row = {"day": day, "cask": cask, "installs_30d": n("30d"), "installs_90d": n("90d"),
               "installs_365d": n("365d")}
        db.upsert(conn, "homebrew_daily", row)
        out[cask] = row["installs_30d"]
    if missing and not out:
        raise NotConfigured(f"cask {', '.join(missing)} not published yet (404)")
    return {"casks": out, "not_published": missing}


# --- Google Search Console ---------------------------------------------------------------

def gsc_config(ctx):
    site = ctx.getenv("GSC_SITE_URL") or "sc-domain:pill.dev"
    if ctx.getenv("GSC_ACCESS_TOKEN"):
        return site, "access token"
    if all(ctx.getenv(k) for k in ("GSC_CLIENT_ID", "GSC_CLIENT_SECRET", "GSC_REFRESH_TOKEN")):
        return site, "refresh token"
    raise NotConfigured("set GSC_ACCESS_TOKEN or GSC_CLIENT_ID/GSC_CLIENT_SECRET/"
                        "GSC_REFRESH_TOKEN")


def gsc_access_token(ctx):
    tok = ctx.getenv("GSC_ACCESS_TOKEN")
    if tok:
        return ctx.secret(clean_token(tok, "GSC_ACCESS_TOKEN"))
    cid = ctx.secret(clean_token(ctx.getenv("GSC_CLIENT_ID") or "", "GSC_CLIENT_ID"))
    sec = ctx.secret(clean_token(ctx.getenv("GSC_CLIENT_SECRET") or "", "GSC_CLIENT_SECRET"))
    ref = ctx.secret(clean_token(ctx.getenv("GSC_REFRESH_TOKEN") or "", "GSC_REFRESH_TOKEN"))
    body = urllib.parse.urlencode({"grant_type": "refresh_token", "client_id": cid,
                                   "client_secret": sec, "refresh_token": ref}).encode()
    r = ctx.request("POST", "https://oauth2.googleapis.com/token",
                    {"Content-Type": "application/x-www-form-urlencoded"}, body,
                    what="Google OAuth token refresh")
    if r.status != 200:
        raise ctx.fail("Google OAuth token refresh", r)
    access = r.json("Google OAuth token refresh").get("access_token")
    return ctx.secret(clean_token(access or "", "Google access token",
                                  "Google sent a malformed one"))


def pull_gsc(ctx, conn, today, lookback=10):
    site, _ = gsc_config(ctx)
    tok = gsc_access_token(ctx)
    start = (today - _dt.timedelta(days=lookback)).isoformat()
    end = (today - _dt.timedelta(days=1)).isoformat()
    url = (f"https://www.googleapis.com/webmasters/v3/sites/"
           f"{urllib.parse.quote(site, safe='')}/searchAnalytics/query")
    rows_written = 0
    for dims in (["date"], ["date", "query"]):
        body = json.dumps({"startDate": start, "endDate": end, "dimensions": dims,
                           "rowLimit": 25000, "dataState": "all"}).encode()
        r = ctx.request("POST", url, {"Authorization": f"Bearer {tok}",
                                      "Content-Type": "application/json"}, body,
                        what="Search Console query")
        if r.status != 200:
            raise ctx.fail("Search Console query", r)
        for row in r.json("Search Console query").get("rows") or []:
            keys = row.get("keys") or []
            if not keys or not DAY_RE.match(str(keys[0])):
                continue
            query = "*" if len(dims) == 1 else str(keys[1] if len(keys) > 1 else "")[:300]
            db.upsert(conn, "search_daily", {
                "day": keys[0], "engine": "gsc", "query": query,
                "clicks": float(row.get("clicks") or 0),
                "impressions": float(row.get("impressions") or 0),
                "ctr": float(row.get("ctr") or 0), "position": float(row.get("position") or 0)})
            rows_written += 1
    return {"rows": rows_written, "since": start, "until": end}


# --- Bing Webmaster ------------------------------------------------------------------

BING_DATE_RE = re.compile(r"/Date\((-?\d+)(?:[+-]\d{4})?\)/")


def bing_day(v):
    m = BING_DATE_RE.match(str(v or ""))
    if not m:
        s = str(v or "")[:10]
        return s if DAY_RE.match(s) else None
    return _dt.datetime.fromtimestamp(int(m.group(1)) / 1000, _dt.timezone.utc).date().isoformat()


def bing_config(ctx):
    if not ctx.getenv("BING_WEBMASTER_API_KEY"):
        raise NotConfigured("set BING_WEBMASTER_API_KEY")
    return ctx.getenv("BING_SITE_URL") or "https://pill.dev/"


def pull_bing(ctx, conn, today):
    site = bing_config(ctx)
    key = ctx.secret(clean_token(ctx.getenv("BING_WEBMASTER_API_KEY"), "BING_WEBMASTER_API_KEY"))
    base = "https://ssl.bing.com/webmaster/api.svc/json/"
    rows_written = 0
    for method in ("GetRankAndTrafficStats", "GetQueryStats"):
        url = base + method + "?" + urllib.parse.urlencode({"siteUrl": site, "apikey": key})
        r = ctx.request("GET", url, what=f"Bing {method}")
        if r.status != 200:
            raise ctx.fail(f"Bing {method}", r)
        for row in r.json(f"Bing {method}").get("d") or []:
            d = bing_day(row.get("Date"))
            if not d:
                continue
            clicks, imps = float(row.get("Clicks") or 0), float(row.get("Impressions") or 0)
            query = "*" if method == "GetRankAndTrafficStats" else str(row.get("Query") or "")[:300]
            db.upsert(conn, "search_daily", {
                "day": d, "engine": "bing", "query": query, "clicks": clicks,
                "impressions": imps, "ctr": clicks / imps if imps else 0.0,
                "position": float(row.get("AvgImpressionPosition") or 0)})
            rows_written += 1
    return {"rows": rows_written}


# --- App Store Connect / Google Play (schema-ready, pending the mobile launch) --------

STORES = ("app_store", "google_play")
METRIC_RE = re.compile(r"^[a-z][a-z0-9_]{0,63}$")


def stores_config(ctx):
    path = ctx.getenv("PILL_GROWTH_STORE_EXPORT")
    if not path:
        # The live APIs need ES256 (App Store Connect) and RS256 (Play) signed JWTs, which
        # the standard library cannot sign: until the mobile launch, feed an export file.
        raise NotConfigured("pending mobile launch: set PILL_GROWTH_STORE_EXPORT to a JSON "
                            "export (see README)")
    return path


def pull_stores(ctx, conn, today):
    path = stores_config(ctx)
    try:
        with open(path) as f:
            data = json.load(f)
    except (OSError, ValueError) as e:
        raise GrowthError(f"cannot read store export: {type(e).__name__}")
    n = 0
    for row in (data.get("rows") if isinstance(data, dict) else None) or []:
        day, store, metric = str(row.get("day", "")), row.get("store"), str(row.get("metric", ""))
        if not DAY_RE.match(day) or store not in STORES or not METRIC_RE.match(metric):
            raise GrowthError(f"bad store export row {json.dumps(row)[:120]}")
        try:
            value = float(row.get("value") or 0)
        except (TypeError, ValueError):
            raise GrowthError(f"store export row for {day} {store} {metric}: value is not a "
                              f"number")
        db.upsert(conn, "store_daily", {"day": day, "store": store, "metric": metric,
                                        "value": value})
        n += 1
    return {"rows": n}
