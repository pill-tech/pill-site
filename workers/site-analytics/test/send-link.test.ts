// POST /a/send-link: the email address checks, the limits, Resend, and the row (no PII).

import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  BANNER,
  cleanSource,
  clientKey,
  DEFAULT_FROM,
  deliver,
  DOWNLOAD_URL,
  type Fetch,
  fromAddress,
  hmacHex,
  HTML,
  idempotencyKey,
  normalizeEmail,
  recipientKey,
  RESEND_API_URL,
  SUBJECT,
  TEXT,
  USER_AGENT,
  validEmail,
} from "../src/email.ts";
import type { DataPoint } from "../src/schema.ts";
import { type Ctx, type Env, handle, type RateLimit } from "../src/worker.ts";
import { UA } from "./fixtures.ts";
import { type QuotaFailure, quotaNamespace } from "./quota-fake.ts";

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

function harness(extra: Partial<Env> = {}, fetchImpl: Fetch = resend().fetchImpl, failure?: QuotaFailure) {
  const points: DataPoint[] = [];
  const pending: Promise<unknown>[] = [];
  const quota = quotaNamespace(failure);
  const env: Env = {
    SITE_ANALYTICS: { writeDataPoint: (p) => void points.push(p) },
    ANALYTICS_SALT: SALT,
    RESEND_API_KEY: KEY,
    EMAIL_QUOTA: quota.ns,
    ...extra,
  };
  const ctx: Ctx = { waitUntil: (p) => void pending.push(p) };
  const run = async (request: Request, now = NOW) => {
    const response = await handle(request, env, ctx, now, fetchImpl);
    await Promise.all(pending);
    return response;
  };
  return { points, run, quota };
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
  assert.equal(r.headers.get("strict-transport-security"), "max-age=31536000; includeSubDomains");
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

test("normalizeEmail: case, +tags everywhere, Gmail dots and googlemail.com", () => {
  assert.equal(normalizeEmail("  Ada.Lovelace+pill@Example.co.uk "), "ada.lovelace@example.co.uk");
  assert.equal(normalizeEmail("alice+1@gmail.com"), "alice@gmail.com");
  assert.equal(normalizeEmail("a.lice+work@googlemail.com"), "alice@gmail.com");
  assert.equal(normalizeEmail("ALICE@gmail.com"), "alice@gmail.com");
  assert.equal(normalizeEmail("bob+tag@example.com"), "bob@example.com");
  assert.equal(normalizeEmail("b.o.b@example.com"), "b.o.b@example.com", "dots only fold on Gmail");
  assert.equal(normalizeEmail("+only@example.com"), "+only@example.com", "a bare +tag is the local part");
});

test("recipientKey: HMAC-SHA256(salt, 'send-link-rcpt|' + normalized), 24 hex; aliases are one key", async () => {
  const alice = await recipientKey("alice@gmail.com", SALT);
  assert.match(alice, /^[0-9a-f]{24}$/);
  for (const alias of ["alice+1@gmail.com", "a.lice+work@googlemail.com", "ALICE@gmail.com"]) {
    assert.equal(await recipientKey(alias, SALT), alice, alias);
  }
  assert.equal(await recipientKey("bob+tag@example.com", SALT), await recipientKey("bob@example.com", SALT));
  assert.notEqual(await recipientKey("bob@example.com", SALT), alice);
  // Known-answer: the same construction through node:crypto.
  const expected = createHmac("sha256", SALT).update("send-link-rcpt|alice@gmail.com").digest("hex").slice(0, 24);
  assert.equal(alice, expected);
  assert.equal(await hmacHex(SALT, "send-link-rcpt|alice@gmail.com"), expected);
  // The client key is its own construction, so the two can never collide by design.
  const ipk = await clientKey("198.51.100.77", SALT);
  assert.equal(ipk, createHmac("sha256", SALT).update("send-link-ip|198.51.100.77").digest("hex").slice(0, 24));
});

test("idempotencyKey: per exact address and UTC minute, keyed with the salt", async () => {
  const k = createHmac("sha256", SALT).update(`send-link-idem|${EMAIL}`).digest("hex").slice(0, 24);
  assert.equal(await idempotencyKey(EMAIL, SALT, NOW), `send-link-${k}-${Math.floor(NOW.getTime() / 60000)}`);
  assert.equal(await idempotencyKey(EMAIL, SALT, new Date("2026-12-12T09:00:59.999Z")), await idempotencyKey(EMAIL, SALT, NOW));
  assert.notEqual(await idempotencyKey(EMAIL, SALT, new Date("2026-12-12T09:01:00Z")), await idempotencyKey(EMAIL, SALT, NOW));
  // Not the recipient key: aliases of one inbox get their own idempotency keys.
  assert.notEqual(await idempotencyKey("Alice@gmail.com", SALT, NOW), await idempotencyKey("alice@gmail.com", SALT, NOW));
  assert.ok(!(await idempotencyKey(EMAIL, SALT, NOW)).includes(await recipientKey(EMAIL, SALT)));
});

test("aliases in one UTC minute: distinct Idempotency-Keys (no Resend 409), one shared recipient quota", async () => {
  const r = resend();
  const h = harness({}, r.fetchImpl);
  const variants = ["Alice@gmail.com", "alice@gmail.com", "a.lice+work@googlemail.com"];
  for (const [i, email] of variants.entries()) {
    const res = await h.run(send({ email, source: "hero" }, { "CF-Connecting-IP": `198.51.100.${10 + i}` }), new Date(NOW.getTime() + i * 1000));
    assert.equal(res.status, 200, email);
  }
  const keys = r.sent.map((s) => (s.init.headers as Record<string, string>)["Idempotency-Key"]);
  assert.equal(new Set(keys).size, 3);
  const rcpt = await recipientKey("alice@gmail.com", SALT);
  assert.deepEqual(new Set(h.quota.asked.map((a) => a.rcptKey)), new Set([rcpt]));
  assert.equal(h.quota.count("2026-12-12", `rcpt:${rcpt}`), 3);
  // A fourth alias the same day is over the recipient cap, whatever its case.
  const fourth = await h.run(send({ email: "ALICE+x@gmail.com", source: "hero" }, { "CF-Connecting-IP": "198.51.100.20" }), new Date(NOW.getTime() + 5000));
  await expectError(fourth, 429, "Too many sends today. Try Copy link instead.");
});

test("the message: no tracking, no external resources", () => {
  assert.equal(SUBJECT, "Your Pill download link");
  assert.equal(DOWNLOAD_URL, "https://pill.dev/?utm_source=email&utm_medium=send_link#download");
  assert.ok(TEXT.includes(`\n${DOWNLOAD_URL}\n`));
  // In HTML the "&" is escaped; a browser or mail client decodes it back to DOWNLOAD_URL.
  assert.ok(HTML.includes("https://pill.dev/?utm_source=email&amp;utm_medium=send_link#download"));
  assert.ok(!/&(?!amp;)/.test(HTML));
  for (const s of [TEXT, HTML]) {
    assert.ok(s.includes("Mac or Linux"));
    assert.ok(s.includes("open source"));
    assert.ok(s.includes("Claude, ChatGPT or Gemini"));
    assert.ok(s.includes("If you didn't request this link, you can ignore this email."));
  }
  assert.ok(TEXT.includes("Here's your link to Pill for Mac or Linux:"));
  assert.match(HTML, /<h1 [^>]*>Pill for Mac or Linux<\/h1>/);
  for (const s of [TEXT, HTML]) {
    assert.ok(s.includes("Pill Technologies OÜ, registry code 17658519"));
    assert.ok(s.includes("Ahtri tn 12, 15551 Tallinn, Estonia"));
  }
  for (const s of [TEXT, HTML]) assert.ok(!s.includes("1.0"), "no hardcoded version");
  assert.ok(HTML.includes('<meta name="color-scheme" content="light dark">'));
  assert.ok(!/<script|<link|<iframe|url\(|@import|@font-face|srcset|background=/i.test(HTML));
  // The one picture is the part sent with the message: opening the email asks no server for anything.
  assert.deepEqual([...HTML.matchAll(/src="([^"]*)"/g)].map((m) => m[1]), [`cid:${BANNER.content_id}`]);
  assert.equal(HTML.match(/<img/g)?.length, 1);
  assert.ok(HTML.includes(' alt="Pill"'), "the header still reads with pictures blocked");
  // The button, the same button for Outlook on Windows (VML), and the link in the text.
  const hrefs = [...HTML.matchAll(/href="([^"]+)"/g)].map((m) => m[1]?.replaceAll("&amp;", "&"));
  assert.equal(hrefs.length, 3);
  assert.deepEqual([...new Set(hrefs)], [DOWNLOAD_URL]);
  assert.deepEqual(new Set(HTML.match(/https?:[^"\s<]+/g)), new Set([DOWNLOAD_URL.replaceAll("&", "&amp;")]));
  // Gmail links the street address to a map, blue and underlined, unless a rule of its own says otherwise.
  assert.ok(HTML.includes("<style>\n.company a{color:inherit!important;text-decoration:none!important}\n</style>"));
  assert.match(HTML, /<p class="company" [^>]*>Pill Technologies OÜ/);
  // Gmail clips a message over 102 KB and ignores more than 8,192 characters of <style>.
  assert.ok(Buffer.byteLength(HTML) < 20_000);
  assert.ok([...HTML.matchAll(/<style>([\s\S]*?)<\/style>/g)].reduce((n, m) => n + (m[1]?.length ?? 0), 0) < 8_192);
});

test("the banner: a small PNG at twice its drawn size, the same bytes as the site's copy", () => {
  assert.deepEqual(Object.keys(BANNER).sort(), ["content", "content_id", "content_type", "filename"]);
  assert.equal(BANNER.content_type, "image/png");
  const png = Buffer.from(BANNER.content, "base64");
  assert.deepEqual(png, readFileSync(new URL("../../../src/landing/static/assets/email-banner.png", import.meta.url)));
  assert.equal(png.subarray(0, 8).toString("latin1"), "\x89PNG\r\n\x1a\n");
  assert.equal(png.readUInt32BE(16), 1120);
  assert.equal(png.readUInt32BE(20), 272);
  assert.ok(png.length < 12_000);
});

test("deliver: pinned endpoint, bearer key, User-Agent, Idempotency-Key, JSON body, timeout signal", async () => {
  assert.equal(RESEND_API_URL, "https://api.resend.com/emails");
  assert.equal(USER_AGENT, "pill-site-analytics/0.1 (+https://pill.dev)");
  const r = resend();
  assert.equal(await deliver({ RESEND_API_KEY: KEY }, "a@b.co", "send-link-k-1", r.fetchImpl), true);
  const s = r.sent[0];
  assert.equal(s?.url, "https://api.resend.com/emails");
  assert.equal(s?.init.method, "POST");
  const headers = s?.init.headers as Record<string, string>;
  assert.equal(headers.Authorization, `Bearer ${KEY}`);
  assert.equal(headers["Content-Type"], "application/json");
  assert.equal(headers["User-Agent"], "pill-site-analytics/0.1 (+https://pill.dev)");
  assert.equal(headers["Idempotency-Key"], "send-link-k-1");
  assert.ok(s?.init.signal instanceof AbortSignal);
  assert.deepEqual(Object.keys(s?.body ?? {}).sort(), ["attachments", "from", "html", "subject", "text", "to"]);
  assert.deepEqual(s?.body.attachments, [BANNER]);
  assert.deepEqual(s?.body.to, ["a@b.co"]);
  assert.equal(s?.body.from, DEFAULT_FROM);

  // RESEND_FROM is honoured; there is no endpoint override (the key only goes to Resend).
  const custom = resend();
  const env = { RESEND_API_KEY: KEY, RESEND_API_URL: "https://resend.test/emails", RESEND_FROM: "Pill <hi@pill.dev>" };
  await deliver(env, "a@b.co", "k", custom.fetchImpl);
  assert.equal(custom.sent[0]?.url, "https://api.resend.com/emails");
  assert.equal(custom.sent[0]?.body.from, "Pill <hi@pill.dev>");
  assert.equal(await deliver({ RESEND_API_KEY: KEY }, "a@b.co", "k", resend(422).fetchImpl), false);
  assert.equal(await deliver({ RESEND_API_KEY: KEY }, "a@b.co", "k", async () => { throw new Error("timeout"); }), false);
  assert.equal(await deliver({}, "a@b.co", "k", resend().fetchImpl), false);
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
  assert.equal(res.headers.get("strict-transport-security"), "max-age=31536000; includeSubDomains");
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal(r.sent.length, 1);
  assert.deepEqual(r.sent[0]?.body.to, [EMAIL]);
  assert.equal(r.sent[0]?.body.subject, "Your Pill download link");
  const headers = r.sent[0]?.init.headers as Record<string, string>;
  assert.equal(headers["User-Agent"], "pill-site-analytics/0.1 (+https://pill.dev)");
  assert.equal(headers["Idempotency-Key"], await idempotencyKey(EMAIL, SALT, NOW));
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
    const env: Env = { RESEND_API_KEY: KEY, ANALYTICS_SALT: SALT, EMAIL_QUOTA: quotaNamespace().ns };
    const r = await handle(send({ email: EMAIL }), env, { waitUntil: (p) => void pending.push(p) }, NOW);
    assert.equal(r.status, 200);
    assert.deepEqual(seen, ["https://api.resend.com/emails"]);
  } finally {
    globalThis.fetch = real;
  }
});

// ---- ANALYTICS_SALT and the daily caps (EMAIL_QUOTA) ----

const UNAVAILABLE = "Email delivery is temporarily unavailable. Use Copy link instead.";
const DAILY = "Too many sends today. Try Copy link instead.";

test("no ANALYTICS_SALT, or one under 32 characters: 503, nothing hashed, asked or sent", async () => {
  for (const salt of [undefined, "", "   ", "short-salt", "x".repeat(31), ` ${"y".repeat(31)} `]) {
    const r = resend();
    const l = limiter(() => true);
    const h = harness({ ANALYTICS_SALT: salt, EMAIL_LIMITER: l.binding }, r.fetchImpl);
    await expectError(await h.run(send({ email: EMAIL })), 503, UNAVAILABLE);
    assert.equal(r.sent.length, 0, JSON.stringify(salt));
    assert.equal(h.quota.asked.length, 0);
    assert.equal(l.keys.length, 0);
    assert.equal(h.points.length, 0);
  }
  // 32 characters is enough.
  assert.equal((await harness({ ANALYTICS_SALT: "z".repeat(32) }).run(send({ email: EMAIL }))).status, 200);
});

test("EMAIL_QUOTA missing, throwing, failing or answering nonsense: 503, no send", async () => {
  const cases: [Partial<Env>, QuotaFailure | undefined][] = [
    [{ EMAIL_QUOTA: undefined }, undefined],
    [{}, "throw"],
    [{}, "status"],
    [{}, "garbage"],
  ];
  for (const [extra, failure] of cases) {
    const r = resend();
    const h = harness(extra, r.fetchImpl, failure);
    await expectError(await h.run(send({ email: EMAIL })), 503, UNAVAILABLE);
    assert.equal(r.sent.length, 0, String(failure));
    assert.equal(h.points.length, 0);
  }
});

test("the quota is asked once per send, with the UTC day and two keyed 24-hex HMACs only", async () => {
  const h = harness();
  assert.equal((await h.run(send({ email: EMAIL }))).status, 200);
  assert.deepEqual(h.quota.names, ["global"]);
  assert.deepEqual(h.quota.asked, [
    { day: "2026-12-12", ipKey: await clientKey("198.51.100.77", SALT), rcptKey: await recipientKey(EMAIL, SALT) },
  ]);
  const raw = h.quota.bodies.join(" ").toLowerCase();
  for (const pii of ["lovelace", "example", "@", "198.51.100.77"]) assert.ok(!raw.includes(pii), pii);
  // IPv6 clients are keyed by /64.
  await h.run(send({ email: "v6@example.com" }, { "CF-Connecting-IP": "2001:db8:1:2::a" }));
  assert.equal(h.quota.asked[1]?.ipKey, await clientKey("2001:db8:1:2::/64", SALT));
});

test("daily per-recipient cap: aliases of one inbox share it; the 4th gets 429, Retry-After 3600", async () => {
  const r = resend();
  const h = harness({}, r.fetchImpl);
  const aliases = ["alice+1@gmail.com", "a.lice+work@googlemail.com", "ALICE@gmail.com", "alice@gmail.com"];
  for (const [i, email] of aliases.slice(0, 3).entries()) {
    assert.equal((await h.run(send({ email }, { "CF-Connecting-IP": `203.0.113.${i + 1}` }))).status, 200, email);
  }
  const res = await h.run(send({ email: aliases[3] }, { "CF-Connecting-IP": "203.0.113.99" }));
  await expectError(res, 429, DAILY);
  assert.equal(res.headers.get("retry-after"), "3600");
  assert.equal(r.sent.length, 3);
  assert.equal(h.points.length, 3);
  assert.equal(h.quota.count("2026-12-12", "global"), 3);
});

test("daily per-client cap: the 11th send from one client gets 429, Retry-After 3600", async () => {
  const r = resend();
  const h = harness({}, r.fetchImpl);
  for (let i = 0; i < 10; i++) assert.equal((await h.run(send({ email: `user${i}@example.com` }))).status, 200);
  const res = await h.run(send({ email: "user10@example.com" }));
  await expectError(res, 429, DAILY);
  assert.equal(res.headers.get("retry-after"), "3600");
  assert.equal(r.sent.length, 10);
  // Refused sends never spend the day's global allowance.
  for (let i = 0; i < 5; i++) await h.run(send({ email: `more${i}@example.com` }));
  assert.equal(h.quota.count("2026-12-12", "global"), 10);
  // Another client still can.
  assert.equal((await h.run(send({ email: "other@example.com" }, { "CF-Connecting-IP": "198.51.100.78" }))).status, 200);
});

test("daily global cap: the 5,001st send of the UTC day gets 503; the next day it resets", async () => {
  const r = resend();
  const h = harness({}, r.fetchImpl);
  assert.equal((await h.run(send({ email: "first@example.com" }, { "CF-Connecting-IP": "10.0.0.1" }))).status, 200);
  // The day is moved on to its 4,999th send (quota.test.ts counts all 5,000 one by one).
  h.quota.db.prepare("UPDATE counts SET n = 4999 WHERE day = '2026-12-12' AND bucket = 'global'").run();
  assert.equal((await h.run(send({ email: "last@example.com" }, { "CF-Connecting-IP": "10.0.0.2" }))).status, 200);
  assert.equal(h.quota.count("2026-12-12", "global"), 5_000);
  await expectError(await h.run(send({ email: "late@example.com" }, { "CF-Connecting-IP": "10.9.9.9" })), 503, UNAVAILABLE);
  assert.equal(r.sent.length, 2);
  const tomorrow = new Date("2026-12-13T00:00:01Z");
  assert.equal((await h.run(send({ email: "late@example.com" }, { "CF-Connecting-IP": "10.9.9.9" }), tomorrow)).status, 200);
  const days = h.quota.db.prepare("SELECT DISTINCT day FROM counts").all() as { day: string }[];
  assert.deepEqual(days.map((d) => d.day), ["2026-12-13"]);
});

test("EMAIL_LIMITER is the pre-filter: a burst it refuses never reaches the quota", async () => {
  const l = limiter((key, n) => !key.startsWith("ip:") || n <= 3);
  const h = harness({ EMAIL_LIMITER: l.binding });
  for (let i = 0; i < 6; i++) await h.run(send({ email: `burst${i}@example.com` }));
  assert.equal(h.quota.asked.length, 3);
  assert.equal(h.quota.count("2026-12-12", "global"), 3);
});
