// /dl/<target> destinations, their overrides, and which visits count as downloads.

import assert from "node:assert/strict";
import { test } from "node:test";

import { httpsUrl, resolveTarget, TARGETS } from "../src/targets.ts";

const RELEASES = "https://github.com/pill-tech/pill/releases/latest";

test("defaults: release targets are downloads; github and Coming-soon stores are outbound", () => {
  assert.deepEqual(resolveTarget("mac", {}), { url: RELEASES, event: "download" });
  assert.deepEqual(resolveTarget("linux", {}), { url: RELEASES, event: "download" });
  assert.deepEqual(resolveTarget("releases", {}), { url: RELEASES, event: "download" });
  assert.deepEqual(resolveTarget("github", {}), { url: "https://github.com/pill-tech/pill", event: "outbound" });
  assert.deepEqual(resolveTarget("ios", {}), { url: "https://pill.dev/#download", event: "outbound" });
  assert.deepEqual(resolveTarget("android", {}), { url: "https://pill.dev/#download", event: "outbound" });
  assert.deepEqual(Object.keys(TARGETS).sort(), ["android", "github", "ios", "linux", "mac", "releases"]);
});

test("unknown targets, including inherited keys, resolve to nothing", () => {
  assert.equal(resolveTarget("windows", {}), undefined);
  assert.equal(resolveTarget("constructor", {}), undefined);
  assert.equal(resolveTarget("__proto__", {}), undefined);
});

test("https overrides win, and make the stores downloads; malformed or non-https ones are ignored", () => {
  assert.deepEqual(resolveTarget("mac", { DL_MAC_URL: " https://releases.pill.dev/pill.dmg " }), {
    url: "https://releases.pill.dev/pill.dmg",
    event: "download",
  });
  assert.equal(resolveTarget("linux", { DL_LINUX_URL: "https://releases.pill.dev/pill.tar.gz" })?.url, "https://releases.pill.dev/pill.tar.gz");
  assert.deepEqual(resolveTarget("ios", { DL_IOS_URL: "https://apps.apple.com/app/id1" }), {
    url: "https://apps.apple.com/app/id1",
    event: "download",
  });
  assert.deepEqual(resolveTarget("android", { DL_ANDROID_URL: "https://play.google.com/store/apps/details?id=dev.pill" }), {
    url: "https://play.google.com/store/apps/details?id=dev.pill",
    event: "download",
  });
  for (const bad of ["http://releases.pill.dev/pill.dmg", "javascript:alert(1)", "not a url", "https://u:p@evil.example/", "https://u@evil.example/", " "]) {
    assert.deepEqual(resolveTarget("mac", { DL_MAC_URL: bad }), { url: RELEASES, event: "download" }, bad);
    assert.deepEqual(resolveTarget("ios", { DL_IOS_URL: bad }), { url: "https://pill.dev/#download", event: "outbound" }, bad);
  }
  // github and releases take no override.
  assert.deepEqual(resolveTarget("github", { DL_MAC_URL: "https://x.example/" }), { url: "https://github.com/pill-tech/pill", event: "outbound" });
});

test("httpsUrl", () => {
  assert.equal(httpsUrl("https://pill-site.pages.dev"), "https://pill-site.pages.dev/");
  assert.equal(httpsUrl("http://pill-site.pages.dev"), undefined);
  assert.equal(httpsUrl("https://user:pass@pill-site.pages.dev"), undefined);
  assert.equal(httpsUrl(undefined), undefined);
  assert.equal(httpsUrl(""), undefined);
});
