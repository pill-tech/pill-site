// OS, browser family, bot filters and the daily session hash.

import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";

import { familyOf, isBot, isInstallCrawler, osOf, sessionHash } from "../src/client.ts";
import { UA } from "./fixtures.ts";

const req = (ua: string | undefined, extra: Record<string, string> = {}, cf?: object): Request => {
  const headers: Record<string, string> = { ...extra };
  if (ua !== undefined) headers["User-Agent"] = ua;
  const r = new Request("https://pill.dev/a/e", { headers });
  if (cf) Object.defineProperty(r, "cf", { value: cf });
  return r;
};

test("OS from the user agent, then Sec-CH-UA-Platform", () => {
  assert.equal(osOf(req(UA.macSafari)), "mac");
  assert.equal(osOf(req(UA.winEdge)), "windows");
  assert.equal(osOf(req(UA.linuxFirefox)), "linux");
  assert.equal(osOf(req(UA.iphone)), "ios");
  assert.equal(osOf(req(UA.android)), "android");
  assert.equal(osOf(req(UA.curl)), "other");
  assert.equal(osOf(req(UA.curl, { "Sec-CH-UA-Platform": '"macOS"' })), "mac");
  assert.equal(osOf(req(undefined)), "other");
});

test("browser and tool families", () => {
  assert.equal(familyOf(req(UA.macSafari)), "safari");
  assert.equal(familyOf(req(UA.macChrome)), "chrome");
  assert.equal(familyOf(req(UA.winEdge)), "edge");
  assert.equal(familyOf(req(UA.linuxFirefox)), "firefox");
  assert.equal(familyOf(req(UA.curl)), "curl");
  assert.equal(familyOf(req(UA.wget)), "wget");
  assert.equal(familyOf(req("")), "other");
});

test("page-event bots: crawlers, headless, scripts, no UA, low or verified bot scores", () => {
  for (const ua of [UA.googlebot, UA.bingbot, UA.headless, UA.lighthouse, UA.curl, UA.wget, UA.python, UA.go, "", "  "]) {
    assert.ok(isBot(req(ua)), ua);
  }
  assert.ok(isBot(req(undefined)));
  for (const ua of [UA.macSafari, UA.macChrome, UA.winEdge, UA.linuxFirefox, UA.iphone, UA.android]) {
    assert.ok(!isBot(req(ua)), ua);
  }
  assert.ok(isBot(req(UA.macSafari, {}, { botManagement: { score: 5 } })));
  assert.ok(!isBot(req(UA.macSafari, {}, { botManagement: { score: 30 } })));
  // A score of 0 means "not computed".
  assert.ok(!isBot(req(UA.macSafari, {}, { botManagement: { score: 0 } })));
  assert.ok(isBot(req(UA.macSafari, {}, { botManagement: { score: 99, verifiedBot: true } })));
});

test("install.sh drops crawlers only: curl and wget count, even with a low bot score", () => {
  assert.ok(!isInstallCrawler(req(UA.curl)));
  assert.ok(!isInstallCrawler(req(UA.wget)));
  assert.ok(!isInstallCrawler(req(UA.curl, {}, { botManagement: { score: 1 } })));
  assert.ok(!isInstallCrawler(req(undefined)));
  assert.ok(isInstallCrawler(req(UA.googlebot)));
  assert.ok(isInstallCrawler(req(UA.bingbot)));
  assert.ok(isInstallCrawler(req(UA.curl, {}, { botManagement: { verifiedBot: true } })));
});

test("session hash: HMAC of day|ip|family, 16 hex, rotates daily UTC, never the IP", async () => {
  const salt = "s3cret-salt-for-tests";
  const r = req(UA.macSafari, { "CF-Connecting-IP": "203.0.113.9" });
  const day1 = new Date("2026-12-09T23:59:59Z");
  const h = await sessionHash(r, salt, day1);
  const expected = createHmac("sha256", salt).update("2026-12-09|203.0.113.9|safari:mac").digest("hex").slice(0, 16);
  assert.equal(h, expected);
  assert.match(h, /^[0-9a-f]{16}$/);
  assert.equal(await sessionHash(r, salt, new Date("2026-12-09T00:00:00Z")), h);
  assert.notEqual(await sessionHash(r, salt, new Date("2026-12-10T00:00:00Z")), h);
  assert.notEqual(await sessionHash(req(UA.macSafari, { "CF-Connecting-IP": "203.0.113.10" }), salt, day1), h);
  assert.notEqual(await sessionHash(req(UA.macChrome, { "CF-Connecting-IP": "203.0.113.9" }), salt, day1), h);
  assert.notEqual(await sessionHash(r, "another-salt", day1), h);
  assert.ok(!h.includes("203"));
});

test("no salt: 'none', never anything derived from the IP", async () => {
  const r = req(UA.macSafari, { "CF-Connecting-IP": "203.0.113.9" });
  assert.equal(await sessionHash(r, undefined, new Date()), "none");
  assert.equal(await sessionHash(r, "", new Date()), "none");
});
