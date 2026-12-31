// Where /dl/<target> sends people, and whether a visit there is a download. An installer
// is the one in the stable release now (src/releases.ts). Failing that, and for every other
// target, it is an optional env override (a wrangler var) or the default below.

import { type InstallerFile, installerUrl, type ReleaseFiles } from "./releases.ts";

export interface TargetEnv {
  DL_MAC_URL?: string;
  DL_IOS_URL?: string;
  DL_ANDROID_URL?: string;
}

const RELEASES = "https://github.com/pill-tech/pill/releases/latest";
const GET = "https://pill.dev/#download";

export interface Target {
  url: string;
  override?: keyof TargetEnv;
  /** The release installer this is: the stable release's own comes before `override` and `url`. */
  file?: InstallerFile;
  /**
   * "download": a file or release page, counted as a download.
   * "override": a download only once its override is set (the default is "Coming soon").
   * "outbound": never a download (the repository page).
   */
  kind: "download" | "override" | "outbound";
  /** The visit's cleaned utm_* go on to the destination. For a page on pill.dev only, never a file or another site. */
  carryUtm?: true;
  /** What the store's own console counts the visit under, put in the query of `override` for one of STORE_SURFACES. */
  campaign?: (surface: string) => Readonly<Record<string, string>>;
}

/**
 * The name App Store Connect and Play Console count an install under: the page of ours the link
 * was on, the same for everyone who clicks there, and nothing about the visit (its utm_* and
 * referrer stay in our own row). One per page and no finer, since Apple shows a campaign only
 * from five first-time downloads up. Lowercase, digits and underscores, at most 30 (Apple's limit).
 * A page that gains a /dl/ios or /dl/android link needs its line here (test/targets.test.ts).
 */
export const STORE_SURFACES: Readonly<Record<string, string>> = Object.freeze({
  "/": "pill_dev_home",
  "/zh/": "pill_dev_zh",
  "/zh-tw/": "pill_dev_zh_tw",
  "/support/": "pill_dev_support",
});
/** Any other way to /dl/ios or /dl/android: a README, llms.txt, a message, a typed address, no Referer. */
export const STORE_DIRECT = "pill_dev_direct";

/**
 * An App Store Connect campaign link. `pt` is our provider token: the account's, the same in every such link, and public in each.
 * https://developer.apple.com/help/app-store-connect-analytics/acquisition/campaign-links
 */
const appStoreCampaign = (surface: string) => ({ pt: "130057360", ct: surface, mt: "8" });
/** One value, itself a query string. Play Console reads it; the app never does. */
const googlePlayCampaign = (surface: string) => ({ referrer: `utm_source=pill_dev&utm_medium=website&utm_campaign=${surface}` });

/**
 * Where /dl/linux goes: the home page's packages, opened by #linux-packages. It names no file,
 * so it is a step on the way to a download and never one itself, and no variable moves it.
 */
export const LINUX_PICKER: Target = { url: "https://pill.dev/#linux-packages", kind: "outbound", carryUtm: true };

export const TARGETS: Readonly<Record<string, Target>> = {
  mac: { url: RELEASES, override: "DL_MAC_URL", kind: "download", file: { os: "macos", arch: "universal", ending: ".dmg" } },
  linux: LINUX_PICKER,
  // The other six installers. These addresses, and DL_MAC_URL in wrangler.toml, are only the
  // fallback for when no signed, unexpired stable manifest can be read, so a release does not
  // move them. If you do, move MIN_VERSION and MIN_MANIFEST_SEQ (src/releases.ts) with them.
  // Written out in full: nothing in a request picks or builds an address.
  "linux-x64-deb": { url: "https://releases.pill.dev/v1.0.1/Pill-v1.0.1-linux-x86_64.deb", kind: "download", file: { os: "linux", arch: "x86_64", ending: ".deb" } },
  "linux-x64-rpm": { url: "https://releases.pill.dev/v1.0.1/Pill-v1.0.1-linux-x86_64.rpm", kind: "download", file: { os: "linux", arch: "x86_64", ending: ".rpm" } },
  "linux-x64-appimage": { url: "https://releases.pill.dev/v1.0.1/Pill-v1.0.1-linux-x86_64.AppImage", kind: "download", file: { os: "linux", arch: "x86_64", ending: ".AppImage" } },
  "linux-arm64-deb": { url: "https://releases.pill.dev/v1.0.1/Pill-v1.0.1-linux-aarch64.deb", kind: "download", file: { os: "linux", arch: "aarch64", ending: ".deb" } },
  "linux-arm64-rpm": { url: "https://releases.pill.dev/v1.0.1/Pill-v1.0.1-linux-aarch64.rpm", kind: "download", file: { os: "linux", arch: "aarch64", ending: ".rpm" } },
  "linux-arm64-appimage": { url: "https://releases.pill.dev/v1.0.1/Pill-v1.0.1-linux-aarch64.AppImage", kind: "download", file: { os: "linux", arch: "aarch64", ending: ".AppImage" } },
  releases: { url: RELEASES, kind: "download" },
  github: { url: "https://github.com/pill-tech/pill", kind: "outbound" },
  ios: { url: GET, override: "DL_IOS_URL", campaign: appStoreCampaign, kind: "override" },
  android: { url: GET, override: "DL_ANDROID_URL", campaign: googlePlayCampaign, kind: "override" },
};

export interface Resolved {
  url: string;
  /** The event a visit is counted as. */
  event: "download" | "outbound";
  carryUtm?: true;
}

/** An https URL with no userinfo, as a string, or undefined. */
export function httpsUrl(value: string | undefined): string | undefined {
  const s = value?.trim();
  if (!s) return undefined;
  try {
    const url = new URL(s);
    if (url.protocol === "https:" && !url.username && !url.password) return url.href;
  } catch {
    // not a URL
  }
  return undefined;
}

const known = (target: string): Target | undefined => (Object.hasOwn(TARGETS, target) ? TARGETS[target] : undefined);

/** Whether a target is a release installer, so worth reading the stable manifest for. */
export const isRelease = (target: string): boolean => known(target)?.file !== undefined;

/**
 * Where a target goes and what a visit counts as, or undefined for an unknown target. An
 * installer that `stable` lists goes there, whatever its override says: an old DL_MAC_URL
 * never holds /dl/mac back. A malformed override is ignored. `page` is the path of our page
 * the visit came from, if any: a store's address names it (STORE_SURFACES).
 */
export function resolveTarget(target: string, env: TargetEnv, stable?: ReleaseFiles, page?: string): Resolved | undefined {
  const t = known(target);
  if (!t) return undefined;
  const live = t.file && stable ? installerUrl(stable, t.file) : undefined;
  let override = t.override ? httpsUrl(env[t.override]) : undefined;
  if (override && t.campaign) {
    const surface = page !== undefined && Object.hasOwn(STORE_SURFACES, page) ? STORE_SURFACES[page] : undefined;
    override = withQuery(override, t.campaign(surface ?? STORE_DIRECT));
  }
  const event = t.kind === "download" || (t.kind === "override" && override) ? "download" : "outbound";
  return { url: live ?? override ?? t.url, event, ...(t.carryUtm && { carryUtm: t.carryUtm }) };
}

/** `url` with the values that are set in its query, before any #fragment. */
function withQuery(url: string, values: Readonly<Record<string, string>>): string {
  const out = new URL(url);
  for (const [name, value] of Object.entries(values)) if (value) out.searchParams.set(name, value);
  return out.href;
}

/** `url` with the utm_* values that are set in its query, before any #fragment. Pass cleaned values (cleanUtm). */
export function withUtm(url: string, utm: { source: string; medium: string; campaign: string }): string {
  return withQuery(url, { utm_source: utm.source, utm_medium: utm.medium, utm_campaign: utm.campaign });
}
