// The broker's requests and answers. It never logs: no console call, no request log
// (wrangler.toml). No answer repeats a code, a token or a secret it was sent, except
// Intuit's own token answer, which goes back to the Hub that asked for it.

import { clientAddress } from "./client.ts";
import {
  type Client,
  clientFor,
  type Deps,
  discard,
  DISCOVERY_URLS,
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
  /** The browser's and the Hub's GETs. */
  OAUTH_LIMITER?: RateLimit;
  /** The POSTs that use the client secret: a tighter allowance of their own. */
  OAUTH_TOKEN_LIMITER?: RateLimit;
}

export const MAX_BODY_BYTES = 16 * 1024;

const SECURITY_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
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

type Limiter = "OAUTH_LIMITER" | "OAUTH_TOKEN_LIMITER";
type Handler = (request: Request, env: Env, deps: Deps) => Response | Promise<Response>;

const ROUTES: Record<string, { method: "GET" | "POST"; limiter?: Limiter; handler: Handler }> = {
  "/health": { method: "GET", handler: () => json(200, { ok: true, service: "pill-oauth-broker", providers: ["intuit"] }) },
  "/intuit/client": { method: "GET", limiter: "OAUTH_LIMITER", handler: publicClient },
  "/intuit/callback": { method: "GET", limiter: "OAUTH_LIMITER", handler: callback },
  "/intuit/token": { method: "POST", limiter: "OAUTH_TOKEN_LIMITER", handler: token },
  "/intuit/refresh": { method: "POST", limiter: "OAUTH_TOKEN_LIMITER", handler: refresh },
  "/intuit/revoke": { method: "POST", limiter: "OAUTH_TOKEN_LIMITER", handler: revoke },
};

const DEPS: Deps = { fetch: (url, init) => fetch(url, init), now: () => Date.now() };

/** Where plain http is allowed: `wrangler dev` on this machine. */
const LOCAL = ["localhost", "127.0.0.1", "[::1]"];

export async function handle(request: Request, env: Env, deps: Deps = DEPS): Promise<Response> {
  const response = await answer(request, env, deps);
  if (new URL(request.url).protocol === "https:") {
    response.headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  return response;
}

async function answer(request: Request, env: Env, deps: Deps): Promise<Response> {
  try {
    const { protocol, hostname, pathname } = new URL(request.url);
    if (protocol !== "https:" && !LOCAL.includes(hostname)) throw new Refusal(400, "https_required", "Use https.");
    const route = Object.hasOwn(ROUTES, pathname) ? ROUTES[pathname] : undefined;
    if (route === undefined) throw new Refusal(404, "not_found", "There is nothing at this address.");
    if (request.method !== route.method) {
      throw new Refusal(405, "method_not_allowed", `Use ${route.method}.`, { Allow: route.method });
    }
    await limit(request, route.limiter === undefined ? undefined : env[route.limiter]);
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

/** Refuses a client over its allowance. No binding (unit tests): no limit. One that fails refuses. */
async function limit(request: Request, limiter: RateLimit | undefined): Promise<void> {
  if (limiter === undefined) return;
  let success: boolean;
  try {
    ({ success } = await limiter.limit({ key: clientAddress(request) }));
  } catch {
    throw new Refusal(503, "unavailable", "Not available right now. Try again in a minute.", { "Retry-After": "60" });
  }
  if (!success) throw new Refusal(429, "rate_limited", "Too many requests. Try again in a minute.", { "Retry-After": "60" });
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
  return json(200, { client_id: id, redirect_uri: REDIRECT_URI, discovery_url: DISCOVERY_URLS[environment], scopes: SCOPES, env: environment });
}

/** Everything Intuit sends back that a Hub needs, each with its longest value; anything else is dropped. */
const FORWARDED = { code: 2048, state: 2048, realmId: 128, error: 256, error_description: 512 };

/**
 * Intuit's browser redirect: checked, then sent on with an empty 302. No page is drawn,
 * so the code is never in a document, a Referer or a cache.
 */
function callback(request: Request): Response {
  const query = new URL(request.url).searchParams;
  const refused = (): Response => text(400, "This sign-in link is not valid. Go back to Pill and connect QuickBooks again.");
  const forwarded: string[] = [];
  for (const [name, longest] of Object.entries(FORWARDED)) {
    const [value, ...more] = query.getAll(name);
    if (value === undefined) continue;
    if (more.length > 0 || value.length > longest) return refused();
    forwarded.push(`${name}=${encodeURIComponent(value)}`);
  }
  const to = returnUrlOf(query.get("state") ?? "");
  if (to === null || (!query.get("code") && !query.get("error"))) return refused();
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
  if (response.status !== 200) return relay(response);
  await discard(response);
  return json(200, { revoked: true }, passedOn(response));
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
  if (jsonObject(body) !== null) return rawJson(response.status, body, extra);
  // Not JSON (an error page, an empty body): an error keeps its status, a success is not one.
  return json(
    response.ok ? 502 : response.status,
    { error: "intuit_error", error_description: `Intuit answered ${response.status} without details.` },
    extra,
  );
}

function jsonObject(body: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(body);
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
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
  const [type, ...parameters] = (request.headers.get("Content-Type") ?? "").toLowerCase().split(";").map((part) => part.trim());
  const charsets = parameters.filter((parameter) => /^charset\s*=/.test(parameter));
  if (type !== "application/json" || !charsets.every((charset) => /^charset\s*=\s*("?)utf-?8\1$/.test(charset))) throw new Refusal(415, "unsupported_media_type", "Send application/json in UTF-8.");
  const tooLarge = (): Refusal => new Refusal(413, "request_too_large", "The request is too large.");
  if (Number(request.headers.get("Content-Length") ?? 0) > MAX_BODY_BYTES) throw tooLarge();
  const invalid = (): Refusal => new Refusal(400, "invalid_request", "The body must be a JSON object.");
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });
  const decode = (chunk?: Uint8Array): string => {
    try {
      return chunk === undefined ? decoder.decode() : decoder.decode(chunk, { stream: true });
    } catch {
      throw invalid();
    }
  };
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
    body += decode(value);
  }
  const parsed = jsonObject(body + decode());
  if (parsed === null) throw invalid();
  return parsed;
}

/** A code or token the request must carry: visible ASCII. Never quoted back. */
function credential(body: Record<string, unknown>, name: string): string {
  const value = body[name];
  if (typeof value !== "string" || !/^[\x21-\x7e]{1,8192}$/.test(value)) {
    throw new Refusal(400, "invalid_request", `${name} is missing or not valid.`);
  }
  return value;
}
