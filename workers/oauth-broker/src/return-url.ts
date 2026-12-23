// Where Intuit's callback may send the browser on to: the device it runs on, and nowhere
// else. The authorization code travels in that address and /intuit/token trades a code for
// whoever holds it, so any host a stranger can get a name on (a *.ts.net Funnel, a hosted
// subdomain) would let them collect someone else's sign-in. Never add one here.

/** The Hub's own callback, and the short path a local client listens on. */
const LOOPBACK_PATHS = ["/oauth/remote-mcp/callback", "/callback"];
const LOOPBACK_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
/**
 * The Hub's paste-back address (PASTE_PORT, the one public/oauth/client.json lists too):
 * nothing answers there, and the person copies the address back into Pill. Every Hub that
 * is not on the browser's own device signs in this way.
 */
const PASTE_BACK = "http://127.0.0.1:51180/";

const MAX_URL = 512;
const MAX_STATE = 2048;
const PREFIX = "pill1.";

/** Whether the browser may be sent on to `value`: an exact, already normalized address. */
export function isAllowedReturnUrl(value: string): boolean {
  if (value.length > MAX_URL) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  // The text must be what the parser reads it as. That alone refuses "..", backslashes,
  // whitespace, uppercase or percent-encoded hosts, 127.1, a default port and an empty
  // userinfo: anything a browser and this check could read differently.
  if (url.href !== value) return false;
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") return false;
  if (/[?#@]/.test(value)) return false;
  if (value === PASTE_BACK) return true;
  // The parser refuses a port over 65535 and drops a default one, so "" and 0 are what is left.
  return url.protocol === "http:" && LOOPBACK_HOSTS.includes(url.hostname) && Number(url.port) > 0 && LOOPBACK_PATHS.includes(url.pathname);
}

/**
 * The return address in a sign-in's `state`: "pill1." and the unpadded base64url of
 * {"n": a nonce of 16 to 128 visible ASCII characters, "r": the return address}. Null for anything
 * else. The nonce is the Hub's: it checks the whole state when the browser is back.
 */
export function returnUrlOf(state: string): string | null {
  if (state.length > MAX_STATE || !state.startsWith(PREFIX)) return null;
  const encoded = state.slice(PREFIX.length);
  if (!/^[A-Za-z0-9_-]+$/.test(encoded)) return null;
  let parsed: unknown;
  try {
    const bytes = Uint8Array.from(atob(encoded.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes));
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  const { n, r } = parsed as { n?: unknown; r?: unknown };
  if (typeof n !== "string" || !/^[\x21-\x7e]{16,128}$/.test(n)) return null;
  return typeof r === "string" && isAllowedReturnUrl(r) ? r : null;
}
