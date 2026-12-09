// /dl/<target> destinations and their overrides.

import assert from "node:assert/strict";
import { test } from "node:test";

import { resolveTarget, TARGETS } from "../src/targets.ts";

const RELEASES = "https://github.com/pill-tech/pill/releases/latest";

test("defaults", () => {
  assert.equal(resolveTarget("mac", {}), RELEASES);
  assert.equal(resolveTarget("linux", {}), RELEASES);
  assert.equal(resolveTarget("releases", {}), RELEASES);
  assert.equal(resolveTarget("github", {}), "https://github.com/pill-tech/pill");
  assert.equal(resolveTarget("ios", {}), "https://pill.dev/#get");
  assert.equal(resolveTarget("android", {}), "https://pill.dev/#get");
  assert.deepEqual(Object.keys(TARGETS).sort(), ["android", "github", "ios", "linux", "mac", "releases"]);
});

test("unknown targets, including inherited keys, resolve to nothing", () => {
  assert.equal(resolveTarget("windows", {}), undefined);
  assert.equal(resolveTarget("constructor", {}), undefined);
  assert.equal(resolveTarget("__proto__", {}), undefined);
});

test("https overrides win; malformed or non-https ones are ignored", () => {
  assert.equal(resolveTarget("mac", { DL_MAC_URL: " https://releases.pill.dev/pill.dmg " }), "https://releases.pill.dev/pill.dmg");
  assert.equal(resolveTarget("linux", { DL_LINUX_URL: "https://releases.pill.dev/pill.tar.gz" }), "https://releases.pill.dev/pill.tar.gz");
  assert.equal(resolveTarget("ios", { DL_IOS_URL: "https://apps.apple.com/app/id1" }), "https://apps.apple.com/app/id1");
  assert.equal(resolveTarget("android", { DL_ANDROID_URL: "https://play.google.com/store/apps/details?id=dev.pill" }), "https://play.google.com/store/apps/details?id=dev.pill");
  assert.equal(resolveTarget("mac", { DL_MAC_URL: "http://releases.pill.dev/pill.dmg" }), RELEASES);
  assert.equal(resolveTarget("mac", { DL_MAC_URL: "javascript:alert(1)" }), RELEASES);
  assert.equal(resolveTarget("mac", { DL_MAC_URL: "not a url" }), RELEASES);
  assert.equal(resolveTarget("mac", { DL_MAC_URL: "https://u:p@evil.example/" }), RELEASES);
  // github and releases take no override.
  assert.equal(resolveTarget("github", { DL_MAC_URL: "https://x.example/" }), "https://github.com/pill-tech/pill");
});
