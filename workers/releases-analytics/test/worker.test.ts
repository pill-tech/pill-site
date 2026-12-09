// The whole Worker against an in-memory bucket, edge cache and Analytics
// Engine: bytes and headers served as stored, cache hits that still count,
// ranges counted once, noise files never counted, and the exact data point.

import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";

import { handle, MAX_CACHED_BYTES, type Bucket, type DataPoint, type EdgeCache, type Env, type StoredObject, type StoredObjectBody } from "../src/worker.ts";

const UPLOADED = new Date("2026-12-01T10:00:00Z");
const NOW = new Date("2026-12-09T08:30:00Z");
const SALT = "test-salt";
const IP = "203.0.113.9";

interface Stored {
  bytes: Uint8Array;
  contentType?: string;
  cacheControl?: string;
  contentEncoding?: string;
  /** Pretend size, for objects too large to build. */
  size?: number;
}

function randomBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = (i * 2654435761) >>> 24;
  return out;
}

const DMG = "v0.2.0/Pill-v0.2.0-macos-universal.dmg";
const DMG_BYTES = randomBytes(4096);

function fixtures(): Record<string, Stored> {
  return {
    [DMG]: { bytes: DMG_BYTES, contentType: "application/x-apple-diskimage" },
    "v0.2.0/manifest.json": { bytes: new TextEncoder().encode('{"version":"0.2.0"}\n'), contentType: "application/json", cacheControl: "public, max-age=31536000, immutable" },
    "v0.2.0/manifest.json.sig": { bytes: randomBytes(300) },
    "v0.2.0/SHA256SUMS": { bytes: new TextEncoder().encode("abc  Pill-v0.2.0-macos-universal.dmg\n") },
    "v0.2.0/SHA256SUMS.sig": { bytes: randomBytes(300) },
    "v0.2.0/Pill-v0.2.0-macos-universal.dmg.sha256": { bytes: randomBytes(64) },
    "v0.2.0/pill-v0.2.0-linux-x86_64.tar.gz.sig": { bytes: randomBytes(300) },
    "v0.1.1-redpill.2/pill-v0.1.1-redpill.2-linux-aarch64.tar.gz": { bytes: randomBytes(2048), contentType: "application/gzip" },
    "v0.2.0/big.tar.gz": { bytes: randomBytes(16), size: MAX_CACHED_BYTES + 1 },
    "v0.2.0/notes.json.gz": { bytes: randomBytes(64), contentType: "application/json", contentEncoding: "gzip" },
    "channels/stable.json": { bytes: new TextEncoder().encode('{"channel":"stable","manifest_seq":7}\n'), contentType: "application/json", cacheControl: "public, max-age=60" },
    "channels/stable.json.sig": { bytes: randomBytes(300) },
    "channels/redpill-whats-new.json": { bytes: new TextEncoder().encode('{"releases":[]}\n') },
    "install.sh": { bytes: new TextEncoder().encode("#!/bin/sh\necho pill\n"), contentType: "text/x-shellscript" },
  };
}

function makeBucket(objects: Record<string, Stored>) {
  const calls: string[] = [];
  const meta = (key: string): StoredObject | null => {
    const stored = objects[key];
    if (stored === undefined) return null;
    return {
      size: stored.size ?? stored.bytes.length,
      httpEtag: `"etag-${key.length}"`,
      uploaded: UPLOADED,
      writeHttpMetadata(headers: Headers) {
        if (stored.contentType) headers.set("content-type", stored.contentType);
        if (stored.cacheControl) headers.set("cache-control", stored.cacheControl);
        if (stored.contentEncoding) headers.set("content-encoding", stored.contentEncoding);
      },
    };
  };
  const bucket: Bucket = {
    async head(key) {
      calls.push(`head ${key}`);
      return meta(key);
    },
    async get(key, options) {
      const range = options?.range;
      calls.push(range ? `get ${key} ${range.offset}+${range.length}` : `get ${key}`);
      const object = meta(key);
      const stored = objects[key];
      if (object === null || stored === undefined) return null;
      // R2's own precondition check, enough of it for these tests.
      const ifNoneMatch = options?.onlyIf?.get("if-none-match");
      if (ifNoneMatch && ifNoneMatch.split(",").map((t) => t.trim().replace(/^W\//, "")).includes(object.httpEtag)) return object;
      const ifMatch = options?.onlyIf?.get("if-match");
      if (ifMatch && !ifMatch.split(",").map((t) => t.trim()).includes(object.httpEtag)) return object;
      const bytes = range ? stored.bytes.slice(range.offset, range.offset + (range.length ?? stored.bytes.length)) : stored.bytes;
      const body = new Response(new Uint8Array(bytes)).body;
      assert.ok(body);
      const withBody: StoredObjectBody = { ...object, body };
      return withBody;
    },
  };
  return { bucket, calls };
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

function harness(options: { salt?: string | undefined; analytics?: boolean; cache?: boolean } = {}) {
  const { bucket, calls } = makeBucket(fixtures());
  const { cache, store, log } = makeCache();
  const points: DataPoint[] = [];
  const pending: Promise<unknown>[] = [];
  const env: Env = {
    RELEASES_BUCKET: bucket,
    ...(options.analytics === false ? {} : { RELEASES_ANALYTICS: { writeDataPoint: (p: DataPoint) => void points.push(p) } }),
    ...("salt" in options ? (options.salt === undefined ? {} : { RELEASES_SALT: options.salt }) : { RELEASES_SALT: SALT }),
  };
  const ctx = { waitUntil: (p: Promise<unknown>) => void pending.push(p) };
  const useCache = options.cache !== false;
  async function fetch(path: string, init: { method?: string; headers?: Record<string, string>; country?: string } = {}) {
    const request = new Request(`https://releases.pill.dev${path}`, {
      method: init.method ?? "GET",
      headers: { "cf-connecting-ip": IP, "user-agent": "pill-hub/0.2.0+3f9c2ab", ...init.headers },
    });
    Object.defineProperty(request, "cf", { value: { country: init.country ?? "AE" } });
    const response = await handle(request, env, ctx, useCache ? cache : null, () => NOW);
    const body = new Uint8Array(await response.arrayBuffer());
    // Everything the Worker left running (cache writes, data points).
    while (pending.length > 0) await Promise.all(pending.splice(0));
    return { response, body };
  }
  return { fetch, points, calls, store, log };
}

const hmac16 = (message: string) => createHmac("sha256", SALT).update(message).digest("hex").slice(0, 16);

test("a download: bytes and headers as stored, and one exact data point", async () => {
  const h = harness();
  const { response, body } = await h.fetch(`/${DMG}`);
  assert.equal(response.status, 200);
  assert.deepEqual(body, DMG_BYTES);
  assert.equal(response.headers.get("content-type"), "application/x-apple-diskimage");
  assert.equal(response.headers.get("content-length"), "4096");
  assert.equal(response.headers.get("cache-control"), "public, max-age=31536000, immutable");
  assert.equal(response.headers.get("accept-ranges"), "bytes");
  assert.equal(response.headers.get("etag"), `"etag-${DMG.length}"`);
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
      ],
      doubles: [4096, 200],
    },
  ]);
  assert.equal(h.points[0]?.blobs.length, 12);
  assert.ok(!JSON.stringify(h.points).includes(IP), "no raw address in the data point");
});

test("an edge cache hit serves without R2 and still counts", async () => {
  const h = harness();
  await h.fetch(`/${DMG}`);
  assert.deepEqual(h.calls, [`get ${DMG}`]);
  assert.ok(h.store.has(`https://releases.pill.dev/${DMG}`));
  const hit = await h.fetch(`/${DMG}`);
  // A query string cannot force a read either.
  const busted = await h.fetch(`/${DMG}?cb=123`);
  assert.deepEqual(h.calls, [`get ${DMG}`], "no further R2 reads");
  for (const { response, body } of [hit, busted]) {
    assert.equal(response.status, 200);
    assert.deepEqual(body, DMG_BYTES);
    assert.equal(response.headers.get("etag"), `"etag-${DMG.length}"`);
  }
  assert.equal(h.points.length, 3);
  for (const point of h.points) {
    assert.deepEqual(point.indexes, ["artifact_download"]);
    assert.deepEqual(point.doubles, [4096, 200]);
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

test("channel checks count on 200 and on 304, from R2 and from the cache", async () => {
  const h = harness();
  const first = await h.fetch("/channels/stable.json");
  assert.equal(first.response.status, 200);
  assert.equal(new TextDecoder().decode(first.body), '{"channel":"stable","manifest_seq":7}\n');
  assert.equal(first.response.headers.get("cache-control"), "public, max-age=60");
  const etag = first.response.headers.get("etag");
  assert.ok(etag);

  // From the edge cache.
  const cached = await h.fetch("/channels/stable.json", { headers: { "if-none-match": etag } });
  assert.equal(cached.response.status, 304);
  assert.equal(cached.body.length, 0);
  assert.equal(cached.response.headers.get("etag"), etag);
  assert.equal(cached.response.headers.get("cache-control"), "public, max-age=60");

  // From R2 (no cache): R2's own precondition answers.
  const r2 = harness({ cache: false });
  const fromR2 = await r2.fetch("/channels/stable.json", { headers: { "if-none-match": etag } });
  assert.equal(fromR2.response.status, 304);
  assert.equal(fromR2.response.headers.get("etag"), etag);

  assert.deepEqual(h.points.map((p) => [p.blobs[0], p.blobs[1], p.doubles]), [
    ["channel_check", "stable", [first.body.length, 200]],
    ["channel_check", "stable", [0, 304]],
  ]);
  assert.deepEqual(r2.points.map((p) => [p.blobs[0], p.doubles]), [["channel_check", [0, 304]]]);
  assert.equal(h.points[0]?.blobs[11], "stable.json");
  assert.equal(h.points[0]?.blobs[5], "json");
});

test("a 304 for an artifact is not a download", async () => {
  const h = harness();
  const { response } = await h.fetch(`/${DMG}`);
  const etag = response.headers.get("etag") ?? "";
  const again = await h.fetch(`/${DMG}`, { headers: { "if-none-match": etag } });
  assert.equal(again.response.status, 304);
  const r2 = harness({ cache: false });
  const fromR2 = await r2.fetch(`/${DMG}`, { headers: { "if-none-match": etag } });
  assert.equal(fromR2.response.status, 304);
  assert.equal(h.points.length, 1);
  assert.equal(r2.points.length, 0);
});

test("ranges: served exactly, counted only from byte 0", async () => {
  const h = harness();
  const first = await h.fetch(`/${DMG}`, { headers: { range: "bytes=0-1023" } });
  assert.equal(first.response.status, 206);
  assert.equal(first.response.headers.get("content-range"), "bytes 0-1023/4096");
  assert.equal(first.response.headers.get("content-length"), "1024");
  assert.equal(first.response.headers.get("accept-ranges"), "bytes");
  assert.deepEqual(first.body, DMG_BYTES.slice(0, 1024));

  const second = await h.fetch(`/${DMG}`, { headers: { range: "bytes=1024-2047" } });
  assert.equal(second.response.status, 206);
  assert.equal(second.response.headers.get("content-range"), "bytes 1024-2047/4096");
  assert.deepEqual(second.body, DMG_BYTES.slice(1024, 2048));

  const tail = await h.fetch(`/${DMG}`, { headers: { range: "bytes=4000-" } });
  assert.deepEqual(tail.body, DMG_BYTES.slice(4000));
  const suffix = await h.fetch(`/${DMG}`, { headers: { range: "bytes=-96" } });
  assert.equal(suffix.response.headers.get("content-range"), "bytes 4000-4095/4096");
  assert.deepEqual(suffix.body, DMG_BYTES.slice(4000));

  assert.equal(h.points.length, 1, "only the chunk from byte 0 counts");
  assert.deepEqual(h.points[0]?.doubles, [4096, 206]);
  assert.deepEqual(h.points[0]?.indexes, ["artifact_download"]);
  assert.ok(h.calls.includes(`get ${DMG} 1024+1024`));
  assert.deepEqual(h.log, [], "ranges do not touch the edge cache");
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

  const fresh = await h.fetch(`/${DMG}`, { headers: { range: "bytes=1024-2047", "if-range": `"etag-${DMG.length}"` } });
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

test("What's New checks, install scripts and Redpill downloads", async () => {
  const h = harness();
  await h.fetch("/channels/redpill-whats-new.json", { headers: { "user-agent": "pill-hub/0.1.1-redpill.2+deadbee" } });
  await h.fetch("/install.sh", { headers: { "user-agent": "curl/8.7.1" }, country: "DE" });
  await h.fetch("/v0.1.1-redpill.2/pill-v0.1.1-redpill.2-linux-aarch64.tar.gz", { headers: { "user-agent": "Mozilla/5.0 (X11; Linux x86_64)" } });
  assert.deepEqual(
    h.points.map((p) => [p.indexes[0], ...p.blobs.slice(0, 8), p.blobs[11]]),
    [
      ["whats_new_check", "whats_new_check", "redpill", "", "unknown", "unknown", "json", "0.1.1-redpill.2", "AE", "redpill-whats-new.json"],
      ["install_script", "install_script", "unknown", "", "unknown", "unknown", "sh", "curl", "DE", "install.sh"],
      ["artifact_download", "artifact_download", "redpill", "0.1.1-redpill.2", "linux", "aarch64", "tar.gz", "browser", "AE", "pill-v0.1.1-redpill.2-linux-aarch64.tar.gz"],
    ],
  );
  // A What's New feed stored without a Cache-Control gets a minute.
  const feed = await h.fetch("/channels/redpill-whats-new.json");
  assert.equal(feed.response.headers.get("cache-control"), "public, max-age=60");
});

test("without a salt or an address, hashes are empty; without the dataset, nothing breaks", async () => {
  const unsalted = harness({ salt: undefined });
  await unsalted.fetch(`/${DMG}`);
  assert.deepEqual(unsalted.points[0]?.blobs.slice(8, 11), ["", "", ""]);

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

test("too large or already encoded objects are not put in the edge cache", async () => {
  const h = harness();
  const big = await h.fetch("/v0.2.0/big.tar.gz");
  assert.equal(big.response.status, 200);
  const encoded = await h.fetch("/v0.2.0/notes.json.gz");
  assert.equal(encoded.response.headers.get("content-encoding"), "gzip");
  assert.deepEqual(encoded.body, fixtures()["v0.2.0/notes.json.gz"]?.bytes, "encoded bytes passed through untouched");
  assert.equal(h.store.size, 0);
  assert.ok(!h.log.some((line) => line.startsWith("put ")));
});

test("If-Match failing is a 412, never counted", async () => {
  for (const cache of [true, false]) {
    const h = harness({ cache });
    await h.fetch("/channels/stable.json");
    const whole = await h.fetch("/channels/stable.json", { headers: { "if-match": '"other"' } });
    assert.equal(whole.response.status, 412);
    const ranged = await h.fetch("/channels/stable.json", { headers: { "if-match": '"other"', range: "bytes=0-1" } });
    assert.equal(ranged.response.status, 412);
    const head = await h.fetch("/channels/stable.json", { method: "HEAD", headers: { "if-match": '"other"' } });
    assert.equal(head.response.status, 412);
    assert.deepEqual(h.points.map((p) => p.doubles[1]), [200]);
  }
});

test("the entry module exports only its handler (workerd refuses anything else)", async () => {
  const entry = await import("../src/index.ts");
  assert.deepEqual(Object.keys(entry), ["default"]);
  assert.equal(typeof entry.default.fetch, "function");
});
