// Where /dl/<target> sends people. Each target has a default and an optional env
// override (a wrangler var), so a direct .dmg or store URL can go live without a code change.

export interface TargetEnv {
  DL_MAC_URL?: string;
  DL_LINUX_URL?: string;
  DL_IOS_URL?: string;
  DL_ANDROID_URL?: string;
}

const RELEASES = "https://github.com/pill-tech/pill/releases/latest";
const GET = "https://pill.dev/#get";

export const TARGETS: Readonly<Record<string, { url: string; override?: keyof TargetEnv }>> = {
  mac: { url: RELEASES, override: "DL_MAC_URL" },
  linux: { url: RELEASES, override: "DL_LINUX_URL" },
  github: { url: "https://github.com/pill-tech/pill" },
  releases: { url: RELEASES },
  ios: { url: GET, override: "DL_IOS_URL" },
  android: { url: GET, override: "DL_ANDROID_URL" },
};

/** The https URL for a target, or undefined for an unknown one. A malformed override is ignored. */
export function resolveTarget(target: string, env: TargetEnv): string | undefined {
  if (!Object.hasOwn(TARGETS, target)) return undefined;
  const t = TARGETS[target];
  if (!t) return undefined;
  const override = t.override ? env[t.override]?.trim() : undefined;
  if (override) {
    try {
      const url = new URL(override);
      if (url.protocol === "https:" && !url.username && !url.password) return url.href;
    } catch {
      // fall through to the default
    }
  }
  return t.url;
}
