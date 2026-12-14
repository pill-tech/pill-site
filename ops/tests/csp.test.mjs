// ops/build-flagship.mjs's CSP checks on public/_headers: the shipped policy passes, and each
// hardened directive taken back, a second, repeated, misplaced or detached policy fails the build.
// The file is read as Cloudflare Pages' parseHeaders.ts reads it (trimmed lines, 2,000-character limit),
// and a file whose indentation reads differently from that, or holds non-ASCII, fails too.
// Standard library only. Run: node --test ops/tests/csp.test.mjs

import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const shipped = readFileSync(join(root, 'public', '_headers'), 'utf8');

/** A copy of the site (no workers, no .git) with `_headers` rewritten, checked with --check. */
function check(headers) {
  const dir = mkdtempSync(join(tmpdir(), 'pill-csp-'));
  try {
    for (const part of ['src', 'public', 'ops']) cpSync(join(root, part), join(dir, part), {recursive: true});
    writeFileSync(join(dir, 'public', '_headers'), headers);
    const run = spawnSync(process.execPath, [join(dir, 'ops', 'build-flagship.mjs'), '--check'], {encoding: 'utf8'});
    return {status: run.status, out: run.stdout + run.stderr};
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
}

const policy = () => shipped.match(/^\s*Content-Security-Policy:(.*)$/m)[1];

test('the shipped policy: one line, object-src and base-uri none, framing none, forms to self', () => {
  const lines = shipped.match(/^\s*Content-Security-Policy:.*$/gm);
  assert.equal(lines.length, 1);
  const directives = Object.fromEntries(policy().split(';').map(d => d.trim().split(/\s+/)).map(([k, ...v]) => [k, v.join(' ')]));
  assert.equal(directives['object-src'], "'none'");
  assert.equal(directives['base-uri'], "'none'");
  assert.equal(directives['frame-ancestors'], "'none'");
  assert.equal(directives['form-action'], "'self'");
  assert.equal(directives['default-src'], "'self'");
  assert.equal(directives['script-src'], "'self'");
});

test('build-flagship --check passes on the shipped _headers', () => {
  const {status, out} = check(shipped);
  assert.equal(status, 0, out);
  assert.match(out, /public\/ matches src\/landing\//);
});

const loosened = [
  ['base-uri back to self', s => s.replace("base-uri 'none'", "base-uri 'self'"), "_headers: CSP base-uri is not 'none'"],
  ['base-uri dropped', s => s.replace(" base-uri 'none';", ''), "_headers: CSP base-uri is not 'none'"],
  ['object-src dropped', s => s.replace("; object-src 'none'", ''), "_headers: CSP object-src is not 'none'"],
  ['object-src self', s => s.replace("object-src 'none'", "object-src 'self'"), "_headers: CSP object-src is not 'none'"],
  ['object-src none plus a host', s => s.replace("object-src 'none'", "object-src 'none' https://evil.example"), "_headers: CSP object-src is not 'none'"],
  ['frame-ancestors self', s => s.replace("frame-ancestors 'none'", "frame-ancestors 'self'"), "_headers: CSP frame-ancestors is not 'none'"],
  ['form-action anywhere', s => s.replace("form-action 'self'", 'form-action *'), "_headers: CSP form-action is not 'self'"],
  ['a second policy line', s => s.replace('/assets/*\n', "/assets/*\n  Content-Security-Policy: default-src *\n"), '_headers: 2 Content-Security-Policy lines, want 1'],
  ['no policy at all', s => s.replace(/^\s*Content-Security-Policy:.*\n/m, ''), '_headers: 0 Content-Security-Policy lines, want 1'],
  ['a second policy line in lower case', s => s.replace('/assets/*\n', "/assets/*\n  content-security-policy: default-src *\n"), '_headers: 2 Content-Security-Policy lines, want 1'],
  // Browsers enforce the first copy of a directive: a later 'none' must not hide an earlier `*`.
  ['object-src and base-uri repeated, loose first', s => s.replace("default-src 'self';", "default-src 'self'; object-src *; base-uri *;"), '_headers: CSP repeats object-src'],
  ['base-uri repeated, loose first', s => s.replace("default-src 'self';", "default-src 'self'; base-uri *;"), '_headers: CSP repeats base-uri'],
  ['a directive repeated in another case', s => s.replace("default-src 'self';", "default-src 'self'; OBJECT-SRC *;"), '_headers: CSP repeats object-src'],
  ['the policy moved under /assets/*', s => {
    const line = s.match(/^\s*Content-Security-Policy:.*\n/m)[0];
    return s.replace(line, '').replace('/assets/*\n', `/assets/*\n${line}`);
  }, '_headers: the Content-Security-Policy is under /assets/*, not /*'],
  ['the policy detached for /privacy/*', s => s + '\n/privacy/*\n  ! Content-Security-Policy\n', '_headers: 1 "! Content-Security-Policy" line(s) strip the policy'],
  ['the policy detached under /*', s => s.replace('  ! Access-Control-Allow-Origin\n', '  ! Access-Control-Allow-Origin\n  ! content-security-policy\n'), '_headers: 1 "! Content-Security-Policy" line(s) strip the policy'],
  // Cloudflare trims each line, so indentation never decides whether a line is a path or a header.
  ['an indented path', s => s.replace('\n/fonts/*\n', '\n  /fonts/*\n'), '_headers: line 14 is an indented path (Cloudflare starts a new rule there)'],
  ['an unindented header', s => s.replace('  X-Frame-Options: DENY\n', 'X-Frame-Options: DENY\n'), '_headers: line 7 is an unindented header (Cloudflare reads it under /*)'],
  ['the policy line unindented', s => s.replace('  Content-Security-Policy:', 'Content-Security-Policy:'), '_headers: line 9 is an unindented header (Cloudflare reads it under /*)'],
  // Read by indentation, the policy would still sit under /*; Cloudflare serves it under /assets/* only.
  ['the policy moved under an indented /assets/*', s => {
    const line = s.match(/^\s*Content-Security-Policy:.*\n/m)[0];
    return s.replace(line, '').replace('/assets/*\n  Cache-Control: public, max-age=3600\n', `  /assets/*\n  Cache-Control: public, max-age=3600\n${line}`);
  }, ['_headers: line 10 is an indented path', '_headers: the Content-Security-Policy is under /assets/*, not /*']],
  ['a header before any path', s => 'Content-Security-Policy: default-src *\n' + s, '_headers: line 1 is a header before any path (Cloudflare ignores it)'],
  // Cloudflare drops a line over 2,000 characters, so a long policy line leaves the site with none.
  ['a policy line over 2,000 characters', s => s.replace("object-src 'none'", "object-src 'none'; report-uri /" + 'x'.repeat(2000)),
    ["_headers: line 9 is 2", "characters, over Cloudflare's 2000 (the line is dropped)", '_headers: 0 Content-Security-Policy lines, want 1']],
  ['a header line of 2,001 characters', s => s.replace('/assets/*\n', `/assets/*\n  ${pad(2001)}\n`), "_headers: line 12 is 2001 characters, over Cloudflare's 2000 (the line is dropped)"],
  ['a non-ASCII header value', s => s.replace('X-Frame-Options: DENY', 'X-Frame-Options: D\u00c9NY'), '_headers: line 7 has a character outside printable ASCII'],
  ['a no-break space in the policy', s => s.replace("default-src 'self';", "default-src\u00a0'self';"), '_headers: line 9 has a character outside printable ASCII'],
];

/** A header line `X-Pad: aaa...` exactly `n` characters long. */
function pad(n) {
  return 'X-Pad: ' + 'a'.repeat(n - 'X-Pad: '.length);
}

for (const [name, edit, problem] of loosened) {
  test(`build-flagship --check fails: ${name}`, () => {
    const headers = edit(shipped);
    assert.notEqual(headers, shipped, 'the edit changed something');
    const {status, out} = check(headers);
    assert.equal(status, 1, out);
    for (const p of [problem].flat()) assert.ok(out.includes(p), `${p}\n--- got:\n${out}`);
  });
}

// What Cloudflare reads the same way as the shipped file still passes.
const harmless = [
  ['a header line of exactly 2,000 characters', s => s.replace('/assets/*\n', `/assets/*\n  ${pad(2000)}\n`)],
  ['tab-indented headers', s => s.replace('  X-Frame-Options: DENY\n', '\tX-Frame-Options: DENY\n')],
  ['trailing spaces on a path line', s => s.replace('/assets/*\n', '/assets/*  \n')],
  ['a non-ASCII comment', s => '# Pill \u2014 caf\u00e9\n' + s],
];

for (const [name, edit] of harmless) {
  test(`build-flagship --check passes: ${name}`, () => {
    const headers = edit(shipped);
    assert.notEqual(headers, shipped, 'the edit changed something');
    const {status, out} = check(headers);
    assert.equal(status, 0, out);
  });
}
