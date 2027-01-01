"""Durable archive on Cloudflare R2: stdlib AWS Signature V4, snapshots, SQLite backups.

Layout in the private bucket (default `pill-growth-archive`):
    v1/snapshots/YYYY/MM/YYYY-MM-DD.json.gz   that UTC day's bundle (db.export_bundle);
                                              later runs the same day replace it, past
                                              days are never written again
    v1/sqlite/growth-latest.sqlite3.gz        consistent backup (sqlite3 backup API)
    v1/fleet/fleet-latest.json.gz             Hubs across months (db.export_fleet), for a
                                              rebuild: no bundle has them
    v1/sqlite/growth-YYYY-MM.sqlite3.gz       monthly checkpoint (last run of the month wins)
    v1/sqlite/pre-launch-<UTC stamp>.sqlite3.gz  the whole store before archive-and-reset
    v1/manifest.json                          days archived, SHA-256 of every object,
                                              the reset cutoff (`reset_before`) and our
                                              own hubs, never counted (`own_hubs`)

A Hub's lasting hash is kept here for 12 months, as in the store (Pill Legal; "Hubs across
months" in db.py). What holds one is purged first and replaced by every run: the two `-latest`
objects, no others. What is kept for good never has one: a bundle leaves those tables out, and
a checkpoint and a pre-launch copy are stripped of them (db.strip_fleet_hashes). A collector
that stops running purges nothing: to retire it, delete the two `-latest` objects too.

Credentials: the environment first: R2_GROWTH_ENDPOINT, R2_GROWTH_ACCESS_KEY_ID,
R2_GROWTH_SECRET_ACCESS_KEY (R2_GROWTH_BUCKET optional). Only on macOS, and only for the
variables left unset, an optional fallback reads the login Keychain's generic passwords of
service `pill-growth-r2` with accounts `endpoint`, `access_key_id` and `secret_access_key`
(add one with `security add-generic-password -s pill-growth-r2 -a endpoint -w`). Never
printed.

Public API: config(ctx) R2(ctx, cfg) sign(...) archive_run(...) sync_from_r2(...)
rebuild_from_r2(...)
"""
import datetime as _dt
import gzip
import hashlib
import hmac
import io
import json
import os
import re
import shutil
import sqlite3
import tempfile
import urllib.parse
import xml.etree.ElementTree as ET

from . import db
from .net import GrowthError, NotConfigured, clean_token, keychain as _read_keychain

DEFAULT_BUCKET = "pill-growth-archive"
KEYCHAIN_SERVICE = "pill-growth-r2"
MANIFEST_KEY = "v1/manifest.json"
LATEST_SQLITE_KEY = "v1/sqlite/growth-latest.sqlite3.gz"
FLEET_KEY = "v1/fleet/fleet-latest.json.gz"
SNAPSHOT_PREFIX = "v1/snapshots/"
MAX_UNZIPPED = 1 << 30          # 1 GiB: refuse a gzip bomb
BUCKET_RE = re.compile(r"^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$")
S3_NS = "{http://s3.amazonaws.com/doc/2006-03-01/}"
EMPTY_SHA256 = hashlib.sha256(b"").hexdigest()
SIGNED_EXTRA = ("content-type", "range", "if-none-match", "if-match", "content-md5")


class R2Config:
    __slots__ = ("endpoint", "bucket", "access_key", "secret_key", "source")

    def __init__(self, endpoint, bucket, access_key, secret_key, source):
        self.endpoint, self.bucket = endpoint, bucket
        self.access_key, self.secret_key, self.source = access_key, secret_key, source


def _keychain(ctx, account):
    return _read_keychain(ctx, KEYCHAIN_SERVICE, account)


def check_endpoint(url):
    p = urllib.parse.urlsplit(url.strip())
    if p.scheme != "https" or not p.hostname or p.path not in ("", "/") or p.query or \
            p.username or p.password:
        raise GrowthError("R2 endpoint must be https://<account>.r2.cloudflarestorage.com")
    return f"https://{p.netloc}"


def config(ctx, keychain=True):
    """The R2 settings, or NotConfigured. Secrets are cleaned and registered for redaction."""
    env = {k: ctx.getenv(k) for k in ("R2_GROWTH_ENDPOINT", "R2_GROWTH_ACCESS_KEY_ID",
                                      "R2_GROWTH_SECRET_ACCESS_KEY")}
    source = "env"
    if not all(env.values()) and keychain:
        source = "keychain"
        env["R2_GROWTH_ENDPOINT"] = env["R2_GROWTH_ENDPOINT"] or _keychain(ctx, "endpoint")
        env["R2_GROWTH_ACCESS_KEY_ID"] = env["R2_GROWTH_ACCESS_KEY_ID"] or \
            _keychain(ctx, "access_key_id")
        env["R2_GROWTH_SECRET_ACCESS_KEY"] = env["R2_GROWTH_SECRET_ACCESS_KEY"] or \
            _keychain(ctx, "secret_access_key")
    if not all(env.values()):
        raise NotConfigured("set R2_GROWTH_ENDPOINT, R2_GROWTH_ACCESS_KEY_ID and "
                            "R2_GROWTH_SECRET_ACCESS_KEY (or the pill-growth-r2 Keychain items)")
    bucket = (ctx.getenv("R2_GROWTH_BUCKET") or DEFAULT_BUCKET).strip()
    if not BUCKET_RE.match(bucket):
        raise GrowthError("R2_GROWTH_BUCKET is not a valid bucket name")
    ak = ctx.secret(clean_token(env["R2_GROWTH_ACCESS_KEY_ID"], "R2 access key id"))
    sk = ctx.secret(clean_token(env["R2_GROWTH_SECRET_ACCESS_KEY"], "R2 secret access key"))
    endpoint = check_endpoint(clean_token(env["R2_GROWTH_ENDPOINT"], "R2 endpoint"))
    return R2Config(endpoint, bucket, ak, sk, source)


# --- AWS Signature Version 4 ------------------------------------------------------------

def _q(s, safe="-_.~"):
    return urllib.parse.quote(s, safe=safe)


def canonical_query(query):
    pairs = urllib.parse.parse_qsl(query, keep_blank_values=True)
    return "&".join(f"{_q(k)}={_q(v)}" for k, v in sorted(pairs))


def sign(method, url, headers, payload_hash, access_key, secret_key, amz_date,
         region="auto", service="s3"):
    """Return the Authorization header value for an S3-style SigV4 request.

    `headers` must already hold host, x-amz-date and x-amz-content-sha256; host,
    x-amz-* and SIGNED_EXTRA headers are signed. `url`'s path must be URI-encoded once.
    """
    p = urllib.parse.urlsplit(url)
    hdrs = {k.lower(): " ".join(str(v).strip().split()) for k, v in headers.items()}
    signed = sorted(k for k in hdrs if k == "host" or k.startswith("x-amz-") or
                    k in SIGNED_EXTRA)
    canonical = "\n".join([
        method, p.path or "/", canonical_query(p.query),
        "".join(f"{k}:{hdrs[k]}\n" for k in signed), ";".join(signed), payload_hash])
    date = amz_date[:8]
    scope = f"{date}/{region}/{service}/aws4_request"
    to_sign = "\n".join(["AWS4-HMAC-SHA256", amz_date, scope,
                         hashlib.sha256(canonical.encode()).hexdigest()])
    k = hmac.new(f"AWS4{secret_key}".encode(), date.encode(), hashlib.sha256).digest()
    for part in (region, service, "aws4_request"):
        k = hmac.new(k, part.encode(), hashlib.sha256).digest()
    sig = hmac.new(k, to_sign.encode(), hashlib.sha256).hexdigest()
    return (f"AWS4-HMAC-SHA256 Credential={access_key}/{scope}, "
            f"SignedHeaders={';'.join(signed)}, Signature={sig}")


class R2:
    def __init__(self, ctx, cfg):
        self.ctx, self.cfg = ctx, cfg

    def _url(self, key=None, query=None):
        path = f"/{self.cfg.bucket}" + (f"/{_q(key, safe='/-_.~')}" if key else "")
        return self.cfg.endpoint + path + (("?" + urllib.parse.urlencode(query)) if query else "")

    def call(self, method, key=None, query=None, body=b"", headers=None):
        url = self._url(key, query)
        payload_hash = hashlib.sha256(body or b"").hexdigest()
        amz_date = self.ctx.now().astimezone(_dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        h = {"host": urllib.parse.urlsplit(url).netloc, "x-amz-date": amz_date,
             "x-amz-content-sha256": payload_hash}
        h.update({k.lower(): v for k, v in (headers or {}).items()})
        h["authorization"] = sign(method, url, h, payload_hash, self.cfg.access_key,
                                  self.cfg.secret_key, amz_date)
        what = f"R2 {method} {key or self.cfg.bucket}"
        return self.ctx.request(method, url, h, body if method in ("PUT", "POST") else None,
                                timeout=300, what=what), what

    def put(self, key, body, content_type="application/octet-stream", sha256=None):
        headers = {"content-type": content_type}
        if sha256:
            headers["x-amz-meta-sha256"] = sha256
        r, what = self.call("PUT", key, body=body, headers=headers)
        if r.status != 200:
            raise self.ctx.fail(what, r)

    def get(self, key):
        """(body, headers) or None when the object does not exist."""
        r, what = self.call("GET", key)
        if r.status == 404:
            return None
        if r.status != 200:
            raise self.ctx.fail(what, r)
        return r.body, r.headers

    def list(self, prefix):
        keys, token = [], None
        for _ in range(10000):
            q = {"list-type": "2", "prefix": prefix}
            if token:
                q["continuation-token"] = token
            r, what = self.call("GET", query=q)
            if r.status != 200:
                raise self.ctx.fail(what, r)
            try:
                root = ET.fromstring(r.body)
            except ET.ParseError:
                raise GrowthError(f"{what}: answer is not XML")
            keys += [e.text for e in root.iter(f"{S3_NS}Key") if e.text]
            truncated = (root.findtext(f"{S3_NS}IsTruncated") or "").lower() == "true"
            token = root.findtext(f"{S3_NS}NextContinuationToken")
            if not truncated or not token:
                return keys
        raise GrowthError(f"R2 list {prefix}: too many pages")


# --- archive helpers ---------------------------------------------------------------------

def sha256(b):
    return hashlib.sha256(b).hexdigest()


def gz(b):
    return gzip.compress(b, compresslevel=9, mtime=0)


def gunzip(b, limit=MAX_UNZIPPED):
    try:
        with gzip.GzipFile(fileobj=io.BytesIO(b)) as f:
            out = f.read(limit + 1)
    except (OSError, EOFError) as e:
        raise GrowthError(f"archive is not valid gzip ({type(e).__name__})")
    if len(out) > limit:
        raise GrowthError("archive unpacks past the size limit; refusing it")
    return out


def snapshot_key(day):
    d = _dt.date.fromisoformat(day)
    return f"{SNAPSHOT_PREFIX}{d:%Y}/{d:%m}/{d.isoformat()}.json.gz"


def sqlite_backup_bytes(conn, for_good=False):
    """A consistent copy of the open database, gzipped (sqlite3 backup API). `for_good`: one
    that is never replaced, so without any Hub's lasting hash."""
    fd, tmp = tempfile.mkstemp(prefix="pill-growth-backup-", suffix=".sqlite3")
    os.close(fd)
    try:
        dest = sqlite3.connect(tmp)
        try:
            conn.backup(dest)
            dest.execute("PRAGMA journal_mode=DELETE")
            if for_good:
                db.strip_fleet_hashes(dest)
        finally:
            dest.close()
        with open(tmp, "rb") as f:
            return gz(f.read())
    finally:
        for p in (tmp, tmp + "-journal", tmp + "-wal", tmp + "-shm"):
            if os.path.exists(p):
                os.unlink(p)


def load_manifest(r2):
    got = r2.get(MANIFEST_KEY)
    if got is None:
        return {"format": "pill-growth-manifest/1", "snapshots": {}, "sqlite": {}}
    try:
        m = json.loads(got[0].decode())
    except (ValueError, UnicodeDecodeError):
        raise GrowthError("R2 manifest is not JSON")
    if not isinstance(m, dict):
        raise GrowthError("R2 manifest is not an object")
    m.setdefault("snapshots", {})
    m.setdefault("sqlite", {})
    return m


def _put_latest(r2, conn, manifest, today, now):
    """Replace the two objects that hold Hubs' lasting hashes, once what is over 12 months old
    is purged: the SQLite backup and the fleet state. Returns the backup's (SHA-256, bytes)."""
    with conn:
        db.purge_stale_fleet_cohorts(conn, today)
    backup = sqlite_backup_bytes(conn)
    digest = sha256(backup)
    r2.put(LATEST_SQLITE_KEY, backup, "application/gzip", digest)
    manifest["sqlite"]["latest"] = {"key": LATEST_SQLITE_KEY, "sha256": digest,
                                    "bytes": len(backup), "updated_at": now,
                                    "schema_version": db.SCHEMA_VERSION}
    fleet = gz(json.dumps(db.export_fleet(conn), sort_keys=True, separators=(",", ":")).encode())
    r2.put(FLEET_KEY, fleet, "application/gzip", sha256(fleet))
    manifest["fleet"] = {"key": FLEET_KEY, "sha256": sha256(fleet), "bytes": len(fleet),
                         "updated_at": now}
    return digest, len(backup)


def archive_run(ctx, conn, today, since, run_id=None, r2=None):
    """Upload today's bundle (rows dated since..today), the SQLite backup, the fleet state, the
    month's checkpoint and the manifest."""
    r2 = r2 or R2(ctx, config(ctx))
    day = today.isoformat()
    manifest = load_manifest(r2)
    if not manifest["snapshots"]:
        since = "0000-01-01"  # first archive: everything we hold
    earlier = manifest["snapshots"].get(day) or {}
    if isinstance(earlier.get("since"), str) and earlier["since"] < since:
        # A second run on the same UTC day replaces that day's object: it must hold at
        # least what the first one did (a first full archive, a backfill).
        since = earlier["since"]
    bundle = db.export_bundle(conn, since, day, day=day, run=run_id)
    body = gz(json.dumps(bundle, sort_keys=True, separators=(",", ":")).encode())
    key, digest = snapshot_key(day), sha256(body)
    r2.put(key, body, "application/gzip", digest)
    now = ctx.now().astimezone(_dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    manifest["snapshots"][day] = {"key": key, "sha256": digest, "bytes": len(body),
                                  "since": bundle["since"], "updated_at": now}
    bdigest, _bytes = _put_latest(r2, conn, manifest, today, now)
    monthly = f"v1/sqlite/growth-{today:%Y-%m}.sqlite3.gz"
    checkpoint = sqlite_backup_bytes(conn, for_good=True)
    r2.put(monthly, checkpoint, "application/gzip", sha256(checkpoint))
    manifest["sqlite"].setdefault("monthly", {})[f"{today:%Y-%m}"] = {
        "key": monthly, "sha256": sha256(checkpoint), "bytes": len(checkpoint),
        "updated_at": now, "schema_version": db.SCHEMA_VERSION}
    _note_reset(manifest, db.reset_before(conn))
    _note_own_hubs(manifest, conn)
    manifest["updated_at"] = now
    manifest["format"] = "pill-growth-manifest/1"
    r2.put(MANIFEST_KEY, json.dumps(manifest, sort_keys=True, indent=1).encode(),
           "application/json")
    return {"snapshot": key, "snapshot_sha256": digest, "snapshot_bytes": len(body),
            "sqlite": LATEST_SQLITE_KEY, "sqlite_sha256": bdigest, "monthly": monthly,
            "since": bundle["since"]}


def _note_reset(manifest, before):
    """Keep the later reset cutoff in the manifest, so a rebuild prunes what it replays."""
    have = manifest.get("reset_before")
    if before and (not isinstance(have, str) or have < before):
        manifest["reset_before"] = before


def _note_own_hubs(manifest, conn):
    """Keep our own hubs in the manifest, so a rebuild leaves them out of what it replays. A
    store whose list was never set (a new one) does not empty the manifest's."""
    if db.meta_get(conn, db.OWN_HUBS_KEY) is not None:
        manifest["own_hubs"] = db.own_hubs(conn)


def pre_launch_key(stamp):
    return f"v1/sqlite/pre-launch-{stamp}.sqlite3.gz"


def archive_pre_launch(ctx, conn, before, r2=None):
    """Upload the whole store, as it is but for Hubs' lasting hashes, before archive-and-reset
    prunes it.

    The manifest lists it under sqlite.pre_launch and records `reset_before`, so a later
    rebuild-from-r2 prunes the days the old bundles still hold.
    """
    r2 = r2 or R2(ctx, config(ctx))
    manifest = load_manifest(r2)
    stamp = _stamp(ctx)
    key = pre_launch_key(stamp)
    backup = sqlite_backup_bytes(conn, for_good=True)
    digest = sha256(backup)
    r2.put(key, backup, "application/gzip", digest)
    now = ctx.now().astimezone(_dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    manifest["sqlite"].setdefault("pre_launch", {})[stamp] = {
        "key": key, "sha256": digest, "bytes": len(backup), "updated_at": now,
        "reset_before": before, "schema_version": db.SCHEMA_VERSION}
    _note_reset(manifest, before)
    manifest["updated_at"] = now
    manifest["format"] = "pill-growth-manifest/1"
    r2.put(MANIFEST_KEY, json.dumps(manifest, sort_keys=True, indent=1).encode(),
           "application/json")
    return {"key": key, "sha256": digest, "bytes": len(backup)}


def refresh_latest(ctx, conn, r2=None):
    """Upload the store as growth-latest now (after archive-and-reset pruned it), so a
    restore made before the next snapshot gets the pruned store, not the old one."""
    r2 = r2 or R2(ctx, config(ctx))
    manifest = load_manifest(r2)
    now = ctx.now().astimezone(_dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    digest, size = _put_latest(r2, conn, manifest, ctx.today(), now)
    _note_reset(manifest, db.reset_before(conn))
    _note_own_hubs(manifest, conn)
    manifest["updated_at"] = now
    manifest["format"] = "pill-growth-manifest/1"
    r2.put(MANIFEST_KEY, json.dumps(manifest, sort_keys=True, indent=1).encode(),
           "application/json")
    return {"key": LATEST_SQLITE_KEY, "sha256": digest, "bytes": size}


def clear_reset(ctx, r2=None):
    """Drop `reset_before` from the manifest (archive-and-reset --clear). Returns what it
    was, or None. Archived objects, the pre-launch ones included, are left as they are."""
    r2 = r2 or R2(ctx, config(ctx))
    manifest = load_manifest(r2)
    was = manifest.pop("reset_before", None)
    if was is not None:
        manifest["updated_at"] = ctx.now().astimezone(_dt.timezone.utc).strftime(
            "%Y-%m-%dT%H:%M:%SZ")
        r2.put(MANIFEST_KEY, json.dumps(manifest, sort_keys=True, indent=1).encode(),
               "application/json")
    return was


def _verified(r2, key, want):
    got = r2.get(key)
    if got is None:
        raise GrowthError(f"R2 object {key} is missing")
    body, headers = got
    want = want or headers.get("x-amz-meta-sha256")
    if not want:
        raise GrowthError(f"R2 object {key} has no SHA-256 to check against")
    if sha256(body) != want:
        raise GrowthError(f"R2 object {key} failed its SHA-256 check")
    return body


def _check_db_file(path):
    try:
        c = sqlite3.connect(db.ro_uri(path), uri=True)
        try:
            ok = c.execute("PRAGMA integrity_check").fetchone()[0]
            ver = c.execute("PRAGMA user_version").fetchone()[0]
        finally:
            c.close()
    except sqlite3.DatabaseError as e:
        raise GrowthError(f"restored database is not valid SQLite ({e})")
    if ok != "ok":
        raise GrowthError("restored database failed PRAGMA integrity_check")
    if ver > db.SCHEMA_VERSION:
        raise GrowthError(f"restored database is schema v{ver}, newer than this tool")


def install_db_file(new_path, path, stamp):
    """Atomically replace `path` with `new_path`, keeping the old one beside it.

    Call with db.write_lock(path) held. The old database is checkpointed (its WAL folded
    in and emptied), linked aside as `<path>.pre-restore-<stamp>`, then `new_path` is
    renamed over `path`: `path` always names a complete database.
    """
    _check_db_file(new_path)
    kept = None
    if os.path.exists(path):
        try:
            c = sqlite3.connect(path)
            try:
                busy = c.execute("PRAGMA wal_checkpoint(TRUNCATE)").fetchone()
                c.execute("PRAGMA schema_version").fetchone()
            finally:
                c.close()
        except sqlite3.DatabaseError as e:
            raise GrowthError(f"{path} exists and is not a readable SQLite database ({e}); "
                              f"move it away first")
        if busy and busy[0]:
            raise GrowthError(f"{path} is busy (another process holds it open); try again")
        kept = f"{path}.pre-restore-{stamp}"
        try:
            os.link(path, kept)
        except OSError:
            shutil.copy2(path, kept)
    os.chmod(new_path, 0o600)
    os.replace(new_path, path)
    for suffix in ("-wal", "-shm"):   # the old database's, emptied by the checkpoint
        if os.path.exists(path + suffix):
            os.unlink(path + suffix)
    return kept


def _tmp_beside(path):
    parent = os.path.dirname(os.path.abspath(path))
    os.makedirs(parent, mode=0o700, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".pill-growth-restore-", suffix=".sqlite3", dir=parent)
    os.close(fd)
    return tmp


def _stamp(ctx):
    return ctx.now().astimezone(_dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")


def sync_from_r2(ctx, path, r2=None):
    """Download the latest SQLite backup, check its SHA-256 and swap it in atomically. What is
    over 12 months old of Hubs by now is purged first."""
    r2 = r2 or R2(ctx, config(ctx))
    manifest = load_manifest(r2)
    latest = manifest["sqlite"].get("latest") or {}
    if not latest.get("sha256"):
        raise GrowthError("R2 manifest lists no SQLite backup yet")
    raw = gunzip(_verified(r2, LATEST_SQLITE_KEY, latest["sha256"]))
    before = manifest.get("reset_before")
    tmp = _tmp_beside(path)
    try:
        with open(tmp, "wb") as f:
            f.write(raw)
        _check_db_file(tmp)
        conn = db.open_db(tmp)
        try:
            with conn:
                db.purge_stale_fleet_cohorts(conn, ctx.today())
                # A backup made before an archive-and-reset still holds pre-launch days.
                if isinstance(before, str) and before:
                    db.enforce_reset(conn, before)
            conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
            conn.execute("PRAGMA journal_mode=DELETE")
        finally:
            conn.close()
        with db.write_lock(path):
            kept = install_db_file(tmp, path, _stamp(ctx))
            db.purge_kept_copies(path, ctx.today())
    finally:
        for p in (tmp, tmp + "-wal", tmp + "-shm"):
            if os.path.exists(p):
                os.unlink(p)
    return {"restored": path, "sha256": latest["sha256"], "bytes": len(raw),
            "previous_kept_as": kept, "reset_before": before or None}


def rebuild_from_r2(ctx, path, r2=None):
    """Rebuild the store from scratch by replaying every archived daily bundle, oldest first,
    then the fleet state no bundle holds (an archive from before schema v7 has none)."""
    r2 = r2 or R2(ctx, config(ctx))
    manifest = load_manifest(r2)
    by_key = {v.get("key"): v.get("sha256") for v in manifest["snapshots"].values()}
    keys = sorted(k for k in r2.list(SNAPSHOT_PREFIX) if k.endswith(".json.gz"))
    if not keys:
        raise GrowthError("R2 holds no snapshot bundles to rebuild from")
    tmp = _tmp_beside(path)
    os.unlink(tmp)
    rows = 0
    try:
        conn = db.open_db(tmp)
        try:
            for key in keys:
                body = gunzip(_verified(r2, key, by_key.get(key)))
                try:
                    bundle = json.loads(body.decode())
                except (ValueError, UnicodeDecodeError):
                    raise GrowthError(f"R2 bundle {key} is not JSON")
                rows += db.apply_bundle(conn, bundle)
            if manifest.get("fleet"):
                body = gunzip(_verified(r2, FLEET_KEY, manifest["fleet"].get("sha256")))
                try:
                    state = json.loads(body.decode())
                except (ValueError, UnicodeDecodeError):
                    raise GrowthError(f"R2 object {FLEET_KEY} is not JSON")
                db.restore_fleet(conn, state, ctx.today())
            # Bundles archived before an archive-and-reset still hold pre-launch days.
            before = manifest.get("reset_before")
            if isinstance(before, str) and before:
                with conn:
                    db.enforce_reset(conn, before)
            if manifest.get("own_hubs"):
                with conn:
                    db.set_own_hubs(conn, manifest["own_hubs"])
            conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
            conn.execute("PRAGMA journal_mode=DELETE")
        finally:
            conn.close()
        with db.write_lock(path):
            kept = install_db_file(tmp, path, _stamp(ctx))
            db.purge_kept_copies(path, ctx.today())
    finally:
        for p in (tmp, tmp + "-wal", tmp + "-shm"):
            if os.path.exists(p):
                os.unlink(p)
    return {"rebuilt": path, "bundles": len(keys), "rows": rows, "previous_kept_as": kept}
