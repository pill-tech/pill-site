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

/** The browser or tool family: the coarse half of the session hash, and install.sh's target. */
export function familyOf(request: Request): string {
  const s = ua(request);
  if (/^curl\//i.test(s)) return "curl";
  if (/^wget\//i.test(s)) return "wget";
  if (/Edg(e|A|iOS)?\//.test(s)) return "edge";
  if (/OPR\/|Opera/.test(s)) return "opera";
  if (/SamsungBrowser\//.test(s)) return "samsung";
  if (/Firefox\/|FxiOS\//.test(s)) return "firefox";
  if (/Chrome\/|CriOS\/|Chromium\//.test(s)) return "chrome";
  if (/Safari\//.test(s)) return "safari";
  return "other";
}

// Search engines, link unfurlers, monitors and headless browsers. Page events and
// downloads drop all of these, plus scripted HTTP clients.
const CRAWLER =
  /bot\b|bot\/|crawl|spider|slurp|scrape|headless|phantomjs|lighthouse|pagespeed|preview|facebookexternalhit|embedly|bingpreview|mediapartners|ia_archiver|feedfetcher|uptime|pingdom|monitor/i;
const SCRIPTED = /^(curl|wget)\/|python-requests|python-urllib|aiohttp|httpx|go-http-client|okhttp|java\/|libwww|node-fetch|undici|axios|httpie|postman/i;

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

/**
 * Bots for /install.sh: only crawlers and verified bots. curl, wget and a low bot
 * score are what a real `curl -fsSL https://pill.dev/install.sh | bash` looks like.
 */
export function isInstallCrawler(request: Request): boolean {
  if (cfOf(request).botManagement?.verifiedBot === true) return true;
  return CRAWLER.test(ua(request));
}

const hex = (bytes: ArrayBuffer): string =>
  Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");

/**
 * 16 hex characters of HMAC-SHA256(salt, "YYYY-MM-DD|ip|family"), the UTC day.
 * The day in the message makes it rotate at midnight UTC; without the secret salt
 * nobody can test a guessed IP against it. With no salt: "none", never the IP.
 */
export async function sessionHash(request: Request, salt: string | undefined, now: Date): Promise<string> {
  if (!salt) return "none";
  const ip = request.headers.get("CF-Connecting-IP") ?? "";
  const family = `${familyOf(request)}:${osOf(request)}`;
  const message = `${now.toISOString().slice(0, 10)}|${ip}|${family}`;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(salt), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, enc.encode(message))).slice(0, 16);
}
