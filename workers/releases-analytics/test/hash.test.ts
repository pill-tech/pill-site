// Rotating address hashes: ISO weeks, the exact HMAC input, rotation, and
// that nothing of the raw address comes back out.

import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";

import { addressForHash, dayKey, isoWeekKey, monthKey, periodHashes } from "../src/hash.ts";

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
  const hashes = await periodHashes("pepper", "203.0.113.9", now);
  assert.deepEqual(hashes, {
    day: reference("pepper", "d:2026-12-31|203.0.113.9"),
    week: reference("pepper", "w:2026-W53|203.0.113.9"),
    month: reference("pepper", "m:2026-12|203.0.113.9"),
  });
  for (const value of Object.values(hashes)) assert.match(value, /^[0-9a-f]{16}$/);
  const v6 = await periodHashes("pepper", "2001:db8:1:2:aaaa::1", now);
  assert.equal(v6.day, reference("pepper", "d:2026-12-31|2001:db8:1:2::/64"));
});

test("deterministic within a period, rotating across periods and salts", async () => {
  const ip = "198.51.100.23";
  const monday = await periodHashes("s", ip, new Date("2026-12-07T01:00:00Z"));
  const mondayLater = await periodHashes("s", ip, new Date("2026-12-07T22:00:00Z"));
  const tuesday = await periodHashes("s", ip, new Date("2026-12-08T01:00:00Z"));
  const nextWeek = await periodHashes("s", ip, new Date("2026-12-14T01:00:00Z"));
  const nextMonth = await periodHashes("s", ip, new Date("2027-01-04T01:00:00Z"));
  assert.deepEqual(monday, mondayLater);
  assert.notEqual(tuesday.day, monday.day);
  assert.equal(tuesday.week, monday.week);
  assert.equal(tuesday.month, monday.month);
  assert.notEqual(nextWeek.week, monday.week);
  assert.equal(nextWeek.month, monday.month);
  assert.notEqual(nextMonth.month, monday.month);
  // The three periods never share a hash, even on one day.
  assert.equal(new Set([monday.day, monday.week, monday.month]).size, 3);
  const otherSalt = await periodHashes("t", ip, new Date("2026-12-07T01:00:00Z"));
  assert.notEqual(otherSalt.day, monday.day);
  const otherIp = await periodHashes("s", "198.51.100.24", new Date("2026-12-07T01:00:00Z"));
  assert.notEqual(otherIp.day, monday.day);
});

test("no salt or no address: empty hashes, never the address", async () => {
  const now = new Date("2026-12-09T00:00:00Z");
  assert.deepEqual(await periodHashes(undefined, "203.0.113.9", now), { day: "", week: "", month: "" });
  assert.deepEqual(await periodHashes("", "203.0.113.9", now), { day: "", week: "", month: "" });
  assert.deepEqual(await periodHashes("s", null, now), { day: "", week: "", month: "" });
  assert.deepEqual(await periodHashes("s", "not an address", now), { day: "", week: "", month: "" });
  const hashes = await periodHashes("s", "203.0.113.9", now);
  // Only 16 hex characters each: no dots, no colons, no address.
  for (const value of Object.values(hashes)) assert.match(value, /^[0-9a-f]{16}$/);
  assert.ok(!JSON.stringify(hashes).includes("203.0.113.9"));
});
