"""The local SQLite history store: schema, migrations, idempotent upserts, bundles.

Every table is keyed by its natural key, so a snapshot run twice in a day (or a replay
of R2 bundles) lands on the same rows instead of adding new ones.

Public API (also used by ops/growth-dashboard):
    default_path(env) open_db(path) open_memory_copy(path) TABLES
    upsert(conn, table, row) replace_day(conn, table, day, rows)
    replace_search_pages(conn, day, engine, scope, rows)
    replace_relay_day(conn, day, hubs) recompute_relay_cohorts(conn) pick_channel(channels)
    own_hubs(conn) set_own_hubs(conn, hubs)
    replace_fleet_day(conn, day, hubs) recompute_fleet_cohorts(conn) fleet_since(conn)
    purge_stale_fleet_cohorts(conn, today) purge_kept_copies(path, today)
    export_fleet(conn) restore_fleet(conn, state, today) strip_fleet_hashes(conn)
    prune_before(conn, before) enforce_reset(conn) reset_before(conn) clear_reset(conn)
    export_bundle(conn, since, until) apply_bundle(conn, bundle)
    retention(conn, as_of, cohort_since, cohort_until, offsets, exclude_first_day,
              exclude_channel)
    write_lock(path) ro_uri(path)

One writer at a time: snapshot, sync and restore take `write_lock`. Running collectors
on two machines against one bucket is not supported (their manifests and star salts
would overwrite each other).
"""
import contextlib
import datetime as _dt
import glob
import json
import os
import re
import secrets
import sqlite3
import urllib.parse

from .net import GrowthError, days_between

SCHEMA_VERSION = 7
RETENTION_OFFSETS = (1, 7, 30, 90, 180, 365)
# The relay's release channel (pill_relay_analytics blob5): '' from hubs that predate the
# field, else the hub's update channel. A hub reporting several on one day is stored once,
# under the most telling one (pick_channel). Never-counted channels are dropped on write.
RELAY_IGNORED_CHANNELS = ("internal", "dev")
RELAY_CHANNEL_RANK = {"redpill": 3, "stable": 2}
EVERY_CHANNEL = "*"         # wae_downloads_daily: every release channel together
# The company's X account (x_daily). What its profile counts, as of a moment; what the Content
# panel of its Account Analytics counts over a day; and what X reports as promoted, a figure
# of its own that is never added to the panel's or taken from it.
X_HANDLE = "pilldotdev"
X_COUNTERS = ("followers", "following", "posts_total")
X_CONTENT = ("impressions", "profile_visits", "engagements", "likes", "replies", "reposts",
             "bookmarks", "new_follows")
X_FLOWS = X_CONTENT + ("promoted_impressions",)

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
    # Search by scope (v3). `overall` already includes `generativeAi` (AI Overviews and AI
    # Mode): never add the two up. They live apart from search_daily, whose every row the
    # reports sum. A search_scope_daily row says that day's site total AND pages were read
    # for that scope: 0 means the engine reported none, no row means not known (yet).
    "search_scope_daily": (
        ("day", "engine", "scope", "clicks", "impressions", "ctr", "position"),
        ("day", "engine", "scope"), "day"),
    "search_page_daily": (
        ("day", "engine", "scope", "page", "clicks", "impressions", "ctr", "position"),
        ("day", "engine", "scope", "page"), "day"),
    "homebrew_daily": (
        ("day", "cask", "installs_30d", "installs_90d", "installs_365d"),
        ("day", "cask"), "day"),
    # The app stores (sources.STORES), by the store's own days: a figure is one of
    # sources.STORE_METRICS. No row is a day or a figure nobody read, never 0.
    "store_daily": (
        ("day", "store", "metric", "value"),
        ("day", "store", "metric"), "day"),
    "wae_site_daily": (
        ("day", "event", "path", "target", "referrer_host", "utm_source", "utm_campaign", "os",
         "country", "events_count", "unique_sessions", "engaged_ms_sum"),
        ("day", "event", "path", "target", "referrer_host", "utm_source", "utm_campaign", "os",
         "country"), "day"),
    # Each event's whole day, `*` for all of them. A visit to an app store's page is counted under
    # `store:<target>` and not under `download` (wae.STORES); wae_site_daily has it as written.
    "wae_site_totals_daily": (
        ("day", "event", "events_count", "unique_sessions", "engaged_ms_sum"),
        ("day", "event"), "day"),
    "wae_site_scroll_daily": (
        ("day", "depth", "events_count", "unique_sessions"),
        ("day", "depth"), "day"),
    # Homepage download intent (v4, wae.home_intent_sql): distinct salted sessions a day that
    # saw the homepage, that asked for a file or copied an install command there, and that did
    # either. Counts only, never a session hash. `complete` is 1 once the day was over when it
    # was read. A day has an `all` row or was not read; a segment without a row had no one.
    "wae_home_intent_daily": (
        ("day", "segment", "view_sessions", "intent_sessions", "either_sessions", "complete"),
        ("day", "segment"), "day"),
    "wae_releases_daily": (
        ("day", "kind", "channel", "version", "os", "arch", "format", "ua_version", "country",
         "events_count", "unique_day_hashes", "bytes_sum"),
        ("day", "kind", "channel", "version", "os", "arch", "format", "ua_version", "country"),
        "day"),
    "wae_releases_fleet_periods": (
        ("period_kind", "period_key", "channel", "unique_hubs", "period_start", "period_end",
         "updated_at"),
        ("period_kind", "period_key", "channel"), ("period_start", "period_end")),
    # Unique downloads (v5, wae.downloads_sql): how many people fetched a new download that day,
    # each once however many files, clients or tries it took, by release channel (and on
    # EVERY_CHANNEL, so nobody who used two is counted twice) and by segment, what they fetched
    # (wae.download_segments). Counts only, never a hash. A day has an `all` row on
    # EVERY_CHANNEL or was not counted; a segment without a row had no one.
    "wae_downloads_daily": (
        ("day", "channel", "segment", "unique_downloads"),
        ("day", "channel", "segment"), "day"),
    "wae_relay_daily": (
        ("day", "event", "intensity_bucket", "country", "channel", "events_count", "unique_hubs",
         "avg_active_clients", "avg_duration_ms"),
        ("day", "event", "intensity_bucket", "country", "channel"), "day"),
    "relay_cohorts": (
        ("hub_cohort_hash", "first_seen_day", "channel"),
        ("hub_cohort_hash",), "first_seen_day"),
    "relay_active_days": (
        ("day", "hub_cohort_hash", "channel"),
        ("day", "hub_cohort_hash"), "day"),
    # The X account by UTC day (v6, sources.store_x). A figure nobody read is NULL, never 0.
    # Read before the day was over (captured_at), the day's flows are only what it had so far.
    "x_daily": (
        ("day", "handle") + X_COUNTERS + X_FLOWS + ("source_panel", "captured_at"),
        ("day", "handle"), "day"),
    # Hubs across months (v7): the releases worker's blob13, a keyed hash of the address a Hub's
    # update check came from, which does not rotate. It tells addresses apart, not Hubs: one whose
    # address changes is counted again, and Hubs behind one address are one. The hash, UTC days
    # and the release channel, and nothing else, ever (Pill Legal). See "Hubs across months".
    "fleet_active_days": (
        ("day", "cohort_hash", "channel"),
        ("day", "cohort_hash"), "day"),
    "fleet_cohorts": (
        ("cohort_hash", "first_seen_day", "last_seen_day", "channel"),
        ("cohort_hash",), "last_seen_day"),
    # How many were purged from fleet_cohorts so far, by channel: a count, kept for good.
    "fleet_retired_totals": (
        ("channel", "retired_hubs", "updated_at"),
        ("channel",), "updated_at"),
}
# The tables whose days say how far back the store reaches, each with what makes a row hold
# something. A daily snapshot (stars, assets, casks) always does. A flow read back over a
# lookback (GitHub traffic, search) is stored for days before there was anything to count
# too, and those all-zero rows are not data.
DATA_ROWS = {
    "wae_site_totals_daily": "events_count > 0", "wae_releases_daily": "events_count > 0",
    "wae_relay_daily": "events_count > 0", "relay_active_days": "1",
    "gh_repo_daily": "1", "gh_traffic_daily": "count > 0 OR uniques > 0",
    "search_daily": "clicks > 0 OR impressions > 0", "homebrew_daily": "1",
    "store_daily": "value != 0", "gh_release_assets_daily": "1", "x_daily": "1"}
# Those the site, download, fleet and remote-hub counts come from.
COUNTED_TABLES = ("wae_site_totals_daily", "wae_releases_daily", "wae_relay_daily",
                  "relay_active_days")
# Those `growth.py import-*` may add any past day to: every bundle holds all of them.
IMPORTED_TABLES = ("x_daily", "store_daily")
# Those a bundle never holds. A bundle is kept for good and a hash only 12 months, so the archive
# has them in objects each run replaces (r2.py).
FLEET_HASH_TABLES = ("fleet_active_days", "fleet_cohorts")
FLEET_TABLES = FLEET_HASH_TABLES + ("fleet_retired_totals",)
# Columns stored as '' (never NULL) when a row or an older bundle leaves them out.
_DEFAULT_EMPTY = {("wae_relay_daily", "channel"), ("relay_cohorts", "channel"),
                  ("relay_active_days", "channel"), ("fleet_active_days", "channel"),
                  ("fleet_cohorts", "channel")}
_NOT_NULL = {("fleet_cohorts", "first_seen_day"): "", ("fleet_cohorts", "last_seen_day"): "",
             ("fleet_retired_totals", "retired_hubs"): " DEFAULT 0",
             ("fleet_retired_totals", "updated_at"): ""}

_TYPES = {
    "stars": "INTEGER", "forks": "INTEGER", "watchers": "INTEGER", "open_issues": "INTEGER",
    "subscribers": "INTEGER", "stars_delta": "INTEGER", "count": "INTEGER", "uniques": "INTEGER",
    "download_count": "INTEGER", "daily_delta": "INTEGER", "clicks": "REAL",
    "impressions": "REAL", "ctr": "REAL", "position": "REAL", "installs_30d": "INTEGER",
    "installs_90d": "INTEGER", "installs_365d": "INTEGER", "value": "REAL",
    "events_count": "REAL", "unique_sessions": "INTEGER", "engaged_ms_sum": "REAL",
    "depth": "INTEGER", "unique_day_hashes": "INTEGER", "bytes_sum": "REAL",
    "view_sessions": "INTEGER", "intent_sessions": "INTEGER", "either_sessions": "INTEGER",
    "complete": "INTEGER", "unique_downloads": "INTEGER", "unique_hubs": "INTEGER",
    "retired_hubs": "INTEGER",
    "avg_active_clients": "REAL", "avg_duration_ms": "REAL",
    **{c: "INTEGER" for c in X_COUNTERS + X_FLOWS if c != "impressions"},
}


def _create(table, name=None):
    cols, pk, _ = TABLES[table]
    defs = []
    for c in cols:
        t = _TYPES.get(c, "TEXT")
        if (table, c) in _DEFAULT_EMPTY:
            defs.append(f"{c} {t} NOT NULL DEFAULT ''")
        elif (table, c) in _NOT_NULL:
            defs.append(f"{c} {t} NOT NULL{_NOT_NULL[table, c]}")
        else:
            defs.append(f"{c} {t}" + (" NOT NULL" if c in pk else ""))
    return (f"CREATE TABLE IF NOT EXISTS {name or table} ({', '.join(defs)}, "
            f"PRIMARY KEY ({', '.join(pk)}))")


def _columns(conn, table):
    return {r[1] for r in conn.execute(f"PRAGMA table_info({table})")}


def _v2_relay_channel(conn):
    """v2: relay rows carry the hub's release channel.

    wae_relay_daily is rebuilt with `channel` in its key (every v1 row kept, as ''); the
    two hub tables gain a `channel` column (''). A table that already has it (a store
    created at v2, whose v1 step built today's tables) is left as it is.
    """
    if "channel" not in _columns(conn, "wae_relay_daily"):
        cols = [c for c in TABLES["wae_relay_daily"][0] if c != "channel"]
        conn.execute("DROP TABLE IF EXISTS wae_relay_daily_v2")
        conn.execute(_create("wae_relay_daily", "wae_relay_daily_v2"))
        conn.execute(f"INSERT INTO wae_relay_daily_v2 ({', '.join(cols)}, channel) "
                     f"SELECT {', '.join(cols)}, '' FROM wae_relay_daily")
        conn.execute("DROP TABLE wae_relay_daily")
        conn.execute("ALTER TABLE wae_relay_daily_v2 RENAME TO wae_relay_daily")
    for table in ("relay_active_days", "relay_cohorts"):
        if "channel" not in _columns(conn, table):
            conn.execute(f"ALTER TABLE {table} ADD COLUMN channel TEXT NOT NULL DEFAULT ''")


# v3: search by scope, site-wide and per page (new tables only; no v2 row is touched).
V3_TABLES = ("search_scope_daily", "search_page_daily")
# v4: homepage download intent (a new table only).
V4_TABLES = ("wae_home_intent_daily",)
# v5: unique downloads (a new table only).
V5_TABLES = ("wae_downloads_daily",)
# v6: the X account (a new table only).
V6_TABLES = ("x_daily",)
# v7: Hubs across months (new tables only).
V7_TABLES = FLEET_TABLES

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
    2: [_v2_relay_channel],
    3: [_create(t) for t in V3_TABLES],
    4: [_create(t) for t in V4_TABLES],
    5: [_create(t) for t in V5_TABLES],
    6: [_create(t) for t in V6_TABLES],
    7: [_create(t) for t in V7_TABLES] + [
        "CREATE INDEX IF NOT EXISTS fleet_active_hub ON fleet_active_days (cohort_hash, day)"],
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
            # One transaction per version, DDL included (sqlite3 runs DDL in autocommit
            # unless one is open): a failed step leaves the store at the version before.
            if not conn.in_transaction:
                conn.execute("BEGIN")
            for stmt in MIGRATIONS[v]:
                if callable(stmt):
                    stmt(conn)
                else:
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
        # A deleted row's bytes go with it. SQLite otherwise leaves them in the file's free
        # space, which a backup copies.
        conn.execute("PRAGMA secure_delete=ON")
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
    for c in cols:
        if (table, c) in _DEFAULT_EMPTY and row.get(c) is None:
            row = dict(row, **{c: ""})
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


def replace_search_pages(conn, day, engine, scope, rows):
    """Swap one day's pages of one engine and scope for `rows` (a re-read day), so a page the
    engine no longer reports for that day leaves the store."""
    conn.execute("DELETE FROM search_page_daily WHERE day = ? AND engine = ? AND scope = ?",
                 (day, engine, scope))
    for r in rows:
        upsert(conn, "search_page_daily", dict(r, day=day, engine=engine, scope=scope))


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


def record_run(conn, run_id, at, ok):
    """A run that began and ended at `at`, in the caller's transaction: it is stored with
    what it took in, or not at all."""
    conn.execute("INSERT INTO runs (run_id, started_at, finished_at, sources_ok) VALUES "
                 "(?, ?, ?, ?)", (run_id, at, at, json.dumps(sorted(ok))))


# --- derived values ----------------------------------------------------------------

def data_days_sql(tables=tuple(DATA_ROWS)):
    """SELECT of the distinct days on which any of `tables` holds something."""
    return " UNION ".join(f"SELECT day FROM {t} WHERE {DATA_ROWS[t]}" for t in tables)


def first_data_day(conn, tables=tuple(DATA_ROWS)):
    return conn.execute(f"SELECT MIN(day) FROM ({data_days_sql(tables)})").fetchone()[0]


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


def x_day_over(row):
    """Whether an x_daily row was read once its day was over: its flows are the day's own."""
    return row["captured_at"][:10] > row["day"]


def latest_starred_at(conn, repo):
    row = conn.execute("SELECT MAX(starred_at) FROM gh_stargazers WHERE repo = ?",
                       (repo,)).fetchone()
    return row[0] if row else None


def pick_channel(channels):
    """The one channel to store for a hub seen under several on one day (or ever):
    'redpill' over 'stable' over any other name over ''. Never-counted channels
    (RELAY_IGNORED_CHANNELS) are skipped; None when nothing is left."""
    best = None
    for ch in channels:
        ch = "" if ch is None else str(ch)
        if ch in RELAY_IGNORED_CHANNELS:
            continue
        key = (RELAY_CHANNEL_RANK.get(ch, 1 if ch else 0), ch)
        if best is None or key > best[0]:
            best = (key, ch)
    return None if best is None else best[1]


def _hub_channel(h):
    """(hub, channel) from a bare hub, a (hub, channel) pair or {"hub", "channel"}."""
    if isinstance(h, dict):
        return h.get("hub"), h.get("channel") or ""
    if isinstance(h, (tuple, list)):
        return h[0], (h[1] if len(h) > 1 else "") or ""
    return h, ""


def collapse_hubs(hubs):
    """{hub: channel} for one day's hubs, each hub once under pick_channel. A hub seen
    only under never-counted channels is left out."""
    seen = {}
    for h in hubs:
        hub, ch = _hub_channel(h)
        if hub:
            seen.setdefault(hub, []).append(ch)
    out = {}
    for hub, chans in seen.items():
        ch = pick_channel(chans)
        if ch is not None:
            out[hub] = ch
    return out


def replace_relay_day(conn, day, hubs):
    """Swap the hubs active on `day` for `hubs` (a re-rolled-up day): bare hub hashes,
    (hub, channel) pairs or {"hub", "channel"} dicts. Call recompute_relay_cohorts
    afterwards: a hub dropped here may have no day left."""
    conn.execute("DELETE FROM relay_active_days WHERE day = ?", (day,))
    for hub, ch in sorted(collapse_hubs(hubs).items()):
        conn.execute("INSERT INTO relay_active_days (day, hub_cohort_hash, channel) "
                     "VALUES (?, ?, ?)", (day, hub, ch))


# A cohort's channel when two sources meet: 'redpill' if either is, else the incoming
# (later) non-empty one, else what was stored.
_COHORT_CHANNEL_MERGE = (
    "channel = CASE WHEN relay_cohorts.channel = 'redpill' OR excluded.channel = 'redpill' "
    "THEN 'redpill' WHEN excluded.channel != '' THEN excluded.channel "
    "ELSE relay_cohorts.channel END")


def recompute_relay_cohorts(conn):
    """Rebuild relay_cohorts from relay_active_days: every hub with an active day, at its
    first one. A hub with no active day left (an ephemeral hub a stricter rule dropped)
    leaves the cohorts; none keeps a stale first day.

    Except before a reset cutoff (reset_before): those active days were pruned on
    purpose, so a hub first seen before it keeps that first day (the earlier of it and its
    first stored active day), active since or not. A pre-launch owner, team or dogfood
    hub is never a launch "new hub" or in a launch retention cohort.

    A cohort's channel is 'redpill' when any of its stored active days (or its kept
    pre-reset cohort) is, else its latest non-empty active day's channel, else the kept
    cohort's, else ''. So a dogfood hub that upgrades and starts reporting 'redpill'
    takes its earlier untagged days out of the public scope with it.
    """
    cut = reset_before(conn)
    kept = conn.execute("SELECT hub_cohort_hash, first_seen_day, channel FROM relay_cohorts "
                        "WHERE first_seen_day < ?", (cut,)).fetchall() if cut else []
    conn.execute("DELETE FROM relay_cohorts")
    conn.execute(
        "INSERT INTO relay_cohorts (hub_cohort_hash, first_seen_day, channel) "
        "SELECT a.hub_cohort_hash, MIN(a.day), "
        "CASE WHEN MAX(a.channel = 'redpill') = 1 THEN 'redpill' ELSE COALESCE("
        "(SELECT b.channel FROM relay_active_days b WHERE b.hub_cohort_hash = a.hub_cohort_hash "
        "AND b.channel != '' ORDER BY b.day DESC LIMIT 1), '') END "
        "FROM relay_active_days a GROUP BY a.hub_cohort_hash")
    for h, first, ch in kept:
        conn.execute("INSERT INTO relay_cohorts (hub_cohort_hash, first_seen_day, channel) "
                     "VALUES (?, ?, ?) ON CONFLICT(hub_cohort_hash) DO UPDATE SET "
                     "first_seen_day = MIN(first_seen_day, excluded.first_seen_day), "
                     "channel = CASE WHEN relay_cohorts.channel = 'redpill' OR "
                     "excluded.channel = 'redpill' THEN 'redpill' WHEN relay_cohorts.channel "
                     "!= '' THEN relay_cohorts.channel ELSE excluded.channel END",
                     (h, first, ch or ""))


OWN_HUBS_KEY = "own_hubs"
_HUB_RE = re.compile(r"[0-9a-f]{16}")


def own_hubs(conn):
    """The cohort hashes of our own hubs that report as a release (a QA build), sorted: they
    count nowhere. Kept in `meta` and never in the repository, a bundle or a report."""
    return json.loads(meta_get(conn, OWN_HUBS_KEY, "[]"))


def set_own_hubs(conn, hubs):
    """Keep `hubs` as the whole list, and drop what is stored of them: their active days and
    cohorts. The relay events they are already rolled up in (wae_relay_daily) leave when
    those days are rolled up again. Returns how many active days went."""
    hubs = list(hubs)
    for h in hubs:
        if not isinstance(h, str) or not _HUB_RE.fullmatch(h):
            raise GrowthError(f"bad hub {h!r}: want its cohort hash, 16 lowercase hex digits")
    hubs = sorted(set(hubs))
    meta_set(conn, OWN_HUBS_KEY, json.dumps(hubs))
    gone = 0
    for h in hubs:
        gone += conn.execute("DELETE FROM relay_active_days WHERE hub_cohort_hash = ?",
                             (h,)).rowcount
        conn.execute("DELETE FROM relay_cohorts WHERE hub_cohort_hash = ?", (h,))
    return gone


def record_relay_activity(conn, pairs):
    """Store (day, hub_cohort_hash[, channel]) activity and keep each hub's earliest day.
    A hub reported twice on one day keeps pick_channel of the two; never-counted
    channels are not stored."""
    for p in pairs:
        day, h = p[0], p[1]
        ch = (p[2] if len(p) > 2 else "") or ""
        if ch in RELAY_IGNORED_CHANNELS:
            continue
        row = conn.execute("SELECT channel FROM relay_active_days WHERE day = ? AND "
                           "hub_cohort_hash = ?", (day, h)).fetchone()
        if row is None:
            conn.execute("INSERT INTO relay_active_days (day, hub_cohort_hash, channel) "
                         "VALUES (?, ?, ?)", (day, h, ch))
        else:
            conn.execute("UPDATE relay_active_days SET channel = ? WHERE day = ? AND "
                         "hub_cohort_hash = ?", (pick_channel((row[0], ch)), day, h))
        conn.execute("INSERT INTO relay_cohorts (hub_cohort_hash, first_seen_day, channel) "
                     "VALUES (?, ?, ?) ON CONFLICT(hub_cohort_hash) DO UPDATE SET "
                     "first_seen_day = MIN(first_seen_day, excluded.first_seen_day), "
                     + _COHORT_CHANNEL_MERGE, (h, day, ch))


# --- Hubs across months ------------------------------------------------------------
#
# Pill Legal's rule, and what pill.dev/privacy/ says: a hash is kept for 12 months and no longer,
# in this store and in the R2 archive alike. A day's activity goes once it is older than that, and
# a hash once its last check is, counted into fleet_retired_totals in the same step. So the total
# never falls, and no hash is needed for it. purge_stale_fleet_cohorts does it, on every sync,
# snapshot, archive run and restore; r2.py keeps the archive to it.
#
# A hash purged and seen again is new: nothing is left to know it by.

FLEET_KEEP_DAYS = 365
FLEET_SINCE_KEY = "fleet_since"              # the first day a hash was ever stored
FLEET_KEPT_FROM_KEY = "fleet_kept_from"      # the day before which the last purge left nothing
FLEET_FORMAT = "pill-growth-fleet/1"


def fleet_since(conn):
    """The first day the releases worker's lasting hash was seen on, or None: no data yet. It
    stays when that day's rows are purged."""
    return meta_get(conn, FLEET_SINCE_KEY)


def fleet_kept_from(conn):
    """The first day whose Hubs are still told apart, as of the last purge, or None."""
    return meta_get(conn, FLEET_KEPT_FROM_KEY)


def replace_fleet_day(conn, day, hubs):
    """Swap the Hubs that checked for updates on `day` for `hubs`, (hash, channel) pairs, each
    once under pick_channel. Call recompute_fleet_cohorts, then purge_stale_fleet_cohorts.

    Anything but a hash is refused: an address must never get in here."""
    hubs = collapse_hubs(hubs)
    if not all(_HUB_RE.fullmatch(h) for h in hubs):
        raise GrowthError(f"{day}: a Hub's cohort hash is not 16 lowercase hex digits")
    conn.execute("DELETE FROM fleet_active_days WHERE day = ?", (day,))
    conn.executemany("INSERT INTO fleet_active_days (day, cohort_hash, channel) VALUES (?, ?, ?)",
                     [(day, h, ch) for h, ch in sorted(hubs.items())])


def recompute_fleet_cohorts(conn):
    """Rebuild fleet_cohorts from the stored active days: first and last one, and the channel as
    in recompute_relay_cohorts (`redpill` if it ever was, else its latest one).

    A hash first seen before the days kept (purged, or pruned by a reset) keeps that first day
    and its channel. With no day left at all, a re-read took the only recent one away: its last
    day is then that first one, and the purge retires it.
    """
    cut = max(filter(None, (fleet_kept_from(conn), reset_before(conn))), default="")
    kept = conn.execute("SELECT cohort_hash, first_seen_day, channel FROM fleet_cohorts WHERE "
                        "first_seen_day < ?", (cut,)).fetchall()
    conn.execute("DELETE FROM fleet_cohorts")
    conn.execute(
        "INSERT INTO fleet_cohorts (cohort_hash, first_seen_day, last_seen_day, channel) "
        "SELECT a.cohort_hash, MIN(a.day), MAX(a.day), "
        "CASE WHEN MAX(a.channel = 'redpill') = 1 THEN 'redpill' ELSE COALESCE("
        "(SELECT b.channel FROM fleet_active_days b WHERE b.cohort_hash = a.cohort_hash "
        "AND b.channel != '' ORDER BY b.day DESC LIMIT 1), '') END "
        "FROM fleet_active_days a GROUP BY a.cohort_hash")
    conn.executemany(
        "INSERT INTO fleet_cohorts (cohort_hash, first_seen_day, last_seen_day, channel) "
        "VALUES (?, ?, ?, ?) ON CONFLICT(cohort_hash) DO UPDATE SET "
        "first_seen_day = MIN(first_seen_day, excluded.first_seen_day), "
        "channel = CASE WHEN excluded.channel = 'redpill' OR fleet_cohorts.channel = '' "
        "THEN excluded.channel ELSE fleet_cohorts.channel END",
        [(h, first, first, ch) for h, first, ch in kept])
    first = conn.execute("SELECT MIN(first_seen_day) FROM fleet_cohorts").fetchone()[0]
    if first and first < (fleet_since(conn) or "9999"):
        meta_set(conn, FLEET_SINCE_KEY, first)


def purge_stale_fleet_cohorts(conn, today):
    """Drop what is over 12 months old on `today` (UTC): active days, and hashes last seen before
    then, counted by channel into fleet_retired_totals. All of it or none (a savepoint), so a
    hash is never both counted and kept, nor lost uncounted. A second run finds nothing.

    Returns {"before", "active_days", "retired"}: the first day kept, and what went."""
    today = _as_date(today)
    cutoff = (today - _dt.timedelta(days=FLEET_KEEP_DAYS)).isoformat()
    conn.execute("SAVEPOINT fleet_purge")
    try:
        days = conn.execute("DELETE FROM fleet_active_days WHERE day < ?", (cutoff,)).rowcount
        gone = conn.execute("SELECT channel, COUNT(*) FROM fleet_cohorts WHERE last_seen_day < ? "
                            "GROUP BY channel", (cutoff,)).fetchall()
        for channel, n in gone:
            conn.execute("INSERT INTO fleet_retired_totals (channel, retired_hubs, updated_at) "
                         "VALUES (?, ?, ?) ON CONFLICT(channel) DO UPDATE SET retired_hubs = "
                         "retired_hubs + excluded.retired_hubs, updated_at = excluded.updated_at",
                         (channel, n, today.isoformat()))
        conn.execute("DELETE FROM fleet_cohorts WHERE last_seen_day < ?", (cutoff,))
        if cutoff > (fleet_kept_from(conn) or ""):
            meta_set(conn, FLEET_KEPT_FROM_KEY, cutoff)
    except BaseException:
        conn.execute("ROLLBACK TO fleet_purge")
        conn.execute("RELEASE fleet_purge")
        raise
    conn.execute("RELEASE fleet_purge")
    return {"before": cutoff, "active_days": days, "retired": sum(n for _c, n in gone)}


def purge_kept_copies(path, today):
    """The same purge in every store a restore set aside beside `path` (r2.install_db_file keeps
    each for good). Returns how many it changed."""
    changed = 0
    for copy in sorted(glob.glob(glob.escape(path) + ".pre-restore-*")):
        if copy.endswith(("-wal", "-shm", "-journal")):
            continue
        conn = sqlite3.connect(copy)
        try:
            if conn.execute("PRAGMA user_version").fetchone()[0] < 7:
                continue                     # from before there was any hash to purge
            conn.execute("PRAGMA secure_delete=ON")
            with conn:
                out = purge_stale_fleet_cohorts(conn, today)
            changed += bool(out["active_days"] or out["retired"])
        except sqlite3.DatabaseError as e:
            raise GrowthError(f"cannot purge {copy}: {e}; delete it if it is not needed")
        finally:
            conn.close()
    return changed


def export_fleet(conn):
    """The three fleet tables whole, as plain JSON: what the archive's one rolling object holds
    (r2.FLEET_KEY). Purge first."""
    return {"format": FLEET_FORMAT, "schema_version": SCHEMA_VERSION, "since": fleet_since(conn),
            "kept_from": fleet_kept_from(conn), "tables": {t: {
                "columns": list(TABLES[t][0]),
                "rows": [list(r) for r in conn.execute(
                    f"SELECT {', '.join(TABLES[t][0])} FROM {t} ORDER BY {', '.join(TABLES[t][1])}")]}
                for t in FLEET_TABLES}}


def restore_fleet(conn, state, today):
    """Put an export_fleet back in place of what is stored, then purge it as of `today`.

    Never merged: a hash and the count it was retired into are one state, and adding an older
    one to a newer could count a Hub in both. So however often, or however late, a state is put
    back, each Hub in it counts once."""
    if not isinstance(state, dict) or state.get("format") != FLEET_FORMAT:
        raise GrowthError("not a pill-growth fleet state")
    with conn:
        conn.execute("DELETE FROM meta WHERE key IN (?, ?)", (FLEET_SINCE_KEY, FLEET_KEPT_FROM_KEY))
        for t in FLEET_TABLES:
            body = (state.get("tables") or {}).get(t) or {}
            conn.execute(f"DELETE FROM {t}")
            for r in body.get("rows") or []:
                upsert(conn, t, dict(zip(body.get("columns") or [], r)))
        for key, name in ((FLEET_SINCE_KEY, "since"), (FLEET_KEPT_FROM_KEY, "kept_from")):
            if state.get(name):
                meta_set(conn, key, state[name])
        purge_stale_fleet_cohorts(conn, today)


def strip_fleet_hashes(conn):
    """Leave no hash in this copy of the store (one the archive keeps for good), only the counts
    of those retired. Without the hashes a total cannot be told, so it no longer claims to
    know since when it counts. Rewrites the file: no deleted row stays in its free space."""
    with conn:
        for t in FLEET_HASH_TABLES:
            conn.execute(f"DELETE FROM {t}")
        conn.execute("DELETE FROM meta WHERE key IN (?, ?)", (FLEET_SINCE_KEY, FLEET_KEPT_FROM_KEY))
    conn.execute("VACUUM")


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
    day (see recompute_relay_cohorts). A fleet cohort goes when it was last seen before the
    cutoff, and a count of retired ones when all of them were. The cutoff is kept in `meta` (the later of this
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
        # What was retired on a day was last seen over FLEET_KEEP_DAYS before it.
        cut = before if table != "fleet_retired_totals" else (
            _as_date(before) + _dt.timedelta(days=FLEET_KEEP_DAYS + 1)).isoformat()
        deleted[table] = conn.execute(f"DELETE FROM {table} WHERE {col} < ?", (cut,)).rowcount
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
              exclude_first_day=False, exclude_channel=None):
    """Day-N hub retention from the stored relay_cohorts / relay_active_days tables.

    exclude_channel: channels left out (report scope `public` passes 'redpill' and the
    never-counted ones). A hub whose cohort is on one of them is left out whole, and no
    active day on one counts. The left-censored first day (exclude_first_day) is still
    the first day of all relay data, whatever is excluded.
    """
    skip = set(exclude_channel or ())
    first, initial = {}, None
    for h, d, ch in conn.execute("SELECT hub_cohort_hash, first_seen_day, channel "
                                 "FROM relay_cohorts"):
        d = _as_date(d)
        initial = d if initial is None or d < initial else initial
        if ch not in skip:
            first[h] = d
    active = {}
    for day, h, ch in conn.execute("SELECT day, hub_cohort_hash, channel FROM relay_active_days"):
        if ch not in skip and h in first:
            active.setdefault(h, set()).add(_as_date(day))
    return _retention(first, active, _as_date(as_of), cohort_since, cohort_until, offsets,
                      exclude_first_day, initial)


def first_relay_day(conn):
    row = conn.execute("SELECT MIN(first_seen_day) FROM relay_cohorts").fetchone()
    return row[0] if row else None


def _retention(first, active, as_of, since, until, offsets, exclude_first_day=False,
               initial=None):
    since = _as_date(since) if since else None
    until = _as_date(until) if until else as_of
    if initial is None and first:
        initial = min(first.values())
    excluded = initial if exclude_first_day else None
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
    """Every row dated within [since, until] in every data table, as plain JSON (of
    IMPORTED_TABLES, every row through `until`: a year of either is small).

    Remote hubs' cohort hashes and hashed stargazers are included (the archive is private and
    the rebuild needs them); the star salt (`meta`) and run errors never are. Nor is any of
    FLEET_TABLES: a bundle is never written again, so a hash in one would outlive its 12 months.
    """
    out = {"format": BUNDLE_FORMAT, "day": day or until, "since": since, "until": until,
           "schema_version": SCHEMA_VERSION, "run": run, "tables": {}}
    for table, (cols, _pk, date_col) in TABLES.items():
        if table in FLEET_TABLES:
            continue
        if isinstance(date_col, tuple):  # a period: every one overlapping the range
            where, args = f"{date_col[1]} >= ? AND {date_col[0]} <= ?", (since, until)
        elif table in IMPORTED_TABLES:
            where, args = f"{date_col} <= ?", (until,)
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
                f"SELECT {', '.join(TABLES['relay_cohorts'][0])} FROM relay_cohorts WHERE "
                f"hub_cohort_hash IN ({', '.join('?' * len(chunk))})", chunk)]
    return out


def apply_bundle(conn, bundle):
    """Upsert a bundle's rows (replaying bundles oldest first rebuilds the store).

    Rolled-up WAE days, and a day's search pages per engine and scope, are replaced whole,
    so a later bundle's fuller day wins. Rows of FLEET_TABLES are never taken from one
    (restore_fleet puts those back).
    """
    if not isinstance(bundle, dict) or bundle.get("format") != BUNDLE_FORMAT:
        raise GrowthError("not a pill-growth bundle")
    tables = bundle.get("tables") or {}
    with conn:
        for table, body in tables.items():
            if table not in TABLES or table in FLEET_TABLES:
                continue  # a newer writer's table: ignored, not fatal
            cols = body.get("columns") or []
            known = set(TABLES[table][0])
            if not set(cols) <= known:
                raise GrowthError(f"bundle table {table} has unknown columns")
            rows = [dict(zip(cols, r)) for r in body.get("rows") or []]
            if table == "wae_releases_fleet_periods":
                # Each period whole, so a channel a later roll-up no longer counts leaves it.
                for key in sorted({(r["period_kind"], r["period_key"]) for r in rows}):
                    conn.execute("DELETE FROM wae_releases_fleet_periods WHERE period_kind = "
                                 "? AND period_key = ?", key)
            elif table.startswith("wae_"):
                for d in sorted({r["day"] for r in rows}):
                    conn.execute(f"DELETE FROM {table} WHERE day = ?", (d,))
            elif table == "search_page_daily":
                for key in sorted({(r["day"], r["engine"], r["scope"]) for r in rows}):
                    replace_search_pages(conn, *key, rows=())
            for r in rows:
                if table == "relay_cohorts":  # a v1 bundle has no channel: ''
                    conn.execute(
                        "INSERT INTO relay_cohorts (hub_cohort_hash, first_seen_day, channel) "
                        "VALUES (?, ?, ?) ON CONFLICT(hub_cohort_hash) DO UPDATE SET "
                        "first_seen_day = MIN(first_seen_day, excluded.first_seen_day), "
                        + _COHORT_CHANNEL_MERGE,
                        (r["hub_cohort_hash"], r["first_seen_day"], r.get("channel") or ""))
                else:
                    upsert(conn, table, r)
    return sum(len(b.get("rows") or []) for b in tables.values())


def touched_range(today, lookback_days):
    since = today - _dt.timedelta(days=lookback_days)
    return since.isoformat(), today.isoformat()


def day_list(start, end):
    return days_between(_as_date(start), _as_date(end))
