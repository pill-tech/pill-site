// The Worker end to end: /a/e, /dl/<target>, /install.sh and /install.ps1.
// (test/entry.test.ts checks src/index.ts exports nothing workerd would refuse.)

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { afterEach, test } from "node:test";

import worker from "../src/index.ts";
import { allowedOrigin, type Ctx, type Env, handle, installUpstream, MAX_BODY, NO_STORE, type RateLimit, secureInstall } from "../src/worker.ts";
import type { DataPoint } from "../src/schema.ts";
import { UA } from "./fixtures.ts";

const NOW = new Date("2026-12-09T12:00:00Z");
const SALT = "test-salt-0123456789-abcdefghijklmnop";

function harness(extra: Partial<Env> = {}) {
  const points: DataPoint[] = [];
  const pending: Promise<unknown>[] = [];
  const env: Env = { SITE_ANALYTICS: { writeDataPoint: (p) => void points.push(p) }, ANALYTICS_SALT: SALT, ...extra };
  const ctx: Ctx = { waitUntil: (p) => void pending.push(p) };
  const run = async (request: Request, now = NOW) => {
    const response = await handle(request, env, ctx, now);
    await Promise.all(pending);
    return response;
  };
  return { points, env, ctx, run };
}

function withCf(r: Request, cf: object): Request {
  Object.defineProperty(r, "cf", { value: cf });
  return r;
}

const post = (body: unknown, headers: Record<string, string> = {}, url = "https://pill.dev/a/e"): Request =>
  withCf(
    new Request(url, {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
      headers: {
        Origin: "https://pill.dev",
        "User-Agent": UA.macSafari,
        "CF-Connecting-IP": "203.0.113.9",
        "Content-Type": "text/plain;charset=UTF-8",
        ...headers,
      },
    }),
    { country: "EE" },
  );

const blob = (p: DataPoint | undefined, n: number) => p?.blobs[n - 1];
const double = (p: DataPoint | undefined, n: number) => p?.doubles[n - 1];

// ---- POST /a/e ----

test("a handoff is written with its campaign when its target is a known one, and refused otherwise", async () => {
  const h = harness();
  const ok = await h.run(post({ event: "handoff", target: "download:send-error", path: "/", os: "ios", viewport: "phone", utm_source: "go", utm_medium: "campaign", utm_campaign: "show-hn" }));
  assert.equal(ok.status, 204);
  assert.equal(h.points.length, 1);
  const p = h.points[0];
  assert.deepEqual([blob(p, 1), blob(p, 2), blob(p, 3), blob(p, 5), blob(p, 7), blob(p, 9), double(p, 1), double(p, 2)], ["handoff", "/", "download:send-error", "go", "show-hn", "ios", 1, 0]);
  assert.equal(p?.blobs.length, 12);
  for (const target of [undefined, "", "hero", "hero:cancelled", "hero:send-error TypeError: Failed to fetch", "me@example.com"]) {
    const r = await h.run(post({ event: "handoff", target }));
    assert.equal(r.status, 400, String(target));
  }
  assert.equal(h.points.length, 1);
});

test("a pageview is written with the locked columns and answered 204 no-store", async () => {
  const h = harness();
  const r = await h.run(
    post({
      event: "pageview",
      path: "/?utm_source=x",
      ref: "www.news.ycombinator.com",
      utm_source: "HN",
      utm_medium: "Social",
      utm_campaign: "Launch Week",
      theme: "dark",
      viewport: "desktop",
      os: "mac",
    }),
  );
  assert.equal(r.status, 204);
  assert.equal(r.headers.get("cache-control"), "no-store");
  assert.equal(r.headers.get("set-cookie"), null);
  assert.equal(h.points.length, 1);
  const p = h.points[0];
  assert.deepEqual(p?.indexes, ["pageview"]);
  assert.deepEqual(p?.blobs.slice(0, 11), [
    "pageview",
    "/",
    "",
    "news.ycombinator.com",
    "hn",
    "social",
    "launch_week",
    "EE",
    "mac",
    "dark",
    "desktop",
  ]);
  assert.match(blob(p, 12) ?? "", /^[0-9a-f]{16}$/);
  assert.deepEqual(p?.doubles, [1, 0]);
  // No raw IP or full user agent anywhere in the row.
  const all = JSON.stringify(p);
  assert.ok(!all.includes("203.0.113.9"));
  assert.ok(!all.includes("Macintosh"));
});

test("scroll milestones, engaged time and clicks", async () => {
  const h = harness();
  assert.equal((await h.run(post({ event: "scroll", path: "/", value: 75 }))).status, 204);
  assert.equal((await h.run(post({ event: "engaged", path: "/", engaged_ms: 12_345 }))).status, 204);
  assert.equal((await h.run(post({ event: "engaged", path: "/", engaged_ms: 99_999_999 }))).status, 204);
  assert.equal((await h.run(post({ event: "click", path: "/", target: "DL2:Mac" }))).status, 204);
  assert.equal((await h.run(post({ event: "demo", path: "/", target: "pause" }))).status, 204);
  assert.equal((await h.run(post({ event: "copy", path: "/", target: "install_sh" }))).status, 204);
  assert.equal((await h.run(post({ event: "outbound", path: "/", target: "github.com/pill-tech/pill" }))).status, 204);
  const [scroll, engaged, capped, click, demo, copy, outbound] = h.points;
  assert.deepEqual(scroll?.doubles, [75, 0]);
  assert.deepEqual(engaged?.doubles, [1, 12_345]);
  assert.deepEqual(capped?.doubles, [1, 3_600_000]);
  assert.equal(blob(click, 3), "dl2:mac");
  assert.equal(blob(demo, 1), "demo");
  assert.equal(blob(copy, 3), "install_sh");
  assert.equal(blob(outbound, 3), "github.com/pill-tech/pill");
  assert.equal(double(click, 2), 0);
});

test("an engaged event with no time is answered 204 and not written", async () => {
  const h = harness();
  for (const ms of [0, -10, undefined, "5000", Number.NaN]) {
    assert.equal((await h.run(post({ event: "engaged", path: "/", engaged_ms: ms }))).status, 204, String(ms));
  }
  assert.equal(h.points.length, 0);
  await h.run(post({ event: "engaged", path: "/", engaged_ms: 1 }));
  assert.deepEqual(h.points[0]?.doubles, [1, 1]);
});

test("referrers that are bare IP addresses are dropped", async () => {
  const h = harness();
  await h.run(post({ event: "pageview", ref: "203.0.113.50" }));
  await h.run(post({ event: "pageview", ref: "http://[2001:db8::1]/x" }));
  assert.equal(blob(h.points[0], 4), "");
  assert.equal(blob(h.points[1], 4), "");
});

test("invalid events are refused with 400 and write nothing", async () => {
  const h = harness();
  for (const body of [
    "not json",
    "[]",
    "null",
    "42",
    { event: "purchase" },
    { event: "PAGEVIEW" },
    { path: "/" },
    { event: "scroll", value: 33 },
    { event: "scroll" },
    // Only the Worker writes downloads and installs.
    { event: "download", target: "mac" },
    { event: "install_sh" },
    { event: "install_ps1", target: "powershell" },
    // Nor inbound short-link clicks or sent email links.
    { event: "inbound", target: "x", utm_source: "x" },
    { event: "email_link", target: "hero" },
  ]) {
    assert.equal((await h.run(post(body))).status, 400, JSON.stringify(body));
  }
  assert.equal(h.points.length, 0);
});

test("same-origin only: other origins get 403", async () => {
  const h = harness();
  for (const origin of ["https://evil.example", "null", "http://pill.dev", "https://pill.dev.evil.example", "https://app.pill.dev", "https://x.pill-site.pages.dev.evil.example"]) {
    assert.equal((await h.run(post({ event: "pageview" }, { Origin: origin }))).status, 403, origin);
  }
  const noOrigin = (site?: string) => {
    const r = post({ event: "pageview" });
    r.headers.delete("Origin");
    if (site) r.headers.set("Sec-Fetch-Site", site);
    return r;
  };
  assert.equal((await h.run(noOrigin())).status, 403);
  assert.equal((await h.run(noOrigin("cross-site"))).status, 403);
  assert.equal((await h.run(noOrigin("same-site"))).status, 403);
  assert.equal(h.points.length, 0);
  assert.equal((await h.run(noOrigin("same-origin"))).status, 204);
  assert.equal((await h.run(post({ event: "pageview" }, { Origin: "https://pill-site.pages.dev" }))).status, 204);
  assert.equal((await h.run(post({ event: "pageview" }, { Origin: "https://abc123.pill-site.pages.dev" }))).status, 204);
  // wrangler dev: the Worker's own origin.
  assert.equal((await h.run(post({ event: "pageview" }, { Origin: "http://localhost:8787" }, "http://localhost:8787/a/e"))).status, 204);
  // Same-origin without an Origin and wrangler dev are written; Pages deploys are not.
  assert.equal(h.points.length, 2);
});

test("Pages deploys and previews: answered 204, never written", async () => {
  const h = harness();
  for (const origin of ["https://pill-site.pages.dev", "https://abc123.pill-site.pages.dev", "https://feat-x.pill-site.pages.dev"]) {
    assert.equal((await h.run(post({ event: "pageview" }, { Origin: origin }))).status, 204, origin);
    assert.equal((await h.run(post({ event: "click", target: "dl:mac" }, { Origin: origin }))).status, 204, origin);
  }
  // Without an Origin, the request's own host decides.
  const sameOrigin = (url: string) => {
    const r = post({ event: "pageview" }, {}, url);
    r.headers.delete("Origin");
    r.headers.set("Sec-Fetch-Site", "same-origin");
    return r;
  };
  assert.equal((await h.run(sameOrigin("https://abc123.pill-site.pages.dev/a/e"))).status, 204);
  assert.equal(h.points.length, 0);
  // Invalid events from a preview are still refused, as anywhere.
  assert.equal((await h.run(post({ event: "download" }, { Origin: "https://abc123.pill-site.pages.dev" }))).status, 400);
  assert.equal((await h.run(sameOrigin("https://pill.dev/a/e"))).status, 204);
  assert.equal((await h.run(post({ event: "pageview" }))).status, 204);
  assert.equal(h.points.length, 2);
});

test("allowedOrigin", () => {
  assert.ok(allowedOrigin("https://pill.dev", "https://pill.dev"));
  assert.ok(allowedOrigin("https://preview.pill-site.pages.dev", "https://pill.dev"));
  assert.ok(!allowedOrigin("https://pill-site.pages.dev:8443", "https://pill.dev"));
  assert.ok(!allowedOrigin("https://a.b.pill-site.pages.dev", "https://pill.dev"));
  assert.ok(!allowedOrigin("https://pill.dev/", "https://x.example"));
});

test("bodies over 4 KiB get 413", async () => {
  const h = harness();
  const big = JSON.stringify({ event: "pageview", path: "/" + "a".repeat(MAX_BODY) });
  assert.equal((await h.run(post(big))).status, 413);
  const r = post(big);
  r.headers.delete("Content-Length");
  assert.equal((await h.run(r)).status, 413);
  assert.equal((await h.run(post({ event: "pageview" }, { "Content-Length": "99999" }))).status, 413);
  assert.equal(h.points.length, 0);
});

test("bots get a silent 204 and nothing is written", async () => {
  const h = harness();
  for (const ua of [UA.googlebot, UA.headless, UA.lighthouse, UA.curl, UA.python, ""]) {
    const r = await h.run(post({ event: "pageview" }, { "User-Agent": ua }));
    assert.equal(r.status, 204, ua);
  }
  const scored = post({ event: "pageview" });
  const low = withCf(new Request(scored), { country: "EE", botManagement: { score: 2 } });
  assert.equal((await h.run(low)).status, 204);
  assert.equal(h.points.length, 0);
});

test("only POST", async () => {
  const h = harness();
  const r = await h.run(new Request("https://pill.dev/a/e"));
  assert.equal(r.status, 405);
  assert.equal(r.headers.get("allow"), "POST");
  assert.equal((await h.run(new Request("https://pill.dev/a/other", { method: "POST" }))).status, 404);
});

test("no dataset binding: still 204, nothing thrown", async () => {
  const pending: Promise<unknown>[] = [];
  const r = await handle(post({ event: "pageview" }), {}, { waitUntil: (p) => void pending.push(p) }, NOW);
  assert.equal(r.status, 204);
  assert.equal(pending.length, 0);
});

test("no salt, or a salt under 32 characters: session_hash is 'none'", async () => {
  for (const salt of [undefined, "", "   ", "short-salt", "x".repeat(31)]) {
    const h = harness({ ANALYTICS_SALT: salt });
    await h.run(post({ event: "pageview" }));
    assert.equal(blob(h.points[0], 12), "none", JSON.stringify(salt));
  }
});

test("a dataset that throws never breaks the response", async () => {
  const pending: Promise<unknown>[] = [];
  const env: Env = { SITE_ANALYTICS: { writeDataPoint: () => { throw new Error("boom"); } }, ANALYTICS_SALT: SALT };
  const r = await handle(post({ event: "pageview" }), env, { waitUntil: (p) => void pending.push(p) }, NOW);
  assert.equal(r.status, 204);
  await Promise.all(pending);
});

test("the session hash rotates at midnight UTC and is stable within a day", async () => {
  const h = harness();
  await h.run(post({ event: "pageview" }), new Date("2026-12-09T00:00:01Z"));
  await h.run(post({ event: "click", target: "x" }), new Date("2026-12-09T23:59:59Z"));
  await h.run(post({ event: "pageview" }), new Date("2026-12-10T00:00:00Z"));
  assert.equal(blob(h.points[0], 12), blob(h.points[1], 12));
  assert.notEqual(blob(h.points[1], 12), blob(h.points[2], 12));
});

test("country falls back to XX", async () => {
  const h = harness();
  const r = post({ event: "pageview" });
  const bare = new Request(r);
  await h.run(bare);
  assert.equal(blob(h.points[0], 8), "XX");
});

// ---- GET /dl/<target> ----

// A browser's own navigation: what a click, a typed URL or a chat-app link sends.
const NAVIGATE: Readonly<Record<string, string>> = { "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "document", "Sec-Fetch-User": "?1" };

const dl = (path: string, headers: Record<string, string> = {}, method = "GET", base: Record<string, string> = NAVIGATE): Request =>
  withCf(
    new Request(`https://pill.dev${path}`, {
      method,
      headers: { "User-Agent": UA.macChrome, "CF-Connecting-IP": "198.51.100.4", ...base, ...headers },
    }),
    { country: "AE" },
  );
/** A GET with no Fetch Metadata at all: older browsers, scripts and link scanners. */
const bareDl = (path: string, headers: Record<string, string> = {}): Request => dl(path, headers, "GET", {});

test("/dl/mac: 302 to the release, counted with full attribution", async () => {
  const h = harness();
  const r = await h.run(
    dl("/dl/mac?ref=news.ycombinator.com&utm_source=HN&utm_medium=social&utm_campaign=launch", {
      Referer: "https://pill.dev/demo/",
    }),
  );
  assert.equal(r.status, 302);
  assert.equal(r.headers.get("location"), "https://github.com/pill-tech/pill/releases/latest");
  assert.equal(r.headers.get("cache-control"), "no-store");
  assert.equal(r.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
  assert.equal(h.points.length, 1);
  assert.deepEqual(h.points[0]?.indexes, ["download"]);
  assert.deepEqual(h.points[0]?.blobs.slice(0, 11), [
    "download",
    "/demo/",
    "mac",
    "news.ycombinator.com",
    "hn",
    "social",
    "launch",
    "AE",
    "mac",
    "unknown",
    "unknown",
  ]);
  assert.deepEqual(h.points[0]?.doubles, [1, 0]);
});

test("/dl/*: external Referer, src as a utm_source fallback, path without a Referer", async () => {
  const h = harness();
  await h.run(dl("/dl/linux-x64-deb?src=readme", { Referer: "https://github.com/pill-tech/pill" }));
  await h.run(dl("/dl/Github/"));
  assert.equal(blob(h.points[0], 1), "download");
  assert.equal(blob(h.points[0], 2), "/dl/linux-x64-deb");
  assert.equal(blob(h.points[0], 4), "github.com");
  assert.equal(blob(h.points[0], 5), "readme");
  // The repository page is not a download.
  assert.deepEqual(h.points[1]?.indexes, ["outbound"]);
  assert.equal(blob(h.points[1], 1), "outbound");
  assert.equal(blob(h.points[1], 3), "github");
  assert.equal(blob(h.points[1], 4), "");
});

const STORES = { DL_IOS_URL: "https://apps.apple.com/app/apple-store/id6851017535", DL_ANDROID_URL: "https://play.google.com/store/apps/details?id=dev.pill.app" };
const appStore = (surface: string) => `https://apps.apple.com/app/apple-store/id6851017535?pt=130057360&ct=${surface}&mt=8`;
const googlePlay = (surface: string) =>
  `https://play.google.com/store/apps/details?id=dev.pill.app&referrer=utm_source%3Dpill_dev%26utm_medium%3Dwebsite%26utm_campaign%3D${surface}`;

test("/dl/ios and /dl/android: outbound until their store override is set", async () => {
  const plain = harness();
  await plain.run(dl("/dl/ios"));
  await plain.run(dl("/dl/android"));
  assert.deepEqual(plain.points.map((p) => p.indexes[0]), ["outbound", "outbound"]);
  const live = harness(STORES);
  // The visit's campaign is counted here and never handed on to the store.
  const r = await live.run(dl("/dl/ios?utm_source=x&utm_campaign=launch"));
  assert.equal(r.status, 302);
  assert.equal(r.headers.get("location"), appStore("pill_dev_direct"));
  assert.equal(blob(live.points[0], 3), "ios");
  assert.equal(blob(live.points[0], 5), "x");
  const play = await live.run(dl("/dl/android?utm_source=x&utm_campaign=launch"));
  assert.equal(play.status, 302);
  assert.equal(play.headers.get("location"), googlePlay("pill_dev_direct"));
  assert.equal(blob(live.points[1], 3), "android");
  assert.equal(blob(live.points[1], 5), "x");
  assert.deepEqual(live.points.map((p) => p.indexes[0]), ["download", "download"]);
});

test("/dl/ios and /dl/android tell the store the page of ours the link was on, and nothing about the visit", async () => {
  const visit = "?ref=news.ycombinator.com&utm_source=hn&utm_medium=social&utm_campaign=launch&ct=mine&pt=1&referrer=mine";
  for (const [referer, surface, path] of [
    ["https://pill.dev/", "pill_dev_home", "/"],
    ["https://pill.dev/zh/?a=b#download", "pill_dev_zh", "/zh/"],
    ["https://www.pill.dev/zh-tw/", "pill_dev_zh_tw", "/zh-tw/"],
    ["https://pill.dev/support/", "pill_dev_support", "/support/"],
    ["https://pill.dev/privacy/", "pill_dev_direct", "/privacy/"],
    // Another site's page of the same path is no page of ours.
    ["https://github.com/zh/", "pill_dev_direct", undefined],
    ["not a url", "pill_dev_direct", undefined],
  ] as const) {
    for (const [target, store] of [["ios", appStore], ["android", googlePlay]] as const) {
      const h = harness(STORES);
      const r = await h.run(dl(`/dl/${target}${visit}`, { Referer: referer }));
      assert.equal(r.status, 302, referer);
      assert.equal(r.headers.get("location"), store(surface), referer);
      assert.equal(r.headers.get("cache-control"), "no-store");
      // Our own row is what it always was: the page, the target and the visit's own campaign.
      assert.equal(h.points.length, 1);
      assert.deepEqual(h.points[0]?.blobs.slice(0, 7), ["download", path ?? `/dl/${target}`, target, "news.ycombinator.com", "hn", "social", "launch"], referer);
      // HEAD, a bot and a prefetch are sent to the same address, uncounted.
      for (const same of [
        dl(`/dl/${target}`, { Referer: referer }, "HEAD"),
        dl(`/dl/${target}`, { Referer: referer, "User-Agent": UA.googlebot }),
        dl(`/dl/${target}`, { Referer: referer, "Sec-Purpose": "prefetch" }),
      ]) assert.equal((await h.run(same)).headers.get("location"), store(surface), referer);
      assert.equal(h.points.length, 1);
    }
  }
});

test("/dl/*: a ?ref= that is no hostname becomes utm_source, unless utm_source or src is set", async () => {
  const h = harness();
  await h.run(dl("/dl/mac?ref=Twitter"));
  await h.run(dl("/dl/mac?ref=twitter&utm_source=newsletter"));
  await h.run(dl("/dl/mac?ref=twitter&src=readme"));
  await h.run(dl("/dl/mac?ref=news.ycombinator.com"));
  await h.run(dl("/dl/mac?ref=pill.dev"));
  assert.deepEqual(
    h.points.map((p) => [blob(p, 4), blob(p, 5)]),
    [
      ["", "twitter"],
      ["", "newsletter"],
      ["", "readme"],
      ["news.ycombinator.com", ""],
      ["", ""],
    ],
  );
});

test("/dl/*: overrides, unknown targets, HEAD, bots", async () => {
  const h = harness({ DL_MAC_URL: "https://releases.pill.dev/pill-mac.dmg" });
  assert.equal((await h.run(dl("/dl/mac"))).headers.get("location"), "https://releases.pill.dev/pill-mac.dmg");
  assert.equal((await h.run(dl("/dl/ios"))).headers.get("location"), "https://pill.dev/#download");
  for (const p of ["/dl/windows", "/dl/", "/dl/mac/extra", "/dl/__proto__", "/dl/constructor"]) {
    assert.equal((await h.run(dl(p))).status, 404, p);
  }
  assert.equal(h.points.length, 2);
  const head = await h.run(dl("/dl/mac", {}, "HEAD"));
  assert.equal(head.status, 302);
  assert.equal((await h.run(dl("/dl/mac", {}, "POST"))).status, 405);
  for (const ua of [UA.googlebot, UA.curl, UA.headless, "WhatsApp/2.23.20.0 A", "http.rb/5.1.1 (Mastodon/4.2.0; +https://mastodon.social/)", "Bluesky Cardyb/1.1"]) {
    assert.equal((await h.run(dl("/dl/mac", { "User-Agent": ua }))).status, 302);
  }
  // Prefetches and prerenders still get the redirect, but are not counted.
  const prefetches: Record<string, string>[] = [{ "Sec-Purpose": "prefetch" }, { "Sec-Purpose": "prefetch;prerender" }, { Purpose: "prefetch" }, { "X-Moz": "prefetch" }];
  for (const headers of prefetches) {
    const r = await h.run(dl("/dl/mac", headers));
    assert.equal(r.status, 302);
    assert.equal(r.headers.get("location"), "https://releases.pill.dev/pill-mac.dmg");
  }
  assert.equal(h.points.length, 2);
});

test("/dl/*: a bare GET with no Referer and no Sec-Fetch-User: ?1 is redirected, never counted", async () => {
  const h = harness();
  for (const path of ["/dl/mac", "/dl/linux", "/dl/github"]) {
    const r = await h.run(bareDl(path));
    assert.equal(r.status, 302, path);
    assert.ok(r.headers.get("location"), path);
  }
  // Fetch Metadata without the user flag: a scanner's or script's navigation.
  await h.run(dl("/dl/mac", {}, "GET", { "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "document" }));
  // A Referer that is no http(s) URL is no human signal.
  for (const referer of ["", "   ", "not a url", "android-app://com.slack/", "file:///tmp/a.html"]) {
    assert.equal((await h.run(bareDl("/dl/mac", { Referer: referer }))).status, 302, referer);
  }
  assert.equal(h.points.length, 0);
  // With a Referer (old browsers send no Fetch Metadata) or Sec-Fetch-User: ?1, it counts.
  await h.run(bareDl("/dl/mac", { Referer: "https://pill.dev/" }));
  await h.run(bareDl("/dl/linux", { Referer: "https://news.ycombinator.com/item?id=1" }));
  await h.run(bareDl("/dl/mac", { "Sec-Fetch-User": "?1" }));
  await h.run(dl("/dl/mac", { Referer: "https://pill.dev/" }, "GET", { "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "document" }));
  assert.equal(h.points.length, 4);
});

test("/dl/*: a non-navigation load (an <img>, a fetch(), an iframe) is redirected, never counted", async () => {
  const h = harness();
  const loads: Record<string, string>[] = [
    { "Sec-Fetch-Mode": "no-cors", "Sec-Fetch-Dest": "image" },
    { "Sec-Fetch-Mode": "cors", "Sec-Fetch-Dest": "empty" },
    { "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "iframe" },
    { "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "script" },
    { "Sec-Fetch-Mode": "same-origin", "Sec-Fetch-Dest": "document" },
  ];
  for (const headers of loads) {
    const r = await h.run(dl("/dl/mac", { ...headers, Referer: "https://pill.dev/", "Sec-Fetch-User": "?1" }, "GET", {}));
    assert.equal(r.status, 302, JSON.stringify(headers));
  }
  assert.equal(h.points.length, 0);
});

test("/dl/*: AI, SEO, security, headless and link-scanner agents are redirected, never counted", async () => {
  const h = harness();
  const agents = [
    "Mozilla/5.0 (compatible; Bytespider; spider-feedback@bytedance.com)",
    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)",
    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)",
    "anthropic-ai",
    "Mozilla/5.0 (compatible; PerplexityBot/1.0)",
    "Mozilla/5.0 (compatible; OAI-SearchBot/1.0)",
    "Mozilla/5.0 (compatible; Amazonbot/0.1)",
    "Mozilla/5.0 (compatible; PetalBot)",
    "Mozilla/5.0 (compatible; SemrushBot/7~bl)",
    "Mozilla/5.0 (compatible; AhrefsBot/7.0)",
    "Mozilla/5.0 (compatible; MJ12bot/v1.4.8)",
    "Mozilla/5.0 (compatible; DotBot/1.2)",
    "Mozilla/5.0 (compatible; CensysInspect/1.1)",
    "Mozilla/5.0 (compatible; Shodan)",
    "Mozilla/5.0 zgrab/0.x",
    "Mozilla/5.0 (Nuclei - Open-source project (github.com/projectdiscovery/nuclei))",
    "Mozilla/5.00 (Nikto/2.5.0)",
    "sqlmap/1.8 (https://sqlmap.org)",
    "Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/141.0.0.0 Safari/537.36 Playwright/1.50",
    "Mozilla/5.0 Puppeteer",
    "Mozilla/5.0 (X11; Linux x86_64) Selenium",
    "Mozilla/5.0 (X11; Linux x86_64) WebDriver",
    "Mozilla/5.0 (X11; Linux x86_64) Cypress/13.0",
    "LinkChecker/10.0",
    "lychee/0.15.1",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Safelinks",
    "Mozilla/5.0 Proofpoint",
    "Mozilla/5.0 Mimecast",
    "Mozilla/5.0 Barracuda",
    "Mozilla/5.0 (compatible; urlscan.io)",
    "Mozilla/5.0 VirusTotal",
    "Mozilla/5.0 Checkly/1.0",
    "Datadog/Synthetics",
    "Mozilla/5.0 NewRelicSynthetics/1.0",
    "Mozilla/5.0 GTmetrix",
  ];
  for (const ua of agents) {
    assert.equal((await h.run(dl("/dl/mac", { "User-Agent": ua, Referer: "https://pill.dev/" }))).status, 302, ua);
  }
  assert.equal(h.points.length, 0);
});

test("/dl/linux-<arch>-<format>: without the bucket: the fallback file, counted once under its own name, campaign kept out of the link", async () => {
  const files = {
    "linux-x64-deb": "Pill-v1.0.1-linux-x86_64.deb",
    "linux-x64-rpm": "Pill-v1.0.1-linux-x86_64.rpm",
    "linux-x64-appimage": "Pill-v1.0.1-linux-x86_64.AppImage",
    "linux-arm64-deb": "Pill-v1.0.1-linux-aarch64.deb",
    "linux-arm64-rpm": "Pill-v1.0.1-linux-aarch64.rpm",
    "linux-arm64-appimage": "Pill-v1.0.1-linux-aarch64.AppImage",
  };
  for (const [target, file] of Object.entries(files)) {
    const h = harness();
    const location = `https://releases.pill.dev/v1.0.1/${file}`;
    const query = "?utm_source=HN&utm_medium=cpc&utm_campaign=launch&url=https://evil.example/&version=9.9.9";
    const r = await h.run(dl(`/dl/${target}${query}`, { "User-Agent": UA.linuxFirefox, Referer: "https://pill.dev/" }));
    assert.equal(r.status, 302, target);
    assert.equal(r.headers.get("location"), location, target);
    assert.equal(r.headers.get("cache-control"), "no-store", target);
    assert.equal(r.headers.get("set-cookie"), null, target);
    assert.deepEqual(h.points.map((p) => p.blobs.slice(0, 11)), [["download", "/", target, "", "hn", "cpc", "launch", "AE", "linux", "unknown", "unknown"]], target);
    // The same guards as every /dl/ target: redirected, not counted.
    for (const request of [
      dl(`/dl/${target}`, {}, "HEAD"),
      dl(`/dl/${target}`, { "Sec-Purpose": "prefetch" }),
      dl(`/dl/${target}`, { "User-Agent": UA.googlebot }),
      dl(`/dl/${target}`, { "User-Agent": UA.curl }),
      bareDl(`/dl/${target}`),
    ]) {
      assert.equal((await h.run(request)).headers.get("location"), location, target);
    }
    assert.equal(h.points.length, 1, target);
  }
});

test("/dl/linux: the home page's packages with the cleaned campaign, counted as outbound", async () => {
  const h = harness();
  const go = async (query: string, method = "GET") => {
    const r = await h.run(dl(`/dl/linux${query}`, { Referer: "https://pill.dev/" }, method));
    assert.equal(r.status, 302, query);
    return r.headers.get("location");
  };
  assert.equal(await go("?utm_source=Hacker%20News&utm_medium=social&utm_campaign=Launch&ref=news.ycombinator.com&next=https://evil.example/"), "https://pill.dev/?utm_source=hacker_news&utm_medium=social&utm_campaign=launch#linux-packages");
  assert.deepEqual(h.points.map((p) => p.blobs.slice(0, 7)), [["outbound", "/", "linux", "news.ycombinator.com", "hacker_news", "social", "launch"]]);
  assert.equal(await go(""), "https://pill.dev/#linux-packages");
  assert.equal(await go("?utm_campaign=launch", "HEAD"), "https://pill.dev/?utm_campaign=launch#linux-packages");
  assert.equal(await go("?utm_source=%23%26%3F"), "https://pill.dev/#linux-packages");
  assert.ok(h.points.every((p) => p.indexes[0] === "outbound"));
});

// ---- /install.sh and /install.ps1 ----

const SCRIPT = new TextEncoder().encode("#!/bin/sh\nset -eu\necho 'pill' é\r\n");
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function origin(status = 200): Request[] {
  const seen: Request[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const r = input instanceof Request ? input : new Request(input, init);
    seen.push(r);
    const body = r.method === "HEAD" || status !== 200 ? null : SCRIPT;
    return new Response(body, {
      status,
      headers: {
        "Content-Type": "application/x-sh",
        ETag: '"abc123"',
        "Cache-Control": "public, max-age=0, must-revalidate",
        "X-Custom": "kept",
      },
    });
  }) as typeof fetch;
  return seen;
}

const sh = (headers: Record<string, string> = {}, method = "GET"): Request =>
  withCf(
    new Request("https://pill.dev/install.sh", {
      method,
      headers: { "User-Agent": UA.curl, "CF-Connecting-IP": "192.0.2.7", ...headers },
    }),
    { country: "DE" },
  );

test("/install.sh: exact bytes and headers from the origin, and a curl GET is counted", async () => {
  const seen = origin();
  const h = harness();
  const r = await h.run(sh());
  assert.equal(seen.length, 1);
  assert.equal(seen[0]?.url, "https://pill.dev/install.sh");
  assert.equal(r.status, 200);
  const bytes = new Uint8Array(await r.arrayBuffer());
  assert.equal(createHash("sha256").update(bytes).digest("hex"), createHash("sha256").update(SCRIPT).digest("hex"));
  assert.equal(r.headers.get("content-type"), "application/x-sh");
  assert.equal(r.headers.get("etag"), '"abc123"');
  assert.equal(r.headers.get("x-custom"), "kept");
  assert.equal(r.headers.get("cache-control"), "public, max-age=0, must-revalidate");
  // This origin sends neither: the Worker fills both in.
  assert.equal(r.headers.get("strict-transport-security"), "max-age=31536000; includeSubDomains");
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  assert.equal(h.points.length, 1);
  assert.deepEqual(h.points[0]?.blobs.slice(0, 11), [
    "install_sh",
    "/install.sh",
    "curl",
    "",
    "",
    "",
    "",
    "DE",
    "other",
    "unknown",
    "unknown",
  ]);
  assert.match(blob(h.points[0], 12) ?? "", /^[0-9a-f]{16}$/);
});

test("/install.sh: wget and a low bot score still count; crawlers, HEAD and non-200 do not", async () => {
  origin();
  const h = harness();
  await h.run(sh({ "User-Agent": UA.wget }));
  await h.run(withCf(new Request("https://pill.dev/install.sh", { headers: { "User-Agent": UA.curl } }), { botManagement: { score: 1 } }));
  assert.equal(h.points.length, 2);
  assert.equal(blob(h.points[0], 3), "wget");
  await h.run(sh({ "User-Agent": UA.googlebot }));
  await h.run(sh({ "User-Agent": UA.bingbot }));
  await h.run(sh({ "User-Agent": "WhatsApp/2.23.20.0 A" }));
  await h.run(sh({ "User-Agent": "Iframely/1.3.1 (+https://iframely.com/docs/about)" }));
  await h.run(sh({ "User-Agent": "Misskey/2024.10.1 (https://misskey.io)" }));
  await h.run(sh({ "X-Moz": "prefetch" }));
  const pre = await h.run(sh({ "Sec-Purpose": "prefetch" }));
  assert.equal(pre.status, 200);
  assert.equal(createHash("sha256").update(new Uint8Array(await pre.arrayBuffer())).digest("hex"), createHash("sha256").update(SCRIPT).digest("hex"));
  const head = await h.run(sh({}, "HEAD"));
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("etag"), '"abc123"');
  origin(404);
  assert.equal((await h.run(sh())).status, 404);
  origin(500);
  assert.equal((await h.run(sh())).status, 500);
  assert.equal(h.points.length, 2);
});

test("/install.sh: INSTALL_SH_ORIGIN, and an unreachable origin is a 502", async () => {
  const seen = origin();
  const h = harness({ INSTALL_SH_ORIGIN: "https://pill-site.pages.dev/" });
  await h.run(sh({ "If-None-Match": '"x"' }));
  assert.equal(seen[0]?.url, "https://pill-site.pages.dev/install.sh");
  assert.equal(seen[0]?.headers.get("if-none-match"), '"x"');
  for (const bad of ["ftp://x", "nope", "http://pill-site.pages.dev", "http://127.0.0.1:8799", "https://user:pass@pill-site.pages.dev", "https://user@pill-site.pages.dev", " "]) {
    assert.equal(installUpstream(sh(), { INSTALL_SH_ORIGIN: bad }).url, "https://pill.dev/install.sh", bad);
  }
  assert.equal(installUpstream(sh(), { INSTALL_SH_ORIGIN: " https://pill-site.pages.dev/x?y " }).url, "https://pill-site.pages.dev/install.sh");
  const plain = origin();
  await harness({ INSTALL_SH_ORIGIN: "http://pill-site.pages.dev" }).run(sh());
  assert.equal(plain[0]?.url, "https://pill.dev/install.sh");
  globalThis.fetch = (async () => {
    throw new Error("down");
  }) as typeof fetch;
  const r = await h.run(sh());
  assert.equal(r.status, 502);
  assert.equal(r.headers.get("cache-control"), "no-store");
});

const ps1 = (headers: Record<string, string> = {}, method = "GET", path = "/install.ps1"): Request =>
  withCf(
    new Request(`https://pill.dev${path}`, { method, headers: { "User-Agent": UA.powerShell, "CF-Connecting-IP": "192.0.2.8", ...headers } }),
    { country: "DE" },
  );

test("/install.ps1: exact bytes and headers from the origin, and a PowerShell GET is counted", async () => {
  const seen = origin();
  const h = harness();
  const r = await h.run(ps1());
  assert.deepEqual(seen.map((q) => q.url), ["https://pill.dev/install.ps1"]);
  assert.equal(r.status, 200);
  assert.deepEqual(new Uint8Array(await r.arrayBuffer()), SCRIPT);
  for (const [name, value] of [["content-type", "application/x-sh"], ["etag", '"abc123"'], ["x-custom", "kept"], ["cache-control", "public, max-age=0, must-revalidate"], ["x-content-type-options", "nosniff"]] as const) {
    assert.equal(r.headers.get(name), value, name);
  }
  assert.deepEqual(h.points.map((p) => p.indexes), [["install_ps1"]]);
  assert.deepEqual(h.points[0]?.blobs.slice(0, 11), ["install_ps1", "/install.ps1", "powershell", "", "", "", "", "DE", "windows", "unknown", "unknown"]);
  assert.match(blob(h.points[0], 12) ?? "", /^[0-9a-f]{16}$/);
  // Pages sends HSTS and nosniff itself: its response goes out as the same object.
  const pages = new Response(SCRIPT, { headers: { "Strict-Transport-Security": "max-age=31536000; includeSubDomains", "X-Content-Type-Options": "nosniff" } });
  globalThis.fetch = (async () => pages) as typeof fetch;
  assert.equal(await h.run(ps1()), pages);
});

test("/install.ps1: every client that runs it counts; HEAD, prefetches, previews, crawlers and non-200 do not", async () => {
  origin();
  const h = harness();
  const preview = UA.powerShell.replace("7.5.4", "7.6.0-preview.4");
  for (const ua of [UA.windowsPowerShell, preview, UA.curl, UA.winEdge]) await h.run(ps1({ "User-Agent": ua }));
  assert.deepEqual(h.points.map((p) => blob(p, 3)), ["powershell", "powershell", "curl", "edge"]);
  for (const ua of [UA.googlebot, "WhatsApp/2.23.20.0 A", "Mozilla/5.0 SkypeUriPreview Preview/0.5", "Iframely/1.3.1 (+https://iframely.com/docs/about)"]) await h.run(ps1({ "User-Agent": ua }));
  await h.run(ps1({ "Sec-Purpose": "prefetch" }));
  assert.equal((await h.run(ps1({}, "HEAD"))).status, 200);
  for (const status of [304, 404, 500]) {
    origin(status);
    assert.equal((await h.run(ps1())).status, status);
  }
  assert.equal(h.points.length, 4);
});

test("/install.ps1: the exact path only, the same origin rule, not limited, a 502 that names it", async () => {
  const l = limiter(0);
  const seen = origin();
  const h = harness({ ANALYTICS_LIMITER: l.binding, INSTALL_SH_ORIGIN: "https://pill-site.pages.dev" });
  await h.run(ps1());
  assert.equal(seen[0]?.url, "https://pill-site.pages.dev/install.ps1");
  assert.equal(h.points.length, 1);
  assert.deepEqual(l.keys, []);
  for (const path of ["/install.ps1/", "/INSTALL.PS1", "/install.ps", "/install"]) await h.run(ps1({}, "GET", path));
  assert.equal(h.points.length, 1);
  globalThis.fetch = (async () => {
    throw new Error("down");
  }) as typeof fetch;
  const r = await h.run(ps1());
  assert.equal(r.status, 502);
  assert.equal(await r.text(), "install.ps1 is unavailable, try again shortly");
});

// ---- ANALYTICS_LIMITER ----

function limiter(allow: number, fail = false) {
  const keys: string[] = [];
  const counts = new Map<string, number>();
  const binding: RateLimit = {
    limit: async ({ key }) => {
      keys.push(key);
      if (fail) throw new Error("limiter down");
      const n = (counts.get(key) ?? 0) + 1;
      counts.set(key, n);
      return { success: n <= allow };
    },
  };
  return { binding, keys };
}

test("over the limit, /a/e still answers 204 and writes nothing", async () => {
  const l = limiter(2);
  const h = harness({ ANALYTICS_LIMITER: l.binding });
  for (let i = 0; i < 5; i++) assert.equal((await h.run(post({ event: "pageview" }))).status, 204);
  assert.equal(h.points.length, 2);
  assert.deepEqual(l.keys, Array(5).fill("203.0.113.9"));
});

test("over the limit, /dl/mac still redirects and writes nothing", async () => {
  const l = limiter(1);
  const h = harness({ ANALYTICS_LIMITER: l.binding });
  for (let i = 0; i < 3; i++) {
    const r = await h.run(dl("/dl/mac"));
    assert.equal(r.status, 302);
    assert.equal(r.headers.get("location"), "https://github.com/pill-tech/pill/releases/latest");
  }
  assert.equal(h.points.length, 1);
});

test("the limiter keys IPv6 clients by /64, and is not consulted for /install.sh", async () => {
  const l = limiter(1);
  const h = harness({ ANALYTICS_LIMITER: l.binding });
  await h.run(post({ event: "pageview" }, { "CF-Connecting-IP": "2001:db8:1:2::a" }));
  await h.run(post({ event: "pageview" }, { "CF-Connecting-IP": "2001:db8:1:2::b" }));
  assert.deepEqual(l.keys, ["2001:db8:1:2::/64", "2001:db8:1:2::/64"]);
  assert.equal(h.points.length, 1);
  origin();
  await h.run(sh());
  await h.run(sh());
  assert.equal(l.keys.length, 2);
  assert.equal(h.points.length, 3);
});

test("a failing limiter fails open: rows are still written", async () => {
  const l = limiter(0, true);
  const h = harness({ ANALYTICS_LIMITER: l.binding });
  assert.equal((await h.run(post({ event: "pageview" }))).status, 204);
  assert.equal((await h.run(dl("/dl/mac"))).status, 302);
  assert.equal(h.points.length, 2);
});

test("other /a/ paths are the Worker's 404; everything else passes through to Pages, via the default export too", async () => {
  const h = harness();
  const a = await h.run(new Request("https://pill.dev/a/other"));
  assert.equal(a.status, 404);
  assert.equal(await a.text(), "not found");
  const seen: Request[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const r = input instanceof Request ? input : new Request(input, init);
    seen.push(r);
    return new Response("pages 404", { status: 404, headers: { "X-From": "pages" } });
  }) as typeof fetch;
  const pending: Promise<unknown>[] = [];
  const request = new Request("https://pill.dev/xml?a=1");
  const r = await worker.fetch(request, {}, { waitUntil: (p) => void pending.push(p) });
  assert.equal(r.status, 404);
  assert.equal(r.headers.get("x-from"), "pages");
  assert.equal(await r.text(), "pages 404");
  assert.equal(seen.length, 1);
  assert.equal(seen[0], request);
  assert.equal(pending.length, 0);
});

// ---- Response headers ----

const HSTS = "max-age=31536000; includeSubDomains";

test("NO_STORE: no-store, nosniff and HSTS, frozen", () => {
  assert.deepEqual({ ...NO_STORE }, {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Strict-Transport-Security": HSTS,
  });
  assert.ok(Object.isFrozen(NO_STORE));
});

test("every answer the Worker writes carries HSTS beside no-store and nosniff", async () => {
  const h = harness();
  globalThis.fetch = (async () => {
    throw new Error("down");
  }) as typeof fetch;
  const cases: [string, Request, number][] = [
    ["/a/e pageview", post({ event: "pageview" }), 204],
    ["/a/e bad json", post("not json"), 400],
    ["/a/e other origin", post({ event: "pageview" }, { Origin: "https://evil.example" }), 403],
    ["/a/e too large", post(JSON.stringify({ event: "pageview", path: "/" + "a".repeat(MAX_BODY) })), 413],
    ["/a/e GET", new Request("https://pill.dev/a/e"), 405],
    ["/a/other", new Request("https://pill.dev/a/other"), 404],
    ["/dl/mac", dl("/dl/mac"), 302],
    ["/dl/mac HEAD", dl("/dl/mac", {}, "HEAD"), 302],
    ["/dl/windows", dl("/dl/windows"), 404],
    ["/dl/mac POST", dl("/dl/mac", {}, "POST"), 405],
    ["/x", new Request("https://pill.dev/x", { headers: { "User-Agent": UA.iphone } }), 302],
    ["/github/launch", new Request("https://pill.dev/github/launch", { headers: { "User-Agent": UA.iphone } }), 302],
    ["/x POST", new Request("https://pill.dev/x", { method: "POST" }), 405],
    ["/install.sh unreachable", sh(), 502],
    ["/install.ps1 unreachable", ps1(), 502],
  ];
  for (const [label, request, status] of cases) {
    const r = await h.run(request);
    assert.equal(r.status, status, label);
    assert.equal(r.headers.get("strict-transport-security"), HSTS, label);
    assert.equal(r.headers.get("cache-control"), "no-store", label);
    assert.equal(r.headers.get("x-content-type-options"), "nosniff", label);
  }
});

test("/install.sh carries HSTS and nosniff: as is from an origin that sends them, filled in otherwise", async () => {
  const h = harness();
  // Pages today: both headers already there, so the very same response goes out.
  const pages = new Response(SCRIPT, {
    status: 200,
    headers: { "Content-Type": "application/x-sh", "Strict-Transport-Security": HSTS, "X-Content-Type-Options": "nosniff", ETag: '"p1"' },
  });
  globalThis.fetch = (async () => pages) as typeof fetch;
  const same = await h.run(sh());
  assert.equal(same, pages, "returned untouched, not copied");
  assert.equal(same.headers.get("strict-transport-security"), HSTS);
  assert.equal(same.headers.get("x-content-type-options"), "nosniff");

  // An origin with a weaker HSTS and no nosniff: both set, everything else the origin's.
  globalThis.fetch = (async () =>
    new Response(SCRIPT, {
      status: 200,
      headers: { "Content-Type": "application/x-sh", "Strict-Transport-Security": "max-age=0", ETag: '"p2"', "X-Custom": "kept", "Set-Cookie": "a=1" },
    })) as typeof fetch;
  const fixed = await h.run(sh());
  assert.equal(fixed.status, 200);
  assert.equal(fixed.headers.get("strict-transport-security"), HSTS);
  assert.equal(fixed.headers.get("x-content-type-options"), "nosniff");
  assert.equal(fixed.headers.get("etag"), '"p2"');
  assert.equal(fixed.headers.get("x-custom"), "kept");
  assert.equal(fixed.headers.get("content-type"), "application/x-sh");
  const bytes = new Uint8Array(await fixed.arrayBuffer());
  assert.equal(createHash("sha256").update(bytes).digest("hex"), createHash("sha256").update(SCRIPT).digest("hex"), "same bytes");

  // HEAD, 304 and 404 from the origin keep their status and get both too.
  for (const [status, method] of [[200, "HEAD"], [304, "GET"], [404, "GET"]] as const) {
    origin(status);
    const r = await h.run(sh(status === 304 ? { "If-None-Match": '"abc123"' } : {}, method));
    assert.equal(r.status, status, `${method} ${status}`);
    assert.equal(r.headers.get("strict-transport-security"), HSTS, `${method} ${status}`);
    assert.equal(r.headers.get("x-content-type-options"), "nosniff", `${method} ${status}`);
    assert.equal(r.headers.get("etag"), '"abc123"', `${method} ${status}`);
  }
});

test("secureInstall: only missing or different values are set; the status text survives", () => {
  const partial = new Response("x", { status: 200, statusText: "Fine", headers: { "X-Content-Type-Options": "nosniff" } });
  const out = secureInstall(partial);
  assert.notEqual(out, partial);
  assert.equal(out.statusText, "Fine");
  assert.equal(out.headers.get("strict-transport-security"), HSTS);
  assert.equal(out.headers.get("x-content-type-options"), "nosniff");
  const sniffable = secureInstall(new Response("x", { headers: { "Strict-Transport-Security": HSTS, "X-Content-Type-Options": "sniff-me" } }));
  assert.equal(sniffable.headers.get("x-content-type-options"), "nosniff");
});

test("Pages pass-throughs keep their own headers: no HSTS added by the Worker", async () => {
  const h = harness();
  const page = await handle(new Request("https://pill.dev/xml"), h.env, h.ctx, NOW, undefined, async () => new Response("pages", { status: 200 }));
  assert.equal(page.headers.get("strict-transport-security"), null);
});
