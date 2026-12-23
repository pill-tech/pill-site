// Intuit's side: which client an environment signs in with, where Intuit's endpoints are
// (its OpenID discovery document) and the three calls made there with the client secret.

export type Environment = "production" | "sandbox";

export interface IntuitSecrets {
  INTUIT_CLIENT_ID?: string;
  INTUIT_CLIENT_SECRET?: string;
  INTUIT_SANDBOX_CLIENT_ID?: string;
  INTUIT_SANDBOX_CLIENT_SECRET?: string;
}

export interface Client {
  id: string;
  secret: string;
}

/** What the Worker takes from its surroundings, so a test can stand in for them. */
export interface Deps {
  fetch(url: string, init: RequestInit): Promise<Response>;
  now(): number;
}

export const REDIRECT_URI = "https://oauth.pill.dev/intuit/callback";
export const DISCOVERY_URL = "https://developer.api.intuit.com/.well-known/openid_configuration";
export const SCOPES = ["com.intuit.quickbooks.accounting"];

const DISCOVERY_TTL_MS = 60 * 60 * 1000;
const TIMEOUT_MS = 15_000;

/** The environment's client, or null unless both of its secrets are set. */
export function clientFor(env: IntuitSecrets, environment: Environment): Client | null {
  const [id, secret] =
    environment === "sandbox"
      ? [env.INTUIT_SANDBOX_CLIENT_ID, env.INTUIT_SANDBOX_CLIENT_SECRET]
      : [env.INTUIT_CLIENT_ID, env.INTUIT_CLIENT_SECRET];
  const client = { id: id?.trim() ?? "", secret: secret?.trim() ?? "" };
  return client.id !== "" && client.secret !== "" ? client : null;
}

/** Intuit could not be reached, or answered with something that is not an answer. */
export class IntuitUnavailable extends Error {}

interface Endpoints {
  token: string;
  revocation: string;
}

let cached: { endpoints: Endpoints; until: number } | null = null;

/** Forget the discovery document this isolate holds (tests). */
export function forgetEndpoints(): void {
  cached = null;
}

/** An https address on intuit.com itself or under it: the client secret is sent nowhere else. */
function intuitUrl(value: unknown): string {
  if (typeof value === "string") {
    try {
      const url = new URL(value);
      const ours = url.hostname === "intuit.com" || url.hostname.endsWith(".intuit.com");
      if (url.protocol === "https:" && url.port === "" && url.username === "" && url.password === "" && ours) return url.href;
    } catch {
      // Not an address: refused below.
    }
  }
  throw new IntuitUnavailable();
}

/** Every call to Intuit: bounded in time, and never following a redirect with the secret on it. */
async function call(deps: Deps, url: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await deps.fetch(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new IntuitUnavailable();
  }
  if (response.status < 200 || (response.status >= 300 && response.status < 400)) throw new IntuitUnavailable();
  return response;
}

async function endpoints(deps: Deps): Promise<Endpoints> {
  if (cached !== null && deps.now() < cached.until) return cached.endpoints;
  const response = await call(deps, DISCOVERY_URL, { headers: { Accept: "application/json" } });
  if (response.status !== 200) throw new IntuitUnavailable();
  let doc: { token_endpoint?: unknown; revocation_endpoint?: unknown } | null;
  try {
    doc = await response.json();
  } catch {
    throw new IntuitUnavailable();
  }
  const found = { token: intuitUrl(doc?.token_endpoint), revocation: intuitUrl(doc?.revocation_endpoint) };
  cached = { endpoints: found, until: deps.now() + DISCOVERY_TTL_MS };
  return found;
}

const basic = (client: Client): string => `Basic ${btoa(`${client.id}:${client.secret}`)}`;

/** A token request (authorization_code or refresh_token): form-encoded, Basic auth. */
export async function requestTokens(deps: Deps, client: Client, form: Record<string, string>): Promise<Response> {
  const { token } = await endpoints(deps);
  return call(deps, token, {
    method: "POST",
    headers: {
      Accept: "application/json",
      Authorization: basic(client),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(form).toString(),
  });
}

/** End the grant a refresh or access token belongs to. */
export async function revokeToken(deps: Deps, client: Client, token: string): Promise<Response> {
  const { revocation } = await endpoints(deps);
  return call(deps, revocation, {
    method: "POST",
    headers: { Accept: "application/json", Authorization: basic(client), "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
  });
}
