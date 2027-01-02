// The Worker's logic, kept out of src/index.ts: workerd treats every named export of
// the main module as an entrypoint, so only the default handler may live there.
//
//   POST /a/e             one event from /assets/analytics.js → 204
//   POST /a/send-link     email the download link via Resend (src/email.ts) → 200 JSON
//   GET  /dl/<target>     count a download (or outbound), 302 to it (src/targets.ts)
//   GET  /install.sh, /install.ps1   the stable release's script, by its signed SHA-256
//                         (src/releases.ts), else the Pages file, byte for byte; a 200 GET is counted
//   GET  /<slug>[/<c>]    an inbound short link (/x, /github, /via, /go): counted, 302 with utm_*;
//                         a link-preview fetcher gets the HTML of the page it lands on instead (src/inbound.ts)
//   anything else         passed through to Cloudflare Pages untouched (the /x* and
//                         /github* routes also catch /xml, /github-stars...)

import { cfOf, clientAddress, familyOf, isBot, isHumanClick, isInstallCrawler, isNavigation, isPrefetch, isUnfurler, osOf, sessionHash, usableSalt } from "./client.ts";
import { cleanSource, clientKey, deliver, type EmailEnv, type Fetch, idempotencyKey, MAX_EMAIL_BODY, recipientKey, validEmail } from "./email.ts";
import { resolveInbound } from "./inbound.ts";
import { askQuota, type QuotaNamespace } from "./quota.ts";
import { type InstallerName, type ReleasesBucket, stableInstaller, stableRelease } from "./releases.ts";
import {
  asOs,
  asTheme,
  asViewport,
  clampEngaged,
  cleanCountry,
  cleanPath,
  cleanReferrerHost,
  cleanUtm,
  type Dataset,
  type Event,
  eventTarget,
  eventValue,
  isEvent,
  type Row,
  toDataPoint,
} from "./schema.ts";
import { PINNED_ROOT, type Root } from "./signature.ts";
import { httpsUrl, isRelease, resolveTarget, type TargetEnv, withUtm } from "./targets.ts";

/** Cloudflare's rate limiting binding, as far as this Worker uses it. */
export interface RateLimit {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface Env extends TargetEnv, EmailEnv {
  /** Optional so `wrangler dev` and tests run without it; nothing is written then. */
  SITE_ANALYTICS?: Dataset;
  /** Optional per-client cap on /a/e and /dl/* rows (wrangler.toml [[ratelimits]]); over it, the row is dropped. */
  ANALYTICS_LIMITER?: RateLimit;
  /**
   * Secret (wrangler secret put ANALYTICS_SALT), 32+ characters. Unset or shorter:
   * session_hash is "none" and /a/send-link answers 503 (its keys are never made without it).
   */
  ANALYTICS_SALT?: string;
  /** The bucket behind releases.pill.dev, only read. Without it, /dl/ and the installers use their fallbacks. */
  RELEASES_BUCKET?: ReleasesBucket;
  /** Where the fallback /install.sh and /install.ps1 are fetched from (https only); unset or invalid: the request itself, which reaches Pages. */
  INSTALL_SH_ORIGIN?: string;
  /**
   * Per-client and per-recipient cap on /a/send-link (wrangler.toml [[ratelimits]]).
   * Unlike ANALYTICS_LIMITER it refuses (429) over the limit, and a failing limiter
   * refuses too (503). Optional so `wrangler dev` and tests run without it.
   */
  EMAIL_LIMITER?: RateLimit;
  /**
   * The EmailQuota Durable Object (src/quota.ts): daily caps on /a/send-link. Required
   * for sending: unset, throwing or answering anything but a verdict, it refuses (503).
   */
  EMAIL_QUOTA?: QuotaNamespace;
}
export interface Ctx {
  waitUntil(promise: Promise<unknown>): void;
}

export const MAX_BODY = 4096;
const OWN_HOSTS = ["pill.dev", "pill-site.pages.dev"];
// Events only the Worker writes: a page cannot claim a download or an install.
const SERVER_EVENTS: readonly Event[] = ["download", "install_sh", "install_ps1", "inbound", "email_link"];
/** The installers, each with the event its fetch is counted as. */
const INSTALLERS: ReadonlyMap<string, readonly [InstallerName, Event]> = new Map([
  ["/install.sh", ["install.sh", "install_sh"]],
  ["/install.ps1", ["install.ps1", "install_ps1"]],
]);

/**
 * On every answer the Worker writes itself (Pages pass-throughs keep their own headers;
 * an installer gets only the two in INSTALL_SECURITY). HSTS here is defense in depth beside
 * the zone's.
 */
export const NO_STORE: Readonly<Record<string, string>> = Object.freeze({
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
});
/** What every installer must carry; the Pages origin's `_headers` already sends both. */
const INSTALL_SECURITY: readonly (readonly [string, string])[] = [
  ["Strict-Transport-Security", "max-age=31536000; includeSubDomains"],
  ["X-Content-Type-Options", "nosniff"],
];

/**
 * On an installer from the release bucket. Pages sends max-age=0, so max-age=60 is also how
 * to tell from outside which of the two answered.
 */
const INSTALL_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  "Content-Type": "text/plain; charset=utf-8",
  "Cache-Control": "public, max-age=60, must-revalidate",
  ...Object.fromEntries(INSTALL_SECURITY),
});

/**
 * The origin's installer response with INSTALL_SECURITY on it. When the origin already
 * sends both exactly (Pages does), it is returned as is, the same object. Otherwise only
 * the missing or different ones are set on a copy: same status, other headers and body.
 */
export function secureInstall(upstream: Response): Response {
  const missing = INSTALL_SECURITY.filter(([name, value]) => upstream.headers.get(name) !== value);
  if (missing.length === 0) return upstream;
  const out = new Response(upstream.body, upstream);
  for (const [name, value] of missing) out.headers.set(name, value);
  return out;
}

const text = (body: string, status: number, headers: Record<string, string> = {}): Response =>
  new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", ...NO_STORE, ...headers } });
const noContent = (): Response => new Response(null, { status: 204, headers: { ...NO_STORE } });
const json = (body: Record<string, unknown>, status: number, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...NO_STORE, ...headers },
  });
const fail = (status: number, error: string, headers: Record<string, string> = {}): Response =>
  json({ ok: false, error }, status, headers);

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

const PREVIEW_HOST = /(?:^|\.)pill-site\.pages\.dev$/;

/**
 * A page event from a Pages deploy (pill-site.pages.dev or a preview under it): answered
 * like any other so previews never error, but never written, so production numbers hold
 * only pill.dev (and the Worker's own origin under `wrangler dev`). Without an Origin,
 * the request's own host decides.
 */
export function fromPreview(request: Request): boolean {
  const origin = request.headers.get("Origin");
  let host: string;
  try {
    host = new URL(origin ?? request.url).hostname;
  } catch {
    return true;
  }
  return PREVIEW_HOST.test(host);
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
  const target = eventTarget(name, body.target);
  if (value === undefined || target === undefined) return text("bad event", 400);
  const engagedMs = clampEngaged(name, body.engaged_ms);
  // An engaged event with no time in view says nothing: answered, not written.
  if (name === "engaged" && engagedMs <= 0) return noContent();
  // Pages deploys (previews included) are answered the same, never written.
  if (fromPreview(request)) return noContent();
  const self = new URL(request.url).hostname;
  record(
    env,
    ctx,
    request,
    {
      event: name,
      path: cleanPath(body.path),
      target,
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

async function download(request: Request, env: Env, ctx: Ctx, now: Date, rest: string, root: Root): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return text("method not allowed", 405, { Allow: "GET, HEAD" });
  const target = rest.replace(/\/$/, "").toLowerCase();
  const stable = isRelease(target) ? await stableRelease(env.RELEASES_BUCKET, now, root) : undefined;
  const url = new URL(request.url);
  const own = [...OWN_HOSTS, url.hostname];
  const referer = request.headers.get("Referer") ?? "";
  // The page the click came from, when it is ours (same-origin Referers keep their path).
  let page: string | undefined;
  try {
    const from = new URL(referer);
    if (own.includes(from.hostname.replace(/^www\./, ""))) page = cleanPath(from.pathname);
  } catch {
    // no Referer, or not a URL
  }
  const resolved = /^[a-z0-9-]{1,32}$/.test(target) ? resolveTarget(target, env, stable, page) : undefined;
  if (!resolved) return text("not found", 404);
  const q = url.searchParams;
  // analytics.js appends the tab's stored referrer host as ?ref=. A hand-made link's
  // ?ref=twitter is no host: it becomes utm_source unless utm_source or src is set.
  const ref = q.get("ref") ?? "";
  const refHost = cleanReferrerHost(ref, own);
  const utm = {
    source: cleanUtm(q.get("utm_source") || q.get("src") || (refHost || ref.includes(".") ? "" : ref)),
    medium: cleanUtm(q.get("utm_medium")),
    campaign: cleanUtm(q.get("utm_campaign")),
  };
  // Everyone gets the redirect. Counted: a person's click (see isHumanClick), never a
  // bot, a prefetch or prerender (it may never be opened), or a bare GET from a link
  // scanner or script with neither a Referer nor Sec-Fetch-User: ?1.
  if (request.method === "GET" && !isBot(request) && !isPrefetch(request) && isHumanClick(request)) {
    record(
      env,
      ctx,
      request,
      {
        // Release files and pages are downloads; the repository and "Coming soon" are not.
        event: resolved.event,
        path: page ?? `/dl/${target}`,
        target,
        referrerHost: refHost || cleanReferrerHost(referer, own),
        utmSource: utm.source,
        utmMedium: utm.medium,
        utmCampaign: utm.campaign,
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
    headers: { Location: resolved.carryUtm ? withUtm(resolved.url, utm) : resolved.url, ...NO_STORE, "Referrer-Policy": "strict-origin-when-cross-origin" },
  });
}

const UNAVAILABLE = "Email delivery is temporarily unavailable. Use Copy link instead.";
const RATE_LIMITED = "Too many requests. Try again in a minute.";
const DAILY_LIMITED = "Too many sends today. Try Copy link instead.";

/**
 * Under EMAIL_LIMITER's allowance for this key? No binding: yes. A limiter that throws:
 * undefined, and the caller refuses (an outage must not open a spam relay).
 */
async function emailAllowance(env: Env, key: string): Promise<boolean | undefined> {
  if (!env.EMAIL_LIMITER) return true;
  try {
    return (await env.EMAIL_LIMITER.limit({ key })).success;
  } catch {
    return undefined;
  }
}

/**
 * POST /a/send-link: { email, source?, hp?, path?, ref?, utm_*?, os?, theme?, viewport? }.
 * 200 { ok: true } once Resend accepted it (and a honeypot hit gets the same answer);
 * otherwise { ok: false, error } with a message the page can show as is.
 */
async function sendLink(request: Request, env: Env, ctx: Ctx, now: Date, fetchImpl?: Fetch): Promise<Response> {
  if (request.method !== "POST") return fail(405, "Method not allowed.", { Allow: "POST" });
  if (!isSameSite(request)) return fail(403, "Forbidden.");
  const raw = await readCapped(request, MAX_EMAIL_BODY);
  if (raw === undefined) return fail(413, "Request too large.");
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return fail(400, "Bad request.");
    body = parsed as Record<string, unknown>;
  } catch {
    return fail(400, "Bad request.");
  }
  // A filled hidden field is a form-filling bot: it is told it worked, and nothing happens.
  if (typeof body.hp === "string" && body.hp.trim().length > 0) return json({ ok: true }, 200);
  if (isBot(request)) return fail(403, "Forbidden.");
  const email = validEmail(body.email);
  if (email === undefined) return fail(400, "Enter a valid email address.");

  // The keys are HMACs under the secret salt; without one (or with a short one) nothing
  // is hashed and nothing is sent: a public fallback salt would make them reversible.
  const salt = usableSalt(env.ANALYTICS_SALT);
  if (salt === undefined) return fail(503, UNAVAILABLE);
  if (!env.RESEND_API_KEY?.trim()) return fail(503, UNAVAILABLE);
  const address = clientAddress(request);
  const rcptKey = await recipientKey(email, salt);

  // EMAIL_LIMITER first: a cheap per-minute pre-filter, so bursts never reach the quota.
  const tooMany = () => fail(429, RATE_LIMITED, { "Retry-After": "60" });
  const byClient = await emailAllowance(env, `ip:${address}`);
  if (byClient === undefined) return fail(503, UNAVAILABLE);
  if (!byClient) return tooMany();
  const byRecipient = await emailAllowance(env, `rcpt:${rcptKey}`);
  if (byRecipient === undefined) return fail(503, UNAVAILABLE);
  if (!byRecipient) return tooMany();

  // Then the daily caps, one atomic check-and-count in the EmailQuota object.
  const verdict = await askQuota(env.EMAIL_QUOTA, {
    day: now.toISOString().slice(0, 10),
    ipKey: await clientKey(address, salt),
    rcptKey,
  });
  if (verdict === "ip" || verdict === "rcpt") return fail(429, DAILY_LIMITED, { "Retry-After": "3600" });
  if (verdict !== "ok") return fail(503, UNAVAILABLE);

  if (!(await deliver(env, email, await idempotencyKey(email, salt, now), fetchImpl))) {
    return fail(502, "Could not send right now. Try Copy link instead.");
  }

  const own = [...OWN_HOSTS, new URL(request.url).hostname];
  // No address, and no part of one, goes into the row.
  record(
    env,
    ctx,
    request,
    {
      event: "email_link",
      path: cleanPath(body.path),
      target: cleanSource(body.source),
      referrerHost: cleanReferrerHost(body.ref, own),
      utmSource: cleanUtm(body.utm_source),
      utmMedium: cleanUtm(body.utm_medium),
      utmCampaign: cleanUtm(body.utm_campaign),
      os: asOs(body.os) ?? osOf(request),
      theme: asTheme(body.theme),
      viewport: asViewport(body.viewport),
      value: 1,
      engagedMs: 0,
    },
    now,
    false,
  );
  return json({ ok: true }, 200);
}

/** What the landing page carries when an unfurler gets it in place of the redirect. */
const UNFURL_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  "Cache-Control": "public, max-age=300",
  "X-Content-Type-Options": "nosniff",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  // The same URL answers by user agent: a shared cache keys on it, never handing a
  // person the page in place of the redirect.
  Vary: "User-Agent",
});

/**
 * A link's destination for a link-preview fetcher: Pages' own page, 200 HTML with its
 * og:*, twitter:* tags and canonical, minus any X-Robots-Tag (a noindex or nofollow can
 * make an unfurler drop the card) and Set-Cookie. Undefined when Pages throws or answers
 * anything but 200 text/html (redirects are not followed), so the caller falls back to
 * the redirect.
 */
async function landingPage(request: Request, destination: string, pages: PassThrough): Promise<Response | undefined> {
  // The destination is one of our own pages ("/", "/zh/", "/zh-tw/", "/sandboxes/"). None has a Worker
  // route: this reaches Pages without running the Worker again.
  const upstreamRequest = new Request(destination, {
    method: request.method,
    headers: { Accept: "text/html", "User-Agent": request.headers.get("User-Agent") ?? "" },
    redirect: "manual",
  });
  let upstream: Response;
  try {
    upstream = await pages(upstreamRequest);
  } catch {
    return undefined;
  }
  if (upstream.status !== 200 || !/^text\/html\b/i.test(upstream.headers.get("Content-Type") ?? "")) {
    await upstream.body?.cancel().catch(() => {});
    return undefined;
  }
  const headers = new Headers(upstream.headers);
  headers.delete("X-Robots-Tag");
  headers.delete("Set-Cookie");
  for (const [name, value] of Object.entries(UNFURL_HEADERS)) headers.set(name, value);
  return new Response(request.method === "HEAD" ? null : upstream.body, { status: 200, headers });
}

/** GET /<slug>[/<campaign>]: an inbound short link, or undefined when the path is none. */
async function inbound(request: Request, env: Env, ctx: Ctx, now: Date, pages: PassThrough): Promise<Response | undefined> {
  const url = new URL(request.url);
  const resolved = resolveInbound(url.pathname, url.searchParams);
  if (!resolved) return undefined;
  if (request.method !== "GET" && request.method !== "HEAD") return text("method not allowed", 405, { Allow: "GET, HEAD" });
  const redirect = () =>
    new Response(null, {
      status: 302,
      headers: {
        Location: resolved.location,
        ...NO_STORE,
        "X-Robots-Tag": "noindex, nofollow",
        "Referrer-Policy": "strict-origin-when-cross-origin",
      },
    });
  // A link-preview fetcher (X, Slack, iMessage...) gets the page itself, so the shared
  // card shows that page's og:image and title rather than a bare redirect. Never
  // counted: a preview is no click. If Pages fails, it gets the redirect.
  if (isUnfurler(request)) return (await landingPage(request, resolved.page, pages)) ?? redirect();
  // Other bots, prefetches that may never be opened, and a non-navigation load
  // (Sec-Fetch-Mode sent and not navigate: an <img>, a fetch()) are no visit: all get
  // the redirect, none is counted.
  if (request.method === "GET" && !isBot(request) && !isPrefetch(request) && isNavigation(request)) {
    const own = [...OWN_HOSTS, url.hostname];
    record(
      env,
      ctx,
      request,
      {
        event: "inbound",
        path: cleanPath(resolved.path),
        // The canonical slug, so rollups group /x, /x/ and /x/launch together.
        target: resolved.link.slug,
        referrerHost: cleanReferrerHost(request.headers.get("Referer"), own),
        utmSource: resolved.link.utmSource,
        utmMedium: resolved.link.utmMedium,
        utmCampaign: resolved.campaign,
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
  return redirect();
}

/**
 * The upstream request for the fallback installer: INSTALL_SH_ORIGIN when it is an https
 * URL with no userinfo, else the request itself. Its bytes are run by a shell, so plain
 * http (rewritable on the way) is never fetched.
 */
export function installUpstream(request: Request, env: Env): Request {
  const origin = httpsUrl(env.INSTALL_SH_ORIGIN);
  if (!origin) return request;
  const url = new URL(request.url);
  return new Request(new URL(url.pathname + url.search, new URL(origin).origin), request);
}

/** The stable release's installer, or undefined: not named by a signed manifest, or not there as it names it. */
async function released(request: Request, env: Env, now: Date, name: InstallerName, root: Root): Promise<Response | undefined> {
  if (request.method !== "GET" && request.method !== "HEAD") return undefined;
  const bytes = await stableInstaller(env.RELEASES_BUCKET, name, now, root);
  if (!bytes) return undefined;
  return new Response(request.method === "HEAD" ? null : bytes, { headers: { ...INSTALL_HEADERS, "Content-Length": String(bytes.byteLength) } });
}

async function install(request: Request, env: Env, ctx: Ctx, now: Date, [name, event]: readonly [InstallerName, Event], root: Root): Promise<Response> {
  let upstream = await released(request, env, now, name, root);
  try {
    upstream ??= await fetch(installUpstream(request, env));
  } catch {
    return text(`${name} is unavailable, try again shortly`, 502);
  }
  if (request.method === "GET" && upstream.status === 200 && !isInstallCrawler(request) && !isPrefetch(request)) {
    const own = [...OWN_HOSTS, new URL(request.url).hostname];
    record(
      env,
      ctx,
      request,
      {
        event,
        path: `/${name}`,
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
  // The bytes are the release's or the origin's own, so their SHA-256 still checks out. From the
  // origin, status and headers are its too; only HSTS and nosniff are filled in where they
  // are missing (see secureInstall).
  // (The runtime asks the origin for br/gzip whatever the client sent, and the Worker
  // only ever sees "Accept-Encoding: br, gzip"; the edge decodes for a client that did
  // not ask for compression, such as `curl -fsSL`.)
  return secureInstall(upstream);
}

/** How a request the Worker does not own reaches Cloudflare Pages. */
export type PassThrough = (request: Request) => Promise<Response>;

/**
 * `fetchImpl`, `pages` and `root` are for tests: what /a/send-link calls Resend with, what
 * a path the Worker does not own is passed to (default: the global fetch, which from a
 * route goes on to the zone's origin, Pages, without running this Worker again), and the
 * keys a release is signed with. src/index.ts passes none of them.
 */
export async function handle(
  request: Request,
  env: Env,
  ctx: Ctx,
  now: Date = new Date(),
  fetchImpl?: Fetch,
  pages: PassThrough = (r) => fetch(r),
  root: Root = PINNED_ROOT,
): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname === "/a/e") return event(request, env, ctx, now);
  if (pathname === "/a/send-link") return sendLink(request, env, ctx, now, fetchImpl);
  if (pathname.startsWith("/a/")) return text("not found", 404);
  if (pathname.startsWith("/dl/")) return download(request, env, ctx, now, pathname.slice(4), root);
  const installer = INSTALLERS.get(pathname);
  if (installer) return install(request, env, ctx, now, installer, root);
  // pill.dev/x* also matches /xml and /x/a/b: those get Pages' own answer (or its 404).
  return (await inbound(request, env, ctx, now, pages)) ?? pages(request);
}
