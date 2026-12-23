import assert from "node:assert/strict";
import { test } from "node:test";

import { clientAddress } from "../src/client.ts";
import { get } from "./fixtures.ts";

test("clientAddress: IPv4 as is, IPv6 by its /64, anything else unknown", () => {
  const cases: Record<string, string> = {
    "203.0.113.9": "203.0.113.9",
    "2001:db8:1:2:3:4:5:6": "2001:db8:1:2::/64",
    "2001:db8:1:2:ffff::1": "2001:db8:1:2::/64",
    "2001:DB8::1": "2001:db8:0:0::/64",
    "::1": "0:0:0:0::/64",
    "::ffff:203.0.113.9": "203.0.113.9",
    "203.0.113.999": "unknown",
    "1::2::3": "unknown",
    "1:2:3": "unknown",
    "1:2:3:4:5:6:7:8:9": "unknown",
    "12345::": "unknown",
    nonsense: "unknown",
  };
  for (const [ip, want] of Object.entries(cases)) assert.equal(clientAddress(get("/", { "CF-Connecting-IP": ip })), want, ip);
  assert.equal(clientAddress(get("/")), "unknown");
});
