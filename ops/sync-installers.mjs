#!/usr/bin/env node
// Copies the installers into public/, byte for byte, and records where they came from.
//   node ops/sync-installers.mjs <pill checkout> [rev]
// <pill checkout> is a clone of pill-tech/pill; rev (default origin/main) is the commit to take them from.
// public/install.sh and public/install.ps1 are pill/scripts/install.sh and
// pill/scripts/install.ps1 at that commit, never edited here: ops/installers.json names the commit and
// each file's SHA-256 and size, and `node ops/build-flagship.mjs --check` fails if public/ holds other bytes.
// These copies are the emergency fallback: workers/site-analytics serves the scripts published with the stable
// release first. No release needs this run; a change of release keys does.

import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const REPO = 'pill-tech/pill';
const FILES = {'install.sh': 'pill/scripts/install.sh', 'install.ps1': 'pill/scripts/install.ps1'};
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const [checkout, rev = 'origin/main'] = process.argv.slice(2);
if (!checkout || rev.startsWith('-')) {
  console.error('usage: node ops/sync-installers.mjs <pill checkout> [rev]');
  process.exit(2);
}
const git = (...args) => execFileSync('git', ['-C', checkout, ...args], {maxBuffer: 16 << 20});
const commit = git('rev-parse', '--verify', '--end-of-options', `${rev}^{commit}`).toString().trim();
const files = {};
for (const [name, path] of Object.entries(FILES)) {
  const body = git('show', `${commit}:${path}`);
  const sha256 = createHash('sha256').update(body).digest('hex');
  writeFileSync(join(root, 'public', name), body);
  files[name] = {path, sha256, bytes: body.length};
  console.log(`public/${name}: ${path} at ${commit} (${body.length} bytes, sha256 ${sha256})`);
}
writeFileSync(join(root, 'ops/installers.json'), JSON.stringify({repo: REPO, commit, files}, null, 2) + '\n');
