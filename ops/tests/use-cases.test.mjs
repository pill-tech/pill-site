// The pages under /use-cases/ as they ship: found by crawlers, linked from Support, counted by name, and in step with the integrations.
// Standard library only. Run: node --test ops/tests/use-cases.test.mjs

import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = f => readFileSync(join(root, f), 'utf8');
const plain = h => h.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

const KEY = 'use-cases/local-first-ai-workspace', PATH = `/${KEY}/`, URL_ = `https://pill.dev${PATH}`;
const page = read(`public${PATH}index.html`), source = read(`src/landing/pages${PATH}index.html`);
const main = page.match(/<main[\s\S]*<\/main>/)[0];
const one = re => { const all = [...page.matchAll(re)]; assert.equal(all.length, 1, String(re)); return all[0][1]; };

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
  // /use-cases/ has no page of its own, so the trail does not name one.
  assert.deepEqual(graph[1].itemListElement.map(i => [i.position, i.name, i.item]), [[1, 'Home', 'https://pill.dev/'], [2, 'Local-first AI workspace', URL_]]);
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
  for (const u of ['/#download', '/integrations/', '/privacy/', '/support/']) assert.ok(main.includes(`href="${u}"`), u);
  // What it shares with the other pages is written with {{p}}, never a path of its own.
  assert.ok(!/(?:href|src)="(?:\/|\.)/.test(source));
});

test('its counts are the integrations’ own, so a sync moves them', () => {
  const list = JSON.parse(read('src/landing/data/integrations-manifest.json')).integrations, of = m => list.filter(e => e.mode === m).length;
  const n = {count: list.length, cli: of('cli'), localMcp: of('stdio_mcp'), hostedMcp: of('remote_mcp'), open: list.filter(e => e.sign_in.every(s => s === 'none')).length};
  const text = plain(main);
  // How many need no sign-in is said of the whole catalog, in a sentence of its own: few of them are hosted.
  for (const w of [`${n.count} built in`, `${n.count} built-in, opt-in integrations: ${n.cli} open-source CLI tools, ${n.localMcp} local Model Context Protocol (MCP) servers and ${n.hostedMcp} hosted MCP integrations.`, `Across the catalog, ${n.open} need no sign-in.`])
    assert.ok(text.includes(w), w);
  assert.equal(text.split('need no sign-in').length, 2);
  assert.ok(!page.includes('{{'));
  for (const k of Object.keys(n)) assert.ok(source.includes(`{{${k}}}`), k);
  assert.ok(!/\b\d+ (?:built[- ]in|CLI|local M|hosted MCP|open-source CLI|need no)/.test(source), 'a count is typed in by hand');
});

test('the question is answered first, in 40 to 60 words', () => {
  const [, heading, answer] = main.match(/<article class="doc-b">\s*<section class="doc-note" aria-labelledby="direct-answer">\s*<h2 id="direct-answer">([\s\S]*?)<\/h2>\s*<p>([\s\S]*?)<\/p>\s*<\/section>/);
  assert.match(plain(heading), /^If I self-host Pill, .+\?$/);
  const words = plain(answer).split(' ').length;
  assert.ok(words >= 40 && words <= 60, `${words} words`);
});

test('both install buttons go to the download, under names the growth report counts as an install', () => {
  const buttons = [...main.matchAll(/<a\b[^>]*\bhref="\/#download"[^>]*>/g)].map(m => m[0].match(/data-track="([^"]+)"/)?.[1]);
  assert.deepEqual(buttons, ['cta:usecase-install', 'cta:usecase-install-end']);
  // One of them is in Signal; the last stands on a line of its own, ahead of what else there is to read.
  assert.equal(main.split('class="button signal"').length, 2);
  assert.match(main, /<p class="actions"[^>]*><a [^>]*data-track="cta:usecase-install-end"[^>]*>(?:(?!<\/a>).)*<\/a><\/p>\s*<dl class="doc-qa"[^>]*>(?:(?!<h2)[\s\S])*<\/article>/);
  const globs = [...read('ops/growth/aeo.py').matchAll(/target GLOB '(cta:\*-install[^']*)'/g)].map(m => new RegExp('^' + m[1].replaceAll('*', '.*') + '$'));
  assert.equal(globs.length, 2);
  for (const b of buttons) assert.ok(globs.some(g => g.test(b)), b);
  assert.equal(page.split('/assets/analytics.js?v=').length, 2);
});

test('it offers nothing that is not there yet', () => {
  const text = plain(main);
  // QuickBooks is held back from new connections, so it is named only for the ones there are.
  assert.ok(JSON.parse(read('src/landing/data/integrations-manifest.json')).held.some(h => (h.id ?? h) === 'quickbooks'));
  for (const s of text.match(/[^.:]*QuickBooks[^.]*/g)) assert.match(s, /existing QuickBooks Online connections/);
  assert.ok(text.includes('Pill runs on macOS and Linux. Windows isn’t supported yet.') && main.includes('href="https://fdroid.pill.dev/"'));
  assert.ok(!/App Store|Google Play|coming soon|\bPill \d/i.test(text));
});

test('Support, the sitemap and llms.txt each link to it once', () => {
  const support = read('public/support/index.html'), data = support.match(/<h2>Your data<\/h2>\s*<p>([\s\S]*?)<\/p>/)[1];
  assert.equal(support.split(`href="${PATH}"`).length, 2);
  assert.ok(data.includes(`<a href="${PATH}">Local-first AI workspace</a>`) && data.includes('href="/privacy/"'));
  assert.equal(read('public/sitemap.xml').split(`<loc>${URL_}</loc>`).length, 2);
  assert.equal(read('public/llms.txt').split(`](${URL_})`).length, 2);
});
