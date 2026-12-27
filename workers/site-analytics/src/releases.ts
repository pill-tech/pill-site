// The stable release, read from the bucket behind releases.pill.dev, so /dl/<file> and
// /install.{sh,ps1} follow a `pill-release publish` within a minute, with nothing to edit
// or deploy here.
//
// The bucket is not trusted: a release is taken only when a release YubiKey signed its
// manifest (src/signature.ts), and an installer only when that manifest gives its SHA-256.
//
// The bucket is read directly, not over https://releases.pill.dev: that is another Worker
// on this zone (a fetch to it may be refused, error 1042), and it would count this Worker's
// reads as channel checks.
//
// What is missing, slow, broken, unsigned, expired or not a plain stable release is
// `undefined`, and the caller falls back (src/targets.ts, src/worker.ts).

import { type Bytes, hex, isSigned, PINNED_ROOT, type Root, sha256, utf8 } from "./signature.ts";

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
/** How long a read that threw, timed out or found a manifest without its signature is not tried again. */
export const RETRY_MS = 5_000;
/** The longest a visitor waits for the bucket before the fallback: once for the manifest, and once more for an installer. */
export const TIMEOUT_MS = 2_000;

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

/** The file at `key`, whole, or undefined when it is not there, over `max` bytes or cut short. */
async function get(bucket: ReleasesBucket, key: string, max: number): Promise<Bytes | undefined> {
  const file = await bucket.get(key);
  if (!file) return undefined;
  if (file.size > max) {
    await file.body.cancel();
    return undefined;
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  return bytes.byteLength === file.size ? bytes : undefined;
}

/** What `load` makes of the bucket, or what it made in the last KEEP_MS. Undefined when it refuses, throws or is slow. */
async function keep<T>(bucket: ReleasesBucket, key: string, now: Date, load: () => Promise<T | undefined>): Promise<T | undefined> {
  const keys = kept.get(bucket) ?? new Map<string, Kept>();
  kept.set(bucket, keys);
  const at = now.getTime();
  const hit = keys.get(key);
  if (hit && at < hit.until) return hit.value as T | undefined;
  let value: T | undefined;
  let ms = RETRY_MS;
  try {
    value = await within(TIMEOUT_MS, load());
    ms = KEEP_MS;
  } catch {
    // The fallback answers; the next request after RETRY_MS tries again.
  }
  // Another request may have read a newer one meanwhile: coming back with nothing does not undo that.
  const latest = keys.get(key);
  if (value === undefined && latest && latest !== hit) return latest.value as T | undefined;
  keys.set(key, { until: at + ms, value });
  return value;
}

// ---- channels/stable.json ----

const MANIFEST = "channels/stable.json";
const MAX_MANIFEST = 1024 * 1024;
const MAX_SIGNATURE = 32 * 1024;
/**
 * The oldest release taken: the one the fallback addresses name (src/targets.ts), so an older
 * one, though signed, never takes a download back. Move these with those addresses.
 */
export const MIN_VERSION = "1.0.1";
export const MIN_MANIFEST_SEQ = 2;

/** One installer of a release, as the manifest and its file name describe it. */
export interface InstallerFile {
  os: "macos" | "linux";
  arch: "universal" | "x86_64" | "aarch64";
  ending: ".dmg" | ".deb" | ".rpm" | ".AppImage";
}
/** What /dl/ needs of a release. */
export interface ReleaseFiles {
  version: string;
  /** The manifest's `artifacts`, unchecked: installerUrl looks for an exact match. */
  artifacts: readonly unknown[];
}
export interface StableRelease extends ReleaseFiles {
  /** Goes up with every manifest of the channel. */
  seq: number;
  /** Unix seconds. */
  expiresAt: number;
  /** The SHA-256 of each script released with it, in lowercase hex. None before v1.0.2. */
  installers: Readonly<Partial<Record<InstallerName, string>>>;
}

/** `x.y.z` as three numbers, or undefined for anything else: a -rc, -beta or -redpill build never reaches the site. */
function plainVersion(version: unknown): readonly number[] | undefined {
  const parts = typeof version === "string" ? version.split(".") : [];
  return parts.length === 3 && parts.every((part) => /^(?:0|[1-9][0-9]{0,8})$/.test(part)) ? parts.map(Number) : undefined;
}

/** Whether version `a` is below `b`. */
function older(a: readonly number[], b: readonly number[]): boolean {
  const at = a.findIndex((part, i) => part !== b[i]);
  return at >= 0 && (a[at] ?? 0) < (b[at] ?? 0);
}

/** The stable manifest, or undefined for anything else. Only for bytes whose signature is checked. */
export function parseStable(bytes: Uint8Array, root: Root = PINNED_ROOT): StableRelease | undefined {
  let data: unknown;
  try {
    data = JSON.parse(utf8(bytes) ?? "");
  } catch {
    return undefined;
  }
  if (typeof data !== "object" || data === null) return undefined;
  const { schema, root_version, channel, version, manifest_seq: seq, expires_at: expiresAt, artifacts, installers } = data as Record<string, unknown>;
  if (schema !== 1 || root_version !== root.root_version || channel !== "stable" || !Array.isArray(artifacts)) return undefined;
  const parts = plainVersion(version);
  if (!parts || older(parts, plainVersion(MIN_VERSION) ?? [])) return undefined;
  if (!Number.isSafeInteger(seq) || (seq as number) < MIN_MANIFEST_SEQ || !Number.isSafeInteger(expiresAt)) return undefined;
  const scripts = INSTALLER_NAMES.flatMap((name) => {
    const hash: unknown = typeof installers === "object" && installers !== null && Object.hasOwn(installers, name) ? (installers as Record<string, unknown>)[name] : undefined;
    return typeof hash === "string" && /^[0-9a-f]{64}$/.test(hash) ? [[name, hash]] : [];
  });
  return { version: version as string, artifacts, seq: seq as number, expiresAt: expiresAt as number, installers: Object.fromEntries(scripts) };
}

/**
 * Where a release's installer is, or undefined when the manifest does not list it at exactly
 * the address its version, os, arch and format give. The answer is that address, never a
 * string taken from the manifest.
 */
export function installerUrl({ version, artifacts }: ReleaseFiles, { os, arch, ending }: InstallerFile): string | undefined {
  const url = `https://releases.pill.dev/v${version}/Pill-v${version}-${os}-${arch}${ending}`;
  const listed = artifacts.some((a) => {
    if (typeof a !== "object" || a === null) return false;
    const it = a as Record<string, unknown>;
    return it.kind === "installer" && it.os === os && it.arch === arch && it.url === url;
  });
  return listed ? url : undefined;
}

/**
 * The newest manifest each isolate has taken: like a hub, it takes none below its `seq`, and at
 * that `seq` no other. So an old manifest put back, though signed, is refused.
 */
const newest = new WeakMap<ReleasesBucket, { seq: number; hash: string }>();

const current = ({ expiresAt }: StableRelease, now: Date): boolean => Math.floor(now.getTime() / 1000) < expiresAt;

async function signedStable(bucket: ReleasesBucket, now: Date, root: Root): Promise<StableRelease | undefined> {
  const [bytes, signature] = await Promise.all([get(bucket, MANIFEST, MAX_MANIFEST), get(bucket, `${MANIFEST}.sig`, MAX_SIGNATURE)]);
  if (!bytes || !signature) return undefined;
  // Before a word of it is read. A publish writes the manifest, then its signature: a pair read
  // in between does not match, and is read again after RETRY_MS, not KEEP_MS.
  if (!(await isSigned(bytes, utf8(signature) ?? "", root))) throw new Error("not signed");
  const release = parseStable(bytes, root);
  if (!release || !current(release, now)) return undefined;
  const hash = hex(await sha256(bytes));
  const taken = newest.get(bucket);
  if (taken && (release.seq < taken.seq || (release.seq === taken.seq && hash !== taken.hash))) return undefined;
  newest.set(bucket, { seq: release.seq, hash });
  return release;
}

/** The stable release, signed by `root` and not expired. `root` is another for tests alone. */
export async function stableRelease(bucket: ReleasesBucket | undefined, now: Date, root: Root = PINNED_ROOT): Promise<StableRelease | undefined> {
  if (!bucket) return undefined;
  const release = await keep(bucket, MANIFEST, now, () => signedStable(bucket, now, root));
  // It may have expired since it was kept.
  return release && current(release, now) ? release : undefined;
}

// ---- v<version>/install.{sh,ps1} ----

const MIN_INSTALLER = 1024;
const MAX_INSTALLER = 512 * 1024;
const INSTALLER_NAMES = ["install.sh", "install.ps1"] as const;
export type InstallerName = (typeof INSTALLER_NAMES)[number];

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

/**
 * The script released with the stable release: the bytes its signed manifest gives the SHA-256
 * of, from the release's own folder, which no later publish changes. Undefined when the
 * manifest names none (v1.0.1), or the bucket holds another.
 */
export async function stableInstaller(bucket: ReleasesBucket | undefined, name: InstallerName, now: Date, root: Root = PINNED_ROOT): Promise<Bytes | undefined> {
  const release = await stableRelease(bucket, now, root);
  const hash = release?.installers[name];
  if (!bucket || !release || !hash) return undefined;
  const key = `v${release.version}/${name}`;
  return keep(bucket, `${key} ${hash}`, now, async () => {
    const bytes = await get(bucket, key, MAX_INSTALLER);
    return bytes && hex(await sha256(bytes)) === hash && isInstaller(name, bytes) ? bytes : undefined;
  });
}
