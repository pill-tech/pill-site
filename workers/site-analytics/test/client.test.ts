// OS, browser family, bot filters and the daily session hash.

import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";

import { clientAddress, familyOf, isBot, isInstallCrawler, isPrefetch, MIN_SALT_LENGTH, osOf, sessionHash, usableSalt } from "../src/client.ts";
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
  assert.equal(familyOf(req(UA.windowsPowerShell)), "powershell");
  assert.equal(familyOf(req(UA.powerShell)), "powershell");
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
  const salt = "s3cret-salt-for-tests-0123456789abcdef";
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

test("a missing, blank or short salt fails closed to 'none'", async () => {
  const r = req(UA.macSafari, { "CF-Connecting-IP": "203.0.113.9" });
  assert.equal(MIN_SALT_LENGTH, 32);
  for (const salt of [undefined, "", " ", "\n", "a", "a".repeat(31), `  ${"a".repeat(31)}  `, "\t".repeat(40)]) {
    assert.equal(usableSalt(salt), undefined, JSON.stringify(salt));
    assert.equal(await sessionHash(r, salt, new Date()), "none", JSON.stringify(salt));
  }
});

test("the salt is trimmed: surrounding whitespace gives the same hash", async () => {
  const r = req(UA.macSafari, { "CF-Connecting-IP": "203.0.113.9" });
  const day = new Date("2026-12-09T12:00:00Z");
  const clean = "a".repeat(32);
  assert.equal(usableSalt(`  ${clean}\n`), clean);
  const h = await sessionHash(r, clean, day);
  assert.match(h, /^[0-9a-f]{16}$/);
  assert.equal(await sessionHash(r, `  ${clean}\n`, day), h);
  assert.equal(h, createHmac("sha256", clean).update("2026-12-09|203.0.113.9|safari:mac").digest("hex").slice(0, 16));
  // The cached key follows the salt: a different salt hashes differently.
  assert.notEqual(await sessionHash(r, "b".repeat(32), day), h);
  assert.equal(await sessionHash(r, clean, day), h);
});

test("addresses: IPv4 as is, IPv6 cut to its /64, mapped IPv4 unwrapped", () => {
  const at = (ip?: string) => clientAddress(req(UA.macSafari, ip === undefined ? {} : { "CF-Connecting-IP": ip }));
  assert.equal(at("203.0.113.9"), "203.0.113.9");
  assert.equal(at("2001:db8:1:2:3:4:5:6"), "2001:db8:1:2::/64");
  assert.equal(at("2001:DB8:1:2::9"), "2001:db8:1:2::/64");
  assert.equal(at("2001:db8::1"), "2001:db8:0:0::/64");
  assert.equal(at("fe80::1%eth0"), "fe80:0:0:0::/64");
  assert.equal(at("::ffff:198.51.100.7"), "198.51.100.7");
  assert.equal(at("999.1.1.1"), "unknown");
  assert.equal(at("not-an-ip"), "unknown");
  assert.equal(at(), "unknown");
});

test("IPv6 hosts in one /64 share a session hash; another /64 does not", async () => {
  const salt = "c".repeat(40);
  const day = new Date("2026-12-09T12:00:00Z");
  const h = (ip: string) => sessionHash(req(UA.macSafari, { "CF-Connecting-IP": ip }), salt, day);
  assert.equal(await h("2001:db8:1:2::a"), await h("2001:db8:1:2:ffff::b"));
  assert.notEqual(await h("2001:db8:1:2::a"), await h("2001:db8:1:3::a"));
  assert.equal(
    await h("2001:db8:1:2::a"),
    createHmac("sha256", salt).update("2026-12-09|2001:db8:1:2::/64|safari:mac").digest("hex").slice(0, 16),
  );
});

test("link previewers are crawlers; CUBOT phones are not", () => {
  const previewers = [
    "WhatsApp/2.23.20.0 A",
    "TelegramBot (like TwitterBot)",
    "Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)",
    "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)",
    "Twitterbot/1.0",
    "LinkedInBot/1.0 (compatible; Mozilla/5.0; Apache-HttpClient +http://www.linkedin.com)",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.1.1 Safari/605.1.15 (Applebot/0.1; +http://www.apple.com/go/applebot)",
  ];
  for (const ua of previewers) {
    assert.ok(isBot(req(ua)), ua);
    assert.ok(isInstallCrawler(req(ua)), ua);
  }
  const cubot =
    "Mozilla/5.0 (Linux; Android 13; CUBOT X70 Build/TP1A.220624.014) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36";
  assert.ok(!isBot(req(cubot)));
  assert.ok(!isInstallCrawler(req(cubot)));
});

test("Fediverse and Bluesky link fetchers are crawlers, for pages, /dl/* and /install.sh", () => {
  for (const ua of [
    "http.rb/5.1.1 (Mastodon/4.2.0; +https://mastodon.social/)",
    "Bluesky Cardyb/1.1",
    "Iframely/1.3.1 (+https://iframely.com/docs/about)",
    "Misskey/2024.10.1 (https://misskey.io)",
    "Pleroma 2.6.2; https://pleroma.example <admin@pleroma.example>",
    "Akkoma 3.13.2; https://akkoma.example <admin@akkoma.example>",
  ]) {
    assert.ok(isBot(req(ua)), ua);
    assert.ok(isInstallCrawler(req(ua)), ua);
  }
});

test("prefetch and prerender requests are recognised", () => {
  assert.ok(isPrefetch(req(UA.macChrome, { "Sec-Purpose": "prefetch" })));
  assert.ok(isPrefetch(req(UA.linuxFirefox, { "X-Moz": "prefetch" })));
  assert.ok(isPrefetch(req(UA.macChrome, { "Sec-Purpose": "prefetch;prerender" })));
  assert.ok(isPrefetch(req(UA.macSafari, { Purpose: "prefetch" })));
  assert.ok(!isPrefetch(req(UA.macChrome)));
});
