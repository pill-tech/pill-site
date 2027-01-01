// What a request to releases.pill.dev is: which bucket key it names, which
// kind of event it is (if any), and what the artifact's file name says about
// the platform. Pure functions, no I/O.

export type Kind = "channel_check" | "whats_new_check" | "artifact_download" | "install_script";
export type Channel = "stable" | "redpill" | "unknown";
export type Os = "macos" | "linux" | "windows" | "unknown";
export type Arch = "aarch64" | "x86_64" | "universal" | "unknown";
export type Format = "dmg" | "deb" | "rpm" | "appimage" | "tar.gz" | "zip" | "sh" | "ps1" | "json" | "tar" | "msi" | "exe" | "other";

export interface Classified {
  /** The event to count, or null for a file served but never counted. */
  kind: Kind | null;
  channel: Channel;
  /** The release version from `v<ver>/...`, else "". */
  version: string;
  os: Os;
  arch: Arch;
  format: Format;
  /** The file's base name, at most 96 characters. */
  artifactName: string;
}

export const MAX_ARTIFACT_NAME = 96;
export const MAX_UA_VERSION = 48;

/**
 * The bucket key a URL path names, or null when it names none: empty, a
 * directory, `.`/`..` segments, empty segments, backslashes, control
 * characters, bad percent-encoding or longer than R2 allows.
 */
export function objectKey(pathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const key = decoded.startsWith("/") ? decoded.slice(1) : decoded;
  if (key === "" || new TextEncoder().encode(key).length > 1024) return null;
  if (/[\\\u0000-\u001f\u007f]/.test(key)) return null;
  for (const segment of key.split("/")) {
    if (segment === "" || segment === "." || segment === "..") return null;
  }
  return key;
}

// A release version as the release tooling writes it (semver, optional
// pre-release and build parts).
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

// A hub's version once its `+build` part is cut.
const HUB_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

export function channelOfVersion(version: string): Channel {
  if (version === "") return "unknown";
  return version.includes("-redpill.") ? "redpill" : "stable";
}

/** Signatures, checksums and manifests: served, never counted as downloads. */
export function isNoiseFile(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    lower.endsWith(".sig") ||
    lower.endsWith(".sha256") ||
    lower === "manifest.json" ||
    lower === "sha256sums"
  );
}

export function classify(key: string): Classified {
  const segments = key.split("/");
  const name = segments[segments.length - 1] ?? "";
  const artifactName = name.slice(0, MAX_ARTIFACT_NAME);
  const base: Classified = {
    kind: null,
    channel: "unknown",
    version: "",
    os: "unknown",
    arch: "unknown",
    format: formatOf(name),
    artifactName,
  };

  // channels/<channel>.json and channels/<channel>-whats-new.json. Their
  // .sig files are served but not counted.
  if (segments.length === 2 && segments[0] === "channels") {
    const match = /^([a-z0-9][a-z0-9-]*)\.json$/.exec(name);
    if (!match || match[1] === undefined) return base;
    const stem = match[1];
    const whatsNew = stem.endsWith("-whats-new");
    const channelName = whatsNew ? stem.slice(0, -"-whats-new".length) : stem;
    return {
      ...base,
      kind: whatsNew ? "whats_new_check" : "channel_check",
      channel: channelName === "stable" || channelName === "redpill" ? channelName : "unknown",
    };
  }

  // install.sh / install.ps1, at the top or inside a release.
  const release = segments.length === 2 ? releaseVersion(segments[0] ?? "") : null;
  if ((segments.length === 1 || release !== null) && (name === "install.sh" || name === "install.ps1")) {
    const version = release ?? "";
    return {
      ...base,
      kind: "install_script",
      channel: channelOfVersion(version),
      version,
      os: name === "install.ps1" ? "windows" : "unknown",
    };
  }

  // v<ver>/<artifact>.
  if (release !== null) {
    const artifact = parseArtifact(name);
    return {
      ...base,
      kind: isNoiseFile(name) ? null : "artifact_download",
      channel: channelOfVersion(release),
      version: release,
      os: artifact.os,
      arch: artifact.arch,
    };
  }

  return base;
}

function releaseVersion(segment: string): string | null {
  if (!segment.startsWith("v")) return null;
  const version = segment.slice(1);
  return VERSION.test(version) ? version : null;
}

export function formatOf(name: string): Format {
  const lower = name.toLowerCase();
  if (lower.endsWith(".dmg")) return "dmg";
  if (lower.endsWith(".deb")) return "deb";
  if (lower.endsWith(".rpm")) return "rpm";
  if (lower.endsWith(".appimage")) return "appimage";
  if (lower.endsWith(".tar.gz") || lower.endsWith(".tgz")) return "tar.gz";
  if (lower.endsWith(".zip")) return "zip";
  if (lower.endsWith(".sh")) return "sh";
  if (lower.endsWith(".ps1")) return "ps1";
  if (lower.endsWith(".json")) return "json";
  if (lower.endsWith(".tar")) return "tar";
  if (lower.endsWith(".msi")) return "msi";
  if (lower.endsWith(".exe")) return "exe";
  return "other";
}

// A token between separators (`-`, `_`, `.`) or the ends of the name.
function hasToken(name: string, tokens: string): boolean {
  return new RegExp(`(?:^|[-_.])(?:${tokens})(?=[-_.]|$)`).test(name);
}

/**
 * Platform from an artifact's file name, for every naming the release
 * tooling uses: `Pill-v0.2.0-macos-universal.dmg`,
 * `pill-v0.2.0-linux-x86_64.tar.gz`, `Pill-v0.2.0-linux-aarch64.deb`,
 * `pill_0.2.0_amd64.deb`, `pill-0.2.0-1.x86_64.rpm`,
 * `Pill-0.2.0-x86_64.AppImage`, `pill-desktop-v0.2.0-macos-universal.tar.gz`.
 */
export function parseArtifact(name: string): { os: Os; arch: Arch; format: Format } {
  const lower = name.toLowerCase();
  const format = formatOf(name);

  let arch: Arch = "unknown";
  if (hasToken(lower, "universal|universal2")) arch = "universal";
  else if (hasToken(lower, "aarch64|arm64")) arch = "aarch64";
  else if (hasToken(lower, "x86_64|amd64|x64")) arch = "x86_64";

  let os: Os = "unknown";
  if (hasToken(lower, "macos|darwin|osx|mac") || format === "dmg") os = "macos";
  else if (hasToken(lower, "windows|win64|win32|win") || lower.endsWith(".exe") || lower.endsWith(".msi") || format === "ps1") os = "windows";
  else if (hasToken(lower, "linux") || format === "deb" || format === "rpm" || format === "appimage") os = "linux";

  return { os, arch, format };
}

// Pill's own CI, sandbox, test and benchmark clients (`pill-ci/1`, `pill-bench`)
// and pill-node (`pill-node/0.2.0`), whose VM image and channel fetches come from
// a hub's machines and are not installs.
const INTERNAL = /^pill-(?:ci|sandbox|test|bench|node)(?:$|[\s/])/i;

/** The version a dev build reports (a `cargo build` of the hub, an unreleased app): never a release. */
export const DEV_HUB_VERSION = "0.1.0";

/**
 * Who fetched: `internal` for Pill's own CI, sandbox, test and benchmark
 * clients and pill-node (`pill-node/<ver>`, any version or none); the hub's
 * semver version from `pill-hub/<ver>` (any `+build` part cut, at most 48
 * characters); `hub` for a hub that sent no valid
 * version (plain `pill-hub`, `pill-hub/`, or junk after the slash);
 * `desktop` for the desktop app's own fetches (`pill-desktop/<ver>`), save a
 * `cargo build` dev shell (`pill-desktop/0.1.0`), which reports `0.1.0` like a
 * dev hub so `countable()` drops it; `mobile` for the mobile app's own fetches
 * (`pill-mobile/<ver>`, its version never kept), save a dev build
 * (`pill-mobile/0.1.0`), dropped the same way; else `curl`, `wget`, `brew`,
 * `browser` or `other`.
 */
export function parseUserAgent(userAgent: string | null): string {
  const ua = (userAgent ?? "").trim();
  if (ua === "") return "other";
  if (INTERNAL.test(ua)) return "internal";
  if (/^pill-hub(?:$|[\s/])/.test(ua)) {
    const version = (/^pill-hub\/(\S+)/.exec(ua)?.[1] ?? "").split("+")[0] ?? "";
    return HUB_VERSION.test(version) && version.length <= MAX_UA_VERSION ? version : "hub";
  }
  if (/^pill-desktop(?:$|[\s/])/.test(ua)) {
    const version = (/^pill-desktop\/(\S+)/.exec(ua)?.[1] ?? "").split("+")[0] ?? "";
    return version === DEV_HUB_VERSION ? DEV_HUB_VERSION : "desktop";
  }
  if (/^pill-mobile(?:$|[\s/])/.test(ua)) {
    const version = (/^pill-mobile\/(\S+)/.exec(ua)?.[1] ?? "").split("+")[0] ?? "";
    return version === DEV_HUB_VERSION ? DEV_HUB_VERSION : "mobile";
  }
  if (/^Homebrew\//i.test(ua)) return "brew";
  if (/^curl\//i.test(ua)) return "curl";
  if (/^Wget\//i.test(ua)) return "wget";
  if (/bot|crawl|spider|slurp|PowerShell/i.test(ua)) return "other";
  if (/^Mozilla\/\d/.test(ua)) return "browser";
  return "other";
}

/** The desktop app's own update archives (`pill-desktop-v<ver>-<os>-<arch>.tar.gz`). */
export function isDesktopUpdateArtifact(name: string): boolean {
  return /^pill-desktop-v/i.test(name);
}

/** The mobile app's over-the-air UI bundles (`pill-web-ui-v<ver>.zip`). */
export function isMobileUiUpdateArtifact(name: string): boolean {
  return /^pill-web-ui-v/i.test(name);
}

// What a plain download client reports in `parseUserAgent`, as opposed to a hub.
const DOWNLOAD_CLIENTS = new Set(["", "browser", "curl", "wget", "brew", "other"]);

/**
 * The `ua_version` a counted request is written with: `parseUserAgent`, except
 * that a desktop update archive fetched by a plain HTTP client (`ureq/2.x` from a
 * desktop shell older than its `pill-desktop/<ver>` User-Agent) is `desktop`, and
 * a mobile UI bundle fetched by one is `mobile`, so neither app's auto-updates are
 * ever confirmed downloads.
 */
export function recordUserAgent(info: Classified, userAgent: string | null): string {
  const who = parseUserAgent(userAgent);
  if (info.kind === "artifact_download" && DOWNLOAD_CLIENTS.has(who)) {
    if (isDesktopUpdateArtifact(info.artifactName)) return "desktop";
    if (isMobileUiUpdateArtifact(info.artifactName)) return "mobile";
  }
  return who;
}

// Search engines, AI and SEO crawlers, link unfurlers and mail-security link
// scanners, uptime and synthetic monitors, vulnerability scanners and headless
// or automated browsers. curl and wget are not here: they are how a real
// `curl -fsSL .../install.sh | sh` and its download look.
const CRAWLER =
  /(?<!cu)bot\b|crawl|spider|slurp|scrape|headless|phantomjs|lighthouse|pagespeed|preview|facebookexternalhit|whatsapp|telegrambot|discordbot|slackbot|twitterbot|linkedinbot|applebot|skypeuripreview|mastodon|pleroma|akkoma|misskey|cardyb|iframely|embedly|bingpreview|mediapartners|ia_archiver|feedfetcher|uptime|pingdom|monitor|bytespider|gptbot|claudebot|anthropic-ai|perplexitybot|oai-searchbot|amazonbot|petalbot|semrush|ahrefs|mj12bot|dotbot|censys|shodan|zgrab|nuclei|nikto|sqlmap|playwright|puppeteer|selenium|webdriver|cypress|linkchecker|lychee|safelinks|proofpoint|mimecast|barracuda|urlscan|virustotal|checkly|datadog|newrelic|gtmetrix/i;

/** Whether a User-Agent is a crawler, link previewer, scanner, monitor or automated browser. */
export function isCrawler(userAgent: string | null): boolean {
  return CRAWLER.test(userAgent ?? "");
}

/**
 * Whether a served request is written as a data point at all. Every request
 * is answered the same; these are only never counted: verified bots,
 * crawlers, link previewers, scanners and monitors, link prefetches and
 * prerenders, Pill's own CI/sandbox/test/bench clients and pill-node VM
 * image and channel fetches (`internal`) and dev builds (`pill-hub/0.1.0`,
 * `pill-desktop/0.1.0`, `pill-mobile/0.1.0`).
 */
export function countable(headers: Headers, cf: { botManagement?: { verifiedBot?: unknown } } | undefined): boolean {
  const userAgent = headers.get("user-agent");
  const who = parseUserAgent(userAgent);
  if (who === "internal" || who === DEV_HUB_VERSION) return false;
  if (cf?.botManagement?.verifiedBot === true) return false;
  const purpose = `${headers.get("sec-purpose") ?? ""} ${headers.get("purpose") ?? ""} ${headers.get("x-moz") ?? ""}`;
  if (/prefetch|prerender/i.test(purpose)) return false;
  return !isCrawler(userAgent);
}

/**
 * Whether a request may carry the hash that never rotates (`cohortHash`): a
 * Hub's own channel or What's New check, and nothing else. An allowlist on the
 * event and the User-Agent both, since apps, scripts and browsers read the same
 * channel files. The Hub names itself `pill-hub/<version>`, or plain `pill-hub`;
 * a slash with no valid version after it, a dev build and a crawler are out,
 * whether or not `countable()` was asked first.
 */
export function inHubCohort(kind: Kind | null, userAgent: string | null): boolean {
  if (kind !== "channel_check" && kind !== "whats_new_check") return false;
  const ua = (userAgent ?? "").trim();
  if (!/^pill-hub(?:$|[\s/])/.test(ua) || isCrawler(ua)) return false;
  const who = parseUserAgent(ua);
  if (who === "hub") return !ua.startsWith("pill-hub/");
  return who !== DEV_HUB_VERSION;
}

/** An ISO 3166-1 alpha-2 country (Cloudflare's `T1` for Tor included), else `XX`. */
export function countryOf(country: unknown): string {
  return typeof country === "string" && /^[A-Z][A-Z0-9]$/.test(country) ? country : "XX";
}
