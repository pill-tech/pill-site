"""growth.py subcommands. Run `growth.py --help` for usage."""
import argparse
import datetime as _dt
import json
import os
import secrets
import sqlite3
import sys

from . import aeo, db, investor, r2, report, sources, stores, wae
from .net import Ctx, GrowthError, NotConfigured, PartialFailure, parse_day, redact

# `stores` is the file import-stores reads; the three stores that can be asked have their own.
SOURCE_NAMES = ("github", "homebrew", "gsc", "bing", "app_store", "google_play", "fdroid", "stores",
                "x", "wae")
ALIASES = {"all": SOURCE_NAMES, "search": ("gsc", "bing"), "wae_cohorts": ("wae",),
           "apps": ("app_store", "google_play", "fdroid", "stores")}
BUNDLE_LOOKBACK = 14        # GitHub traffic keeps 14 days: every bundle covers them
SECRET_ENVS = ("GITHUB_TOKEN", "GH_TOKEN", "PILL_GROWTH_GITHUB_TOKEN", "CLOUDFLARE_API_TOKEN",
               "PILL_GROWTH_CF_TOKEN", "GSC_ACCESS_TOKEN", "GSC_CLIENT_SECRET",
               "GSC_REFRESH_TOKEN", "BING_WEBMASTER_API_KEY", "R2_GROWTH_ACCESS_KEY_ID",
               "R2_GROWTH_SECRET_ACCESS_KEY") + tuple(
                   var for var, _service, _account in stores.ASC_NAMES + stores.PLAY_NAMES)


def parse_sources(text):
    out = []
    for part in (text or "all").split(","):
        part = part.strip()
        names = ALIASES.get(part, (part,))
        for n in names:
            if n not in SOURCE_NAMES:
                raise GrowthError(f"unknown source {part!r}; use all or "
                                  f"{','.join(SOURCE_NAMES + ('search', 'apps', 'wae_cohorts'))}")
            if n not in out:
                out.append(n)
    return out


def _env_secrets(ctx):
    return [v.strip() for k in SECRET_ENVS for v in [ctx.env.get(k)] if v and v.strip()]


def _say(ctx, msg):
    print(redact(msg, ctx.secrets + _env_secrets(ctx)), file=sys.stderr)


def _path(ctx, a):
    return os.path.expanduser(a.db) if a.db else db.default_path(ctx.env)


def _oldest(obj):
    """Earliest `oldest_day` anywhere in a nested summary."""
    found = []
    if isinstance(obj, dict):
        for k, v in obj.items():
            if k == "oldest_day" and isinstance(v, str):
                found.append(v)
            else:
                found += [x for x in [_oldest(v)] if x]
    return min(found) if found else None


# --- snapshot -------------------------------------------------------------------------

def _err(e):
    """What to record for a failure: our own messages, else only the exception's type."""
    if isinstance(e, (GrowthError, sqlite3.Error)):
        return str(e)
    return type(e).__name__


def cmd_snapshot(ctx, a):
    names = parse_sources(a.sources)
    repos = sources.parse_repos(a.repos or ctx.getenv("PILL_GROWTH_REPOS")
                                or ",".join(sources.DEFAULT_REPOS))
    casks = sources.parse_casks(a.casks or ctx.getenv("PILL_GROWTH_CASKS")
                                or ",".join(sources.DEFAULT_CASKS))
    wae.check_days(a.wae_days)
    if a.wae_days > wae.WAE_RETENTION_DAYS:
        raise GrowthError(f"--wae-days is at most {wae.WAE_RETENTION_DAYS} (WAE retention)")
    path = _path(ctx, a)
    if a.dry_run:
        return _snapshot(ctx, a, names, repos, casks, path)
    with db.write_lock(path):
        return _snapshot(ctx, a, names, repos, casks, path)


def _run_id(now):
    return f"{now:%Y%m%dT%H%M%SZ}-{secrets.token_hex(3)}"


def _snapshot(ctx, a, names, repos, casks, path):
    conn = db.open_memory_copy(path) if a.dry_run else db.open_db(path)
    today = ctx.today()
    now = ctx.now().astimezone(_dt.timezone.utc)
    run_id = _run_id(now)
    db.start_run(conn, run_id, now.isoformat())
    runners = {
        "github": lambda: sources.pull_github(ctx, conn, today, repos),
        "homebrew": lambda: sources.pull_homebrew(ctx, conn, today, casks),
        "gsc": lambda: sources.pull_gsc(ctx, conn, today, a.gsc_days),
        "bing": lambda: sources.pull_bing(ctx, conn, today),
        "app_store": lambda: stores.pull_app_store(ctx, conn, today, a.store_days),
        "google_play": lambda: stores.pull_google_play(ctx, conn, today, a.store_days),
        "fdroid": lambda: stores.pull_fdroid(ctx, conn, today, a.store_days),
        "stores": lambda: sources.pull_stores(ctx, conn, today),
        "x": lambda: sources.pull_x(ctx, conn),
        "wae": lambda: wae.sync_rollups(conn, wae.from_env(ctx), today, a.wae_days,
                                        now.isoformat()),
    }
    results = {}
    for name in names:
        conn.execute("SAVEPOINT src")
        try:
            out = runners[name]()
            conn.execute("RELEASE src")
            conn.commit()
            results[name] = {"status": "ok", "summary": out}
        except PartialFailure as e:
            conn.execute("RELEASE src")      # keep what succeeded
            conn.commit()
            results[name] = {"status": "error", "error": str(e), "summary": e.summary}
        except NotConfigured as e:
            conn.execute("ROLLBACK TO src")
            conn.execute("RELEASE src")
            results[name] = {"status": "skipped", "reason": str(e)}
        except Exception as e:  # noqa: BLE001 - one source must never sink the run
            conn.execute("ROLLBACK TO src")
            conn.execute("RELEASE src")
            results[name] = {"status": "error", "error": _err(e)}

    # After an archive-and-reset, a source's lookback must not bring pruned days back.
    with conn:
        pruned = {k: v for k, v in db.enforce_reset(conn).items() if v}
    reset_day = db.reset_before(conn)
    # Nor is a Hub's hash kept over 12 months, whether or not Cloudflare answered this time.
    try:
        with conn:
            db.purge_stale_fleet_cohorts(conn, today)
        if not a.dry_run:
            db.purge_kept_copies(path, today)
    except (GrowthError, sqlite3.Error) as e:
        results["fleet_purge"] = {"status": "error", "error": _err(e)}

    lookback = max(BUNDLE_LOOKBACK, a.gsc_days, min(a.wae_days, wae.WAE_SAFE_DAYS) - 1)
    since = (today - _dt.timedelta(days=lookback)).isoformat()
    oldest = _oldest(results)
    if oldest and oldest < since:
        since = oldest
    if a.dry_run:
        results["r2_archive"] = {"status": "skipped", "reason": "dry run"}
    elif a.no_r2:
        results["r2_archive"] = {"status": "skipped", "reason": "--no-r2"}
    else:
        try:
            results["r2_archive"] = {"status": "ok",
                                     "summary": r2.archive_run(ctx, conn, today, since, run_id)}
        except NotConfigured as e:
            results["r2_archive"] = {"status": "skipped", "reason": str(e)}
        except Exception as e:  # noqa: BLE001
            results["r2_archive"] = {"status": "error", "error": _err(e)}

    ok = [k for k, v in results.items() if v["status"] == "ok"]
    skipped = {k: v["reason"] for k, v in results.items() if v["status"] == "skipped"}
    errors = {k: v["error"] for k, v in results.items() if v["status"] == "error"}
    db.finish_run(conn, run_id, ctx.now().astimezone(_dt.timezone.utc).isoformat(), ok,
                  skipped, errors)
    conn.close()
    out = {"run_id": run_id, "day": today.isoformat(), "db": ":memory: (dry run)"
           if a.dry_run else path, "sources": results}
    if pruned:
        out["reset"] = {"before": reset_day, "deleted": pruned}
    text = (json.dumps(out, indent=2, sort_keys=True) if a.json else "\n".join(
        [f"snapshot {run_id} ({today.isoformat()})" + (" [dry run]" if a.dry_run else "")] +
        [f"  {k:<11} {v['status']:<8} " + (v.get("reason") or v.get("error") or
                                            json.dumps(v.get("summary"), sort_keys=True)[:160])
         for k, v in results.items()]))
    print(redact(text, ctx.secrets + _env_secrets(ctx)))
    return 1 if errors else 0


def _cohort_start(ctx):
    v = ctx.getenv("PILL_GROWTH_COHORT_START")
    return parse_day(v.strip(), "PILL_GROWTH_COHORT_START") if v else None


def _since(ctx):
    """PILL_GROWTH_SINCE (the launch day): reports start no earlier."""
    return report.since_from_env(ctx.env)


# --- report --------------------------------------------------------------------------

def cmd_report(ctx, a):
    since = _since(ctx)
    path = _path(ctx, a)
    conn = db.open_memory_copy(path)
    today = ctx.today()
    start = today - _dt.timedelta(days=a.days - 1)
    live = {"wae": "off (--no-wae)"} if a.no_wae else None
    if live is None:
        try:
            client = wae.from_env(ctx)
            try:
                wae.sync_rollups(conn, client, today, min(a.wae_days, a.days))
                live = {"wae": "live"}
            except PartialFailure as e:
                live = {"wae": "partly live"}
                _say(ctx, f"growth report: {e}; those parts use stored rollups")
            first = max(start, today - _dt.timedelta(days=wae.WAE_SAFE_DAYS - 1))
            floor = report.effective_since(conn, since)  # launch day or reset cutoff
            if floor and floor > first:
                first = floor
            live["engaged_median_ms"] = wae.engaged_median_ms(
                client, first.isoformat(), (today + _dt.timedelta(days=1)).isoformat())
        except NotConfigured as e:
            live = {"wae": "not configured"}
            _say(ctx, f"growth report: WAE not configured ({e}); using stored rollups")
        except GrowthError as e:
            live = {"wae": "error"}
            _say(ctx, f"growth report: live WAE failed ({e}); using stored rollups")
    # A live re-roll may reach back before an archive-and-reset cutoff: keep it out here too.
    db.enforce_reset(conn)
    m = report.build(conn, today, a.days, a.scope, live, cohort_start=_cohort_start(ctx),
                     since=since)
    print(report.render_json(m) if a.format == "json" else report.render_md(m), end="")
    return 0


# --- AEO report ----------------------------------------------------------------------------

def cmd_aeo_report(ctx, a):
    if bool(a.urls) != bool(a.since):
        raise GrowthError("an experiment check-in needs both --urls and --since")
    conn = db.open_memory_copy(_path(ctx, a))
    if a.urls:
        m = aeo.experiment(conn, ctx.today(), aeo.parse_urls(a.urls), parse_day(a.since, "--since"),
                           a.days, a.lag_days, since=_since(ctx))
    else:
        m = aeo.build(conn, ctx.today(), a.days, a.lag_days, a.min_ai_impressions,
                      since=_since(ctx))
    print(aeo.render_json(m) if a.format == "json" else aeo.render_md(m), end="")
    return 0


# --- homepage download intent (EXP-01) -----------------------------------------------------

def cmd_intent_report(ctx, a):
    conn = db.open_memory_copy(_path(ctx, a))
    length = _dt.timedelta(days=a.days - 1)
    m = report.intent_lift(conn, *((first, first + length) for first in (
        parse_day(a.baseline, "--baseline"), parse_day(a.test, "--test"))))
    print(report.render_json(m) if a.format == "json" else report.intent_lift_md(m), end="")
    return 0


# --- investor report ---------------------------------------------------------------------

def cmd_investor(ctx, a):
    start, end = parse_day(a.from_, "--from"), parse_day(a.to, "--to")
    if (end - start).days > 366:
        raise GrowthError("an investor period is at most 366 days")
    conn = db.open_memory_copy(_path(ctx, a))
    data = investor.build(conn, start, end, a.scope, a.title, a.note,
                          cohort_start=_cohort_start(ctx), since=_since(ctx))
    text = investor.render(data, a.format, ctx.secrets + _env_secrets(ctx))
    if a.out:
        out = os.path.expanduser(a.out)
        tmp = out + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            f.write(text)
        os.replace(tmp, out)
        print(f"wrote {out} ({a.format}, scope {a.scope}, {len(text.encode())} bytes)")
    else:
        sys.stdout.write(text)
    return 0


# --- read in the browser: the X account, the app stores' consoles ---------------------------

def _import(ctx, a, source, parse, store):
    """Store a snapshot file and a run of `source`, both or neither. The next snapshot archives
    it to R2."""
    if a.file == "-":
        text = sys.stdin.read()
    else:
        with open(os.path.expanduser(a.file), encoding="utf-8") as f:
            text = f.read()
    now = ctx.now().astimezone(_dt.timezone.utc)
    rows = parse(text, now)
    path = _path(ctx, a)
    with db.write_lock(path):
        conn = db.open_db(path)
        try:
            with conn:
                out = store(conn, rows)
                db.record_run(conn, _run_id(now), now.isoformat(), [source])
        finally:
            conn.close()
    print(json.dumps(out, indent=2, sort_keys=True))
    return 0


def cmd_import_x(ctx, a):
    """An X snapshot: sources.parse_x says what it holds."""
    return _import(ctx, a, "x", sources.parse_x, sources.store_x)


def cmd_import_stores(ctx, a):
    """A snapshot of the app stores' figures: sources.parse_stores says what it holds."""
    return _import(ctx, a, "stores", sources.parse_stores, sources.store_stores)


def cmd_own_hubs(ctx, a):
    """List our own hubs that report as a release, after any --add and --remove. They count
    nowhere (db.own_hubs)."""
    path = _path(ctx, a)
    if not os.path.exists(path):
        raise GrowthError(f"no database at {path}; run `growth.py snapshot` first")
    with db.write_lock(path):
        conn = db.open_db(path)
        try:
            out = {"own_hubs": db.own_hubs(conn)}
            if a.add or a.remove:
                with conn:
                    out["active_days_dropped"] = db.set_own_hubs(
                        conn, set(out["own_hubs"]) - set(a.remove) | set(a.add))
                out["own_hubs"] = db.own_hubs(conn)
        finally:
            conn.close()
    print(json.dumps(out, indent=2, sort_keys=True))
    return 0


# --- check-config ------------------------------------------------------------------------

def cmd_check_config(ctx, a):
    checks = {}

    def probe(name, fn, optional=False):
        try:
            checks[name] = {"status": "ready", "detail": fn()}
        except NotConfigured as e:
            checks[name] = {"status": "optional" if optional else "pending", "detail": str(e)}
        except GrowthError as e:
            checks[name] = {"status": "invalid", "detail": str(e)}

    probe("github", lambda: "token from " + sources.github_token(ctx)[1])
    casks = ctx.getenv("PILL_GROWTH_CASKS") or ",".join(sources.DEFAULT_CASKS)
    probe("homebrew", lambda: f"public API, casks {','.join(sources.parse_casks(casks))}")
    probe("gsc", lambda: "{} via {}".format(*sources.gsc_config(ctx)))
    probe("bing", lambda: "site {0}, key from {2}".format(*sources.bing_config(ctx)))
    probe("app_store", lambda: "Sales and Trends, key from {}".format(
        stores.app_store_config(ctx)[1]))
    probe("google_play", lambda: "bulk reports, key from {}".format(
        stores.google_play_config(ctx)[1]), optional=True)
    probe("fdroid", lambda: "Cloudflare analytics of {}, token from {}".format(
        stores.FDROID_HOST, stores.fdroid_config(ctx, refresh=False)[1]))
    probe("stores", lambda: "snapshot file " + ("present" if os.path.isfile(
        sources.stores_config(ctx)) else "missing"), optional=True)
    probe("x", lambda: "snapshot file " + ("present" if os.path.isfile(
        sources.x_config(ctx)) else "missing"), optional=True)
    probe("wae", lambda: "account set, token from {}".format(wae.config(ctx, refresh=False)[2]))
    probe("r2_archive", lambda: "bucket {}, credentials from {}".format(
        *(lambda c: (c.bucket, c.source))(r2.config(ctx))))
    path = _path(ctx, a)
    checks["db"] = {"status": "ready" if os.path.exists(path) else "pending",
                    "detail": path if os.path.exists(path) else f"{path} (made on first snapshot)"}
    if a.json:
        text = json.dumps(checks, indent=2, sort_keys=True)
    else:
        text = "\n".join(f"  {k:<11} {v['status']:<8} {v['detail']}" for k, v in checks.items())
    print(redact(text, ctx.secrets + _env_secrets(ctx)))
    return 0


# --- R2 ------------------------------------------------------------------------------

def cmd_sync_to_r2(ctx, a):
    path = _path(ctx, a)
    if not os.path.exists(path):
        raise GrowthError(f"no database at {path}; run `growth.py snapshot` first")
    with db.write_lock(path):
        conn = db.open_db(path)
        try:
            today = ctx.today()
            since = (today - _dt.timedelta(days=a.since_days)).isoformat()
            out = r2.archive_run(ctx, conn, today, since, "sync-to-r2")
        finally:
            conn.close()
    print(json.dumps(out, indent=2, sort_keys=True))
    return 0


MAX_RESET_AHEAD_DAYS = 1   # --before may be at most tomorrow (UTC) without --force


def cmd_archive_and_reset(ctx, a):
    """Archive the whole store to R2, then delete every row dated before --before.

    For the public launch: pre-launch testing (dev builds, benchmark hubs, previews) is
    kept in R2 as v1/sqlite/pre-launch-<UTC stamp>.sqlite3.gz and the store starts clean.
    The cutoff is remembered: later snapshots, restores and rebuilds keep those days out.
    A --before later than tomorrow (UTC) is refused without --force: it would prune the
    whole store, and every snapshot after it. --clear forgets the cutoff (here and in the
    R2 manifest); the pruned rows come back only from the pre-launch archive.
    """
    if bool(a.before) == bool(a.clear):
        raise GrowthError("give either --before YYYY-MM-DD or --clear")
    path = _path(ctx, a)
    if not os.path.exists(path):
        raise GrowthError(f"no database at {path}; run `growth.py snapshot` first")
    if a.clear:
        return _clear_reset(ctx, a, path)
    before_day = parse_day(a.before, "--before")
    latest = ctx.today() + _dt.timedelta(days=MAX_RESET_AHEAD_DAYS)
    if before_day > latest and not a.force:
        raise GrowthError(f"--before {before_day.isoformat()} is after tomorrow (UTC, "
                          f"{latest.isoformat()}): it would delete days not yet collected and "
                          f"every snapshot until then. Pass --force if that is meant.")
    before = before_day.isoformat()
    if a.dry_run:
        conn = db.open_memory_copy(path)
        try:
            deleted = db.prune_before(conn, before)
        finally:
            conn.close()
        out = {"before": before, "dry_run": True, "archive": "skipped (dry run)",
               "would_delete": deleted}
        print(json.dumps(out, indent=2, sort_keys=True))
        return 0
    code, refreshed = 0, "skipped (--no-r2)"
    with db.write_lock(path):
        conn = db.open_db(path)
        try:
            if a.no_r2:
                archive = "skipped (--no-r2)"
            else:
                # Upload first: nothing is deleted unless the full copy is safely in R2.
                archive = r2.archive_pre_launch(ctx, conn, before)
            with conn:
                deleted = db.prune_before(conn, before)
            conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
            if not a.no_r2:
                # growth-latest still holds the unpruned store until the next snapshot.
                try:
                    refreshed = r2.refresh_latest(ctx, conn)
                except GrowthError as e:
                    code, refreshed = 1, {"status": "error", "error": str(e),
                                          "next": "the next snapshot uploads it"}
        finally:
            conn.close()
    out = {"before": before, "dry_run": False, "archive": archive, "deleted": deleted,
           "latest": refreshed}
    print(redact(json.dumps(out, indent=2, sort_keys=True), ctx.secrets + _env_secrets(ctx)))
    return code


def _clear_reset(ctx, a, path):
    conn = db.open_memory_copy(path) if a.dry_run else None
    if conn is not None:
        try:
            was = db.reset_before(conn)
        finally:
            conn.close()
        print(json.dumps({"clear": True, "dry_run": True, "reset_before": was,
                          "manifest": "skipped (dry run)"}, indent=2, sort_keys=True))
        return 0
    with db.write_lock(path):
        # The manifest first: if R2 fails, nothing has changed here and a rerun is safe.
        manifest = "skipped (--no-r2)" if a.no_r2 else {"reset_before": r2.clear_reset(ctx)}
        conn = db.open_db(path)
        try:
            with conn:
                was = db.clear_reset(conn)
        finally:
            conn.close()
    print(json.dumps({"clear": True, "dry_run": False, "reset_before": was,
                      "manifest": manifest}, indent=2, sort_keys=True))
    return 0


def cmd_sync_from_r2(ctx, a):
    print(json.dumps(r2.sync_from_r2(ctx, _path(ctx, a)), indent=2, sort_keys=True))
    return 0


def cmd_rebuild_from_r2(ctx, a):
    print(json.dumps(r2.rebuild_from_r2(ctx, _path(ctx, a)), indent=2, sort_keys=True))
    return 0


# --- argument parsing ----------------------------------------------------------------

def _whole(low, high):
    def parse(v):
        try:
            n = int(v)
        except ValueError:
            raise argparse.ArgumentTypeError("must be an integer")
        if not low <= n <= high:
            raise argparse.ArgumentTypeError(f"must be {low}..{high}")
        return n
    return parse


_days = _whole(1, 365)


def parser():
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--db", metavar="PATH",
                        help="SQLite store (default $PILL_GROWTH_DB or "
                             "~/.local/state/pill-growth/growth.sqlite3)")
    ap = argparse.ArgumentParser(prog="growth.py",
                                 description="pill.dev growth snapshots and reports")
    sub = ap.add_subparsers(dest="cmd", required=True)

    s = sub.add_parser("snapshot", parents=[common], help="pull every source into the store")
    s.add_argument("--repos", help="comma-separated owner/name (default $PILL_GROWTH_REPOS or "
                                   + ",".join(sources.DEFAULT_REPOS) + ")")
    s.add_argument("--casks", help="comma-separated Homebrew casks (default $PILL_GROWTH_CASKS)")
    s.add_argument("--sources", default="all",
                   help="all, or a comma list of github,homebrew,search,gsc,bing,apps,app_store,"
                        "google_play,fdroid,stores,x,wae,wae_cohorts")
    s.add_argument("--wae-days", type=_days, default=3,
                   help="UTC days of WAE to re-roll up, today included (1..90, default 3)")
    s.add_argument("--gsc-days", type=_whole(1, sources.GSC_MAX_DAYS), metavar="N",
                   default=sources.GSC_LOOKBACK,
                   help=f"days of Search Console to re-read (1..{sources.GSC_MAX_DAYS}, default "
                        f"{sources.GSC_LOOKBACK}); generative AI data starts "
                        f"{sources.GSC_AI_SINCE.isoformat()}")
    s.add_argument("--store-days", type=_whole(1, stores.MAX_DAYS), metavar="N",
                   default=stores.LOOKBACK,
                   help=f"days of the app stores to re-read (1..{stores.MAX_DAYS}, default "
                        f"{stores.LOOKBACK}; F-Droid at most {stores.FDROID_MAX_DAYS})")
    s.add_argument("--dry-run", action="store_true",
                   help="pull and compute in memory; write nothing to disk or R2")
    s.add_argument("--no-r2", action="store_true", help="skip the R2 archive upload")
    s.add_argument("--json", action="store_true")
    s.set_defaults(fn=cmd_snapshot)

    x = sub.add_parser("import-x", parents=[common],
                       help="store a snapshot of the X account, read in the signed-in browser")
    x.add_argument("--file", required=True, metavar="PATH", help="its JSON, or - for stdin")
    x.set_defaults(fn=cmd_import_x)

    y = sub.add_parser("import-stores", parents=[common],
                       help="store figures of the app stores (" + ", ".join(sources.STORES) +
                            "), read in their signed-in consoles")
    y.add_argument("--file", required=True, metavar="PATH", help="their JSON, or - for stdin")
    y.set_defaults(fn=cmd_import_stores)

    w = sub.add_parser("own-hubs", parents=[common],
                       help="list or change our own hubs that report as a release (QA builds) "
                            "and must not count; then roll up the days they ran again "
                            "(snapshot --sources wae --wae-days N)")
    w.add_argument("--add", nargs="+", default=[], metavar="HASH", help="cohort hashes")
    w.add_argument("--remove", nargs="+", default=[], metavar="HASH")
    w.set_defaults(fn=cmd_own_hubs)

    r = sub.add_parser("report", parents=[common], help="founder growth funnel")
    r.add_argument("--days", type=_days, default=7, help="window in days (7, 30, 90...)")
    r.add_argument("--format", choices=("md", "json"), default="md")
    r.add_argument("--scope", choices=report.SCOPES, default="all")
    r.add_argument("--no-wae", action="store_true", help="stored rollups only, no live WAE")
    r.add_argument("--wae-days", type=_days, default=3,
                   help="UTC days re-read from live WAE before reporting (default 3; older "
                        "days come from stored snapshots)")
    r.set_defaults(fn=cmd_report)

    e = sub.add_parser("aeo-report", parents=[common],
                       help="Google AI and search visibility per page, against conversions")
    e.add_argument("--days", type=_days, default=aeo.DAYS,
                   help=f"window in days, compared with the one before (default {aeo.DAYS})")
    e.add_argument("--lag-days", type=_whole(0, 30), default=sources.GSC_LAG_DAYS,
                   help="newest days left out: Google may still change them (default "
                        f"{sources.GSC_LAG_DAYS})")
    e.add_argument("--min-ai-impressions", type=_whole(1, 10 ** 9), metavar="N",
                   default=aeo.MIN_AI_IMPRESSIONS,
                   help="AI impressions in a window that count as visible (default "
                        f"{aeo.MIN_AI_IMPRESSIONS})")
    e.add_argument("--format", choices=("md", "json"), default="md")
    e.add_argument("--urls", metavar="/a/,/b/",
                   help="an experiment's pages: compare them before and after --since instead")
    e.add_argument("--since", metavar="YYYY-MM-DD", help="the day that experiment shipped (UTC)")
    e.set_defaults(fn=cmd_aeo_report)

    h = sub.add_parser("intent-report", parents=[common],
                       help="homepage download intent: one window against an earlier one")
    h.add_argument("--baseline", required=True, metavar="YYYY-MM-DD",
                   help="first full UTC day of the baseline window")
    h.add_argument("--test", required=True, metavar="YYYY-MM-DD",
                   help="first full UTC day of the test window (leave deploy days out of both)")
    h.add_argument("--days", type=_days, default=report.INTENT_MIN_DAYS,
                   help=f"days in each window (default {report.INTENT_MIN_DAYS})")
    h.add_argument("--format", choices=("md", "json"), default="md")
    h.set_defaults(fn=cmd_intent_report)

    i = sub.add_parser("investor-report", parents=[common], help="shareable investor report")
    i.add_argument("--from", dest="from_", required=True, metavar="YYYY-MM-DD")
    i.add_argument("--to", required=True, metavar="YYYY-MM-DD")
    i.add_argument("--title")
    i.add_argument("--note")
    i.add_argument("--format", choices=investor.FORMATS, default="html")
    i.add_argument("--scope", choices=report.SCOPES, default="public")
    i.add_argument("--out", metavar="PATH")
    i.set_defaults(fn=cmd_investor)

    c = sub.add_parser("check-config", parents=[common], help="which sources are ready")
    c.add_argument("--json", action="store_true")
    c.set_defaults(fn=cmd_check_config)

    t = sub.add_parser("sync-to-r2", parents=[common], help="archive today's bundle + backup")
    t.add_argument("--since-days", type=_days, default=BUNDLE_LOOKBACK)
    t.set_defaults(fn=cmd_sync_to_r2)
    f = sub.add_parser("sync-from-r2", parents=[common], help="restore the latest R2 backup")
    f.set_defaults(fn=cmd_sync_from_r2)
    b = sub.add_parser("rebuild-from-r2", parents=[common],
                       help="rebuild the store by replaying every R2 bundle")
    b.set_defaults(fn=cmd_rebuild_from_r2)
    z = sub.add_parser("archive-and-reset", parents=[common],
                       help="archive the whole store to R2, then drop every row before a day "
                            "(the public launch)")
    z.add_argument("--before", metavar="YYYY-MM-DD",
                   help="first day kept; every earlier row is deleted (at most tomorrow, "
                        "UTC, without --force)")
    z.add_argument("--clear", action="store_true",
                   help="forget the stored cutoff (and the R2 manifest's) instead; pruned "
                        "rows come back only by restoring the pre-launch archive")
    z.add_argument("--force", action="store_true",
                   help="allow a --before later than tomorrow (UTC)")
    z.add_argument("--dry-run", action="store_true",
                   help="show what would change; change nothing, upload nothing")
    z.add_argument("--no-r2", action="store_true",
                   help="skip R2 (the archive, growth-latest and the manifest); deleted "
                        "rows are then gone for good")
    z.set_defaults(fn=cmd_archive_and_reset)
    return ap


def main(argv=None, ctx=None):
    ctx = ctx or Ctx()
    a = parser().parse_args(argv)
    try:
        return a.fn(ctx, a)
    except GrowthError as e:
        _say(ctx, f"growth: {e}")
        return 1
    except (sqlite3.Error, OSError, UnicodeDecodeError) as e:
        _say(ctx, f"growth: {type(e).__name__}: {e}")
        return 1
    except KeyboardInterrupt:
        _say(ctx, "growth: interrupted")
        return 130
