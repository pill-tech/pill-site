// The stable release, read from the bucket behind releases.pill.dev, so /dl/<file> and
// /install.{sh,ps1} follow a `pill-release publish` within a minute, with nothing to edit
// or deploy here.
//
// The bucket is read directly, not over https://releases.pill.dev: that is another Worker
// on this zone (a fetch to it may be refused, error 1042), and it would count this Worker's
// reads as channel checks.
//
// Everything read is checked before use. What is missing, slow, broken or not a plain
// stable release is `undefined`, and the caller falls back (src/targets.ts, src/worker.ts).

/** The releases-pill-dev R2 binding, as far as this Worker uses it: it only ever reads. */
export interface ReleasesBucket {
  get(key: string): Promise<StoredFile | null>;
}
export interface StoredFile {
  size: number;
  body: { cancel(): Promise<void> };
  arrayBuffer(): Promise<ArrayBuffer>;
}

/** How long an answer is kept, "not there" and "refused" included. Nothing else caches it, so this is the longest a publish takes to show. */
export const KEEP_MS = 60_000;
/** How long a read that threw or timed out is not tried again. */
export const RETRY_MS = 5_000;
/** The longest a visitor waits for the bucket before the fallback. */
export const TIMEOUT_MS = 2_000;

/** A file as read: over its own buffer, so a Response takes it as it is. */
type Bytes = Uint8Array<ArrayBuffer>;
interface Kept {
  until: number;
  value: unknown;
}
// Per isolate. Only finished values are kept: a promise or a stream belongs to the request
// that made it, and workerd refuses it to any other.
const kept = new WeakMap<ReleasesBucket, Map<string, Kept>>();

/** `work`, or a rejection once `ms` have passed. */
function within<T>(ms: number, work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timed out")), ms);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

async function load<T>(bucket: ReleasesBucket, key: string, max: number, parse: (bytes: Bytes) => T | undefined): Promise<T | undefined> {
  const file = await bucket.get(key);
  if (!file) return undefined;
  if (file.size > max) {
    await file.body.cancel();
    return undefined;
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  return bytes.byteLength === file.size ? parse(bytes) : undefined;
}

/** `key`, parsed, from memory for KEEP_MS or from the bucket. Undefined when it is not there, over `max` bytes, refused by `parse`, or cannot be read. */
async function read<T>(bucket: ReleasesBucket | undefined, key: string, max: number, parse: (bytes: Bytes) => T | undefined, now: Date): Promise<T | undefined> {
  if (!bucket) return undefined;
  const keys = kept.get(bucket) ?? new Map<string, Kept>();
  kept.set(bucket, keys);
  const at = now.getTime();
  const hit = keys.get(key);
  if (hit && at < hit.until) return hit.value as T | undefined;
  let value: T | undefined;
  let keep = RETRY_MS;
  try {
    value = await within(TIMEOUT_MS, load(bucket, key, max, parse));
    keep = KEEP_MS;
  } catch {
    // The fallback answers; the next request after RETRY_MS tries again.
  }
  keys.set(key, { until: at + keep, value });
  return value;
}

/** The bytes as UTF-8 text, a byte order mark kept in it, or undefined when they are not UTF-8. */
function utf8(bytes: Uint8Array): string | undefined {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

// ---- channels/stable.json ----

const MANIFEST = "channels/stable.json";
const MAX_MANIFEST = 1024 * 1024;

/** One installer of a release, as the manifest and its file name describe it. */
export interface InstallerFile {
  os: "macos" | "linux";
  arch: "universal" | "x86_64" | "aarch64";
  ending: ".dmg" | ".deb" | ".rpm" | ".AppImage";
}
export interface StableRelease {
  version: string;
  /** The manifest's `artifacts`, unchecked: installerUrl looks for an exact match. */
  artifacts: readonly unknown[];
}

/**
 * The stable manifest, or undefined for anything else: another channel, or a version that
 * is not plain x.y.z (a -rc, -beta or -redpill build never reaches the site). `expires_at` is
 * not looked at: hubs refuse an expired manifest, but its files are still the newest release.
 */
export function parseStable(bytes: Uint8Array): StableRelease | undefined {
  let data: unknown;
  try {
    data = JSON.parse(utf8(bytes) ?? "");
  } catch {
    return undefined;
  }
  if (typeof data !== "object" || data === null) return undefined;
  const { channel, version, artifacts } = data as Record<string, unknown>;
  if (channel !== "stable" || typeof version !== "string" || !/^[0-9]+\.[0-9]+\.[0-9]+$/.test(version) || !Array.isArray(artifacts)) return undefined;
  return { version, artifacts };
}

/**
 * Where a release's installer is, or undefined when the manifest does not list it at exactly
 * the address its version, os, arch and format give. The answer is that address, never a
 * string taken from the manifest.
 */
export function installerUrl({ version, artifacts }: StableRelease, { os, arch, ending }: InstallerFile): string | undefined {
  const url = `https://releases.pill.dev/v${version}/Pill-v${version}-${os}-${arch}${ending}`;
  const listed = artifacts.some((a) => {
    if (typeof a !== "object" || a === null) return false;
    const it = a as Record<string, unknown>;
    return it.kind === "installer" && it.os === os && it.arch === arch && it.url === url;
  });
  return listed ? url : undefined;
}

export const stableRelease = (bucket: ReleasesBucket | undefined, now: Date): Promise<StableRelease | undefined> =>
  read(bucket, MANIFEST, MAX_MANIFEST, parseStable, now);

// ---- channels/stable/install.{sh,ps1} ----

const MIN_INSTALLER = 1024;
const MAX_INSTALLER = 512 * 1024;
export type InstallerName = "install.sh" | "install.ps1";

/**
 * Whether these bytes are a whole installer: people pipe them into a shell. It refuses an
 * error page, a file cut short, a byte order mark and a script without its release keys, and
 * leaves the rest of the script free to change. pill-tech/pill keeps the keys block in both
 * (pill/scripts/check-install-keys.sh).
 */
export function isInstaller(name: InstallerName, bytes: Uint8Array): boolean {
  if (bytes.byteLength < MIN_INSTALLER || bytes.byteLength > MAX_INSTALLER) return false;
  const text = utf8(bytes);
  if (text === undefined || !/^# END PILL RELEASE KEYS\r?$/m.test(text)) return false;
  if (name === "install.sh") return text.startsWith("#!/usr/bin/env bash\n") && /\nmain "\$@"[\r\n]*$/.test(text);
  return !/^[\s\uFEFF]*</.test(text) && !text.startsWith("\uFEFF") && ["param(", "$ErrorActionPreference", "https://releases.pill.dev"].every((part) => text.includes(part));
}

export const stableInstaller = (bucket: ReleasesBucket | undefined, name: InstallerName, now: Date): Promise<Bytes | undefined> =>
  read(bucket, `channels/stable/${name}`, MAX_INSTALLER, (bytes) => (isInstaller(name, bytes) ? bytes : undefined), now);
