// The whole Worker against an in-memory bucket, edge cache and Analytics
// Engine: bytes and headers served as stored, only release binaries in the
// edge cache, cache hits that still count, ranges counted once, noise files
// never counted, and the exact data point.

import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";

import { SECURITY_HEADERS } from "../src/http.ts";
import { handle, MAX_CACHED_BYTES, type Bucket, type DataPoint, type EdgeCache, type Env, type StoredObject, type StoredObjectBody } from "../src/worker.ts";

const UPLOADED = new Date("2026-12-01T10:00:00Z");
const NOW = new Date("2026-12-09T08:30:00Z");
const SALT = "test-salt-0123456789abcdef0123456789";
const COHORT_SALT = "test-cohort-salt-fedcba9876543210fedcba";
const IP = "203.0.113.9";

interface Stored {
  bytes: Uint8Array;
  contentType?: string;
  cacheControl?: string;
  contentEncoding?: string;
  /** Any other headers `writeHttpMetadata` writes (a hostile or mistaken upload). */
  metadata?: Record<string, string>;
  /** Pretend size, for objects too large to build. */
  size?: number;
  /** Bumped on every replace: a new ETag. */
  rev?: number;
}

function randomBytes(n: number, seed = 1): Uint8Array {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = ((i + seed) * 2654435761) >>> 24;
  return out;
}

const text = (value: string) => new TextEncoder().encode(value);

const DMG = "v0.2.0/Pill-v0.2.0-macos-universal.dmg";
const DMG_BYTES = randomBytes(4096);
const TARBALL = "v0.2.0/pill-v0.2.0-linux-x86_64.tar.gz";
const TARBALL_BYTES = randomBytes(200_000, 7);
const CHANNEL_BYTES = text('{"channel":"stable","manifest_seq":7}\n');

function fixtures(): Record<string, Stored> {
  return {
    [DMG]: { bytes: DMG_BYTES, contentType: "application/x-apple-diskimage" },
    [TARBALL]: { bytes: TARBALL_BYTES, contentType: "application/x-tar", cacheControl: "public, max-age=31536000, immutable" },
    "v0.2.0/manifest.json": { bytes: text('{"version":"0.2.0"}\n'), contentType: "application/json", cacheControl: "public, max-age=31536000, immutable" },
    "v0.2.0/manifest.json.sig": { bytes: randomBytes(300, 2), cacheControl: "public, max-age=31536000, immutable" },
    "v0.2.0/SHA256SUMS": { bytes: text("abc  Pill-v0.2.0-macos-universal.dmg\n") },
    "v0.2.0/SHA256SUMS.sig": { bytes: randomBytes(300, 3) },
    "v0.2.0/Pill-v0.2.0-macos-universal.dmg.sha256": { bytes: randomBytes(64, 4) },
    "v0.2.0/pill-v0.2.0-linux-x86_64.tar.gz.sig": { bytes: randomBytes(300, 5) },
    "v0.1.1-redpill.2/pill-v0.1.1-redpill.2-linux-aarch64.tar.gz": { bytes: randomBytes(2048, 6), contentType: "application/gzip" },
    "v0.2.0/big.tar.gz": { bytes: randomBytes(16), size: MAX_CACHED_BYTES + 1 },
    "v0.2.0/notes.json.gz": { bytes: randomBytes(64, 8), contentType: "application/json", contentEncoding: "gzip" },
    "channels/stable.json": { bytes: CHANNEL_BYTES, contentType: "application/json", cacheControl: "public, max-age=60" },
    "channels/stable.json.sig": { bytes: randomBytes(300, 9), cacheControl: "public, max-age=60" },
    "channels/redpill-whats-new.json": { bytes: text('{"releases":[]}\n') },
    "install.sh": { bytes: text("#!/bin/sh\necho pill\n"), contentType: "text/x-shellscript" },
  };
}

const bareEtag = (key: string, rev = 1) => `${key.length.toString(16)}r${rev}`;
const etagOf = (key: string, rev = 1) => `"${bareEtag(key, rev)}"`;

function makeBucket(objects: Record<string, Stored>) {
  const calls: string[] = [];
  const counters = { canceled: 0 };
  let beforeRangedGet: ((key: string) => void) | null = null;
  const meta = (key: string): StoredObject | null => {
    const stored = objects[key];
    if (stored === undefined) return null;
    return {
      size: stored.size ?? stored.bytes.length,
      etag: bareEtag(key, stored.rev),
      httpEtag: etagOf(key, stored.rev),
      uploaded: UPLOADED,
      writeHttpMetadata(headers: Headers) {
        if (stored.contentType) headers.set("content-type", stored.contentType);
        if (stored.cacheControl) headers.set("cache-control", stored.cacheControl);
        if (stored.contentEncoding) headers.set("content-encoding", stored.contentEncoding);
        for (const [name, value] of Object.entries(stored.metadata ?? {})) headers.set(name, value);
      },
    };
  };
  const bucket: Bucket = {
    async head(key) {
      calls.push(`head ${key}`);
      return meta(key);
    },
    async get(key, options) {
      // workerd parses request headers strictly and throws on a malformed
      // If-None-Match; the Worker must never hand them to R2.
      if ((options?.onlyIf as unknown) instanceof Headers) throw new Error("Invalid ETag in if-none-match header");
      const range = options?.range;
      if (range && beforeRangedGet) beforeRangedGet(key);
      calls.push(range ? `get ${key} ${range.offset}+${range.length}` : `get ${key}`);
      const object = meta(key);
      const stored = objects[key];
      if (object === null || stored === undefined) return null;
      const pin = options?.onlyIf?.etagMatches;
      if (pin !== undefined && pin !== object.etag) return object;
      const bytes = range ? stored.bytes.slice(range.offset, range.offset + (range.length ?? stored.bytes.length)) : stored.bytes;
      const body = new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            controller.enqueue(new Uint8Array(bytes));
            controller.close();
          },
          cancel() {
            counters.canceled++;
          },
        },
        { highWaterMark: 0 },
      );
      const withBody: StoredObjectBody = { ...object, body };
      return withBody;
    },
  };
  return {
    bucket,
    calls,
    counters,
    onRangedGet(hook: ((key: string) => void) | null) {
      beforeRangedGet = hook;
    },
  };
}

function makeCache() {
  const store = new Map<string, { status: number; headers: [string, string][]; body: Uint8Array }>();
  const log: string[] = [];
  const cache: EdgeCache = {
    async match(request) {
      log.push(`match ${request.url}`);
      const entry = store.get(request.url);
      return entry ? new Response(entry.body.slice(), { status: entry.status, headers: entry.headers }) : undefined;
    },
    async put(request, response) {
      log.push(`put ${request.url}`);
      store.set(request.url, { status: response.status, headers: [...response.headers], body: new Uint8Array(await response.arrayBuffer()) });
    },
  };
  return { cache, store, log };
}

function harness(options: { salt?: string | undefined; cohortSalt?: string | undefined; analytics?: boolean; cache?: boolean } = {}) {
  const objects = fixtures();
  const { bucket, calls, counters, onRangedGet } = makeBucket(objects);
  const { cache, store, log } = makeCache();
  const points: DataPoint[] = [];
  const pending: Promise<unknown>[] = [];
  const env: Env = {
    RELEASES_BUCKET: bucket,
    ...(options.analytics === false ? {} : { RELEASES_ANALYTICS: { writeDataPoint: (p: DataPoint) => void points.push(p) } }),
    ...("salt" in options ? (options.salt === undefined ? {} : { RELEASES_SALT: options.salt }) : { RELEASES_SALT: SALT }),
    // Set unless a test says otherwise, so an empty cohort column is the gate's doing, not a missing secret's.
    ...("cohortSalt" in options ? (options.cohortSalt === undefined ? {} : { RELEASES_COHORT_SALT: options.cohortSalt }) : { RELEASES_COHORT_SALT: COHORT_SALT }),
  };
  const ctx = { waitUntil: (p: Promise<unknown>) => void pending.push(p) };
  const useCache = options.cache !== false;
  async function fetch(path: string, init: { method?: string; headers?: Record<string, string>; country?: string; cf?: object; at?: string } = {}) {
    const request = new Request(`https://releases.pill.dev${path}`, {
      method: init.method ?? "GET",
      headers: { "cf-connecting-ip": IP, "user-agent": "pill-hub/0.2.0+3f9c2ab", ...init.headers },
    });
    Object.defineProperty(request, "cf", { value: { country: init.country ?? "AE", ...init.cf } });
    const response = await handle(request, env, ctx, useCache ? cache : null, () => (init.at === undefined ? NOW : new Date(init.at)));
    const body = new Uint8Array(await response.arrayBuffer());
    // Everything the Worker left running (cache writes, data points).
    while (pending.length > 0) await Promise.all(pending.splice(0));
    return { response, body };
  }
  /** Rewrite an object in place, as a re-sign or publish does: new bytes, new ETag. */
  function replace(key: string, bytes: Uint8Array) {
    const stored = objects[key];
    assert.ok(stored, key);
    stored.bytes = bytes;
    stored.rev = (stored.rev ?? 1) + 1;
  }
  return { fetch, replace, points, calls, counters, store, log, onRangedGet, objects };
}

const hmac16 = (message: string, salt = SALT) => createHmac("sha256", salt).update(message).digest("hex").slice(0, 16);

test("a download: bytes and headers as stored, and one exact data point", async () => {
  const h = harness();
  const { response, body } = await h.fetch(`/${DMG}`);
  assert.equal(response.status, 200);
  assert.deepEqual(body, DMG_BYTES);
  assert.equal(response.headers.get("content-type"), "application/x-apple-diskimage");
  assert.equal(response.headers.get("content-length"), "4096");
  assert.equal(response.headers.get("cache-control"), "public, max-age=31536000, immutable");
  assert.equal(response.headers.get("accept-ranges"), "bytes");
  assert.equal(response.headers.get("etag"), etagOf(DMG));
  assert.equal(response.headers.get("last-modified"), UPLOADED.toUTCString());
  assert.deepEqual(h.points, [
    {
      indexes: ["artifact_download"],
      blobs: [
        "artifact_download",
        "stable",
        "0.2.0",
        "macos",
        "universal",
        "dmg",
        "0.2.0",
        "AE",
        hmac16(`d:2026-12-09|${IP}`),
        hmac16(`w:2026-W50|${IP}`),
        hmac16(`m:2026-12|${IP}`),
        "Pill-v0.2.0-macos-universal.dmg",
        "",
      ],
      doubles: [4096, 200],
    },
  ]);
  assert.equal(h.points[0]?.blobs.length, 13);
  assert.ok(!JSON.stringify(h.points).includes(IP), "no raw address in the data point");
});

test("a release binary: one R2 read, then edge cache hits under any spelling of its path, each still counted", async () => {
  const h = harness();
  await h.fetch(`/${DMG}`);
  assert.deepEqual(h.calls, [`get ${DMG}`]);
  assert.deepEqual([...h.store.keys()], [`https://releases.pill.dev/${DMG}`]);
  // Binaries are immutable: even rewritten in the bucket, the edge keeps serving the cached copy.
  h.replace(DMG, randomBytes(4096, 99));
  const spellings = [
    `/${DMG}`,
    `/${DMG}?cb=123`,
    "/v0.2.0/Pill%2Dv0.2.0-macos-universal.dmg",
    "/%76%30.2.0/Pill-v0.2.0-macos-universal.dmg",
    "/v0.2.0/Pill-v0.2.0-macos-universal%2Edmg?x=1",
  ];
  for (const path of spellings) {
    const { response, body } = await h.fetch(path);
    assert.equal(response.status, 200, path);
    assert.deepEqual(body, DMG_BYTES, path);
    assert.equal(response.headers.get("etag"), etagOf(DMG), path);
  }
  assert.deepEqual(h.calls, [`get ${DMG}`], "no further R2 reads");
  assert.equal(h.store.size, 1);
  assert.equal(h.points.length, 1 + spellings.length);
  for (const point of h.points) {
    assert.deepEqual(point.indexes, ["artifact_download"]);
    assert.deepEqual(point.doubles, [4096, 200]);
  }
});

test("manifests, signatures, checksums, channel files and install scripts never touch the edge cache", async () => {
  const keys = [
    "v0.2.0/manifest.json",
    "v0.2.0/manifest.json.sig",
    "v0.2.0/SHA256SUMS",
    "v0.2.0/SHA256SUMS.sig",
    "v0.2.0/Pill-v0.2.0-macos-universal.dmg.sha256",
    "channels/stable.json",
    "channels/stable.json.sig",
    "channels/redpill-whats-new.json",
    "install.sh",
  ];
  for (const key of keys) {
    const h = harness();
    const first = await h.fetch(`/${key}`);
    assert.equal(first.response.status, 200, key);
    // Re-signed or republished in place: the next read must see it at once.
    const fresh = text(`re-signed ${key}\n`);
    h.replace(key, fresh);
    const second = await h.fetch(`/${key}`);
    assert.equal(second.response.status, 200, key);
    assert.deepEqual(second.body, fresh, key);
    assert.equal(second.response.headers.get("etag"), etagOf(key, 2), key);
    assert.deepEqual(h.calls, [`get ${key}`, `get ${key}`], key);
    assert.equal(h.store.size, 0, key);
    assert.deepEqual(h.log, [], key);
  }
});

test("HEAD answers from R2 metadata and never counts", async () => {
  const h = harness();
  const { response, body } = await h.fetch(`/${DMG}`, { method: "HEAD" });
  assert.equal(response.status, 200);
  assert.equal(body.length, 0);
  assert.equal(response.headers.get("content-length"), "4096");
  assert.equal(response.headers.get("content-type"), "application/x-apple-diskimage");
  assert.deepEqual(h.calls, [`head ${DMG}`]);
  const channel = await h.fetch("/channels/stable.json", { method: "HEAD" });
  assert.equal(channel.response.status, 200);
  assert.equal(h.points.length, 0);
  const missing = await h.fetch("/v0.2.0/nope.dmg", { method: "HEAD" });
  assert.equal(missing.response.status, 404);
});

test("only GET and HEAD; bad paths and missing objects are 404s, never counted", async () => {
  const h = harness();
  for (const method of ["POST", "PUT", "DELETE", "OPTIONS", "PATCH"]) {
    const { response } = await h.fetch(`/${DMG}`, { method });
    assert.equal(response.status, 405, method);
    assert.equal(response.headers.get("allow"), "GET, HEAD");
  }
  // (A bare `/%2e%2e/` is resolved by the URL parser itself, to a key inside
  // the bucket.) Encoded slashes that would climb out are refused here.
  for (const path of ["/", "/v0.2.0/", "/..%2Fsecret", "/v0.2.0/%2E%2E%2F%2E%2E%2Fx", "/v0.2.0//x", "/v0.2.0/x%2F", "/a%5Cb", "/%E0%A4%A"]) {
    const { response } = await h.fetch(path);
    assert.equal(response.status, 404, path);
  }
  assert.deepEqual(h.calls, [], "no bucket read for a refused path");
  const missing = await h.fetch("/v0.2.0/Pill-v0.2.0-linux-x86_64.deb");
  assert.equal(missing.response.status, 404);
  assert.equal(h.points.length, 0);
});

test("channel checks count on 200 and on 304; a 304 cancels the unread body", async () => {
  const h = harness();
  const first = await h.fetch("/channels/stable.json");
  assert.equal(first.response.status, 200);
  assert.deepEqual(first.body, CHANNEL_BYTES);
  assert.equal(first.response.headers.get("cache-control"), "public, max-age=60");
  const etag = first.response.headers.get("etag");
  assert.equal(etag, etagOf("channels/stable.json"));

  const again = await h.fetch("/channels/stable.json", { headers: { "if-none-match": etag ?? "" } });
  assert.equal(again.response.status, 304);
  assert.equal(again.body.length, 0);
  assert.equal(again.response.headers.get("etag"), etag);
  assert.equal(again.response.headers.get("cache-control"), "public, max-age=60");
  assert.equal(h.counters.canceled, 1, "the R2 body of a 304 is cancelled, not leaked");

  const since = await h.fetch("/channels/stable.json", { headers: { "if-modified-since": UPLOADED.toUTCString() } });
  assert.equal(since.response.status, 304);

  assert.deepEqual(h.points.map((p) => [p.blobs[0], p.blobs[1], p.doubles]), [
    ["channel_check", "stable", [CHANNEL_BYTES.length, 200]],
    ["channel_check", "stable", [0, 304]],
    ["channel_check", "stable", [0, 304]],
  ]);
  assert.equal(h.points[0]?.blobs[11], "stable.json");
  assert.equal(h.points[0]?.blobs[5], "json");
});

test("a 304 for an artifact is not a download, from the cache or from R2", async () => {
  const h = harness();
  await h.fetch(`/${DMG}`);
  const cached = await h.fetch(`/${DMG}`, { headers: { "if-none-match": etagOf(DMG) } });
  assert.equal(cached.response.status, 304);
  const r2 = harness({ cache: false });
  const fromR2 = await r2.fetch(`/${DMG}`, { headers: { "if-none-match": `W/${etagOf(DMG)}` } });
  assert.equal(fromR2.response.status, 304);
  assert.equal(r2.counters.canceled, 1);
  assert.equal(h.points.length, 1);
  assert.equal(r2.points.length, 0);
});

test("malformed preconditions are ignored, never a 500, on a miss as on a hit", async () => {
  const malformed: Record<string, string>[] = [
    { "if-none-match": "abc123" },
    { "if-none-match": "W/abc, \"" },
    { "if-modified-since": "garbage" },
    { "if-unmodified-since": "garbage" },
    { "if-match": "*" },
  ];
  for (const path of ["/channels/stable.json", `/${DMG}`]) {
    for (const cache of [false, true]) {
      const h = harness({ cache });
      if (cache) await h.fetch(path);
      for (const headers of malformed) {
        const { response } = await h.fetch(path, { headers });
        assert.equal(response.status, 200, `${path} cache=${cache} ${JSON.stringify(headers)}`);
      }
    }
  }
});

test("If-Match failing is a 412, never counted, on every path", async () => {
  for (const cache of [true, false]) {
    for (const path of ["/channels/stable.json", `/${DMG}`]) {
      const h = harness({ cache });
      await h.fetch(path);
      const whole = await h.fetch(path, { headers: { "if-match": '"other"' } });
      assert.equal(whole.response.status, 412);
      const ranged = await h.fetch(path, { headers: { "if-match": '"other"', range: "bytes=0-1" } });
      assert.equal(ranged.response.status, 412);
      const head = await h.fetch(path, { method: "HEAD", headers: { "if-match": '"other"' } });
      assert.equal(head.response.status, 412);
      assert.deepEqual(h.points.map((p) => p.doubles[1]), [200]);
    }
  }
});

test("ranges: served exactly; a download counts once, from byte 0 and at least 64 KiB", async () => {
  const h = harness();
  const size = TARBALL_BYTES.length;
  const cases: [string, number, number, boolean][] = [
    ["bytes=0-0", 0, 0, false],
    ["bytes=0-1023", 0, 1023, false],
    ["bytes=0-65534", 0, 65534, false],
    ["bytes=0-65535", 0, 65535, true],
    ["bytes=65536-131071", 65536, 131071, false],
    ["bytes=131072-", 131072, size - 1, false],
    ["bytes=-1000", size - 1000, size - 1, false],
    ["bytes=0-", 0, size - 1, true],
  ];
  let expected = 0;
  for (const [range, start, end, counted] of cases) {
    const before = h.points.length;
    const { response, body } = await h.fetch(`/${TARBALL}`, { headers: { range } });
    assert.equal(response.status, 206, range);
    assert.equal(response.headers.get("content-range"), `bytes ${start}-${end}/${size}`, range);
    assert.equal(response.headers.get("content-length"), String(end - start + 1), range);
    assert.equal(response.headers.get("accept-ranges"), "bytes", range);
    assert.deepEqual(body, TARBALL_BYTES.slice(start, end + 1), range);
    assert.equal(h.points.length - before, counted ? 1 : 0, range);
    if (counted) expected++;
  }
  assert.equal(h.points.length, expected);
  for (const point of h.points) assert.deepEqual(point.doubles, [size, 206]);
  assert.ok(h.calls.includes(`get ${TARBALL} 65536+65536`));
  assert.deepEqual(h.log, [], "ranges do not touch the edge cache");

  // A file smaller than 64 KiB counts only when the range covers all of it.
  const small = harness();
  await small.fetch(`/${DMG}`, { headers: { range: "bytes=0-1023" } });
  assert.equal(small.points.length, 0);
  await small.fetch(`/${DMG}`, { headers: { range: "bytes=0-4095" } });
  await small.fetch(`/${DMG}`, { headers: { range: "bytes=0-" } });
  assert.deepEqual(small.points.map((p) => p.doubles), [
    [4096, 206],
    [4096, 206],
  ]);
});

test("a range is pinned to one version: replaced mid-read, it is served fresh, never mixed", async () => {
  const h = harness();
  const fresh = randomBytes(TARBALL_BYTES.length, 42);
  let swaps = 0;
  h.onRangedGet((key) => {
    if (swaps++ === 0) h.replace(key, fresh);
  });
  const { response, body } = await h.fetch(`/${TARBALL}`, { headers: { range: "bytes=1000-1999" } });
  assert.equal(response.status, 206);
  assert.equal(response.headers.get("etag"), etagOf(TARBALL, 2), "headers of the version served");
  assert.deepEqual(body, fresh.slice(1000, 2000), "bytes of that same version");
  assert.deepEqual(h.calls, [`head ${TARBALL}`, `get ${TARBALL} 1000+1000`, `head ${TARBALL}`, `get ${TARBALL} 1000+1000`]);

  // An object that keeps changing under every attempt: a clean 412.
  const churn = harness();
  churn.onRangedGet((key) => churn.replace(key, randomBytes(TARBALL_BYTES.length, Math.random() * 1000)));
  const gaveUp = await churn.fetch(`/${TARBALL}`, { headers: { range: "bytes=0-65535" } });
  assert.equal(gaveUp.response.status, 412);
  assert.equal(churn.points.length, 0);
});

test("ranges: 416 when unsatisfiable, whole when several or stale", async () => {
  const h = harness();
  for (const range of ["bytes=4096-", "bytes=9-1", "bytes=x-y"]) {
    const { response } = await h.fetch(`/${DMG}`, { headers: { range } });
    assert.equal(response.status, 416, range);
    assert.equal(response.headers.get("content-range"), "bytes */4096");
  }
  assert.equal(h.points.length, 0);

  const multi = await h.fetch(`/${DMG}`, { headers: { range: "bytes=0-1,10-20" } });
  assert.equal(multi.response.status, 200);
  assert.deepEqual(multi.body, DMG_BYTES);

  const stale = await h.fetch(`/${DMG}`, { headers: { range: "bytes=1024-2047", "if-range": '"old"' } });
  assert.equal(stale.response.status, 200);
  assert.deepEqual(stale.body, DMG_BYTES);

  const fresh = await h.fetch(`/${DMG}`, { headers: { range: "bytes=1024-2047", "if-range": etagOf(DMG) } });
  assert.equal(fresh.response.status, 206);

  const other = await h.fetch(`/${DMG}`, { headers: { range: "items=0-5" } });
  assert.equal(other.response.status, 200, "other range units are ignored");

  assert.deepEqual(h.points.map((p) => p.doubles[1]), [200, 200, 200]);
});

test("signatures, manifests and checksums are served but never counted", async () => {
  const h = harness();
  const files = fixtures();
  for (const key of ["v0.2.0/manifest.json", "v0.2.0/manifest.json.sig", "v0.2.0/SHA256SUMS", "v0.2.0/SHA256SUMS.sig", "v0.2.0/Pill-v0.2.0-macos-universal.dmg.sha256", "v0.2.0/pill-v0.2.0-linux-x86_64.tar.gz.sig", "channels/stable.json.sig"]) {
    const { response, body } = await h.fetch(`/${key}`);
    assert.equal(response.status, 200, key);
    assert.deepEqual(body, files[key]?.bytes, key);
  }
  assert.equal(h.points.length, 0);
});

test("What's New checks, install scripts, Redpill downloads and hubs without a version", async () => {
  const h = harness();
  await h.fetch("/channels/redpill-whats-new.json", { headers: { "user-agent": "pill-hub/0.1.1-redpill.2+deadbee" } });
  await h.fetch("/install.sh", { headers: { "user-agent": "curl/8.7.1" }, country: "DE" });
  await h.fetch("/v0.1.1-redpill.2/pill-v0.1.1-redpill.2-linux-aarch64.tar.gz", { headers: { "user-agent": "Mozilla/5.0 (X11; Linux x86_64)" } });
  await h.fetch("/channels/stable.json", { headers: { "user-agent": "pill-hub" } });
  await h.fetch("/channels/stable.json", { headers: { "user-agent": "pill-hub/" } });
  await h.fetch("/install.sh", { headers: { "user-agent": "Wget/1.21.4" } });
  assert.deepEqual(
    h.points.map((p) => [p.indexes[0], ...p.blobs.slice(0, 8), p.blobs[11]]),
    [
      ["whats_new_check", "whats_new_check", "redpill", "", "unknown", "unknown", "json", "0.1.1-redpill.2", "AE", "redpill-whats-new.json"],
      ["install_script", "install_script", "unknown", "", "unknown", "unknown", "sh", "curl", "DE", "install.sh"],
      ["artifact_download", "artifact_download", "redpill", "0.1.1-redpill.2", "linux", "aarch64", "tar.gz", "browser", "AE", "pill-v0.1.1-redpill.2-linux-aarch64.tar.gz"],
      ["channel_check", "channel_check", "stable", "", "unknown", "unknown", "json", "hub", "AE", "stable.json"],
      ["channel_check", "channel_check", "stable", "", "unknown", "unknown", "json", "hub", "AE", "stable.json"],
      ["install_script", "install_script", "unknown", "", "unknown", "unknown", "sh", "wget", "AE", "install.sh"],
    ],
  );
  // A What's New feed stored without a Cache-Control gets a minute.
  const feed = await h.fetch("/channels/redpill-whats-new.json");
  assert.equal(feed.response.headers.get("cache-control"), "public, max-age=60");
  // So does a manifest stored without one: only binaries are immutable.
  const r2 = harness({ cache: false });
  const sums = await r2.fetch("/v0.2.0/SHA256SUMS");
  assert.equal(sums.response.headers.get("cache-control"), "public, max-age=60");
});

test("bots, scanners, prefetches, Pill's own CI and dev hubs are served the same and never counted", async () => {
  const h = harness();
  const DOWNLOAD = "/v0.1.1-redpill.2/pill-v0.1.1-redpill.2-linux-aarch64.tar.gz";
  const paths = ["/channels/stable.json", "/channels/redpill-whats-new.json", "/install.sh", DOWNLOAD];
  const silent: { headers?: Record<string, string>; cf?: object }[] = [
    { headers: { "user-agent": "pill-ci/1" } },
    { headers: { "user-agent": "pill-sandbox" } },
    { headers: { "user-agent": "PILL-TEST/2.0 (linux)" } },
    { headers: { "user-agent": "pill-bench/0.4" } },
    { headers: { "user-agent": "pill-hub/0.1.0" } },
    { headers: { "user-agent": "pill-hub/0.1.0+3f9c2ab" } },
    { headers: { "user-agent": "Mozilla/5.0 (compatible; GPTBot/1.2; +https://openai.com/gptbot)" } },
    { headers: { "user-agent": "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0)" } },
    { headers: { "user-agent": "Mozilla/5.0 (compatible; Bytespider; spider-feedback@bytedance.com)" } },
    { headers: { "user-agent": "Mozilla/5.0 (compatible; CensysInspect/1.1)" } },
    { headers: { "user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 HeadlessChrome/141.0.0.0 Safari/537.36" } },
    { headers: { "user-agent": "Mozilla/5.0 (Macintosh) Playwright/1.50" } },
    { headers: { "user-agent": "facebookexternalhit/1.1" } },
    { headers: { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", "sec-purpose": "prefetch" } },
    { headers: { "user-agent": "curl/8.7.1" }, cf: { botManagement: { verifiedBot: true } } },
  ];
  for (const init of silent) {
    for (const path of paths) {
      const { response } = await h.fetch(path, init);
      assert.equal(response.status, 200, `${path} ${JSON.stringify(init)}`);
    }
  }
  // (length, not deepEqual: an assertion against [] would narrow the array to never[])
  assert.equal(h.points.length, 0);
  // Real installs, hubs and browsers still count, verified-bot flag false or absent.
  await h.fetch("/install.sh", { headers: { "user-agent": "curl/8.7.1" }, cf: { botManagement: { verifiedBot: false } } });
  await h.fetch("/install.sh", { headers: { "user-agent": "Wget/1.21.4" } });
  await h.fetch(DOWNLOAD, { headers: { "user-agent": "curl/8.7.1" } });
  await h.fetch("/channels/stable.json", { headers: { "user-agent": "pill-hub/0.1.1" } });
  await h.fetch(DOWNLOAD, { headers: { "user-agent": "Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0" } });
  assert.deepEqual(
    h.points.map((p) => [p.blobs[0], p.blobs[6]]),
    [
      ["install_script", "curl"],
      ["install_script", "wget"],
      ["artifact_download", "curl"],
      ["channel_check", "0.1.1"],
      ["artifact_download", "browser"],
    ],
  );
});

test("pill-node's VM image and channel fetches are served intact and never counted", async () => {
  const h = harness();
  const IMAGE = "v0.2.0/pill-vm-image-v0.2.0-linux-aarch64.tar.gz";
  const IMAGE_BYTES = randomBytes(150_000, 11);
  const REDPILL_BYTES = text('{"channel":"redpill","manifest_seq":3}\n');
  h.objects[IMAGE] = { bytes: IMAGE_BYTES, contentType: "application/gzip", cacheControl: "public, max-age=31536000, immutable" };
  h.objects["channels/redpill.json"] = { bytes: REDPILL_BYTES, contentType: "application/json", cacheControl: "public, max-age=60" };
  const node = { headers: { "user-agent": "pill-node/0.2.0" } };
  // Each is fetched twice: the image is an edge-cache miss, then a hit; the
  // channel file is never edge-cached (rewritten in place), so both its reads
  // go to R2.
  for (const [path, bytes] of [[`/${IMAGE}`, IMAGE_BYTES], ["/channels/redpill.json", REDPILL_BYTES]] as const) {
    for (const pass of ["first", "second"]) {
      const { response, body } = await h.fetch(path, node);
      assert.equal(response.status, 200, `${path} ${pass}`);
      assert.deepEqual(body, bytes, `${path} ${pass}`);
      assert.equal(response.headers.get("content-length"), String(bytes.length), `${path} ${pass}`);
    }
  }
  assert.deepEqual(h.calls, [`get ${IMAGE}`, "get channels/redpill.json", "get channels/redpill.json"]);
  for (const ua of ["pill-node/0.1.1-redpill.27", "pill-node/0.1.0", "pill-node"]) {
    assert.equal((await h.fetch(`/${IMAGE}`, { headers: { "user-agent": ua } })).response.status, 200, ua);
  }
  // (length, not deepEqual: an assertion against [] would narrow the array to never[])
  assert.equal(h.points.length, 0);
  // The same files fetched by a hub still count.
  await h.fetch(`/${IMAGE}`, { headers: { "user-agent": "pill-hub/0.2.0" } });
  await h.fetch("/channels/redpill.json", { headers: { "user-agent": "pill-hub/0.2.0" } });
  assert.deepEqual(h.points.map((p) => [p.blobs[0], p.blobs[6]]), [
    ["artifact_download", "0.2.0"],
    ["channel_check", "0.2.0"],
  ]);
});

test("desktop auto-updates: written as desktop, edge-cached like any binary; a dev shell is never counted", async () => {
  const h = harness();
  const UPDATE = "v1.0.1/pill-desktop-v1.0.1-macos-universal.tar.gz";
  const UPDATE_BYTES = randomBytes(120_000, 12);
  const CLI = "v1.0.1/pill-v1.0.1-linux-x86_64.tar.gz";
  const CLI_BYTES = randomBytes(90_000, 13);
  h.objects[UPDATE] = { bytes: UPDATE_BYTES, contentType: "application/gzip", cacheControl: "public, max-age=31536000, immutable" };
  h.objects[CLI] = { bytes: CLI_BYTES, contentType: "application/gzip", cacheControl: "public, max-age=31536000, immutable" };
  // A v1.0.0 shell (plain ureq) and a fixed one (pill-desktop/<ver>): a miss, then a hit.
  for (const ua of ["ureq/2.12.1", "pill-desktop/1.0.0"]) {
    const { response, body } = await h.fetch(`/${UPDATE}`, { headers: { "user-agent": ua } });
    assert.equal(response.status, 200, ua);
    assert.deepEqual(body, UPDATE_BYTES, ua);
  }
  assert.deepEqual(h.calls, [`get ${UPDATE}`], "the second fetch came from the edge cache");
  assert.ok(h.store.has(`https://releases.pill.dev/${UPDATE}`));
  // A cargo-build dev shell is served the same but never counted.
  assert.equal((await h.fetch(`/${UPDATE}`, { headers: { "user-agent": "pill-desktop/0.1.0" } })).response.status, 200);
  // The desktop app's channel check is desktop too; a CLI tarball by curl stays curl.
  await h.fetch("/channels/stable.json", { headers: { "user-agent": "pill-desktop/1.0.0+3f9c2ab" } });
  await h.fetch(`/${CLI}`, { headers: { "user-agent": "curl/8.7.1" } });
  assert.deepEqual(h.points.map((p) => [p.blobs[0], p.blobs[6], p.blobs[11]]), [
    ["artifact_download", "desktop", "pill-desktop-v1.0.1-macos-universal.tar.gz"],
    ["artifact_download", "desktop", "pill-desktop-v1.0.1-macos-universal.tar.gz"],
    ["channel_check", "desktop", "stable.json"],
    ["artifact_download", "curl", "pill-v1.0.1-linux-x86_64.tar.gz"],
  ]);
});

test("mobile UI bundles: written as mobile with no app version, edge-cached and immutable; a dev build is never counted", async () => {
  const h = harness();
  const BUNDLE = "v1.0.2/pill-web-ui-v1.0.2.zip";
  const BUNDLE_BYTES = randomBytes(130_000, 14);
  const SIG_BYTES = randomBytes(64, 15);
  // Stored without a Cache-Control, so the Worker's own default is what is checked.
  h.objects[BUNDLE] = { bytes: BUNDLE_BYTES, contentType: "application/zip" };
  h.objects[`${BUNDLE}.sig`] = { bytes: SIG_BYTES };
  h.objects["channels/stable.json.sig"] = { bytes: SIG_BYTES };
  // The app, then two plain clients: one R2 read, then the edge cache.
  for (const ua of ["pill-mobile/1.0.1", "curl/8.7.1", "okhttp/4.12.0"]) {
    const { response, body } = await h.fetch(`/${BUNDLE}`, { headers: { "user-agent": ua } });
    assert.equal(response.status, 200, ua);
    assert.deepEqual(body, BUNDLE_BYTES, ua);
    assert.equal(response.headers.get("cache-control"), "public, max-age=31536000, immutable", ua);
    assert.equal(response.headers.get("set-cookie"), null, ua);
  }
  assert.deepEqual(h.calls, [`get ${BUNDLE}`], "one R2 read, the rest from the edge cache");
  assert.ok(h.store.has(`https://releases.pill.dev/${BUNDLE}`));
  // A dev build is served the same but never counted.
  const dev = await h.fetch(`/${BUNDLE}`, { headers: { "user-agent": "pill-mobile/0.1.0" } });
  assert.deepEqual([dev.response.status, dev.body], [200, BUNDLE_BYTES]);
  // The signatures are read fresh and never counted; the channel check is, as mobile.
  const app = { headers: { "user-agent": "pill-mobile/1.0.1" } };
  for (const path of [`/${BUNDLE}.sig`, "/channels/stable.json.sig", "/channels/stable.json"]) {
    const { response } = await h.fetch(path, app);
    assert.equal(response.status, 200, path);
    assert.notEqual(response.headers.get("cache-control"), "public, max-age=31536000, immutable", path);
  }
  assert.deepEqual([...h.store.keys()], [`https://releases.pill.dev/${BUNDLE}`], "only the bundle is edge-cached");
  assert.deepEqual(h.points.map((p) => [p.blobs[0], p.blobs[1], p.blobs[2], p.blobs[6], p.blobs[11]]), [
    ["artifact_download", "stable", "1.0.2", "mobile", "pill-web-ui-v1.0.2.zip"],
    ["artifact_download", "stable", "1.0.2", "mobile", "pill-web-ui-v1.0.2.zip"],
    ["artifact_download", "stable", "1.0.2", "mobile", "pill-web-ui-v1.0.2.zip"],
    ["channel_check", "stable", "", "mobile", "stable.json"],
  ]);
  // Neither the User-Agent nor the app's own version (1.0.1) is in anything written.
  assert.doesNotMatch(JSON.stringify(h.points), /pill-mobile|1\.0\.1|okhttp|curl/);
});

test("without a usable salt or an address, hashes are empty; without the dataset, nothing breaks", async () => {
  for (const salt of [undefined, "", "   ", "short-salt", "x".repeat(31), `  ${"x".repeat(31)}\n`]) {
    const unsalted = harness({ salt });
    await unsalted.fetch(`/${DMG}`);
    assert.deepEqual(unsalted.points[0]?.blobs.slice(8, 11), ["", "", ""], JSON.stringify(salt));
  }
  const padded = harness({ salt: `  ${SALT}\n` });
  await padded.fetch(`/${DMG}`);
  assert.equal(padded.points[0]?.blobs[8], hmac16(`d:2026-12-09|${IP}`), "a padded salt keys like the trimmed one");

  const noAddress = harness();
  await noAddress.fetch(`/${DMG}`, { headers: { "cf-connecting-ip": "" } });
  assert.deepEqual(noAddress.points[0]?.blobs.slice(8, 11), ["", "", ""]);

  const noCountry = harness();
  await noCountry.fetch(`/${DMG}`, { country: "" });
  assert.equal(noCountry.points[0]?.blobs[7], "XX");

  const dark = harness({ analytics: false });
  const { response, body } = await dark.fetch(`/${DMG}`);
  assert.equal(response.status, 200);
  assert.deepEqual(body, DMG_BYTES);
});

// blob13 in the collector's SQL.
const COHORT = 12;

test("a Hub's check: the cohort hash is the last column, after the twelve that were there", async () => {
  const h = harness();
  await h.fetch("/channels/stable.json", { headers: { "user-agent": "pill-hub/1.0.4" } });
  assert.deepEqual(h.points, [
    {
      indexes: ["channel_check"],
      blobs: [
        ...["channel_check", "stable", "", "unknown", "unknown", "json", "1.0.4", "AE"],
        ...[hmac16(`d:2026-12-09|${IP}`), hmac16(`w:2026-W50|${IP}`), hmac16(`m:2026-12|${IP}`)],
        "stable.json",
        hmac16(`c|${IP}`, COHORT_SALT),
      ],
      doubles: [CHANNEL_BYTES.length, 200],
    },
  ]);
  assert.ok(!JSON.stringify(h.points).includes(IP), "no raw address in the data point");
});

test("the cohort hash stays the same across days, weeks, months and years, on both checks, with or without a version", async () => {
  const h = harness();
  const days = ["2026-12-09T08:30:00Z", "2026-12-10T08:30:00Z", "2026-12-16T08:30:00Z", "2026-12-31T23:59:59Z", "2027-01-01T00:00:00Z", "2027-11-30T12:00:00Z"];
  for (const at of days) {
    for (const ua of ["pill-hub/1.0.4", "pill-hub"]) {
      for (const path of ["/channels/stable.json", "/channels/redpill-whats-new.json"]) await h.fetch(path, { headers: { "user-agent": ua }, at });
    }
  }
  assert.equal(h.points.length, days.length * 4);
  const cohort = hmac16(`c|${IP}`, COHORT_SALT);
  assert.match(cohort, /^[0-9a-f]{16}$/);
  for (const p of h.points) {
    assert.equal(p.blobs[COHORT], cohort);
    assert.ok(!p.blobs.slice(8, 11).includes(cohort), "never one of the rotating hashes");
  }
  // The others still rotate: a day each, and the three months those days are in.
  assert.equal(new Set(h.points.map((p) => p.blobs[8])).size, days.length);
  assert.equal(new Set(h.points.map((p) => p.blobs[10])).size, 3);
  // A 304 is a live Hub too, and the same one.
  await h.fetch("/channels/stable.json", { headers: { "user-agent": "pill-hub/1.0.4", "if-none-match": etagOf("channels/stable.json") } });
  assert.deepEqual([h.points.at(-1)?.doubles[1], h.points.at(-1)?.blobs[COHORT]], [304, cohort]);
});

test("nothing but a Hub's check is ever hashed with the cohort salt", async () => {
  // A salt no other test uses: its key would have to be imported here first.
  const cohortSalt = "only-this-test-uses-this-cohort-salt-01";
  const h = harness({ cohortSalt });
  const CHECKS = ["/channels/stable.json", "/channels/redpill-whats-new.json"];
  const FILES = [`/${DMG}`, `/${TARBALL}`, "/install.sh"];
  const subtle = crypto.subtle as unknown as { importKey: (...args: unknown[]) => Promise<unknown> };
  const original = subtle.importKey;
  const imported: string[] = [];
  subtle.importKey = (...args) => {
    imported.push(new TextDecoder().decode(args[1] as Uint8Array));
    return original.apply(crypto.subtle, args);
  };
  try {
    for (const ua of ["pill-mobile/1.0.4", "pill-desktop/1.0.4", "ureq/2.12.1", "curl/8.7", "Wget/1.21.4", "Homebrew/4.4.0", "Mozilla/5.0", "something-else/1", "", "pill-hub/", "pill-hub/dev"]) {
      for (const path of [...CHECKS, ...FILES]) {
        const before = h.points.length;
        await h.fetch(path, { headers: { "user-agent": ua } });
        assert.equal(h.points.length, before + 1, `${ua} ${path} is counted`);
        assert.equal(h.points.at(-1)?.blobs.length, 13);
        assert.equal(h.points.at(-1)?.blobs[COHORT], "", `${ua} ${path}`);
        assert.match(h.points.at(-1)?.blobs[8] ?? "", /^[0-9a-f]{16}$/, `${ua} ${path} keeps its rotating hashes`);
      }
    }
    // A Hub's own downloads and install scripts.
    for (const path of FILES) {
      await h.fetch(path, { headers: { "user-agent": "pill-hub/1.0.4" } });
      assert.equal(h.points.at(-1)?.blobs[6], "1.0.4");
      assert.equal(h.points.at(-1)?.blobs[COHORT], "", path);
    }
    // Not written at all, so never hashed either.
    const counted = h.points.length;
    for (const ua of ["pill-node/1.0.4", "pill-node", "pill-hub/0.1.0", "pill-hub/0.1.0+3f9c2ab", "pill-ci/1", "pill-hub/1.0.4 (compatible; GPTBot/1.2)"]) {
      for (const path of [...CHECKS, ...FILES]) await h.fetch(path, { headers: { "user-agent": ua } });
    }
    assert.equal(h.points.length, counted);
    assert.ok(!imported.includes(cohortSalt), "the cohort salt was never keyed with");
    await h.fetch("/channels/stable.json", { headers: { "user-agent": "pill-hub/1.0.4" } });
    assert.equal(h.points.at(-1)?.blobs[COHORT], hmac16(`c|${IP}`, cohortSalt));
    assert.ok(imported.includes(cohortSalt), "a Hub's check is what keys with it");
  } finally {
    subtle.importKey = original;
  }
});

test("each salt works without the other: a missing or short one empties only its own columns", async () => {
  const hub = { headers: { "user-agent": "pill-hub/1.0.4" } };
  const rotating = [hmac16(`d:2026-12-09|${IP}`), hmac16(`w:2026-W50|${IP}`), hmac16(`m:2026-12|${IP}`)];
  const cohort = hmac16(`c|${IP}`, COHORT_SALT);
  for (const bad of [undefined, "", "   ", "short-salt", "x".repeat(31), `  ${"x".repeat(31)}\n`]) {
    const noCohort = harness({ cohortSalt: bad });
    await noCohort.fetch("/channels/stable.json", hub);
    assert.deepEqual([...(noCohort.points[0]?.blobs.slice(8, 11) ?? []), noCohort.points[0]?.blobs[COHORT]], [...rotating, ""], JSON.stringify(bad));
    const noRotating = harness({ salt: bad });
    await noRotating.fetch("/channels/stable.json", hub);
    assert.deepEqual([...(noRotating.points[0]?.blobs.slice(8, 11) ?? []), noRotating.points[0]?.blobs[COHORT]], ["", "", "", cohort], JSON.stringify(bad));
  }
  const otherSalt = harness({ salt: "another-rotating-salt-0123456789abcdef" });
  await otherSalt.fetch("/channels/stable.json", hub);
  assert.notEqual(otherSalt.points[0]?.blobs[8], rotating[0]);
  assert.equal(otherSalt.points[0]?.blobs[COHORT], cohort, "the rotating salt has no part in it");
  const padded = harness({ cohortSalt: `  ${COHORT_SALT}\n` });
  await padded.fetch("/channels/stable.json", hub);
  assert.equal(padded.points[0]?.blobs[COHORT], cohort, "a padded salt keys like the trimmed one");
});

test("the cohort hash takes an address as the others do: IPv6 as its /64, mapped IPv4 unwrapped, none at all empty", async () => {
  const h = harness();
  const check = async (ip: string) => {
    await h.fetch("/channels/stable.json", { headers: { "user-agent": "pill-hub/1.0.4", "cf-connecting-ip": ip } });
    const blobs = h.points.at(-1)?.blobs ?? [];
    return [blobs[8], blobs[COHORT]];
  };
  const v6 = [hmac16("d:2026-12-09|2001:db8:1:2::/64"), hmac16("c|2001:db8:1:2::/64", COHORT_SALT)];
  assert.deepEqual(await check("2001:db8:1:2:aaaa::1"), v6);
  assert.deepEqual(await check("2001:db8:1:2:bbbb:cccc:dddd:eeee"), v6);
  const v4 = [hmac16(`d:2026-12-09|${IP}`), hmac16(`c|${IP}`, COHORT_SALT)];
  assert.deepEqual(await check(`::ffff:${IP}`), v4);
  assert.deepEqual(await check(IP), v4);
  assert.deepEqual(await check(""), ["", ""]);
  assert.doesNotMatch(JSON.stringify(h.points), /203\.0\.113|2001:db8/i);
});

test("too large or already encoded binaries are not put in the edge cache", async () => {
  const h = harness();
  const big = await h.fetch("/v0.2.0/big.tar.gz");
  assert.equal(big.response.status, 200);
  const encoded = await h.fetch("/v0.2.0/notes.json.gz");
  assert.equal(encoded.response.headers.get("content-encoding"), "gzip");
  assert.deepEqual(encoded.body, fixtures()["v0.2.0/notes.json.gz"]?.bytes, "encoded bytes passed through untouched");
  assert.equal(h.store.size, 0);
  assert.ok(!h.log.some((line) => line.startsWith("put ")));
});

test("the entry module exports only its handler, falls through on exceptions and uses the edge cache", async () => {
  const entry = await import("../src/index.ts");
  assert.deepEqual(Object.keys(entry), ["default"]);
  assert.equal(typeof entry.default.fetch, "function");

  const { bucket } = makeBucket(fixtures());
  const { cache, log } = makeCache();
  const global = globalThis as unknown as { caches?: unknown };
  const before = global.caches;
  global.caches = { default: cache };
  let passThrough = 0;
  const pending: Promise<unknown>[] = [];
  try {
    const response = await entry.default.fetch(new Request(`https://releases.pill.dev/${DMG}`), { RELEASES_BUCKET: bucket }, {
      waitUntil: (p: Promise<unknown>) => void pending.push(p),
      passThroughOnException: () => void passThrough++,
    });
    assert.deepEqual(new Uint8Array(await response.arrayBuffer()), DMG_BYTES);
    await Promise.all(pending);
  } finally {
    global.caches = before;
  }
  assert.equal(passThrough, 1);
  assert.deepEqual(log, [`match https://releases.pill.dev/${DMG}`, `put https://releases.pill.dev/${DMG}`]);
});

const EXPECTED_SECURITY_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'; sandbox",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
};

function assertSecure(response: Response, label: string) {
  for (const [name, value] of Object.entries(EXPECTED_SECURITY_HEADERS)) {
    assert.equal(response.headers.get(name), value, `${label}: ${name}`);
  }
}

test("the security header set is exactly the hardened one", () => {
  assert.deepEqual({ ...SECURITY_HEADERS }, EXPECTED_SECURITY_HEADERS);
  assert.ok(Object.isFrozen(SECURITY_HEADERS));
});

test("every object response carries the security headers: miss, hit, HEAD, range, 304", async () => {
  const h = harness();
  const miss = await h.fetch(`/${DMG}`);
  assert.equal(miss.response.status, 200);
  assertSecure(miss.response, "artifact 200 from R2");
  assert.ok(h.log.includes(`put https://releases.pill.dev/${DMG}`));

  const hit = await h.fetch(`/${DMG}`);
  assert.equal(hit.response.status, 200);
  assert.deepEqual(hit.body, DMG_BYTES);
  assert.equal(hit.response.headers.get("content-length"), "4096");
  assertSecure(hit.response, "artifact 200 from the edge cache");

  const hitNotModified = await h.fetch(`/${DMG}`, { headers: { "if-none-match": etagOf(DMG) } });
  assert.equal(hitNotModified.response.status, 304);
  assertSecure(hitNotModified.response, "artifact 304 from the edge cache");

  for (const path of ["/channels/stable.json", "/channels/redpill-whats-new.json", "/install.sh", "/v0.2.0/manifest.json.sig", "/v0.2.0/notes.json.gz"]) {
    const whole = await h.fetch(path);
    assert.equal(whole.response.status, 200, path);
    assertSecure(whole.response, `${path} 200`);
    const head = await h.fetch(path, { method: "HEAD" });
    assert.equal(head.response.status, 200, path);
    assertSecure(head.response, `${path} HEAD`);
    const notModified = await h.fetch(path, { headers: { "if-none-match": etagOf(path.slice(1)) } });
    assert.equal(notModified.response.status, 304, path);
    assertSecure(notModified.response, `${path} 304`);
    const headNotModified = await h.fetch(path, { method: "HEAD", headers: { "if-none-match": etagOf(path.slice(1)) } });
    assert.equal(headNotModified.response.status, 304, path);
    assertSecure(headNotModified.response, `${path} HEAD 304`);
  }

  const ranged = await h.fetch(`/${TARBALL}`, { headers: { range: "bytes=0-1023" } });
  assert.equal(ranged.response.status, 206);
  assertSecure(ranged.response, "206");
  const rangedNotModified = await h.fetch(`/${TARBALL}`, { headers: { range: "bytes=0-1023", "if-none-match": etagOf(TARBALL) } });
  assert.equal(rangedNotModified.response.status, 304);
  assertSecure(rangedNotModified.response, "ranged 304");

  // Stored metadata still comes through beside them.
  assert.equal(miss.response.headers.get("content-type"), "application/x-apple-diskimage");
  assert.equal(miss.response.headers.get("etag"), etagOf(DMG));
});

test("an edge cache entry stored before the security headers is served with them", async () => {
  const h = harness();
  h.store.set(`https://releases.pill.dev/${DMG}`, {
    status: 200,
    headers: [
      ["content-type", "application/x-apple-diskimage"],
      ["content-length", "4096"],
      ["etag", etagOf(DMG)],
      ["last-modified", UPLOADED.toUTCString()],
      ["cache-control", "public, max-age=31536000, immutable"],
      ["accept-ranges", "bytes"],
      ["x-frame-options", "SAMEORIGIN"],
    ],
    body: DMG_BYTES,
  });
  const { response, body } = await h.fetch(`/${DMG}`);
  assert.equal(response.status, 200);
  assert.deepEqual(body, DMG_BYTES);
  assert.deepEqual(h.calls, [], "served from the edge cache, no R2 read");
  assertSecure(response, "pre-existing cache entry");
  assert.equal(response.headers.get("etag"), etagOf(DMG));
  assert.equal(response.headers.get("content-length"), "4096");
  assert.equal(h.points.length, 1, "still counted");

  const stale = await h.fetch(`/${DMG}`, { headers: { "if-none-match": etagOf(DMG) } });
  assert.equal(stale.response.status, 304);
  assertSecure(stale.response, "pre-existing cache entry, 304");
});

test("every error response carries the security headers: 404, 405, 412, 416", async () => {
  const h = harness();
  const cases: [string, { method?: string; headers?: Record<string, string> }, number][] = [
    ["/v0.2.0/missing.dmg", {}, 404],
    ["/v0.2.0/missing.dmg", { method: "HEAD" }, 404],
    ["/v0.2.0/missing.dmg", { headers: { range: "bytes=0-1" } }, 404],
    ["/", {}, 404],
    ["/v0.2.0/", {}, 404],
    ["/v0.2.0/..%2Fsecret", {}, 404],
    [`/${DMG}`, { method: "POST" }, 405],
    [`/${DMG}`, { method: "PUT" }, 405],
    [`/${DMG}`, { headers: { "if-match": '"other"' } }, 412],
    [`/${DMG}`, { method: "HEAD", headers: { "if-match": '"other"' } }, 412],
    [`/${TARBALL}`, { headers: { "if-match": '"other"', range: "bytes=0-1" } }, 412],
    ["/channels/stable.json", { headers: { "if-match": '"other"' } }, 412],
    [`/${TARBALL}`, { headers: { range: "bytes=999999999-" } }, 416],
  ];
  for (const [path, init, status] of cases) {
    const { response } = await h.fetch(path, init);
    const label = `${init.method ?? "GET"} ${path} ${JSON.stringify(init.headers ?? {})}`;
    assert.equal(response.status, status, label);
    assertSecure(response, label);
    assert.equal(response.headers.get("cache-control"), "no-store", label);
  }

  // The 412 after a range read that keeps losing to a replace.
  const churn = harness();
  churn.onRangedGet((key) => churn.replace(key, randomBytes(TARBALL_BYTES.length, Math.random() * 1000)));
  const gaveUp = await churn.fetch(`/${TARBALL}`, { headers: { range: "bytes=0-65535" } });
  assert.equal(gaveUp.response.status, 412);
  assertSecure(gaveUp.response, "412 after churn");
});

test("the entry module's responses carry the security headers", async () => {
  const entry = await import("../src/index.ts");
  const { bucket } = makeBucket(fixtures());
  const { cache } = makeCache();
  const global = globalThis as unknown as { caches?: unknown };
  const before = global.caches;
  global.caches = { default: cache };
  try {
    const ctx = { waitUntil: (_: Promise<unknown>) => undefined, passThroughOnException: () => undefined };
    const ok = await entry.default.fetch(new Request("https://releases.pill.dev/channels/stable.json"), { RELEASES_BUCKET: bucket }, ctx);
    assert.equal(ok.status, 200);
    assertSecure(ok, "entry 200");
    const missing = await entry.default.fetch(new Request("https://releases.pill.dev/nope.json"), { RELEASES_BUCKET: bucket }, ctx);
    assert.equal(missing.status, 404);
    assertSecure(missing, "entry 404");
  } finally {
    global.caches = before;
  }
});

test("R2 object metadata can never weaken or drop the security headers", async () => {
  const h = harness();
  const weak = {
    "x-content-type-options": "sniff",
    "x-frame-options": "ALLOWALL",
    "referrer-policy": "unsafe-url",
    "content-security-policy": "default-src *; script-src 'unsafe-inline'",
    "strict-transport-security": "max-age=0",
  };
  const hostile = { bytes: text("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>"), contentType: "image/svg+xml", metadata: weak };
  const objects = h.objects;
  objects["channels/evil.svg"] = hostile;
  objects["v0.2.0/Pill-v0.2.0-macos-universal.zip"] = { ...hostile, bytes: randomBytes(70_000, 11), contentType: "application/zip" };

  const paths: [string, { method?: string; headers?: Record<string, string> }, number][] = [
    ["/channels/evil.svg", {}, 200],
    ["/channels/evil.svg", { method: "HEAD" }, 200],
    ["/channels/evil.svg", { headers: { range: "bytes=0-9" } }, 206],
    ["/channels/evil.svg", { headers: { "if-none-match": etagOf("channels/evil.svg") } }, 304],
    ["/v0.2.0/Pill-v0.2.0-macos-universal.zip", {}, 200],
    ["/v0.2.0/Pill-v0.2.0-macos-universal.zip", {}, 200],
    ["/v0.2.0/Pill-v0.2.0-macos-universal.zip", { headers: { "if-none-match": etagOf("v0.2.0/Pill-v0.2.0-macos-universal.zip") } }, 304],
  ];
  for (const [path, init, status] of paths) {
    const { response } = await h.fetch(path, init);
    const label = `${init.method ?? "GET"} ${path} ${JSON.stringify(init.headers ?? {})}`;
    assert.equal(response.status, status, label);
    assertSecure(response, label);
  }
  assert.equal(h.calls.filter((c) => c === "get v0.2.0/Pill-v0.2.0-macos-universal.zip").length, 1, "later zip GETs came from the edge cache");
  const cached = h.store.get("https://releases.pill.dev/v0.2.0/Pill-v0.2.0-macos-universal.zip");
  assert.ok(cached, "the zip was cached");
  assert.equal(new Headers(cached.headers).get("x-frame-options"), "DENY", "the cached copy holds the hardened set too");
});
