// The sandbox field report at /sandboxes/ as it ships: every number from its one data file, the three speed tests kept apart, nothing said that the
// public v1.0.3 does not do, and no other page changed by it.
// Standard library only. Run: node --test ops/tests/sandboxes.test.mjs

import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {UNBOUND, hourly, median, monthly, sandboxes, seconds, slowest, usd} from '../sandboxes-page.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = f => readFileSync(join(root, f), 'utf8');
const ENT = {amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'"};
// A name kept from translation (span.nm) is part of the word it stands in; any other tag parts two words.
const plain = h => h.replace(/<span class="nm"[^>]*>([^<]*)<\/span>/g, '$1').replace(/<[^>]+>/g, ' ').replace(/&(#39|\w+);/g, (m, e) => ENT[e] ?? m).replace(/\s+/g, ' ').replace(/ ([.,:])/g, '$1').trim();

const URL_ = 'https://pill.dev/sandboxes/';
const page = read('public/sandboxes/index.html'), source = read('src/landing/pages/sandboxes/index.html'), D = JSON.parse(read('src/landing/pages/sandboxes/data/benchmarks.json'));
const main = page.match(/<main[\s\S]*<\/main>/)[0], words = plain(main);
const one = re => { const all = [...page.matchAll(re)]; assert.equal(all.length, 1, String(re)); return all[0][1]; };
const part = id => { const from = main.indexOf(`id="${id}"`); assert.ok(from > 0, id); return main.slice(from, main.indexOf(id === 'local' || id === 'hub' ? '<div class="sb-test"' : '</section>', from)); };
const by = id => D.providers.find(p => p.id === id);
const rows = (html, cls) => html.match(new RegExp(`<table class="sb-t ${cls}"[\\s\\S]*?</table>`))[0].split('<tbody')[1].split('<tr ').slice(1).map(r => [...r.matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/g)].map(c => plain(c[1])));

test('one title, description and canonical address, each short enough to be shown whole, and a card of its own', () => {
  const title = one(/<title>([^<]+)<\/title>/g), description = one(/<meta name="description" content="([^"]+)">/g);
  assert.ok(title.length <= 60, `${title.length}`);
  assert.ok(description.length <= 158, `${description.length}`);
  assert.equal(one(/<link rel="canonical" href="([^"]+)">/g), URL_);
  assert.equal(one(/<meta property="og:url" content="([^"]+)">/g), URL_);
  assert.equal(one(/<meta property="og:image" content="([^"]+)">/g), `${URL_}og.png`);
  assert.equal(one(/<meta name="twitter:image" content="([^"]+)">/g), `${URL_}og.png`);
  const png = readFileSync(join(root, 'public/sandboxes/og.png'));
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630]);
  assert.ok(png.length < 250 * 1024, `${png.length}`);
  assert.ok(!png.equals(readFileSync(join(root, 'public/assets/og.png'))), 'it is the home page’s card');
  assert.ok(plain(read('ops/og/sandboxes.html').split('<body>')[1]).includes(`${seconds(median(D.local.first_command))} s`), 'the card’s figure is not the data’s');
  assert.equal(main.match(/<h1[\s>]/g).length, 1);
});

test('the medians, slowest runs and costs are the ones first reported on 30 December 2026', () => {
  const pair = t => [seconds(median(t)), seconds(slowest(t))];
  assert.deepEqual(pair(D.local.first_command), ['0.63', '0.76']);
  assert.deepEqual(pair(D.local.restart), ['0.49', '0.60']);
  assert.deepEqual(D.hub.targets.map(t => [t.name, t.size, ...pair(t.trials)]), [['Home Sandbox', '2c/2G', '0.85', '0.91'], ['Home Sandbox Heavy 2', '4c/8G', '2.24', '3.76'], ['Proxmox Threads 1', '2c/2G', '2.63', '2.68'], ['boat.dev', '4c/8G', '4.58', '4.96']]);
  assert.deepEqual(Object.fromEntries(Object.entries(D.plugins.results).filter(([, r]) => r.cold).map(([id, r]) => [id, [...pair(r.cold), r.wake && seconds(median(r.wake))]])), {
    boxd: ['1.65', '1.77', '1.60'], morph: ['3.38', '5.01', '2.83'], e2b: ['3.42', '3.83', '2.87'], daytona: ['4.20', '5.24', '3.16'], blaxel: ['4.32', '6.58', null], modal: ['12.38', '14.22', null],
  });
  assert.deepEqual(Object.fromEntries(D.providers.map(p => [p.id, [hourly(p.price).toFixed(4), usd(monthly(p.price, 100)), hourly(p.price, true).toFixed(4)]])), {
    instabox: ['0.0340', '$3.40', '0.0340'], boat: ['0.0360', '$3.60', '0.0360'], morph: ['0.2000', '$20.00', '0.2000'], boxd: ['0.3000', '$30.00', '0.1030'], sprites: ['0.3290', '$32.90', '0.1260'],
    daytona: ['0.3312', '$33.12', '0.3312'], e2b: ['0.3312', '$33.12', '0.3312'], blaxel: ['0.3312', '$33.12', '0.3312'], modal: ['0.4759', '$47.59', '0.4759'],
  });
  // With the plan's fee and credit: 100 hours at boat.dev and instabox.sh cost their $20, and modal.com's $30 comes off.
  assert.deepEqual(['boat', 'instabox', 'modal', 'e2b'].map(id => usd(monthly(by(id).price, 100, {plan: true}))), ['$20.00', '$20.00', '$17.59', '$33.12']);
  assert.equal(usd(monthly(by('modal').price, 10, {plan: true})), '$0.00');
});

test('nothing is left to fill in, and a value the data lacks stops the build', () => {
  for (const f of ['public/sandboxes/index.html', 'public/sandboxes/benchmarks.json', 'public/assets/sandboxes.js', 'public/assets/sandboxes.css']) assert.ok(!UNBOUND.test(read(f)), f);
  assert.ok(!/<!--/.test(main) && !/\b(?:undefined|NaN|null)\b|\[object/.test(words));
  const swap = (from, to) => { assert.ok(source.includes(from), from); return () => sandboxes({html: source.replace(from, to), data: D}); };
  assert.throws(swap('[BENCH:release]', '[BENCH:nothing]'), /\[BENCH:nothing\] has no value/);
  assert.throws(swap('[PRICE:date]', '[PRICE:nothing]'), /\[PRICE:nothing\] has no value/);
  assert.throws(swap('<!--HUB-->', ''), /no place for <!--HUB-->/);
  for (const bad of ['[BENCH:Date]', '[PRICE:a-b]', '[BENCH:']) assert.ok(UNBOUND.test(bad), bad);
  // Every figure of time or money in the page as written comes from the data, but for the $0 a scale starts at.
  assert.deepEqual(source.replace(/<!--[\s\S]*?-->/g, '').match(/[$€](?!0<)\d|\b\d+(?:\.\d+)? (?:s|ms)\b/g), null);
});

test('new measurements are a change to the data alone: all nine at one size, and both films', () => {
  const next = structuredClone(D);
  next.plugins.uniform = true;
  next.plugins.origin = 'Virginia';
  for (const [i, id] of Object.keys(next.plugins.results).entries()) next.plugins.results[id] = {size: '4c/8G', api_ms: 10 + i, cold: [2000, 2100, 2200, 2300, 2400].map(t => t - i * 100), wake: [900, 910, 920, 930, 940]};
  next.films[0] = {...next.films[0], video: '/assets/a.mp4', poster: '/assets/a.jpg'};
  const {body} = sandboxes({html: source, data: next}), text = plain(body), order = rows(body, 'sb-plug').map(r => r[0]);
  assert.equal(order.length, 9);
  assert.equal(order[0], by(Object.keys(next.plugins.results).at(-1)).name, 'the quickest first, once they can be compared');
  assert.ok(!text.includes('not a ranking') && text.includes('called from Virginia') && !text.includes('Not measured'));
  assert.match(body, /<video src="\/assets\/a\.mp4" poster="\/assets\/a\.jpg" width="1920" height="1080" controls muted loop playsinline preload="none"/);
  assert.throws(() => sandboxes({html: source, data: {...D, films: [{...D.films[0], video: '/a.mp4'}]}}), /has no poster/);
});

test('the three speed tests stay apart, and the cloud plugins are listed, never ranked', () => {
  const tests = ['local', 'hub', 'plugins'].map(part);
  for (const t of tests) for (const w of ['Clock starts', 'Clock stops', '5 runs', '30 Dec 2026']) assert.ok(plain(t).includes(w), w);
  assert.match(words, /Read each one on its own, never against the others/);
  assert.equal(main.split('class="sb-lanes"').length, 2, 'one chart, of the hub test');
  assert.ok(!/sb-lane|sb-bar|data-sort/.test(tests[2]), 'the cloud plugins have a bar or a sort');
  const listed = rows(tests[2], 'sb-plug'), timed = listed.filter(r => r.length === 6);
  assert.deepEqual(timed.map(r => r[0]), ['blaxel.ai', 'boxd.sh', 'daytona.io', 'e2b.dev', 'modal.com', 'morph.so']);
  assert.ok(timed.every(r => /^\dc\/\dG$/.test(r[1]) && / ms$/.test(r[5])), 'each with its size and its distance');
  assert.deepEqual(timed.filter(r => !/ s/.test(r[4])).map(r => [r[0], r[4]]), [['blaxel.ai', 'Left out'], ['modal.com', 'No wake']]);
  assert.deepEqual(listed.filter(r => r.length === 2).map(r => r[0]), ['boat.dev', 'instabox.sh', 'sprites.dev']);
  assert.match(plain(tests[2]), /called from Dubai.*This is not a ranking.*HTTP 402.*1 January.*\$1 trial/);
});

test('it says slowest of five and never p95, and a local restart is no resume', () => {
  assert.equal(words.match(/p95/g).length, 1);
  assert.match(words, /we give the slowest and no p95/);
  assert.ok(words.split('slowest of 5').length > 7);
  assert.match(plain(part('local')), /fast reboot\. The disk is kept and memory is not restored/);
  assert.ok(!/resum|wake/i.test(plain(part('local'))));
});

test('it claims only what the public v1.0.3 does', () => {
  assert.ok(words.includes('Pill v1.0.3 speaks API v1.4') && !/\b(?:API )?v?1\.[56]\b/.test(words));
  assert.ok(!/windows|android/i.test(page.replace(/<header class="top">[\s\S]*?<\/header>|<footer[\s\S]*?<\/footer>/g, '')));
  assert.deepEqual(D.providers.filter(p => p.gpus.length).map(p => p.id), ['instabox', 'modal']);
  assert.deepEqual(D.providers.filter(p => p.macos).map(p => p.id), ['daytona', 'instabox']);
  const caps = Object.fromEntries(rows(main, 'sb-caps').map(([name, ...r]) => [name.split(' ')[0], r]));
  assert.equal(Object.keys(caps).length, 9);
  for (const [name, ...r] of [
    //              Threads      Wakes  Isol.  Timed  Warm   Self   GPUs                 macOS            Largest    An hour
    ['boat.dev',    'Yes',       'Yes', 'Yes', 'Yes', 'Yes', 'No',  'No',                'No',            '16c/32G', '$0.036'],
    ['instabox.sh', 'Yes',       'Yes', 'Yes', 'No',  'No',  'No',  'RTX 4090 to H100',  'Whole Mac',     '16c/32G', '$0.034'],
    ['daytona.io',  'Yes',       'Yes', 'Yes', 'No',  'No',  'Yes', 'No',                'v2 keys only',  '8c/16G',  '$0.33'],
    ['e2b.dev',     'Yes',       'Yes', 'Yes', 'Yes', 'No',  'Yes', 'No',                'No',            '8c/8G',   '$0.33'],
    ['boxd.sh',     'Jobs only', 'Yes', 'Yes', 'Yes', 'No',  'Yes', 'No',                'No',            '4c/16G',  '$0.30'],
    ['sprites.dev', 'Yes',       'Yes', 'No',  'No',  'No',  'No',  'No',                'No',            '8c/32G',  '$0.33'],
    ['modal.com',   'Yes',       'No',  'No',  'Yes', 'No',  'No',  'T4 to B300',        'No',            '16c/32G', '$0.48'],
    ['blaxel.ai',   'Yes',       'Yes', 'No',  'Yes', 'No',  'No',  'No',                'No',            '8c/16G',  '$0.33'],
    ['morph.so',    'Jobs only', 'Yes', 'No',  'No',  'No',  'No',  'No',                'No',            '8c/32G',  '$0.20'],
  ]) assert.deepEqual(caps[name], r, name);
  const gpus = rows(main, 'sb-gpus');
  assert.deepEqual(gpus.find(r => r[0] === 'H100'), ['H100', 'No public price', '$4.29']);
  assert.match(words, /\$0\.50 per Mac-hour, 24 hours at least, so \$12\.00/);
  // The specification it links to is the one that release ships.
  for (const [, href] of main.matchAll(/href="([^"]*plugin-spec[^"]*)"/g)) assert.equal(href, 'https://github.com/pill-tech/pill/blob/v1.0.3/pill/docs/pill-sandbox-plugin-spec.md');
});

test('it says of routing, the local microVM and the plugin check only what v1.0.3 does', () => {
  // sandbox:auto goes through the sandbox providers and stops there: it never ends on this machine.
  assert.match(plain(part('in-action')), /sandbox:auto tries your sandbox providers in order, your own plugins included\. .*It never moves to a local Isolated VM/);
  assert.ok(!/<text[^>]*>[^<]*(?:Isolated|Local|microVM)/i.test(main), 'a drawing sends a job to the local microVM');
  // The local microVM is built in, not a plugin, and its guest is Linux on either host.
  assert.match(plain(part('local')), /a Linux microVM on your own Mac or Linux machine\. It is built into Pill/);
  assert.match(plain(part('plugin-api')), /All nine cloud providers use this same protocol/);
  assert.ok(!/every built-in provider/i.test(words));
  // `plugin test` alone never makes a sandbox: the six commands are run by --live, and each line says which it is.
  const code = part('plugin-api').match(/<pre[\s\S]*?<\/pre>/)[0].replace(/<[^>]+>/g, '');
  assert.ok(code.includes('# Check its answers. This makes no sandbox\npill-hub plugin test ./pill-sandbox-proxmox\n'));
  assert.ok(code.includes('# Then run all six commands for real\npill-hub plugin test ./pill-sandbox-proxmox --live\n'));
  assert.ok(!/commands passed|6\/6/.test(words), 'it never prints that');
});

test('the costs shown are the default hours, cheapest first, with each plan’s fee and credit in sight', () => {
  const shown = [...main.matchAll(/<li data-busy="([\d.]+)" data-light="([\d.]+)" data-fee="(\d+)" data-credit="(\d+)"[^>]*>([\s\S]*?)<\/li>/g)];
  assert.equal(shown.length, 9);
  const costs = shown.map(m => +plain(m[5]).match(/\$(\d+\.\d\d)$/)[1]);
  assert.deepEqual(costs, [...costs].sort((a, b) => a - b));
  for (const [, busy, light, fee, credit, li] of shown) {
    const p = D.providers.find(p => plain(li).startsWith(p.name));
    assert.deepEqual([+busy, +light, +fee, +credit].map(n => +n.toFixed(4)), [hourly(p.price), hourly(p.price, true), p.price.fee ?? 0, p.price.credit ?? 0].map(n => +n.toFixed(4)), p.name);
    assert.ok(plain(li).includes(p.price.note), p.name);
  }
  assert.match(words, /Hetzner AX102, list price €259 a month and €129 once, before VAT/);
  assert.match(words, /€0\.024 per sandbox-hour with 15 running, €0\.071 with 5/);
});

test('it keeps to the house voice, one Signal button and counted ways out', () => {
  assert.ok(!/[—–™®!·]/.test(words), 'a dash, a mark or an exclamation the site does not use');
  assert.equal(main.split('class="button signal"').length, 2);
  for (const [a] of main.matchAll(/<a\b[^>]*\bhref="https:[^>]*>/g)) assert.match(a, /data-outbound="sandboxes:[a-z-]+"/);
  for (const [, id] of main.matchAll(/href="#([^"]+)"/g)) assert.equal(main.split(`id="${id}"`).length, 2, id);
  for (const id of ['benchmarks', 'capabilities', 'cost-explorer', 'in-action', 'plugin-api', 'methodology', 'setup']) assert.equal(main.split(`<section id="${id}"`).length, 2, id);
});

test('its structured data is an article about a dataset, and the dataset is the file the page was made from', () => {
  const graph = JSON.parse(one(/<script type="application\/ld\+json">\n([\s\S]*?)\n<\/script>/g))['@graph'], node = t => graph.find(n => n['@type'] === t);
  assert.equal(node('TechArticle').dateModified, D.measured.date);
  assert.equal(node('Dataset').distribution.contentUrl, `${URL_}benchmarks.json`);
  assert.equal(node('Dataset').license, 'https://opensource.org/licenses/MIT');
  assert.equal(read('public/sandboxes/benchmarks.json'), read('src/landing/pages/sandboxes/data/benchmarks.json'));
});

test('no other page changes with it: its files are its own, and only the sitemap names it', () => {
  for (const f of ['public/index.html', 'public/support/index.html', 'public/integrations/index.html', 'public/compare/open-source-agent-workspaces/index.html', 'public/llms.txt', 'public/assets/site.css', 'public/assets/site.js']) assert.ok(!/\/sandboxes\/|sandboxes\.(?:css|js)|\.sb-/.test(read(f)), f);
  assert.equal(read('public/sitemap.xml').split(`<loc>${URL_}</loc>`).length, 2);
  assert.ok(existsSync(join(root, 'public/assets/sandboxes.css')) && !page.includes('/assets/site.js'));
});
