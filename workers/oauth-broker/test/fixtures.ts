import type { Deps } from "../src/intuit.ts";
import type { Env } from "../src/worker.ts";

export const NONCE = "nonce-0123456789abcdef";
export const LOOPBACK = "http://127.0.0.1:7777/oauth/remote-mcp/callback";

export const stateFor = (r: unknown, n: unknown = NONCE): string => "pill1." + Buffer.from(JSON.stringify({ n, r })).toString("base64url");

export const ENV: Env = {
  INTUIT_CLIENT_ID: "prod-id",
  INTUIT_CLIENT_SECRET: "prod-secret",
  INTUIT_SANDBOX_CLIENT_ID: "sandbox-id",
  INTUIT_SANDBOX_CLIENT_SECRET: "sandbox-secret",
};

export const DISCOVERY = {
  issuer: "https://oauth.platform.intuit.com/op/v1",
  authorization_endpoint: "https://appcenter.intuit.com/connect/oauth2",
  token_endpoint: "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer",
  revocation_endpoint: "https://developer.api.intuit.com/v2/oauth2/tokens/revoke",
};

export interface Call {
  url: string;
  init: RequestInit;
}

/** A stand-in for Intuit: serves `discovery`, answers every other call with `answer`, keeps each call. */
export function intuit(answer: () => Response | Promise<Response>, discovery: () => Response = () => Response.json(DISCOVERY)) {
  const calls: Call[] = [];
  let time = 1_800_000_000_000;
  const deps: Deps = {
    now: () => time,
    fetch: async (url, init) => {
      calls.push({ url, init });
      return url.endsWith("/.well-known/openid_configuration") ? discovery() : answer();
    },
  };
  return { deps, calls, advance: (ms: number) => void (time += ms) };
}

export const post = (path: string, body: unknown, headers: Record<string, string> = {}): Request =>
  new Request(`https://oauth.pill.dev${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

export const get = (path: string, headers: Record<string, string> = {}): Request => new Request(`https://oauth.pill.dev${path}`, { headers });
