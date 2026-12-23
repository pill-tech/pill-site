import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { forgetEndpoints } from "../src/intuit.ts";
import { type Env, handle, MAX_BODY_BYTES } from "../src/worker.ts";
import { DISCOVERY, ENV, get, intuit, LOOPBACK, post, stateFor } from "./fixtures.ts";

beforeEach(forgetEndpoints);

const CODE = "AB11-the-code";
const TOKENS = { token_type: "bearer", access_token: "new-access", refresh_token: "rotated-refresh", expires_in: 3600, x_refresh_token_expires_in: 8726400 };
const BASIC = `Basic ${Buffer.from("prod-id:prod-secret").toString("base64")}`;
const SANDBOX_BASIC = `Basic ${Buffer.from("sandbox-id:sandbox-secret").toString("base64")}`;

const tokens = (): Response => Response.json(TOKENS, { headers: { intuit_tid: "1-abc-def", "Set-Cookie": "a=b", Server: "x" } });
const refusal = (): Response => Response.json({ error: "invalid_grant" }, { status: 400, headers: { intuit_tid: "1-bad" } });
const unused = () => intuit(() => assert.fail("Intuit was called"));

function safe(response: Response): void {
  assert.equal(response.headers.get("Cache-Control"), "no-store, no-cache, must-revalidate");
  assert.equal(response.headers.get("Pragma"), "no-cache");
  assert.equal(response.headers.get("Referrer-Policy"), "no-referrer");
  assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(response.headers.get("Content-Security-Policy"), "default-src 'none'; frame-ancestors 'none'");
  assert.equal(response.headers.get("Strict-Transport-Security"), "max-age=31536000; includeSubDomains");
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), null);
  assert.equal(response.headers.get("Set-Cookie"), null);
}

async function errorOf(response: Response, status: number, code: string): Promise<string> {
  assert.equal(response.status, status);
  safe(response);
  const raw = await response.text();
  assert.equal((JSON.parse(raw) as { error: string }).error, code);
  return raw;
}

const callback = (params: Record<string, string>): Request => get(`/intuit/callback?${new URLSearchParams(params)}`);

// ---- /health and /intuit/client

test("/health", async () => {
  const response = await handle(get("/health"), {}, unused().deps);
  assert.equal(response.status, 200);
  safe(response);
  assert.deepEqual(await response.json(), { ok: true, service: "pill-oauth-broker", providers: ["intuit"] });
});

test("/intuit/client: the public half for each environment, never a secret", async () => {
  for (const [query, env, id] of [["", "production", "prod-id"], ["?env=production", "production", "prod-id"], ["?env=sandbox", "sandbox", "sandbox-id"]] as const) {
    const response = await handle(get(`/intuit/client${query}`), ENV, unused().deps);
    assert.equal(response.status, 200);
    safe(response);
    const raw = await response.text();
    assert.doesNotMatch(raw, /secret/);
    assert.deepEqual(JSON.parse(raw), {
      client_id: id,
      redirect_uri: "https://oauth.pill.dev/intuit/callback",
      discovery_url: `https://developer.api.intuit.com/.well-known/${env === "sandbox" ? "openid_sandbox_configuration" : "openid_configuration"}`,
      scopes: ["com.intuit.quickbooks.accounting"],
      env,
    });
  }
});

test("/intuit/client: 503 unless both secrets are set, 400 for another environment", async () => {
  await errorOf(await handle(get("/intuit/client"), {}, unused().deps), 503, "not_configured");
  await errorOf(await handle(get("/intuit/client"), { INTUIT_CLIENT_ID: "x" }, unused().deps), 503, "not_configured");
  await errorOf(await handle(get("/intuit/client"), { INTUIT_CLIENT_ID: "x", INTUIT_CLIENT_SECRET: " " }, unused().deps), 503, "not_configured");
  const production: Env = { INTUIT_CLIENT_ID: "x", INTUIT_CLIENT_SECRET: "y" };
  await errorOf(await handle(get("/intuit/client?env=sandbox"), production, unused().deps), 503, "not_configured");
  await errorOf(await handle(get("/intuit/client?env=staging"), ENV, unused().deps), 400, "invalid_request");
});

// ---- /intuit/callback

test("/intuit/callback: an empty 302 to the Hub with only the allowlisted parameters", async () => {
  const state = stateFor(LOOPBACK);
  const response = await handle(callback({ code: CODE, state, realmId: "9130357", utm_source: "x", next: "https://evil.com" }), ENV, unused().deps);
  assert.equal(response.status, 302);
  safe(response);
  assert.equal(response.body, null);
  assert.equal(await response.text(), "");
  assert.equal(response.headers.get("Location"), `${LOOPBACK}?code=${CODE}&state=${state}&realmId=9130357`);
});

test("/intuit/callback: a refused consent goes back too", async () => {
  const state = stateFor("http://127.0.0.1:51180/");
  const response = await handle(callback({ error: "access_denied", error_description: "The user said no & left", state }), ENV, unused().deps);
  assert.equal(response.status, 302);
  assert.equal(
    response.headers.get("Location"),
    `http://127.0.0.1:51180/?state=${state}&error=access_denied&error_description=The%20user%20said%20no%20%26%20left`,
  );
});

test("/intuit/callback: a value cannot add a parameter, a fragment or a header", async () => {
  const response = await handle(callback({ code: "a&state=x#y\r\nSet-Cookie: z=1", state: stateFor(LOOPBACK) }), ENV, unused().deps);
  assert.equal(response.status, 302);
  safe(response);
  const to = new URL(response.headers.get("Location") ?? "");
  assert.equal(to.origin + to.pathname, LOOPBACK);
  assert.equal(to.hash, "");
  assert.deepEqual([...to.searchParams.keys()], ["code", "state"]);
});

test("/intuit/callback: 400 in plain text, never the code, for anything else", async () => {
  const state = stateFor(LOOPBACK);
  const bad: Request[] = [
    callback({ code: CODE }),
    callback({ code: CODE, state: "" }),
    callback({ code: CODE, state: "plain-state" }),
    callback({ code: CODE, state: stateFor("https://evil.com/oauth/remote-mcp/callback") }),
    callback({ code: CODE, state: stateFor("https://attacker.tail99999.ts.net/oauth/remote-mcp/callback") }),
    callback({ code: CODE, state: stateFor("https://app.pill.link/oauth/remote-mcp/callback") }),
    callback({ code: CODE, state: stateFor("https://hub-1.pill.link/oauth/remote-mcp/callback") }),
    callback({ code: CODE, state: stateFor("http://127.0.0.1:0/callback") }),
    callback({ code: CODE, state: stateFor(LOOPBACK, " ".repeat(16)) }),
    callback({ code: CODE, state: stateFor("http://127.0.0.1@evil.com/callback") }),
    callback({ code: CODE, state: stateFor("javascript:alert(1)") }),
    callback({ code: CODE, state: stateFor("http://127.0.0.1:7777/callback/../evil") }),
    callback({ code: CODE, state: stateFor(LOOPBACK, "short") }),
    callback({ state }),
    get(`/intuit/callback?code=${CODE}&code=other&state=${state}`),
    get(`/intuit/callback?code=${CODE}&state=${state}&state=${stateFor("http://localhost:1/callback")}`),
  ];
  for (const request of bad) {
    const response = await handle(request, ENV, unused().deps);
    assert.equal(response.status, 400, request.url);
    safe(response);
    assert.equal(response.headers.get("Location"), null);
    assert.match(response.headers.get("Content-Type") ?? "", /^text\/plain/);
    const body = await response.text();
    assert.ok(!body.includes(CODE) && !body.includes("evil"), body);
  }
});

test("/intuit/callback: each value has a longest length", async () => {
  const state = stateFor(LOOPBACK);
  const longest = { code: 2048, realmId: 128, error: 256, error_description: 512 };
  for (const [name, length] of Object.entries(longest)) {
    const send = (value: string): Promise<Response> => handle(callback({ code: CODE, state, [name]: value }), ENV, unused().deps);
    assert.equal((await send("x".repeat(length))).status, 302, name);
    const over = await send("x".repeat(length + 1));
    assert.equal(over.status, 400, name);
    assert.equal(over.headers.get("Location"), null);
  }
  const huge = "pill1." + Buffer.from(JSON.stringify({ n: "nonce-0123456789abcdef", r: LOOPBACK, pad: "x".repeat(2048) })).toString("base64url");
  assert.equal((await handle(callback({ code: CODE, state: huge }), ENV, unused().deps)).status, 400);
});

// ---- /intuit/token

test("/intuit/token: discovery, Basic auth and a form post; the answer and intuit_tid come back", async () => {
  const { deps, calls } = intuit(tokens);
  const response = await handle(post("/intuit/token", { code: CODE, redirect_uri: "https://oauth.pill.dev/intuit/callback" }), ENV, deps);
  assert.equal(response.status, 200);
  safe(response);
  assert.equal(response.headers.get("intuit_tid"), "1-abc-def");
  assert.equal(response.headers.get("X-Intuit-Tid"), "1-abc-def");
  assert.equal(response.headers.get("Server"), null);
  assert.deepEqual(await response.json(), TOKENS);

  assert.deepEqual(calls.map((c) => c.url), ["https://developer.api.intuit.com/.well-known/openid_configuration", DISCOVERY.token_endpoint]);
  assert.equal(new Headers(calls[0]?.init.headers).get("Authorization"), null);
  const init = calls[1]?.init ?? {};
  const headers = new Headers(init.headers);
  assert.equal(init.method, "POST");
  assert.equal(init.redirect, "manual");
  assert.ok(init.signal instanceof AbortSignal);
  assert.equal(headers.get("Authorization"), BASIC);
  assert.equal(headers.get("Content-Type"), "application/x-www-form-urlencoded");
  assert.deepEqual(Object.fromEntries(new URLSearchParams(String(init.body))), {
    grant_type: "authorization_code",
    code: CODE,
    redirect_uri: "https://oauth.pill.dev/intuit/callback",
  });
});

test("/intuit/token: redirect_uri may be left out, and env=sandbox signs in with the sandbox client", async () => {
  const { deps, calls } = intuit(tokens);
  assert.equal((await handle(post("/intuit/token", { code: CODE, env: "sandbox" }), ENV, deps)).status, 200);
  assert.equal(new Headers(calls[1]?.init.headers).get("Authorization"), SANDBOX_BASIC);
  assert.equal(new URLSearchParams(String(calls[1]?.init.body)).get("redirect_uri"), "https://oauth.pill.dev/intuit/callback");
});

test("/intuit/token: another redirect_uri is refused before Intuit is called", async () => {
  for (const redirect_uri of ["https://evil.com/cb", "https://oauth.pill.dev/intuit/callback/", "", 7]) {
    const raw = await errorOf(await handle(post("/intuit/token", { code: CODE, redirect_uri }), ENV, unused().deps), 400, "invalid_request");
    assert.ok(!raw.includes(CODE) && !raw.includes("evil"));
  }
});

test("bodies that are missing, malformed, oversized or not JSON are refused, never quoted", async () => {
  const { deps } = unused();
  for (const [path, name] of [["/intuit/token", "code"], ["/intuit/refresh", "refresh_token"], ["/intuit/revoke", "token"]] as const) {
    for (const body of ["", "{", "null", "[]", '"x"', {}, { [name]: "" }, { [name]: 5 }, { [name]: "has space" }, { [name]: "line\nbreak" }, { [name]: "x".repeat(8193) }]) {
      await errorOf(await handle(post(path, body), ENV, deps), 400, "invalid_request");
    }
    await errorOf(await handle(post(path, { [name]: "SENTINEL", env: "staging" }), ENV, deps), 400, "invalid_request").then((raw) => assert.doesNotMatch(raw, /SENTINEL/));
    await errorOf(await handle(post(path, { [name]: "SENTINEL" }), {}, deps), 503, "not_configured").then((raw) => assert.doesNotMatch(raw, /SENTINEL/));
    for (const type of ["text/plain", "application/x-www-form-urlencoded", "application/jsonp", ""]) {
      await errorOf(await handle(post(path, { [name]: "x" }, { "Content-Type": type }), ENV, deps), 415, "unsupported_media_type");
    }
    await errorOf(await handle(post(path, { [name]: "x", pad: "y".repeat(MAX_BODY_BYTES) }), ENV, deps), 413, "request_too_large");
    await errorOf(await handle(post(path, { [name]: "x" }, { "Content-Length": String(MAX_BODY_BYTES + 1) }), ENV, deps), 413, "request_too_large");
  }
});

test("a JSON content type with a charset is taken", async () => {
  for (const type of ["Application/JSON; charset=utf-8", 'application/json;charset="UTF-8"', "application/json; charset=utf8", "application/json; profile=x"]) {
    assert.equal((await handle(post("/intuit/token", { code: CODE }, { "Content-Type": type }), ENV, intuit(tokens).deps)).status, 200, type);
  }
});

test("another charset is 415, and bytes that are not UTF-8 are 400", async () => {
  for (const charset of ["iso-8859-1", "utf-16", "utf-7", '"utf-8', "", "utf-8; charset=utf-16"]) {
    await errorOf(await handle(post("/intuit/token", { code: CODE }, { "Content-Type": `application/json; charset=${charset}` }), ENV, unused().deps), 415, "unsupported_media_type");
  }
  const bytes = (...tail: number[]) => new Uint8Array([...Buffer.from('{"code":"x","pad":"'), ...tail]);
  for (const body of [bytes(0xff, 0x22, 0x7d), bytes(0xc3)]) {
    const request = new Request("https://oauth.pill.dev/intuit/token", { method: "POST", headers: { "Content-Type": "application/json" }, body });
    await errorOf(await handle(request, ENV, unused().deps), 400, "invalid_request");
  }
});

// ---- discovery

test("discovery is kept an hour, then read again", async () => {
  const { deps, calls, advance } = intuit(tokens);
  const discoveries = (): number => calls.filter((c) => c.url.endsWith("openid_configuration")).length;
  const send = (): Promise<Response> => handle(post("/intuit/token", { code: CODE }), ENV, deps);
  await send();
  advance(60 * 60 * 1000 - 1);
  await send();
  assert.equal(discoveries(), 1);
  advance(1);
  await send();
  assert.equal(discoveries(), 2);
});

test("each environment reads and keeps its own discovery document", async () => {
  const PRODUCTION = "https://developer.api.intuit.com/.well-known/openid_configuration";
  const SANDBOX = "https://developer.api.intuit.com/.well-known/openid_sandbox_configuration";
  const { deps, calls } = intuit(tokens, (url) =>
    Response.json(url === SANDBOX ? { ...DISCOVERY, token_endpoint: "https://sandbox.platform.intuit.com/token" } : DISCOVERY),
  );
  for (const env of ["production", "sandbox", "production", "sandbox"]) await handle(post("/intuit/token", { code: CODE, env }), ENV, deps);
  assert.deepEqual(calls.map((c) => c.url), [
    PRODUCTION,
    DISCOVERY.token_endpoint,
    SANDBOX,
    "https://sandbox.platform.intuit.com/token",
    DISCOVERY.token_endpoint,
    "https://sandbox.platform.intuit.com/token",
  ]);
});

test("when discovery fails after its hour, the last checked endpoints are used, and it is retried a minute later", async () => {
  const broken = [() => new Response("no", { status: 503 }), () => Response.json({ ...DISCOVERY, token_endpoint: "https://evil.com/token" })];
  for (const failure of broken) {
    forgetEndpoints();
    let down = false;
    const { deps, calls, advance } = intuit(tokens, () => (down ? failure() : Response.json(DISCOVERY)));
    const discoveries = (): number => calls.filter((c) => c.url.includes("/.well-known/")).length;
    const send = (env = "production"): Promise<Response> => handle(post("/intuit/token", { code: CODE, env }), ENV, deps);
    await send();
    down = true;
    advance(60 * 60 * 1000);
    assert.equal((await send()).status, 200);
    assert.equal((await send()).status, 200);
    assert.equal(discoveries(), 2, "not tried again on every call");
    assert.ok(calls.every((c) => !c.url.includes("evil")));
    assert.equal((await send("sandbox")).status, 502, "the other environment has nothing to fall back on");
    advance(60 * 1000);
    down = false;
    assert.equal((await send()).status, 200);
    assert.equal(discoveries(), 4);
    advance(60 * 60 * 1000 - 1);
    await send();
    assert.equal(discoveries(), 4, "kept for a full hour again");
  }
});

test("answers that are not read are let go", async () => {
  const cancelled: string[] = [];
  const body = (name: string): ReadableStream => new ReadableStream({ cancel: () => void cancelled.push(name) });
  await handle(post("/intuit/token", { code: CODE }), ENV, intuit(tokens, () => new Response(body("discovery"), { status: 500 })).deps);
  await handle(post("/intuit/token", { code: CODE }), ENV, intuit(() => new Response(body("redirect"), { status: 307 })).deps);
  await handle(post("/intuit/revoke", { token: "x" }), ENV, intuit(() => new Response(body("revoked"), { status: 200 })).deps);
  assert.deepEqual(cancelled, ["discovery", "redirect", "revoked"]);
});

test("the secret goes only to https addresses on intuit.com", async () => {
  const bad = [
    "http://oauth.platform.intuit.com/token",
    "https://intuit.com.evil.com/token",
    "https://evilintuit.com/token",
    "https://oauth.platform.intuit.com@evil.com/token",
    "https://user:pass@oauth.platform.intuit.com/token",
    "https://oauth.platform.intuit.com:8443/token",
    "not a url",
    undefined,
  ];
  for (const url of bad) {
    for (const field of ["token_endpoint", "revocation_endpoint"]) {
      forgetEndpoints();
      const { deps, calls } = intuit(tokens, () => Response.json({ ...DISCOVERY, [field]: url }));
      await errorOf(await handle(post("/intuit/token", { code: CODE }), ENV, deps), 502, "intuit_unavailable");
      assert.equal(calls.length, 1, String(url));
    }
  }
});

test("a failed discovery is 502 and is not kept", async () => {
  for (const discovery of [() => new Response("no", { status: 500 }), () => new Response("<html>"), () => Response.json(null), () => new Response(null, { status: 302, headers: { Location: "https://evil.com" } })]) {
    forgetEndpoints();
    const { deps } = intuit(tokens, discovery);
    await errorOf(await handle(post("/intuit/token", { code: CODE }), ENV, deps), 502, "intuit_unavailable");
    assert.equal((await handle(post("/intuit/token", { code: CODE }), ENV, intuit(tokens).deps)).status, 200);
  }
});

// ---- Intuit's refusals and failures

test("Intuit's refusal keeps its status, JSON and intuit_tid", async () => {
  const response = await handle(post("/intuit/refresh", { refresh_token: "old" }), ENV, intuit(refusal).deps);
  assert.equal(response.headers.get("intuit_tid"), "1-bad");
  await errorOf(response, 400, "invalid_grant");
});

test("Intuit's Retry-After is passed on; a malformed intuit_tid is not", async () => {
  const busy = (): Response => Response.json({ error: "slow_down" }, { status: 429, headers: { "Retry-After": "30", intuit_tid: "bad tid<script>" } });
  const response = await handle(post("/intuit/refresh", { refresh_token: "old" }), ENV, intuit(busy).deps);
  assert.equal(response.headers.get("Retry-After"), "30");
  assert.equal(response.headers.get("intuit_tid"), null);
  await errorOf(response, 429, "slow_down");
});

test("an answer that is not JSON is never passed on", async () => {
  const page = (status: number) => () => new Response("<html>oops SENTINEL</html>", { status, headers: { intuit_tid: "1-x" } });
  for (const [status, want] of [[200, 502], [401, 401], [503, 503]] as const) {
    const response = await handle(post("/intuit/token", { code: CODE }), ENV, intuit(page(status)).deps);
    assert.equal(response.headers.get("intuit_tid"), "1-x");
    assert.doesNotMatch(await errorOf(response, want, "intuit_error"), /SENTINEL|html/);
  }
});

test("a redirect, a timeout or a broken connection is 502, without the reason", async () => {
  const failures = [
    () => new Response(null, { status: 307, headers: { Location: "https://evil.com" } }),
    () => Promise.reject(new Error(`connect failed for ${CODE} prod-secret`)),
  ];
  for (const failure of failures) {
    const { deps, calls } = intuit(failure);
    const raw = await errorOf(await handle(post("/intuit/token", { code: CODE }), ENV, deps), 502, "intuit_unavailable");
    assert.doesNotMatch(raw, /prod-secret|AB11|evil/);
    assert.equal(calls.filter((c) => c.url === DISCOVERY.token_endpoint).length, 1, "a code is spent once: no retry");
  }
});

test("an unexpected error is a plain 500", async () => {
  const env = new Proxy({} as Env, { get: (_, name) => { if (String(name).endsWith("_LIMITER")) return undefined; throw new Error("prod-secret"); } });
  assert.doesNotMatch(await errorOf(await handle(get("/intuit/client"), env, unused().deps), 500, "server_error"), /prod-secret/);
});

// ---- /intuit/refresh and /intuit/revoke

test("/intuit/refresh: the rotated refresh token comes back", async () => {
  const { deps, calls } = intuit(tokens);
  const response = await handle(post("/intuit/refresh", { refresh_token: "old-refresh" }), ENV, deps);
  assert.equal(response.status, 200);
  safe(response);
  assert.equal(response.headers.get("intuit_tid"), "1-abc-def");
  assert.equal(((await response.json()) as typeof TOKENS).refresh_token, "rotated-refresh");
  assert.equal(calls[1]?.url, DISCOVERY.token_endpoint);
  assert.equal(new Headers(calls[1]?.init.headers).get("Authorization"), BASIC);
  assert.deepEqual(Object.fromEntries(new URLSearchParams(String(calls[1]?.init.body))), { grant_type: "refresh_token", refresh_token: "old-refresh" });
});

test("/intuit/revoke: a JSON post with Basic auth; an empty 200 is revoked", async () => {
  const { deps, calls } = intuit(() => new Response(null, { status: 200, headers: { intuit_tid: "1-gone" } }));
  const response = await handle(post("/intuit/revoke", { token: "old-refresh", env: "sandbox" }), ENV, deps);
  assert.equal(response.status, 200);
  safe(response);
  assert.equal(response.headers.get("intuit_tid"), "1-gone");
  assert.deepEqual(await response.json(), { revoked: true });
  assert.equal(calls[1]?.url, DISCOVERY.revocation_endpoint);
  const headers = new Headers(calls[1]?.init.headers);
  assert.equal(headers.get("Authorization"), SANDBOX_BASIC);
  assert.equal(headers.get("Content-Type"), "application/json");
  assert.deepEqual(JSON.parse(String(calls[1]?.init.body)), { token: "old-refresh" });
});

test("/intuit/revoke: a refusal is not reported as revoked", async () => {
  await errorOf(await handle(post("/intuit/revoke", { token: "x" }), ENV, intuit(refusal).deps), 400, "invalid_grant");
  await errorOf(await handle(post("/intuit/revoke", { token: "x" }), ENV, intuit(() => new Response(null, { status: 400 })).deps), 400, "intuit_error");
});

// ---- methods, paths and the rate limit

test("another method is 405 with Allow; another path is 404", async () => {
  const paths = { "/health": "GET", "/intuit/client": "GET", "/intuit/callback": "GET", "/intuit/token": "POST", "/intuit/refresh": "POST", "/intuit/revoke": "POST" };
  for (const [path, allow] of Object.entries(paths)) {
    for (const method of ["GET", "POST", "PUT", "DELETE", "OPTIONS", "HEAD"].filter((m) => m !== allow)) {
      const response = await handle(new Request(`https://oauth.pill.dev${path}`, { method }), ENV, unused().deps);
      assert.equal(response.status, 405, `${method} ${path}`);
      assert.equal(response.headers.get("Allow"), allow);
      safe(response);
    }
  }
  for (const path of ["/", "/intuit", "/intuit/token/", "/INTUIT/token", "/constructor", "/__proto__"]) {
    await errorOf(await handle(get(path), ENV, unused().deps), 404, "not_found");
  }
});

const from = { "CF-Connecting-IP": "2001:db8:1:2:3:4:5:6" };
const gets = (): Request[] => [get("/intuit/client", from), get(`/intuit/callback?code=${CODE}&state=${stateFor(LOOPBACK)}`, from)];
const posts = (): Request[] => [post("/intuit/token", { code: CODE }, from), post("/intuit/refresh", { refresh_token: "x" }, from), post("/intuit/revoke", { token: "x" }, from)];

test("each limiter covers its own routes, keyed by the client's network", async () => {
  for (const [name, limited, free] of [["OAUTH_LIMITER", gets, posts], ["OAUTH_TOKEN_LIMITER", posts, gets]] as const) {
    const keys: string[] = [];
    const env: Env = { ...ENV, [name]: { limit: async ({ key }: { key: string }) => (keys.push(key), { success: false }) } };
    for (const request of limited()) {
      const response = await handle(request, env, unused().deps);
      assert.equal(response.headers.get("Retry-After"), "60");
      assert.equal(response.headers.get("Location"), null);
      assert.ok(!(await errorOf(response, 429, "rate_limited")).includes(CODE));
    }
    assert.deepEqual(keys, limited().map(() => "2001:db8:1:2::/64"));
    for (const request of [...free(), get("/health", from)]) {
      assert.ok((await handle(request, env, intuit(tokens).deps)).status < 400, `${name} ${request.url}`);
    }
    assert.equal(keys.length, limited().length);
  }
});

test("a limiter that fails refuses, before Intuit is called", async () => {
  const down = { limit: () => Promise.reject(new Error("SENTINEL")) };
  const env: Env = { ...ENV, OAUTH_LIMITER: down, OAUTH_TOKEN_LIMITER: down };
  for (const request of [...gets(), ...posts()]) {
    const response = await handle(request, env, unused().deps);
    assert.equal(response.headers.get("Retry-After"), "60");
    assert.doesNotMatch(await errorOf(response, 503, "unavailable"), /SENTINEL/);
  }
  assert.equal((await handle(get("/health"), env, unused().deps)).status, 200);
});

test("plain http is refused, except on this machine, which gets no HSTS", async () => {
  for (const path of ["/health", `/intuit/callback?code=${CODE}&state=${stateFor(LOOPBACK)}`]) {
    const response = await handle(new Request(`http://oauth.pill.dev${path}`), ENV, unused().deps);
    assert.equal(response.status, 400);
    assert.equal(response.headers.get("Location"), null);
    assert.equal(((await response.json()) as { error: string }).error, "https_required");
  }
  for (const host of ["localhost:8787", "127.0.0.1:8787", "[::1]:8787"]) {
    const response = await handle(new Request(`http://${host}/health`), ENV, unused().deps);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Strict-Transport-Security"), null);
  }
});
