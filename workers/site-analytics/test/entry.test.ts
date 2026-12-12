// workerd reads every named export of the main module as an entrypoint and refuses
// to start on a constant or a plain function (found by `wrangler dev`): keep it to the
// default handler and the Durable Object class wrangler.toml binds.

import assert from "node:assert/strict";
import { test } from "node:test";

import * as entry from "../src/index.ts";

test("src/index.ts exports only the default handler and the EmailQuota class", () => {
  assert.deepEqual(Object.keys(entry).sort(), ["EmailQuota", "default"]);
  assert.equal(typeof entry.default.fetch, "function");
  assert.equal(typeof entry.EmailQuota, "function");
  assert.equal(typeof entry.EmailQuota.prototype.fetch, "function");
});
