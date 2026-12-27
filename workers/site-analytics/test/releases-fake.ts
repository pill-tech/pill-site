// A stand-in for the releases-pill-dev bucket: files by key, how often each was read, and a
// failure to order. Its get() is all the Worker has.

import { readFileSync } from "node:fs";

import type { ReleasesBucket } from "../src/releases.ts";
import { hash, webauthnSig } from "./signing.ts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url));
/** The installers this repository ships as the fallback: real ones, so the checks are held to real scripts. */
export const INSTALL_SH = new Uint8Array(read("../../../public/install.sh"));
export const INSTALL_PS1 = new Uint8Array(read("../../../public/install.ps1"));
export const bytes = (text: string) => new TextEncoder().encode(text);

export interface Installer {
  name: string;
  os: string;
  arch: string;
  kind: string;
  sha256: string;
  size: number;
  url: string;
}
export interface Manifest {
  source: string;
  channel: string;
  version: string;
  manifest_seq: number;
  commit: string;
  installers: Installer[];
}
/** The installers of the stable manifest the fallback addresses were taken from, as it listed them. */
export const STABLE = JSON.parse(read("stable-installers.json").toString("utf8")) as Manifest;

export const STABLE_JSON = "channels/stable.json";
export const STABLE_SIG = "channels/stable.json.sig";
/** When the manifests below expire, in Unix seconds. */
export const EXPIRES = Date.parse("2027-02-10T00:00:00Z") / 1000;

/** channels/stable.json as `pill-release` writes it, for `version`; `patch` changes the document, `artifact` each artifact. */
export function manifest(version: string, patch: Record<string, unknown> = {}, artifact: (a: Installer) => unknown = (a) => a): string {
  const moved = STABLE.installers.map((a) => ({ ...a, name: a.name.replaceAll(STABLE.version, version), url: a.url.replaceAll(STABLE.version, version) }));
  // The manifest lists these beside the installers, for the same systems.
  const others = [
    { name: `pill-desktop-v${version}-macos-universal.tar.gz`, os: "macos", arch: "universal", kind: "desktop", url: `https://releases.pill.dev/v${version}/pill-desktop-v${version}-macos-universal.tar.gz` },
    { name: `pill-v${version}-linux-x86_64.tar.gz`, os: "linux", arch: "x86_64", kind: "cli", url: `https://releases.pill.dev/v${version}/pill-v${version}-linux-x86_64.tar.gz` },
  ];
  return JSON.stringify({ schema: 1, channel: "stable", version, manifest_seq: 3, expires_at: EXPIRES, root_version: 1, artifacts: [...others, ...moved.map(artifact)], ...patch });
}

/** A manifest and its signature, as the bucket holds them. */
export const signed = (stable: string | Uint8Array): Record<string, string | Uint8Array> => ({ [STABLE_JSON]: stable, [STABLE_SIG]: webauthnSig(stable) });

/** What `pill-release publish` puts in the bucket for a release with its `scripts`. */
export function published(version: string, scripts: Record<string, string | Uint8Array> = { "install.sh": INSTALL_SH, "install.ps1": INSTALL_PS1 }, patch: Record<string, unknown> = {}): Record<string, string | Uint8Array> {
  const each = Object.entries(scripts);
  const installers = Object.fromEntries(each.map(([name, script]) => [name, hash(script).toString("hex")]));
  return { ...signed(manifest(version, { installers, ...patch })), ...Object.fromEntries(each.map(([name, script]) => [`v${version}/${name}`, script])) };
}

export function fakeBucket(files: Record<string, string | Uint8Array> = {}) {
  const state = { files, gets: [] as string[], cancelled: 0, fail: undefined as undefined | "throw" | "hang" | "short" };
  const bucket: ReleasesBucket = {
    get: async (key) => {
      state.gets.push(key);
      if (state.fail === "throw") throw new Error("R2 is down");
      if (state.fail === "hang") return new Promise(() => {});
      const file = state.files[key];
      if (file === undefined) return null;
      const whole = typeof file === "string" ? bytes(file) : file;
      const sent = state.fail === "short" ? whole.slice(0, -1) : whole;
      return { size: whole.byteLength, body: { cancel: async () => void state.cancelled++ }, arrayBuffer: async () => sent.slice().buffer as ArrayBuffer };
    },
  };
  return { bucket, state };
}
