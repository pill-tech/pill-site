// POST /a/send-link: the email address checks, the limits, Resend, and the row (no PII).

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  cleanSource,
  DEFAULT_FROM,
  deliver,
  DOWNLOAD_URL,
  type Fetch,
  fromAddress,
  HTML,
  recipientKey,
  SUBJECT,
  TEXT,
  validEmail,
} from "../src/email.ts";
import type { DataPoint } from "../src/schema.ts";
import { type Ctx, type Env, handle, type RateLimit } from "../src/worker.ts";
import { UA } from "./fixtures.ts";

const NOW = new Date("2026-12-12T09:00:00Z");
const SALT = "test-salt-0123456789-abcdefghijklmnop";
const KEY = "re_test_SECRETKEY_0123456789";
const EMAIL = "Ada.Lovelace+pill@Example.co.uk";

interface Sent {
  url: string;
  init: RequestInit;
  body: Record<string, unknown>;
}

function resend(status = 200, answer = '{"id":"49a3999c-0ce1-4ea6-ab68-afcd6dc2e794"}') {
  const sent: Sent[] = [];
  const fetchImpl: Fetch = async (url, init) => {
    sent.push({ url, init, body: JSON.parse(String(init.body)) as Record<string, unknown> });
    return new Response(answer, { status, headers: { "Content-Type": "application/json" } });
  };
  return { sent, fetchImpl };
}

function harness(extra: Partial<Env> = {}, fetchImpl: Fetch = resend().fetchImpl) {
  const points: DataPoint[] = [];
  const pending: Promise<unknown>[] = [];
  const env: Env = {
    SITE_ANALYTICS: { writeDataPoint: (p) => void points.push(p) },
    ANALYTICS_SALT: SALT,
    RESEND_API_KEY: KEY,
    ...extra,
  };
  const ctx: Ctx = { waitUntil: (p) => void pending.push(p) };
  const run = async (request: Request) => {
    const response = await handle(request, env, ctx, NOW, fetchImpl);
    await Promise.all(pending);
    return response;
  };
  return { points, run };
}

const send = (body: unknown, headers: Record<string, string> = {}, method = "POST"): Request => {
  const r = new Request("https://pill.dev/a/send-link", {
    method,
    body: method === "GET" || method === "HEAD" ? null : typeof body === "string" ? body : JSON.stringify(body),
    headers: {
      Origin: "https://pill.dev",
      "User-Agent": UA.iphone,
      "CF-Connecting-IP": "198.51.100.77",
      "Content-Type": "application/json",
      ...headers,
    },
  });
  Object.defineProperty(r, "cf", { value: { country: "AE" } });
  return r;
};

async function expectError(r: Response, status: number, error: string) {
  assert.equal(r.status, status);
  assert.match(r.headers.get("content-type") ?? "", /^application\/json/);
  assert.equal(r.headers.get("cache-control"), "no-store");
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(await r.json(), { ok: false, error });
}

function limiter(allow: (key: string, n: number) => boolean, fail = false) {
  const keys: string[] = [];
  const counts = new Map<string, number>();
  const binding: RateLimit = {
    limit: async ({ key }) => {
      keys.push(key);
      if (fail) throw new Error("limiter down");
      const n = (counts.get(key) ?? 0) + 1;
      counts.set(key, n);
      return { success: allow(key, n) };
    },
  };
  return { binding, keys };
}

// ---- unit ----

test("validEmail: pragmatic, ASCII, no header injection", () => {
  for (const ok of ["a@b.co", "  ada@example.com  ", "first.last+tag@sub.example.museum", "o'brien@example.ie", "x@xn--p1ai.xn--p1ai", "UPPER@EXAMPLE.COM"]) {
    assert.equal(validEmail(ok), ok.trim(), ok);
  }
  const long = "a".repeat(64);
  assert.equal(validEmail(`${long}@example.com`), `${long}@example.com`);
  for (const bad of [
    undefined,
    null,
    42,
    ["a@b.co"],
    "",
    "   ",
    "plain",
    "@example.com",
    "a@",
    "a@b",
    "a@b.c",
    "a@b.c0m",
    "a@@b.co",
    "a@b@c.co",
    "a b@example.com",
    "a@exa mple.com",
    ".a@example.com",
    "a.@example.com",
    "a..b@example.com",
    "a@-example.com",
    "a@example-.com",
    "a@example..com",
    "a@[127.0.0.1]",
    '"quoted"@example.com',
    "ü@example.com",
    "a@exämple.com",
    `${"a".repeat(65)}@example.com`,
    `a@${"b".repeat(250)}.com`,
    "a@b.co\r\nBcc: victim@example.com",
    "a@b.co\nBcc: victim@example.com",
    "a@b.co\r\n",
    "\r\na@b.co",
    "a@b.co\u0000",
    "a\t@b.co",
    "a@b.co x",
  ]) {
    assert.equal(validEmail(bad), undefined, JSON.stringify(bad));
  }
});

test("cleanSource, fromAddress, recipientKey", async () => {
  assert.equal(cleanSource("hero"), "hero");
  assert.equal(cleanSource("download"), "download");
  for (const v of ["Hero", "footer", "", undefined, 1]) assert.equal(cleanSource(v), "unknown");
  assert.equal(fromAddress({}), DEFAULT_FROM);
  assert.equal(fromAddress({ RESEND_FROM: " \r\n " }), DEFAULT_FROM);
  assert.equal(fromAddress({ RESEND_FROM: "Pill <hi@pill.dev>\r\nBcc: x@y.z" }), "Pill <hi@pill.dev>Bcc: x@y.z");
  const a = await recipientKey("Ada@Example.com", SALT);
  assert.match(a, /^[0-9a-f]{24}$/);
  assert.equal(await recipientKey("ada@example.com", SALT), a);
  assert.notEqual(await recipientKey("ada@example.com", `${SALT}x`), a);
  assert.notEqual(await recipientKey("bob@example.com", SALT), a);
});

test("the message: plain, no tracking, no external resources", () => {
  assert.equal(SUBJECT, "Your Pill download link");
  for (const s of [TEXT, HTML]) {
    assert.ok(s.includes(DOWNLOAD_URL));
    assert.ok(s.includes("Mac or Linux"));
    assert.ok(s.includes("open source"));
    assert.ok(s.includes("Claude, ChatGPT or Gemini"));
    assert.ok(s.includes("If you didn't request this link, you can ignore this email."));
  }
  assert.ok(TEXT.includes("Pill 1.0"));
  assert.ok(!/<img|<script|<link|<iframe|url\(|@import|src=/i.test(HTML));
  const hrefs = [...HTML.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(hrefs)], [DOWNLOAD_URL]);
});

test("deliver: bearer key, JSON body, timeout signal, RESEND_API_URL", async () => {
  const r = resend();
  assert.equal(await deliver({ RESEND_API_KEY: KEY }, "a@b.co", r.fetchImpl), true);
  const s = r.sent[0];
  assert.equal(s?.url, "https://api.resend.com/emails");
  assert.equal(s?.init.method, "POST");
  const headers = s?.init.headers as Record<string, string>;
  assert.equal(headers.Authorization, `Bearer ${KEY}`);
  assert.equal(headers["Content-Type"], "application/json");
  assert.ok(s?.init.signal instanceof AbortSignal);
  assert.deepEqual(Object.keys(s?.body ?? {}).sort(), ["from", "html", "subject", "text", "to"]);
  assert.deepEqual(s?.body.to, ["a@b.co"]);
  assert.equal(s?.body.from, DEFAULT_FROM);

  const custom = resend();
  await deliver({ RESEND_API_KEY: KEY, RESEND_API_URL: "https://resend.test/emails", RESEND_FROM: "Pill <hi@pill.dev>" }, "a@b.co", custom.fetchImpl);
  assert.equal(custom.sent[0]?.url, "https://resend.test/emails");
  assert.equal(custom.sent[0]?.body.from, "Pill <hi@pill.dev>");
  for (const bad of ["http://resend.test/emails", "https://u:p@resend.test/", "nope"]) {
    const b = resend();
    await deliver({ RESEND_API_KEY: KEY, RESEND_API_URL: bad }, "a@b.co", b.fetchImpl);
    assert.equal(b.sent[0]?.url, "https://api.resend.com/emails", bad);
  }
  assert.equal(await deliver({ RESEND_API_KEY: KEY }, "a@b.co", resend(422).fetchImpl), false);
  assert.equal(await deliver({ RESEND_API_KEY: KEY }, "a@b.co", async () => { throw new Error("timeout"); }), false);
  assert.equal(await deliver({}, "a@b.co", resend().fetchImpl), false);
});

// ---- POST /a/send-link ----

test("sent: 200 { ok: true }, one Resend call, one email_link row with no PII", async () => {
  const r = resend();
  const h = harness({}, r.fetchImpl);
  const res = await h.run(
    send({
      email: `  ${EMAIL} `,
      source: "hero",
      path: "/?utm_source=x",
      ref: "https://t.co/abc",
      utm_source: "X",
      utm_medium: "social",
      utm_campaign: "Launch",
      os: "ios",
      theme: "dark",
      viewport: "phone",
      hp: "",
    }),
  );
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal(r.sent.length, 1);
  assert.deepEqual(r.sent[0]?.body.to, [EMAIL]);
  assert.equal(r.sent[0]?.body.subject, "Your Pill download link");
  assert.equal(h.points.length, 1);
  const p = h.points[0];
  assert.deepEqual(p?.indexes, ["email_link"]);
  assert.deepEqual(p?.blobs.slice(0, 11), ["email_link", "/", "hero", "t.co", "x", "social", "launch", "AE", "ios", "dark", "phone"]);
  assert.match(p?.blobs[11] ?? "", /^[0-9a-f]{16}$/);
  assert.deepEqual(p?.doubles, [1, 0]);
  const row = JSON.stringify(p).toLowerCase();
  for (const pii of ["lovelace", "example", "co.uk", "@", "198.51.100.77", KEY.toLowerCase()]) {
    assert.ok(!row.includes(pii), pii);
  }
});

test("defaults: unknown source, OS from the user agent, unknown theme and viewport", async () => {
  const h = harness();
  assert.equal((await h.run(send({ email: "a@b.co", source: "footer" }))).status, 200);
  assert.deepEqual(h.points[0]?.blobs.slice(0, 11), ["email_link", "/", "unknown", "", "", "", "", "AE", "ios", "unknown", "unknown"]);
});

test("only POST", async () => {
  const h = harness();
  for (const method of ["GET", "PUT", "DELETE"]) {
    const r = await h.run(send({ email: EMAIL }, {}, method));
    assert.equal(r.status, 405, method);
    assert.equal(r.headers.get("allow"), "POST");
  }
  assert.equal(h.points.length, 0);
});

test("same-site only: 403 JSON, no send", async () => {
  const r = resend();
  const h = harness({}, r.fetchImpl);
  for (const origin of ["https://evil.example", "null", "http://pill.dev", "https://pill.dev.evil.example"]) {
    await expectError(await h.run(send({ email: EMAIL }, { Origin: origin })), 403, "Forbidden.");
  }
  const bare = send({ email: EMAIL });
  bare.headers.delete("Origin");
  await expectError(await h.run(bare), 403, "Forbidden.");
  assert.equal(r.sent.length, 0);
  assert.equal(h.points.length, 0);
});

test("bodies over 1 KiB get 413; bad JSON gets 400", async () => {
  const r = resend();
  const h = harness({}, r.fetchImpl);
  await expectError(await h.run(send({ email: EMAIL, pad: "x".repeat(1100) })), 413, "Request too large.");
  await expectError(await h.run(send({ email: EMAIL }, { "Content-Length": "5000" })), 413, "Request too large.");
  for (const body of ["not json", "[]", "null", '"a@b.co"', "42"]) {
    await expectError(await h.run(send(body)), 400, "Bad request.");
  }
  assert.equal(r.sent.length, 0);
});

test("invalid addresses, including CR/LF injection, get 400 and no send", async () => {
  const r = resend();
  const h = harness({}, r.fetchImpl);
  for (const email of [undefined, "", "nope", "a@b", "a@b.co\r\nBcc: victim@example.com", "a@b.co\nX: y", ["a@b.co"], { a: 1 }]) {
    await expectError(await h.run(send({ email })), 400, "Enter a valid email address.");
  }
  assert.equal(r.sent.length, 0);
  assert.equal(h.points.length, 0);
});

test("the honeypot: a silent 200, no send, no row", async () => {
  const r = resend();
  const h = harness({}, r.fetchImpl);
  for (const hp of ["x", "  y  ", "http://spam.example"]) {
    const res = await h.run(send({ email: EMAIL, hp }));
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });
  }
  // Even with a bad address: the bot learns nothing.
  assert.equal((await h.run(send({ email: "nope", hp: "x" }))).status, 200);
  assert.equal(r.sent.length, 0);
  assert.equal(h.points.length, 0);
  // Blank or non-string hp is no honeypot hit.
  assert.equal((await h.run(send({ email: EMAIL, hp: "   " }))).status, 200);
  assert.equal((await h.run(send({ email: EMAIL, hp: 1 }))).status, 200);
  assert.equal(r.sent.length, 2);
});

test("bots: 403, no send", async () => {
  const r = resend();
  const h = harness({}, r.fetchImpl);
  for (const ua of [UA.googlebot, UA.curl, UA.python, UA.headless, ""]) {
    await expectError(await h.run(send({ email: EMAIL }, { "User-Agent": ua })), 403, "Forbidden.");
  }
  assert.equal(r.sent.length, 0);
  assert.equal(h.points.length, 0);
});

test("per-client limit: 429 with Retry-After, no send", async () => {
  const l = limiter((key, n) => !key.startsWith("ip:") || n <= 3);
  const r = resend();
  const h = harness({ EMAIL_LIMITER: l.binding }, r.fetchImpl);
  for (let i = 0; i < 3; i++) {
    assert.equal((await h.run(send({ email: `user${i}@example.com` }))).status, 200);
  }
  const res = await h.run(send({ email: "user9@example.com" }));
  await expectError(res, 429, "Too many requests. Try again in a minute.");
  assert.equal(res.headers.get("retry-after"), "60");
  assert.equal(r.sent.length, 3);
  assert.ok(l.keys.includes("ip:198.51.100.77"));
  // IPv6 clients are keyed by /64.
  await h.run(send({ email: "v6@example.com" }, { "CF-Connecting-IP": "2001:db8:1:2::a" }));
  assert.ok(l.keys.includes("ip:2001:db8:1:2::/64"));
});

test("per-recipient limit: one address cannot be flooded from rotating IPs", async () => {
  const l = limiter((key, n) => !key.startsWith("rcpt:") || n <= 3);
  const r = resend();
  const h = harness({ EMAIL_LIMITER: l.binding }, r.fetchImpl);
  for (let i = 0; i < 3; i++) {
    assert.equal((await h.run(send({ email: EMAIL }, { "CF-Connecting-IP": `203.0.113.${i + 1}` }))).status, 200);
  }
  // Same address, other case, new IP: still the same recipient.
  const res = await h.run(send({ email: EMAIL.toUpperCase() }, { "CF-Connecting-IP": "203.0.113.200" }));
  await expectError(res, 429, "Too many requests. Try again in a minute.");
  assert.equal(res.headers.get("retry-after"), "60");
  assert.equal(r.sent.length, 3);
  const rcpt = l.keys.filter((k) => k.startsWith("rcpt:"));
  assert.equal(new Set(rcpt).size, 1);
  assert.match(rcpt[0] ?? "", /^rcpt:[0-9a-f]{24}$/);
  assert.equal(rcpt[0], `rcpt:${await recipientKey(EMAIL, SALT)}`);
  // The limiter never sees the address itself.
  for (const k of l.keys) assert.ok(!k.toLowerCase().includes("example") && !k.includes("@"), k);
});

test("a failing EMAIL_LIMITER refuses (503) instead of sending unlimited", async () => {
  const l = limiter(() => true, true);
  const r = resend();
  const h = harness({ EMAIL_LIMITER: l.binding }, r.fetchImpl);
  await expectError(await h.run(send({ email: EMAIL })), 503, "Email delivery is temporarily unavailable. Use Copy link instead.");
  assert.equal(r.sent.length, 0);
});

test("no RESEND_API_KEY: 503, no send", async () => {
  for (const key of [undefined, "", "   "]) {
    const r = resend();
    const h = harness({ RESEND_API_KEY: key }, r.fetchImpl);
    await expectError(await h.run(send({ email: EMAIL })), 503, "Email delivery is temporarily unavailable. Use Copy link instead.");
    assert.equal(r.sent.length, 0);
    assert.equal(h.points.length, 0);
  }
});

test("Resend errors and network failures: a sanitized 502, no row", async () => {
  const leak = '{"statusCode":500,"message":"internal: key re_live_XYZ for ada@example.com","name":"application_error"}';
  for (const fetchImpl of [
    resend(500, leak).fetchImpl,
    resend(422, leak).fetchImpl,
    resend(429, leak).fetchImpl,
    (async () => {
      throw new Error("The operation was aborted due to timeout");
    }) as Fetch,
  ]) {
    const h = harness({}, fetchImpl);
    const res = await h.run(send({ email: EMAIL }));
    const raw = await res.clone().text();
    await expectError(res, 502, "Could not send right now. Try Copy link instead.");
    for (const s of ["re_live_XYZ", "internal", "application_error", "timeout", KEY, "example.com"]) {
      assert.ok(!raw.includes(s), s);
    }
    assert.equal(h.points.length, 0);
  }
});

test("the global fetch is used when none is injected", async () => {
  const real = globalThis.fetch;
  const seen: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    seen.push(String(input));
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  try {
    const pending: Promise<unknown>[] = [];
    const env: Env = { RESEND_API_KEY: KEY, RESEND_API_URL: "https://resend.test/emails" };
    const r = await handle(send({ email: EMAIL }), env, { waitUntil: (p) => void pending.push(p) }, NOW);
    assert.equal(r.status, 200);
    assert.deepEqual(seen, ["https://resend.test/emails"]);
  } finally {
    globalThis.fetch = real;
  }
});
