// Inbound short links: src/inbound.ts on its own, then GET /x and /github end to end.

import assert from "node:assert/strict";
import { test } from "node:test";

import { INBOUND_LINKS, resolveInbound } from "../src/inbound.ts";
import type { DataPoint } from "../src/schema.ts";
import { type Ctx, type Env, handle, type RateLimit } from "../src/worker.ts";
import { UA } from "./fixtures.ts";

const NOW = new Date("2026-12-12T09:00:00Z");
const SALT = "test-salt-0123456789-abcdefghijklmnop";
const q = (s = "") => new URLSearchParams(s);

// ---- resolveInbound ----

test("the registry: x and github, frozen, slug equal to utm_source", () => {
  assert.deepEqual(Object.keys(INBOUND_LINKS).sort(), ["github", "x"]);
  assert.deepEqual(INBOUND_LINKS.x, { slug: "x", label: "X", utmSource: "x", utmMedium: "social", destination: "https://pill.dev/" });
  assert.deepEqual(INBOUND_LINKS.github, {
    slug: "github",
    label: "GitHub",
    utmSource: "github",
    utmMedium: "repo",
    destination: "https://pill.dev/",
  });
  assert.ok(Object.isFrozen(INBOUND_LINKS));
  assert.ok(Object.isFrozen(INBOUND_LINKS.x));
  for (const [slug, link] of Object.entries(INBOUND_LINKS)) {
    assert.equal(link.slug, slug);
    assert.equal(link.utmSource, slug);
    assert.match(link.destination, /^https:\/\//);
  }
});

test("known slugs, with and without a trailing slash", () => {
  for (const path of ["/x", "/x/", "/X"]) {
    const r = resolveInbound(path, q());
    assert.equal(r?.link.slug, "x", path);
    assert.equal(r?.campaign, "");
    assert.equal(r?.path, "/x");
    assert.equal(r?.location, "https://pill.dev/?utm_source=x&utm_medium=social");
  }
  const gh = resolveInbound("/github/", q());
  assert.equal(gh?.location, "https://pill.dev/?utm_source=github&utm_medium=repo");
  assert.equal(gh?.path, "/github");
});

test("a campaign from the path, or from ?utm_campaign=; the path wins", () => {
  const a = resolveInbound("/x/Launch", q());
  assert.equal(a?.campaign, "launch");
  assert.equal(a?.path, "/x/launch");
  assert.equal(a?.location, "https://pill.dev/?utm_source=x&utm_medium=social&utm_campaign=launch");
  assert.equal(resolveInbound("/x/launch/", q())?.campaign, "launch");
  assert.equal(resolveInbound("/x/v1.0_beta-2", q())?.campaign, "v1.0_beta-2");
  const b = resolveInbound("/github", q("utm_campaign=Readme Badge"));
  assert.equal(b?.campaign, "readme_badge");
  assert.equal(b?.path, "/github");
  assert.equal(b?.location, "https://pill.dev/?utm_source=github&utm_medium=repo&utm_campaign=readme_badge");
  assert.equal(resolveInbound("/x/launch", q("utm_campaign=other"))?.campaign, "launch");
  // Only utm_campaign is forwarded: a link cannot rewrite its own source or medium.
  assert.equal(resolveInbound("/x", q("utm_source=evil&utm_medium=cpc"))?.location, "https://pill.dev/?utm_source=x&utm_medium=social");
});

test("unknown slugs, deeper paths and bad campaigns resolve to nothing", () => {
  for (const path of [
    "/",
    "",
    "/xml",
    "/xx",
    "/hn",
    "/x/a/b",
    "/x//",
    "//x",
    "/x/%20",
    "/x/has space",
    "/x/" + "a".repeat(49),
    "/x/a%2Fb",
    "/__proto__",
    "/constructor",
    "/toString",
    "/github/launch/more",
  ]) {
    assert.equal(resolveInbound(path, q()), undefined, path);
  }
  assert.equal(resolveInbound("/x/" + "a".repeat(48), q())?.campaign, "a".repeat(48));
});

// ---- GET /x, /github ----

function harness(extra: Partial<Env> = {}) {
  const points: DataPoint[] = [];
  const pending: Promise<unknown>[] = [];
  const env: Env = { SITE_ANALYTICS: { writeDataPoint: (p) => void points.push(p) }, ANALYTICS_SALT: SALT, ...extra };
  const ctx: Ctx = { waitUntil: (p) => void pending.push(p) };
  const run = async (request: Request) => {
    const response = await handle(request, env, ctx, NOW);
    await Promise.all(pending);
    return response;
  };
  return { points, run };
}

const get = (path: string, headers: Record<string, string> = {}, method = "GET"): Request => {
  const r = new Request(`https://pill.dev${path}`, {
    method,
    headers: { "User-Agent": UA.iphone, "CF-Connecting-IP": "198.51.100.23", ...headers },
  });
  Object.defineProperty(r, "cf", { value: { country: "AE" } });
  return r;
};

function assertRedirect(r: Response, location: string) {
  assert.equal(r.status, 302);
  assert.equal(r.headers.get("location"), location);
  assert.equal(r.headers.get("cache-control"), "no-store");
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  assert.equal(r.headers.get("x-robots-tag"), "noindex, nofollow");
  assert.equal(r.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
  assert.equal(r.headers.get("set-cookie"), null);
}

test("GET /x: 302 with utm_*, one inbound row with the locked columns", async () => {
  const h = harness();
  const r = await h.run(get("/x", { Referer: "https://t.co/abc123" }));
  assertRedirect(r, "https://pill.dev/?utm_source=x&utm_medium=social");
  assert.equal(h.points.length, 1);
  const p = h.points[0];
  assert.deepEqual(p?.indexes, ["inbound"]);
  assert.deepEqual(p?.blobs.slice(0, 11), ["inbound", "/x", "x", "t.co", "x", "social", "", "AE", "ios", "unknown", "unknown"]);
  assert.match(p?.blobs[11] ?? "", /^[0-9a-f]{16}$/);
  assert.deepEqual(p?.doubles, [1, 0]);
  const all = JSON.stringify(p);
  assert.ok(!all.includes("198.51.100.23"));
  assert.ok(!all.includes("iPhone"));
});

test("GET /github/launch and /X/?utm_campaign=: canonical slug and path in the row", async () => {
  const h = harness();
  assertRedirect(await h.run(get("/github/launch", { Referer: "https://github.com/pill-tech/pill" })),
    "https://pill.dev/?utm_source=github&utm_medium=repo&utm_campaign=launch");
  assertRedirect(await h.run(get("/X/?utm_campaign=Week1")), "https://pill.dev/?utm_source=x&utm_medium=social&utm_campaign=week1");
  assert.deepEqual(h.points.map((p) => p.blobs.slice(0, 7)), [
    ["inbound", "/github/launch", "github", "github.com", "github", "repo", "launch"],
    ["inbound", "/x", "x", "", "x", "social", "week1"],
  ]);
});

test("a pill.dev Referer is no referrer host", async () => {
  const h = harness();
  await h.run(get("/x", { Referer: "https://pill.dev/privacy/" }));
  assert.equal(h.points[0]?.blobs[3], "");
});

test("unknown slugs and deeper paths are 404 and write nothing", async () => {
  const h = harness();
  for (const path of ["/xml", "/x/a/b", "/hn", "/github/a/b", "/x/bad%20campaign"]) {
    const r = await h.run(get(path));
    assert.equal(r.status, 404, path);
  }
  assert.equal(h.points.length, 0);
});

test("HEAD redirects without counting; other methods are 405", async () => {
  const h = harness();
  assertRedirect(await h.run(get("/x", {}, "HEAD")), "https://pill.dev/?utm_source=x&utm_medium=social");
  for (const method of ["POST", "PUT", "DELETE"]) {
    const r = await h.run(get("/x", {}, method));
    assert.equal(r.status, 405, method);
    assert.equal(r.headers.get("allow"), "GET, HEAD");
  }
  assert.equal(h.points.length, 0);
});

test("bots, link unfurlers and prefetches get the redirect but are not counted", async () => {
  const h = harness();
  for (const ua of [UA.googlebot, UA.curl, UA.headless, "Twitterbot/1.0", "WhatsApp/2.23.20.0 A", "Bluesky Cardyb/1.1", ""]) {
    assertRedirect(await h.run(get("/x", { "User-Agent": ua })), "https://pill.dev/?utm_source=x&utm_medium=social");
  }
  const prefetches: Record<string, string>[] = [{ "Sec-Purpose": "prefetch" }, { Purpose: "prefetch" }, { "X-Moz": "prefetch" }];
  for (const headers of prefetches) {
    assertRedirect(await h.run(get("/github", headers)), "https://pill.dev/?utm_source=github&utm_medium=repo");
  }
  assert.equal(h.points.length, 0);
});

test("ANALYTICS_LIMITER applies: over it, still 302, nothing written", async () => {
  let n = 0;
  const limiter: RateLimit = { limit: async () => ({ success: ++n <= 1 }) };
  const h = harness({ ANALYTICS_LIMITER: limiter });
  for (let i = 0; i < 3; i++) assertRedirect(await h.run(get("/x")), "https://pill.dev/?utm_source=x&utm_medium=social");
  assert.equal(h.points.length, 1);
});

test("no dataset binding: still 302", async () => {
  const pending: Promise<unknown>[] = [];
  const r = await handle(get("/x"), {}, { waitUntil: (p) => void pending.push(p) }, NOW);
  assert.equal(r.status, 302);
  assert.equal(pending.length, 0);
});
