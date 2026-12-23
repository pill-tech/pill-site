// Where Intuit's callback may send the browser on to. The authorization code travels in
// that address, so this list is what stands between a sign-in and an open redirect.

/** The Hub's own callback path, on every host. */
const HUB_PATH = "/oauth/remote-mcp/callback";
/** Loopback alone also takes the short path a local client listens on. */
const LOOPBACK_PATHS = [HUB_PATH, "/callback"];
const LOOPBACK_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
/**
 * The Hub's paste-back address (PASTE_PORT, the one public/oauth/client.json lists too):
 * nothing answers there, and the person copies the address back into Pill. A Hub on any
 * host not listed below (a private name, its own domain) signs in this way.
 */
const PASTE_BACK = "http://127.0.0.1:51180/";

const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const HTTPS_HOSTS = [
  new RegExp(`^${LABEL}\\.pill\\.link$`), // app.pill.link too
  new RegExp(`^${LABEL}(?:\\.${LABEL})?\\.ts\\.net$`), // <machine>.<tailnet>.ts.net
];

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
  if (url.protocol === "http:") {
    return LOOPBACK_HOSTS.includes(url.hostname) && url.port !== "" && LOOPBACK_PATHS.includes(url.pathname);
  }
  if (url.protocol === "https:") {
    return url.port === "" && url.pathname === HUB_PATH && HTTPS_HOSTS.some((host) => host.test(url.hostname));
  }
  return false;
}

/**
 * The return address in a sign-in's `state`: "pill1." and the unpadded base64url of
 * {"n": a nonce of 16 to 128 characters, "r": the return address}. Null for anything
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
  if (typeof n !== "string" || n.length < 16 || n.length > 128) return null;
  return typeof r === "string" && isAllowedReturnUrl(r) ? r : null;
}
