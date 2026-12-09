// The Worker's logic, kept out of src/index.ts: workerd treats every named export of
// the main module as an entrypoint, so only the default handler may live there.
//
//   POST /a/e             one event from /assets/analytics.js → 204
//   GET  /dl/<target>     count a download (or outbound), 302 to it (src/targets.ts)
//   GET  /install.sh      the Pages file, byte for byte; a 200 GET is counted

import { cfOf, clientAddress, familyOf, isBot, isInstallCrawler, isPrefetch, osOf, sessionHash } from "./client.ts";
import {
  asOs,
  asTheme,
  asViewport,
  clampEngaged,
  cleanCountry,
  cleanPath,
  cleanReferrerHost,
  cleanTarget,
  cleanUtm,
  type Dataset,
  type Event,
  eventValue,
  isEvent,
  type Row,
  toDataPoint,
} from "./schema.ts";
import { httpsUrl, resolveTarget, type TargetEnv } from "./targets.ts";

/** Cloudflare's rate limiting binding, as far as this Worker uses it. */
export interface RateLimit {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface Env extends TargetEnv {
  /** Optional so `wrangler dev` and tests run without it; nothing is written then. */
  SITE_ANALYTICS?: Dataset;
  /** Optional per-client cap on /a/e and /dl/* rows (wrangler.toml [[ratelimits]]); over it, the row is dropped. */
  ANALYTICS_LIMITER?: RateLimit;
  /** Secret (wrangler secret put ANALYTICS_SALT), 32+ characters. Unset or shorter: session_hash is "none". */
  ANALYTICS_SALT?: string;
  /** Where /install.sh is fetched from (https only); unset or invalid: the request itself, which reaches Pages. */
  INSTALL_SH_ORIGIN?: string;
}
export interface Ctx {
  waitUntil(promise: Promise<unknown>): void;
}

export const MAX_BODY = 4096;
const OWN_HOSTS = ["pill.dev", "pill-site.pages.dev"];
// Events only the Worker writes: a page cannot claim a download or an install.
const SERVER_EVENTS: readonly Event[] = ["download", "install_sh"];

const NO_STORE = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
const text = (body: string, status: number, headers: Record<string, string> = {}): Response =>
  new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", ...NO_STORE, ...headers } });
const noContent = (): Response => new Response(null, { status: 204, headers: NO_STORE });

/** pill.dev, its Pages previews, or the Worker's own origin (wrangler dev). */
export function allowedOrigin(origin: string, self: string): boolean {
  if (origin === self || origin === "https://pill.dev") return true;
  try {
    const url = new URL(origin);
    return (
      url.protocol === "https:" &&
      url.port === "" &&
      url.origin === origin &&
      /^([a-z0-9-]+\.)?pill-site\.pages\.dev$/.test(url.hostname)
    );
  } catch {
    return false;
  }
}

/** A browser sends Origin on every POST; without one, only Sec-Fetch-Site: same-origin passes. */
export function isSameSite(request: Request): boolean {
  const origin = request.headers.get("Origin");
  if (origin !== null) return allowedOrigin(origin, new URL(request.url).origin);
  return request.headers.get("Sec-Fetch-Site") === "same-origin";
}

/** The body as text, or undefined when it is over `max` bytes (read no further than that). */
async function readCapped(request: Request, max: number): Promise<string | undefined> {
  const declared = Number(request.headers.get("Content-Length"));
  if (declared > max) return undefined;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return undefined;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  return new TextDecoder().decode(all);
}

type Fields = Omit<Row, "country" | "sessionHash">;

/**
 * Under the per-client limit? Keyed by IPv4 address or IPv6 /64. No binding, or a
 * limiter that fails, counts as yes: a limiter glitch never costs a count or a response.
 */
async function withinLimit(env: Env, request: Request): Promise<boolean> {
  if (!env.ANALYTICS_LIMITER) return true;
  try {
    return (await env.ANALYTICS_LIMITER.limit({ key: clientAddress(request) })).success;
  } catch {
    return true;
  }
}

/**
 * Writes one row in the background; never throws into the response, and never delays
 * it. With `limited`, a client over ANALYTICS_LIMITER's allowance writes nothing.
 */
function record(env: Env, ctx: Ctx, request: Request, fields: Fields, now: Date, limited = false): void {
  const dataset = env.SITE_ANALYTICS;
  if (!dataset) return;
  ctx.waitUntil(
    (async () => {
      try {
        if (limited && !(await withinLimit(env, request))) return;
        const row: Row = {
          ...fields,
          country: cleanCountry(cfOf(request).country),
          sessionHash: await sessionHash(request, env.ANALYTICS_SALT, now),
        };
        dataset.writeDataPoint(toDataPoint(row));
      } catch {
        // Analytics never breaks the site.
      }
    })(),
  );
}

async function event(request: Request, env: Env, ctx: Ctx, now: Date): Promise<Response> {
  if (request.method !== "POST") return text("method not allowed", 405, { Allow: "POST" });
  if (!isSameSite(request)) return text("forbidden", 403);
  const raw = await readCapped(request, MAX_BODY);
  if (raw === undefined) return text("too large", 413);
  // Bots get the same 204 as everyone, so they have no reason to retry; nothing is written.
  if (isBot(request)) return noContent();
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return text("bad event", 400);
    body = parsed as Record<string, unknown>;
  } catch {
    return text("bad event", 400);
  }
  const name = body.event;
  if (!isEvent(name) || SERVER_EVENTS.includes(name)) return text("bad event", 400);
  const value = eventValue(name, body.value);
  if (value === undefined) return text("bad event", 400);
  const engagedMs = clampEngaged(name, body.engaged_ms);
  // An engaged event with no time in view says nothing: answered, not written.
  if (name === "engaged" && engagedMs <= 0) return noContent();
  const self = new URL(request.url).hostname;
  record(
    env,
    ctx,
    request,
    {
      event: name,
      path: cleanPath(body.path),
      target: cleanTarget(body.target),
      referrerHost: cleanReferrerHost(body.ref, [...OWN_HOSTS, self]),
      utmSource: cleanUtm(body.utm_source),
      utmMedium: cleanUtm(body.utm_medium),
      utmCampaign: cleanUtm(body.utm_campaign),
      os: asOs(body.os) ?? osOf(request),
      theme: asTheme(body.theme),
      viewport: asViewport(body.viewport),
      value,
      engagedMs,
    },
    now,
    true,
  );
  return noContent();
}

function download(request: Request, env: Env, ctx: Ctx, now: Date, rest: string): Response {
  if (request.method !== "GET" && request.method !== "HEAD") return text("method not allowed", 405, { Allow: "GET, HEAD" });
  const target = rest.replace(/\/$/, "").toLowerCase();
  const resolved = /^[a-z0-9-]{1,32}$/.test(target) ? resolveTarget(target, env) : undefined;
  if (!resolved) return text("not found", 404);
  // A prefetch or prerender may never be opened: redirect it, count nothing.
  if (request.method === "GET" && !isBot(request) && !isPrefetch(request)) {
    const url = new URL(request.url);
    const own = [...OWN_HOSTS, url.hostname];
    const q = url.searchParams;
    const referer = request.headers.get("Referer") ?? "";
    // The page the click came from, when it is ours (same-origin Referers keep their path).
    let path = `/dl/${target}`;
    try {
      const from = new URL(referer);
      if (own.includes(from.hostname.replace(/^www\./, ""))) path = cleanPath(from.pathname);
    } catch {
      // no Referer, or not a URL
    }
    // analytics.js appends the first-touch referrer host as ?ref=. A hand-made link's
    // ?ref=twitter is no host: it becomes utm_source unless utm_source or src is set.
    const ref = q.get("ref") ?? "";
    const refHost = cleanReferrerHost(ref, own);
    const source = q.get("utm_source") || q.get("src") || (refHost || ref.includes(".") ? "" : ref);
    record(
      env,
      ctx,
      request,
      {
        // Release files and pages are downloads; the repository and "Coming soon" are not.
        event: resolved.event,
        path,
        target,
        referrerHost: refHost || cleanReferrerHost(referer, own),
        utmSource: cleanUtm(source),
        utmMedium: cleanUtm(q.get("utm_medium")),
        utmCampaign: cleanUtm(q.get("utm_campaign")),
        os: osOf(request),
        theme: "unknown",
        viewport: "unknown",
        value: 1,
        engagedMs: 0,
      },
      now,
      true,
    );
  }
  return new Response(null, {
    status: 302,
    headers: { Location: resolved.url, ...NO_STORE, "Referrer-Policy": "strict-origin-when-cross-origin" },
  });
}

/**
 * The upstream request for /install.sh: INSTALL_SH_ORIGIN when it is an https URL with
 * no userinfo, else the request itself. Its bytes are piped into a shell, so plain
 * http (rewritable on the way) is never fetched.
 */
export function installUpstream(request: Request, env: Env): Request {
  const origin = httpsUrl(env.INSTALL_SH_ORIGIN);
  if (!origin) return request;
  const url = new URL(request.url);
  return new Request(new URL(url.pathname + url.search, new URL(origin).origin), request);
}

async function install(request: Request, env: Env, ctx: Ctx, now: Date): Promise<Response> {
  let upstream: Response;
  try {
    upstream = await fetch(installUpstream(request, env));
  } catch {
    return text("install.sh is unavailable, try again shortly", 502);
  }
  if (request.method === "GET" && upstream.status === 200 && !isInstallCrawler(request) && !isPrefetch(request)) {
    const own = [...OWN_HOSTS, new URL(request.url).hostname];
    record(
      env,
      ctx,
      request,
      {
        event: "install_sh",
        path: "/install.sh",
        target: familyOf(request),
        referrerHost: cleanReferrerHost(request.headers.get("Referer"), own),
        utmSource: "",
        utmMedium: "",
        utmCampaign: "",
        os: osOf(request),
        theme: "unknown",
        viewport: "unknown",
        value: 1,
        engagedMs: 0,
      },
      now,
    );
  }
  // Untouched: status, headers and bytes are the origin's, so its SHA-256 still checks out.
  // (The runtime asks the origin for br/gzip whatever the client sent, and the Worker
  // only ever sees "Accept-Encoding: br, gzip"; the edge decodes for a client that did
  // not ask for compression, such as `curl -fsSL`. See README.md, "/install.sh".)
  return upstream;
}

export async function handle(request: Request, env: Env, ctx: Ctx, now: Date = new Date()): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname === "/a/e") return event(request, env, ctx, now);
  if (pathname.startsWith("/dl/")) return download(request, env, ctx, now, pathname.slice(4));
  if (pathname === "/install.sh") return install(request, env, ctx, now);
  return text("not found", 404);
}
