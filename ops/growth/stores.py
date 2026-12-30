"""App stores: what each one counts of the mobile app, by day, into store_daily.

Three are read here, one source each: App Store Connect (`app_store`), Google Play's bulk reports
(`google_play`) and our own F-Droid repository (`fdroid`). Any store's console can also be read in
the browser and stored with `growth.py import-stores` (sources.parse_stores), which is the only way
in for the others.

What a figure is called says what it may be used for (sources.STORE_METRICS): only
`first_downloads` is ever added up as app downloads.

- App Store: units of the daily Summary Sales Report, by product type. Its days are Pacific Time
  dates, published by about 8 a.m. there the day after. Apple also answers "no sales" to a day it
  has not published yet, so that is a 0 only once the report is due, and the last days are asked
  for again on every run.
- Google Play: the monthly installs report by country, summed. Its days are Pacific Time dates too,
  posted 3 to 7 days later. Google does not say whether `Daily User Installs` leaves out people who
  had the app before, so it is kept as `unsplit_downloads`; "New users" in the console is first-time.
- F-Droid: whole APKs served from fdroid.pill.dev, UTC days, out of Cloudflare's analytics of the
  zone. An update fetches the same file as a first install: `unsplit_downloads` as well.

Credentials come from the environment, else the macOS login Keychain, each by its exact name. The
two signing keys go to openssl on its stdin: never on a command line, never in a file.
"""
import base64
import binascii
import csv
import datetime as _dt
import gzip
import io
import json
import os
import re
import subprocess
import tempfile
import urllib.parse
import zlib

from . import db, wae
from .net import GrowthError, NotConfigured, clean_token, keychain, parse_day

LOOKBACK = 10                # days re-read by every snapshot
MAX_DAYS = 365               # Apple keeps daily reports a year
PACKAGE = "dev.pill.app"
OPENSSL = "/usr/bin/openssl"
PACIFIC = _dt.timedelta(hours=-8)       # standard time: in summer a day is called over an hour late


# --- credentials and signing ---------------------------------------------------------------

def _credentials(ctx, what, names):
    """The value of each (variable, Keychain service, account) in `names`, registered for
    redaction, and where they came from. NotConfigured names the first one missing."""
    got, source = [], "env"
    for var, service, account in names:
        value = ctx.getenv(var)
        if not value:
            value, source = keychain(ctx, service, account), "keychain"
        if not value:
            raise NotConfigured(f"{what}: set {var} (or the Keychain item {service}, account "
                                f"{account})")
        got.append(ctx.secret(clean_token(value, f"{var} (or {service})")))
    return got, source


def _b64(text, what):
    try:
        return base64.b64decode(text, validate=True)
    except (binascii.Error, ValueError):
        raise GrowthError(f"{what} is not base64")


def _segment(raw):
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def _raw_ecdsa(der):
    """The 64 bytes a JWT holds (r then s) of the DER signature openssl writes."""
    try:
        if der[0] != 0x30 or der[1] != len(der) - 2:
            raise ValueError
        out, at = b"", 2
        for _ in range(2):
            size = der[at + 1]
            part = der[at + 2:at + 2 + size]
            if der[at] != 0x02 or len(part) != size:
                raise ValueError
            out += int.from_bytes(part, "big").to_bytes(32, "big")
            at += 2 + size
        if at != len(der):
            raise ValueError
        return out
    except (IndexError, ValueError, OverflowError):
        raise GrowthError("openssl wrote no P-256 signature: is it an App Store Connect key?")


def signed_jwt(ctx, alg, claims, pem, kid=None):
    """A JWT over `claims`, signed ES256 or RS256 by openssl (the standard library cannot)."""
    header = dict({"alg": alg, "typ": "JWT"}, **({"kid": kid} if kid else {}))
    body = ".".join(_segment(json.dumps(part, separators=(",", ":")).encode())
                    for part in (header, claims))
    with tempfile.TemporaryDirectory(prefix="pill-growth-") as folder:
        path = os.path.join(folder, "claims")          # what is signed is no secret; the key is
        with open(path, "w", encoding="ascii") as f:
            f.write(body)
        try:
            r = ctx.run([OPENSSL, "dgst", "-sha256", "-sign", "/dev/stdin", path], input=pem,
                        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=30)
        except (OSError, subprocess.SubprocessError) as e:
            raise GrowthError(f"cannot run {OPENSSL}: {type(e).__name__}")
    if r.returncode != 0 or not r.stdout:
        raise GrowthError("openssl could not sign with the key")
    signature = _raw_ecdsa(r.stdout) if alg == "ES256" else r.stdout
    return ctx.secret(f"{body}.{_segment(signature)}")


def _pem(raw, what):
    if b"-----BEGIN PRIVATE KEY-----" not in raw:
        raise GrowthError(f"{what} holds no PKCS#8 private key")
    return raw if raw.endswith(b"\n") else raw + b"\n"


def _put_day(conn, store, day, figures):
    for metric, value in figures.items():
        db.upsert(conn, "store_daily", {"day": day, "store": store, "metric": metric,
                                        "value": value})


# --- App Store Connect ------------------------------------------------------------------------

ASC_API = "https://api.appstoreconnect.apple.com"
ASC_APP = "6851017535"                   # the app's Apple Identifier, as in its App Store address
ASC_ACCOUNT = "3GZZD2DPDP"               # the team, as in pill.link's app-site association
ASC_NAMES = tuple((f"PILL_GROWTH_ASC_{var}", f"pill-apple-appstore-{item}", ASC_ACCOUNT)
                  for var, item in (("KEY_B64", "api-key-p8-b64"), ("KEY_ID", "api-key-id"),
                                    ("ISSUER_ID", "api-key-issuer-id"),
                                    ("VENDOR_NUMBER", "vendor-number")))
# Apple's product type identifiers of an app itself (in-app purchases have their own).
ASC_TYPES = {**dict.fromkeys(("1", "1F", "1T", "1E", "1EP", "1EU", "F1"), "first_downloads"),
             **dict.fromkeys(("3", "3F", "3T"), "redownloads"),
             **dict.fromkeys(("7", "7F", "7T", "F7"), "updates")}
ASC_DUE = _dt.timedelta(hours=16)        # 8 a.m. Pacific standard time the day after, in UTC


def app_store_config(ctx):
    """((key, key id, issuer, vendor number), where from) or NotConfigured. Asks Apple nothing."""
    return _credentials(ctx, "App Store Connect", ASC_NAMES)


def parse_sales(raw, app=ASC_APP):
    """({metric: units}, [product types not known]) of one day's Summary Sales Report."""
    what = "App Store sales report"
    try:
        text = (gzip.decompress(raw) if raw[:2] == b"\x1f\x8b" else raw).decode("utf-8-sig")
    except (OSError, EOFError, zlib.error, UnicodeDecodeError):
        raise GrowthError(f"{what}: not a gzipped text file")
    rows = csv.DictReader(io.StringIO(text), delimiter="\t", quoting=csv.QUOTE_NONE)
    need = {"Apple Identifier", "Product Type Identifier", "Units"}
    if not need <= set(rows.fieldnames or ()):
        raise GrowthError(f"{what}: no column {sorted(need - set(rows.fieldnames or ()))[0]!r}")
    out, unknown = dict.fromkeys(ASC_TYPES.values(), 0), set()
    for row in rows:
        if (row["Apple Identifier"] or "").strip() != app:
            continue
        kind = (row["Product Type Identifier"] or "").strip()
        if kind not in ASC_TYPES:
            unknown.add(kind[:10])
            continue
        try:
            out[ASC_TYPES[kind]] += int(float(row["Units"]))
        except (TypeError, ValueError, OverflowError):
            raise GrowthError(f"{what}: Units is not a number")
    return out, sorted(unknown)


def _asc_error(r):
    """What Apple's error answer says, '' when it is not Apple's JSON."""
    try:
        first = json.loads(r.body.decode("utf-8"))["errors"][0]
        return str(first.get("detail") or first.get("title") or "")
    except (ValueError, LookupError, TypeError, AttributeError):
        return ""


def pull_app_store(ctx, conn, today, days=LOOKBACK):
    """First downloads, redownloads and updates of each of the last `days` days Apple has."""
    (key, kid, issuer, vendor), _ = app_store_config(ctx)
    pem = _pem(_b64(key, "the App Store Connect key"), "the App Store Connect key")
    now = ctx.now().astimezone(_dt.timezone.utc)
    issued = int(now.timestamp())

    def ask(day):
        query = {"filter[frequency]": "DAILY", "filter[reportType]": "SALES",
                 "filter[reportSubType]": "SUMMARY", "filter[version]": "1_0",
                 "filter[vendorNumber]": vendor, "filter[reportDate]": day.isoformat()}
        # Good for ten minutes and for this one report, whatever else the key may do. Apple holds
        # a scope to its whole query, written plain.
        token = signed_jwt(ctx, "ES256", {
            "iss": issuer, "iat": issued, "exp": issued + 600, "aud": "appstoreconnect-v1",
            "scope": ["GET /v1/salesReports?" + "&".join(f"{k}={v}" for k, v in query.items())],
        }, pem, kid)
        return ctx.request("GET", f"{ASC_API}/v1/salesReports?{urllib.parse.urlencode(query)}",
                           {"Authorization": f"Bearer {token}", "Accept": "application/a-gzip"},
                           what="App Store sales report")
    newest = (now + PACIFIC).date() - _dt.timedelta(days=1)
    out = {"days": 0, "last_day": None, "not_published": [], "unknown_types": []}
    for back in range(days):
        day = newest - _dt.timedelta(days=back)
        r = ask(day)
        if r.status == 200:
            figures, unknown = parse_sales(r.body)
            out["unknown_types"] = sorted(set(out["unknown_types"]) | set(unknown))
        elif r.status == 404:
            due = _dt.datetime.combine(day + _dt.timedelta(days=1), _dt.time(),
                                       _dt.timezone.utc) + ASC_DUE
            if "no sales" not in _asc_error(r).lower() or now < due:
                out["not_published"].append(day.isoformat())
                continue
            figures = dict.fromkeys(ASC_TYPES.values(), 0)
        elif r.status == 410:            # older than Apple keeps
            break
        elif r.status == 500:
            raise GrowthError("App Store sales report -> HTTP 500: Apple's answer to a wrong "
                              "vendor number too; check it first")
        else:
            raise ctx.fail("App Store sales report", r)
        _put_day(conn, "app_store", day.isoformat(), figures)
        out["days"] += 1
        out["last_day"] = out["last_day"] or day.isoformat()
        out["first_day"] = day.isoformat()
    return out


# --- Google Play ------------------------------------------------------------------------------

PLAY_NAMES = (("PILL_GROWTH_PLAY_KEY_B64", "pill-growth-play", "key_b64"),
              ("PILL_GROWTH_PLAY_BUCKET", "pill-growth-play", "bucket"))
PLAY_BUCKET_RE = re.compile(r"^pubsite_prod_[a-z0-9_]{1,60}$")
GOOGLE_TOKEN = "https://oauth2.googleapis.com/token"
PLAY_COLUMNS = {"Daily User Installs": "unsplit_downloads", "Daily Device Upgrades": "updates",
                "Daily User Uninstalls": "uninstalls"}


def google_play_config(ctx):
    """((service account's address, its key, bucket), where from) or NotConfigured. The key is the
    service account's JSON file in base64; the account needs only to read the bulk reports."""
    (key, bucket), source = _credentials(ctx, "Google Play bulk reports", PLAY_NAMES)
    what = "the Google Play service account key"
    try:
        account = json.loads(_b64(key, what))
        email, pem = account["client_email"], account["private_key"].encode()
    except (ValueError, LookupError, TypeError, AttributeError):
        raise GrowthError(f"{what} is not a service account's JSON file")
    bucket = bucket[len("gs://"):] if bucket.startswith("gs://") else bucket
    bucket = bucket.split("/")[0]
    if not PLAY_BUCKET_RE.match(bucket):
        raise GrowthError("the Google Play bucket must look like pubsite_prod_rev_0123456789")
    return (ctx.secret(clean_token(email, what)), _pem(pem, what), bucket), source


def parse_installs(raw):
    """{day: {metric: count}} of a monthly installs report, its countries added up."""
    what = "Google Play installs report"
    try:
        text = raw.decode("utf-16" if raw[:2] in (b"\xff\xfe", b"\xfe\xff") else "utf-8-sig")
    except UnicodeDecodeError:
        raise GrowthError(f"{what}: not a text file")
    rows = csv.DictReader(io.StringIO(text))
    need = {"Date", "Package Name"} | set(PLAY_COLUMNS)
    if not need <= set(rows.fieldnames or ()):
        raise GrowthError(f"{what}: no column {sorted(need - set(rows.fieldnames or ()))[0]!r}")
    out = {}
    for row in rows:
        if row["Package Name"] != PACKAGE:
            continue
        day = out.setdefault(parse_day(row["Date"], f"{what}: Date").isoformat(),
                             dict.fromkeys(PLAY_COLUMNS.values(), 0))
        for column, metric in PLAY_COLUMNS.items():
            try:
                day[metric] += int(row[column] or 0)
            except (TypeError, ValueError):
                raise GrowthError(f"{what}: {column} is not a number")
    return out


def pull_google_play(ctx, conn, today, days=LOOKBACK):
    """The installs reports of the months the last `days` days are in."""
    (email, pem, bucket), _ = google_play_config(ctx)
    issued = int(ctx.now().timestamp())
    assertion = signed_jwt(ctx, "RS256", {
        "iss": email, "aud": GOOGLE_TOKEN, "iat": issued, "exp": issued + 600,
        "scope": "https://www.googleapis.com/auth/devstorage.read_only"}, pem)
    r = ctx.request("POST", GOOGLE_TOKEN, {"Content-Type": "application/x-www-form-urlencoded"},
                    urllib.parse.urlencode({
                        "grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer",
                        "assertion": assertion}).encode(), what="Google OAuth token")
    if r.status != 200:
        raise ctx.fail("Google OAuth token", r)
    token = ctx.secret(clean_token(r.json("Google OAuth token").get("access_token") or "",
                                   "Google access token", "Google sent a malformed one"))
    first = today - _dt.timedelta(days=days)
    found, missing = {}, []
    for month in sorted({d[:7].replace("-", "") for d in db.day_list(first, today)}):
        name = f"stats/installs/installs_{PACKAGE}_{month}_country.csv"
        r = ctx.request("GET", f"https://storage.googleapis.com/storage/v1/b/{bucket}/o/"
                               f"{urllib.parse.quote(name, safe='')}?alt=media",
                        {"Authorization": f"Bearer {token}"}, what="Google Play installs report")
        if r.status == 404:              # a month Google has not started yet
            missing.append(month)
            continue
        if r.status != 200:
            raise ctx.fail("Google Play installs report", r)
        found.update(parse_installs(r.body))
    stored = []
    if found:
        # A day between two reported ones that Google leaves out had nothing to report.
        for day in db.day_list(max(min(found), first.isoformat()), max(found)):
            _put_day(conn, "google_play", day, found.get(day) or
                     dict.fromkeys(PLAY_COLUMNS.values(), 0))
            stored.append(day)
    return {"days": len(stored), "last_day": stored[-1] if stored else None,
            "first_day": stored[0] if stored else None, "months_missing": missing}


# --- F-Droid ----------------------------------------------------------------------------------

FDROID_HOST = "fdroid.pill.dev"
FDROID_ZONE = "pill.dev"
FDROID_MAX_DAYS = 30                     # Cloudflare keeps 31 days on every plan
FDROID_QUERY = """query ($zone: string, $from: Time, $to: Time, $host: string) {
  viewer { zones(filter: {zoneTag: $zone}) { httpRequestsAdaptiveGroups(limit: 1, filter: {
    datetime_geq: $from, datetime_lt: $to, clientRequestHTTPHost: $host,
    clientRequestPath_like: "/repo/%.apk", clientRequestHTTPMethodName: "GET",
    edgeResponseStatus: 200}) { count } } } }"""
_NO_ACCESS_RE = re.compile(r"(?i)does not have access|not authorized")


def fdroid_config(ctx, refresh=True):
    """(Cloudflare token, where from) or NotConfigured: the collector's own (wae.config)."""
    _account, token, source = wae.config(ctx, refresh)
    return ctx.secret(token), source


def _cf_error(r, out, what):
    """Raise for a Cloudflare answer that is an error. One this zone's plan or the token has no
    right to is NotConfigured: no later run would do better, and import-stores still works."""
    errors = out.get("errors") if isinstance(out, dict) else None
    said = "; ".join(str(e.get("message") or "") for e in errors or [] if isinstance(e, dict))
    if r.status == 403 or _NO_ACCESS_RE.search(said):
        raise NotConfigured(f"{what}: Cloudflare gives this zone or token no access; use "
                            "`growth.py import-stores`")
    if errors or r.status != 200:
        raise GrowthError(f"{what} -> HTTP {r.status}: {said[:200] or 'no reason given'}")


def pull_fdroid(ctx, conn, today, days=LOOKBACK):
    """Whole APKs served on each of the last `days` full days, one query a day."""
    token, _ = fdroid_config(ctx)
    auth = {"Authorization": f"Bearer {token}"}
    what = "Cloudflare zone"
    r = ctx.request("GET", f"{wae.API}/zones?name={FDROID_ZONE}", auth, what=what)
    out = r.json(what)
    _cf_error(r, out, what)
    zones = [z["id"] for z in out.get("result") or [] if z.get("name") == FDROID_ZONE]
    if not zones:
        raise NotConfigured(f"{what}: the token does not see {FDROID_ZONE}")
    what, stored = "F-Droid downloads (Cloudflare analytics)", []
    for back in range(1, min(days, FDROID_MAX_DAYS) + 1):
        day = today - _dt.timedelta(days=back)
        r = ctx.request("POST", f"{wae.API}/graphql", dict(auth, **{
            "Content-Type": "application/json"}), json.dumps({
                "query": FDROID_QUERY, "variables": {
                    "zone": zones[0], "host": FDROID_HOST, "from": f"{day}T00:00:00Z",
                    "to": f"{day + _dt.timedelta(days=1)}T00:00:00Z"}}).encode(), what=what)
        out = r.json(what)
        if stored and "older than" in json.dumps(out.get("errors") or ""):
            break                        # the end of what Cloudflare still has
        _cf_error(r, out, what)
        try:
            groups = out["data"]["viewer"]["zones"][0]["httpRequestsAdaptiveGroups"]
            count = sum(int(g["count"]) for g in groups)
        except (LookupError, TypeError, ValueError):
            raise GrowthError(f"{what}: answer has no count")
        _put_day(conn, "fdroid", day.isoformat(), {"unsplit_downloads": count})
        stored.append(day.isoformat())
    return {"days": len(stored), "last_day": stored[0], "first_day": stored[-1]}
