// Where /dl/<target> sends people, and whether a visit there is a download. An installer
// is the one in the stable release now (src/releases.ts). Failing that, and for every other
// target, it is an optional env override (a wrangler var) or the default below.

import { type InstallerFile, installerUrl, type StableRelease } from "./releases.ts";

export interface TargetEnv {
  DL_MAC_URL?: string;
  DL_LINUX_URL?: string;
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
}

/**
 * What /dl/linux becomes once the home page has its #linux-packages picker: a step on the way
 * to a file, so no download. The cutover is one line in TARGETS, `linux: LINUX_PICKER,`, and
 * only after pill.dev serves that section (before, the link would land on nothing).
 */
export const LINUX_PICKER: Target = { url: "https://pill.dev/#linux-packages", kind: "outbound", carryUtm: true };

export const TARGETS: Readonly<Record<string, Target>> = {
  mac: { url: RELEASES, override: "DL_MAC_URL", kind: "download", file: { os: "macos", arch: "universal", ending: ".dmg" } },
  linux: { url: RELEASES, override: "DL_LINUX_URL", kind: "download" },
  // The other six installers. These addresses, and DL_MAC_URL in wrangler.toml, are only the
  // fallback for when the stable manifest cannot be read, so a release does not move them.
  // Written out in full: nothing in a request picks or builds an address.
  "linux-x64-deb": { url: "https://releases.pill.dev/v1.0.1/Pill-v1.0.1-linux-x86_64.deb", kind: "download", file: { os: "linux", arch: "x86_64", ending: ".deb" } },
  "linux-x64-rpm": { url: "https://releases.pill.dev/v1.0.1/Pill-v1.0.1-linux-x86_64.rpm", kind: "download", file: { os: "linux", arch: "x86_64", ending: ".rpm" } },
  "linux-x64-appimage": { url: "https://releases.pill.dev/v1.0.1/Pill-v1.0.1-linux-x86_64.AppImage", kind: "download", file: { os: "linux", arch: "x86_64", ending: ".AppImage" } },
  "linux-arm64-deb": { url: "https://releases.pill.dev/v1.0.1/Pill-v1.0.1-linux-aarch64.deb", kind: "download", file: { os: "linux", arch: "aarch64", ending: ".deb" } },
  "linux-arm64-rpm": { url: "https://releases.pill.dev/v1.0.1/Pill-v1.0.1-linux-aarch64.rpm", kind: "download", file: { os: "linux", arch: "aarch64", ending: ".rpm" } },
  "linux-arm64-appimage": { url: "https://releases.pill.dev/v1.0.1/Pill-v1.0.1-linux-aarch64.AppImage", kind: "download", file: { os: "linux", arch: "aarch64", ending: ".AppImage" } },
  releases: { url: RELEASES, kind: "download" },
  github: { url: "https://github.com/pill-tech/pill", kind: "outbound" },
  ios: { url: GET, override: "DL_IOS_URL", kind: "override" },
  android: { url: GET, override: "DL_ANDROID_URL", kind: "override" },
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
 * never holds /dl/mac back. A malformed override is ignored.
 */
export function resolveTarget(target: string, env: TargetEnv, stable?: StableRelease): Resolved | undefined {
  const t = known(target);
  if (!t) return undefined;
  const live = t.file && stable ? installerUrl(stable, t.file) : undefined;
  const override = t.override ? httpsUrl(env[t.override]) : undefined;
  const event = t.kind === "download" || (t.kind === "override" && override) ? "download" : "outbound";
  return { url: live ?? override ?? t.url, event, ...(t.carryUtm && { carryUtm: t.carryUtm }) };
}

/** `url` with the utm_* values that are set in its query, before any #fragment. Pass cleaned values (cleanUtm). */
export function withUtm(url: string, utm: { source: string; medium: string; campaign: string }): string {
  const out = new URL(url);
  for (const [name, value] of Object.entries(utm)) if (value) out.searchParams.set(`utm_${name}`, value);
  return out.href;
}
