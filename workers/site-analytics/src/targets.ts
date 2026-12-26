// Where /dl/<target> sends people, and whether a visit there is a download. Each target
// has a default and an optional env override (a wrangler var), so a direct .dmg or
// store URL can go live without a code change.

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
  mac: { url: RELEASES, override: "DL_MAC_URL", kind: "download" },
  linux: { url: RELEASES, override: "DL_LINUX_URL", kind: "download" },
  // One file each, written out in full and pinned to a release: nothing in a request picks or
  // builds an address. At a release, copy these and DL_MAC_URL from the stable manifest
  // (releases.pill.dev/channels/stable.json) into test/stable-installers.json too: the tests
  // hold the three together.
  "linux-x64-deb": { url: "https://releases.pill.dev/v1.0.1/Pill-v1.0.1-linux-x86_64.deb", kind: "download" },
  "linux-x64-rpm": { url: "https://releases.pill.dev/v1.0.1/Pill-v1.0.1-linux-x86_64.rpm", kind: "download" },
  "linux-x64-appimage": { url: "https://releases.pill.dev/v1.0.1/Pill-v1.0.1-linux-x86_64.AppImage", kind: "download" },
  "linux-arm64-deb": { url: "https://releases.pill.dev/v1.0.1/Pill-v1.0.1-linux-aarch64.deb", kind: "download" },
  "linux-arm64-rpm": { url: "https://releases.pill.dev/v1.0.1/Pill-v1.0.1-linux-aarch64.rpm", kind: "download" },
  "linux-arm64-appimage": { url: "https://releases.pill.dev/v1.0.1/Pill-v1.0.1-linux-aarch64.AppImage", kind: "download" },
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

/** Where a target goes and what a visit counts as, or undefined for an unknown target. A malformed override is ignored. */
export function resolveTarget(target: string, env: TargetEnv): Resolved | undefined {
  if (!Object.hasOwn(TARGETS, target)) return undefined;
  const t = TARGETS[target];
  if (!t) return undefined;
  const override = t.override ? httpsUrl(env[t.override]) : undefined;
  const event = t.kind === "download" || (t.kind === "override" && override) ? "download" : "outbound";
  return { url: override ?? t.url, event, ...(t.carryUtm && { carryUtm: t.carryUtm }) };
}

/** `url` with the utm_* values that are set in its query, before any #fragment. Pass cleaned values (cleanUtm). */
export function withUtm(url: string, utm: { source: string; medium: string; campaign: string }): string {
  const out = new URL(url);
  for (const [name, value] of Object.entries(utm)) if (value) out.searchParams.set(`utm_${name}`, value);
  return out.href;
}
