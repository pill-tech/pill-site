// The pages under /compare/ as they ship: found by crawlers, linked from Support, counted by name, and in step with the integrations.
// Standard library only. Run: node --test ops/tests/compare.test.mjs

import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = f => readFileSync(join(root, f), 'utf8');
const plain = h => h.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

const KEY = 'compare/desktop-agents', PATH = `/${KEY}/`, URL_ = `https://pill.dev${PATH}`;
const page = read(`public${PATH}index.html`), source = read(`src/landing/pages${PATH}index.html`);
const main = page.match(/<main[\s\S]*<\/main>/)[0];
const one = re => { const all = [...page.matchAll(re)]; assert.equal(all.length, 1, String(re)); return all[0][1]; };
// Each part of the comparison: its heading, and its rows as [name, words].
const parts = [...main.matchAll(/<h2(?: id="best-fit")?>([^<]+(?:<[^>]+>[^<]*)*?)<\/h2>\s*<dl class="doc-qa"[^>]*>([\s\S]*?)<\/dl>/g)]
  .map(([, heading, rows]) => [plain(heading), [...rows.matchAll(/<dt>([\s\S]*?)<\/dt><dd>([\s\S]*?)<\/dd>/g)].map(r => [plain(r[1]), plain(r[2])])]);

test('one title, description and canonical address, each short enough to be shown whole', () => {
  const title = one(/<title>([^<]+)<\/title>/g), description = one(/<meta name="description" content="([^"]+)">/g);
  assert.ok(title.length <= 60, `${title.length}`);
  assert.ok(description.length <= 158, `${description.length}`);
  assert.equal(one(/<link rel="canonical" href="([^"]+)">/g), URL_);
  assert.equal(one(/<meta property="og:url" content="([^"]+)">/g), URL_);
  assert.ok(!page.includes('name="robots"'));
});

test('JSON-LD names the page and the way to it from Home', () => {
  const graph = JSON.parse(one(/<script type="application\/ld\+json">\n([\s\S]*?)\n<\/script>/g))['@graph'];
  assert.deepEqual(graph.map(n => n['@type']), ['WebPage', 'BreadcrumbList']);
  assert.equal(graph[0].url, URL_);
  // /compare/ has no page of its own, so the trail does not name one.
  assert.deepEqual(graph[1].itemListElement.map(i => [i.position, i.name, i.item]), [[1, 'Home', 'https://pill.dev/'], [2, 'Compare desktop AI agents', URL_]]);
});

test('two folders down, every address still starts at the root and is served', () => {
  const local = [...page.matchAll(/\b(?:href|src)="([^"]+)"/g)].map(m => m[1]).filter(u => !/^(?:https?:|mailto:|#)/.test(u));
  const sent = read('public/_redirects').split('\n').map(l => l.trim().split(/\s+/)[0]); // /press-kit
  assert.ok(local.length > 10);
  for (const u of local) {
    assert.match(u, /^\/(?!\/)/, u);
    const f = u.replace(/[?#].*$/, '');
    assert.ok(sent.includes(f) || existsSync(join(root, 'public', f.endsWith('/') ? f + 'index.html' : f)), u);
  }
  for (const u of ['/#download', '/integrations/', '/privacy/', '/use-cases/local-first-ai-workspace/']) assert.ok(main.includes(`href="${u}"`), u);
  // What it shares with the other pages is written with {{p}}, never a path of its own.
  assert.ok(!/(?:href|src)="(?:\/|\.)/.test(source));
});

test('its counts are the integrations’ own, so a sync moves them', () => {
  const list = JSON.parse(read('src/landing/data/integrations-manifest.json')).integrations, of = m => list.filter(e => e.mode === m).length;
  const n = {count: list.length, cli: of('cli'), localMcp: of('stdio_mcp'), hostedMcp: of('remote_mcp'), open: list.filter(e => e.sign_in.every(s => s === 'none')).length};
  const text = plain(main);
  // How many need no sign-in is said of the whole catalog, in a sentence of its own: few of them are hosted.
  for (const w of [`${n.count} built in`, `${n.count} built-in, opt-in integrations: ${n.cli} open-source CLI tools, ${n.localMcp} local Model Context Protocol (MCP) servers and ${n.hostedMcp} hosted MCP integrations.`, `Across the catalog, ${n.open} need no sign-in.`, `${n.count} opt-in integrations and zero app telemetry`, `All ${n.count} built-in CLI and MCP connections`])
    assert.ok(text.includes(w), w);
  assert.equal(text.split('need no sign-in').length, 2);
  assert.ok(!page.includes('{{'));
  for (const k of Object.keys(n)) assert.ok(source.includes(`{{${k}}}`), k);
  assert.ok(!/\b\d+ (?:built[- ]in|opt-in|CLI|local M|hosted MCP|open-source CLI|need no)/.test(source), 'a count is typed in by hand');
});

test('the question is answered first, in 40 to 60 words, and names every tool', () => {
  const [, heading, answer] = main.match(/<article class="doc-b">\s*<section class="doc-note" aria-labelledby="direct-answer">\s*<h2 id="direct-answer">([\s\S]*?)<\/h2>\s*<p>([\s\S]*?)<\/p>\s*<\/section>/);
  assert.match(plain(heading), /^How does Pill compare to .+\?$/);
  const words = plain(answer).split(' ').length;
  assert.ok(words >= 40 && words <= 60, `${words} words`);
  for (const name of ['Pill', 'Claude Desktop', 'Claude Code', 'Cursor', 'Goose']) for (const said of [heading, answer]) assert.ok(plain(said).includes(name), name);
});

test('under the answer, one link leads to the choice and one date says when this was checked', () => {
  const [, between] = main.match(/<\/section>([\s\S]*?)<h2>Architecture and shared memory<\/h2>/);
  assert.equal(plain(between.replace(/<span/, ' <span')), 'See when each tool fits best Checked 26 December 2026');
  assert.deepEqual([...main.matchAll(/href="#([^"]+)"/g)].map(m => m[1]), ['best-fit']);
  assert.equal(page.split('id="best-fit"').length, 2);
  assert.ok(main.includes('<h2 id="best-fit">When each tool fits best</h2>'));
});

test('each part says something of all four, in the same order', () => {
  const tools = ['Pill', 'Claude Desktop and Code', 'Cursor (Grok Build)', 'Goose'];
  const compared = parts.slice(0, -1), last = parts.at(-1);
  assert.deepEqual(compared.map(([heading]) => heading), ['Architecture and shared memory', 'AI models and subscriptions', 'Built-in integrations and MCP', 'Approvals, autonomy and project isolation', 'License, platforms, storage and telemetry']);
  for (const [heading, rows] of compared) {
    assert.deepEqual(rows.map(r => r[0]), tools, heading);
    for (const [name, words] of rows) assert.ok(words.length > 40, `${heading}: ${name}`);
  }
  assert.equal(last[0], 'When each tool fits best');
  assert.deepEqual(last[1].map(r => r[0]), tools.map(t => `Choose ${t}`));
  // The site's tables never wrap a cell, which prose this long would need.
  assert.ok(!main.includes('<table'));
});

test('what it says of data and access is no wider than its source', () => {
  const said = (heading, name) => parts.find(p => p[0] === heading)[1].find(r => r[0] === name)[1];
  const data = 'License, platforms, storage and telemetry', access = 'Approvals, autonomy and project isolation';
  // The relay is end-to-end encrypted between a screen and the Hub. A download link is not, as the privacy policy says too.
  assert.ok(said(data, 'Pill').includes('Traffic between your phone or browser and your Hub is end-to-end encrypted. Temporary file download links use HTTPS and the relay can read those files in transit.'));
  assert.match(main, /<dd>MIT License\.(?:(?!<\/dd>)[\s\S])*<a href="\/privacy\/">privacy policy<\/a>\.<\/p><\/dd>/);
  assert.ok(plain(read('public/privacy/index.html')).includes('file download links are not end-to-end encrypted'));
  assert.ok(said(data, 'Goose').includes('GOOSE_TELEMETRY_ENABLED=false'));
  assert.ok(said(data, 'Claude Desktop and Code').includes('Automatic redacted error reports depend on your plan, version and connection.'));
  // It is the Cloud Agents' conversations that are kept, not all of them.
  assert.ok(said(data, 'Cursor (Grok Build)').includes('Cloud Agents run in isolated VMs. Grok Build keeps their encrypted conversations indefinitely by default. You can delete them.'));
  assert.ok(said(access, 'Goose').endsWith('The Goose server runs tools with your OS account’s permissions, without an OS sandbox.'));
  // Claims that did not hold when they were checked, and praise nobody measured.
  assert.ok(!/encrypted pill\.link relay|GOOSE_DISABLE_TELEMETRY|over 70|fast switching|lightweight/i.test(plain(main)));
});

test('each tool it is compared with has its own maker’s pages as sources, each linked once', () => {
  const away = [...main.matchAll(/<a href="(https:[^"]+)">/g)].map(m => new URL(m[1])).filter(u => !u.hostname.endsWith('pill.dev'));
  const hosts = {Claude: ['code.claude.com', 'support.claude.com'], Cursor: ['forum.cursor.com', 'docs.grok.com'], Goose: ['goose-docs.ai']};
  for (const [tool, own] of Object.entries(hosts)) assert.ok(away.filter(u => own.includes(u.hostname)).length >= 4, tool);
  assert.deepEqual(away.filter(u => !Object.values(hosts).flat().includes(u.hostname)).map(String), []);
  assert.equal(new Set(away.map(String)).size, away.length);
});

test('both install buttons go to the download, under names the growth report counts as an install', () => {
  const buttons = [...main.matchAll(/<a\b[^>]*\bhref="\/#download"[^>]*>/g)].map(m => m[0].match(/data-track="([^"]+)"/)?.[1]);
  assert.deepEqual(buttons, ['cta:compare-install', 'cta:compare-install-end']);
  // One of them is in Signal; the last stands on a line of its own, ahead of what else there is to read.
  assert.equal(main.split('class="button signal"').length, 2);
  assert.match(main, /<p class="actions"[^>]*><a [^>]*data-track="cta:compare-install-end"[^>]*>(?:(?!<\/a>).)*<\/a><\/p>\s*<dl class="doc-qa"[^>]*>(?:(?!<h2)[\s\S])*<\/article>/);
  const globs = [...read('ops/growth/aeo.py').matchAll(/target GLOB '(cta:\*-install[^']*)'/g)].map(m => new RegExp('^' + m[1].replaceAll('*', '.*') + '$'));
  assert.equal(globs.length, 2);
  for (const b of buttons) assert.ok(globs.some(g => g.test(b)), b);
  assert.equal(page.split('/assets/analytics.js?v=').length, 2);
});

test('it offers nothing of Pill’s that is not there yet', () => {
  const text = plain(main);
  assert.ok(text.includes('Runs on macOS and Linux (Windows isn’t supported yet)') && main.includes('href="https://fdroid.pill.dev/"'));
  assert.ok(!/App Store|Google Play|coming soon|\bPill \d/i.test(text));
});

test('Support, the sitemap and llms.txt each link to it once', () => {
  const support = read('public/support/index.html'), data = [...support.match(/<h2>Your data<\/h2>([\s\S]*?)<\/article>/)[1].matchAll(/<p>([\s\S]*?)<\/p>/g)].map(m => m[1]);
  assert.equal(support.split(`href="${PATH}"`).length, 2);
  // It stands after what the Hub stores, in a paragraph of its own, and is not counted as a link away.
  assert.equal(data.length, 2);
  assert.ok(data[1].includes(`<a href="${PATH}">Compare desktop AI agents</a>`) && !data[1].includes('data-outbound'));
  assert.equal(read('public/sitemap.xml').split(`<loc>${URL_}</loc>`).length, 2);
  assert.equal(read('public/llms.txt').split(`](${URL_})`).length, 2);
});
