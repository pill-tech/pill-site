// What the privacy policy promises about oauth.pill.dev, held to the configuration and the
// source: nothing stored, nothing logged. And what workerd needs of the entry module.

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

import * as entry from "../src/index.ts";

const root = new URL("..", import.meta.url);
const toml = readFileSync(new URL("wrangler.toml", root), "utf8").replace(/^\s*#.*$/gm, "");

test("src/index.ts exports only the default handler", () => {
  assert.deepEqual(Object.keys(entry), ["default"]);
  assert.equal(typeof entry.default.fetch, "function");
});

test("wrangler.toml: the two rate limiters are the only bindings", () => {
  const tables = [...toml.matchAll(/^\s*\[+\s*([^\]]+?)\s*\]+/gm)].map((m) => m[1]);
  assert.deepEqual(tables, ["ratelimits", "ratelimits", "observability", "observability.logs"]);
  const keys = [...toml.matchAll(/^\s*([\w.]+)\s*=/gm)].map((m) => m[1]);
  assert.deepEqual(
    [...new Set(keys)].sort(),
    ["compatibility_date", "enabled", "invocation_logs", "main", "name", "namespace_id", "preview_urls", "routes", "send_metrics", "simple", "workers_dev"],
  );
});

test("wrangler.toml: the POSTs that use the secret have the tighter limit", () => {
  const limiters = [...toml.matchAll(/name = "(\w+_LIMITER)"\s+namespace_id = "(\d+)"\s+simple = \{ limit = (\d+), period = 60 \}/g)].map((m) => m.slice(1));
  assert.deepEqual(limiters, [["OAUTH_LIMITER", "7301", "60"], ["OAUTH_TOKEN_LIMITER", "7302", "20"]]);
});

test("wrangler.toml: no logs, no metrics, one route, no other address", () => {
  assert.match(toml, /\[observability\]\s+enabled = false/);
  assert.match(toml, /\[observability\.logs\]\s+enabled = false\s+invocation_logs = false/);
  for (const line of ["send_metrics = false", "workers_dev = false", "preview_urls = false"]) assert.ok(toml.includes(`\n${line}\n`), line);
  assert.ok(toml.includes('routes = [{ pattern = "oauth.pill.dev/*", zone_name = "pill.dev" }]'));
});

test("the source never logs and never calls an accounting API", () => {
  const dir = new URL("src/", root);
  for (const file of readdirSync(dir)) {
    const source = readFileSync(new URL(file, dir), "utf8").replace(/^\s*(?:\/\/|\*|\/\*\*).*$/gm, "");
    assert.doesNotMatch(source, /\bconsole\b/, file);
    assert.doesNotMatch(source, /quickbooks\.api\.intuit\.com/, file);
  }
});
