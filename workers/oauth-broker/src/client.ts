// The address a client is rate limited under. Stricter than workers/site-analytics' reading:
// an IPv6 zone or a dotted IPv4 tail (other than ::ffff:) is "unknown", since Cloudflare's
// CF-Connecting-IP carries neither.

/**
 * An IPv4 address as is, an IPv6 address cut to its /64 (one household or host, however
 * often its interface id rotates), an IPv4-mapped IPv6 address as its IPv4. "unknown"
 * for anything else.
 */
export function clientAddress(request: Request): string {
  const value = (request.headers.get("CF-Connecting-IP") ?? "").trim().toLowerCase();
  if (isIpv4(value)) return value;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(value);
  if (mapped?.[1] !== undefined && isIpv4(mapped[1])) return mapped[1];
  const groups = expandIpv6(value);
  if (groups === null) return "unknown";
  return `${groups.slice(0, 4).map((g) => g.toString(16)).join(":")}::/64`;
}

function isIpv4(value: string): boolean {
  const parts = value.split(".");
  return parts.length === 4 && parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) <= 255);
}

function expandIpv6(value: string): number[] | null {
  if (!value.includes(":") || !/^[0-9a-f:]+$/.test(value)) return null;
  const halves = value.split("::");
  if (halves.length > 2) return null;
  const parse = (part: string | undefined): number[] | null => {
    if (part === undefined || part === "") return [];
    const pieces = part.split(":");
    return pieces.every((p) => /^[0-9a-f]{1,4}$/.test(p)) ? pieces.map((p) => parseInt(p, 16)) : null;
  };
  const head = parse(halves[0]);
  const tail = parse(halves[1]);
  if (head === null || tail === null) return null;
  if (halves.length === 1) return head.length === 8 ? head : null;
  const missing = 8 - head.length - tail.length;
  if (missing < 1) return null;
  return [...head, ...new Array<number>(missing).fill(0), ...tail];
}
