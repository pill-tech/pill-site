// /dl/<target> destinations, their overrides, and which visits count as downloads.

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

import { httpsUrl, LINUX_PICKER, resolveTarget, STORE_DIRECT, STORE_SURFACES, TARGETS, withUtm } from "../src/targets.ts";
import { type Installer, STABLE } from "./releases-fake.ts";

const RELEASES = "https://github.com/pill-tech/pill/releases/latest";

test("defaults: release targets are downloads; the Linux packages, github and Coming-soon stores are outbound", () => {
  assert.deepEqual(resolveTarget("mac", {}), { url: RELEASES, event: "download" });
  assert.deepEqual(resolveTarget("linux", {}), { url: "https://pill.dev/#linux-packages", event: "outbound", carryUtm: true });
  assert.deepEqual(resolveTarget("releases", {}), { url: RELEASES, event: "download" });
  assert.deepEqual(resolveTarget("github", {}), { url: "https://github.com/pill-tech/pill", event: "outbound" });
  assert.deepEqual(resolveTarget("ios", {}), { url: "https://pill.dev/#download", event: "outbound" });
  assert.deepEqual(resolveTarget("android", {}), { url: "https://pill.dev/#download", event: "outbound" });
  assert.deepEqual(Object.keys(TARGETS).filter((k) => !/^linux-/.test(k)).sort(), ["android", "github", "ios", "linux", "mac", "releases"]);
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
  assert.deepEqual(resolveTarget("ios", { DL_IOS_URL: "https://apps.apple.com/app/id1" }), {
    url: "https://apps.apple.com/app/id1?pt=130057360&ct=pill_dev_direct&mt=8",
    event: "download",
  });
  assert.deepEqual(resolveTarget("android", { DL_ANDROID_URL: "https://play.google.com/store/apps/details?id=dev.pill.app" }), {
    url: "https://play.google.com/store/apps/details?id=dev.pill.app&referrer=utm_source%3Dpill_dev%26utm_medium%3Dwebsite%26utm_campaign%3Dpill_dev_direct",
    event: "download",
  });
  for (const bad of ["http://releases.pill.dev/pill.dmg", "javascript:alert(1)", "not a url", "https://u:p@evil.example/", "https://u@evil.example/", " "]) {
    assert.deepEqual(resolveTarget("mac", { DL_MAC_URL: bad }), { url: RELEASES, event: "download" }, bad);
    assert.deepEqual(resolveTarget("ios", { DL_IOS_URL: bad }), { url: "https://pill.dev/#download", event: "outbound" }, bad);
  }
  // github, releases and linux take no override, the DL_LINUX_URL there once was included.
  assert.deepEqual(resolveTarget("github", { DL_MAC_URL: "https://x.example/" }), { url: "https://github.com/pill-tech/pill", event: "outbound" });
  const old = { DL_MAC_URL: "https://x.example/", DL_LINUX_URL: "https://releases.pill.dev/pill.tar.gz" };
  assert.deepEqual(resolveTarget("linux", old), resolveTarget("linux", {}));
});

test("httpsUrl", () => {
  assert.equal(httpsUrl("https://pill-site.pages.dev"), "https://pill-site.pages.dev/");
  assert.equal(httpsUrl("http://pill-site.pages.dev"), undefined);
  assert.equal(httpsUrl("https://user:pass@pill-site.pages.dev"), undefined);
  assert.equal(httpsUrl(undefined), undefined);
  assert.equal(httpsUrl(""), undefined);
});

// ---- The fallback addresses (test/releases.test.ts has the live release) ----

const WRANGLER = readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");
const DL_MAC_URL = /^DL_MAC_URL = "([^"]+)"$/m.exec(WRANGLER)?.[1];
const DL_IOS_URL = /^DL_IOS_URL = "([^"]+)"$/m.exec(WRANGLER)?.[1];
const DL_ANDROID_URL = /^DL_ANDROID_URL = "([^"]+)"$/m.exec(WRANGLER)?.[1];

/** Every /dl/ target that is one file: the manifest's os, arch and file ending it must be. */
const FILES: Readonly<Record<string, readonly [os: string, arch: string, ending: string]>> = {
  mac: ["macos", "universal", ".dmg"],
  "linux-x64-deb": ["linux", "x86_64", ".deb"],
  "linux-x64-rpm": ["linux", "x86_64", ".rpm"],
  "linux-x64-appimage": ["linux", "x86_64", ".AppImage"],
  "linux-arm64-deb": ["linux", "aarch64", ".deb"],
  "linux-arm64-rpm": ["linux", "aarch64", ".rpm"],
  "linux-arm64-appimage": ["linux", "aarch64", ".AppImage"],
};

test("each installer's fallback is one release's file for its os, arch and format", () => {
  assert.match(STABLE.version, /^\d+\.\d+\.\d+$/);
  assert.equal(STABLE.channel, "stable");
  assert.ok(DL_MAC_URL, "wrangler.toml sets DL_MAC_URL");
  assert.deepEqual(Object.keys(TARGETS).filter((k) => /^linux-/.test(k)).sort(), Object.keys(FILES).filter((k) => k !== "mac").sort());
  for (const [target, [os, arch, ending]] of Object.entries(FILES)) {
    const found = STABLE.installers.filter((a) => a.os === os && a.arch === arch && a.name.endsWith(ending));
    assert.equal(found.length, 1, `${target}: one manifest entry`);
    const file = found[0] as Installer;
    assert.equal(file.kind, "installer", target);
    assert.equal(file.name, `Pill-v${STABLE.version}-${os}-${arch}${ending}`, target);
    assert.equal(file.url, `https://releases.pill.dev/v${STABLE.version}/${file.name}`, target);
    assert.ok(file.size > 0 && /^[0-9a-f]{64}$/.test(file.sha256), target);
    assert.deepEqual(TARGETS[target]?.file, { os, arch, ending }, target);
    assert.deepEqual(resolveTarget(target, { DL_MAC_URL }), { url: file.url, event: "download" }, target);
  }
  // Nothing in that manifest is left without a button: a new installer needs a decision here.
  assert.equal(STABLE.installers.length, Object.keys(FILES).length);
});

// ---- The stores: each address carries the page the link was on, for the store's own console ----

/** What every surface is, written out: the addresses the stores are sent. */
const STORE_URLS: readonly (readonly [page: string | undefined, surface: string])[] = [
  ["/", "pill_dev_home"],
  ["/zh/", "pill_dev_zh"],
  ["/zh-tw/", "pill_dev_zh_tw"],
  ["/support/", "pill_dev_support"],
  [undefined, "pill_dev_direct"],
];

test("/dl/ios is a download from Pill's page on the App Store, by an App Store Connect campaign link", () => {
  assert.equal(DL_IOS_URL, "https://apps.apple.com/app/apple-store/id6851017535");
  for (const [page, surface] of STORE_URLS) {
    const url = `https://apps.apple.com/app/apple-store/id6851017535?pt=130057360&ct=${surface}&mt=8`;
    assert.deepEqual(resolveTarget("ios", { DL_IOS_URL }, undefined, page), { url, event: "download" }, surface);
  }
});

test("/dl/android is a download from Pill's page on Google Play, with a referrer for Play Console", () => {
  assert.equal(DL_ANDROID_URL, "https://play.google.com/store/apps/details?id=dev.pill.app");
  for (const [page, surface] of STORE_URLS) {
    const url = `https://play.google.com/store/apps/details?id=dev.pill.app&referrer=utm_source%3Dpill_dev%26utm_medium%3Dwebsite%26utm_campaign%3D${surface}`;
    assert.deepEqual(resolveTarget("android", { DL_ANDROID_URL }, undefined, page), { url, event: "download" }, surface);
  }
});

test("a store is told one of a closed list of names, and nothing else goes to a store or anywhere", () => {
  assert.deepEqual([...Object.entries(STORE_SURFACES), [undefined, STORE_DIRECT]], STORE_URLS.map((s) => [...s]));
  for (const [, surface] of STORE_URLS) assert.match(surface, /^pill_dev_[a-z_]{1,21}$/, "Apple takes at most 30 characters");
  // A page with no name of its own, or a path that only looks like one, is told as a direct link.
  for (const page of ["/zh", "/ZH/", "/privacy/", "/zh/?ct=x", "constructor", "__proto__", ""]) {
    assert.deepEqual(resolveTarget("ios", { DL_IOS_URL }, undefined, page), resolveTarget("ios", { DL_IOS_URL }), page);
    assert.deepEqual(resolveTarget("android", { DL_ANDROID_URL }, undefined, page), resolveTarget("android", { DL_ANDROID_URL }), page);
  }
  // With no store address, and for everything that is no store, the page changes nothing.
  for (const target of Object.keys(TARGETS)) assert.deepEqual(resolveTarget(target, {}, undefined, "/zh/"), resolveTarget(target, {}), target);
  assert.deepEqual(resolveTarget("mac", { DL_MAC_URL }, undefined, "/"), { url: DL_MAC_URL, event: "download" });
});

test("every page of the site with a store link has its name, and every name a page", () => {
  const pub = new URL("../../../public/", import.meta.url);
  const linking = readdirSync(pub, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".html") && /href="(?:https:\/\/pill\.dev)?\/dl\/(?:ios|android)["?#]/.test(readFileSync(new URL(f, pub), "utf8")))
    .map((f) => `/${f.replace(/index\.html$/, "")}`);
  assert.deepEqual(linking.sort(), Object.keys(STORE_SURFACES).sort());
});

test("only the literal names resolve, and no variable moves a Linux file", () => {
  for (const near of [
    "linux-x64", "linux-deb", "linux-arm64", "linux-x86_64-deb", "linux-aarch64-deb", "linux-amd64-deb", "linux-x64-snap", "linux-x64-tar",
    "linux-x64-deb-", "linux-x64-deb.sig", "linux-x64-debx", "linux-.*-deb", "linux-riscv64-deb", "LINUX-X64-DEB", "mac-arm64",
    "windows", "windows-x64", "windows-x64-exe", "windows-x64-msi",
  ]) {
    assert.equal(resolveTarget(near, {}), undefined, near);
  }
  const elsewhere = { DL_MAC_URL: "https://x.example/", DL_LINUX_URL: "https://x.example/", DL_IOS_URL: "https://x.example/", DL_ANDROID_URL: "https://x.example/" };
  for (const target of Object.keys(FILES).filter((k) => k !== "mac")) assert.deepEqual(resolveTarget(target, elsewhere), resolveTarget(target, {}), target);
});

// ---- /dl/linux, the home page's packages ----

test("/dl/linux goes to the packages on pill.dev, and is no download", () => {
  assert.equal(TARGETS.linux, LINUX_PICKER);
  assert.deepEqual(LINUX_PICKER, { url: "https://pill.dev/#linux-packages", kind: "outbound", carryUtm: true });
  // No file, store or other site is ever handed the visit's campaign.
  for (const [name, target] of Object.entries(TARGETS)) if (target.carryUtm) assert.equal(new URL(target.url).origin, "https://pill.dev", name);
});

test("withUtm puts only the set values in the query, before the fragment", () => {
  assert.equal(withUtm(LINUX_PICKER.url, { source: "hn", medium: "social", campaign: "launch_week" }), "https://pill.dev/?utm_source=hn&utm_medium=social&utm_campaign=launch_week#linux-packages");
  assert.equal(withUtm(LINUX_PICKER.url, { source: "", medium: "", campaign: "launch" }), "https://pill.dev/?utm_campaign=launch#linux-packages");
  assert.equal(withUtm(LINUX_PICKER.url, { source: "", medium: "", campaign: "" }), "https://pill.dev/#linux-packages");
  assert.equal(withUtm(LINUX_PICKER.url, { source: "a&b=c#d", medium: "", campaign: "" }), "https://pill.dev/?utm_source=a%26b%3Dc%23d#linux-packages");
});
