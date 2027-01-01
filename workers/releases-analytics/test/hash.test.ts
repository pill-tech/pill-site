// Address hashes: ISO weeks, the exact HMAC input, rotation, the Hub cohort's
// one that does not rotate, and that nothing of the raw address comes back out.

import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";

import { addressForHash, cohortHash, dayKey, isoWeekKey, monthKey, periodHashes, usableSalt } from "../src/hash.ts";

// Salts must be at least 32 characters once trimmed.
const PEPPER = "pepper-0123456789abcdef0123456789";
const S = "s-0123456789abcdef0123456789abcdef";
const T = "t-0123456789abcdef0123456789abcdef";

const at = (iso: string) => new Date(`${iso}T12:00:00Z`);

test("ISO 8601 weeks around year boundaries", () => {
  const cases: [string, string][] = [
    ["2024-12-29", "2024-W52"],
    ["2024-12-30", "2025-W01"],
    ["2025-01-01", "2025-W01"],
    ["2021-01-01", "2020-W53"],
    ["2021-01-03", "2020-W53"],
    ["2021-01-04", "2021-W01"],
    ["2020-12-31", "2020-W53"],
    ["2008-12-29", "2009-W01"],
    ["2026-01-01", "2026-W01"],
    ["2026-12-09", "2026-W50"],
    ["2026-12-31", "2026-W53"],
    ["2027-01-01", "2026-W53"],
    ["2027-01-03", "2026-W53"],
    ["2027-01-04", "2027-W01"],
    ["2015-12-31", "2015-W53"],
    ["2016-01-03", "2015-W53"],
    ["2016-01-04", "2016-W01"],
    ["2018-12-31", "2019-W01"],
  ];
  for (const [day, week] of cases) assert.equal(isoWeekKey(at(day)), week, day);
  // UTC, whatever the hour.
  assert.equal(isoWeekKey(new Date("2024-12-29T23:59:59Z")), "2024-W52");
  assert.equal(isoWeekKey(new Date("2024-12-30T00:00:00Z")), "2025-W01");
});

test("day and month keys in UTC", () => {
  assert.equal(dayKey(new Date("2026-03-07T23:59:59Z")), "2026-03-07");
  assert.equal(dayKey(new Date("2026-03-08T00:00:00Z")), "2026-03-08");
  assert.equal(monthKey(new Date("2026-03-31T23:59:59Z")), "2026-03");
});

test("addresses: IPv4 as is, IPv6 as its /64, mapped IPv4 unwrapped", () => {
  assert.equal(addressForHash("203.0.113.9"), "203.0.113.9");
  assert.equal(addressForHash("2001:db8:1:2:3:4:5:6"), "2001:db8:1:2::/64");
  assert.equal(addressForHash("2001:DB8:0001:0002::9"), "2001:db8:1:2::/64");
  assert.equal(addressForHash("2001:db8::1"), "2001:db8:0:0::/64");
  assert.equal(addressForHash("::1"), "0:0:0:0::/64");
  assert.equal(addressForHash("::ffff:198.51.100.7"), "198.51.100.7");
  assert.equal(addressForHash("fe80::1%en0"), "fe80:0:0:0::/64");
  for (const bad of [null, "", "unknown", "300.1.1.1", "1.2.3", "1:2:3", "1::2::3", "g::1", "1:2:3:4:5:6:7:8:9"]) {
    assert.equal(addressForHash(bad), null, String(bad));
  }
});

const reference = (salt: string, message: string) => createHmac("sha256", salt).update(message).digest("hex").slice(0, 16);

test("hashes are HMAC-SHA256(salt, period|address), cut to 16 hex characters", async () => {
  const now = new Date("2026-12-31T08:00:00Z");
  const hashes = await periodHashes(PEPPER, "203.0.113.9", now);
  assert.deepEqual(hashes, {
    day: reference(PEPPER, "d:2026-12-31|203.0.113.9"),
    week: reference(PEPPER, "w:2026-W53|203.0.113.9"),
    month: reference(PEPPER, "m:2026-12|203.0.113.9"),
  });
  for (const value of Object.values(hashes)) assert.match(value, /^[0-9a-f]{16}$/);
  const v6 = await periodHashes(PEPPER, "2001:db8:1:2:aaaa::1", now);
  assert.equal(v6.day, reference(PEPPER, "d:2026-12-31|2001:db8:1:2::/64"));
});

test("deterministic within a period, rotating across periods and salts", async () => {
  const ip = "198.51.100.23";
  const monday = await periodHashes(S, ip, new Date("2026-12-07T01:00:00Z"));
  const mondayLater = await periodHashes(S, ip, new Date("2026-12-07T22:00:00Z"));
  const tuesday = await periodHashes(S, ip, new Date("2026-12-08T01:00:00Z"));
  const nextWeek = await periodHashes(S, ip, new Date("2026-12-14T01:00:00Z"));
  const nextMonth = await periodHashes(S, ip, new Date("2027-01-04T01:00:00Z"));
  assert.deepEqual(monday, mondayLater);
  assert.notEqual(tuesday.day, monday.day);
  assert.equal(tuesday.week, monday.week);
  assert.equal(tuesday.month, monday.month);
  assert.notEqual(nextWeek.week, monday.week);
  assert.equal(nextWeek.month, monday.month);
  assert.notEqual(nextMonth.month, monday.month);
  // The three periods never share a hash, even on one day.
  assert.equal(new Set([monday.day, monday.week, monday.month]).size, 3);
  const otherSalt = await periodHashes(T, ip, new Date("2026-12-07T01:00:00Z"));
  assert.notEqual(otherSalt.day, monday.day);
  const otherIp = await periodHashes(S, "198.51.100.24", new Date("2026-12-07T01:00:00Z"));
  assert.notEqual(otherIp.day, monday.day);
});

test("a salt counts only when 32+ characters once trimmed", async () => {
  const now = new Date("2026-12-09T00:00:00Z");
  const empty = { day: "", week: "", month: "" };
  for (const salt of [undefined, "", " ", "\n\t ", "a", "a".repeat(31), `  ${"a".repeat(31)}  `, `\t${"b".repeat(31)}\n`]) {
    assert.equal(usableSalt(salt), null, JSON.stringify(salt));
    assert.deepEqual(await periodHashes(salt, "203.0.113.9", now), empty, JSON.stringify(salt));
  }
  const salt = "c".repeat(32);
  assert.equal(usableSalt(salt), salt);
  assert.equal(usableSalt(`  ${salt}\n`), salt);
  // A padded salt keys exactly like the trimmed one.
  const padded = await periodHashes(`  ${salt}\n`, "203.0.113.9", now);
  assert.equal(padded.day, createHmac("sha256", salt).update("d:2026-12-09|203.0.113.9").digest("hex").slice(0, 16));
  assert.deepEqual(padded, await periodHashes(salt, "203.0.113.9", now));
});

test("a failed key import gives empty hashes and is not kept", async () => {
  const now = new Date("2026-12-09T00:00:00Z");
  const salt = "fresh-salt-never-used-elsewhere-0123456789";
  const subtle = crypto.subtle as unknown as { importKey: (...args: unknown[]) => Promise<unknown> };
  const original = subtle.importKey;
  let calls = 0;
  subtle.importKey = () => {
    calls++;
    return Promise.reject(new Error("no key"));
  };
  try {
    assert.deepEqual(await periodHashes(salt, "203.0.113.9", now), { day: "", week: "", month: "" });
  } finally {
    subtle.importKey = original;
  }
  assert.equal(calls, 1);
  // The rejection was not cached: the next request imports again and hashes.
  const hashes = await periodHashes(salt, "203.0.113.9", now);
  assert.equal(hashes.day, createHmac("sha256", salt).update("d:2026-12-09|203.0.113.9").digest("hex").slice(0, 16));
});

test("no salt or no address: empty hashes, never the address", async () => {
  const now = new Date("2026-12-09T00:00:00Z");
  assert.deepEqual(await periodHashes(undefined, "203.0.113.9", now), { day: "", week: "", month: "" });
  assert.deepEqual(await periodHashes("", "203.0.113.9", now), { day: "", week: "", month: "" });
  assert.deepEqual(await periodHashes(S, null, now), { day: "", week: "", month: "" });
  assert.deepEqual(await periodHashes(S, "not an address", now), { day: "", week: "", month: "" });
  const hashes = await periodHashes(S, "203.0.113.9", now);
  // Only 16 hex characters each: no dots, no colons, no address.
  for (const value of Object.values(hashes)) assert.match(value, /^[0-9a-f]{16}$/);
  assert.ok(!JSON.stringify(hashes).includes("203.0.113.9"));
});

test("the cohort hash is HMAC-SHA256(salt, c|address), cut to 16 hex characters, on the same address as the others", async () => {
  assert.equal(await cohortHash(PEPPER, "203.0.113.9"), reference(PEPPER, "c|203.0.113.9"));
  assert.match(await cohortHash(PEPPER, "203.0.113.9"), /^[0-9a-f]{16}$/);
  // An IPv6 address is its /64: every interface id in it is one Hub, the next /64 another.
  const v6 = reference(PEPPER, "c|2001:db8:1:2::/64");
  for (const ip of ["2001:db8:1:2::1", "2001:db8:1:2:aaaa:bbbb:cccc:dddd", "2001:DB8:0001:0002::9"]) assert.equal(await cohortHash(PEPPER, ip), v6, ip);
  assert.notEqual(await cohortHash(PEPPER, "2001:db8:1:3::1"), v6);
  // IPv4 written as IPv6 is that IPv4.
  assert.equal(await cohortHash(PEPPER, "::ffff:203.0.113.9"), await cohortHash(PEPPER, "203.0.113.9"));
  assert.notEqual(await cohortHash(PEPPER, "203.0.113.10"), await cohortHash(PEPPER, "203.0.113.9"));
  assert.notEqual(await cohortHash(S, "203.0.113.9"), await cohortHash(PEPPER, "203.0.113.9"));
});

test("the cohort hash is empty without a salt of 32+ characters or an address", async () => {
  for (const salt of [undefined, "", " ", "a", "a".repeat(31), `  ${"a".repeat(31)}\n`]) assert.equal(await cohortHash(salt, "203.0.113.9"), "", JSON.stringify(salt));
  for (const ip of [null, "", "unknown", "300.1.1.1"]) assert.equal(await cohortHash(S, ip), "", String(ip));
  const salt = "c".repeat(32);
  assert.equal(await cohortHash(`  ${salt}\n`, "203.0.113.9"), reference(salt, "c|203.0.113.9"));
});

test("the two salts keep a key each: neither evicts the other, nor hashes for it", async () => {
  const rotating = "rotating-salt-of-this-test-0123456789";
  const cohort = "cohort-salt-of-this-test-0123456789ab";
  const now = new Date("2026-12-09T00:00:00Z");
  const subtle = crypto.subtle as unknown as { importKey: (...args: unknown[]) => Promise<unknown> };
  const original = subtle.importKey;
  const imported: string[] = [];
  subtle.importKey = (...args) => {
    imported.push(new TextDecoder().decode(args[1] as Uint8Array));
    return original.apply(crypto.subtle, args);
  };
  try {
    for (let i = 0; i < 3; i++) {
      assert.equal((await periodHashes(rotating, "203.0.113.9", now)).day, reference(rotating, "d:2026-12-09|203.0.113.9"));
      assert.equal(await cohortHash(cohort, "203.0.113.9"), reference(cohort, "c|203.0.113.9"));
    }
  } finally {
    subtle.importKey = original;
  }
  assert.deepEqual(imported, [rotating, cohort]);
});

test("a cohort key that cannot be made, or cannot sign, gives an empty hash and never throws", async () => {
  const salt = "cohort-salt-that-fails-once-0123456789";
  const subtle = crypto.subtle as unknown as { importKey: (...args: unknown[]) => Promise<unknown>; sign: (...args: unknown[]) => Promise<unknown> };
  for (const method of ["importKey", "sign"] as const) {
    const original = subtle[method];
    subtle[method] = () => Promise.reject(new Error("no key"));
    try {
      assert.equal(await cohortHash(salt, "203.0.113.9"), "", method);
    } finally {
      subtle[method] = original;
    }
    assert.equal(await cohortHash(salt, "203.0.113.9"), reference(salt, "c|203.0.113.9"), `after ${method}`);
  }
});
