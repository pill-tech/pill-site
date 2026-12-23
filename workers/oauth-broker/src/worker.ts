// The broker's requests and answers. It never logs: no console call, no request log
// (wrangler.toml). No answer repeats a code, a token or a secret it was sent, except
// Intuit's own token answer, which goes back to the Hub that asked for it.

import { clientAddress } from "./client.ts";
import {
  type Client,
  clientFor,
  type Deps,
  DISCOVERY_URL,
  type Environment,
  type IntuitSecrets,
  IntuitUnavailable,
  REDIRECT_URI,
  requestTokens,
  revokeToken,
  SCOPES,
} from "./intuit.ts";
import { returnUrlOf } from "./return-url.ts";

/** The Rate Limiting binding, as far as this Worker uses it. */
export interface RateLimit {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface Env extends IntuitSecrets {
  OAUTH_LIMITER?: RateLimit;
}

export const MAX_BODY_BYTES = 16 * 1024;

const SECURITY_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
  Pragma: "no-cache",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

type Extra = Record<string, string>;

const json = (status: number, body: unknown, extra: Extra = {}): Response => rawJson(status, JSON.stringify(body), extra);
const rawJson = (status: number, body: string, extra: Extra = {}): Response =>
  new Response(body, { status, headers: { ...SECURITY_HEADERS, "Content-Type": "application/json; charset=utf-8", ...extra } });
const text = (status: number, body: string): Response =>
  new Response(`${body}\n`, { status, headers: { ...SECURITY_HEADERS, "Content-Type": "text/plain; charset=utf-8" } });

/** A refusal in OAuth's own shape (RFC 6749 5.2), in this Worker's words alone. */
class Refusal extends Error {
  readonly status: number;
  readonly code: string;
  readonly description: string;
  readonly extra: Extra;
  constructor(status: number, code: string, description: string, extra: Extra = {}) {
    super(code);
    this.status = status;
    this.code = code;
    this.description = description;
    this.extra = extra;
  }
}

type Handler = (request: Request, env: Env, deps: Deps) => Response | Promise<Response>;

const ROUTES: Record<string, { method: "GET" | "POST"; handler: Handler }> = {
  "/health": { method: "GET", handler: () => json(200, { ok: true, service: "pill-oauth-broker", providers: ["intuit"] }) },
  "/intuit/client": { method: "GET", handler: publicClient },
  "/intuit/callback": { method: "GET", handler: callback },
  "/intuit/token": { method: "POST", handler: token },
  "/intuit/refresh": { method: "POST", handler: refresh },
  "/intuit/revoke": { method: "POST", handler: revoke },
};

const DEPS: Deps = { fetch: (url, init) => fetch(url, init), now: () => Date.now() };

export async function handle(request: Request, env: Env, deps: Deps = DEPS): Promise<Response> {
  try {
    const { pathname } = new URL(request.url);
    const route = Object.hasOwn(ROUTES, pathname) ? ROUTES[pathname] : undefined;
    if (route === undefined) throw new Refusal(404, "not_found", "There is nothing at this address.");
    if (request.method !== route.method) {
      throw new Refusal(405, "method_not_allowed", `Use ${route.method}.`, { Allow: route.method });
    }
    if (pathname !== "/health" && !(await underLimit(request, env))) {
      throw new Refusal(429, "rate_limited", "Too many requests. Try again in a minute.", { "Retry-After": "60" });
    }
    return await route.handler(request, env, deps);
  } catch (error) {
    if (error instanceof Refusal) {
      return json(error.status, { error: error.code, error_description: error.description }, error.extra);
    }
    if (error instanceof IntuitUnavailable) {
      return json(502, { error: "intuit_unavailable", error_description: "Intuit could not be reached. Try again." });
    }
    // The error itself may quote what was sent, so it is neither logged nor returned.
    return json(500, { error: "server_error", error_description: "Something went wrong here. Try again." });
  }
}

async function underLimit(request: Request, env: Env): Promise<boolean> {
  if (!env.OAUTH_LIMITER) return true;
  try {
    return (await env.OAUTH_LIMITER.limit({ key: clientAddress(request) })).success;
  } catch {
    return true;
  }
}

function environmentOf(value: unknown): Environment {
  if (value === undefined || value === null) return "production";
  if (value === "production" || value === "sandbox") return value;
  throw new Refusal(400, "invalid_request", 'env must be "production" or "sandbox".');
}

function clientOr503(env: Env, environment: Environment): Client {
  const client = clientFor(env, environment);
  if (client === null) throw new Refusal(503, "not_configured", `QuickBooks sign-in is not set up for ${environment}.`);
  return client;
}

function publicClient(request: Request, env: Env): Response {
  const environment = environmentOf(new URL(request.url).searchParams.get("env"));
  const { id } = clientOr503(env, environment);
  return json(200, { client_id: id, redirect_uri: REDIRECT_URI, discovery_url: DISCOVERY_URL, scopes: SCOPES, env: environment });
}

/** Everything Intuit sends back that a Hub needs; anything else is dropped. */
const FORWARDED = ["code", "state", "realmId", "error", "error_description"];

/**
 * Intuit's browser redirect: checked, then sent on with an empty 302. No page is drawn,
 * so the code is never in a document, a Referer or a cache.
 */
function callback(request: Request): Response {
  const query = new URL(request.url).searchParams;
  const refused = (): Response => text(400, "This sign-in link is not valid. Go back to Pill and connect QuickBooks again.");
  if (FORWARDED.some((name) => query.getAll(name).length > 1)) return refused();
  const to = returnUrlOf(query.get("state") ?? "");
  if (to === null || (!query.get("code") && !query.get("error"))) return refused();
  const forwarded = FORWARDED.flatMap((name) => {
    const value = query.get(name);
    return value === null ? [] : [`${name}=${encodeURIComponent(value)}`];
  });
  return new Response(null, { status: 302, headers: { ...SECURITY_HEADERS, Location: `${to}?${forwarded.join("&")}` } });
}

async function token(request: Request, env: Env, deps: Deps): Promise<Response> {
  const body = await jsonBody(request);
  if (body.redirect_uri !== undefined && body.redirect_uri !== null && body.redirect_uri !== REDIRECT_URI) {
    throw new Refusal(400, "invalid_request", `redirect_uri must be ${REDIRECT_URI}.`);
  }
  const code = credential(body, "code");
  const client = clientOr503(env, environmentOf(body.env));
  return relay(await requestTokens(deps, client, { grant_type: "authorization_code", code, redirect_uri: REDIRECT_URI }));
}

async function refresh(request: Request, env: Env, deps: Deps): Promise<Response> {
  const body = await jsonBody(request);
  const refreshToken = credential(body, "refresh_token");
  const client = clientOr503(env, environmentOf(body.env));
  return relay(await requestTokens(deps, client, { grant_type: "refresh_token", refresh_token: refreshToken }));
}

async function revoke(request: Request, env: Env, deps: Deps): Promise<Response> {
  const body = await jsonBody(request);
  const ended = credential(body, "token");
  const client = clientOr503(env, environmentOf(body.env));
  const response = await revokeToken(deps, client, ended);
  return response.status === 200 ? json(200, { revoked: true }, passedOn(response)) : relay(response);
}

/** Intuit's answer as it came: its status, its JSON and its transaction ID, nothing else. */
async function relay(response: Response): Promise<Response> {
  const extra = passedOn(response);
  let body: string;
  try {
    body = await response.text();
  } catch {
    throw new IntuitUnavailable();
  }
  if (isJsonObject(body)) return rawJson(response.status, body, extra);
  // Not JSON (an error page, an empty body): an error keeps its status, a success is not one.
  return json(
    response.ok ? 502 : response.status,
    { error: "intuit_error", error_description: `Intuit answered ${response.status} without details.` },
    extra,
  );
}

function isJsonObject(body: string): boolean {
  try {
    const value: unknown = JSON.parse(body);
    return typeof value === "object" && value !== null && !Array.isArray(value);
  } catch {
    return false;
  }
}

/** intuit_tid names the request at Intuit's support; some proxies drop a name with "_", so it goes twice. */
function passedOn(response: Response): Extra {
  const extra: Extra = {};
  const tid = response.headers.get("intuit_tid") ?? "";
  if (/^[\w.:-]{1,128}$/.test(tid)) {
    extra.intuit_tid = tid;
    extra["X-Intuit-Tid"] = tid;
  }
  const retry = response.headers.get("Retry-After") ?? "";
  if (/^\d{1,6}$/.test(retry)) extra["Retry-After"] = retry;
  return extra;
}

/** The request's JSON object, read no further than MAX_BODY_BYTES. */
async function jsonBody(request: Request): Promise<Record<string, unknown>> {
  const type = (request.headers.get("Content-Type") ?? "").split(";")[0]?.trim().toLowerCase();
  if (type !== "application/json") throw new Refusal(415, "unsupported_media_type", "Send application/json.");
  const tooLarge = (): Refusal => new Refusal(413, "request_too_large", "The request is too large.");
  if (Number(request.headers.get("Content-Length") ?? 0) > MAX_BODY_BYTES) throw tooLarge();
  const decoder = new TextDecoder();
  let body = "";
  let size = 0;
  const reader = request.body?.getReader();
  while (reader !== undefined) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      throw tooLarge();
    }
    body += decoder.decode(value, { stream: true });
  }
  body += decoder.decode();
  if (!isJsonObject(body)) throw new Refusal(400, "invalid_request", "The body must be a JSON object.");
  return JSON.parse(body) as Record<string, unknown>;
}

/** A code or token the request must carry: visible ASCII. Never quoted back. */
function credential(body: Record<string, unknown>, name: string): string {
  const value = body[name];
  if (typeof value !== "string" || !/^[\x21-\x7e]{1,8192}$/.test(value)) {
    throw new Refusal(400, "invalid_request", `${name} is missing or not valid.`);
  }
  return value;
}
