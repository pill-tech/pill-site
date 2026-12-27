// The engineering essay at /architecture/ as it ships: found by crawlers, linked from Support, in step with its drawings and with the integrations,
// held apart from every other page, and saying nothing the signed v1.0.2 does not have.
// Standard library only. Run: node --test ops/tests/architecture.test.mjs

import assert from 'node:assert/strict';
import {existsSync, readFileSync, readdirSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = f => readFileSync(join(root, f), 'utf8');
const ENT = {amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'"};
const plain = h => h.replace(/<[^>]+>/g, '').replace(/&(#39|\w+);/g, (m, e) => ENT[e] ?? m).replace(/\s+/g, ' ').trim();

const PATH = '/architecture/', URL_ = `https://pill.dev${PATH}`;
const page = read('public/architecture/index.html'), source = read('src/landing/pages/architecture.html');
const main = page.match(/<main[\s\S]*<\/main>/)[0], words = plain(main);
const one = re => { const all = [...page.matchAll(re)]; assert.equal(all.length, 1, String(re)); return all[0][1]; };
const graph = JSON.parse(one(/<script type="application\/ld\+json">\n([\s\S]*?)\n<\/script>/g))['@graph'];

test('one title, description and canonical address, each short enough to be shown whole', () => {
  const title = one(/<title>([^<]+)<\/title>/g), description = one(/<meta name="description" content="([^"]+)">/g);
  assert.ok(title.length <= 60, `${title.length}`);
  assert.ok(description.length <= 158, `${description.length}`);
  assert.equal(one(/<link rel="canonical" href="([^"]+)">/g), URL_);
  assert.equal(one(/<meta property="og:url" content="([^"]+)">/g), URL_);
  assert.equal(one(/<meta property="og:type" content="([^"]+)">/g), 'article');
  assert.ok(!page.includes('name="robots"'));
  assert.equal(main.match(/<h1[\s>]/g).length, 1);
});

test('JSON-LD is a TechArticle under the title the page shows, and the way to it from Home', () => {
  assert.deepEqual(graph.map(n => n['@type']), ['TechArticle', 'BreadcrumbList']);
  const [article, trail] = graph;
  assert.equal(article.url, URL_);
  assert.equal(article.headline, plain(main.match(/<p class="arch-say">([\s\S]*?)<\/p>/)[1]));
  assert.deepEqual([article.author['@id'], article.publisher['@id'], article.isPartOf['@id'], article.about['@id']], ['organization', 'organization', 'website', 'software'].map(i => `https://pill.dev/#${i}`));
  assert.equal(article.author.name, 'Pill Technologies OÜ');
  assert.match(article.datePublished, /^20\d\d-[01]\d-[0-3]\d$/);
  assert.deepEqual(trail.itemListElement.map(i => [i.position, i.name, i.item]), [[1, 'Home', 'https://pill.dev/'], [2, 'Architecture', URL_]]);
});

test('only the app stores are left to check on the day, and no note ships', () => {
  assert.deepEqual([...source.matchAll(/<!-- \[([A-Z][^\]]+)\] ([a-z0-9 ]+):/g)].map(m => m.slice(1)), [['CHECK ON DEPLOY DAY', 'stores']]);
  for (const f of [page, read('public/assets/architecture.css'), read('public/assets/architecture.js'), read('public/llms.txt')]) assert.ok(!/VERIFY|RELEASE COMMIT|DEPLOY DAY/.test(f));
  assert.ok(!page.includes('{{') && !/<!--/.test(main));
});

test('its stylesheet and script are its own, so a change to it moves no other page', () => {
  const pages = readdirSync(join(root, 'public'), {recursive: true}).filter(f => f.endsWith('.html') && f !== join('architecture', 'index.html'));
  assert.ok(pages.length > 240);
  for (const f of pages) assert.ok(!/assets\/architecture/.test(read(join('public', f))), f);
  assert.ok(!/\.arch\b/.test(read('public/assets/site.css')));
  for (const k of ['css', 'js']) assert.equal(page.split(`/assets/architecture.${k}?v=`).length, 2);
  // Only Support links to it for now: the home page, the integrations, the use cases and the comparisons are each being measured as they are.
  assert.deepEqual(pages.filter(f => read(join('public', f)).includes(`href="${PATH}"`)), [join('support', 'index.html')]);
});

test('no Worker route takes its address or its drawings', () => {
  const routes = [...read('workers/site-analytics/wrangler.toml').matchAll(/^\s*\{ pattern = "pill\.dev(\/[^"]*)"/gm)].map(m => m[1]);
  assert.ok(routes.length >= 8);
  for (const r of routes) for (const u of [PATH, '/architecture', '/assets/architecture/exp03-d1-state-vs-execution-dark.svg'])
    assert.ok(!(r.endsWith('*') ? u.startsWith(r.slice(0, -1)) : u === r), `${r} takes ${u}`);
});

test('the contents name every section, in order', () => {
  const links = [...main.match(/<nav class="arch-toc"[\s\S]*?<\/nav>/)[0].matchAll(/href="#([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(links, [...main.matchAll(/<section id="([^"]+)"/g)].map(m => m[1]));
  assert.equal(main.match(/<h2[\s>]/g).length, links.length);
});

test('each drawing comes in both themes and both layouts, says what it draws, and is given its own size', () => {
  const pictures = [...main.matchAll(/<picture class="on-(dark|light)"><source media="\(max-width:999px\)" srcset="([^"]+)" width="(\d+)" height="(\d+)"><img src="([^"]+)" width="(\d+)" height="(\d+)" alt="([^"]+)" loading="lazy" decoding="async"><\/picture>/g)];
  assert.equal(pictures.length, 6);
  for (const [, theme, narrow, nw, nh, wide, ww, wh, alt] of pictures) {
    for (const [file, w, h] of [[narrow, nw, nh], [wide, ww, wh]]) {
      const svg = read('public' + file);
      assert.ok(file.endsWith(`-${theme}.svg`), file);
      assert.ok(svg.includes(`viewBox="0 0 ${w} ${h}"`), `${file} is not ${w} by ${h}`);
      assert.equal(plain(alt), plain(svg.match(/<desc[^>]*>([\s\S]*?)<\/desc>/)[1]), file);
    }
  }
  assert.equal(readdirSync(join(root, 'public/assets/architecture')).length, 12);
});

test('it counts what v1.0.2 offers, and says how many of those the directory describes', () => {
  const n = {count: 246, cli: 120, localMcp: 25, hostedMcp: 101, open: 80}, listed = JSON.parse(read('src/landing/data/integrations-manifest.json')).integrations.length;
  assert.equal(n.cli + n.localMcp + n.hostedMcp, n.count);
  assert.ok(listed < n.count, 'the directory has caught up: take SHIPPED out of ops/build-flagship.mjs, and the line on the directory out of the essay');
  for (const w of [`${n.count} opt-in integrations`, `${n.cli}open-source CLIs`, `${n.localMcp}open-source local MCP servers`, `${n.hostedMcp}official hosted MCP servers`, `ships ${n.count} built-in integrations, and ${n.open} of them need no sign-in`, `Our directory describes ${listed} of them so far`]) assert.ok(words.includes(w), w);
  assert.deepEqual([...main.matchAll(/<i style="flex-grow:(\d+)">/g)].map(m => +m[1]), [n.cli, n.localMcp, n.hostedMcp]);
  assert.ok(!/\b\d+ (?:built-in|opt-in|open-source|official hosted)/.test(source), 'a count is typed in by hand');
});

test('it says nothing of a setup screen, a chooser or a pairing command, which v1.0.2 does not have', () => {
  assert.ok(!/\bTUI\b|chooser|pill (?:setup|pair)\b|--(?:hub-only|desktop|node|cli-only|uninstall-node)\b|device\.pair_link/.test(words));
  assert.ok(!main.includes('#setup') && !main.includes('id="setup"'));
});

test('the command copied is the command shown, and the one install button is counted by its name', () => {
  const boxes = [...main.matchAll(/<div class="arch-cmd">\s*<pre[^>]*><code[^>]*>([^<]+)<\/code><\/pre>\s*<button [^>]*data-copy="([^"]+)"/g)];
  assert.equal(boxes.length, 1);
  for (const [, shown, copied] of boxes) { assert.equal(copied, shown); assert.match(copied, /^curl .*https:\/\/pill\.dev\/install\.sh \| bash$/); }
  assert.deepEqual([...main.matchAll(/<a\b[^>]*\bhref="\/#download"[^>]*>/g)].map(m => m[0].match(/data-track="([^"]+)"/)?.[1]), ['cta:architecture-install']);
  assert.equal(main.split('class="button signal"').length, 2);
  // Every way out is counted under this page's name.
  for (const [a] of main.matchAll(/<a\b[^>]*\bhref="https:[^>]*>/g)) assert.match(a, /data-outbound="architecture:[a-z]+"/);
});

test('the edge is said to check the two install scripts, and never a download', () => {
  const releases = plain(main.match(/<section id="releases">[\s\S]*?<\/section>/)[0]);
  assert.match(releases, /not enough to change what install\.sh installs/);
  assert.match(releases, /The edge check covers those two scripts and nothing else\. A \/dl\/\* link is a redirect/);
  assert.match(releases, /does not hash the file itself/);
  assert.equal(words.split('/dl/*').length, 2);
  for (const layout of ['', '-mobile']) for (const theme of ['dark', 'light']) assert.ok(!read(`public/assets/architecture/exp03-d3-yubikey-supply-chain${layout}-${theme}.svg`).includes('/dl/'));
});

test('on a phone each long part ends with a way back to the contents, and the first two with one to the install', () => {
  const hops = [...main.matchAll(/<section id="([a-z-]+)"(?:(?!<\/section>)[\s\S])*?<p class="arch-hop">(.*?)<\/p>\s*<\/section>/g)].map(m => [m[1], ...[...m[2].matchAll(/href="([^"]+)"/g)].map(l => l[1])]);
  assert.deepEqual(hops, [['state', '#arch-toc-t', '#run-it'], ['isolation', '#arch-toc-t', '#run-it'], ['harnesses', '#arch-toc-t'], ['releases', '#arch-toc-t']]);
  for (const [, id] of main.matchAll(/href="#([^"]+)"/g)) assert.equal(main.split(`id="${id}"`).length, 2, id);
});

test('it keeps to what the code does and to the house voice', () => {
  assert.ok(words.includes('libkrun 1.19') && !/firecracker/i.test(page));
  assert.ok(!/[—™®!]/.test(words), 'a dash, a mark or an exclamation the site does not use');
  // It never says it is the whole of what reaches Pill: that list is the privacy policy's.
  assert.match(words, /The privacy policy has the full list/);
  for (const f of ['/privacy/', '/integrations/']) assert.ok(main.includes(`href="${f}"`), f);
  assert.ok(!/\b(?:Ink|Paper)\b|pill-router|Home Sandbox/.test(words));
});

test('Support, the sitemap and llms.txt each link to it once', () => {
  assert.equal(read('public/support/index.html').split(`href="${PATH}"`).length, 2);
  assert.equal(read('public/sitemap.xml').split(`<loc>${URL_}</loc>`).length, 2);
  assert.equal(read('public/llms.txt').split(`](${URL_})`).length, 2);
  assert.ok(existsSync(join(root, 'public/architecture/index.html')));
});
