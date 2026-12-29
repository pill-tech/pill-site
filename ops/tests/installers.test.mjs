// public/install.sh and public/install.ps1 are pill/scripts/ from pill-tech/pill, byte for byte: ops/installers.json
// names the commit and each file's SHA-256 and size, `_headers` serves both as text, and build-flagship --check fails
// on any drift. They are what pill.dev serves when the stable release's own scripts cannot be read
// (workers/site-analytics/src/releases.ts). Standard library only. Run: node --test ops/tests/installers.test.mjs

import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {cpSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const NAMES = {'install.sh': 'pill/scripts/install.sh', 'install.ps1': 'pill/scripts/install.ps1'};
const shipped = Object.fromEntries(Object.keys(NAMES).map(n => [n, readFileSync(join(root, 'public', n))]));
const ledger = JSON.parse(readFileSync(join(root, 'ops', 'installers.json'), 'utf8'));
const headers = readFileSync(join(root, 'public', '_headers'), 'utf8');
const sha256 = b => createHash('sha256').update(b).digest('hex');

/** A copy of the site (no workers but the one file the build reads, no .git), changed by `edit(dir)`, checked with --check. */
function check(edit) {
  const dir = mkdtempSync(join(tmpdir(), 'pill-installers-'));
  try {
    for (const part of ['src', 'public', 'ops', 'workers/site-analytics/wrangler.toml']) cpSync(join(root, part), join(dir, part), {recursive: true});
    edit(dir);
    const run = spawnSync(process.execPath, [join(dir, 'ops', 'build-flagship.mjs'), '--check'], {encoding: 'utf8'});
    return {status: run.status, out: run.stdout + run.stderr};
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
}
const put = (rel, data) => dir => writeFileSync(join(dir, rel), data);
const ledgerAs = l => put('ops/installers.json', JSON.stringify(l, null, 2) + '\n');
const withFile = (name, patch) => ({...ledger, files: {...ledger.files, [name]: {...ledger.files[name], ...patch}}});

test('ops/installers.json: pill-tech/pill at a full commit, both installers from pill/scripts/', () => {
  assert.equal(ledger.repo, 'pill-tech/pill');
  assert.match(ledger.commit, /^[0-9a-f]{40}$/);
  assert.deepEqual(Object.keys(ledger.files).sort(), Object.keys(NAMES).sort());
  for (const [name, path] of Object.entries(NAMES)) {
    assert.equal(ledger.files[name].path, path);
    assert.equal(shipped[name].length, ledger.files[name].bytes, name);
    assert.equal(sha256(shipped[name]), ledger.files[name].sha256, name);
  }
});

test('the shipped installers are whole: release keys inside, install.sh run from main on its last line', () => {
  for (const name of Object.keys(NAMES))
    assert.match(shipped[name].toString('utf8'), /^# BEGIN PILL RELEASE KEYS\r?\n[\s\S]*\n# END PILL RELEASE KEYS\r?$/m, name);
  const sh = shipped['install.sh'].toString('utf8');
  assert.ok(sh.startsWith('#!/usr/bin/env bash\n'));
  assert.ok(sh.endsWith('\nmain "$@"\n'));
  // The lines README.md gives.
  assert.ok(sh.includes("curl --proto '=https' --tlsv1.2 -fsSL https://pill.dev/install.sh | bash -s -- --hub"));
  assert.ok(shipped['install.ps1'].toString('utf8').includes('irm https://pill.dev/install.ps1 | iex'));
});

test('_headers serves both as text/plain with charset, under the site-wide nosniff', () => {
  for (const name of Object.keys(NAMES)) assert.ok(headers.includes(`\n/${name}\n  Content-Type: text/plain; charset=utf-8\n`), name);
  assert.match(headers, /^\/\*\n(?: {2}.*\n)*? {2}X-Content-Type-Options: nosniff\n/m);
});

test('build-flagship --check passes on the shipped installers', () => {
  const {status, out} = check(() => {});
  assert.equal(status, 0, out);
});

const sh = shipped['install.sh'], ps1 = shipped['install.ps1'];
const broken = [
  ['install.sh hand-edited', put('public/install.sh', Buffer.concat([sh, Buffer.from('# edited\n')])), 'public/install.sh: not the bytes ops/installers.json names'],
  ['install.sh one byte changed, same size', put('public/install.sh', Buffer.from(sh.toString('latin1').replace('set -euo pipefail', 'set -euo pipefaiL'), 'latin1')), 'public/install.sh: not the bytes ops/installers.json names'],
  ['install.ps1 hand-edited', put('public/install.ps1', Buffer.concat([ps1, Buffer.from('# edited\n')])), 'public/install.ps1: not the bytes ops/installers.json names'],
  ['install.ps1 with CRLF line ends', put('public/install.ps1', Buffer.from(ps1.toString('latin1').replace(/\n/g, '\r\n'), 'latin1')), 'public/install.ps1: not the bytes ops/installers.json names'],
  ['install.sh removed', dir => unlinkSync(join(dir, 'public/install.sh')), 'public/install.sh is missing'],
  ['install.ps1 removed', dir => unlinkSync(join(dir, 'public/install.ps1')), 'public/install.ps1 is missing'],
  ['the ledger removed', dir => unlinkSync(join(dir, 'ops/installers.json')), 'ops/installers.json is missing'],
  ['a short commit', ledgerAs({...ledger, commit: ledger.commit.slice(0, 7)}), 'ops/installers.json: not pill-tech/pill at a full commit'],
  ['another repository', ledgerAs({...ledger, repo: 'someone/fork'}), 'ops/installers.json: not pill-tech/pill at a full commit'],
  ['another path', ledgerAs(withFile('install.sh', {path: 'crates/cli/tests/fixtures/install.sh'})), 'ops/installers.json: install.sh is not pill/scripts/install.sh'],
  ['install.ps1 not in the ledger', ledgerAs({...ledger, files: {'install.sh': ledger.files['install.sh']}}), 'ops/installers.json: install.ps1 is not pill/scripts/install.ps1'],
  ['install.sh Content-Type rule removed', put('public/_headers', headers.replace('/install.sh\n  Content-Type: text/plain; charset=utf-8\n', '')), '_headers: /install.sh is not served as text/plain; charset=utf-8'],
  ['install.ps1 Content-Type rule removed', put('public/_headers', headers.replace('/install.ps1\n  Content-Type: text/plain; charset=utf-8\n', '')), '_headers: /install.ps1 is not served as text/plain; charset=utf-8'],
];

for (const [name, edit, problem] of broken) {
  test(`build-flagship --check fails: ${name}`, () => {
    const {status, out} = check(edit);
    assert.equal(status, 1, out);
    assert.ok(out.includes(problem), out);
  });
}

test('build-flagship --check fails on an install.sh cut short, even with a matching ledger', () => {
  const cut = sh.subarray(0, sh.indexOf('\nmain() {\n') + 10);
  const {status, out} = check(dir => {
    writeFileSync(join(dir, 'public/install.sh'), cut);
    ledgerAs(withFile('install.sh', {bytes: cut.length, sha256: sha256(cut)}))(dir);
  });
  assert.equal(status, 1, out);
  assert.ok(out.includes('public/install.sh: not a whole installer'), out);
  assert.ok(out.includes('public/install.sh: no release keys block'), out);
});
