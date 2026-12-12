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

interface Target {
  url: string;
  override?: keyof TargetEnv;
  /**
   * "download": a file or release page, counted as a download.
   * "override": a download only once its override is set (the default is "Coming soon").
   * "outbound": never a download (the repository page).
   */
  kind: "download" | "override" | "outbound";
}

export const TARGETS: Readonly<Record<string, Target>> = {
  mac: { url: RELEASES, override: "DL_MAC_URL", kind: "download" },
  linux: { url: RELEASES, override: "DL_LINUX_URL", kind: "download" },
  releases: { url: RELEASES, kind: "download" },
  github: { url: "https://github.com/pill-tech/pill", kind: "outbound" },
  ios: { url: GET, override: "DL_IOS_URL", kind: "override" },
  android: { url: GET, override: "DL_ANDROID_URL", kind: "override" },
};

export interface Resolved {
  url: string;
  /** The event a visit is counted as. */
  event: "download" | "outbound";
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
  return { url: override ?? t.url, event };
}
