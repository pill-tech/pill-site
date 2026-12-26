// /dl/<target> destinations, their overrides, and which visits count as downloads.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { httpsUrl, LINUX_PICKER, resolveTarget, TARGETS, withUtm } from "../src/targets.ts";

const RELEASES = "https://github.com/pill-tech/pill/releases/latest";

test("defaults: release targets are downloads; github and Coming-soon stores are outbound", () => {
  assert.deepEqual(resolveTarget("mac", {}), { url: RELEASES, event: "download" });
  assert.deepEqual(resolveTarget("linux", {}), { url: RELEASES, event: "download" });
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

// ---- The release pins ----

interface Installer {
  name: string;
  os: string;
  arch: string;
  kind: string;
  sha256: string;
  size: number;
  url: string;
}
interface Manifest {
  source: string;
  channel: string;
  version: string;
  commit: string;
  installers: Installer[];
}
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
// The installers of the stable manifest the pins were taken from, as it listed them.
const STABLE = JSON.parse(read("stable-installers.json")) as Manifest;
const DL_MAC_URL = /^DL_MAC_URL = "([^"]+)"$/m.exec(read("../wrangler.toml"))?.[1];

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

test("each file target is the stable manifest's installer for that os, arch and format", () => {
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
    assert.deepEqual(resolveTarget(target, { DL_MAC_URL }), { url: file.url, event: "download" }, target);
  }
  // Nothing in the manifest is left without a button: a new installer needs a decision here.
  assert.equal(STABLE.installers.length, Object.keys(FILES).length);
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

// At a release: `LIVE_PINS=1 npm test` holds the pins to the manifest and files being served.
test("the pins are what releases.pill.dev serves now", { skip: process.env.LIVE_PINS ? false : "set LIVE_PINS=1 (network)" }, async () => {
  const live = (await (await fetch(STABLE.source)).json()) as Omit<Manifest, "installers"> & { artifacts: Installer[] };
  assert.deepEqual([live.channel, live.version, live.commit], [STABLE.channel, STABLE.version, STABLE.commit]);
  const installers = live.artifacts.filter((a) => a.kind === "installer");
  assert.deepEqual(installers.map(({ name, os, arch, kind, sha256, size, url }) => ({ name, os, arch, kind, sha256, size, url })), STABLE.installers);
  for (const file of STABLE.installers) {
    const head = await fetch(file.url, { method: "HEAD", redirect: "manual" });
    assert.equal(head.status, 200, file.name);
    assert.equal(Number(head.headers.get("content-length")), file.size, file.name);
  }
});

// ---- The /dl/linux cutover ----

test("/dl/linux still goes to GitHub Releases; the picker it moves to is on pill.dev and no download", () => {
  assert.deepEqual(TARGETS.linux, { url: RELEASES, override: "DL_LINUX_URL", kind: "download" });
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
