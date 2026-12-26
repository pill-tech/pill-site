// public/oauth/client.json is Pill's OAuth 2.0 Client ID Metadata Document (CIMD): a remote MCP server that only
// takes CIMD clients fetches https://pill.dev/oauth/client.json, and both of the hub's callbacks must be among its
// redirect_uris: the loopback one and the hosted https://app.pill.link/oauth/callback. It is a public client
// (token_endpoint_auth_method "none", no secret), kept in public/ by hand like the installers so a landing rebuild
// never drops it, and `_headers` serves it as JSON for an hour.
// Standard library only. Run: node --test ops/tests/cimd.test.mjs

import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const raw = readFileSync(join(root, 'public', 'oauth', 'client.json'), 'utf8');
const doc = JSON.parse(raw);
const headers = readFileSync(join(root, 'public', '_headers'), 'utf8');

// The hub's loopback callback, never dropped, and the hosted one, matched exactly.
const LOOPBACK = 'http://127.0.0.1:51180/';
const HOSTED = 'https://app.pill.link/oauth/callback';

// The whole document for this URL, both callbacks and the name "Pill", keys in the spec's order.
const WANT = {
  client_id: 'https://pill.dev/oauth/client.json',
  client_name: 'Pill',
  redirect_uris: [LOOPBACK, HOSTED],
  grant_types: ['authorization_code', 'refresh_token'],
  response_types: ['code'],
  token_endpoint_auth_method: 'none',
};

/** `_headers` read as Cloudflare Pages reads it: trimmed lines, `#` and blank lines skipped, a path opens a rule. */
function rules(text) {
  const out = new Map();
  let block = null;
  for (const line of text.split('\n').map(l => l.replace(/\r$/, '').trim())) {
    if (!line || line.startsWith('#')) continue;
    if (/^([^\s]+:\/\/|\/)/.test(line)) { block = line; if (!out.has(block)) out.set(block, []); continue; }
    if (block !== null) out.get(block).push(line);
  }
  return out;
}

test('client.json: a JSON object with exactly the CIMD fields the hub sends', () => {
  assert.equal(typeof doc, 'object');
  assert.ok(doc !== null && !Array.isArray(doc));
  assert.equal(doc.client_id, 'https://pill.dev/oauth/client.json');
  assert.equal(doc.client_name, 'Pill');
  assert.deepEqual(doc.redirect_uris, ['http://127.0.0.1:51180/', 'https://app.pill.link/oauth/callback']);
  assert.deepEqual([...doc.grant_types].sort(), ['authorization_code', 'refresh_token']);
  assert.deepEqual(doc.response_types, ['code']);
  assert.equal(doc.token_endpoint_auth_method, 'none');
  assert.deepEqual(Object.keys(doc).sort(), Object.keys(WANT).sort());
});

test('client.json: the loopback callback stays listed beside the hosted one', () => {
  assert.ok(doc.redirect_uris.includes(LOOPBACK), 'the loopback callback was dropped');
  assert.ok(doc.redirect_uris.includes(HOSTED), 'the hosted callback is missing');
});

test('client.json: a public client, with no secret', () => {
  assert.ok(!('client_secret' in doc));
  assert.ok(!('client_secret_expires_at' in doc));
});

test('client.json: the client_id is the URL it is served at', () => {
  const url = new URL(doc.client_id);
  assert.equal(url.protocol, 'https:');
  assert.equal(url.host, 'pill.dev');
  assert.equal(url.pathname, '/oauth/client.json');
});

test('client.json: pretty-printed with 2 spaces and a trailing newline, keys in the spec\'s order', () => {
  assert.equal(raw, JSON.stringify(WANT, null, 2) + '\n');
});

test('_headers: /oauth/client.json is served as JSON with charset, cached for an hour', () => {
  const rule = rules(headers).get('/oauth/client.json');
  assert.ok(rule, 'no /oauth/client.json rule');
  assert.ok(rule.includes('Content-Type: application/json; charset=utf-8'));
  assert.ok(rule.includes('Cache-Control: public, max-age=3600'));
});

test('build-flagship --check passes with client.json in public/', () => {
  const run = spawnSync(process.execPath, [join(root, 'ops', 'build-flagship.mjs'), '--check'], {encoding: 'utf8'});
  assert.equal(run.status, 0, run.stdout + run.stderr);
});
