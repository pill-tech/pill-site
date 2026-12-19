// Inbound short links: src/inbound.ts on its own, wrangler.toml's routes under
// Cloudflare's matching rules, then GET /x and /github end to end.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
  for (const path of ["/x", "/x/"]) {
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
    // Scanner probes: dotfiles, dot-dot, a trailing dot and file extensions.
    "/github/.env",
    "/x/.git",
    "/github/.well-known",
    "/x/a..b",
    "/x/launch.",
    "/x/_launch",
    "/x/-launch",
    "/github/config.php",
    "/github/backup.sql",
    "/x/docker-compose.yml",
    "/x/app.YAML",
    "/github/package.json",
    "/x/sitemap.xml",
    "/x/db.bak",
    "/x/php.ini",
    "/x/nginx.conf",
    "/x/app.config",
    "/x/error.log",
    "/x/robots.txt",
    "/x/site.zip",
    "/x/site.tar",
    "/x/site.tar.gz",
    "/x/install.sh",
    "/x/test.cgi",
    "/x/default.asp",
    "/x/default.aspx",
    "/x/index.jsp",
    "/x/x.env",
    // Routes match the path case-sensitively, so these never reach the Worker anyway.
    "/X",
    "/GitHub",
    "/X/launch",
  ]) {
    assert.equal(resolveInbound(path, q()), undefined, path);
  }
  assert.equal(resolveInbound("/x/" + "a".repeat(48), q())?.campaign, "a".repeat(48));
  // Campaigns that look like versions or weeks still resolve.
  for (const campaign of ["launch", "v1.0_beta-2", "week1", "1.2.3", "a.b-c_d", "envoy", "php-meetup", "json-feed"]) {
    assert.equal(resolveInbound(`/x/${campaign}`, q())?.campaign, campaign, campaign);
  }
});

// ---- wrangler.toml routes, as Cloudflare matches them ----

const PATTERNS = [...readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8").matchAll(/^\s*\{\s*pattern\s*=\s*"([^"]+)"/gm)].map(
  (m) => m[1] ?? "",
);

/**
 * Cloudflare's Workers route matching: the scheme is ignored; the pattern is matched
 * against host + path + query, case-sensitively, and `*` matches any run of characters
 * (a leading `*` on the host, a trailing `*` on the path). Without a wildcard the whole
 * URL must equal the pattern, so "pill.dev/x" misses "/x?utm_campaign=a".
 */
function routeMatches(pattern: string, url: string): boolean {
  const u = new URL(url);
  const subject = `${u.hostname}${u.pathname}${u.search}`;
  const escape = (part: string) => part.replace(/[.+?^$()|[\]{}\\/]/g, "\\$&");
  const re = new RegExp("^" + pattern.split("*").map(escape).join(".*") + "$");
  return re.test(subject);
}
const routed = (url: string, patterns = PATTERNS) => patterns.some((p) => routeMatches(p, url));

test("wrangler.toml: one wildcard route per inbound slug, no exact or /* inbound routes", () => {
  assert.deepEqual(PATTERNS, ["pill.dev/a/*", "pill.dev/dl/*", "pill.dev/install.sh", "pill.dev/x*", "pill.dev/github*"]);
  for (const slug of Object.keys(INBOUND_LINKS)) assert.ok(PATTERNS.includes(`pill.dev/${slug}*`), slug);
});

test("the routes catch every inbound URL, query strings included", () => {
  for (const path of [
    "/x",
    "/x/",
    "/x?utm_campaign=a",
    "/x/?fbclid=1",
    "/x/launch",
    "/x/launch?utm_campaign=b",
    "/github",
    "/github?fbclid=1",
    "/github/readme",
  ]) {
    assert.ok(routed(`https://pill.dev${path}`), path);
  }
  // The exact routes they replace missed tagged links: the reason for the wildcards.
  const exact = ["pill.dev/x", "pill.dev/x/*", "pill.dev/github", "pill.dev/github/*"];
  assert.equal(routed("https://pill.dev/x?utm_campaign=launch", exact), false);
  assert.equal(routed("https://pill.dev/github?fbclid=1", exact), false);
  // The wildcard also catches other paths sharing the prefix (handled by passing through).
  for (const path of ["/xml", "/xyz", "/github-stars"]) assert.ok(routed(`https://pill.dev${path}`), path);
  // Pages paths the Worker must never sit in front of, and case: /X is not caught.
  for (const path of ["/", "/privacy/", "/terms/", "/assets/site.css", "/sitemap.xml", "/llms.txt", "/X", "/GitHub"]) {
    assert.equal(routed(`https://pill.dev${path}`), false, path);
  }
  assert.ok(routed("https://pill.dev/a/send-link"));
  assert.ok(routed("https://pill.dev/install.sh"));
  assert.equal(routed("https://pill.dev/install.sh?x=1"), false);
});

// ---- GET /x, /github ----

function harness(extra: Partial<Env> = {}) {
  const points: DataPoint[] = [];
  const pending: Promise<unknown>[] = [];
  const passed: Request[] = [];
  const env: Env = { SITE_ANALYTICS: { writeDataPoint: (p) => void points.push(p) }, ANALYTICS_SALT: SALT, ...extra };
  const ctx: Ctx = { waitUntil: (p) => void pending.push(p) };
  const pages = async (request: Request) => {
    passed.push(request);
    return new Response("<!doctype html><title>Not found</title>", { status: 404, headers: { "Content-Type": "text/html", "X-Served-By": "pages" } });
  };
  const run = async (request: Request) => {
    const response = await handle(request, env, ctx, NOW, undefined, pages);
    await Promise.all(pending);
    return response;
  };
  return { points, run, passed };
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
  assert.equal(r.headers.get("strict-transport-security"), "max-age=31536000; includeSubDomains");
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

test("GET /github/launch and /x/?utm_campaign=: canonical slug and path in the row", async () => {
  const h = harness();
  assertRedirect(await h.run(get("/github/launch", { Referer: "https://github.com/pill-tech/pill" })),
    "https://pill.dev/?utm_source=github&utm_medium=repo&utm_campaign=launch");
  assertRedirect(await h.run(get("/x/?utm_campaign=Week1")), "https://pill.dev/?utm_source=x&utm_medium=social&utm_campaign=week1");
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

test("other paths the routes catch pass through to Pages untouched and write nothing", async () => {
  const h = harness();
  const paths = ["/xml", "/xyz?a=1", "/x/a/b", "/github-stars", "/github/a/b", "/x/bad%20campaign", "/github/.env", "/x/wp-config.php"];
  for (const path of paths) {
    const request = get(path);
    const r = await h.run(request);
    assert.equal(r.status, 404, path);
    assert.equal(r.headers.get("x-served-by"), "pages", path);
    assert.match(await r.text(), /<title>Not found/);
    assert.equal(h.passed.at(-1), request, path);
  }
  assert.equal(h.passed.length, paths.length);
  // POST to a non-link path is Pages' business too, not a Worker 405.
  assert.equal((await h.run(get("/xml", {}, "POST"))).headers.get("x-served-by"), "pages");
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
  for (const ua of [UA.googlebot, UA.curl, UA.headless, "Twitterbot/1.0", "WhatsApp/2.23.20.0 A", "Bluesky Cardyb/1.1", "", "Mozilla/5.0 (compatible; GPTBot/1.2)", "Mozilla/5.0 (compatible; Bytespider)", "zgrab/0.x", "Mozilla/5.0 (Windows NT 10.0) Safelinks/1.0"]) {
    assertRedirect(await h.run(get("/x", { "User-Agent": ua })), "https://pill.dev/?utm_source=x&utm_medium=social");
  }
  const prefetches: Record<string, string>[] = [{ "Sec-Purpose": "prefetch" }, { Purpose: "prefetch" }, { "X-Moz": "prefetch" }];
  for (const headers of prefetches) {
    assertRedirect(await h.run(get("/github", headers)), "https://pill.dev/?utm_source=github&utm_medium=repo");
  }
  assert.equal(h.points.length, 0);
});

test("a non-navigation load (an <img>, a fetch()) gets the redirect but is not counted", async () => {
  const h = harness();
  for (const mode of ["no-cors", "cors", "same-origin"]) {
    assertRedirect(await h.run(get("/x", { "Sec-Fetch-Mode": mode })), "https://pill.dev/?utm_source=x&utm_medium=social");
  }
  assert.equal(h.points.length, 0);
  // A navigation counts, and so does a request without Fetch Metadata (older browsers).
  await h.run(get("/x", { "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "document" }));
  await h.run(get("/x"));
  assert.equal(h.points.length, 2);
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
