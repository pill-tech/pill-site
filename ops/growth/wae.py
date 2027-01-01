"""Cloudflare Workers Analytics Engine (WAE) SQL API client and the funnel queries.

Column layouts are locked with the writers (site worker, releases worker, pill.link
relay) and must not drift:

pill_site_analytics      index1=event
    blob1 event  blob2 path  blob3 target  blob4 referrer_host  blob5 utm_source
    blob6 utm_medium  blob7 utm_campaign  blob8 country  blob9 os  blob10 theme
    blob11 viewport_bucket  blob12 session_hash      double1 value  double2 engaged_ms
pill_releases_analytics  index1=kind
    blob1 kind  blob2 channel  blob3 version  blob4 os  blob5 arch  blob6 format
    blob7 ua_version  blob8 country  blob9 day_hash  blob10 week_hash  blob11 month_hash
    blob12 artifact_name  blob13 cohort_hash ('' but for a Hub's update check, and on every
    row from before it)                              double1 bytes  double2 status_code
pill_relay_analytics     index1=event
    blob1 event  blob2 hub_cohort_hash  blob3 intensity_bucket  blob4 country
    blob5 channel ('' from hubs that predate it)
    double1 duration_ms  double2 active_clients  double3 frames_bucket  double4 bytes_bucket

WAE samples rows: every count is weighted by SUM(_sample_interval). Distinct counts
(COUNT(DISTINCT ...)) are over the stored (possibly sampled) rows. Session counts leave
out unsalted rows (session_hash '' or 'none').

`ua_version` (blob7) follows the releases worker's taxonomy: a hub's semver (`pill-hub/<ver>`), `hub`
(a hub with no valid version), `desktop` (the desktop app), `mobile` (the mobile app), or a
non-hub client: browser, curl, wget, brew, other (or ''). Only hubs count toward the active
fleet; non-hub artifact fetches are new downloads, hub, desktop and mobile fetches are
auto-updates. `0.1.0` (a dev build of the hub or an app) and `internal`
(Pill's own CI, sandbox, test and bench clients) are never counted anywhere
(EXCLUDED_UAS): the releases worker stops writing them, and these filters drop the rows
it wrote before, so a re-roll cleans stored days too.

A dogfood build (a `-redpill` version) counts toward the active fleet on the `redpill`
channel only: one that checks another channel (an upgrade-path test) is no install of it.

The week and month active counts are stored twice. The calendar bucket ('week', 'month')
is re-rolled whole on every sync, so while it is open it holds today too. The count to
date ('week_to', 'month_to', keyed by day) runs from the bucket's start through that one
day, so a report that ends on a full day never picks up hubs first seen after it.

The day, week and month hashes rotate, so those counts start over. cohort_hash (blob13) does
not: fleet_pairs_sql reads which were seen on a day, under the same filters, and the store keeps
each for 12 months (db.purge_stale_fleet_cohorts). Like the others it is a hash of an address. A
Hub whose address changes is counted again, and the Hubs behind one address are one.

A relay hub is active on a UTC day when a device opened a tunnel to it (`tunnel_open`), when
it sent a `hub_heartbeat`, or when it went offline with traffic no heartbeat had reported (a
`hub_offline` whose intensity is in RELAY_BUSY). The heartbeat alone misses real use: the
relay writes one only if something wakes the hub's object 15 minutes or more after it came
online or last sent one, so a hub used for its first few minutes and then left connected
never sends any. An idle `hub_offline`, however long the session it closes, does not count:
kept QA sandbox hubs sit connected for hours with no traffic and are not users. A busy one
counts only when its session began that same day: the traffic it reports is all since the
last heartbeat, so a hub used one evening and shut down the next morning would otherwise be
active, and retained, on a day nobody used it. Hubs on the `internal` or `dev` relay
channel (RELAY_IGNORED_CHANNELS) never count, nor do our own that report as a release
(db.own_hubs: `growth.py own-hubs`). A hub seen under several channels on one
day is stored once, under db.pick_channel ('redpill' over 'stable' over ''), so report
scope `public` can leave dogfood hubs out. `wae_relay_daily` still rolls up every raw
event but those of our own hubs, by channel, for diagnostics.

Homepage download intent (home_intent_sql, EXP-01) counts a day's salted sessions on `/`
three times under the same filters: those with a pageview (P), those that asked the Worker
for a file or copied an install command from a named box (I), and those with either (U).
P + I - U is how many did both, so nobody is counted twice for two clicks, and a request
whose pageview never arrived is left out. Only the three counts are stored.

An app store's page opened through /dl/ios or /dl/android (STORES) is no download of a file. The
site Worker writes it as a `download` row, and wae_site_daily keeps that row as written. In the
day's totals it is an event of its own (store_event), split off in the SQL and not by
subtraction: somebody who asked for the Mac file and opened the App Store is one visitor of each.

Unique downloads (downloads_sql) are one read a day: which client, by its day hash, fetched
what, each pair once. They are counted here and not in SQL so that the total and every split
come from the same rows: somebody who fetched ten files is one person in all of them, and no
split is ever above the total. Only the counts are stored; the hashes go with the read.

Our own browser tests have reached the live site (TEST_RUNS). Their rows are left out of every
site and releases read of those days, so a re-roll cleans what was stored. A run is known by its
minutes and the shape of its rows. Its campaign tag alone says nothing: pill.dev/x/launch, a link
people follow, gives the same one.

Rollups are read one UTC day at a time, paged with a deterministic ORDER BY and
LIMIT/OFFSET. A day whose last allowed page is still full is never written: the stored
day stays as it was and the run reports a PartialFailure.

Every SQL string is built only from the constants here, allowlisted dataset names,
validated YYYY-MM-DD days and integers: no caller text reaches the SQL.
"""
import datetime as _dt
import json
import os
import re

from . import db
from .ghassets import normalize_arch
from .net import DAY_RE, GrowthError, NotConfigured, PartialFailure, clean_token

API = "https://api.cloudflare.com/client/v4"
SITE = "pill_site_analytics"
RELEASES = "pill_releases_analytics"
RELAY = "pill_relay_analytics"
DATASETS = (SITE, RELEASES, RELAY)
_DATASET_RE = re.compile(r"^pill_[a-z]+_analytics$")
WAE_RETENTION_DAYS = 90
# Re-roll only days WAE certainly still holds in full: a day at the edge of its
# three-month retention may be partly expired and must not replace a fuller stored day.
WAE_SAFE_DAYS = WAE_RETENTION_DAYS - 3
PAGE = 10000                 # rows per query
MAX_PAGES = 20               # per day and query: past this, the day is truncated
FLEET_KINDS = ("channel_check", "whats_new_check")
RELAY_IGNORED_CHANNELS = db.RELAY_IGNORED_CHANNELS   # relay blob5: never an active hub
RELAY_ACTIVE_EVENTS = ("hub_heartbeat", "tunnel_open")
RELAY_BUSY = ("light", "moderate", "heavy")          # relay blob3 with traffic: not '' or idle
NON_HUB_UAS = ("", "browser", "curl", "wget", "brew", "other")
# The desktop app (`pill-desktop/<ver>`, and its update archives fetched by a pre-fix
# shell): its update fetches are auto-updates of an install, never new downloads, and
# its channel checks are not hubs, so never in the active fleet.
DESKTOP_UAS = ("desktop",)
# The mobile app (`pill-mobile/<ver>`, and its UI bundles `pill-web-ui-v<ver>.zip` fetched by
# any plain client): the same. An app store installed it; what it fetches here updates it.
MOBILE_UAS = ("mobile",)
NON_FLEET_UAS = NON_HUB_UAS + DESKTOP_UAS + MOBILE_UAS
EXCLUDED_UAS = ("0.1.0", "internal")  # dev builds and Pill's own CI: never counted
PERIOD_HASH = {"day": "blob9", "week": "blob10", "month": "blob11"}
# The same count from the period's start through one day (period_key is that day).
TO_DATE = {"week": "week_to", "month": "month_to"}
SALTED = "blob12 NOT IN ('', 'none')"
# What counts as homepage download intent, frozen for both EXP-01 windows. The /dl/ targets
# that are one file (workers/site-analytics/src/targets.ts): never `linux` or `releases`,
# pages to choose on. And the copies a named command box reports once the clipboard took
# them: never a selection copied by hand (`install_sh`, `brew`), a link or a handoff.
INTENT_FILES = ("mac", "linux-x64-deb", "linux-x64-rpm", "linux-x64-appimage",
                "linux-arm64-deb", "linux-arm64-rpm", "linux-arm64-appimage")
INTENT_COPIES = ("hero:brew", "hero:install_sh", "download:brew", "download:install_sh")
# The /dl/ targets that open an app store's page (workers/site-analytics/src/targets.ts), and the store.
STORES = {"ios": "App Store", "android": "Google Play"}
# utm_medium of paid traffic, beside anything that starts with "paid". The rest, untagged
# visits included, is organic.
PAID_MEDIUMS = ("cpc", "ppc", "cpm", "cpv", "cpa", "display", "banner", "retargeting",
                "sponsored")
# The runs of ops/tests/e2e/onboarding.mjs whose clicks were counted, in UTC, from and until.
# Playwright's WebKit opens a middle-clicked tab before the suite's request blocking applies, so
# its /dl/ requests left the machine and went on to the file. The page itself was never asked
# for: no run left a pageview or an `inbound` row. Each window lies within one day.
TEST_RUNS = (("2026-12-26 09:55:00", "2026-12-26 12:59:00"),
             ("2026-12-29 17:48:00", "2026-12-29 18:47:00"),
             ("2026-12-30 13:29:00", "2026-12-30 13:30:00"))
# The /dl/ targets the suite middle-clicks: the Linux files and the app stores' pages.
TEST_TARGETS = tuple(t for t in INTENT_FILES if t.startswith("linux-")) + tuple(STORES)
_MISSING_RE = re.compile(r"(?i)(unknown[ _]table|table\b.{0,120}?(does ?n[o']t exist|not found)|"
                         r"dataset\b.{0,120}?(does ?n[o']t exist|not found))")


class DatasetMissing(GrowthError):
    """WAE says the dataset does not exist yet (its writer is not deployed)."""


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
    try:
        _dt.date.fromisoformat(s)
    except ValueError:
        raise GrowthError(f"bad day {s!r}")
    return s


def _next(day):
    return (_dt.date.fromisoformat(_day(day)) + _dt.timedelta(days=1)).isoformat()


def time_range(since, until_exclusive):
    """WHERE clause for [since 00:00, until_exclusive 00:00) UTC."""
    return (f"timestamp >= toDateTime('{_day(since)} 00:00:00') AND "
            f"timestamp < toDateTime('{_day(until_exclusive)} 00:00:00')")


def one_day(day):
    return time_range(day, _next(day))


def _in(values):
    for v in values:
        if not isinstance(v, str) or not re.match(r"^[a-z0-9_.:-]*$", v):
            raise GrowthError(f"bad literal {v!r}")
    return "(" + ", ".join(f"'{v}'" for v in values) + ")"


# What a test run's rows look like in each dataset. The site's `outbound` is /dl/ios from before
# it had an address. The releases worker is told no campaign, only what was fetched and by what.
_TEST_ROWS = {
    SITE: f"blob1 IN ('download', 'outbound') AND blob3 IN {_in(TEST_TARGETS)} AND "
          "blob7 = 'launch' AND blob9 = 'linux'",
    RELEASES: "blob1 = 'artifact_download' AND blob4 = 'linux' AND "
              "blob6 IN ('deb', 'rpm', 'appimage') AND blob7 = 'browser'",
}


def counted(name, day):
    """WHERE clause for the rows of dataset `name` on `day` that count: all but the ones our own
    browser tests left. On a day without a run it is one_day(day) and nothing more."""
    runs = " OR ".join(f"(timestamp >= toDateTime('{a}') AND timestamp < toDateTime('{b}'))"
                       for a, b in TEST_RUNS if a[:10] == day)
    return one_day(day) + (f" AND NOT ({_TEST_ROWS[name]} AND ({runs}))" if runs else "")


def _page(limit, offset):
    for v in (limit, offset):
        if isinstance(v, bool) or not isinstance(v, int) or v < 0:
            raise GrowthError(f"bad LIMIT/OFFSET {v!r}")
    return f" LIMIT {limit} OFFSET {offset}"


# --- the SQL (one UTC day each) -----------------------------------------------------------

SITE_DIMS = (("blob1", "event"), ("blob2", "path"), ("blob3", "target"),
             ("blob4", "referrer_host"), ("blob5", "utm_source"), ("blob7", "utm_campaign"),
             ("blob9", "os"), ("blob8", "country"))
RELEASE_DIMS = (("blob1", "kind"), ("blob2", "channel"), ("blob3", "version"), ("blob4", "os"),
                ("blob5", "arch"), ("blob6", "format"), ("blob7", "ua_version"),
                ("blob8", "country"))
DOWNLOAD_DIMS = (("blob9", "person"), ("blob2", "channel"), ("blob3", "version"), ("blob4", "os"),
                 ("blob5", "arch"), ("blob6", "format"), ("blob7", "ua_version"))
RELAY_DIMS = (("blob1", "event"), ("blob3", "intensity_bucket"), ("blob4", "country"),
              ("blob5", "channel"))


def _dims(dims):
    sel = ", ".join(f"{col} AS {name}" for col, name in dims)
    names = ", ".join(name for _c, name in dims)
    return sel, names


def site_rollup_sql(day, limit=PAGE, offset=0):
    sel, names = _dims(SITE_DIMS)
    return (f"SELECT {sel}, SUM(_sample_interval) AS events_count, "
            f"SUM(_sample_interval * double2) AS engaged_ms_sum FROM {dataset(SITE)} "
            f"WHERE {counted(SITE, day)} GROUP BY {names} ORDER BY {names}" + _page(limit, offset))


def site_sessions_sql(day, limit=PAGE, offset=0):
    sel, names = _dims(SITE_DIMS)
    return (f"SELECT {sel}, COUNT(DISTINCT blob12) AS unique_sessions FROM {dataset(SITE)} "
            f"WHERE {SALTED} AND {counted(SITE, day)} GROUP BY {names} ORDER BY {names}"
            + _page(limit, offset))


def store_event(target):
    """The event a store's page has in wae_site_totals_daily: no name the Worker writes has a colon."""
    return f"store:{target}"


def _total_event():
    """The event a row counts under in the day's totals: its own, but for a visit to a store."""
    sql = "blob1"
    for target in STORES:
        sql = f"if(blob1 = 'download' AND blob3 = '{target}', '{store_event(target)}', {sql})"
    return sql


def site_totals_sql(day, by_event=True, limit=PAGE, offset=0):
    if by_event:
        return (f"SELECT {_total_event()} AS event, SUM(_sample_interval) AS events_count, "
                f"SUM(_sample_interval * double2) AS engaged_ms_sum FROM {dataset(SITE)} "
                f"WHERE {counted(SITE, day)} GROUP BY event ORDER BY event" + _page(limit, offset))
    return (f"SELECT SUM(_sample_interval) AS events_count, "
            f"SUM(_sample_interval * double2) AS engaged_ms_sum FROM {dataset(SITE)} "
            f"WHERE {counted(SITE, day)}" + _page(limit, offset))


def site_total_sessions_sql(day, by_event=True, limit=PAGE, offset=0):
    if by_event:
        return (f"SELECT {_total_event()} AS event, COUNT(DISTINCT blob12) AS unique_sessions "
                f"FROM {dataset(SITE)} WHERE {SALTED} AND {counted(SITE, day)} GROUP BY event "
                f"ORDER BY event" + _page(limit, offset))
    return (f"SELECT COUNT(DISTINCT blob12) AS unique_sessions FROM {dataset(SITE)} "
            f"WHERE {SALTED} AND {counted(SITE, day)}" + _page(limit, offset))


def site_scroll_sql(day, limit=PAGE, offset=0):
    return (f"SELECT double1 AS depth, SUM(_sample_interval) AS events_count, "
            f"COUNT(DISTINCT blob12) AS unique_sessions FROM {dataset(SITE)} "
            f"WHERE blob1 = 'scroll' AND {SALTED} AND {one_day(day)} GROUP BY depth "
            f"ORDER BY depth" + _page(limit, offset))


def site_engaged_median_sql(since, until_ex):
    return (f"SELECT quantileWeighted(0.5, double2, _sample_interval) AS median_ms, "
            f"SUM(_sample_interval) AS events_count FROM {dataset(SITE)} "
            f"WHERE blob1 = 'engaged' AND {time_range(since, until_ex)}")


_VIEW = "blob1 = 'pageview'"
_INTENT = (f"((blob1 = 'download' AND blob3 IN {_in(INTENT_FILES)}) OR "
           f"(blob1 = 'copy' AND blob3 IN {_in(INTENT_COPIES)}))")
# column of wae_home_intent_daily -> the rows whose sessions it counts
INTENT_SETS = {"view_sessions": _VIEW, "intent_sessions": _INTENT,
               "either_sessions": f"({_VIEW} OR {_INTENT})"}
# How the homepage's sessions are split, each split counted afresh: one visitor can be in two
# segments of a split, so segments never add up to the whole. The Worker's own rows
# (downloads) have no viewport, only an OS.
INTENT_SPLITS = {
    "all": "'all'",
    "channel": f"if(blob6 LIKE 'paid%' OR blob6 IN {_in(PAID_MEDIUMS)}, 'channel:paid', "
               f"'channel:organic')",
    "device": "if(blob11 IN ('phone', 'tablet') OR (blob11 = 'unknown' AND "
              "blob9 IN ('ios', 'android')), 'device:mobile', 'device:desktop')",
    "os": "if(blob9 = 'mac', 'os:mac', if(blob9 = 'linux', 'os:linux', 'os:other'))",
}


def home_intent_sql(day, split, count):
    """Distinct salted sessions on the homepage on `day`, by segment of `split`, among the
    rows of one of INTENT_SETS. The three counts of a day differ in that clause alone."""
    if split not in INTENT_SPLITS or count not in INTENT_SETS:
        raise GrowthError(f"bad homepage intent count {split!r}, {count!r}")
    return (f"SELECT {INTENT_SPLITS[split]} AS segment, COUNT(DISTINCT blob12) AS sessions "
            f"FROM {dataset(SITE)} WHERE blob2 = '/' AND {SALTED} AND {counted(SITE, day)} AND "
            f"{INTENT_SETS[count]} GROUP BY segment ORDER BY segment")


def releases_rollup_sql(day, limit=PAGE, offset=0):
    sel, names = _dims(RELEASE_DIMS)
    return (f"SELECT {sel}, SUM(_sample_interval) AS events_count, "
            f"COUNT(DISTINCT blob9) AS unique_day_hashes, "
            f"SUM(_sample_interval * double1) AS bytes_sum FROM {dataset(RELEASES)} "
            f"WHERE {counted(RELEASES, day)} GROUP BY {names} ORDER BY {names}"
            + _page(limit, offset))


def downloads_sql(day, limit=PAGE, offset=0):
    """Who (a day hash) fetched which new downloads on `day`, each pair once. A new download is
    a file people install, fetched by anything but a hub, the desktop app or the mobile app updating
    itself."""
    sel, names = _dims(DOWNLOAD_DIMS)
    return (f"SELECT {sel} FROM {dataset(RELEASES)} WHERE blob1 = 'artifact_download' AND "
            f"blob6 != 'json' AND blob7 IN {_in(NON_HUB_UAS)} AND blob9 != '' AND "
            f"{counted(RELEASES, day)} GROUP BY {names} ORDER BY {names}" + _page(limit, offset))


def download_segments(r):
    """The segments of unique downloads a fetched file is in (`r`: its os, arch, format, version
    and ua_version): `all`, one per split, `client:brew` for Homebrew's cask and `tarball:<os>`
    for the CLI. An arm64/amd64 alias folds into the taxonomy's name."""
    out = ["all", f"os:{r['os']}", f"arch:{normalize_arch(r['arch'])}", f"format:{r['format']}",
           f"version:{r['version']}"]
    if r["ua_version"] == "brew":
        out.append("client:brew")
    if r["format"] == "tar.gz":
        out.append(f"tarball:{r['os']}")
    return out


def _fleet_where(col):
    return (f"blob1 IN {_in(FLEET_KINDS)} AND {col} != '' AND "
            f"blob7 NOT IN {_in(NON_FLEET_UAS + EXCLUDED_UAS)} AND "
            f"(blob2 = 'redpill' OR blob7 NOT LIKE '%-redpill%')")


def fleet_daily_sql(day, limit=PAGE, offset=0):
    return (f"SELECT blob2 AS channel, COUNT(DISTINCT blob9) AS unique_hubs "
            f"FROM {dataset(RELEASES)} WHERE {_fleet_where('blob9')} AND {one_day(day)} "
            f"GROUP BY channel ORDER BY channel" + _page(limit, offset))


def fleet_period_sql(period_kind, start, end_ex, limit=PAGE, offset=0):
    col = PERIOD_HASH.get(period_kind)
    if col is None:
        raise GrowthError(f"bad period {period_kind!r}")
    return (f"SELECT blob2 AS channel, COUNT(DISTINCT {col}) AS unique_hubs "
            f"FROM {dataset(RELEASES)} WHERE {_fleet_where(col)} AND "
            f"{time_range(start, end_ex)} GROUP BY channel ORDER BY channel"
            + _page(limit, offset))


def fleet_pairs_sql(day, limit=PAGE, offset=0):
    """The (cohort hash, channel) pairs of the Hubs that checked for an update on `day`. Nothing
    else of a row is read: the store may hold no more of a Hub than these."""
    return (f"SELECT blob13 AS cohort_hash, blob2 AS channel FROM {dataset(RELEASES)} "
            f"WHERE {_fleet_where('blob13')} AND {one_day(day)} "
            f"GROUP BY cohort_hash, channel ORDER BY cohort_hash, channel" + _page(limit, offset))


def _not_own(own):
    return f" AND blob2 NOT IN {_in(own)}" if own else ""


def relay_rollup_sql(day, limit=PAGE, offset=0, own=()):
    sel, names = _dims(RELAY_DIMS)
    return (f"SELECT {sel}, SUM(_sample_interval) AS events_count, "
            f"COUNT(DISTINCT blob2) AS unique_hubs, "
            f"SUM(_sample_interval * double2) AS active_clients_sum, "
            f"SUM(_sample_interval * double1) AS duration_ms_sum "
            f"FROM {dataset(RELAY)} WHERE {one_day(day)}{_not_own(own)} "
            f"GROUP BY {names} ORDER BY {names}" + _page(limit, offset))


def relay_pairs_sql(day, limit=PAGE, offset=0, own=()):
    """The (hub, channel) pairs active on `day`, on a counted channel: a tunnel opened, a
    heartbeat, or a disconnect with unreported traffic from a session begun that day."""
    began = "toUnixTimestamp(timestamp) - double1 / 1000"
    return (f"SELECT blob2 AS hub, blob5 AS channel FROM {dataset(RELAY)} "
            f"WHERE (blob1 IN {_in(RELAY_ACTIVE_EVENTS)} OR (blob1 = 'hub_offline' AND "
            f"blob3 IN {_in(RELAY_BUSY)} AND "
            f"{began} >= toUnixTimestamp(toDateTime('{_day(day)} 00:00:00')))) AND "
            f"blob2 != '' AND blob5 NOT IN {_in(RELAY_IGNORED_CHANNELS)} AND "
            f"{one_day(day)}{_not_own(own)} "
            f"GROUP BY hub, channel ORDER BY hub, channel" + _page(limit, offset))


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
            if _MISSING_RE.search(r.text(2000)):
                raise DatasetMissing(f"{what}: dataset does not exist yet")
            raise self.ctx.fail(what, r)
        out = r.json(what)
        if not isinstance(out, dict) or not isinstance(out.get("data"), list):
            raise GrowthError(f"{what}: answer has no data list")
        return [r for r in out["data"] if isinstance(r, dict)]


def paged(client, build):
    """Every row of a paged query: (rows, truncated). `build(limit, offset)` gives the SQL."""
    rows = []
    for page in range(MAX_PAGES):
        got = client.query(build(PAGE, page * PAGE))
        rows += got
        if len(got) < PAGE:
            return rows, False
    return rows, True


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
    """(account, token, token source) or raise NotConfigured."""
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


def _s(v):
    return "" if v is None else str(v)[:200]


def _key(r, names):
    return tuple(_s(r.get(n)) for n in names)


def _sync_site(conn, client, span, floor, now_iso):
    names = [n for _c, n in SITE_DIMS]
    truncated = []
    for d in span:
        rows, t1 = paged(client, lambda lim, off: site_rollup_sql(d, lim, off))
        sess, t2 = paged(client, lambda lim, off: site_sessions_sql(d, lim, off))
        tot, t3 = paged(client, lambda lim, off: site_totals_sql(d, True, lim, off))
        tot_sess, _ = paged(client, lambda lim, off: site_total_sessions_sql(d, True, lim, off))
        alls, _ = paged(client, lambda lim, off: site_totals_sql(d, False, lim, off))
        all_sess, _ = paged(client, lambda lim, off: site_total_sessions_sql(d, False, lim, off))
        scroll, _ = paged(client, lambda lim, off: site_scroll_sql(d, lim, off))
        if t1 or t2 or t3:
            truncated.append(d)
            continue
        by_key = {_key(r, names): int(num(r.get("unique_sessions"))) for r in sess}
        db.replace_day(conn, "wae_site_daily", d, [
            dict(zip(names, _key(r, names)), events_count=num(r.get("events_count")),
                 unique_sessions=by_key.get(_key(r, names), 0),
                 engaged_ms_sum=num(r.get("engaged_ms_sum"))) for r in rows])
        ev_sess = {_s(r.get("event")): int(num(r.get("unique_sessions"))) for r in tot_sess}
        out = [{"event": _s(r.get("event")), "events_count": num(r.get("events_count")),
                "unique_sessions": ev_sess.get(_s(r.get("event")), 0),
                "engaged_ms_sum": num(r.get("engaged_ms_sum"))} for r in tot]
        n_all = sum(num(r.get("events_count")) for r in alls)
        if n_all:
            out.append({"event": "*", "events_count": n_all,
                        "unique_sessions": sum(int(num(r.get("unique_sessions")))
                                               for r in all_sess),
                        "engaged_ms_sum": sum(num(r.get("engaged_ms_sum")) for r in alls)})
        db.replace_day(conn, "wae_site_totals_daily", d, out)
        db.replace_day(conn, "wae_site_scroll_daily", d, [{
            "depth": int(num(r.get("depth"))), "events_count": num(r.get("events_count")),
            "unique_sessions": int(num(r.get("unique_sessions")))} for r in scroll])
    return {"days": len(span) - len(truncated), "truncated_days": truncated}


def _sync_home_intent(conn, client, span, floor, now_iso):
    """Count each day's homepage download intent. A day the site rollup holds nothing for
    gets no row: not known, rather than 0. The span ends today, which is not over yet."""
    n = 0
    for d in span:
        rows = {}
        if conn.execute("SELECT 1 FROM wae_site_totals_daily WHERE day = ?", (d,)).fetchone():
            rows["all"] = {}
            for split in INTENT_SPLITS:
                for count in INTENT_SETS:
                    for r in client.query(home_intent_sql(d, split, count)):
                        rows.setdefault(_s(r.get("segment")), {})[count] = int(
                            num(r.get("sessions")))
            n += 1
        db.replace_day(conn, "wae_home_intent_daily", d, [
            dict(dict.fromkeys(INTENT_SETS, 0), **counts, segment=segment,
                 complete=int(d < span[-1])) for segment, counts in rows.items()])
    return {"days": n, "truncated_days": []}


def _replace_fleet_period(conn, kind, key, rows, start, end, now_iso):
    """Swap one fleet period's rows (a channel each) for freshly counted ones."""
    conn.execute("DELETE FROM wae_releases_fleet_periods WHERE period_kind = ? AND "
                 "period_key = ?", (kind, key))
    for r in rows:
        db.upsert(conn, "wae_releases_fleet_periods", {
            "period_kind": kind, "period_key": key, "channel": _s(r.get("channel")),
            "unique_hubs": int(num(r.get("unique_hubs"))), "period_start": start,
            "period_end": end, "updated_at": now_iso})


def _sync_releases(conn, client, span, floor, now_iso):
    names = [n for _c, n in RELEASE_DIMS]
    truncated = []
    for d in span:
        rows, t = paged(client, lambda lim, off: releases_rollup_sql(d, lim, off))
        fleet, _ = paged(client, lambda lim, off: fleet_daily_sql(d, lim, off))
        if t:
            truncated.append(d)
            continue
        db.replace_day(conn, "wae_releases_daily", d, [
            dict(zip(names, _key(r, names)), events_count=num(r.get("events_count")),
                 unique_day_hashes=int(num(r.get("unique_day_hashes"))),
                 bytes_sum=num(r.get("bytes_sum"))) for r in rows])
        _replace_fleet_period(conn, "day", d, fleet, d, d, now_iso)
    periods = 0
    for kind, bounds in (("week", _week_bounds), ("month", _month_bounds)):
        seen = set()
        for d in span:
            key, ps, pe = bounds(_dt.date.fromisoformat(d))
            if ps < floor:
                continue  # a period reaching past the safe window would be partly counted
            whole = (kind, key, pe.isoformat(), (pe - _dt.timedelta(days=1)).isoformat())
            to_date = (TO_DATE[kind], d, _next(d), d)
            for pk, pkey, end_ex, last in (() if key in seen else (whole,)) + (
                    () if d in truncated else (to_date,)):
                rows, _ = paged(client, lambda lim, off: fleet_period_sql(
                    kind, ps.isoformat(), end_ex, lim, off))
                _replace_fleet_period(conn, pk, pkey, rows, ps.isoformat(), last, now_iso)
                periods += len(rows)
            seen.add(key)
    return {"days": len(span) - len(truncated), "truncated_days": truncated,
            "fleet_periods": periods}


def _sync_fleet(conn, client, span, floor, now_iso):
    """Replace each day's Hubs (each once, under db.pick_channel of the channels it checked that
    day), then rebuild their cohorts. sync_rollups purges what is over 12 months old."""
    truncated, n = [], 0
    for d in span:
        rows, t = paged(client, lambda lim, off: fleet_pairs_sql(d, lim, off))
        if t:
            truncated.append(d)
            continue
        hubs = db.collapse_hubs((_s(r.get("cohort_hash")), _s(r.get("channel"))) for r in rows)
        db.replace_fleet_day(conn, d, hubs.items())
        n += len(hubs)
    db.recompute_fleet_cohorts(conn)
    return {"days": len(span) - len(truncated), "truncated_days": truncated, "fleet_pairs": n}


def _sync_downloads(conn, client, span, floor, now_iso):
    """Count each day's unique downloads, by channel and segment. A day the releases rollup
    holds nothing for gets no row: not counted, rather than 0."""
    names = [n for _c, n in DOWNLOAD_DIMS]
    n, truncated = 0, []
    for d in span:
        people = {}
        if conn.execute("SELECT 1 FROM wae_releases_daily WHERE day = ?", (d,)).fetchone():
            rows, t = paged(client, lambda lim, off: downloads_sql(d, lim, off))
            if t:
                truncated.append(d)
                continue
            people[db.EVERY_CHANNEL, "all"] = set()
            for r in rows:
                r = dict(zip(names, _key(r, names)))
                for segment in download_segments(r):
                    for channel in (r["channel"], db.EVERY_CHANNEL):
                        people.setdefault((channel, segment), set()).add(r["person"])
            n += 1
        db.replace_day(conn, "wae_downloads_daily", d, [
            {"channel": channel, "segment": segment, "unique_downloads": len(who)}
            for (channel, segment), who in people.items()])
    return {"days": n, "truncated_days": truncated}


def _sync_relay(conn, client, span, floor, now_iso):
    """Re-roll each day's relay events and replace its active hubs (each hub once, under
    db.pick_channel of the channels it reported that day); then rebuild every hub's
    cohort (first active day, channel) from the stored active days, so a hub that no
    longer qualifies on any day leaves relay_cohorts too."""
    names = [n for _c, n in RELAY_DIMS]
    truncated, pairs_n, own = [], 0, db.own_hubs(conn)
    for d in span:
        rows, t1 = paged(client, lambda lim, off: relay_rollup_sql(d, lim, off, own))
        hubs, t2 = paged(client, lambda lim, off: relay_pairs_sql(d, lim, off, own))
        if t1 or t2:
            truncated.append(d)
            continue
        out = []
        for r in rows:
            n = num(r.get("events_count"))
            out.append(dict(zip(names, _key(r, names)), events_count=n,
                            unique_hubs=int(num(r.get("unique_hubs"))),
                            avg_active_clients=num(r.get("active_clients_sum")) / n if n else 0.0,
                            avg_duration_ms=num(r.get("duration_ms_sum")) / n if n else 0.0))
        db.replace_day(conn, "wae_relay_daily", d, out)
        active = db.collapse_hubs((_s(r.get("hub")), _s(r.get("channel")))
                                  for r in hubs if r.get("hub"))
        db.replace_relay_day(conn, d, sorted(active.items()))
        pairs_n += len(active)
    db.recompute_relay_cohorts(conn)
    return {"days": len(span) - len(truncated), "truncated_days": truncated,
            "relay_pairs": pairs_n}


def sync_rollups(conn, client, today, days=3, now_iso=None):
    """Re-roll up the last `days` UTC days (today included) of all three datasets, with the
    homepage download intent counted from the site's and the unique downloads from the
    releases'.

    Days are clamped to WAE_SAFE_DAYS, so a day WAE may have partly dropped is never
    rewritten and archived history survives. Each step runs in its own savepoint: a
    dataset WAE does not have yet is skipped, a failing one is rolled back alone, a
    truncated day is left as stored. Raises PartialFailure (with the per-dataset status)
    when anything failed or was truncated, NotConfigured when no dataset exists yet.

    Hubs not seen for 12 months are purged last, whatever became of the datasets.
    """
    check_days(days)
    floor = today - _dt.timedelta(days=WAE_SAFE_DAYS - 1)
    start = max(today - _dt.timedelta(days=days - 1), floor)
    span = db.day_list(start, today)
    now_iso = now_iso or today.isoformat()
    status, problems = {"since": start.isoformat(), "until": today.isoformat()}, []
    for name, fn in (("site", _sync_site), ("home_intent", _sync_home_intent),
                     ("releases", _sync_releases), ("fleet", _sync_fleet),
                     ("downloads", _sync_downloads),
                     ("relay", _sync_relay)):
        sp = f"wae_{name}"
        conn.execute(f"SAVEPOINT {sp}")
        try:
            res = fn(conn, client, span, floor, now_iso)
            conn.execute(f"RELEASE {sp}")
            if res["truncated_days"]:
                problems.append(f"{name}: {len(res['truncated_days'])} day(s) over "
                                f"{PAGE * MAX_PAGES} rows left as stored")
            status[name] = dict(res, status="partial" if res["truncated_days"] else "ok")
        except DatasetMissing:
            conn.execute(f"ROLLBACK TO {sp}")
            conn.execute(f"RELEASE {sp}")
            status[name] = {"status": "skipped", "reason": "dataset does not exist yet"}
        except Exception as e:  # noqa: BLE001 - one dataset must not sink the others
            conn.execute(f"ROLLBACK TO {sp}")
            conn.execute(f"RELEASE {sp}")
            msg = str(e) if isinstance(e, GrowthError) else type(e).__name__
            status[name] = {"status": "error", "error": msg}
            problems.append(f"{name}: {msg}")
    status["fleet"]["purged"] = db.purge_stale_fleet_cohorts(conn, today)
    if all(status[n]["status"] == "skipped" for n in ("site", "releases", "relay")):
        raise NotConfigured("no WAE dataset exists yet")
    if problems:
        raise PartialFailure("WAE " + "; ".join(problems), status)
    return status


def engaged_median_ms(client, since, until_ex):
    rows = client.query(site_engaged_median_sql(since, until_ex))
    if not rows or not num(rows[0].get("events_count")):
        return None
    return num(rows[0].get("median_ms"))
