import assert from "node:assert/strict";
import { test } from "node:test";

import { isAllowedReturnUrl, returnUrlOf } from "../src/return-url.ts";
import { stateFor } from "./fixtures.ts";

const ALLOWED = [
  "http://127.0.0.1:7777/oauth/remote-mcp/callback",
  "http://127.0.0.1:7777/callback",
  "http://localhost:5173/oauth/remote-mcp/callback",
  "http://localhost:5173/callback",
  "http://[::1]:8080/oauth/remote-mcp/callback",
  "http://[::1]:8080/callback",
  "http://127.0.0.1:1/callback",
  "http://[::1]:65535/callback",
  "http://127.0.0.1:51180/",
];

const REFUSED: Record<string, string[]> = {
  // Anyone can get a public *.ts.net name (Tailscale Funnel), and no pill.link host is a Hub.
  "a hosted name, ours included": [
    "https://hub.ts.net/oauth/remote-mcp/callback",
    "https://hub.tail1234.ts.net/oauth/remote-mcp/callback",
    "https://attacker.tail99999.ts.net/oauth/remote-mcp/callback",
    "https://app.pill.link/oauth/remote-mcp/callback",
    "https://hub-1.pill.link/oauth/remote-mcp/callback",
    "https://cards.pill.link/oauth/remote-mcp/callback",
    "https://xn--80ak6aa92e.pill.link/oauth/remote-mcp/callback",
    "https://pill.link/oauth/remote-mcp/callback",
    "https://pill.dev/oauth/remote-mcp/callback",
    "https://oauth.pill.dev/intuit/callback",
  ],
  "another domain": [
    "https://evil.com/oauth/remote-mcp/callback",
    "https://evil.com/callback",
    "https://pill.link.evil.com/oauth/remote-mcp/callback",
    "https://app.pill.link.evil.com/oauth/remote-mcp/callback",
    "https://hub.tail/oauth/remote-mcp/callback",
    "https://hub.example.com/oauth/remote-mcp/callback",
    "//evil.com/oauth/remote-mcp/callback",
  ],
  "userinfo": [
    "http://127.0.0.1@evil.com/callback",
    "http://127.0.0.1:7777@evil.com/callback",
    "http://user@127.0.0.1:7777/callback",
    "http://user:pass@127.0.0.1:7777/callback",
    "http://@127.0.0.1:7777/callback",
    "https://app.pill.link@evil.com/oauth/remote-mcp/callback",
    "https://evil.com%40app.pill.link/oauth/remote-mcp/callback",
  ],
  "another scheme": [
    "javascript:alert(1)",
    "javascript://127.0.0.1:7777/callback",
    "data:text/html,hi",
    "file:///callback",
    "ftp://127.0.0.1:7777/callback",
    "pill://127.0.0.1:7777/callback",
    "https://127.0.0.1:7777/callback",
    "https://127.0.0.1:7777/oauth/remote-mcp/callback",
    "https://localhost:7777/callback",
    "https://127.0.0.1:51180/",
    "http://app.pill.link/oauth/remote-mcp/callback",
    "http://hub.tail1234.ts.net/oauth/remote-mcp/callback",
  ],
  "another path": [
    "http://127.0.0.1:7777/",
    "http://127.0.0.1:51181/",
    "http://localhost:51180/",
    "http://127.0.0.1:7777/callback/",
    "http://127.0.0.1:7777/callback/extra",
    "http://127.0.0.1:7777/callback/../evil",
    "http://127.0.0.1:7777/evil/../callback",
    "http://127.0.0.1:7777/evil/%2e%2e/callback",
    "http://127.0.0.1:7777//callback",
    "http://127.0.0.1:7777/%63allback",
    "http://127.0.0.1:7777/oauth/remote-mcp/callback/../../../evil",
    "http://127.0.0.1:7777/oauth/remote-mcp/../evil",
  ],
  "a query or fragment": [
    "http://127.0.0.1:7777/callback?next=https://evil.com",
    "http://127.0.0.1:7777/callback?",
    "http://127.0.0.1:7777/callback#x",
    "http://127.0.0.1:7777/callback#",
    "http://127.0.0.1:51180/?x=1",
  ],
  "another spelling of a host or port": [
    "http://127.0.0.1/callback",
    "http://127.0.0.1:80/callback",
    "http://127.0.0.1:0/callback",
    "http://localhost:0/callback",
    "http://[::1]:0/oauth/remote-mcp/callback",
    "http://127.0.0.1:00/callback",
    "http://127.0.0.1:07777/callback",
    "http://127.0.0.1:65536/callback",
    "http://127.0.0.1:-1/callback",
    "http://127.0.0.1:/callback",
    "http://127.1:7777/callback",
    "http://2130706433:7777/callback",
    "http://0x7f.0.0.1:7777/callback",
    "http://0.0.0.0:7777/callback",
    "http://127.0.0.2:7777/callback",
    "http://192.168.1.4:7777/callback",
    "http://localhost.:7777/callback",
    "http://localhost.evil.com:7777/callback",
    "http://127.0.0.1.evil.com:7777/callback",
    "http://[::]:7777/callback",
    "http://[::ffff:127.0.0.1]:7777/callback",
    "HTTP://127.0.0.1:7777/callback",
    "http://LOCALHOST:7777/callback",
  ],
  "backslashes, whitespace and control characters": [
    "http:\\\\127.0.0.1:7777\\callback",
    "http://evil.com\\@127.0.0.1:7777/callback",
    "http:/127.0.0.1:7777/callback",
    " http://127.0.0.1:7777/callback",
    "http://127.0.0.1:7777/callback\n",
    "http://127.0.0.1:7777/call\tback",
    "http://127.0.0.1:7777/callback\r\nSet-Cookie: a=b",
    "",
    "callback",
  ],
};

test("every allowed return address is allowed, and read back from a state", () => {
  for (const url of ALLOWED) {
    assert.equal(isAllowedReturnUrl(url), true, url);
    assert.equal(returnUrlOf(stateFor(url)), url, url);
  }
});

for (const [why, urls] of Object.entries(REFUSED)) {
  test(`refused: ${why}`, () => {
    for (const url of urls) {
      assert.equal(isAllowedReturnUrl(url), false, JSON.stringify(url));
      assert.equal(returnUrlOf(stateFor(url)), null, JSON.stringify(url));
    }
  });
}

test("state: the nonce is 16 to 128 visible ASCII characters", () => {
  const r = "http://127.0.0.1:7777/callback";
  for (const n of ["n".repeat(16), "n".repeat(128), "!~-_".repeat(4)]) assert.equal(returnUrlOf(stateFor(r, n)), r);
  for (const n of ["", "n".repeat(15), "n".repeat(129), 1234567890123456, null, " ".repeat(16), "0123456789 abcdef", "\u0000".repeat(16), "0123456789abcde\n", "0123456789abcdef\n", "\u007f".repeat(16), "é".repeat(16)]) assert.equal(returnUrlOf(stateFor(r, n)), null, String(n));
});

test("state: only pill1. and the base64url of a JSON object", () => {
  const good = stateFor("http://127.0.0.1:7777/callback");
  const encode = (value: string | Uint8Array): string => "pill1." + Buffer.from(value).toString("base64url");
  const bad = [
    "",
    "pill1.",
    good.slice(6),
    good.replace("pill1.", "pill2."),
    good.replace("pill1.", "PILL1."),
    good + "=",
    good + ".x",
    good + "\n",
    "pill1.!!!!",
    encode("not json"),
    encode("null"),
    encode("[]"),
    encode('"text"'),
    encode("{}"),
    encode('{"n":"0123456789abcdef"}'),
    encode('{"r":"http://127.0.0.1:7777/callback"}'),
    encode('{"n":"0123456789abcdef","r":["http://127.0.0.1:7777/callback"]}'),
    encode(new Uint8Array([0xff, 0xfe, 0x7b, 0x7d])),
    "pill1." + "A".repeat(4096),
  ];
  for (const state of bad) assert.equal(returnUrlOf(state), null, JSON.stringify(state.slice(0, 80)));
});
