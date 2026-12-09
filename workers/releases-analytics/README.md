# releases.pill.dev Worker

Serves the `releases-pill-dev` R2 bucket and counts, in Workers Analytics
Engine, how often hubs check their channel, read What's New, fetch an install
script and download a release. Nothing else is kept and nothing is logged.

## What it serves

Every object exactly as stored: same bytes, same stored HTTP metadata
(`Content-Type`, `Cache-Control`, `Content-Disposition`, `Content-Encoding`,
...), plus `ETag`, `Last-Modified` and `Accept-Ranges: bytes`. An object stored
without a `Cache-Control` gets the release mirror's own values:
`public, max-age=31536000, immutable` under `v<ver>/`, `public, max-age=60`
for everything else (`channels/*`, `install.sh`).

- `GET` and `HEAD` only; anything else is `405` with `Allow: GET, HEAD`.
- A path that is empty, a directory, or holds `.`/`..` (encoded or not), empty
  segments, backslashes or control characters is a `404` with no bucket read.
- `If-None-Match` / `If-Modified-Since` give `304`; `If-Match` /
  `If-Unmodified-Since` give `412` (RFC 9110 order).
- One `Range: bytes=` range gives `206` with `Content-Range`; an unsatisfiable
  or malformed one `416` with `Content-Range: bytes */<size>`. Several ranges at
  once, a stale `If-Range` or another unit get the whole object (`200`).
- A whole `GET` goes through the edge cache (`caches.default`), keyed on the
  path alone so a query string cannot force an R2 read. Objects over 512 MiB
  (the Cache API's limit) or stored with a `Content-Encoding` are not cached.
  Ranges are read from R2 directly.
- A stored `Content-Encoding` body is sent with `encodeBody: "manual"`, so it
  is never encoded twice.

## What it counts

One data point in `pill_releases_analytics`, written in `ctx.waitUntil` after
the response, on cache hits and misses alike, for `GET` only:

| `kind` (index 1, blob 1) | Request | Counted on |
|---|---|---|
| `channel_check` | `channels/<channel>.json` | `200`, `304` |
| `whats_new_check` | `channels/<channel>-whats-new.json` | `200`, `304` |
| `install_script` | `install.sh`, `install.ps1` (top level or `v<ver>/`) | `200`, `304` |
| `artifact_download` | `v<ver>/<artifact>` | `200`, or `206` from byte 0 |

Not counted, but served: `HEAD`, every `.sig`, `manifest.json`, `SHA256SUMS`,
`*.sha256`, a `206` that does not start at byte 0 (the later chunks of a
resumable or parallel download), a `304` for an artifact, and anything outside
the paths above. A download is counted once per binary, not once per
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
| `blob6` | `format`: `dmg`, `deb`, `rpm`, `appimage`, `tar.gz`, `zip`, `sh`, `ps1`, `json`, `other` |
| `blob7` | `ua_version`: the hub's version from `pill-hub/<ver>` without `+build` (at most 48 characters), else `curl`, `brew`, `browser` or `other` |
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
address is hashed as its IPv4. Periods are UTC. With `RELEASES_SALT` unset, or
no address, the three hashes are empty strings: nothing about the address is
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

1. `wrangler secret put RELEASES_SALT` (a long random value; rotating it resets
   unique counts).
2. Uncomment the `routes` line in `wrangler.toml`. A route runs in front of the
   bucket's custom domain, so taking the route away again puts the bucket back
   in charge.
3. `wrangler deploy`, then check a `.dmg` range download, a channel `304` and
   the signed manifest byte for byte against the bucket.
