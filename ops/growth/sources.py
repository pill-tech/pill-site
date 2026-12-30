"""Outbound pullers: GitHub, Homebrew, Google Search Console, Bing Webmaster; and what is read in
the browser: the app stores' figures (`growth.py import-stores`; stores.py pulls those that have an
API) and the X snapshots (`growth.py import-x`).

Each `pull_*` function reads one source, writes its rows into the store and returns a
small summary. It raises NotConfigured when the source has no settings yet (the run
records it as skipped) and GrowthError when a configured source fails.

Search Console and Bing credentials: the environment first; on macOS, only for what is
left unset there, the login Keychain (net.keychain): service `pill-growth-gsc` with accounts
`client_id`, `client_secret` and `refresh_token`, and service `pill-growth-bing` with
account `api_key`.
"""
import datetime as _dt
import hashlib
import json
import os
import re
import urllib.parse

from . import db
from .net import (DAY_RE, GrowthError, NotConfigured, PartialFailure, clean_token,
                  keychain, parse_day)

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

GSC_KEYCHAIN_SERVICE = "pill-growth-gsc"
GSC_OAUTH = (("GSC_CLIENT_ID", "client_id"), ("GSC_CLIENT_SECRET", "client_secret"),
             ("GSC_REFRESH_TOKEN", "refresh_token"))    # variable, Keychain account
GSC_SCOPES = ("overall", "generativeAi")   # Google's names; overall includes generativeAi
GSC_AI_SINCE = _dt.date(2026, 5, 18)       # Google holds no generativeAi data before it
GSC_LOOKBACK = 10            # days re-read by every snapshot
GSC_MAX_DAYS = 220
GSC_LAG_DAYS = 3             # Google may still change a day this recent
GSC_PAGE = 25000             # rows per request (Google's most)
GSC_MAX_PAGES = 40
SITE_HOSTS = ("pill.dev", "www.pill.dev")
WAE_PATH_MAX = 128           # cleanPath in workers/site-analytics/src/schema.ts
_FILE_RE = re.compile(r"\.[A-Za-z][A-Za-z0-9]{0,7}$")
# What the URL standard leaves as it is in a path; everything else is percent-encoded.
_PATH_SAFE = "".join(chr(c) for c in range(0x21, 0x7f) if chr(c) not in '"#<>?`{}')


def _env_or_keychain(ctx, service, names):
    """The secret for each (variable, Keychain account) in `names`, cleaned and registered
    for redaction, and where they came from. None when any is in neither place."""
    got, source = [], "env"
    for var, account in names:
        value = ctx.getenv(var)
        if not value:
            value, source = keychain(ctx, service, account), "keychain"
        if not value:
            return None, source
        got.append(ctx.secret(clean_token(value, f"{var} (or {service} {account})")))
    return got, source


def gsc_site(ctx):
    return ctx.getenv("GSC_SITE_URL") or "sc-domain:pill.dev"


def _gsc_oauth(ctx):
    got, source = _env_or_keychain(ctx, GSC_KEYCHAIN_SERVICE, GSC_OAUTH)
    if got is None:
        raise NotConfigured("set GSC_ACCESS_TOKEN or GSC_CLIENT_ID/GSC_CLIENT_SECRET/"
                            f"GSC_REFRESH_TOKEN (or the {GSC_KEYCHAIN_SERVICE} Keychain items)")
    return got, source


def gsc_config(ctx):
    """(property, which credentials) or NotConfigured. Asks Google nothing."""
    if ctx.getenv("GSC_ACCESS_TOKEN"):
        return gsc_site(ctx), "access token from env"
    return gsc_site(ctx), f"refresh token from {_gsc_oauth(ctx)[1]}"


def gsc_access_token(ctx):
    tok = ctx.getenv("GSC_ACCESS_TOKEN")
    if tok:
        return ctx.secret(clean_token(tok, "GSC_ACCESS_TOKEN"))
    (cid, sec, ref), _ = _gsc_oauth(ctx)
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


def site_path(url):
    """A pill.dev URL or path in the form the site Worker stores in WAE `path`, so the two
    join: '/', '/integrations/github/'.

    http, www, the query, the fragment and a trailing index.html are dropped, and a page
    gets the trailing slash pill.dev redirects to (a file such as /llms.txt does not). The
    `sc-domain:` property also reports subdomains: a page there comes back as
    'docs.pill.dev/x', which never equals a path of the main site.
    """
    s = str(url or "").strip()
    host = ""
    if s.startswith("/"):
        path = re.split(r"[?#]", s, maxsplit=1)[0]
    else:
        try:
            p = urllib.parse.urlsplit(s)
            host, path = (p.hostname or "").rstrip("."), p.path
        except ValueError:
            host, path = "", s
    path = urllib.parse.quote(path or "/", safe=_PATH_SAFE)
    if host not in SITE_HOSTS and not s.startswith("/"):
        return (host + path)[:300]
    if path.endswith("/index.html"):
        path = path[:-len("index.html")]
    last = path.rsplit("/", 1)[-1]
    if last and not _FILE_RE.search(last):
        path += "/"
    return path[:WAE_PATH_MAX]


def _float(v):
    try:
        return float(v or 0)
    except (TypeError, ValueError):
        raise GrowthError(f"Search Console returned a non-number {str(v)[:30]!r}")


def _gsc_query(ctx, site, tok, start, end, dims, scope):
    """Every row of one Search Analytics query, as ({keys: row}, first_incomplete_date).

    Rows are kept by their keys: two pages of an answer may repeat one when Google breaks
    a tie differently between requests.
    """
    what = f"Search Console query ({scope}, {'+'.join(dims)})"
    url = (f"https://www.googleapis.com/webmasters/v3/sites/"
           f"{urllib.parse.quote(site, safe='')}/searchAnalytics/query")
    rows, incomplete = {}, None
    for page in range(GSC_MAX_PAGES):
        body = json.dumps({"startDate": start.isoformat(), "endDate": end.isoformat(),
                           "dimensions": dims, "type": "web", "scope": scope,
                           "rowLimit": GSC_PAGE, "startRow": page * GSC_PAGE,
                           "dataState": "all"}).encode()
        r = ctx.request("POST", url, {"Authorization": f"Bearer {tok}",
                                      "Content-Type": "application/json"}, body, what=what)
        if r.status != 200:
            raise ctx.fail(what, r)
        out = r.json(what)
        if not isinstance(out, dict):
            raise GrowthError(f"{what}: answer is not an object")
        got = out.get("rows") or []      # no data at all: Google leaves `rows` out
        meta = out.get("metadata")
        first = str((meta if isinstance(meta, dict) else {}).get("first_incomplete_date") or "")
        if DAY_RE.match(first):
            incomplete = first
        for row in got:
            keys = tuple(str(k) for k in row.get("keys") or [])
            if len(keys) == len(dims) and DAY_RE.match(keys[0]):
                rows[keys] = {"clicks": _float(row.get("clicks")),
                              "impressions": _float(row.get("impressions")),
                              "ctr": _float(row.get("ctr")),
                              # Never sent for generativeAi: NULL, not a rank of 0.
                              "position": None if row.get("position") is None
                              else _float(row["position"])}
        if len(got) < GSC_PAGE:
            return rows, incomplete
    raise GrowthError(f"{what}: more than {GSC_PAGE * GSC_MAX_PAGES} rows; ask for fewer days")


def _by_path(rows):
    """{day: {path: row}} from {(day, URL): row}. URLs that are one page on pill.dev (http,
    www, ?utm_..., #section) are added up, their position weighted by impressions."""
    out = {}
    for (day, url), r in rows.items():
        t = out.setdefault(day, {}).setdefault(site_path(url), [0.0, 0.0, 0.0, 0.0])
        t[0] += r["clicks"]
        t[1] += r["impressions"]
        if r["position"] is not None:
            t[2] += r["position"] * r["impressions"]
            t[3] += r["impressions"]
    return {day: {path: {"clicks": c, "impressions": i, "ctr": c / i if i else 0.0,
                         "position": pos / seen if seen else None}
                  for path, (c, i, pos, seen) in pages.items()} for day, pages in out.items()}


def pull_gsc(ctx, conn, today, lookback=GSC_LOOKBACK):
    """Google web search: per day, query and page, overall and in generative AI features.

    `overall` includes `generativeAi`. Site totals and queries go to search_daily, as the
    reports read them; each scope's site total and pages go to search_scope_daily and
    search_page_daily, both or neither. Google leaves days without data out of its answer:
    one it has certainly processed (settled, and older than its newest day) is stored as 0,
    any other stays unknown.
    """
    site, tok = gsc_site(ctx), gsc_access_token(ctx)
    start, end = today - _dt.timedelta(days=lookback), today - _dt.timedelta(days=1)

    def ask(dims, scope="overall", since=start):
        return _gsc_query(ctx, site, tok, since, end, dims, scope)

    site_days, incomplete = ask(["date"])     # a bad token or property fails here, at once
    for (day,), r in site_days.items():
        db.upsert(conn, "search_daily", dict(r, day=day, engine="gsc", query="*",
                                             position=r["position"] or 0.0))
    settled = min([(today - _dt.timedelta(days=GSC_LAG_DAYS)).isoformat(),
                   max((d for d, in site_days), default="")])
    out = {"rows": len(site_days), "since": start.isoformat(), "until": end.isoformat(),
           "pages": {}}
    errors = []
    try:
        queries, _ = ask(["date", "query"])
        for (day, query), r in queries.items():
            db.upsert(conn, "search_daily", dict(r, day=day, engine="gsc", query=query[:300],
                                                 position=r["position"] or 0.0))
        out["rows"] += len(queries)
    except GrowthError as e:
        errors.append(str(e))
    for scope in GSC_SCOPES:
        since = start if scope == "overall" else max(start, GSC_AI_SINCE)
        if since > end:
            continue
        try:
            pages = _by_path(ask(["date", "page"], scope, since)[0])
            days, first = (site_days, incomplete) if scope == "overall" else \
                ask(["date"], scope, since)
        except GrowthError as e:
            errors.append(str(e))
            continue
        for day, by_path in pages.items():
            db.replace_search_pages(conn, day, "gsc", scope,
                                    [dict(r, page=path) for path, r in by_path.items()])
        for (day,), r in days.items():
            db.upsert(conn, "search_scope_daily", dict(r, day=day, engine="gsc", scope=scope))
        for day in db.day_list(since, end):
            if day <= settled and day < (first or "9999"):
                conn.execute("INSERT OR IGNORE INTO search_scope_daily (day, engine, scope, "
                             "clicks, impressions, ctr) VALUES (?, 'gsc', ?, 0, 0, 0)",
                             (day, scope))
        out["pages"][scope] = sum(len(p) for p in pages.values())
    if errors:
        raise PartialFailure("; ".join(errors), out)
    return out


# --- Bing Webmaster ------------------------------------------------------------------

BING_DATE_RE = re.compile(r"/Date\((-?\d+)(?:[+-]\d{4})?\)/")


def bing_day(v):
    m = BING_DATE_RE.match(str(v or ""))
    if not m:
        s = str(v or "")[:10]
        return s if DAY_RE.match(s) else None
    return _dt.datetime.fromtimestamp(int(m.group(1)) / 1000, _dt.timezone.utc).date().isoformat()


BING_KEYCHAIN_SERVICE = "pill-growth-bing"


def bing_config(ctx):
    """(site, API key, where the key is from) or NotConfigured."""
    got, source = _env_or_keychain(ctx, BING_KEYCHAIN_SERVICE,
                                   (("BING_WEBMASTER_API_KEY", "api_key"),))
    if got is None:
        raise NotConfigured("set BING_WEBMASTER_API_KEY (or the "
                            f"{BING_KEYCHAIN_SERVICE} Keychain item)")
    return ctx.getenv("BING_SITE_URL") or "https://pill.dev/", got[0], source


def pull_bing(ctx, conn, today):
    site, key, _ = bing_config(ctx)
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


# --- app stores, from their consoles read in the signed-in browser --------------------------

# Where the mobile app is published: key in store_daily -> (name, platform).
STORES = {"app_store": ("App Store", "ios"), "google_play": ("Google Play", "android"),
          "fdroid": ("F-Droid", "android"), "xiaomi": ("Xiaomi GetApps", "android"),
          "vivo": ("vivo V-Appstore", "android"), "honor": ("HONOR App Market", "android"),
          "huawei": ("Huawei AppGallery", "android")}
# What store_daily may hold of a store's day, whole numbers all:
#   first_downloads    people or devices that never had the app before (Apple: first-time
#                      downloads; Play: "New users"). The one figure added up as app downloads.
#   unsplit_downloads  what a store counts without saying which are first-time: it may hold
#                      redownloads and updates, so it stands beside the total and never in it.
#   redownloads, updates, uninstalls    as the store gives them, each apart.
STORE_METRICS = ("first_downloads", "unsplit_downloads", "redownloads", "updates", "uninstalls")
STORE_MOST = 10 ** 9
# Whose days are Pacific Time dates, over eight hours after the UTC day.
PACIFIC_STORES = ("app_store", "google_play")


def stores_config(ctx):
    path = ctx.getenv("PILL_GROWTH_STORE_EXPORT")
    if not path:
        raise NotConfigured("comes in with `growth.py import-stores`; or set "
                            "PILL_GROWTH_STORE_EXPORT to its JSON file")
    return os.path.expanduser(path.strip())


def parse_stores(text, now):
    """The store_daily rows of a store snapshot, every one checked before any is stored:

        {"captured_at": "2026-12-30T18:00:00Z",
         "rows": [{"day": "2026-12-28", "store": "google_play", "metric": "first_downloads",
                   "value": 3}, ...]}

    `store` is a key of STORES, `metric` one of STORE_METRICS, `value` a whole number. A day is
    taken once it is over where the store counts it. What the console does not show is left out:
    that is unknown, and 0 means the store said 0.
    """
    what = "store snapshot"
    try:
        data = json.loads(text)
    except (ValueError, RecursionError):
        raise GrowthError(f"{what} is not JSON")
    _only(data, ("captured_at", "rows"), what)
    at = _captured_at(data.get("captured_at"), now, what)
    rows = data.get("rows")
    if not isinstance(rows, list) or not rows:
        raise GrowthError(f"{what}: rows must be a list of figures")
    read = _dt.datetime.fromisoformat(at.replace("Z", "+00:00"))
    out = {}
    for i, row in enumerate(rows):
        where = f"{what} row {i + 1}"
        _only(row, ("day", "store", "metric", "value"), where)
        day = parse_day(row.get("day"), f"{where}: day").isoformat()
        store, metric, value = row.get("store"), row.get("metric"), row.get("value")
        for name, got, known in (("store", store, STORES), ("metric", metric, STORE_METRICS)):
            if not isinstance(got, str) or got not in known:
                raise GrowthError(f"{where}: {name} must be one of {', '.join(known)}")
        if type(value) is not int or not 0 <= value <= STORE_MOST:
            raise GrowthError(f"{where}: value must be a whole number, 0 or more")
        there = read - _dt.timedelta(hours=8 if store in PACIFIC_STORES else 0)
        if day >= there.date().isoformat():
            raise GrowthError(f"{where}: {day} was not over in {STORES[store][0]} at captured_at")
        if out.setdefault((day, store, metric), value) != value:
            raise GrowthError(f"{where}: a second {metric} for {store} on {day}")
    return [dict(zip(("day", "store", "metric"), key), value=v) for key, v in out.items()]


def store_stores(conn, rows):
    """Put parse_stores's rows in store_daily, each over what is there: stores revise their last
    days. What a snapshot leaves out keeps what is stored."""
    changed, stores = 0, {}
    for row in rows:
        have = conn.execute("SELECT value FROM store_daily WHERE day = ? AND store = ? AND "
                            "metric = ?", (row["day"], row["store"], row["metric"])).fetchone()
        if have is None or have[0] != row["value"]:
            db.upsert(conn, "store_daily", row)
            changed += 1
        stores[row["store"]] = max(stores.get(row["store"], ""), row["day"])
    return {"rows": len(rows), "changed": changed, "last_day": stores}


def pull_stores(ctx, conn, today):
    """The snapshot file at PILL_GROWTH_STORE_EXPORT."""
    path = stores_config(ctx)
    try:
        with open(path, encoding="utf-8") as f:
            text = f.read()
    except FileNotFoundError:
        raise NotConfigured("no store snapshot file at PILL_GROWTH_STORE_EXPORT yet")
    except (OSError, ValueError) as e:
        raise GrowthError(f"cannot read the store snapshot file: {type(e).__name__}")
    return store_stores(conn, parse_stores(text, ctx.now()))


# --- X (the company account), from snapshots read in the signed-in browser ---------------

# X's API is paid, so nothing here calls it. A file holds what one sitting read:
#   {"handle": "pilldotdev", "captured_at": "2026-12-27T06:05:00Z", "source_panel": "Content",
#    "rows": [{"day": "2026-12-26", "impressions": 412, "profile_visits": 9, ...},
#             {"day": "2026-12-27", "followers": 31, "following": 0, "posts_total": 9}]}
# `captured_at` and `rows` are required, `source_panel` too with any of db.X_CONTENT. A row
# holds a UTC `day` and whole numbers under the names in db.X_COUNTERS and db.X_FLOWS: that
# day's own, never a 7-day total. One left out, or null, is not known.
X_PANEL = "Content"
X_MOST = 10 ** 12
X_CLOCK_SKEW = _dt.timedelta(minutes=5)


def x_config(ctx):
    path = ctx.getenv("PILL_GROWTH_X_EXPORT")
    if not path:
        raise NotConfigured("comes in with `growth.py import-x`; or set PILL_GROWTH_X_EXPORT "
                            "to its JSON file")
    return os.path.expanduser(path.strip())


def _only(obj, names, what):
    """obj, when it is an object with no field beyond `names`: a misspelt one is no figure."""
    if not isinstance(obj, dict):
        raise GrowthError(f"{what} is not a JSON object")
    extra = sorted(set(obj) - set(names))
    if extra:
        raise GrowthError(f"{what}: unknown field {extra[0][:40]!r}; use {', '.join(names)}")
    return obj


def _captured_at(v, now, what="X snapshot"):
    try:
        at = _dt.datetime.fromisoformat(v.replace("Z", "+00:00"))
        at = at.astimezone(_dt.timezone.utc) if at.tzinfo else None
    except (AttributeError, TypeError, ValueError, OverflowError):
        at = None
    if at is None:
        raise GrowthError(f"{what}: captured_at must be a UTC time like 2026-12-27T06:05:00Z")
    if at > now + X_CLOCK_SKEW:
        raise GrowthError(f"{what}: captured_at is in the future")
    return at.strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_x(text, now):
    """The x_daily rows of an X snapshot, every one checked before any is stored."""
    try:
        data = json.loads(text)
    except (ValueError, RecursionError):
        raise GrowthError("X snapshot is not JSON")
    _only(data, ("handle", "captured_at", "source_panel", "rows"), "X snapshot")
    if data.get("handle", db.X_HANDLE) != db.X_HANDLE:
        raise GrowthError(f"X snapshot: handle must be {db.X_HANDLE}")
    panel = data.get("source_panel")
    if panel not in (None, X_PANEL):
        raise GrowthError(f"X snapshot: source_panel must be {X_PANEL}; what X reports as "
                          "promoted goes in promoted_impressions")
    at = _captured_at(data.get("captured_at"), now)
    rows = data.get("rows")
    if not isinstance(rows, list) or not rows:
        raise GrowthError("X snapshot: rows must be a list of days")
    figures, out = db.X_COUNTERS + db.X_FLOWS, []
    for i, row in enumerate(rows):
        _only(row, ("day",) + figures, f"X snapshot row {i + 1}")
        day = parse_day(row.get("day"), f"X snapshot row {i + 1}: day").isoformat()
        if day > at[:10]:
            raise GrowthError(f"X snapshot {day}: later than captured_at")
        known = {k: row[k] for k in figures if row.get(k) is not None}
        for k, v in known.items():
            if type(v) is not int or not 0 <= v <= X_MOST:
                raise GrowthError(f"X snapshot {day}: {k} must be a whole number, 0 or more")
        if not known:
            raise GrowthError(f"X snapshot {day}: no figure")
        if panel is None and set(known) & set(db.X_CONTENT):
            raise GrowthError(f"X snapshot {day}: {', '.join(k for k in known if k in db.X_CONTENT)}"
                              f' need "source_panel": "{X_PANEL}"')
        out.append(dict(known, day=day, handle=db.X_HANDLE, captured_at=at))
    return out


def store_x(conn, rows):
    """Merge parse_x's rows into x_daily; how many days they hold, and how many they changed.

    A figure a snapshot leaves out keeps what is stored. Of two for one figure the later
    capture's stands, in whatever order the files come. But what a day had so far does not
    stand in for what it had: once a day is read after its end, its earlier flows go.
    """
    changed = set()
    for row in rows:
        key = (row["day"], row["handle"])
        have = conn.execute("SELECT * FROM x_daily WHERE day = ? AND handle = ?", key).fetchone()
        have = {k: v for k, v in dict(have or {}).items() if v is not None}
        old, new = sorted((have, row), key=lambda r: r["captured_at"]) if have else ({}, row)
        if old and db.x_day_over(new) and not db.x_day_over(old):
            old = {k: v for k, v in old.items() if k not in db.X_FLOWS}
        merged = {k: v for k, v in {**old, **new}.items() if k != "source_panel"}
        if any(k in merged for k in db.X_CONTENT):
            merged["source_panel"] = X_PANEL
        if merged != have:
            db.upsert(conn, "x_daily", merged)
            changed.add(key)
    return {"handle": db.X_HANDLE, "days": len({r["day"] for r in rows}), "changed": len(changed),
            "captured_at": max(r["captured_at"] for r in rows)}


def pull_x(ctx, conn):
    """The snapshot file at PILL_GROWTH_X_EXPORT. No file yet, or one already stored, is
    skipped: a sync never fails for want of a fresh one."""
    path = x_config(ctx)
    try:
        with open(path, encoding="utf-8") as f:
            text = f.read()
    except FileNotFoundError:
        raise NotConfigured("no X snapshot file at PILL_GROWTH_X_EXPORT yet")
    except (OSError, ValueError) as e:
        raise GrowthError(f"cannot read the X snapshot file: {type(e).__name__}")
    out = store_x(conn, parse_x(text, ctx.now()))
    if not out["changed"]:
        raise NotConfigured(f"nothing newer than the X snapshot of {out['captured_at']}")
    return out
