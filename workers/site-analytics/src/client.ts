// What a request says about its sender, coarsely: OS, browser family, bot or not,
// and the daily rotating session hash. No raw IP or full user agent leaves here.

import type { Os } from "./schema.ts";

// Cloudflare's request.cf, as far as this Worker reads it.
export interface Cf {
  country?: unknown;
  botManagement?: { score?: unknown; verifiedBot?: unknown };
}
export const cfOf = (request: Request): Cf => (request as { cf?: Cf }).cf ?? {};

const ua = (request: Request): string => request.headers.get("User-Agent") ?? "";

export function osOf(request: Request): Os {
  const s = ua(request);
  if (/iPhone|iPad|iPod/i.test(s)) return "ios";
  if (/Android/i.test(s)) return "android";
  if (/Windows/i.test(s)) return "windows";
  if (/Macintosh|Mac OS X/i.test(s)) return "mac";
  if (/Linux|X11|CrOS/i.test(s)) return "linux";
  const platform = (request.headers.get("Sec-CH-UA-Platform") ?? "").replace(/"/g, "").toLowerCase();
  if (platform === "macos") return "mac";
  if (platform === "windows" || platform === "linux" || platform === "android" || platform === "ios") return platform;
  if (platform === "chrome os") return "linux";
  return "other";
}

/** The browser or tool family: the coarse half of the session hash, and an installer fetch's target. */
export function familyOf(request: Request): string {
  const s = ua(request);
  if (/^curl\//i.test(s)) return "curl";
  if (/^wget\//i.test(s)) return "wget";
  if (/PowerShell\//i.test(s)) return "powershell"; // `irm`, 5.1 ("WindowsPowerShell/") and 7
  if (/Edg(e|A|iOS)?\//.test(s)) return "edge";
  if (/OPR\/|Opera/.test(s)) return "opera";
  if (/SamsungBrowser\//.test(s)) return "samsung";
  if (/Firefox\/|FxiOS\//.test(s)) return "firefox";
  if (/Chrome\/|CriOS\/|Chromium\//.test(s)) return "chrome";
  if (/Safari\//.test(s)) return "safari";
  return "other";
}

// Search engines, AI and SEO crawlers, link unfurlers (chat apps fetch a shared link
// with a plain GET to draw its preview, and so does every Fediverse or Bluesky server
// that sees a post with it), mail-security link scanners (Safe Links, Proofpoint,
// Mimecast, Barracuda), URL and vulnerability scanners, uptime and synthetic monitors,
// and headless or automated browsers. Page events and downloads drop all of these, plus
// scripted HTTP clients. `(?<!cu)bot\b` spares CUBOT phones, `(?<!\d-)preview` a
// "PowerShell/7.6.0-preview.4".
const CRAWLER =
  /(?<!cu)bot\b|crawl|spider|slurp|scrape|headless|phantomjs|lighthouse|pagespeed|(?<!\d-)preview|facebookexternalhit|whatsapp|telegrambot|discordbot|slackbot|twitterbot|linkedinbot|applebot|skypeuripreview|mastodon|pleroma|akkoma|misskey|cardyb|iframely|embedly|bingpreview|mediapartners|ia_archiver|feedfetcher|uptime|pingdom|monitor|bytespider|gptbot|claudebot|anthropic-ai|perplexitybot|oai-searchbot|amazonbot|petalbot|semrush|ahrefs|mj12bot|dotbot|censys|shodan|zgrab|nuclei|nikto|sqlmap|playwright|puppeteer|selenium|webdriver|cypress|linkchecker|lychee|safelinks|proofpoint|mimecast|barracuda|urlscan|virustotal|checkly|datadog|newrelic|gtmetrix/i;
const SCRIPTED =
  /^(curl|wget)\/|python-requests|python-urllib|aiohttp|httpx|go-http-client|okhttp|java\/|libwww|node-fetch|undici|axios|httpie|postman|playwright|puppeteer|selenium|webdriver|cypress|zgrab|nuclei|nikto|sqlmap/i;

/** Bots for page events and /dl/*: a low bot score, a verified bot, a crawler, a script or no UA. */
export function isBot(request: Request): boolean {
  const s = ua(request);
  if (!s.trim()) return true;
  const bm = cfOf(request).botManagement;
  if (bm?.verifiedBot === true) return true;
  // Bot Management scores exist only on plans that have it; absent means "unknown", not bot.
  if (typeof bm?.score === "number" && bm.score > 0 && bm.score < 30) return true;
  return CRAWLER.test(s) || SCRIPTED.test(s);
}

// Social and chat link-preview fetchers: what draws the card when a link is shared
// (X, Facebook and Messenger, iMessage, LinkedIn, Slack, Discord, WhatsApp, Telegram,
// Skype and Teams, the Fediverse, Bluesky, Pinterest, Reddit, VK, Bing's and Meta's
// preview agents and embed services). Not search crawlers: Googlebot and Bingbot still
// get the redirect. Pinterest is matched by its fetchers' tokens ("Pinterest/0.2",
// "Pinterestbot/1.0"), not the "[Pinterest/iOS]" of a person in its in-app browser.
const UNFURLER =
  /twitterbot|facebookexternalhit|facebot|meta-externalagent|linkedinbot|slackbot|discordbot|whatsapp|telegrambot|applebot|imessagelinkpreview|skypeuripreview|mastodon|pleroma|akkoma|misskey|bluesky|cardyb|iframely|embedly|bingpreview|redditbot|pinterest(?:bot)?\/\d|vkshare|metainspector/i;

/**
 * A link-preview fetcher, by its user agent (a request's, or the string itself): an
 * inbound short link answers it with the landing page instead of the redirect.
 */
export function isUnfurler(from: Request | string): boolean {
  return UNFURLER.test(typeof from === "string" ? from : ua(from));
}

/**
 * Bots for /install.sh and /install.ps1: only crawlers and verified bots. curl, wget and a
 * low bot score are what a real `curl -fsSL https://pill.dev/install.sh | bash` looks like.
 */
export function isInstallCrawler(request: Request): boolean {
  if (cfOf(request).botManagement?.verifiedBot === true) return true;
  return CRAWLER.test(ua(request));
}

/** A speculative fetch (link prefetch or prerender) that nobody may ever open. */
export function isPrefetch(request: Request): boolean {
  const h = request.headers;
  const purpose = `${h.get("Sec-Purpose") ?? ""} ${h.get("Purpose") ?? ""} ${h.get("X-Moz") ?? ""}`;
  return /prefetch|prerender/i.test(purpose);
}

/**
 * A Fetch Metadata header's value, or undefined when the browser sent none (older
 * browsers, scripts): absent says nothing either way.
 */
const fetchMeta = (request: Request, name: string): string | undefined => request.headers.get(name)?.trim().toLowerCase() || undefined;

/** False only when Sec-Fetch-Mode is sent and is not `navigate` (an image, script or fetch() load). */
export function isNavigation(request: Request): boolean {
  const mode = fetchMeta(request, "Sec-Fetch-Mode");
  return mode === undefined || mode === "navigate";
}

/**
 * A click a person made, as /dl/* counts it: a navigation (Sec-Fetch-Mode, when sent, is
 * `navigate`; Sec-Fetch-Dest, when sent, is `document`) that carries a human signal,
 * either an http(s) Referer (a click on a page, ours or another site's) or
 * Sec-Fetch-User: ?1 (a navigation the browser saw the user start: a typed URL, a
 * bookmark, a link opened from a chat app). A bare GET with neither is what link
 * scanners and scripts send.
 */
export function isHumanClick(request: Request): boolean {
  if (!isNavigation(request)) return false;
  const dest = fetchMeta(request, "Sec-Fetch-Dest");
  if (dest !== undefined && dest !== "document") return false;
  if (fetchMeta(request, "Sec-Fetch-User") === "?1") return true;
  const referer = request.headers.get("Referer")?.trim() ?? "";
  if (!referer) return false;
  try {
    const url = new URL(referer);
    return (url.protocol === "https:" || url.protocol === "http:") && url.hostname !== "";
  } catch {
    return false;
  }
}

/**
 * The address a client is counted and limited under: an IPv4 address as is, an IPv6
 * address cut to its /64 (one household or host, however often its interface id
 * rotates), an IPv4-mapped IPv6 address as its IPv4. "unknown" for anything else.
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
  const zone = value.indexOf("%");
  const address = zone === -1 ? value : value.slice(0, zone);
  if (!address.includes(":") || !/^[0-9a-f:.]+$/.test(address)) return null;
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

/** The shortest salt hashed with: shorter (after trimming) is treated as unset. */
export const MIN_SALT_LENGTH = 32;

/** The salt to hash with, trimmed, or undefined when it is missing or too short (fail closed). */
export function usableSalt(salt: string | undefined): string | undefined {
  const trimmed = salt?.trim() ?? "";
  return trimmed.length >= MIN_SALT_LENGTH ? trimmed : undefined;
}

const encoder = new TextEncoder();
let keyCache: { salt: string; key: Promise<CryptoKey> } | null = null;

// One import per isolate and salt. A failed import is not cached.
function hmacKey(salt: string): Promise<CryptoKey> {
  if (keyCache && keyCache.salt === salt) return keyCache.key;
  const key = crypto.subtle.importKey("raw", encoder.encode(salt), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const entry = { salt, key };
  keyCache = entry;
  key.catch(() => {
    if (keyCache === entry) keyCache = null;
  });
  return key;
}

/**
 * 16 hex characters of HMAC-SHA256(salt, "YYYY-MM-DD|address|family:os"), the UTC
 * day, with the address as clientAddress() gives it. The day in the message makes it
 * rotate at midnight UTC; without the secret salt nobody can test a guessed IP
 * against it. A salt missing or under 32 characters: "none", never the IP.
 */
export async function sessionHash(request: Request, salt: string | undefined, now: Date): Promise<string> {
  const key = usableSalt(salt);
  if (key === undefined) return "none";
  const family = `${familyOf(request)}:${osOf(request)}`;
  const message = `${now.toISOString().slice(0, 10)}|${clientAddress(request)}|${family}`;
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(key), encoder.encode(message)));
  let hex = "";
  for (const byte of mac.subarray(0, 8)) hex += byte.toString(16).padStart(2, "0");
  return hex;
}
