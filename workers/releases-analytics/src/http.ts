// HTTP semantics the Worker applies itself: byte ranges (RFC 9110 §14),
// preconditions (§13) and default cache lifetimes. Pure functions, no I/O.

export interface ByteRange {
  start: number;
  /** Inclusive. */
  end: number;
}

/**
 * A `Range: bytes=...` header against an object of `size` bytes:
 * - a single satisfiable range, clamped to the object;
 * - `"unsatisfiable"` for a malformed or unsatisfiable byte range (a 416);
 * - `"ignore"` for several ranges at once (served whole, as RFC 9110 allows).
 * Callers send only headers in the `bytes` unit; any other unit is ignored
 * before this.
 */
export function parseRange(header: string, size: number): ByteRange | "unsatisfiable" | "ignore" {
  const match = /^\s*bytes\s*=\s*(.*)$/i.exec(header);
  if (!match || match[1] === undefined) return "unsatisfiable";
  const spec = match[1].trim();
  if (spec.includes(",")) return "ignore";
  const parts = /^(\d*)\s*-\s*(\d*)$/.exec(spec);
  if (!parts || parts[1] === undefined || parts[2] === undefined) return "unsatisfiable";
  const [first, last] = [parts[1], parts[2]];
  if (first === "" && last === "") return "unsatisfiable";
  if (first === "") {
    const suffix = Number(last);
    if (!Number.isSafeInteger(suffix) || suffix === 0 || size === 0) return "unsatisfiable";
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(first);
  if (!Number.isSafeInteger(start) || start >= size) return "unsatisfiable";
  if (last === "") return { start, end: size - 1 };
  const end = Number(last);
  if (!Number.isSafeInteger(end) || end < start) return "unsatisfiable";
  return { start, end: Math.min(end, size - 1) };
}

function parseEtags(header: string): string[] {
  return header
    .split(",")
    .map((tag) => tag.trim())
    .filter((tag) => tag !== "");
}

const opaque = (tag: string) => (tag.startsWith("W/") ? tag.slice(2) : tag);

/** Weak comparison: the opaque tags match, `W/` aside. */
function weakMatch(header: string, etag: string | null): boolean {
  if (header.trim() === "*") return etag !== null;
  if (etag === null) return false;
  return parseEtags(header).some((tag) => opaque(tag) === opaque(etag));
}

/** Strong comparison: both strong and the same. */
function strongMatch(header: string, etag: string | null): boolean {
  if (header.trim() === "*") return etag !== null;
  if (etag === null || etag.startsWith("W/")) return false;
  return parseEtags(header).some((tag) => !tag.startsWith("W/") && tag === etag);
}

function httpDate(value: string | null): number | null {
  if (value === null) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : Math.floor(ms / 1000);
}

const seconds = (date: Date | null) => (date === null ? null : Math.floor(date.getTime() / 1000));

/**
 * The preconditions of a GET or HEAD, in RFC 9110 §13.2.2's order: null to
 * go on, 304 for a fresh copy the client holds, 412 for a failed
 * If-Match/If-Unmodified-Since.
 */
export function evaluatePreconditions(headers: Headers, etag: string | null, lastModified: Date | null): 304 | 412 | null {
  const modified = seconds(lastModified);
  const ifMatch = headers.get("if-match");
  if (ifMatch !== null) {
    if (!strongMatch(ifMatch, etag)) return 412;
  } else {
    const since = httpDate(headers.get("if-unmodified-since"));
    if (since !== null && modified !== null && modified > since) return 412;
  }
  const ifNoneMatch = headers.get("if-none-match");
  if (ifNoneMatch !== null) {
    if (weakMatch(ifNoneMatch, etag)) return 304;
  } else {
    const since = httpDate(headers.get("if-modified-since"));
    if (since !== null && modified !== null && modified <= since) return 304;
  }
  return null;
}

/** Whether an `If-Range` still names this representation (strong ETag or exact date). */
export function ifRangeMatches(value: string, etag: string | null, lastModified: Date | null): boolean {
  const trimmed = value.trim();
  if (trimmed.startsWith('"') || trimmed.startsWith("W/")) return strongMatch(trimmed, etag);
  const date = httpDate(trimmed);
  const modified = seconds(lastModified);
  return date !== null && modified !== null && date === modified;
}

export const CHANNEL_CACHE_CONTROL = "public, max-age=60";
export const RELEASE_CACHE_CONTROL = "public, max-age=31536000, immutable";

/**
 * The Cache-Control for an object stored without one: a year, immutable,
 * only for a release binary (`classify` gives `artifact_download` only under
 * a real `v<semver>/` directory, never for a manifest, signature or
 * checksum, which re-signs rewrite in place); a minute for everything else.
 */
export function fallbackCacheControl(kind: string | null): string {
  return kind === "artifact_download" ? RELEASE_CACHE_CONTROL : CHANNEL_CACHE_CONTROL;
}

/**
 * Sent on every response, object or error, hit or miss: nothing here is a
 * page, so nothing may be sniffed into one, framed, run, or leak a referrer.
 * `sandbox` keeps even a stored HTML or SVG object from running script or
 * reaching this origin's storage if a browser renders it.
 */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'; sandbox",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
});

/** Sets `SECURITY_HEADERS` on `headers`, replacing any stored value, and returns it. */
export function withSecurityHeaders(headers: Headers): Headers {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers.set(name, value);
  return headers;
}
