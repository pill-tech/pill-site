"""Cloudflare Workers Analytics Engine (WAE) SQL API client and the funnel queries.

Column layouts are locked with the writers (S1 site worker, S2a releases worker, S3
pill.link relay) and must not drift:

pill_site_analytics      index1=event
    blob1 event  blob2 path  blob3 target  blob4 referrer_host  blob5 utm_source
    blob6 utm_medium  blob7 utm_campaign  blob8 country  blob9 os  blob10 theme
    blob11 viewport_bucket  blob12 session_hash      double1 value  double2 engaged_ms
pill_releases_analytics  index1=kind
    blob1 kind  blob2 channel  blob3 version  blob4 os  blob5 arch  blob6 format
    blob7 ua_version  blob8 country  blob9 day_hash  blob10 week_hash  blob11 month_hash
    blob12 artifact_name                             double1 bytes  double2 status_code
pill_relay_analytics     index1=event
    blob1 event  blob2 hub_cohort_hash  blob3 intensity_bucket  blob4 country
    double1 duration_ms  double2 active_clients  double3 frames_bucket  double4 bytes_bucket

WAE samples rows: every count is weighted by SUM(_sample_interval). Distinct counts
(COUNT(DISTINCT ...)) are over the stored (possibly sampled) rows.

Every SQL string is built only from the constants here, allowlisted dataset names,
validated YYYY-MM-DD days and integers: no caller text reaches the SQL.
"""
import datetime as _dt
import json
import os
import re

from . import db
from .net import DAY_RE, GrowthError, NotConfigured, clean_token

API = "https://api.cloudflare.com/client/v4"
SITE = "pill_site_analytics"
RELEASES = "pill_releases_analytics"
RELAY = "pill_relay_analytics"
DATASETS = (SITE, RELEASES, RELAY)
_DATASET_RE = re.compile(r"^pill_[a-z]+_analytics$")
WAE_RETENTION_DAYS = 90
ROLLUP_LIMIT = 10000
PAIRS_LIMIT = 100000
FLEET_KINDS = ("channel_check", "whats_new_check")
RELAY_ACTIVE_EVENTS = ("hub_online", "hub_heartbeat", "tunnel_open")
PERIOD_HASH = {"day": "blob9", "week": "blob10", "month": "blob11"}
_DAY_BUCKET = "toStartOfInterval(timestamp, INTERVAL '1' DAY)"


def dataset(name):
    if not isinstance(name, str) or not _DATASET_RE.match(name) or name not in DATASETS:
        raise GrowthError(f"dataset {name!r} is not allowlisted")
    return name


def check_days(days):
    if isinstance(days, bool) or not isinstance(days, int) or not 1 <= days <= 365:
        raise GrowthError(f"days must be an integer from 1 to 365, got {days!r}")
    return days


def _day(s):
    if not isinstance(s, str) or not DAY_RE.match(s):
        raise GrowthError(f"bad day {s!r}")
    _dt.date.fromisoformat(s)
    return s


def time_range(since, until_exclusive):
    """WHERE clause for [since 00:00, until_exclusive 00:00) UTC."""
    return (f"timestamp >= toDateTime('{_day(since)} 00:00:00') AND "
            f"timestamp < toDateTime('{_day(until_exclusive)} 00:00:00')")


def last_days(days):
    return f"timestamp >= NOW() - INTERVAL '{check_days(days)}' DAY"


def _in(values):
    for v in values:
        if not re.match(r"^[a-z_]+$", v):
            raise GrowthError(f"bad literal {v!r}")
    return "(" + ", ".join(f"'{v}'" for v in values) + ")"


# --- the SQL ---------------------------------------------------------------------------

def site_rollup_sql(since, until_ex):
    return (f"SELECT {_DAY_BUCKET} AS day, blob1 AS event, blob2 AS path, blob3 AS target, "
            f"blob4 AS referrer_host, blob5 AS utm_source, blob7 AS utm_campaign, blob9 AS os, "
            f"blob8 AS country, SUM(_sample_interval) AS events_count, "
            f"COUNT(DISTINCT blob12) AS unique_sessions, "
            f"SUM(_sample_interval * double2) AS engaged_ms_sum "
            f"FROM {dataset(SITE)} WHERE {time_range(since, until_ex)} "
            f"GROUP BY day, event, path, target, referrer_host, utm_source, utm_campaign, os, "
            f"country ORDER BY events_count DESC LIMIT {ROLLUP_LIMIT}")


def site_totals_sql(since, until_ex, by_event=True):
    ev = "blob1 AS event, " if by_event else ""
    grp = "day, event" if by_event else "day"
    return (f"SELECT {_DAY_BUCKET} AS day, {ev}SUM(_sample_interval) AS events_count, "
            f"COUNT(DISTINCT blob12) AS unique_sessions, "
            f"SUM(_sample_interval * double2) AS engaged_ms_sum "
            f"FROM {dataset(SITE)} WHERE {time_range(since, until_ex)} GROUP BY {grp} "
            f"ORDER BY day")


def site_scroll_sql(since, until_ex):
    return (f"SELECT {_DAY_BUCKET} AS day, double1 AS depth, "
            f"SUM(_sample_interval) AS events_count, COUNT(DISTINCT blob12) AS unique_sessions "
            f"FROM {dataset(SITE)} WHERE blob1 = 'scroll' AND {time_range(since, until_ex)} "
            f"GROUP BY day, depth ORDER BY day")


def site_engaged_median_sql(days):
    return (f"SELECT quantileWeighted(0.5, double2, _sample_interval) AS median_ms, "
            f"SUM(_sample_interval) AS events_count FROM {dataset(SITE)} "
            f"WHERE blob1 = 'engaged' AND {last_days(days)}")


def releases_rollup_sql(since, until_ex):
    return (f"SELECT {_DAY_BUCKET} AS day, blob1 AS kind, blob2 AS channel, blob3 AS version, "
            f"blob4 AS os, blob5 AS arch, blob6 AS format, blob7 AS ua_version, "
            f"blob8 AS country, SUM(_sample_interval) AS events_count, "
            f"COUNT(DISTINCT blob9) AS unique_day_hashes, "
            f"SUM(_sample_interval * double1) AS bytes_sum "
            f"FROM {dataset(RELEASES)} WHERE {time_range(since, until_ex)} "
            f"GROUP BY day, kind, channel, version, os, arch, format, ua_version, country "
            f"ORDER BY events_count DESC LIMIT {ROLLUP_LIMIT}")


def fleet_daily_sql(since, until_ex):
    return (f"SELECT {_DAY_BUCKET} AS day, blob2 AS channel, "
            f"COUNT(DISTINCT blob9) AS unique_hubs FROM {dataset(RELEASES)} "
            f"WHERE blob1 IN {_in(FLEET_KINDS)} AND blob9 != '' AND "
            f"{time_range(since, until_ex)} GROUP BY day, channel ORDER BY day")


def fleet_period_sql(period_kind, start, end_ex):
    col = PERIOD_HASH.get(period_kind)
    if col is None:
        raise GrowthError(f"bad period {period_kind!r}")
    return (f"SELECT blob2 AS channel, COUNT(DISTINCT {col}) AS unique_hubs "
            f"FROM {dataset(RELEASES)} WHERE blob1 IN {_in(FLEET_KINDS)} AND {col} != '' AND "
            f"{time_range(start, end_ex)} GROUP BY channel")


def relay_rollup_sql(since, until_ex):
    return (f"SELECT {_DAY_BUCKET} AS day, blob1 AS event, blob3 AS intensity_bucket, "
            f"blob4 AS country, SUM(_sample_interval) AS events_count, "
            f"COUNT(DISTINCT blob2) AS unique_hubs, "
            f"SUM(_sample_interval * double2) AS active_clients_sum, "
            f"SUM(_sample_interval * double1) AS duration_ms_sum "
            f"FROM {dataset(RELAY)} WHERE {time_range(since, until_ex)} "
            f"GROUP BY day, event, intensity_bucket, country ORDER BY day LIMIT {ROLLUP_LIMIT}")


def relay_pairs_sql(since, until_ex):
    return (f"SELECT {_DAY_BUCKET} AS day, blob2 AS hub FROM {dataset(RELAY)} "
            f"WHERE blob1 IN {_in(RELAY_ACTIVE_EVENTS)} AND blob2 != '' AND "
            f"{time_range(since, until_ex)} GROUP BY day, hub LIMIT {PAIRS_LIMIT}")


# --- client ------------------------------------------------------------------------

def num(v):
    """WAE returns 64-bit numbers as strings: turn either into a float (None stays 0)."""
    if v is None or v == "":
        return 0.0
    try:
        return float(v)
    except (TypeError, ValueError):
        raise GrowthError(f"WAE returned a non-number {str(v)[:40]!r}")


def day_of(v):
    s = str(v or "")[:10]
    if not DAY_RE.match(s):
        raise GrowthError(f"WAE returned a bad day {s[:20]!r}")
    return s


class WaeClient:
    def __init__(self, ctx, account, token):
        if not re.match(r"^[0-9a-f]{32}$", account or ""):
            raise GrowthError("Cloudflare account id must be 32 hex characters")
        self.ctx, self.account, self.token = ctx, account, ctx.secret(token)

    def query(self, sql):
        url = f"{API}/accounts/{self.account}/analytics_engine/sql"
        what = "WAE SQL"
        r = self.ctx.request("POST", url, {"Authorization": f"Bearer {self.token}",
                                           "Content-Type": "text/plain"},
                             sql.encode(), timeout=60, what=what)
        if r.status in (401, 403):
            raise self.ctx.fail(f"{what} (check the token has Account Analytics read)", r)
        if r.status != 200:
            raise self.ctx.fail(what, r)
        out = r.json(what)
        if not isinstance(out, dict) or not isinstance(out.get("data"), list):
            raise GrowthError(f"{what}: answer has no data list")
        return out["data"]


def cf_profile_token(ctx, profile, refresh=True):
    """The OAuth token of `cf --profile <profile>`, as ops/pages-deploy.py reads it."""
    if not re.match(r"^[A-Za-z0-9_.-]{1,64}$", profile):
        raise GrowthError("bad cf profile name")
    if refresh and ctx.cli_output(["cf", "--profile", profile, "auth", "whoami"]) is None:
        raise NotConfigured(f"`cf --profile {profile} auth whoami` failed or cf is missing")
    path = os.path.join(ctx.home, "Library/Preferences/cloudflare/config", f"{profile}.json")
    try:
        with open(path) as f:
            cfg = json.load(f)
    except (OSError, ValueError):
        raise NotConfigured(f"no readable cf profile config for {profile}")
    tok = cfg.get("oauth_token") if isinstance(cfg, dict) else None
    if not tok:
        raise NotConfigured(f"no oauth_token in the cf profile {profile}")
    return clean_token(tok, f"oauth_token of cf profile {profile}",
                       f"sign in again with `cf auth create {profile}`")


def config(ctx, refresh=True):
    """(account, token source) or raise NotConfigured. Never returns the token text."""
    account = ctx.getenv("PILL_GROWTH_CF_ACCOUNT", "CLOUDFLARE_ACCOUNT_ID")
    if not account:
        raise NotConfigured("set PILL_GROWTH_CF_ACCOUNT (or CLOUDFLARE_ACCOUNT_ID)")
    account = clean_token(account, "Cloudflare account id")
    env_tok = ctx.getenv("PILL_GROWTH_CF_TOKEN", "CLOUDFLARE_API_TOKEN")
    if env_tok:
        return account, clean_token(env_tok, "PILL_GROWTH_CF_TOKEN/CLOUDFLARE_API_TOKEN"), "env"
    profile = ctx.getenv("PILL_GROWTH_CF_PROFILE") or "main"
    return account, cf_profile_token(ctx, profile, refresh), f"cf profile {profile}"


def from_env(ctx):
    account, tok, _ = config(ctx)
    return WaeClient(ctx, account, tok)


# --- rollup sync into SQLite -------------------------------------------------------------

def _week_bounds(d):
    start = d - _dt.timedelta(days=d.weekday())
    y, w, _ = d.isocalendar()
    return f"{y}-W{w:02d}", start, start + _dt.timedelta(days=7)


def _month_bounds(d):
    start = d.replace(day=1)
    nxt = (start + _dt.timedelta(days=32)).replace(day=1)
    return start.strftime("%Y-%m"), start, nxt


def sync_rollups(conn, client, today, days=3, now_iso=None):
    """Re-roll up the last `days` UTC days (today included) of all three datasets.

    Days are clamped to WAE's 90-day retention: a day WAE no longer holds is never
    cleared, so archived history survives. Returns a summary of rows written.
    """
    check_days(days)
    floor = today - _dt.timedelta(days=WAE_RETENTION_DAYS - 1)
    start = max(today - _dt.timedelta(days=days - 1), floor)
    since, until_ex = start.isoformat(), (today + _dt.timedelta(days=1)).isoformat()
    span = db.day_list(start, today)
    now_iso = now_iso or today.isoformat()
    counts = {}

    def by_day(rows):
        out = {d: [] for d in span}
        for r in rows:
            d = day_of(r.get("day"))
            if d in out:
                out[d].append(r)
        return out

    def s(v):
        return "" if v is None else str(v)[:200]

    site = by_day(client.query(site_rollup_sql(since, until_ex)))
    totals = by_day(client.query(site_totals_sql(since, until_ex)))
    alls = by_day(client.query(site_totals_sql(since, until_ex, by_event=False)))
    scroll = by_day(client.query(site_scroll_sql(since, until_ex)))
    rel = by_day(client.query(releases_rollup_sql(since, until_ex)))
    fleet = by_day(client.query(fleet_daily_sql(since, until_ex)))
    relay = by_day(client.query(relay_rollup_sql(since, until_ex)))
    pairs = [(day_of(r.get("day")), s(r.get("hub"))) for r in
             client.query(relay_pairs_sql(since, until_ex)) if r.get("hub")]

    periods = []
    for kind, bounds in (("week", _week_bounds), ("month", _month_bounds)):
        seen = set()
        for d in span:
            key, ps, pe = bounds(_dt.date.fromisoformat(d))
            if key in seen or ps < floor:
                continue  # a period older than WAE's window would only be partly counted
            seen.add(key)
            for r in client.query(fleet_period_sql(kind, ps.isoformat(), pe.isoformat())):
                periods.append({"period_kind": kind, "period_key": key,
                                "channel": s(r.get("channel")),
                                "unique_hubs": int(num(r.get("unique_hubs"))),
                                "period_start": ps.isoformat(),
                                "period_end": (pe - _dt.timedelta(days=1)).isoformat(),
                                "updated_at": now_iso})

    for d in span:
        db.replace_day(conn, "wae_site_daily", d, [{
            "event": s(r.get("event")), "path": s(r.get("path")),
            "target": s(r.get("target")), "referrer_host": s(r.get("referrer_host")),
            "utm_source": s(r.get("utm_source")), "utm_campaign": s(r.get("utm_campaign")),
            "os": s(r.get("os")), "country": s(r.get("country")),
            "events_count": num(r.get("events_count")),
            "unique_sessions": int(num(r.get("unique_sessions"))),
            "engaged_ms_sum": num(r.get("engaged_ms_sum"))} for r in site[d]])
        tot = [{"event": s(r.get("event")), "events_count": num(r.get("events_count")),
                "unique_sessions": int(num(r.get("unique_sessions"))),
                "engaged_ms_sum": num(r.get("engaged_ms_sum"))} for r in totals[d]]
        tot += [{"event": "*", "events_count": num(r.get("events_count")),
                 "unique_sessions": int(num(r.get("unique_sessions"))),
                 "engaged_ms_sum": num(r.get("engaged_ms_sum"))} for r in alls[d]]
        db.replace_day(conn, "wae_site_totals_daily", d, tot)
        db.replace_day(conn, "wae_site_scroll_daily", d, [{
            "depth": int(num(r.get("depth"))), "events_count": num(r.get("events_count")),
            "unique_sessions": int(num(r.get("unique_sessions")))} for r in scroll[d]])
        db.replace_day(conn, "wae_releases_daily", d, [{
            "kind": s(r.get("kind")), "channel": s(r.get("channel")),
            "version": s(r.get("version")), "os": s(r.get("os")), "arch": s(r.get("arch")),
            "format": s(r.get("format")), "ua_version": s(r.get("ua_version")),
            "country": s(r.get("country")), "events_count": num(r.get("events_count")),
            "unique_day_hashes": int(num(r.get("unique_day_hashes"))),
            "bytes_sum": num(r.get("bytes_sum"))} for r in rel[d]])
        conn.execute("DELETE FROM wae_releases_fleet_periods WHERE period_kind = 'day' AND "
                     "period_key = ?", (d,))
        for r in fleet[d]:
            db.upsert(conn, "wae_releases_fleet_periods", {
                "period_kind": "day", "period_key": d, "channel": s(r.get("channel")),
                "unique_hubs": int(num(r.get("unique_hubs"))), "period_start": d,
                "period_end": d, "updated_at": now_iso})
        rows = []
        for r in relay[d]:
            n = num(r.get("events_count"))
            rows.append({
                "event": s(r.get("event")), "intensity_bucket": s(r.get("intensity_bucket")),
                "country": s(r.get("country")), "events_count": n,
                "unique_hubs": int(num(r.get("unique_hubs"))),
                "avg_active_clients": num(r.get("active_clients_sum")) / n if n else 0.0,
                "avg_duration_ms": num(r.get("duration_ms_sum")) / n if n else 0.0})
        db.replace_day(conn, "wae_relay_daily", d, rows)
    for p in periods:
        db.upsert(conn, "wae_releases_fleet_periods", p)
    db.record_relay_activity(conn, pairs)
    counts.update(days=len(span), since=since, until=today.isoformat(),
                  site_rows=sum(len(v) for v in site.values()),
                  releases_rows=sum(len(v) for v in rel.values()),
                  relay_rows=sum(len(v) for v in relay.values()), relay_pairs=len(pairs),
                  fleet_periods=len(periods))
    return counts


def engaged_median_ms(client, days):
    rows = client.query(site_engaged_median_sql(days))
    if not rows or not num(rows[0].get("events_count")):
        return None
    return num(rows[0].get("median_ms"))
