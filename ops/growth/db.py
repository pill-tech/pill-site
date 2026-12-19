"""The local SQLite history store: schema, migrations, idempotent upserts, bundles.

Every table is keyed by its natural key, so a snapshot run twice in a day (or a replay
of R2 bundles) lands on the same rows instead of adding new ones.

Public API (also used by ops/growth-dashboard):
    default_path(env) open_db(path) open_memory_copy(path) TABLES
    upsert(conn, table, row) replace_day(conn, table, day, rows)
    replace_relay_day(conn, day, hubs) recompute_relay_cohorts(conn)
    prune_before(conn, before) enforce_reset(conn) reset_before(conn) clear_reset(conn)
    export_bundle(conn, since, until) apply_bundle(conn, bundle)
    retention(conn, as_of, cohort_since, cohort_until, offsets, exclude_first_day)
    write_lock(path) ro_uri(path)

One writer at a time: snapshot, sync and restore take `write_lock`. Running collectors
on two machines against one bucket is not supported (their manifests and star salts
would overwrite each other).
"""
import contextlib
import datetime as _dt
import json
import os
import secrets
import sqlite3
import urllib.parse

from .net import GrowthError, days_between

SCHEMA_VERSION = 1
RETENTION_OFFSETS = (1, 7, 30, 90, 180, 365)

# table -> (columns, primary key, which column dates the row for bundles, or None)
TABLES = {
    "gh_repo_daily": (
        ("day", "repo", "stars", "forks", "watchers", "open_issues", "subscribers", "stars_delta"),
        ("day", "repo"), "day"),
    "gh_traffic_daily": (
        ("day", "repo", "kind", "count", "uniques"),
        ("day", "repo", "kind"), "day"),
    "gh_referrers_daily": (
        ("day", "repo", "referrer", "count", "uniques"),
        ("day", "repo", "referrer"), "day"),
    "gh_paths_daily": (
        ("day", "repo", "path", "count", "uniques"),
        ("day", "repo", "path"), "day"),
    "gh_release_assets_daily": (
        ("day", "repo", "tag", "asset_name", "download_count", "daily_delta"),
        ("day", "repo", "tag", "asset_name"), "day"),
    "gh_stargazers": (
        ("repo", "login_hash", "starred_at", "day"),
        ("repo", "login_hash"), "day"),
    "search_daily": (
        ("day", "engine", "query", "clicks", "impressions", "ctr", "position"),
        ("day", "engine", "query"), "day"),
    "homebrew_daily": (
        ("day", "cask", "installs_30d", "installs_90d", "installs_365d"),
        ("day", "cask"), "day"),
    "store_daily": (
        ("day", "store", "metric", "value"),
        ("day", "store", "metric"), "day"),
    "wae_site_daily": (
        ("day", "event", "path", "target", "referrer_host", "utm_source", "utm_campaign", "os",
         "country", "events_count", "unique_sessions", "engaged_ms_sum"),
        ("day", "event", "path", "target", "referrer_host", "utm_source", "utm_campaign", "os",
         "country"), "day"),
    "wae_site_totals_daily": (
        ("day", "event", "events_count", "unique_sessions", "engaged_ms_sum"),
        ("day", "event"), "day"),
    "wae_site_scroll_daily": (
        ("day", "depth", "events_count", "unique_sessions"),
        ("day", "depth"), "day"),
    "wae_releases_daily": (
        ("day", "kind", "channel", "version", "os", "arch", "format", "ua_version", "country",
         "events_count", "unique_day_hashes", "bytes_sum"),
        ("day", "kind", "channel", "version", "os", "arch", "format", "ua_version", "country"),
        "day"),
    "wae_releases_fleet_periods": (
        ("period_kind", "period_key", "channel", "unique_hubs", "period_start", "period_end",
         "updated_at"),
        ("period_kind", "period_key", "channel"), ("period_start", "period_end")),
    "wae_relay_daily": (
        ("day", "event", "intensity_bucket", "country", "events_count", "unique_hubs",
         "avg_active_clients", "avg_duration_ms"),
        ("day", "event", "intensity_bucket", "country"), "day"),
    "relay_cohorts": (
        ("hub_cohort_hash", "first_seen_day"),
        ("hub_cohort_hash",), "first_seen_day"),
    "relay_active_days": (
        ("day", "hub_cohort_hash"),
        ("day", "hub_cohort_hash"), "day"),
}

_TYPES = {
    "stars": "INTEGER", "forks": "INTEGER", "watchers": "INTEGER", "open_issues": "INTEGER",
    "subscribers": "INTEGER", "stars_delta": "INTEGER", "count": "INTEGER", "uniques": "INTEGER",
    "download_count": "INTEGER", "daily_delta": "INTEGER", "clicks": "REAL",
    "impressions": "REAL", "ctr": "REAL", "position": "REAL", "installs_30d": "INTEGER",
    "installs_90d": "INTEGER", "installs_365d": "INTEGER", "value": "REAL",
    "events_count": "REAL", "unique_sessions": "INTEGER", "engaged_ms_sum": "REAL",
    "depth": "INTEGER", "unique_day_hashes": "INTEGER", "bytes_sum": "REAL",
    "unique_hubs": "INTEGER", "avg_active_clients": "REAL", "avg_duration_ms": "REAL",
}


def _create(table):
    cols, pk, _ = TABLES[table]
    defs = []
    for c in cols:
        t = _TYPES.get(c, "TEXT")
        defs.append(f"{c} {t}" + (" NOT NULL" if c in pk else ""))
    return f"CREATE TABLE IF NOT EXISTS {table} ({', '.join(defs)}, PRIMARY KEY ({', '.join(pk)}))"


MIGRATIONS = {
    1: [
        "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
        "CREATE TABLE IF NOT EXISTS runs (run_id TEXT PRIMARY KEY, started_at TEXT NOT NULL, "
        "finished_at TEXT, sources_ok TEXT NOT NULL DEFAULT '[]', "
        "sources_skipped TEXT NOT NULL DEFAULT '{}', errors_json TEXT NOT NULL DEFAULT '{}')",
        *[_create(t) for t in TABLES],
        "CREATE INDEX IF NOT EXISTS gh_stargazers_day ON gh_stargazers (repo, day)",
        "CREATE INDEX IF NOT EXISTS relay_cohorts_first ON relay_cohorts (first_seen_day)",
        "CREATE INDEX IF NOT EXISTS relay_active_hub ON relay_active_days (hub_cohort_hash, day)",
    ],
}


def default_path(env=None):
    env = os.environ if env is None else env
    p = env.get("PILL_GROWTH_DB")
    if p and p.strip():
        return os.path.expanduser(p.strip())
    return os.path.expanduser("~/.local/state/pill-growth/growth.sqlite3")


def migrate(conn):
    have = conn.execute("PRAGMA user_version").fetchone()[0]
    if have > SCHEMA_VERSION:
        raise GrowthError(f"database schema v{have} is newer than this tool (v{SCHEMA_VERSION})")
    for v in range(have + 1, SCHEMA_VERSION + 1):
        with conn:
            for stmt in MIGRATIONS[v]:
                conn.execute(stmt)
            conn.execute(f"PRAGMA user_version = {int(v)}")
    return conn


def open_db(path):
    """Open (creating) the store: parent folder 0700, WAL mode, schema migrated."""
    if path != ":memory:":
        parent = os.path.dirname(os.path.abspath(path))
        if not os.path.isdir(parent):
            os.makedirs(parent, mode=0o700, exist_ok=True)
            os.chmod(parent, 0o700)
    try:
        conn = sqlite3.connect(path)
        conn.row_factory = sqlite3.Row
        if path != ":memory:":
            conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA foreign_keys=ON")
        return migrate(conn)
    except sqlite3.DatabaseError as e:
        raise GrowthError(f"cannot open database {path}: {e}")


def ro_uri(path):
    """A read-only SQLite URI for `path`, escaped so `?`, `#` or `%` in it stay literal."""
    return "file:" + urllib.parse.quote(os.path.abspath(path), safe="/") + "?mode=ro"


@contextlib.contextmanager
def write_lock(path):
    """Hold an exclusive lock (`<path>.lock`) while writing or replacing the store.

    The collector assumes one writer: a second snapshot, sync or restore on the same
    database fails fast instead of writing to a file that is being swapped.
    """
    if not path or path == ":memory:":
        yield
        return
    import fcntl
    parent = os.path.dirname(os.path.abspath(path))
    os.makedirs(parent, mode=0o700, exist_ok=True)
    fd = os.open(path + ".lock", os.O_RDWR | os.O_CREAT, 0o600)
    try:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            raise GrowthError(f"another growth.py run is using {path}; try again when it ends")
        yield
    finally:
        os.close(fd)


def open_memory_copy(path):
    """An in-memory copy of the store at `path` (empty when it does not exist yet).

    Dry runs and live reports write into it, so the file on disk never changes.
    """
    mem = sqlite3.connect(":memory:")
    mem.row_factory = sqlite3.Row
    if path and path != ":memory:" and os.path.exists(path):
        src = sqlite3.connect(ro_uri(path), uri=True)
        try:
            src.backup(mem)
        finally:
            src.close()
    return migrate(mem)


def meta_get(conn, key, default=None):
    row = conn.execute("SELECT value FROM meta WHERE key = ?", (key,)).fetchone()
    return row[0] if row else default


def meta_set(conn, key, value):
    conn.execute("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", (key, str(value)))


def star_salt(conn):
    """A random per-database salt for hashing stargazer logins.

    Kept in `meta`: never in JSON bundles or investor exports, but it is inside the full
    SQLite backup (private R2 bucket), so a restored database keeps deduplicating stars.
    """
    salt = meta_get(conn, "star_salt")
    if not salt:
        salt = secrets.token_hex(16)
        meta_set(conn, "star_salt", salt)
    return salt


def _check_table(table):
    if table not in TABLES:
        raise GrowthError(f"unknown table {table!r}")
    return TABLES[table]


def upsert(conn, table, row):
    """Insert or replace one row by its natural key. Missing columns are stored as NULL."""
    cols, pk, _ = _check_table(table)
    extra = set(row) - set(cols)
    if extra:
        raise GrowthError(f"{table}: unknown columns {sorted(extra)}")
    for k in pk:
        if row.get(k) is None:
            raise GrowthError(f"{table}: key column {k} is missing")
    conn.execute(f"INSERT OR REPLACE INTO {table} ({', '.join(cols)}) "
                 f"VALUES ({', '.join('?' * len(cols))})", [row.get(c) for c in cols])


def replace_day(conn, table, day, rows):
    """Swap every row of `table` for `day` with `rows` (a re-rolled-up day)."""
    _check_table(table)
    conn.execute(f"DELETE FROM {table} WHERE day = ?", (day,))
    for r in rows:
        upsert(conn, table, dict(r, day=day))


# --- runs -------------------------------------------------------------------------

def start_run(conn, run_id, started_at):
    with conn:
        conn.execute("INSERT INTO runs (run_id, started_at) VALUES (?, ?)", (run_id, started_at))


def finish_run(conn, run_id, finished_at, ok, skipped, errors):
    with conn:
        conn.execute("UPDATE runs SET finished_at = ?, sources_ok = ?, sources_skipped = ?, "
                     "errors_json = ? WHERE run_id = ?",
                     (finished_at, json.dumps(sorted(ok)), json.dumps(skipped, sort_keys=True),
                      json.dumps(errors, sort_keys=True), run_id))


# --- derived values ----------------------------------------------------------------

def previous_stars(conn, repo, day):
    row = conn.execute("SELECT stars FROM gh_repo_daily WHERE repo = ? AND day < ? "
                       "ORDER BY day DESC LIMIT 1", (repo, day)).fetchone()
    return None if row is None else row[0]


def asset_delta(conn, repo, tag, asset, day, count):
    """Downloads since the last stored day before `day`.

    An asset seen for the first time counts 0 only on the repo's first snapshot (its
    lifetime total is not one day's downloads); on a repo already tracked it is a new
    release, so all its downloads are new. A count that went down means the asset was
    replaced: every download of the new one is new.
    """
    row = conn.execute("SELECT download_count FROM gh_release_assets_daily WHERE repo = ? "
                       "AND tag = ? AND asset_name = ? AND day < ? ORDER BY day DESC LIMIT 1",
                       (repo, tag, asset, day)).fetchone()
    if row is None or row[0] is None:
        tracked = conn.execute(
            "SELECT 1 FROM gh_release_assets_daily WHERE repo = ? AND day < ? UNION ALL "
            "SELECT 1 FROM gh_repo_daily WHERE repo = ? AND day < ? LIMIT 1",
            (repo, day, repo, day)).fetchone()
        return count if tracked else 0
    prev = row[0]
    return count - prev if count >= prev else count


def latest_starred_at(conn, repo):
    row = conn.execute("SELECT MAX(starred_at) FROM gh_stargazers WHERE repo = ?",
                       (repo,)).fetchone()
    return row[0] if row else None


def replace_relay_day(conn, day, hubs):
    """Swap the hubs active on `day` for `hubs` (a re-rolled-up day). Call
    recompute_relay_cohorts afterwards: a hub dropped here may have no day left."""
    conn.execute("DELETE FROM relay_active_days WHERE day = ?", (day,))
    for h in hubs:
        conn.execute("INSERT OR IGNORE INTO relay_active_days (day, hub_cohort_hash) "
                     "VALUES (?, ?)", (day, h))


def recompute_relay_cohorts(conn):
    """Rebuild relay_cohorts from relay_active_days: every hub with an active day, at its
    first one. A hub with no active day left (an ephemeral hub a stricter rule dropped)
    leaves the cohorts; none keeps a stale first day.

    Except before a reset cutoff (reset_before): those active days were pruned on
    purpose, so a hub first seen before it keeps that first day (the earlier of it and its
    first stored active day), active since or not. A pre-launch owner, team or dogfood
    hub is never a launch "new hub" or in a launch retention cohort.
    """
    cut = reset_before(conn)
    kept = conn.execute("SELECT hub_cohort_hash, first_seen_day FROM relay_cohorts WHERE "
                        "first_seen_day < ?", (cut,)).fetchall() if cut else []
    conn.execute("DELETE FROM relay_cohorts")
    conn.execute("INSERT INTO relay_cohorts (hub_cohort_hash, first_seen_day) "
                 "SELECT hub_cohort_hash, MIN(day) FROM relay_active_days "
                 "GROUP BY hub_cohort_hash")
    for h, first in kept:
        conn.execute("INSERT INTO relay_cohorts (hub_cohort_hash, first_seen_day) VALUES (?, ?) "
                     "ON CONFLICT(hub_cohort_hash) DO UPDATE SET first_seen_day = "
                     "MIN(first_seen_day, excluded.first_seen_day)", (h, first))


def record_relay_activity(conn, pairs):
    """Store (day, hub_cohort_hash) activity and keep each hub's earliest day."""
    for day, h in pairs:
        conn.execute("INSERT OR IGNORE INTO relay_active_days (day, hub_cohort_hash) "
                     "VALUES (?, ?)", (day, h))
        conn.execute("INSERT INTO relay_cohorts (hub_cohort_hash, first_seen_day) VALUES (?, ?) "
                     "ON CONFLICT(hub_cohort_hash) DO UPDATE SET first_seen_day = "
                     "MIN(first_seen_day, excluded.first_seen_day)", (h, day))


# --- launch reset ------------------------------------------------------------------

RESET_KEY = "reset_before"


def reset_before(conn):
    """The day `archive-and-reset` pruned the store before, or None."""
    v = meta_get(conn, RESET_KEY)
    return v if v and _is_day(v) else None


def _is_day(v):
    try:
        return _dt.date.fromisoformat(str(v)).isoformat() == v
    except ValueError:
        return False


def prune_before(conn, before):
    """Delete every row dated before `before` (YYYY-MM-DD) and remember the cutoff.

    Day tables lose their earlier days; a fleet period goes only when it ended before the
    cutoff (one that spans it is a live bucket the next snapshot re-rolls); relay cohorts
    are rebuilt from the active days left, hubs first seen before the cutoff keeping that
    day (see recompute_relay_cohorts). The cutoff is kept in `meta` (the later of this
    one and any earlier; clear_reset drops it), so enforce_reset can apply it after later
    snapshots and a bundle replay. Runs and meta stay. Returns the rows deleted per table.
    """
    if not _is_day(before):
        raise GrowthError(f"bad day {before!r}")
    # Stored first, so the cohort rebuild below keeps first days before the cutoff.
    meta_set(conn, RESET_KEY, max(before, reset_before(conn) or before))
    deleted = {}
    for table, (_cols, _pk, date_col) in TABLES.items():
        if table == "relay_cohorts":
            continue
        col = date_col[1] if isinstance(date_col, tuple) else date_col
        deleted[table] = conn.execute(f"DELETE FROM {table} WHERE {col} < ?", (before,)).rowcount
    had = conn.execute("SELECT COUNT(*) FROM relay_cohorts").fetchone()[0]
    recompute_relay_cohorts(conn)
    deleted["relay_cohorts"] = had - conn.execute("SELECT COUNT(*) FROM relay_cohorts").fetchone()[0]
    return deleted


def clear_reset(conn):
    """Forget the reset cutoff (a recovery path: a wrong --before). Returns the cutoff that
    was set, or None. Pruned rows are not brought back: restore them from the pre-launch
    archive. With no cutoff, later cohort rebuilds go by stored active days alone."""
    was = reset_before(conn)
    conn.execute("DELETE FROM meta WHERE key = ?", (RESET_KEY,))
    return was


def enforce_reset(conn, before=None):
    """Re-apply the stored cutoff (or `before`, when later): a snapshot's lookback or a
    replayed pre-launch bundle must not bring pruned days back. No cutoff: nothing."""
    cut = max(filter(None, (reset_before(conn), before)), default=None)
    return prune_before(conn, cut) if cut else {}


# --- retention ---------------------------------------------------------------------

def retention_from_pairs(pairs, as_of, cohort_since=None, cohort_until=None,
                         offsets=RETENTION_OFFSETS, exclude_first_day=False):
    """Day-N hub retention from (day, hub) activity pairs.

    A hub's cohort is its first active day. It is retained at DN when it is active on
    exactly cohort day + N (`rate`, the headline), and "on or after" DN when active on
    any day from cohort day + N to as_of (`rate_on_or_after`). Only cohorts with cohort
    day + N <= as_of count toward DN (`eligible`). Cohorts are grouped by month.

    exclude_first_day: leave out hubs first seen on the earliest day of relay data. That
    cohort is left-censored: every hub already running when the relay started recording
    gets that day as its first day. The day left out is returned as
    `excluded_initial_day`. No hub hash leaves this function.
    """
    as_of = _as_date(as_of)
    active, first = {}, {}
    for day, h in pairs:
        d = _as_date(day)
        active.setdefault(h, set()).add(d)
        if h not in first or d < first[h]:
            first[h] = d
    return _retention(first, active, as_of, cohort_since, cohort_until, offsets,
                      exclude_first_day)


def retention(conn, as_of, cohort_since=None, cohort_until=None, offsets=RETENTION_OFFSETS,
              exclude_first_day=False):
    """Day-N hub retention from the stored relay_cohorts / relay_active_days tables."""
    first = {h: _as_date(d) for h, d in
             conn.execute("SELECT hub_cohort_hash, first_seen_day FROM relay_cohorts")}
    active = {}
    for day, h in conn.execute("SELECT day, hub_cohort_hash FROM relay_active_days"):
        active.setdefault(h, set()).add(_as_date(day))
    return _retention(first, active, _as_date(as_of), cohort_since, cohort_until, offsets,
                      exclude_first_day)


def first_relay_day(conn):
    row = conn.execute("SELECT MIN(first_seen_day) FROM relay_cohorts").fetchone()
    return row[0] if row else None


def _retention(first, active, as_of, since, until, offsets, exclude_first_day=False):
    since = _as_date(since) if since else None
    until = _as_date(until) if until else as_of
    excluded = min(first.values()) if exclude_first_day and first else None
    groups = {}
    for h, c in first.items():
        if c > until or (since and c < since) or c == excluded:
            continue
        groups.setdefault(c.strftime("%Y-%m"), []).append((h, c))

    def summarise(members):
        out = {"size": len(members)}
        for n in offsets:
            elig = [(h, c) for h, c in members if c + _dt.timedelta(days=n) <= as_of]
            kept = sum(1 for h, c in elig if c + _dt.timedelta(days=n) in active.get(h, ()))
            later = sum(1 for h, c in elig if any(
                c + _dt.timedelta(days=n) <= d <= as_of for d in active.get(h, ())))
            out[f"d{n}"] = {"eligible": len(elig), "retained": kept,
                            "rate": round(kept / len(elig), 4) if elig else None,
                            "retained_on_or_after": later,
                            "rate_on_or_after": round(later / len(elig), 4) if elig else None}
        return out

    cohorts = [dict(cohort=k, **summarise(v)) for k, v in sorted(groups.items())]
    every = [m for v in groups.values() for m in v]
    return {"as_of": as_of.isoformat(), "offsets": list(offsets), "cohorts": cohorts,
            "all": dict(cohort="all", **summarise(every)),
            "excluded_initial_day": excluded.isoformat() if excluded else None}


def _as_date(v):
    if isinstance(v, _dt.datetime):
        return v.date()
    if isinstance(v, _dt.date):
        return v
    return _dt.date.fromisoformat(str(v)[:10])


# --- bundles (the R2 daily archive format) -------------------------------------------

BUNDLE_FORMAT = "pill-growth-bundle/1"


def export_bundle(conn, since, until, day=None, run=None):
    """Every row dated within [since, until] in every data table, as plain JSON.

    Hub cohort hashes and hashed stargazers are included (the archive is private and the
    rebuild needs them); the star salt (`meta`) and run errors never are.
    """
    out = {"format": BUNDLE_FORMAT, "day": day or until, "since": since, "until": until,
           "schema_version": SCHEMA_VERSION, "run": run, "tables": {}}
    for table, (cols, _pk, date_col) in TABLES.items():
        if isinstance(date_col, tuple):  # a period: every one overlapping the range
            where, args = f"{date_col[1]} >= ? AND {date_col[0]} <= ?", (since, until)
        else:
            where, args = f"{date_col} >= ? AND {date_col} <= ?", (since, until)
        rows = conn.execute(f"SELECT {', '.join(cols)} FROM {table} WHERE {where} "
                            f"ORDER BY {', '.join(cols)}", args).fetchall()
        out["tables"][table] = {"columns": list(cols), "rows": [list(r) for r in rows]}
    # Cohort membership needs every hub active in the range, even ones first seen earlier.
    hubs = {r[1] for r in out["tables"]["relay_active_days"]["rows"]}
    if hubs:
        have = {r[0] for r in out["tables"]["relay_cohorts"]["rows"]}
        missing = sorted(hubs - have)
        for i in range(0, len(missing), 500):
            chunk = missing[i:i + 500]
            out["tables"]["relay_cohorts"]["rows"] += [list(r) for r in conn.execute(
                f"SELECT hub_cohort_hash, first_seen_day FROM relay_cohorts WHERE "
                f"hub_cohort_hash IN ({', '.join('?' * len(chunk))})", chunk)]
    return out


def apply_bundle(conn, bundle):
    """Upsert a bundle's rows (replaying bundles oldest first rebuilds the store).

    Rolled-up WAE days are replaced whole, so a later bundle's fuller day wins.
    """
    if not isinstance(bundle, dict) or bundle.get("format") != BUNDLE_FORMAT:
        raise GrowthError("not a pill-growth bundle")
    tables = bundle.get("tables") or {}
    with conn:
        for table, body in tables.items():
            if table not in TABLES:
                continue  # a newer writer's table: ignored, not fatal
            cols = body.get("columns") or []
            known = set(TABLES[table][0])
            if not set(cols) <= known:
                raise GrowthError(f"bundle table {table} has unknown columns")
            rows = [dict(zip(cols, r)) for r in body.get("rows") or []]
            if table == "wae_releases_fleet_periods":
                for d in sorted({r["period_key"] for r in rows if r["period_kind"] == "day"}):
                    conn.execute("DELETE FROM wae_releases_fleet_periods WHERE period_kind = "
                                 "'day' AND period_key = ?", (d,))
            elif table.startswith("wae_"):
                for d in sorted({r["day"] for r in rows}):
                    conn.execute(f"DELETE FROM {table} WHERE day = ?", (d,))
            for r in rows:
                if table == "relay_cohorts":
                    conn.execute(
                        "INSERT INTO relay_cohorts (hub_cohort_hash, first_seen_day) VALUES (?, ?) "
                        "ON CONFLICT(hub_cohort_hash) DO UPDATE SET first_seen_day = "
                        "MIN(first_seen_day, excluded.first_seen_day)",
                        (r["hub_cohort_hash"], r["first_seen_day"]))
                else:
                    upsert(conn, table, r)
    return sum(len(b.get("rows") or []) for b in tables.values())


def touched_range(today, lookback_days):
    since = today - _dt.timedelta(days=lookback_days)
    return since.isoformat(), today.isoformat()


def day_list(start, end):
    return days_between(_as_date(start), _as_date(end))
