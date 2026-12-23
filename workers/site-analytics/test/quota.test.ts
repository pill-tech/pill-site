// EmailQuota (src/quota.ts): the daily caps on /a/send-link, over real SQLite (node:sqlite).

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  asQuotaRequest,
  askQuota,
  checkAndCount,
  createSchema,
  EmailQuota,
  endOfUtcDay,
  GLOBAL_DAILY_CAP,
  IP_DAILY_CAP,
  type QuotaNamespace,
  RCPT_DAILY_CAP,
  utcDay,
} from "../src/quota.ts";
import { memoryState, quotaNamespace } from "./quota-fake.ts";

const DAY = "2026-12-12";
const key = (prefix: string, i: number) => `${prefix}${i.toString(16).padStart(24 - prefix.length, "0")}`;
const ip = (i: number) => key("a", i);
const rcpt = (i: number) => key("b", i);

function fresh() {
  const { state, db } = memoryState();
  createSchema(state.storage.sql);
  const sql = state.storage.sql;
  // node:sqlite rows have a null prototype: copied so deepEqual compares plain objects.
  const rows = () =>
    db.prepare("SELECT day, bucket, n FROM counts ORDER BY day, bucket").all().map((r) => ({ ...r })) as { day: string; bucket: string; n: number }[];
  const n = (bucket: string, day = DAY) => rows().find((r) => r.day === day && r.bucket === bucket)?.n ?? 0;
  return { sql, rows, n };
}

test("the caps are 5,000 a day in all, 10 per client, 3 per recipient", () => {
  assert.equal(GLOBAL_DAILY_CAP, 5_000);
  assert.equal(IP_DAILY_CAP, 10);
  assert.equal(RCPT_DAILY_CAP, 3);
});

test("global cap: the 5,001st send of the day is refused, and counts nothing", () => {
  const q = fresh();
  for (let i = 0; i < 5_000; i++) assert.equal(checkAndCount(q.sql, { day: DAY, ipKey: ip(i), rcptKey: rcpt(i) }), "ok", String(i));
  assert.equal(checkAndCount(q.sql, { day: DAY, ipKey: ip(9000), rcptKey: rcpt(9000) }), "global");
  assert.equal(q.n("global"), 5_000);
  assert.equal(q.n(`ip:${ip(9000)}`), 0);
  assert.equal(q.n(`rcpt:${rcpt(9000)}`), 0);
});

test("per-client cap: the 11th send from one client is refused", () => {
  const q = fresh();
  for (let i = 0; i < 10; i++) assert.equal(checkAndCount(q.sql, { day: DAY, ipKey: ip(1), rcptKey: rcpt(i) }), "ok");
  assert.equal(checkAndCount(q.sql, { day: DAY, ipKey: ip(1), rcptKey: rcpt(99) }), "ip");
  assert.equal(q.n(`ip:${ip(1)}`), 10);
  assert.equal(q.n(`rcpt:${rcpt(99)}`), 0);
  // Another client is unaffected.
  assert.equal(checkAndCount(q.sql, { day: DAY, ipKey: ip(2), rcptKey: rcpt(99) }), "ok");
});

test("per-recipient cap: the 4th send to one address is refused, from any client", () => {
  const q = fresh();
  for (let i = 0; i < 3; i++) assert.equal(checkAndCount(q.sql, { day: DAY, ipKey: ip(i), rcptKey: rcpt(7) }), "ok");
  assert.equal(checkAndCount(q.sql, { day: DAY, ipKey: ip(50), rcptKey: rcpt(7) }), "rcpt");
  assert.equal(q.n(`rcpt:${rcpt(7)}`), 3);
  assert.equal(q.n(`ip:${ip(50)}`), 0);
});

test("a refused request never spends the global allowance", () => {
  const q = fresh();
  for (let i = 0; i < 10; i++) checkAndCount(q.sql, { day: DAY, ipKey: ip(1), rcptKey: rcpt(i) });
  for (let i = 0; i < 3; i++) checkAndCount(q.sql, { day: DAY, ipKey: ip(100 + i), rcptKey: rcpt(1000) });
  // 50 more from the capped client, 50 more to the capped recipient: all refused.
  for (let i = 0; i < 50; i++) {
    assert.equal(checkAndCount(q.sql, { day: DAY, ipKey: ip(1), rcptKey: rcpt(2000 + i) }), "ip");
    assert.equal(checkAndCount(q.sql, { day: DAY, ipKey: ip(3000 + i), rcptKey: rcpt(1000) }), "rcpt");
  }
  assert.equal(q.n("global"), 13);
  // Everyone else still gets the rest of the day's 5,000.
  for (let i = 0; i < 4_987; i++) assert.equal(checkAndCount(q.sql, { day: DAY, ipKey: ip(4000 + i), rcptKey: rcpt(4000 + i) }), "ok");
  assert.equal(checkAndCount(q.sql, { day: DAY, ipKey: ip(9000), rcptKey: rcpt(9000) }), "global");
  assert.equal(q.n("global"), 5_000);
});

test("UTC day rollover: the first request of a new day deletes every earlier row", () => {
  const q = fresh();
  for (let i = 0; i < 10; i++) checkAndCount(q.sql, { day: "2026-12-11", ipKey: ip(1), rcptKey: rcpt(i % 3) });
  assert.ok(q.rows().length > 0);
  assert.ok(q.rows().every((r) => r.day === "2026-12-11"));
  assert.equal(checkAndCount(q.sql, { day: DAY, ipKey: ip(1), rcptKey: rcpt(0) }), "ok");
  assert.deepEqual(q.rows(), [
    { day: DAY, bucket: "global", n: 1 },
    { day: DAY, bucket: `ip:${ip(1)}`, n: 1 },
    { day: DAY, bucket: `rcpt:${rcpt(0)}`, n: 1 },
  ]);
  // Even a refused request prunes.
  for (let i = 0; i < 9; i++) checkAndCount(q.sql, { day: DAY, ipKey: ip(1), rcptKey: rcpt(10 + i) });
  assert.equal(checkAndCount(q.sql, { day: "2026-12-13", ipKey: ip(1), rcptKey: rcpt(1) }), "ok");
  assert.ok(q.rows().every((r) => r.day === "2026-12-13"));
});

test("asQuotaRequest: a UTC day and two 24-hex keys, nothing else", () => {
  const good = { day: DAY, ipKey: ip(1), rcptKey: rcpt(1) };
  assert.deepEqual(asQuotaRequest({ ...good, extra: "x" }), good);
  for (const bad of [
    null,
    "x",
    [],
    { ...good, day: "2026-12-12T00:00" },
    { ...good, day: 20261212 },
    { ...good, ipKey: "198.51.100.7" },
    { ...good, ipKey: ip(1).toUpperCase() },
    { ...good, rcptKey: "ada@example.com" },
    { ...good, rcptKey: `${rcpt(1)}0` },
    { day: DAY, ipKey: ip(1) },
  ]) {
    assert.equal(asQuotaRequest(bad), undefined, JSON.stringify(bad));
  }
});

test("EmailQuota.fetch: POST a request, get a verdict, inside a SQLite transaction", async () => {
  const m = memoryState();
  const object = new EmailQuota(m.state, {});
  const post = (body: unknown, method = "POST") =>
    object.fetch(new Request("https://email-quota/check", { method, body: method === "POST" ? JSON.stringify(body) : null }));
  for (let i = 0; i < 3; i++) {
    const r = await post({ day: DAY, ipKey: ip(i), rcptKey: rcpt(1) });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { verdict: "ok" });
  }
  assert.deepEqual(await (await post({ day: DAY, ipKey: ip(9), rcptKey: rcpt(1) })).json(), { verdict: "rcpt" });
  assert.equal(m.transactions(), 4);
  assert.equal((await post({ day: DAY, ipKey: "nope", rcptKey: rcpt(1) })).status, 400);
  assert.equal((await object.fetch(new Request("https://email-quota/check", { method: "POST", body: "{" }))).status, 400);
  assert.equal((await post(null, "GET")).status, 405);
  // The table holds only keys and counts.
  const all = JSON.stringify(m.db.prepare("SELECT * FROM counts").all());
  assert.ok(!all.includes("@"));
});

test("EmailQuota alarm: an ok send schedules the next UTC midnight; the alarm deletes the ended day with no further sends", async () => {
  const m = memoryState();
  let now = new Date(`${DAY}T15:30:00Z`);
  const object = new EmailQuota(m.state, {}, () => now);
  const post = (body: unknown) => object.fetch(new Request("https://email-quota/check", { method: "POST", body: JSON.stringify(body) }));
  const midnight = Date.parse("2026-12-13T00:00:00Z");
  assert.equal(endOfUtcDay(DAY), midnight);

  assert.deepEqual(await (await post({ day: DAY, ipKey: ip(1), rcptKey: rcpt(1) })).json(), { verdict: "ok" });
  assert.deepEqual(m.alarms, [midnight]);
  // Another ok send that day sets the same alarm again (setAlarm replaces it); a refused one sets none.
  await post({ day: DAY, ipKey: ip(2), rcptKey: rcpt(1) });
  await post({ day: DAY, ipKey: ip(3), rcptKey: rcpt(1) });
  assert.deepEqual(await (await post({ day: DAY, ipKey: ip(4), rcptKey: rcpt(1) })).json(), { verdict: "rcpt" });
  assert.deepEqual(m.alarms, [midnight, midnight, midnight]);
  const days = () => (m.db.prepare("SELECT DISTINCT day FROM counts").all() as { day: string }[]).map((r) => r.day);
  assert.deepEqual(days(), [DAY]);

  // The alarm fires before midnight (a retry, a clock skew): today's rows stay.
  now = new Date(`${DAY}T23:59:59Z`);
  await object.alarm();
  assert.deepEqual(days(), [DAY]);
  // At D+1, with no send since, the alarm alone deletes day D.
  now = new Date(midnight + 1000);
  await object.alarm();
  assert.deepEqual(days(), []);
  assert.equal(utcDay(now), "2026-12-13");
});

test("askQuota: the global object; any failure is undefined (the Worker refuses)", async () => {
  const q = quotaNamespace();
  const req = { day: DAY, ipKey: ip(1), rcptKey: rcpt(1) };
  assert.equal(await askQuota(q.ns, req), "ok");
  assert.deepEqual(q.names, ["global"]);
  assert.deepEqual(q.asked, [req]);
  assert.equal(await askQuota(undefined, req), undefined);
  for (const failure of ["throw", "status", "garbage"] as const) {
    assert.equal(await askQuota(quotaNamespace(failure).ns, req), undefined, failure);
  }
  const broken: QuotaNamespace = {
    idFromName: () => {
      throw new Error("no such class");
    },
    get: () => {
      throw new Error("unreachable");
    },
  };
  assert.equal(await askQuota(broken, req), undefined);
});
