// What each bucket key is, and what an artifact's name and a User-Agent say.

import assert from "node:assert/strict";
import { test } from "node:test";

import { classify, countable, countryOf, inHubCohort, isCrawler, isDesktopUpdateArtifact, isMobileUiUpdateArtifact, objectKey, parseArtifact, parseUserAgent, recordUserAgent, type Kind } from "../src/classify.ts";
import { fallbackCacheControl } from "../src/http.ts";

test("bucket keys: decoded, and nothing outside a plain key", () => {
  assert.equal(objectKey("/channels/stable.json"), "channels/stable.json");
  assert.equal(objectKey("/v0.2.0/Pill-v0.2.0-macos-universal.dmg"), "v0.2.0/Pill-v0.2.0-macos-universal.dmg");
  assert.equal(objectKey("/v0.1.1-redpill.2/pill-v0.1.1-redpill.2-linux-x86_64.tar.gz"), "v0.1.1-redpill.2/pill-v0.1.1-redpill.2-linux-x86_64.tar.gz");
  assert.equal(objectKey("/v0.2.0/a%20b"), "v0.2.0/a b");
  for (const bad of ["/", "", "/v0.2.0/", "/v0.2.0//x", "/%2e%2e/secret", "/v0.2.0/%2E%2E/x", "/./x", "/a/../b", "/a%5Cb", "/a%00b", "/%E0%A4%A", "/" + "a".repeat(1025)]) {
    assert.equal(objectKey(bad), null, bad);
  }
});

test("channel files and What's New feeds; their signatures are not counted", () => {
  assert.deepEqual(classify("channels/stable.json"), {
    kind: "channel_check",
    channel: "stable",
    version: "",
    os: "unknown",
    arch: "unknown",
    format: "json",
    artifactName: "stable.json",
  });
  assert.equal(classify("channels/redpill.json").kind, "channel_check");
  assert.equal(classify("channels/redpill.json").channel, "redpill");
  assert.equal(classify("channels/nightly.json").channel, "unknown");
  const whatsNew = classify("channels/redpill-whats-new.json");
  assert.equal(whatsNew.kind, "whats_new_check");
  assert.equal(whatsNew.channel, "redpill");
  assert.equal(classify("channels/stable-whats-new.json").channel, "stable");
  for (const quiet of ["channels/stable.json.sig", "channels/redpill-whats-new.json.sig", "channels/x/stable.json", "channels/Stable.JSON"]) {
    assert.equal(classify(quiet).kind, null, quiet);
  }
});

test("install scripts at the top or inside a release", () => {
  const sh = classify("install.sh");
  assert.equal(sh.kind, "install_script");
  assert.equal(sh.format, "sh");
  assert.equal(sh.channel, "unknown");
  const ps1 = classify("install.ps1");
  assert.equal(ps1.kind, "install_script");
  assert.equal(ps1.format, "ps1");
  assert.equal(ps1.os, "windows");
  const pinned = classify("v0.2.0/install.sh");
  assert.equal(pinned.kind, "install_script");
  assert.equal(pinned.version, "0.2.0");
  assert.equal(pinned.channel, "stable");
  assert.equal(classify("scripts/install.sh").kind, null);
});

test("downloads: one per binary; manifests, signatures and checksums are not counted", () => {
  const dmg = classify("v0.2.0/Pill-v0.2.0-macos-universal.dmg");
  assert.deepEqual(dmg, {
    kind: "artifact_download",
    channel: "stable",
    version: "0.2.0",
    os: "macos",
    arch: "universal",
    format: "dmg",
    artifactName: "Pill-v0.2.0-macos-universal.dmg",
  });
  const redpill = classify("v0.1.1-redpill.2/pill-v0.1.1-redpill.2-linux-x86_64.tar.gz");
  assert.equal(redpill.kind, "artifact_download");
  assert.equal(redpill.channel, "redpill");
  assert.equal(redpill.version, "0.1.1-redpill.2");
  for (const noise of ["manifest.json", "manifest.json.sig", "SHA256SUMS", "SHA256SUMS.sig", "Pill-v0.2.0-macos-universal.dmg.sha256", "pill-v0.2.0-linux-x86_64.tar.gz.sig"]) {
    const info = classify(`v0.2.0/${noise}`);
    assert.equal(info.kind, null, noise);
    assert.equal(info.version, "0.2.0", noise);
  }
  // Not a release directory: served, never counted.
  for (const other of ["vnext/Pill.dmg", "v1/Pill.dmg", "v0.2.0/sub/Pill.dmg", "Pill.dmg", "root-v2.json", "keys/root.json"]) {
    assert.equal(classify(other).kind, null, other);
  }
  const long = classify(`v0.2.0/${"a".repeat(200)}.tar.gz`);
  assert.equal(long.artifactName.length, 96);
});

test("artifact names: every naming the release tooling uses", () => {
  const cases: [string, string, string, string][] = [
    ["Pill-v0.2.0-macos-universal.dmg", "macos", "universal", "dmg"],
    ["pill-v0.2.0-macos-aarch64.tar.gz", "macos", "aarch64", "tar.gz"],
    ["pill-v0.2.0-macos-x86_64.tar.gz", "macos", "x86_64", "tar.gz"],
    ["pill-v0.2.0-macos-universal.tar.gz", "macos", "universal", "tar.gz"],
    ["pill-v0.2.0-linux-x86_64.tar.gz", "linux", "x86_64", "tar.gz"],
    ["pill-v0.2.0-linux-aarch64.tar.gz", "linux", "aarch64", "tar.gz"],
    ["pill_0.2.0_amd64.deb", "linux", "x86_64", "deb"],
    ["pill_0.2.0_arm64.deb", "linux", "aarch64", "deb"],
    ["Pill-v0.2.0-linux-x86_64.deb", "linux", "x86_64", "deb"],
    ["Pill-v0.2.0-linux-aarch64.rpm", "linux", "aarch64", "rpm"],
    ["pill-0.2.0-1.x86_64.rpm", "linux", "x86_64", "rpm"],
    ["pill-0.2.0-1.aarch64.rpm", "linux", "aarch64", "rpm"],
    ["Pill-0.2.0-x86_64.AppImage", "linux", "x86_64", "appimage"],
    ["Pill-v0.2.0-linux-aarch64.AppImage", "linux", "aarch64", "appimage"],
    ["pill-0.1.1-redpill.2-linux-x86_64.tar.gz", "linux", "x86_64", "tar.gz"],
    ["pill-v0.1.1-redpill.2-macos-aarch64.tar.gz", "macos", "aarch64", "tar.gz"],
    ["pill-desktop-v0.2.0-macos-universal.tar.gz", "macos", "universal", "tar.gz"],
    ["pill-desktop-v0.2.0-linux-x86_64.tar.gz", "linux", "x86_64", "tar.gz"],
    ["pill-web-ui-v1.0.1.zip", "unknown", "unknown", "zip"],
    ["pill-vm-image-v0.2.0-linux-aarch64.tar.gz", "linux", "aarch64", "tar.gz"],
    ["pill-vm-source-v0.2.0-linux-x86_64.json", "linux", "x86_64", "json"],
    ["pill-v0.2.0-windows-x86_64.zip", "windows", "x86_64", "zip"],
    ["Pill_0.2.0_x64-setup.exe", "windows", "x86_64", "exe"],
    ["Pill_0.2.0_x64_en-US.msi", "windows", "x86_64", "msi"],
    ["pill-vm-gpl-sources-v0.2.0.tar", "unknown", "unknown", "tar"],
    ["pill-v0.2.0-linux-x86_64.tgz", "linux", "x86_64", "tar.gz"],
    ["README.txt", "unknown", "unknown", "other"],
  ];
  for (const [name, os, arch, format] of cases) {
    assert.deepEqual(parseArtifact(name), { os, arch, format }, name);
  }
});

test("User-Agent: the hub's semver version without its build, else who fetched", () => {
  assert.equal(parseUserAgent("pill-hub/0.1.1-redpill.2+3f9c2ab"), "0.1.1-redpill.2");
  assert.equal(parseUserAgent("pill-hub/0.2.0"), "0.2.0");
  assert.equal(parseUserAgent("pill-hub/0.2.0+abc.def (linux)"), "0.2.0");
  assert.equal(parseUserAgent("pill-hub/1.20.300-rc.1"), "1.20.300-rc.1");
  // A hub with no valid version is still a hub.
  for (const ua of ["pill-hub", "pill-hub/", "pill-hub (linux)", "pill-hub/+abc", "pill-hub/<script>", "pill-hub/not-a-version-at-all", "pill-hub/1.2", "pill-hub/v1.2.3", `pill-hub/1.2.3-${"a".repeat(60)}`]) {
    assert.equal(parseUserAgent(ua), "hub", ua);
  }
  assert.equal(parseUserAgent("pill-hubby/1.0.0"), "other");
  assert.equal(parseUserAgent("curl/8.7.1"), "curl");
  assert.equal(parseUserAgent("Wget/1.21.4"), "wget");
  assert.equal(parseUserAgent("Homebrew/4.4.0 (Macintosh; arm64 Mac OS X 15.1) curl/8.7.1"), "brew");
  assert.equal(parseUserAgent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15"), "browser");
  assert.equal(parseUserAgent("Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"), "other");
  assert.equal(parseUserAgent("Mozilla/5.0 (Windows NT 10.0; Microsoft Windows 10.0.22631; en-US) PowerShell/7.4.6"), "other");
  assert.equal(parseUserAgent("ureq/2.12.1"), "other");
  assert.equal(parseUserAgent(""), "other");
  assert.equal(parseUserAgent(null), "other");
  for (const ua of ["pill-ci/1", "pill-ci", "pill-sandbox/2 (linux)", "Pill-Test/1", "pill-bench"]) assert.equal(parseUserAgent(ua), "internal", ua);
  for (const ua of ["pill-cin/1", "pill-tests/1", "pill-benchmark"]) assert.equal(parseUserAgent(ua), "other", ua);
  // pill-node's VM image and channel fetches: internal, whatever its version.
  for (const ua of ["pill-node/0.2.0", "pill-node/0.1.1-redpill.27", "pill-node/0.1.0", "pill-node", "Pill-Node/0.2.0 (linux)"]) {
    assert.equal(parseUserAgent(ua), "internal", ua);
  }
  for (const ua of ["pill-nodes/1.0", "pill-node-agent/1", "pill-noded"]) assert.equal(parseUserAgent(ua), "other", ua);
  assert.equal(parseUserAgent("pill-hub/0.2.0"), "0.2.0");
});

test("User-Agent: the desktop app is desktop, its cargo-build dev shell 0.1.0", () => {
  for (const ua of ["pill-desktop/1.0.0", "pill-desktop/1.0.1+3f9c2ab", "pill-desktop/1.1.0-redpill.2", "pill-desktop/1.0.0 (macos; aarch64)", "pill-desktop", "pill-desktop/", "pill-desktop/junk"]) {
    assert.equal(parseUserAgent(ua), "desktop", ua);
  }
  assert.equal(parseUserAgent("pill-desktop/0.1.0"), "0.1.0");
  assert.equal(parseUserAgent("pill-desktop/0.1.0+dirty"), "0.1.0");
  assert.equal(parseUserAgent("pill-desktop/0.1.0 (macos)"), "0.1.0");
  for (const ua of ["pill-desktops/1.0.0", "pill-desktop-helper/1.0.0", "Pill-Desktop/1.0.0", "xpill-desktop/1.0.0"]) assert.equal(parseUserAgent(ua), "other", ua);
});

test("User-Agent: the mobile app is mobile whatever its version, its dev build 0.1.0", () => {
  for (const ua of ["pill-mobile/1.0.1", "pill-mobile/1.0.1+42", "pill-mobile/1.0.1-redpill.1", "pill-mobile/1.0.1 (ios)", "pill-mobile/0.1.1", "pill-mobile/0.1.0-redpill.1", "pill-mobile", "pill-mobile/", "pill-mobile/junk"]) {
    assert.equal(parseUserAgent(ua), "mobile", ua);
  }
  assert.equal(parseUserAgent("pill-mobile/0.1.0"), "0.1.0");
  assert.equal(parseUserAgent("pill-mobile/0.1.0+dirty"), "0.1.0");
  assert.equal(parseUserAgent("pill-mobile/0.1.0 (android)"), "0.1.0");
  for (const ua of ["pill-mobiles/1.0.1", "pill-mobile-helper/1.0.1", "Pill-Mobile/1.0.1", "xpill-mobile/1.0.1"]) assert.equal(parseUserAgent(ua), "other", ua);
});

test("desktop update archives by name", () => {
  for (const name of ["pill-desktop-v1.0.1-macos-universal.tar.gz", "Pill-Desktop-v1.1.0-redpill.2-linux-x86_64.tar.gz", "pill-desktop-v1.0.1-macos-universal.tar.gz.sig"]) {
    assert.ok(isDesktopUpdateArtifact(name), name);
  }
  for (const name of ["pill-v1.0.1-linux-x86_64.tar.gz", "Pill-v1.0.1-macos-universal.dmg", "pill-desktop.tar.gz", "xpill-desktop-v1.0.1.tar.gz", "manifest.json"]) {
    assert.ok(!isDesktopUpdateArtifact(name), name);
  }
});

test("mobile UI bundles by name", () => {
  for (const name of ["pill-web-ui-v1.0.1.zip", "Pill-Web-UI-v1.0.1-redpill.1.zip", "pill-web-ui-v1.0.1.zip.sig"]) {
    assert.ok(isMobileUiUpdateArtifact(name), name);
    assert.ok(!isDesktopUpdateArtifact(name), name);
  }
  for (const name of ["pill-v1.0.1-linux-x86_64.tar.gz", "pill-desktop-v1.0.1-macos-universal.tar.gz", "Pill-v1.0.1-macos-universal.dmg", "pill-web-ui.zip", "xpill-web-ui-v1.0.1.zip", "manifest.json"]) {
    assert.ok(!isMobileUiUpdateArtifact(name), name);
  }
});

test("a mobile UI bundle is an immutable release download; its signature is neither counted nor immutable", () => {
  for (const [version, channel] of [["1.0.1", "stable"], ["1.0.1-redpill.1", "redpill"]] as const) {
    const name = `pill-web-ui-v${version}.zip`;
    const bundle = classify(`v${version}/${name}`);
    assert.deepEqual(bundle, { kind: "artifact_download", channel, version, os: "unknown", arch: "unknown", format: "zip", artifactName: name });
    assert.equal(fallbackCacheControl(bundle.kind), "public, max-age=31536000, immutable");
    const sig = classify(`v${version}/${name}.sig`);
    assert.equal(sig.kind, null);
    assert.equal(fallbackCacheControl(sig.kind), "public, max-age=60");
  }
});

test("recorded User-Agent: a desktop update fetched by a plain client is desktop", () => {
  const desktop = classify("v1.0.1/pill-desktop-v1.0.1-macos-universal.tar.gz");
  assert.equal(desktop.kind, "artifact_download");
  for (const ua of ["ureq/2.12.1", "curl/8.7.1", "Wget/1.21.4", "Homebrew/4.4.0 curl/8.7.1", "Mozilla/5.0 (Macintosh)", "", null, "pill-desktop/1.0.1"]) {
    assert.equal(recordUserAgent(desktop, ua), "desktop", String(ua));
  }
  // A hub or a dev build keeps what it is.
  assert.equal(recordUserAgent(desktop, "pill-hub/1.0.1"), "1.0.1");
  assert.equal(recordUserAgent(desktop, "pill-hub"), "hub");
  assert.equal(recordUserAgent(desktop, "pill-desktop/0.1.0"), "0.1.0");
  assert.equal(recordUserAgent(desktop, "pill-ci/1"), "internal");
  // Anything else is what parseUserAgent says.
  const cli = classify("v1.0.1/pill-v1.0.1-linux-x86_64.tar.gz");
  assert.equal(recordUserAgent(cli, "curl/8.7.1"), "curl");
  assert.equal(recordUserAgent(cli, "ureq/2.12.1"), "other");
  assert.equal(recordUserAgent(cli, "pill-desktop/1.0.1"), "desktop");
  assert.equal(recordUserAgent(classify("channels/stable.json"), "ureq/2.12.1"), "other");
  // Not a download: never relabelled.
  const sig = classify("v1.0.1/pill-desktop-v1.0.1-macos-universal.tar.gz.sig");
  assert.equal(sig.kind, null);
  assert.equal(recordUserAgent(sig, "ureq/2.12.1"), "other");
});

test("recorded User-Agent: a mobile UI bundle fetched by a plain client is mobile", () => {
  for (const version of ["1.0.1", "1.0.1-redpill.1"]) {
    const bundle = classify(`v${version}/pill-web-ui-v${version}.zip`);
    for (const ua of ["pill-mobile/1.0.1", "pill-mobile/1.0.1-redpill.1", "pill-mobile", "curl/8.7.1", "Wget/1.21.4", "Homebrew/4.4.0 curl/8.7.1", "Mozilla/5.0 (iPhone)", "okhttp/4.12.0", "Pill/42 CFNetwork/1568.100.1 Darwin/24.0.0", "", null]) {
      assert.equal(recordUserAgent(bundle, ua), "mobile", `${version} ${ua}`);
    }
    // A hub, the desktop app or a dev build keeps what it is.
    assert.equal(recordUserAgent(bundle, "pill-hub/1.0.1"), "1.0.1");
    assert.equal(recordUserAgent(bundle, "pill-hub"), "hub");
    assert.equal(recordUserAgent(bundle, "pill-desktop/1.0.1"), "desktop");
    assert.equal(recordUserAgent(bundle, "pill-mobile/0.1.0"), "0.1.0");
    assert.equal(recordUserAgent(bundle, "pill-ci/1"), "internal");
  }
  // The app's channel check is mobile by its User-Agent alone: a plain client's is not.
  for (const channel of ["stable", "redpill"]) {
    const check = classify(`channels/${channel}.json`);
    assert.equal(recordUserAgent(check, "pill-mobile/1.0.1"), "mobile");
    assert.equal(recordUserAgent(check, "okhttp/4.12.0"), "other");
  }
  // Not a download: never relabelled.
  const sig = classify("v1.0.1/pill-web-ui-v1.0.1.zip.sig");
  assert.equal(recordUserAgent(sig, "okhttp/4.12.0"), "other");
});

test("country: two letters from Cloudflare, else XX", () => {
  assert.equal(countryOf("AE"), "AE");
  assert.equal(countryOf("T1"), "T1");
  assert.equal(countryOf(undefined), "XX");
  assert.equal(countryOf("ae"), "XX");
  assert.equal(countryOf("USA"), "XX");
  assert.equal(countryOf(42), "XX");
});

test("countable: crawlers, scanners, verified bots, prefetches, internal and dev hubs are not", () => {
  const h = (ua: string, extra: Record<string, string> = {}) => new Headers({ "user-agent": ua, ...extra });
  for (const ua of ["curl/8.7.1", "Wget/1.21.4", "pill-hub/0.2.0", "pill-hub/0.1.1-redpill.2+3f9c2ab", "Homebrew/4.4.0 (Macintosh; arm64 Mac OS X 15.1) curl/8.7.1", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", "", "CUBOT_NOTE_30/Android"]) {
    assert.ok(countable(h(ua), undefined), ua);
    assert.ok(countable(h(ua), { botManagement: { verifiedBot: false } }), ua);
  }
  for (const ua of ["pill-ci/1", "pill-hub/0.1.0", "pill-hub/0.1.0+dead", "Googlebot/2.1", "GPTBot/1.2", "anthropic-ai", "PerplexityBot/1.0", "OAI-SearchBot/1.0", "SemrushBot/7", "AhrefsBot/7.0", "zgrab/0.x", "Nuclei - Open-source project", "Mozilla/5.0 (Nikto/2.5)", "sqlmap/1.8", "lychee/0.15", "Mozilla/5.0 (compatible; urlscan.io)", "Datadog/Synthetics", "Checkly/1.0", "Mozilla/5.0 HeadlessChrome/141", "Slackbot-LinkExpanding 1.0"]) {
    assert.ok(!countable(h(ua), undefined), ua);
  }
  assert.ok(!countable(h("curl/8.7.1"), { botManagement: { verifiedBot: true } }));
  for (const ua of ["pill-node/0.2.0", "pill-node/0.1.1-redpill.27", "pill-node/0.1.0", "pill-node"]) {
    assert.ok(!countable(h(ua), undefined), ua);
    assert.ok(!countable(h(ua), { botManagement: { verifiedBot: false } }), ua);
  }
  assert.ok(countable(h("pill-hub/0.2.0"), undefined));
  assert.ok(countable(h("pill-desktop/1.0.0"), undefined), "a released desktop app");
  assert.ok(countable(h("pill-desktop/1.0.1+abc"), undefined));
  assert.ok(!countable(h("pill-desktop/0.1.0"), undefined), "a cargo-build desktop dev shell");
  assert.ok(!countable(h("pill-desktop/0.1.0+dirty"), undefined));
  for (const ua of ["pill-mobile/1.0.1", "pill-mobile/1.0.1-redpill.1", "pill-mobile"]) {
    assert.ok(countable(h(ua), undefined), ua);
  }
  for (const ua of ["pill-mobile/0.1.0", "pill-mobile/0.1.0+dirty"]) assert.ok(!countable(h(ua), undefined), ua);
  assert.ok(countable(h("pill-nodes/1.0"), undefined), "pill-nodes is not pill-node");
  const prefetches: Record<string, string>[] = [{ "sec-purpose": "prefetch" }, { "sec-purpose": "prefetch;prerender" }, { purpose: "prefetch" }, { "x-moz": "prefetch" }];
  for (const extra of prefetches) {
    assert.ok(!countable(h("Mozilla/5.0 (Macintosh)", extra), undefined), JSON.stringify(extra));
  }
  assert.ok(isCrawler("Mozilla/5.0 (compatible; MJ12bot/v1.4.8)"));
  assert.ok(!isCrawler(null));
});

test("the Hub cohort: a Hub's own channel and What's New checks, and nothing else, whoever asks", () => {
  const checks: Kind[] = ["channel_check", "whats_new_check"];
  const others: (Kind | null)[] = ["artifact_download", "install_script", null];
  const hubs = ["pill-hub/1.0.4", "pill-hub/1.0.4+3f9c2ab", "pill-hub/0.1.1-redpill.27", "pill-hub", " pill-hub/1.0.4 ", "pill-hub/1.0.4 (linux)"];
  for (const ua of hubs) {
    for (const kind of checks) assert.ok(inHubCohort(kind, ua), `${kind} ${ua}`);
    for (const kind of others) assert.ok(!inHubCohort(kind, ua), `${kind} ${ua}`);
  }
  const strangers = [
    ...["pill-mobile/1.0.4", "pill-mobile", "pill-desktop/1.0.4", "pill-desktop", "pill-node/1.0.4", "pill-node", "pill-ci/1", "pill-sandbox", "pill-test/2.0", "pill-bench"],
    ...["curl/8.7", "Wget/1.21.4", "Homebrew/4.4.0", "ureq/2.12.1", "okhttp/4.12.0", "Mozilla/5.0", "Mozilla/5.0 pill-hub/1.0.4", "curl/8.7 pill-hub/1.0.4", "other", "", null],
    // Dev builds, a version that is none, near misses and a crawler wearing the name.
    ...["pill-hub/0.1.0", "pill-hub/0.1.0+3f9c2ab", "pill-hub/", "pill-hub/ 1.0.4", "pill-hub/dev", "pill-hub/1.0", "pill-hub/v1.0.4", `pill-hub/1.0.4-${"x".repeat(60)}`],
    ...["pill-hubs/1.0.4", "pill-hub-proxy/1.0.4", "Pill-Hub/1.0.4", "x-pill-hub/1.0.4", "pill-hub/1.0.4 (compatible; GPTBot/1.2)"],
  ];
  for (const ua of strangers) for (const kind of [...checks, ...others]) assert.ok(!inHubCohort(kind, ua), `${kind} ${ua}`);
});
