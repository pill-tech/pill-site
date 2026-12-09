// Ranges, preconditions and default cache lifetimes.

import assert from "node:assert/strict";
import { test } from "node:test";

import { evaluatePreconditions, fallbackCacheControl, ifRangeMatches, parseRange } from "../src/http.ts";

test("byte ranges", () => {
  assert.deepEqual(parseRange("bytes=0-1023", 4096), { start: 0, end: 1023 });
  assert.deepEqual(parseRange("bytes=1024-", 4096), { start: 1024, end: 4095 });
  assert.deepEqual(parseRange("bytes=4000-9999", 4096), { start: 4000, end: 4095 });
  assert.deepEqual(parseRange("bytes=-100", 4096), { start: 3996, end: 4095 });
  assert.deepEqual(parseRange("bytes=-9999", 4096), { start: 0, end: 4095 });
  assert.deepEqual(parseRange(" Bytes = 0 - 0 ", 4096), { start: 0, end: 0 });
  assert.equal(parseRange("bytes=0-1,5-9", 4096), "ignore");
  for (const bad of ["bytes=4096-", "bytes=5000-6000", "bytes=-0", "bytes=-", "bytes=9-1", "bytes=a-b", "bytes=1-2-3", "bytes=", "bytes=99999999999999999999-"]) {
    assert.equal(parseRange(bad, 4096), "unsatisfiable", bad);
  }
  assert.equal(parseRange("bytes=0-", 0), "unsatisfiable");
  assert.equal(parseRange("bytes=-5", 0), "unsatisfiable");
});

const etag = '"abc123"';
const modified = new Date("2026-12-01T10:00:00Z");
const pre = (headers: Record<string, string>) => evaluatePreconditions(new Headers(headers), etag, modified);

test("preconditions in RFC 9110 order", () => {
  assert.equal(pre({}), null);
  assert.equal(pre({ "if-none-match": etag }), 304);
  assert.equal(pre({ "if-none-match": `W/${etag}` }), 304);
  assert.equal(pre({ "if-none-match": `"x", ${etag}` }), 304);
  assert.equal(pre({ "if-none-match": "*" }), 304);
  assert.equal(pre({ "if-none-match": '"other"' }), null);
  assert.equal(pre({ "if-modified-since": "Tue, 01 Dec 2026 10:00:00 GMT" }), 304);
  assert.equal(pre({ "if-modified-since": "Mon, 30 Nov 2026 10:00:00 GMT" }), null);
  // If-None-Match wins over If-Modified-Since.
  assert.equal(pre({ "if-none-match": '"other"', "if-modified-since": "Tue, 01 Dec 2026 10:00:00 GMT" }), null);
  assert.equal(pre({ "if-modified-since": "garbage" }), null);
  assert.equal(pre({ "if-match": etag }), null);
  assert.equal(pre({ "if-match": '"other"' }), 412);
  assert.equal(pre({ "if-match": `W/${etag}` }), 412);
  assert.equal(pre({ "if-unmodified-since": "Mon, 30 Nov 2026 10:00:00 GMT" }), 412);
  assert.equal(pre({ "if-unmodified-since": "Tue, 01 Dec 2026 10:00:00 GMT" }), null);
  // If-Match is checked first.
  assert.equal(pre({ "if-match": '"other"', "if-none-match": etag }), 412);
});

test("If-Range", () => {
  assert.equal(ifRangeMatches(etag, etag, modified), true);
  assert.equal(ifRangeMatches('"old"', etag, modified), false);
  assert.equal(ifRangeMatches(`W/${etag}`, etag, modified), false);
  assert.equal(ifRangeMatches("Tue, 01 Dec 2026 10:00:00 GMT", etag, modified), true);
  assert.equal(ifRangeMatches("Mon, 30 Nov 2026 10:00:00 GMT", etag, modified), false);
});

test("default Cache-Control", () => {
  assert.equal(fallbackCacheControl("v0.2.0/Pill-v0.2.0-macos-universal.dmg"), "public, max-age=31536000, immutable");
  assert.equal(fallbackCacheControl("v0.1.1-redpill.2/SHA256SUMS"), "public, max-age=31536000, immutable");
  assert.equal(fallbackCacheControl("channels/stable.json"), "public, max-age=60");
  assert.equal(fallbackCacheControl("install.sh"), "public, max-age=60");
});
