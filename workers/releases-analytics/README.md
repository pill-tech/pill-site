# releases.pill.dev Worker

Serves the `releases-pill-dev` R2 bucket and counts, in Workers Analytics
Engine, how often hubs check their channel, read What's New, fetch an install
script and download a release. Nothing else is kept and nothing is logged.

## What it serves

Every object exactly as stored: same bytes, same stored HTTP metadata
(`Content-Type`, `Cache-Control`, `Content-Disposition`, `Content-Encoding`,
...), plus `ETag`, `Last-Modified` and `Accept-Ranges: bytes`. An object stored
without a `Cache-Control` gets `public, max-age=31536000, immutable` only if it
is a release binary (a counted download under a `v<semver>/` directory), and
`public, max-age=60` otherwise: manifests, signatures and checksums included,
since re-signs rewrite them in place.

- `GET` and `HEAD` only; anything else is `405` with `Allow: GET, HEAD`.
- The path is decoded once. A key that is empty, a directory, or holds `.`/`..`
  segments (including ones made of encoded slashes, `..%2F`), empty segments,
  backslashes, control characters or bad percent-encoding is a `404` with no
  bucket read. A plain `/../` or `/%2e%2e/` is resolved by the URL parser before
  the Worker sees it, so it names a key inside the bucket like any other path.
- Preconditions are checked by the Worker, never handed to R2 (whose parser
  throws on a malformed `If-None-Match`): `If-None-Match` / `If-Modified-Since`
  give `304`, `If-Match` / `If-Unmodified-Since` `412`, in RFC 9110 order;
  malformed values are ignored. The unread body of a `304`/`412` is cancelled.
- One `Range: bytes=` range gives `206` with `Content-Range`; an unsatisfiable
  or malformed one `416` with `Content-Range: bytes */<size>`. Several ranges at
  once, a stale `If-Range` or another unit get the whole object (`200`). The
  ranged read is pinned to the ETag the headers came from
  (`onlyIf: { etagMatches }`): an object replaced in between is read again
  (once), never served as a mix of two versions; one that keeps changing is a
  `412`.
- Only release binaries go through the edge cache (`caches.default`): a whole
  `GET` of a counted download under `v<semver>/`. Manifests, `.sig`,
  `SHA256SUMS*`, `*.sha256`, `channels/*` and install scripts are always read
  from R2, so a re-sign or publish is visible at once and a `.json` is never
  paired with a `.sig` from another moment. The cache key is the decoded key,
  re-encoded segment by segment, so neither a query string nor another
  spelling of the path (`%2D`, `%76`) can force another R2 read. Binaries over
  512 MiB (the Cache API's limit) or stored with a `Content-Encoding` are not
  cached. Ranges are read from R2 directly.
- A stored `Content-Encoding` body is sent with `encodeBody: "manual"`, so it
  is never encoded twice.
- Every response, object or error (`200`, `206`, `304`, `404`, `405`, `412`,
  `416`), from R2 or the edge cache, carries `X-Content-Type-Options: nosniff`,
  `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`,
  `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'; sandbox`
  and `Strict-Transport-Security: max-age=31536000; includeSubDomains`
  (`SECURITY_HEADERS` in `http.ts`). They replace any stored value, and an
  edge cache hit is re-headed, so an entry cached before one of these headers
  was added or changed still goes out with the current values (a header
  dropped from the set would linger on entries cached before the drop).
- The entry point calls `ctx.passThroughOnException()`: an unexpected error
  falls through to the bucket's own custom domain instead of a 500.

## What it counts

One data point in `pill_releases_analytics`, written in `ctx.waitUntil` after
the response, on cache hits and misses alike, for `GET` only:

| `kind` (index 1, blob 1) | Request | Counted on |
|---|---|---|
| `channel_check` | `channels/<channel>.json` | `200`, `304` |
| `whats_new_check` | `channels/<channel>-whats-new.json` | `200`, `304` |
| `install_script` | `install.sh`, `install.ps1` (top level or `v<ver>/`) | `200`, `304` |
| `artifact_download` | `v<ver>/<artifact>` | `200`, or a `206` from byte 0 at least 64 KiB long (or the whole object) |

Not counted, but served: `HEAD`, every `.sig`, `manifest.json`, `SHA256SUMS`,
`*.sha256`, a `206` that does not start at byte 0 (the later chunks of a
resumable or parallel download), a `206` from byte 0 shorter than
`min(size, 64 KiB)` (a probe such as `bytes=0-0`), a `304` for an artifact,
and anything outside the paths above. A download is counted once per binary, not once per
manifest, signature, checksum and binary.

The column layout is a contract with the growth collector's SQL
(`ops/growth/`): never reorder, only append.

| Column | Value |
|---|---|
| `index1` | `kind` |
| `blob1` | `kind` |
| `blob2` | `channel`: `stable`, `redpill` (version holds `-redpill.`), `unknown` |
| `blob3` | `version` from `v<ver>/`, else empty |
| `blob4` | `os` from the file name: `macos`, `linux`, `windows`, `unknown` |
| `blob5` | `arch`: `aarch64`, `x86_64`, `universal`, `unknown` |
| `blob6` | `format`: `dmg`, `deb`, `rpm`, `appimage`, `tar.gz`, `zip`, `sh`, `ps1`, `json`, `tar`, `msi`, `exe`, `other` |
| `blob7` | `ua_version`: the hub's semver version from `pill-hub/<ver>` without `+build` (at most 48 characters); `hub` for a hub that sent no valid version (`pill-hub`, `pill-hub/`, junk after the slash); else `curl`, `wget`, `brew`, `browser` or `other` |
| `blob8` | `country`: Cloudflare's two-letter code, else `XX` |
| `blob9` | `day_hash`: `HMAC-SHA256(RELEASES_SALT, "d:" + YYYY-MM-DD + "\|" + address)`, first 16 hex characters |
| `blob10` | `week_hash`: the same over `"w:" + YYYY-Www` (ISO 8601 week) |
| `blob11` | `month_hash`: the same over `"m:" + YYYY-MM` |
| `blob12` | `artifact_name`: the file's base name, at most 96 characters |
| `double1` | `bytes`: the whole object's size (for a `206` too), `0` for a `304` |
| `double2` | `status_code` |

### Addresses

The client address (`CF-Connecting-IP`) is only ever an HMAC input: never
stored, logged or returned. An IPv6 address is cut to its `/64` first (one
host or household, however often its interface id rotates); an IPv4-mapped
address is hashed as its IPv4. Periods are UTC. `RELEASES_SALT` is trimmed and must
be at least 32 characters. With it unset or shorter, no address, or a key
import that fails (never cached, so the next request tries again), the three
hashes are empty strings: nothing about the address is
kept, rather than a hash anyone could reverse. Whoever holds the salt can test
a guessed address against a hash, so the salt stays a Worker secret.

Workers Logs and invocation logs are off in `wrangler.toml`.

## Developing

Node 22.18 or later. Run installs, the type check and the tests on the cloud
sandbox, not on a laptop:

```sh
npm ci
npm run typecheck   # src (with the real binding types) and test
npm test            # node:test, in-memory bucket, cache and dataset
npm run build       # wrangler deploy --dry-run --outdir dist
```

`src/bindings-check.ts` is never imported: it only proves at type-check time
that Cloudflare's `R2Bucket`, `AnalyticsEngineDataset`, `Cache` and
`ExecutionContext` fit the narrow interfaces `src/worker.ts` is written against.

## Deploying

Not from here until the owner approves the deploy slice. Then:

1. `wrangler secret put RELEASES_SALT` (a random value of at least 32
   characters, e.g. `openssl rand -hex 32`; rotating it resets unique counts).
2. Uncomment the `routes` line in `wrangler.toml`. A route runs in front of the
   bucket's custom domain, so taking the route away again puts the bucket back
   in charge.
3. `wrangler deploy`, then check a `.dmg` range download and resume, a channel
   `304`, a pinned `install.sh` (`PILL_VERSION`), and the signed manifest and
   its `.sig` byte for byte against the bucket.
