#!/usr/bin/env python3
"""pill.dev founder growth dashboard: a private, Tailnet-only web UI over ops/growth.

Standard library only (Python 3.9+). Every number comes from ops/growth (report.metrics,
investor.build/render); this file adds no metric math of its own beyond period windows
and period-over-period deltas.

    python3 -I ops/growth-dashboard/server.py                 # http://127.0.0.1:8499
    python3 -I ops/growth-dashboard/server.py --db ~/growth.sqlite3 --no-r2

Security model:
- binds 127.0.0.1 by default and answers only allowlisted Host headers (DNS rebinding);
- every read opens a fresh in-memory copy of the store (db.open_memory_copy): no
  connection to the SQLite file outlives a request, and GET never writes;
- POST /api/sync needs `X-Pill-Growth: 1` and a same-origin Origin / Sec-Fetch-Site, and
  runs one snapshot at a time;
- strict CSP, no cookies, no external requests, no client telemetry;
- investor exports are always scope=public and pass ops/growth's fail-closed assert_clean.
"""
import argparse
import datetime as _dt
import http.server
import importlib
import importlib.util
import ipaddress
import json
import os
import re
import socket
import socketserver
import subprocess
import sys
import threading
import urllib.parse

HERE = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(HERE, "static")
GROWTH_DIR = os.path.normpath(os.path.join(HERE, "..", "growth"))
GROWTH_ENTRY = os.path.join(GROWTH_DIR, "growth.py")


def _load_growth():
    """Load ops/growth as the `pill_growth` package (works under `python3 -I`)."""
    spec = importlib.util.spec_from_file_location("pill_growth_entry", GROWTH_ENTRY)
    entry = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(entry)
    entry.load()
    p = entry.PACKAGE
    return tuple(importlib.import_module(f"{p}.{m}")
                 for m in ("net", "db", "report", "investor", "r2", "cli"))


net, db, report, investor, r2, cli = _load_growth()
GrowthError = net.GrowthError

DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 8499
# Loopback (127.0.0.1, localhost, ::1 on the bound port) is always answered; any other
# Host header (a Tailnet name like analytics.example.tail) must be configured with
# --allow-host or $PILL_GROWTH_DASHBOARD_HOSTS.
DEFAULT_ALLOWED_HOSTS = ()
WINDOWS = {"7": 7, "30": 30, "90": 90, "365": 365, "all": None}
TODAY = "today"           # today (UTC) alone: always live
TODAY_TREND_DAYS = 7      # its charts show today at the end of this many days
# KPIs that count a window's events from Cloudflare: unknown, not 0, until today's sync.
FLOW_KPIS = ("visitor_days", "pageviews", "intent", "downloads")
SERIES_SOURCE = {"pageviews": "wae", "visitors": "wae", "intent": "wae", "downloads": "wae",
                 "installs": "wae", "hubs": "wae", "stars": "github"}
# The X account's daily series hold a day only when a snapshot has it: any other is None.
X_SERIES = ("x_followers", "x_impressions")
# Likewise the app stores': a day no store was read for is unknown, never 0.
SPARSE_SERIES = X_SERIES + report.APP_SERIES
SCOPES = ("public", "all")
REPORT_FORMATS = {
    "html": ("text/html; charset=utf-8", "html"),
    "md": ("text/markdown; charset=utf-8", "md"),
    "json": ("application/json; charset=utf-8", "json"),
    "csv": ("text/csv; charset=utf-8", "csv"),
}
MAX_REPORT_DAYS = 366
MAX_TITLE = 120
MAX_NOTE = 2000
MAX_BODY = 64 * 1024
SYNC_TIMEOUT = 1800
HUB_UNKNOWN = "hub (version unknown)"
LOCK_BUSY = "another growth.py run is using"   # db.write_lock's message

CSP = ("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
       "img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; "
       "base-uri 'none'; form-action 'self'; frame-src 'self'; frame-ancestors {fa}")
STATIC_TYPES = {
    ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml",
    ".woff2": "font/woff2", ".png": "image/png", ".ico": "image/x-icon",
    ".txt": "text/plain; charset=utf-8",
}

# Strings that must never leave the server: hash-like hex, IP addresses.
HEX_RE = investor.HEX_RE
IPV4_RE = re.compile(r"(?<![\d.])(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}"
                     r"(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?![\d.])")
IPV6_RE = re.compile(r"(?<![0-9A-Za-z:])(?:(?:[0-9A-Fa-f]{1,4}:){3,7}[0-9A-Fa-f]{1,4}|"
                     r"(?:[0-9A-Fa-f]{1,4}:){1,6}:(?:[0-9A-Fa-f]{1,4}(?::[0-9A-Fa-f]{1,4})*)?|"
                     r"::(?:[0-9A-Fa-f]{1,4}:){0,5}[0-9A-Fa-f]{1,4})(?![0-9A-Za-z:])")
SCRUB_SKIP_KEYS = frozenset({"version"})  # semver like 1.2.3.4 is not an address


class BadRequest(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


# --- configuration ------------------------------------------------------------------

class Config:
    """What the server reads and runs. Tests build one with a temp db, a fixed clock and a
    stub sync runner; nothing here touches the network."""

    def __init__(self, db_path=None, no_r2=False, env=None, today=None, sync_runner=None,
                 r2_probe=None, allowed_hosts=(), port=DEFAULT_PORT, static_dir=STATIC_DIR):
        self.env = os.environ if env is None else env  # read live, never copied
        self.db_path = os.path.expanduser(db_path) if db_path else db.default_path(self.env)
        self.no_r2 = no_r2
        self._today = today
        self.sync_runner = sync_runner or default_sync_runner
        self._r2_probe = r2_probe
        self._r2_configured = None
        self.port = port
        self.allowed_hosts = {h.lower() for h in tuple(DEFAULT_ALLOWED_HOSTS) + tuple(allowed_hosts)
                              if h}
        self.static = _index_static(static_dir)
        self.sync_lock = threading.Lock()

    def today(self):
        if self._today is not None:
            return self._today() if callable(self._today) else self._today
        return _dt.datetime.now(_dt.timezone.utc).date()

    def secrets(self):
        return [v.strip() for k in cli.SECRET_ENVS for v in [self.env.get(k)] if v and v.strip()]

    def r2_configured(self):
        """Whether R2 credentials are set (cached; probed once, never prints a value)."""
        if self.no_r2:
            return False
        if self._r2_configured is None:
            if self._r2_probe is not None:
                self._r2_configured = bool(self._r2_probe())
            else:
                self._r2_configured = r2_present(self.env)
        return self._r2_configured

    def host_allowed(self, host):
        if not host:
            return False
        host = host.strip().lower()
        if host in self.allowed_hosts:
            return True
        try:
            u = urllib.parse.urlsplit("//" + host)
            name, port = u.hostname, u.port
        except ValueError:
            return False
        if not name or u.path or u.query or u.fragment or "@" in host:
            return False
        if name in self.allowed_hosts:
            return True
        return name in ("127.0.0.1", "localhost", "::1") and port in (None, self.port)


R2_ENVS = ("R2_GROWTH_ENDPOINT", "R2_GROWTH_ACCESS_KEY_ID", "R2_GROWTH_SECRET_ACCESS_KEY")
R2_KEYCHAIN_ACCOUNTS = ("endpoint", "access_key_id", "secret_access_key")


def r2_present(env, run=None, platform=None):
    """Whether R2 credentials exist, without reading any secret value.

    Env: only that the variables are set. Keychain (macOS): `security
    find-generic-password` without `-w`, so the password is never fetched or printed.
    """
    if all((env.get(k) or "").strip() for k in R2_ENVS):
        return True
    if (platform or sys.platform) != "darwin":
        return False
    run = run or subprocess.run
    for name, account in zip(R2_ENVS, R2_KEYCHAIN_ACCOUNTS):
        if (env.get(name) or "").strip():
            continue
        try:
            p = run(["security", "find-generic-password", "-s", r2.KEYCHAIN_SERVICE,
                     "-a", account], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                    timeout=10)
        except (OSError, subprocess.SubprocessError):
            return False
        if p.returncode != 0:
            return False
    return True


def _index_static(root):
    """Every file under static/, by URL path. Only these exact paths are ever served."""
    out = {}
    if not os.path.isdir(root):
        return out
    root = os.path.realpath(root)
    for d, _dirs, files in os.walk(root):
        for f in files:
            full = os.path.realpath(os.path.join(d, f))
            if not full.startswith(root + os.sep):
                continue
            ext = os.path.splitext(f)[1].lower()
            if ext not in STATIC_TYPES or f.startswith("."):
                continue
            rel = os.path.relpath(full, root).replace(os.sep, "/")
            out["/static/" + rel] = (full, STATIC_TYPES[ext])
    return out


def default_sync_runner(db_path, no_r2, env, sources=None):
    """Run `growth.py snapshot --json` (+ the R2 archive), of every source or only
    `sources` (comma list). Returns (code, stdout, stderr)."""
    argv = [sys.executable, "-I", "-B", GROWTH_ENTRY, "snapshot", "--json", "--db", db_path]
    if sources:
        argv += ["--sources", sources]
    if no_r2:
        argv.append("--no-r2")
    try:
        p = subprocess.run(argv, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                           timeout=SYNC_TIMEOUT, env=env, cwd=HERE)
    except subprocess.TimeoutExpired:
        return 124, "", "growth: snapshot timed out"
    return p.returncode, p.stdout, p.stderr


# --- scrubbing -----------------------------------------------------------------------------

def scrub_text(s, secrets=()):
    s = net.redact(s, secrets)
    s = HEX_RE.sub("[redacted]", s)
    s = IPV4_RE.sub("[redacted]", s)
    return IPV6_RE.sub("[redacted]", s)


def scrub(obj, secrets=(), key=None):
    """A copy of obj with every hash-like string, IP address and secret removed."""
    if isinstance(obj, dict):
        return {(scrub_text(k, secrets) if isinstance(k, str) else k): scrub(v, secrets, k)
                for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [scrub(v, secrets, key) for v in obj]
    if isinstance(obj, str):
        if key in SCRUB_SKIP_KEYS:
            return HEX_RE.sub("[redacted]", net.redact(obj, secrets))
        return scrub_text(obj, secrets)
    return obj


# --- reads -----------------------------------------------------------------------------

def store_span(conn):
    """(days that hold something, the first, the last) across the data tables. A day whose
    only rows are zeros a source's lookback filled in (db.DATA_ROWS) is none of them."""
    row = conn.execute(f"SELECT COUNT(*), MIN(day), MAX(day) FROM "
                       f"({db.data_days_sql()})").fetchone()
    return (row[0] or 0), row[1], row[2]


def days_through(conn, day):
    return conn.execute(f"SELECT COUNT(*) FROM ({db.data_days_sql()}) WHERE day <= ?",
                        (day,)).fetchone()[0] or 0


def _json_list(s, default):
    try:
        v = json.loads(s)
    except (TypeError, ValueError):
        return default
    return v if isinstance(v, type(default)) else default


SOURCE_STATUS_DAYS = 2    # covers the daily run, whatever the hourly and partial ones left out


def _import(run):
    """Whether a run only brought in what was read in the browser (growth.py import-x, or
    import-stores)."""
    return _json_list(run["sources_ok"], []) in (["x"], ["stores"]) and \
        not _json_list(run["sources_skipped"], {}) and not _json_list(run["errors_json"], {})


def source_status(runs):
    """[{name, status}]: where each source stands, over every kind of run.

    The hourly sync never archives to R2, a Links sync pulls Cloudflare alone and a manual
    run may take any subset, so one run's `skipped` often says only what that run was for.
    A source stands as its newest pull of the last SOURCE_STATUS_DAYS left it (ok or
    error), and as skipped when there was none. Those days end on the newest run that is a
    snapshot: an import says nothing of the other sources. `runs`: newest first.
    """
    stands, skipped, newest = {}, set(), None
    for run in runs:
        if not run["finished_at"]:
            continue
        try:
            day = _dt.date.fromisoformat(str(run["started_at"])[:10])
        except ValueError:
            continue
        if not _import(run):
            newest = newest or day
        if newest and (newest - day).days > SOURCE_STATUS_DAYS:
            break
        for status, names in (("ok", _json_list(run["sources_ok"], [])),
                              ("error", _json_list(run["errors_json"], {}))):
            for name in names:
                stands.setdefault(str(name), status)
        skipped.update(map(str, _json_list(run["sources_skipped"], {})))
    for name in skipped:
        stands.setdefault(name, "skipped")
    return [{"name": n, "status": stands[n]} for n in sorted(stands)]


def archive_status(conn, cfg):
    """The last snapshot and the last R2 archive, from the `runs` table.

    Only source names and states leave here: run errors can hold API details, so they are
    never returned (the sync endpoint returns its own redacted messages).
    """
    runs = conn.execute("SELECT started_at, finished_at, sources_ok, sources_skipped, "
                        "errors_json FROM runs ORDER BY started_at DESC").fetchall()
    last = next((r for r in runs if not _import(r)), None)
    run = None
    if last:
        ok = _json_list(last["sources_ok"], [])
        skipped = _json_list(last["sources_skipped"], {})
        errors = _json_list(last["errors_json"], {})
        sources = [{"name": str(n), "status": "ok"} for n in ok] + \
                  [{"name": str(n), "status": "skipped"} for n in sorted(skipped)] + \
                  [{"name": str(n), "status": "error"} for n in sorted(errors)]
        run = {"started_at": last["started_at"], "finished_at": last["finished_at"],
               "ok": bool(last["finished_at"]) and not errors,
               "finished": bool(last["finished_at"]),
               "sources_ok": len(ok), "sources_skipped": len(skipped),
               "sources_error": len(errors), "sources": sources}
    # Each source's newest successful pull. A pull stores the day it started on, so `day`
    # is the newest (partial) day the store can hold for it.
    synced = {}
    for r in runs:
        if r["finished_at"]:
            for name in _json_list(r["sources_ok"], []):
                synced.setdefault(str(name), {"day": str(r["started_at"])[:10],
                                              "at": r["finished_at"]})
    r2_run = synced.pop("r2_archive", None)
    r2_last = r2_run["at"] if r2_run else None
    archived = days_through(conn, r2_run["day"]) if r2_run else 0
    days, earliest, latest = store_span(conn)
    return {"last_run": run, "sources": source_status(runs), "synced": synced,
            "r2_last_sync": r2_last, "r2_archived_days": archived,
            "r2_configured": cfg.r2_configured(), "db_exists": os.path.exists(cfg.db_path),
            "db_days": days, "earliest_day": earliest, "latest_day": latest}


def healthz(cfg):
    conn = db.open_memory_copy(cfg.db_path)
    try:
        a = archive_status(conn, cfg)
    finally:
        conn.close()
    run = a["last_run"] or {}
    return {"ok": True, "db_exists": a["db_exists"], "db_days": a["db_days"],
            "earliest_day": a["earliest_day"], "latest_day": a["latest_day"],
            "last_run_at": run.get("finished_at") or run.get("started_at"),
            "last_run_ok": run.get("ok") if run else None,
            "r2_last_sync": a["r2_last_sync"], "r2_configured": a["r2_configured"]}


def _one_param(q, name, default=None):
    v = q.get(name)
    if v is None:
        return default
    if len(v) != 1:
        raise BadRequest(f"{name} must be given once")
    return v[0]


def last_full_day(conn, today):
    """The last UTC day the store holds in full. Windows end here, so a partly collected
    day never pulls the period-over-period changes down.

    At most yesterday. A snapshot rolls WAE up through the day it starts on, so that day
    is partial in the store until the next one: the latest finished run whose `wae`
    source succeeded vouches only for the days before it started. That covers the hours
    between midnight UTC and the daily snapshot, and days the WAE pull failed or did
    not run. With no such run, yesterday.
    """
    cap = today - _dt.timedelta(days=1)
    for started, ok in conn.execute("SELECT started_at, sources_ok FROM runs WHERE "
                                    "finished_at IS NOT NULL ORDER BY started_at DESC"):
        if "wae" not in _json_list(ok, []):
            continue
        try:
            d_wae = _dt.date.fromisoformat(str(started)[:10])
        except ValueError:
            continue
        return min(cap, d_wae - _dt.timedelta(days=1))
    return cap


def window_for(conn, days_key, end):
    """(start, end, days) for a dashboard window ending on `end`: the last complete UTC
    day, or today for a live one."""
    if days_key == TODAY:
        return end, end, 1
    if days_key == "all":
        _n, earliest, _latest = store_span(conn)
        start = end - _dt.timedelta(days=29)
        if earliest:
            start = min(_dt.date.fromisoformat(earliest), end)
        return start, end, (end - start).days + 1
    n = WINDOWS[days_key]
    return end - _dt.timedelta(days=n - 1), end, n


def _kpi(key, label, cur, prev, kind="int", **extra):
    k = investor._kpi(key, label, cur, prev, kind)  # same delta rules as investor exports
    k.update(extra)
    return k


def fleet_kpi(cur, full, prev):
    """Confirmed installs: the hubs the update checker saw. The figure is the leading month's
    (`mau_period`), or the count across months once that has reached it (`since_day`;
    report.installs_lead). No change is shown: a 7-day window would compare a month with itself
    and a 30-day one this month-to-date with a whole month. Its active and inactive, and what
    stands beside it, are in metrics.fleet. The comparable change is the average daily active installs over the two equal windows (none
    without `full` or `prev`: no full day, or no comparable previous window)."""
    f = cur["fleet"]
    pdau = prev["fleet"]["dau_avg_total"] if prev is not None else None
    lead = report.installs_lead(f)
    return _kpi("fleet_mau", "Confirmed installs", lead["total"], None,
                compared=None, mau_period=lead.get("period"), since_day=lead.get("since_day"),
                dau_avg=f["dau_avg_total"], dau_avg_previous=pdau,
                dau_avg_delta_pct=report.pct_delta(f["dau_avg_total"], pdau)
                if full is not None else None, previous=None, delta_pct=None)


def overview_kpis(cur, full, prev, stars, x):
    """The headline KPIs: `current` is `cur`'s figure, today included when it is live.

    The change never sets part of a day against a whole one: it compares `full`, the
    window's full days (`compared`; `cur` itself when it is not live), with `prev`, the
    equal span before them. `full` None (today alone): `previous` is yesterday, shown for
    reference with no change. `prev` None (not comparable): neither.
    """
    def kpi(key, label, fn, kind="int", **extra):
        compared = fn(full) if full is not None else None
        k = _kpi(key, label, compared, fn(prev) if prev is not None else None, kind, **extra)
        k.update(current=extra.get("current", fn(cur)), compared=compared)
        return k

    w, r = cur["website"], cur["relay"]
    return [
        kpi("visitor_days", "Visitor-days", lambda m: m["website"]["visitor_days"]),
        kpi("pageviews", "Pageviews", lambda m: m["website"]["pageviews"]),
        # Website intent (clicks on pill.dev) vs unique downloads (who releases.pill.dev served
        # a file to): never the same number, never added together. An app store's page opened
        # from pill.dev is in neither (website.store_clicks).
        kpi("intent", "Download intent (website)",
            lambda m: m["website"]["install_command_copies"] + m["website"]["download_clicks"],
            install_copies=w["install_command_copies"], download_clicks=w["download_clicks"],
            download_conversion=w["download_conversion"],
            email_links_sent=w.get("email_links_sent", 0)),
        kpi("downloads", "Unique downloads", lambda m: m["downloads"]["unique_downloads"],
            homebrew=cur["downloads"]["homebrew_downloads"]),      # inside the figure
        fleet_kpi(cur, full, prev),
        # As last synced in every window, today included (report.github_live). Stars given
        # after the window's end are named apart (`gained_live`, from `live_from`).
        kpi("stars", "GitHub stars", lambda m: m["discovery"]["stars_total"],
            current=stars["stars_total"], gained=cur["discovery"]["new_stars"],
            gained_live=stars["new_stars"], live_from=stars["from_day"]),
        # Likewise (report.x_live). `day` is the last read's; each change says what it counts from.
        kpi("x_followers", "X followers", lambda m: m["discovery"]["x"]["followers"],
            current=x["followers"], day=x["followers_day"],
            gained=cur["discovery"]["x"]["followers_gained"],
            gained_from=cur["discovery"]["x"]["followers_from"],
            gained_live=x["followers_gained"], live_from=x["followers_from"]),
        kpi("remote_mau", "Remote hubs, monthly", lambda m: m["relay"]["hubs_mau"],
            devices_per_hub=r["devices_per_hub"]),
        kpi("hub_d30", "Hub D30 retention",
            lambda m: m["relay"]["retention"]["all"]["d30"]["rate"], "pct",
            eligible=r["retention"]["all"]["d30"]["eligible"]),
    ]


def app_kpi(cur, full, prev):
    """The mobile app's downloads in the shape of a headline KPI. `through` is the last day every
    counted store reaches, `whole` whether they were read on all the days compared. Not one of
    overview_kpis: it is no part of the desktop figures."""
    compared, previous = (report.app_downloads_pair(full, prev) if full is not None else
                          (None, prev["app_downloads"]["total"] if prev is not None else None))
    k = _kpi("app_downloads", "App downloads", compared, previous,
             through=cur["app_downloads"]["through"],
             whole=(full or cur)["app_downloads"]["whole"])
    k.update(current=cur["app_downloads"]["total"], compared=compared)
    return k


def overview_funnel(m):
    """The acquisition-to-remote funnel, composed as investor.build composes it, but for the
    installs: here they are the headline's own (report.installs_lead), there always a month's."""
    w, lead = m["website"], report.installs_lead(m["fleet"])
    if "since_day" in lead:
        day = _dt.date.fromisoformat(lead["since_day"])
        counted = f"since {day.day} {day:%b %Y}"
    else:
        counted = _dt.date.fromisoformat(lead["period_start"]).strftime("%b %Y") + (
            "" if lead["complete"] else " so far")
    return [
        {"stage": "Discovery", "detail": "Search clicks · GitHub views",
         "value": investor._search_clicks(m) + investor._gh_views(m)},
        {"stage": "Website", "detail": "Visitor-days", "value": w["visitor_days"]},
        {"stage": "Intent", "detail": "Install copies · desktop /dl clicks",
         "value": w["install_command_copies"] + w["download_clicks"]},
        {"stage": "Downloads", "detail": "Unique downloads",
         "value": m["downloads"]["unique_downloads"]},
        {"stage": "Active fleet", "value": lead["total"],
         "detail": f"Update checker · {counted}"},
        {"stage": "Remote", "detail": "Monthly active pill.link hubs",
         "value": m["relay"]["hubs_mau"]},
    ]


def overview(cfg, days_key, scope, live=False, conn=None):
    """One dashboard window. It ends on the last full UTC day, or on today with `live`
    (always for `today`), as last synced. `conn`: a store copy to read, else its own."""
    if days_key not in WINDOWS and days_key != TODAY:
        raise BadRequest("days must be one of today, 7, 30, 90, 365, all")
    if scope not in SCOPES:
        raise BadRequest("scope must be public or all")
    live = bool(live) or days_key == TODAY
    today = cfg.today()
    since = report.since_from_env(cfg.env)  # PILL_GROWTH_SINCE, read live like the rest
    own = conn is None
    conn = db.open_memory_copy(cfg.db_path) if own else conn
    try:
        full_end = last_full_day(conn, today)
        start0, end, _span = window_for(conn, days_key, today if live else full_end)

        def metrics(first, last):
            return report.metrics(conn, first, last, scope, since=since, full_end=full_end)

        # From the launch day at most. A previous window reaching back before it, the reset
        # cutoff or the first day counted is not comparable (it would be counted from there
        # only): no previous figures.
        start, _end = report.clamp_window(start0, end, since)
        # The change compares full days: all of a window's, or in a live one those before
        # today. Today alone has none: the day before it stands for reference, once full.
        full_days = max((full_end - start).days + 1, 0)
        span = max(full_days, 1)
        pstart, pend = start - _dt.timedelta(days=span), start - _dt.timedelta(days=1)
        counting_from = report.effective_since(conn, since)
        comparable = pend <= full_end and report.previous_comparable(
            pstart, report.comparison_floor(conn, since))
        cur = metrics(start0, end)
        full = cur if not live else metrics(start0, full_end) if full_days else None
        prev = metrics(pstart, pend) if comparable else None
        stars = report.github_live(conn, end, today, since)
        x = report.x_live(conn, end, today, since)
        search_ai = report.search_ai(conn, start, end)
        trend = start
        if days_key == TODAY:
            trend0 = end - _dt.timedelta(days=TODAY_TREND_DAYS - 1)
            trend, _end = report.clamp_window(trend0, end, since)
            cur["series"] = metrics(trend0, end)["series"]
        search_through = dict(conn.execute("SELECT engine, MAX(day) FROM search_daily "
                                           "WHERE day <= ? GROUP BY engine",
                                           (end.isoformat(),)).fetchall())
        status = archive_status(conn, cfg)
    finally:
        if own:
            conn.close()
    for v in cur["fleet"]["version_adoption"]:
        if v["version"] == "hub":
            v["version"] = HUB_UNKNOWN
    kpis = overview_kpis(cur, full, prev, stars, x)
    # A day no sync has reached is unknown, never 0.
    synced_day = {n: (status["synced"].get(n) or {}).get("day") or "" for n in ("wae", "github")}
    synced_today = synced_day["wae"] >= today.isoformat()
    if live:
        for key, source in SERIES_SOURCE.items():
            known = max(synced_day[source], full_end.isoformat())
            cur["series"][key] = [[d, v if d <= known else None]
                                  for d, v in cur["series"][key]]
    if live and not synced_today:              # no hub seen today is not none there
        for ever in (cur["relay"]["confirmed_all_time"], cur["fleet"]["cumulative"]):
            if ever:
                ever.update(active_1d=None, inactive_1d=None)
        cur["relay"]["hubs_dau"] = None
    if days_key == TODAY:
        by_key = {k["key"]: k for k in kpis}
        if not synced_today:
            by_key["fleet_mau"]["dau_avg"] = None
            for key in FLOW_KPIS:
                by_key[key]["current"] = None
        if synced_day["github"] < today.isoformat():
            by_key["stars"]["gained"] = None
        # Beside today stands yesterday's own count, never an older one.
        if prev is not None and prev["discovery"]["x"]["followers_day"] != pend.isoformat():
            by_key["x_followers"]["previous"] = None
    out = {
        "generated_at": _dt.datetime.now(_dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "today": today.isoformat(), "through_day": full_end.isoformat(),
        "days": days_key, "scope": scope, "live": live, "synced_today": synced_today,
        "window": {"start": start.isoformat(), "end": end.isoformat(),
                   "days": max((end - start).days + 1, 0)},
        "previous_window": {"start": pstart.isoformat(), "end": pend.isoformat(),
                            "days": span, "comparable": comparable},
        "trend_window": {"start": trend.isoformat(), "end": end.isoformat()},
        "since": since.isoformat() if since else None,
        "counting_from": counting_from.isoformat() if counting_from else None,
        "empty": status["db_days"] == 0,
        "kpis": kpis,
        "app_kpi": app_kpi(cur, full, prev),
        "funnel": overview_funnel(cur),
        "metrics": cur,
        # The days before, to draw under the window's own. None when they are not comparable.
        "previous_series": prev["series"] if prev is not None else None,
        "github_live": stars,
        "x_live": x,
        "search_through": search_through,
        "search_ai": search_ai,
        "archive_status": status,
    }
    return scrub(out, cfg.secrets())


# --- investor report ---------------------------------------------------------------------

def report_params(params):
    """Validate investor-report params (dict name -> str). Raises BadRequest."""
    scope = params.get("scope")
    if scope not in (None, "", "public"):
        raise BadRequest("investor reports from the dashboard are always scope=public")
    fmt = params.get("format") or "html"
    if fmt not in REPORT_FORMATS:
        raise BadRequest("format must be one of html, md, json, csv")
    try:
        start = net.parse_day(params.get("from") or "", "from")
        end = net.parse_day(params.get("to") or "", "to")
    except GrowthError as e:
        raise BadRequest(str(e))
    if end < start:
        raise BadRequest("to is before from")
    if (end - start).days + 1 > MAX_REPORT_DAYS:
        raise BadRequest(f"a report period is at most {MAX_REPORT_DAYS} days")
    title = (params.get("title") or "").strip()
    note = (params.get("note") or "").strip()
    if len(title) > MAX_TITLE:
        raise BadRequest(f"title is at most {MAX_TITLE} characters")
    if len(note) > MAX_NOTE:
        raise BadRequest(f"note is at most {MAX_NOTE} characters")
    for name, v in (("title", title), ("note", note)):
        if any(ord(c) < 32 and c not in "\n\t" for c in v):
            raise BadRequest(f"{name} holds control characters")
    flag = {k: params.get(k) in ("1", "true") for k in ("download", "embed")}
    return {"start": start, "end": end, "format": fmt, "title": title or None,
            "note": note or None, "download": flag["download"],
            "embed": flag["embed"] and fmt == "html"}


class ExportRefused(Exception):
    """ops/growth's assert_clean refused the rendered export (hash-like text, secret, channel)."""


def investor_report(cfg, p):
    """The rendered report. Store problems raise GrowthError (500); a refused export
    raises ExportRefused (422)."""
    conn = db.open_memory_copy(cfg.db_path)
    try:
        data = investor.build(conn, p["start"], p["end"], scope="public", title=p["title"],
                              note=p["note"], since=report.since_from_env(cfg.env))
    finally:
        conn.close()
    try:
        return investor.render(data, p["format"], cfg.secrets())
    except GrowthError as e:
        raise ExportRefused(str(e))


# --- sync ------------------------------------------------------------------------------------

def _clean_line(text, secrets):
    lines = [x.strip() for x in (text or "").splitlines() if x.strip()]
    msg = lines[-1] if lines else "snapshot failed"
    if msg.startswith("Traceback") or "File \"" in msg:
        msg = "snapshot failed"
    return scrub_text(msg, secrets)[:300]


def run_sync(cfg):
    """Run one snapshot. Returns (status, body). The caller holds the single-flight lock."""
    secrets = cfg.secrets()
    try:
        code, out, err = cfg.sync_runner(cfg.db_path, cfg.no_r2, cfg.env)
    except Exception as e:  # noqa: BLE001 - never a stack trace to the client
        return 500, {"ok": False, "error": f"snapshot could not start ({type(e).__name__})"}
    try:
        res = json.loads(out or "")
        if not isinstance(res, dict) or not isinstance(res.get("sources"), dict):
            raise ValueError
    except ValueError:
        if LOCK_BUSY in (err or ""):
            return 409, {"ok": False, "error": "a snapshot is already running"}
        return 500, {"ok": False, "error": _clean_line(err, secrets)}
    sources = []
    for name, v in sorted(res["sources"].items()):
        v = v if isinstance(v, dict) else {}
        item = {"name": str(name), "status": str(v.get("status") or "unknown")}
        msg = v.get("reason") or v.get("error")
        if msg:
            item["message"] = scrub_text(str(msg), secrets)[:300]
        sources.append(item)
    errors = [s["name"] for s in sources if s["status"] == "error"]
    body = {"ok": code == 0 and not errors, "partial": bool(errors), "day": res.get("day"),
            "sources": sources,
            "sources_ok": sum(1 for s in sources if s["status"] == "ok"),
            "sources_skipped": sum(1 for s in sources if s["status"] == "skipped"),
            "sources_error": len(errors)}
    return 200, scrub(body, secrets)


# --- HTTP -----------------------------------------------------------------------------------

class Handler(http.server.BaseHTTPRequestHandler):
    server_version = "pill-growth-dashboard"
    sys_version = ""
    protocol_version = "HTTP/1.1"
    cfg = None  # set by make_server

    def log_message(self, fmt, *args):  # no query strings (titles, notes) in logs
        path = getattr(self, "path", None)
        path = path.split("?")[0][:200] if isinstance(path, str) else "-"
        command = getattr(self, "command", None) or "-"
        sys.stderr.write(f"{self.log_date_time_string()} {command} {path} "
                         f"{args[1] if len(args) > 1 else ''}\n")

    def send_error(self, code, message=None, explain=None):
        """Malformed request lines, oversized URIs and bad headers: a short plain answer
        with the usual security headers, and the connection closed."""
        self.close_connection = True
        try:
            short = self.responses.get(code, ("error",))[0]
        except AttributeError:
            short = "error"
        if not getattr(self, "command", None):
            self.command = "GET"
        if getattr(self, "request_version", "") in ("", "HTTP/0.9"):
            self.request_version = "HTTP/1.1"  # always a status line and headers
        self._send(code, f"{code} {short}\n", "text/plain; charset=utf-8", no_store=True)

    # -- responses
    def _send(self, status, body, ctype, extra=None, frame_same_origin=False, no_store=False):
        if isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "SAMEORIGIN" if frame_same_origin else "DENY")
        self.send_header("Content-Security-Policy",
                         CSP.format(fa="'self'" if frame_same_origin else "'none'"))
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Permissions-Policy", "camera=(), microphone=(), geolocation=(), "
                                               "interest-cohort=()")
        if no_store:
            self.send_header("Cache-Control", "no-store")
        else:
            self.send_header("Cache-Control", "no-cache")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        if self.close_connection:
            self.send_header("Connection", "close")
        self.end_headers()
        if getattr(self, "command", None) != "HEAD":
            self.wfile.write(body)

    def _json(self, status, obj):
        self._send(status, json.dumps(obj, sort_keys=True), "application/json; charset=utf-8",
                   no_store=True)

    def _error(self, status, message):
        if self._path().startswith("/api/") or self._path() == "/healthz":
            self._json(status, {"ok": False, "error": message})
        else:
            self._send(status, message + "\n", "text/plain; charset=utf-8", no_store=True)

    def _path(self):
        path = getattr(self, "path", None)
        return urllib.parse.urlsplit(path).path if isinstance(path, str) else ""

    # -- request guards
    def _host_ok(self):
        if self.cfg.host_allowed(self.headers.get("Host")):
            return True
        self.close_connection = True  # a refused request's body may still be unread
        self._send(421, "unknown host\n", "text/plain; charset=utf-8", no_store=True)
        return False

    def _same_origin(self, require_header):
        """CSRF guard for state-changing requests. Returns an error message or None."""
        if require_header and self.headers.get("X-Pill-Growth") != "1":
            return "missing X-Pill-Growth header"
        site = self.headers.get("Sec-Fetch-Site")
        if site is not None and site not in ("same-origin", "none"):
            return "cross-site request refused"
        origin = self.headers.get("Origin")
        if origin is not None:
            o = urllib.parse.urlsplit(origin)
            host = (self.headers.get("Host") or "").strip().lower()
            if origin == "null" or o.scheme not in ("http", "https") or \
                    (o.netloc or "").lower() != host:
                return "cross-origin request refused"
        return None

    def _query(self):
        q = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query, keep_blank_values=True)
        return q

    def _body_params(self):
        try:
            n = int(self.headers.get("Content-Length") or "0")
        except ValueError:
            raise BadRequest("bad Content-Length")
        if n < 0 or n > MAX_BODY:
            raise BadRequest("request body too large", 413)
        raw = self.rfile.read(n) if n else b""
        ctype = (self.headers.get("Content-Type") or "").split(";")[0].strip().lower()
        try:
            text = raw.decode("utf-8")
        except UnicodeDecodeError:
            raise BadRequest("body is not UTF-8")
        if ctype == "application/json":
            try:
                obj = json.loads(text or "{}")
            except ValueError:
                raise BadRequest("body is not JSON")
            if not isinstance(obj, dict):
                raise BadRequest("body must be a JSON object")
            out = {}
            for k, v in obj.items():
                if v is None:
                    continue
                if isinstance(v, bool):
                    v = "1" if v else "0"
                if not isinstance(v, (str, int)):
                    raise BadRequest(f"{k} must be a string")
                out[str(k)] = str(v)
            return out
        if ctype in ("application/x-www-form-urlencoded", ""):
            q = urllib.parse.parse_qs(text, keep_blank_values=True)
            return {k: _one_param(q, k) for k in q}
        raise BadRequest("unsupported Content-Type", 415)

    # -- verbs
    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        if self.headers.get("Content-Length") or self.headers.get("Transfer-Encoding"):
            self.close_connection = True  # an unread body would desync keep-alive
        if not self._host_ok():
            return
        path = self._path()
        try:
            if path in ("/", "/index.html"):
                return self._static("/static/index.html")
            if path.startswith("/static/"):
                return self._static(path)
            if path == "/favicon.ico" or path == "/favicon.svg":
                return self._static("/static/favicon.svg")
            if path == "/healthz":
                return self._json(200, healthz(self.cfg))
            if path == "/api/overview":
                q = self._query()
                live = _one_param(q, "live", "0")
                if live not in ("0", "1", "true", "false"):
                    raise BadRequest("live must be 1 or 0")
                return self._json(200, overview(self.cfg, _one_param(q, "days", "30"),
                                                _one_param(q, "scope", "public"),
                                                live in ("1", "true")))
            if path == "/api/investor-report":
                q = self._query()
                return self._report({k: _one_param(q, k) for k in q})
            if path == "/api/sync":
                return self._send(405, "use POST\n", "text/plain; charset=utf-8",
                                  {"Allow": "POST"}, no_store=True)
            return self._error(404, "not found")
        except BadRequest as e:
            return self._error(e.status, str(e))
        except GrowthError as e:
            return self._error(500, scrub_text(str(e), self.cfg.secrets()))
        except Exception as e:  # noqa: BLE001 - no stack traces to clients
            sys.stderr.write(f"growth-dashboard: {type(e).__name__} on {path}\n")
            return self._error(500, "internal error")

    def do_POST(self):
        # A refused request may leave its body unread: never reuse the connection.
        self.close_connection = True
        if not self._host_ok():
            return
        path = self._path()
        try:
            if path == "/api/sync":
                return self._sync()
            if path == "/api/investor-report":
                bad = self._same_origin(require_header=False)
                if bad:
                    return self._json(403, {"ok": False, "error": bad})
                params = self._body_params()
                params.update({k: _one_param(self._query(), k) for k in self._query()
                               if k not in params})
                return self._report(params)
            return self._error(404, "not found")
        except BadRequest as e:
            return self._error(e.status, str(e))
        except GrowthError as e:
            return self._error(500, scrub_text(str(e), self.cfg.secrets()))
        except Exception as e:  # noqa: BLE001
            sys.stderr.write(f"growth-dashboard: {type(e).__name__} on {path}\n")
            return self._error(500, "internal error")

    def _not_allowed(self):
        self.close_connection = True  # PUT/PATCH bodies are never read: no keep-alive
        if not self._host_ok():
            return
        self._send(405, "method not allowed\n", "text/plain; charset=utf-8", no_store=True)

    do_PUT = do_DELETE = do_PATCH = do_OPTIONS = _not_allowed

    # -- endpoints
    def _static(self, path):
        if "\\" in path or "\x00" in path or "/../" in path + "/" or "/./" in path + "/" or \
                "//" in path or "%" in self.path.split("?")[0]:
            return self._error(400, "bad path")
        hit = self.cfg.static.get(path)
        if not hit:
            return self._error(404, "not found")
        full, ctype = hit
        with open(full, "rb") as f:
            body = f.read()
        return self._send(200, body, ctype)

    def _report(self, params):
        p = report_params(params)
        try:
            text = investor_report(self.cfg, p)
        except ExportRefused as e:
            return self._json(422, {"ok": False,
                                    "error": scrub_text(str(e), self.cfg.secrets())})
        ctype, ext = REPORT_FORMATS[p["format"]]
        extra = {}
        if p["download"]:
            extra["Content-Disposition"] = (f'attachment; filename="pill-growth-'
                                            f'{p["start"].isoformat()}-to-{p["end"].isoformat()}'
                                            f'.{ext}"')
        self._send(200, text, ctype, extra, frame_same_origin=p["embed"], no_store=True)

    def _sync(self):
        bad = self._same_origin(require_header=True)
        if bad:
            return self._json(403, {"ok": False, "error": bad})
        n = self.headers.get("Content-Length")
        if n and n.isdigit() and 0 < int(n) <= MAX_BODY:
            self.rfile.read(int(n))  # drain; the sync takes no parameters
        if not self.cfg.sync_lock.acquire(blocking=False):
            return self._json(409, {"ok": False, "error": "sync already in progress"})
        try:
            status, body = run_sync(self.cfg)
        finally:
            self.cfg.sync_lock.release()
        return self._json(status, body)


class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


class Server6(Server):
    address_family = socket.AF_INET6


BIND_NETS = tuple(ipaddress.ip_network(n) for n in (
    "127.0.0.0/8", "::1/128",
    "100.64.0.0/10",           # Tailscale IPv4 (CGNAT range)
    "fd7a:115c:a1e0::/48"))    # Tailscale IPv6 (ULA)


def check_bind_host(host):
    """Refuse any address reachable beyond this machine or the tailnet (0.0.0.0, ::, LAN
    and public addresses, other hostnames)."""
    if host == "localhost":
        return "127.0.0.1"
    try:
        ip = ipaddress.ip_address(host.strip("[]"))
    except ValueError:
        raise ValueError(f"--host must be an IP address (loopback or tailnet), got {host!r}")
    if not any(ip in n for n in BIND_NETS):
        raise ValueError(f"--host {host} is not loopback or a Tailscale address; the "
                         f"dashboard is Tailnet-only")
    return str(ip)


def make_server(cfg, host=DEFAULT_HOST, port=DEFAULT_PORT):
    host = check_bind_host(host)
    handler = type("BoundHandler", (Handler,), {"cfg": cfg})
    return (Server6 if ":" in host else Server)((host, port), handler)


def main(argv=None):
    env = os.environ
    ap = argparse.ArgumentParser(prog="server.py", description="pill.dev growth dashboard")
    ap.add_argument("--host", default=env.get("PILL_GROWTH_DASHBOARD_HOST") or DEFAULT_HOST)
    ap.add_argument("--port", type=int,
                    default=int(env.get("PILL_GROWTH_DASHBOARD_PORT") or DEFAULT_PORT))
    ap.add_argument("--db", metavar="PATH", help="store (default $PILL_GROWTH_DB or "
                    "~/.local/state/pill-growth/growth.sqlite3)")
    ap.add_argument("--no-r2", action="store_true", help="Sync now skips the R2 archive")
    ap.add_argument("--allow-host", action="append", default=[], metavar="HOST",
                    help="extra Host header to answer, e.g. analytics.example.tail (127.0.0.1, "
                         "localhost and ::1 are always allowed); also "
                         "$PILL_GROWTH_DASHBOARD_HOSTS, comma list")
    a = ap.parse_args(argv)
    if not 1 <= a.port <= 65535:
        ap.error("--port must be 1..65535")
    try:
        a.host = check_bind_host(a.host)
    except ValueError as e:
        ap.error(str(e))
    hosts = a.allow_host + [h.strip() for h in (env.get("PILL_GROWTH_DASHBOARD_HOSTS") or "")
                            .split(",") if h.strip()]
    if a.host not in ("127.0.0.1", "::1"):
        hosts += [a.host, f"{a.host}:{a.port}"]
    cfg = Config(db_path=a.db, no_r2=a.no_r2, allowed_hosts=hosts, port=a.port)
    srv = make_server(cfg, a.host, a.port)
    print(f"growth dashboard on http://{a.host}:{a.port} (db {cfg.db_path})", file=sys.stderr)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
