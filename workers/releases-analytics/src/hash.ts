// Rotating, keyed address hashes. The raw address is never stored, logged or
// returned: only the first 8 bytes (16 hex characters) of
// HMAC-SHA256(RELEASES_SALT, "<period prefix>:<period>|<address>"), one per
// UTC day, ISO week and month. The same address hashes differently in every
// period, and without the salt a hash cannot be tied back to an address.
//
// One hash does not rotate: `cohortHash`, under a key of its own
// (RELEASES_COHORT_SALT), for a Hub's update checks and nothing else
// (`inHubCohort` in classify.ts decides). pill.dev/privacy/ says so.

export interface PeriodHashes {
  day: string;
  week: string;
  month: string;
}

export const EMPTY_HASHES: PeriodHashes = { day: "", week: "", month: "" };

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

/** `YYYY-MM-DD` in UTC. */
export function dayKey(now: Date): string {
  return `${now.getUTCFullYear()}-${pad(now.getUTCMonth() + 1)}-${pad(now.getUTCDate())}`;
}

/** `YYYY-MM` in UTC. */
export function monthKey(now: Date): string {
  return `${now.getUTCFullYear()}-${pad(now.getUTCMonth() + 1)}`;
}

/**
 * ISO 8601 week, `YYYY-Www`, in UTC: weeks start on Monday and week 1 is the
 * one holding the year's first Thursday, so 2024-12-30 is `2025-W01` and
 * 2021-01-03 is `2020-W53`.
 */
export function isoWeekKey(now: Date): string {
  const day = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const weekday = (new Date(day).getUTCDay() + 6) % 7; // Monday 0 .. Sunday 6
  const thursday = new Date(day + (3 - weekday) * 86_400_000);
  const year = thursday.getUTCFullYear();
  const week = Math.floor((thursday.getTime() - Date.UTC(year, 0, 1)) / (7 * 86_400_000)) + 1;
  return `${year}-W${pad(week)}`;
}

/**
 * The address to hash: an IPv4 address as is, an IPv6 address cut to its /64
 * (one household or host, however often its interface id rotates), an
 * IPv4-mapped IPv6 address as its IPv4. Null for anything else.
 */
export function addressForHash(ip: string | null): string | null {
  if (ip === null) return null;
  const value = ip.trim().toLowerCase();
  if (isIpv4(value)) return value;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(value);
  if (mapped && mapped[1] !== undefined && isIpv4(mapped[1])) return mapped[1];
  const groups = expandIpv6(value);
  if (groups === null) return null;
  return `${groups.slice(0, 4).map((g) => g.toString(16)).join(":")}::/64`;
}

function isIpv4(value: string): boolean {
  const parts = value.split(".");
  return parts.length === 4 && parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) <= 255);
}

function expandIpv6(value: string): number[] | null {
  const zone = value.indexOf("%");
  const address = zone === -1 ? value : value.slice(0, zone);
  if (!/^[0-9a-f:.]+$/.test(address)) return null;
  const halves = address.split("::");
  if (halves.length > 2) return null;
  const parse = (part: string | undefined): number[] | null => {
    if (part === undefined || part === "") return [];
    const out: number[] = [];
    const pieces = part.split(":");
    for (const [i, piece] of pieces.entries()) {
      if (i === pieces.length - 1 && piece.includes(".")) {
        if (!isIpv4(piece)) return null;
        const [a, b, c, d] = piece.split(".").map(Number) as [number, number, number, number];
        out.push((a << 8) | b, (c << 8) | d);
      } else if (/^[0-9a-f]{1,4}$/.test(piece)) {
        out.push(parseInt(piece, 16));
      } else {
        return null;
      }
    }
    return out;
  };
  const head = parse(halves[0]);
  const tail = parse(halves[1]);
  if (head === null || tail === null) return null;
  if (halves.length === 1) return head.length === 8 ? head : null;
  const missing = 8 - head.length - tail.length;
  if (missing < 1) return null;
  return [...head, ...new Array<number>(missing).fill(0), ...tail];
}

const encoder = new TextEncoder();

/** A salt shorter than this (after trimming) is treated as unset. */
export const MIN_SALT_LENGTH = 32;

/** The salt to key with, trimmed, or null when it is unset or too short to keep hashes unguessable. */
export function usableSalt(salt: string | undefined): string | null {
  const trimmed = (salt ?? "").trim();
  return trimmed.length >= MIN_SALT_LENGTH ? trimmed : null;
}

/** Imports an HMAC key and keeps it per salt; a failed import is never kept, so the next request tries again. */
function keyCache(): (salt: string) => Promise<CryptoKey> {
  let cached: { salt: string; key: Promise<CryptoKey> } | null = null;
  return (salt) => {
    if (cached !== null && cached.salt === salt) return cached.key;
    const key = crypto.subtle.importKey("raw", encoder.encode(salt), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const entry = { salt, key };
    cached = entry;
    key.catch(() => {
      if (cached === entry) cached = null;
    });
    return key;
  };
}

// A cache each, so the two secrets never evict or stand in for one another.
const periodKey = keyCache();
const cohortKey = keyCache();

async function hmac16(key: CryptoKey, message: string): Promise<string> {
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
  let hex = "";
  for (const byte of mac.subarray(0, 8)) hex += byte.toString(16).padStart(2, "0");
  return hex;
}

/**
 * The day, week and month hashes of a request's address. Empty strings when
 * the salt is unset or shorter than 32 characters (trimmed), the address
 * unknown, or the key cannot be made: nothing about the address is kept
 * rather than a hash anyone could reverse.
 */
export async function periodHashes(salt: string | undefined, ip: string | null, now: Date): Promise<PeriodHashes> {
  const address = addressForHash(ip);
  const usable = usableSalt(salt);
  if (usable === null || address === null) return EMPTY_HASHES;
  let key: CryptoKey;
  try {
    key = await periodKey(usable);
  } catch {
    return EMPTY_HASHES;
  }
  const [day, week, month] = await Promise.all([
    hmac16(key, `d:${dayKey(now)}|${address}`),
    hmac16(key, `w:${isoWeekKey(now)}|${address}`),
    hmac16(key, `m:${monthKey(now)}|${address}`),
  ]);
  return { day, week, month };
}

/**
 * The hash of a Hub's address that stays the same from month to month:
 * HMAC-SHA256(RELEASES_COHORT_SALT, "c|<address>"), cut like the others. Only
 * for a request `inHubCohort` lets in. An empty string when the salt is unset
 * or too short, the address unknown, or the hash cannot be made, so a fault
 * here never costs the count its other columns.
 */
export async function cohortHash(salt: string | undefined, ip: string | null): Promise<string> {
  const address = addressForHash(ip);
  const usable = usableSalt(salt);
  if (usable === null || address === null) return "";
  try {
    return await hmac16(await cohortKey(usable), `c|${address}`);
  } catch {
    return "";
  }
}
