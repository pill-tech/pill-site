// The locked WAE row and the field sanitizers.

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  asOs,
  asTheme,
  asViewport,
  clampEngaged,
  cleanCountry,
  cleanPath,
  cleanReferrerHost,
  cleanTarget,
  cleanUtm,
  EVENTS,
  eventTarget,
  eventValue,
  HANDOFF_TARGETS,
  isEvent,
  type Row,
  toDataPoint,
} from "../src/schema.ts";

const row: Row = {
  event: "click",
  path: "/",
  target: "dl2:mac",
  referrerHost: "news.ycombinator.com",
  utmSource: "hn",
  utmMedium: "social",
  utmCampaign: "launch",
  country: "EE",
  os: "mac",
  theme: "dark",
  viewport: "desktop",
  sessionHash: "0123456789abcdef",
  value: 1,
  engagedMs: 0,
};

test("the data point has the locked column order", () => {
  assert.deepEqual(toDataPoint(row), {
    indexes: ["click"],
    blobs: ["click", "/", "dl2:mac", "news.ycombinator.com", "hn", "social", "launch", "EE", "mac", "dark", "desktop", "0123456789abcdef"],
    doubles: [1, 0],
  });
});

test("the column order stays locked for the new server events", () => {
  for (const event of ["inbound", "email_link", "install_ps1"] as const) {
    const p = toDataPoint({ ...row, event, target: "x", utmSource: "x", utmMedium: "social", utmCampaign: "" });
    assert.deepEqual(p.indexes, [event]);
    assert.deepEqual(p.blobs, [event, "/", "x", "news.ycombinator.com", "x", "social", "", "EE", "mac", "dark", "desktop", "0123456789abcdef"]);
    assert.deepEqual(p.doubles, [1, 0]);
    assert.equal(p.blobs.length, 12);
  }
});

test("the event allowlist", () => {
  // Append only: the growth collector and rollups read names, but the order is the history.
  assert.deepEqual([...EVENTS], [
    "pageview",
    "click",
    "copy",
    "scroll",
    "engaged",
    "outbound",
    "demo",
    "download",
    "install_sh",
    "inbound",
    "email_link",
    "handoff",
    "install_ps1",
  ]);
  assert.ok(isEvent("handoff"));
  assert.ok(isEvent("install_ps1"));
  assert.ok(isEvent("inbound"));
  assert.ok(isEvent("email_link"));
  for (const e of EVENTS) assert.ok(Buffer.byteLength(e) <= 96);
  assert.ok(isEvent("pageview"));
  assert.ok(!isEvent("PAGEVIEW"));
  assert.ok(!isEvent("purchase"));
  assert.ok(!isEvent(1));
});

test("a handoff carries one of its fixed targets or nothing at all", () => {
  assert.deepEqual([...HANDOFF_TARGETS], [
    "hero:shared", "hero:copy-error", "hero:send-error",
    "download:shared", "download:copy-error", "download:send-error",
  ]);
  for (const t of HANDOFF_TARGETS) {
    assert.equal(eventTarget("handoff", t), t);
    assert.equal(cleanTarget(t), t);
  }
  for (const bad of ["", "hero", "hero:cancelled", "HERO:SHARED", " hero:shared", "hero:send-error:me@example.com", "footer:shared", 1, null, undefined, {}])
    assert.equal(eventTarget("handoff", bad), undefined, String(bad));
  // Every other event keeps the open, cleaned target it always had.
  assert.equal(eventTarget("click", "CTA:Hero Email"), "cta:hero_email");
  assert.equal(eventTarget("pageview", undefined), "");
});

test("paths lose query and hash and are capped at 128", () => {
  assert.equal(cleanPath("/privacy/?utm_source=x#top"), "/privacy/");
  assert.equal(cleanPath("https://evil.example/a/b?x"), "/a/b");
  assert.equal(cleanPath("//evil.example/x"), "/x");
  assert.equal(cleanPath(""), "/");
  assert.equal(cleanPath(42), "/");
  assert.equal(cleanPath("/" + "a".repeat(300)).length, 128);
  assert.equal(cleanPath("/a b\n"), "/a%20b");
});

test("targets are lowercase, a small alphabet, at most 96", () => {
  assert.equal(cleanTarget("DL2:Mac"), "dl2:mac");
  assert.equal(cleanTarget("github.com/pill-tech/pill"), "github.com/pill-tech/pill");
  assert.equal(cleanTarget("<script>alert(1)</script>"), "_script_alert_1_/script_");
  assert.equal(cleanTarget("x".repeat(200)).length, 96);
  assert.equal(cleanTarget(undefined), "");
});

test("utm values are lowercase, at most 64", () => {
  assert.equal(cleanUtm("  Hacker News "), "hacker_news");
  assert.equal(cleanUtm("Launch-2026.12"), "launch-2026.12");
  assert.equal(cleanUtm("é€!"), "");
  assert.equal(cleanUtm("a".repeat(100)).length, 64);
  assert.equal(cleanUtm(null), "");
});

test("referrer hosts are external hostnames only", () => {
  const own = ["pill.dev", "pill-site.pages.dev"];
  assert.equal(cleanReferrerHost("https://www.Google.com/search?q=secret", own), "google.com");
  assert.equal(cleanReferrerHost("news.ycombinator.com", own), "news.ycombinator.com");
  assert.equal(cleanReferrerHost("https://pill.dev/privacy/", own), "");
  assert.equal(cleanReferrerHost("https://www.pill.dev/", own), "");
  assert.equal(cleanReferrerHost("https://abc.pill-site.pages.dev/", own), "");
  assert.equal(cleanReferrerHost("android-app://com.slack", own), "");
  assert.equal(cleanReferrerHost("localhost", own), "");
  assert.equal(cleanReferrerHost("", own), "");
  assert.equal(cleanReferrerHost("https://user:pw@example.com:8443/x", own), "example.com");
});

test("country is ISO-2 or XX", () => {
  assert.equal(cleanCountry("ee"), "EE");
  assert.equal(cleanCountry("T1"), "T1");
  assert.equal(cleanCountry(undefined), "XX");
  assert.equal(cleanCountry("EST"), "XX");
});

test("enums fall back safely", () => {
  assert.equal(asOs("mac"), "mac");
  assert.equal(asOs("beos"), undefined);
  assert.equal(asTheme("dark"), "dark");
  assert.equal(asTheme("sepia"), "unknown");
  assert.equal(asViewport("tablet"), "tablet");
  assert.equal(asViewport(3), "unknown");
});

test("values: scroll milestones only, else 1", () => {
  assert.equal(eventValue("pageview", 99), 1);
  for (const m of [25, 50, 75, 100]) assert.equal(eventValue("scroll", m), m);
  assert.equal(eventValue("scroll", 33), undefined);
  assert.equal(eventValue("scroll", "50"), undefined);
});

test("engaged_ms is clamped to an hour, and 0 for other events", () => {
  assert.equal(clampEngaged("engaged", 1234.6), 1235);
  assert.equal(clampEngaged("engaged", -5), 0);
  assert.equal(clampEngaged("engaged", 9e9), 3_600_000);
  assert.equal(clampEngaged("engaged", Number.NaN), 0);
  assert.equal(clampEngaged("click", 5000), 0);
});
