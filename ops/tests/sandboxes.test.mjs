// The sandbox field report at /sandboxes/ as it ships: every number from its one data file, the three speed tests kept apart, nothing said that the
// public v1.0.3 does not do, and no other page changed by it.
// Standard library only. Run: node --test ops/tests/sandboxes.test.mjs

import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync, readFileSync, readdirSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {UNBOUND, fastest, hourly, median, monthly, sandboxes, seconds, slowest, spread, usd} from '../sandboxes-page.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = f => readFileSync(join(root, f), 'utf8');
const ENT = {amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'"};
// A name kept from translation (span.nm) is part of the word it stands in; any other tag parts two words.
const plain = h => h.replace(/<span class="nm"[^>]*>([^<]*)<\/span>/g, '$1').replace(/<[^>]+>/g, ' ').replace(/&(#39|\w+);/g, (m, e) => ENT[e] ?? m).replace(/\s+/g, ' ').replace(/ ([.,:])/g, '$1').trim();

const URL_ = 'https://pill.dev/sandboxes/';
const page = read('public/sandboxes/index.html'), source = read('src/landing/pages/sandboxes/index.html'), D = JSON.parse(read('src/landing/pages/sandboxes/data/benchmarks.json'));
const main = page.match(/<main[\s\S]*<\/main>/)[0], words = plain(main);
const one = re => { const all = [...page.matchAll(re)]; assert.equal(all.length, 1, String(re)); return all[0][1]; };
const part = id => { const from = main.indexOf(`id="${id}"`); assert.ok(from > 0, id); return main.slice(from, main.indexOf(id === 'local' || id === 'hub' ? '<div class="sb-row"' : '</section>', from)); };
const sha = f => createHash('sha256').update(readFileSync(join(root, f))).digest('hex');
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
  // Graphic A of the campaign, as signed off: pill-tech/marketing 517c58b, campaigns/exp-10-sandboxes/graphics/a-hero/exp10-a-hero-1200x630.png.
  assert.equal(sha('public/sandboxes/og.png'), 'f797cb12900c254b63f23edaedf44e2d01092eba4e41d33beb4dbf00fa5cb96c');
  for (const re of [/<meta property="og:image:alt" content="([^"]+)">/g, /<meta name="twitter:image:alt" content="([^"]+)">/g]) assert.match(one(re), /^One workspace, every sandbox\. .*your own machine, or through sandbox:auto on your servers and nine clouds\.$/);
  assert.equal(main.match(/<h1[\s>]/g).length, 1);
});

test('the medians, slowest runs and costs are the ones reported for 30 December 2026 and 1 January 2027', () => {
  const pair = t => [seconds(median(t)), seconds(slowest(t))];
  assert.deepEqual(pair(D.local.first_command), ['0.63', '0.76']);
  assert.deepEqual(pair(D.local.restart), ['0.49', '0.60']);
  assert.deepEqual(D.hub.targets.map(t => [t.name, t.size, ...pair(t.trials)]), [['Firecracker server', '2c/2G', '0.85', '0.91'], ['Heavy-job server', '4c/8G', '2.24', '3.76'], ['Proxmox server', '2c/2G', '2.63', '2.68']]);
  // The run from Warsaw on 1 January 2027, ten trials each, as its own report gives it (pill-tech/marketing f8e0499): median, fastest and slowest.
  const all = t => t && [seconds(median(t)), seconds(fastest(t)), seconds(slowest(t))].join(' ');
  assert.deepEqual(Object.fromEntries(Object.entries(D.plugins.results).filter(([, r]) => r.cold).map(([id, r]) => [id, [r.size, r.cold.length, all(r.cold), all(r.wake)]])), {
    blaxel: ['4c/8G', 10, '2.61 2.07 3.26', null], boat: ['4c/8G', 10, '2.87 2.82 3.09', '0.70 0.56 0.86'], boxd: ['4c/16G', 10, '0.54 0.47 0.65', '0.34 0.28 0.46'],
    daytona: ['4c/8G', 10, '2.44 2.37 2.87', '1.30 1.13 1.49'], e2b: ['4c/8G', 10, '1.25 0.95 1.34', '0.88 0.80 0.92'], instabox: ['4c/8G', 10, '10.78 6.45 14.64', '10.61 7.48 11.21'], modal: ['4c/8G', 10, '5.13 3.91 6.49', null],
    morph: ['4c/8G', 10, '2.34 2.08 2.78', '1.75 1.57 1.98'], sprites: ['4c/8G', 10, '2.55 2.43 3.33', '2.54 2.36 3.10'],
  });
  assert.deepEqual(D.plugins.measured, {date: '2027-01-01', from: '10:22', to: '10:51'});
  // What the notes beside them say is true of the same trials.
  const {results, even_poll: even} = D.plugins;
  assert.equal(`${seconds(median(results.boat.cold))} to ${seconds(median(even.cold.boat))}`, '2.87 to 1.39');
  const quicker = Object.fromEntries(Object.entries(even.cold).map(([id, runs]) => [id, median(D.plugins.results[id].cold) - median(runs)]));
  assert.deepEqual(Object.keys(quicker).sort(), D.providers.map(p => p.id).sort());
  for (const [id, ms] of Object.entries(quicker)) assert.ok(id === 'boat' ? ms > 1000 : ms <= 170, `${id} fell by ${ms} ms`);
  assert.ok(quicker.instabox < 0, 'instabox.sh was no faster for being asked more often');
  assert.equal(Object.values(results).filter(r => / US$/.test(r.seen)).length, 5, 'five of the nine in the US, as the caveat says');
  assert.deepEqual(Object.fromEntries(D.providers.map(p => [p.id, [hourly(p.price).toFixed(4), usd(monthly(p.price, 100)), hourly(p.price, true).toFixed(4)]])), {
    instabox: ['0.0340', '$3.40', '0.0340'], boat: ['0.0360', '$3.60', '0.0360'], morph: ['0.2000', '$20.00', '0.2000'], boxd: ['0.3000', '$30.00', '0.1030'], sprites: ['0.3290', '$32.90', '0.1260'],
    daytona: ['0.3312', '$33.12', '0.3312'], e2b: ['0.3312', '$33.12', '0.3312'], blaxel: ['0.3312', '$33.12', '0.3312'], modal: ['0.4759', '$47.59', '0.4759'],
  });
  // With the plan's fee and credit: 100 hours at boat.dev and instabox.sh cost their $20, and modal.com's $30 comes off.
  assert.deepEqual(['boat', 'instabox', 'modal', 'e2b'].map(id => usd(monthly(by(id).price, 100, {plan: true}))), ['$20.00', '$20.00', '$17.59', '$33.12']);
  assert.equal(usd(monthly(by('modal').price, 10, {plan: true})), '$0.00');
  // Half a cent goes up, though 6.475 and 1.295 are held a little under it.
  assert.deepEqual([40, 100, 200, 500].map(h => spread(D.pricing.server.eur_month, h)), ['6.48', '2.59', '1.30', '0.52']);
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

test('new measurements are a change to the data alone: all nine at one size', () => {
  const next = structuredClone(D);
  next.plugins.uniform = next.plugins.ranked = true;
  next.plugins.origin = 'Virginia';
  next.plugins.caveat = 'Distance is part of each time.';
  for (const [i, id] of Object.keys(next.plugins.results).entries()) next.plugins.results[id] = {size: '4c/8G', seen: 'Virginia, US', cold: [2000, 2100, 2200, 2300, 2400].map(t => t - i * 100), wake: [900, 910, 920, 930, 940]};
  const {body} = sandboxes({html: source, data: next}), text = plain(body), named = b => rows(b, 'sb-plug').map(r => r[0].replace(/ \d.*/, '')), order = named(body);
  assert.equal(order.length, 9);
  assert.equal(order[0], by(Object.keys(next.plugins.results).at(-1)).name, 'the quickest first, once they can be compared');
  assert.ok(!text.includes('This is not a ranking') && text.includes('Quickest first, every sandbox the same size. Distance is part') && text.includes('called from Virginia') && !text.includes('Not measured'));
  // One size for all does not make a ranking by itself, and a ranking is refused without it.
  next.plugins.ranked = false;
  const listed = plain(sandboxes({html: source, data: next}).body);
  assert.deepEqual(named(sandboxes({html: source, data: next}).body), D.providers.map(p => p.name).sort());
  assert.ok(listed.includes('Listed A to Z. This is not a ranking. Distance is part of each time.'));
  assert.throws(() => sandboxes({html: source, data: {...D, plugins: {...D.plugins, ranked: true}}}), /not one size/);
  // Every label counts its own runs.
  next.plugins.results.boxd = {size: '4c/8G', seen: 'Not known', cold: Array(9).fill(2000), wake: Array(7).fill(900), wake_note: 'Two stops failed'};
  const mixed = plain(sandboxes({html: source, data: next}).body);
  for (const w of ['5 to 9 cold starts and 5 to 7 wakes each', '1.20 to 1.60 of 5', '0.90 to 0.90 of 7. Two stops failed']) assert.ok(mixed.includes(w), w);
  delete next.plugins.results.boxd.wake_note;
  assert.throws(() => sandboxes({html: source, data: next}), /boxd\.sh does not say why it has fewer wakes/);
  // A provider with no times says why.
  next.plugins.results.boxd.wake_note = 'Two stops failed';
  next.plugins.results.instabox = {unmeasured: 'Not measured yet'};
  const some = sandboxes({html: source, data: next}).body;
  assert.deepEqual(rows(some, 'sb-plug').at(-1), ['instabox.sh', 'Not measured yet']);
  assert.equal(rows(some, 'sb-ran').length, 8, 'nothing is said of a sandbox that never ran');
  // The film's clock names a median it stops before, and only then.
  assert.ok(!plain(some).includes('The film’s clock stops'));
  assert.throws(() => sandboxes({html: source, data: D, has: f => !f.endsWith('starts-tall.webp')}), /the film "starts" has no assets\/sandboxes\/starts-tall\.webp/);
});

test('the three speed tests stay apart, and the cloud plugins are listed, never ranked', () => {
  const tests = ['local', 'hub', 'plugins'].map(part);
  for (const [i, t] of tests.entries()) for (const w of ['Clock starts', 'Clock stops', i < 2 ? '30 Dec 2026' : '1 Jan 2027, 10:22 to 10:51 UTC']) assert.ok(plain(t).includes(w), w);
  assert.match(words, /Read each one on its own, never against the others/);
  assert.equal(main.split('class="sb-lanes"').length, 2, 'one chart, of the hub test');
  assert.ok(!/sb-lane|sb-bar|data-sort/.test(tests[2]), 'the cloud plugins have a bar or a sort');
  const listed = rows(tests[2], 'sb-plug'), timed = listed.filter(r => r.length === 5);
  assert.deepEqual(timed.map(r => r[0]), ['blaxel.ai', 'boat.dev', 'boxd.sh', 'daytona.io', 'e2b.dev', 'instabox.sh', 'modal.com', 'morph.so', 'sprites.dev']);
  assert.ok(timed.every(r => (r[0] === 'boxd.sh' ? '4c/16G' : '4c/8G') === r[1] && r[2]), 'each with its size and its place');
  assert.deepEqual(timed.find(r => r[0] === 'boat.dev'), ['boat.dev', '4c/8G', 'France', '2.87 s 2.82 to 3.09', '0.70 s 0.56 to 0.86']);
  assert.deepEqual(timed.filter(r => !/\d s/.test(r[4])).map(r => [r[0], r[4]]), [['blaxel.ai', 'Not validated Our account cannot archive'], ['modal.com', 'No wake']]);
  assert.ok(plain(tests[0]).includes('5 runs, median') && plain(tests[1]).includes('5 cold starts each') && plain(tests[2]).includes('10 cold starts and 10 wakes each') && plain(tests[2]).includes('Median, then fastest to slowest'));
  assert.equal(listed.length, 9);
  assert.deepEqual(listed[5], ['instabox.sh', '4c/8G', 'Newark, US', '10.78 s 6.45 to 14.64', '10.61 s 7.48 to 11.21']);
  assert.ok(!/not measured|\beight\b/i.test(words), 'nine of nine');
  // One run on one day: no other date stands beside a cloud time.
  for (const id of ['plugins', 'starts']) assert.deepEqual(plain(part(id)).match(/\d+ [A-Z][a-z]{2} 20\d\d/g), ['1 Jan 2027'], id);
  // Where it was run from, who that may favour, and what is not the provider's doing stand beside the times.
  assert.match(plain(tests[2]), /called from Warsaw Listed A to Z\. This is not a ranking\. Five of the nine had their sandbox in the US when we looked.*ran in a boat\.dev sandbox, which may favour boat\.dev/);
  for (const w of ['looks for a finished start every 2 s here, and every 1 s at the others', 'It has no size with 4 vCPU and 8 GB', 'We took the 16 GB, twice the memory of the others', 'a template we built with 4 vCPU and 8 GB', 'No other fell by more than 0.17 s',
    '4 vCPU and 8 GB, but 16 GB at boxd.sh', 'On paid terms at all nine',
    // A place is one sandbox's, and two providers' changed during the day.
    'Where one warm-up sandbox per provider reached the internet from, not all ten runs', 'the same day we also saw instabox.sh in Frankfurt and St. Louis, and modal.com in Chicago and London',
    // Never instabox.sh's times without these beside them, nor a cause we do not know.
    'Its API is the furthest from Warsaw: 190 ms to connect, against 1 to 119 ms for the others', 'we cannot explain the rest']) assert.ok(plain(tests[2]).includes(w), w);
  // All of it is read without a press: none of it, nor the city, the day, the size and the release, is folded away.
  for (const w of [...D.plugins.notes.map(([, note]) => note), 'Listed A to Z. This is not a ranking', 'called from Warsaw', '1 Jan 2027', 'Release Pill v1.0.3', 'On paid terms at all nine']) assert.ok(plain(tests[2].replace(/<details[\s\S]*?<\/details>/g, '')).includes(w.replaceAll('\u00a0', ' ')), `folded away: ${w}`);
  // The cloud rows of the earlier tests are withdrawn: no cloud provider stands in the hub's chart, nor a time from Dubai anywhere.
  assert.deepEqual(D.hub.targets.map(t => t.what), ['Self-hosted', 'Self-hosted', 'Self-hosted']);
  assert.ok(!/4\.58|12\.38/.test(words) && !/"origin": "Dubai"/.test(read('public/sandboxes/benchmarks.json')));
  assert.ok(!/fastest (?:cloud|provider|sandbox)|the fastest\b/i.test(words));
});

test('what each cloud ran on is said for all nine: the size asked for, the size it gave, and paid terms, never a free plan', () => {
  const data = read('public/sandboxes/benchmarks.json'), ran = rows(part('methodology'), 'sb-ran');
  assert.deepEqual(ran, [
    ['blaxel.ai', '--size large', '4 vCPU, 8 GB', 'nproc and memory, inside', 'Tier 1, bought credit'],
    ['boat.dev', '--size default', '4 vCPU, 8 GB', 'nproc and memory, inside', 'Monthly plan'],
    ['boxd.sh', '--size medium', '4 vCPU, 16 GB', 'nproc and memory, inside', 'Pay as you go'],
    ['daytona.io', '--size large', '4 vCPU, 8 GB', 'cgroup limits, inside', 'Starter at $0 a month, card on file'],
    ['e2b.dev', '--size default', '4 vCPU, 8 GB', 'nproc and memory, inside', 'Hobby at $0 a month, card on file'],
    ['instabox.sh', '--size default', '4 vCPU, 8 GB', 'nproc and memory, inside', 'Monthly plan, Pro'],
    ['modal.com', '--size large', '4 vCPU, 8 GB', 'Its own list', 'Starter, pay as you go'],
    ['morph.so', '--vcpu 4 --ram-gb 8', '4 vCPU, 8 GB', 'nproc and memory, inside', 'Developer, bought credit'],
    ['sprites.dev', '--size default', '4 vCPU, 8 GB', 'nproc and memory, inside', 'Fly.io Developer, pay as you go'],
  ]);
  // instabox.sh was on Pro for every run there is. Two of the nine are $0 plans with a card, so it is paid terms, and never paid plans at all nine.
  for (const [where, t] of [['page', words], ['data', data]]) {
    assert.ok(!/\bFree (?:plan|tier|has|runs)\b|on its free\b|free plan/i.test(t), `${where}: a free plan`);
    assert.ok(!/paid plans? (?:at|on|for) (?:all|every)|same size|uniform size/i.test(t), `${where}: more than is so`);
    // The earlier sizes and days are gone with their runs, and nothing says that paying, or a larger machine, made a start quicker.
    assert.ok(!/2c\/4G|191 ms|"later"/.test(t), `${where}: an earlier run`);
  }
});

test('what could not be validated, our accounts’ caps and the names of our servers stay out of the page and its data', () => {
  const data = read('public/sandboxes/benchmarks.json');
  for (const [where, t] of [['page', words], ['data', data]])
    for (const no of [/p95|percentile/i, /\b25 ms\b/, /about 10 s\b/, /HTTP 402|monthly cap|\$1 trial is used|resets on/i, /Home Sandbox|Proxmox Threads/]) assert.ok(!no.test(t), `${where}: ${no}`);
  assert.equal(D.plugins.results.blaxel.wake, null);
  // The hub's build is named for what it is. Its exact name is in the data.
  assert.ok(!/redpill/i.test(words) && D.hub.build.includes(D.hub.commit) && D.hub.build.includes('1.0.4-'));
  assert.match(words, /a pre-release build of Pill 1\.0\.4 \( ?888096df ?\) for the hub test/);
  assert.match(words, /blaxel\.ai wake Our account cannot archive a sandbox, which Blaxel turns on by request, so we could not validate what we timed/);
});

test('the first screen says where agents can run, links to each part, and keeps its one figure to the machine it was timed on', () => {
  const top = main.slice(0, main.indexOf('</header>')), says = plain(top);
  for (const w of ['isolated Linux microVMs on your own machine', 'nine cloud providers', 'your own servers', 'Provider failover', 'Open plugin API', ...D.providers.map(p => p.name)]) assert.ok(says.includes(w), w);
  assert.match(says, /A local Isolated VM boots and answers its first command in 0\.63 s\. Median of 5 runs on an M4 Max MacBook Pro, Pill v1\.0\.3, 30 Dec 2026/);
  assert.ok(!/libkrun/.test(says), 'the driver of one Mac, said of every machine');
  assert.deepEqual([...top.matchAll(/<a href="#([^"]+)"><b>/g)].map(m => m[1]), ['capabilities', 'benchmarks', 'cost-explorer', 'in-action', 'plugin-api']);
});

test('it says slowest of five, how the median is found, and a local restart is no resume', () => {
  assert.equal(words.match(/slowest of 5/gi).length, 8);
  assert.match(words, /Median The middle run, or halfway between the middle two/);
  assert.deepEqual([median([3, 1, 2]), median([4, 1, 2, 3])], [2, 2.5]);
  assert.match(plain(part('local')), /A fast restart is a reboot and a command\. The disk is kept and memory is not restored/);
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
    ['boxd.sh',     'Jobs only', 'Yes', 'Yes', 'Yes', 'No',  'Yes', 'No',                'No',            '4c/16G',  '$0.30 at 4c/16G'],
    ['sprites.dev', 'Yes',       'Yes', 'No',  'No',  'No',  'No',  'No',                'No',            '8c/32G',  '$0.33'],
    ['modal.com',   'Yes',       'No',  'No',  'Yes', 'No',  'No',  'T4 to B300',        'No',            '16c/32G', '$0.48'],
    ['blaxel.ai',   'Yes',       'Yes', 'No',  'Yes', 'No',  'No',  'No',                'No',            '8c/16G',  '$0.33'],
    ['morph.so',    'Jobs only', 'Yes', 'No',  'No',  'No',  'No',  'No',                'No',            '8c/32G',  '$0.20 at 4c/16G'],
  ]) assert.deepEqual(caps[name], r, name);
  const gpus = rows(main, 'sb-gpus');
  assert.deepEqual(gpus.find(r => r[0] === 'H100'), ['H100', 'No public price', '$4.29']);
  assert.match(words, /\$0\.50 an hour, so \$12\.00 at least/);
  assert.match(words, /instabox\.sh ties each GPU to a fixed share of CPU and memory.*the ones it lists for Functions, as it gives none for sandboxes/);
  assert.ok(words.includes('Largest named size'));
  // The specification it links to is the one that release ships.
  for (const [, href] of main.matchAll(/href="([^"]*plugin-spec[^"]*)"/g)) assert.equal(href, 'https://github.com/pill-tech/pill/blob/v1.0.3/pill/docs/pill-sandbox-plugin-spec.md');
});

test('the routing rules stand with the failover film, and the words that leave something out lead to it', () => {
  // Whoever comes for failover (/x/sandbox-failover, #in-action) reaches the rules from the first film's own words, and never across the second film.
  const action = part('in-action'), at = s => { const i = action.indexOf(s); assert.ok(i > 0 && action.indexOf(s, i + 1) < 0, s); return i; };
  const order = ['id="failover"', 'href="#routing"', 'data-tall="/assets/sandboxes/failover-tall.mp4"', 'id="routing"', 'id="starts"', 'data-tall="/assets/sandboxes/starts-tall.mp4"'].map(at);
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  const left = part('cost-explorer').match(/<p class="sb-note">Leaves out[\s\S]*?<\/p>/)[0];
  assert.deepEqual([...left.matchAll(/<a href="#(\w+)">([^<]+)<\/a>/g)].map(m => m.slice(1)), [['gpus', 'GPUs'], ['macos', 'macOS']]);
  // Each leads to a row that is closed until then, and is still counted by its own name when it is pressed.
  for (const id of ['routing', 'gpus', 'macos']) assert.ok(main.includes(`<details class="sb-det">\n        <summary id="${id}" data-track="faq:sandboxes-${id}">`), id);
  assert.ok(!/<details[^>]*\sopen/.test(main), 'a row that is open from the start');
  // On a phone the table has no columns to speak of.
  assert.ok(words.includes('What the features mean') && !/each column means/.test(words));
});

test('it says of routing, the local microVM and the plugin check only what v1.0.3 does', () => {
  // sandbox:auto goes through the sandbox providers and stops there: it never ends on this machine.
  assert.match(plain(part('in-action')), /sandbox:auto tries the providers that run threads, in your order, your own plugins included\. .*It never moves to a local Isolated VM/);
  // The local microVM is built in, not a plugin, and its guest is Linux on either host.
  assert.match(plain(part('local')), /a Linux microVM on your own Mac or Linux machine\. It is built into Pill/);
  assert.match(plain(part('plugin-api')), /All nine cloud providers use this same protocol/);
  assert.ok(!/every built-in provider/i.test(words));
  // The six are what a heavy job uses. A thread's sandbox is reached at an address, so its plugin has a seventh.
  assert.match(plain(part('plugin-api')), /Heavy jobs need only these six\. An agent’s thread also needs endpoint/);
  // `plugin test` alone never makes a sandbox: the six commands are run by --live, and each line says which it is.
  const code = part('plugin-api').match(/<pre[\s\S]*?<\/pre>/)[0].replace(/<[^>]+>/g, '');
  assert.ok(code.includes('# Check its answers. This makes no sandbox\npill-hub plugin test ./pill-sandbox-proxmox\n'));
  assert.ok(code.includes('# Run all six for real, on a new sandbox\n# It asks first, as this can cost money\npill-hub plugin test ./pill-sandbox-proxmox --live\n'));
  assert.ok(!/commands passed|6\/6/.test(words), 'it never prints that');
  // No line is longer than the attach command's, which the box is as wide as on a desktop.
  for (const line of code.split('\n')) assert.ok(line.length <= 53, `${line.length}: ${line}`);
  // Some calls are given their time limit, too (PILL_SANDBOX_TIMEOUT_S, PILL_SANDBOX_TTL_S).
  assert.ok(!/nothing else/.test(words) && /its own secret\. Longer calls also get their time limit/.test(words));
  // The outline of a run follows the test as it was made: asked again until it runs, a wake only where there is one, destroyed whatever happens.
  const steps = [...main.match(/<ol class="sb-steps">[\s\S]*?<\/ol>/)[0].matchAll(/<li(?: class="(\w+)")?><code[^>]*>(\w+)/g)].map(m => [m[2], m[1] ?? '']);
  assert.deepEqual(steps, [['describe', ''], ['create', 'from'], ['status', 'on'], ['exec', 'to'], ['exec', ''], ['stop', ''], ['resume', 'from'], ['status', 'on'], ['exec', 'to'], ['destroy', '']]);
  assert.match(plain(part('methodology')), /your provider may charge for it.*Every 100 ms, until it is running.*Skipped, with the wake, where it cannot resume.*after 45 seconds asleep or more.*Every time, even after a step fails/);
});

test('the films are the final silent cuts, routing first, and the words beside each say what it shows', () => {
  // pill-tech/marketing, campaigns/exp-10-sandboxes: anim2-failover-v2/final at b81be99 and anim1-race-v2/final at aa0637d. Neither has a sound track. The first starts film named
  // the wrong plan for instabox.sh, so it must never come back.
  const cuts = {'failover.mp4': 'd3d77df21169af865ccef30e54eb439297cc947aa3d6aace13e887b736f8627f', 'failover-tall.mp4': '82be247f023e7ede1fa622de09a5ba77990d440a77e99509085d930901d20291', 'starts.mp4': '61a619718fbe3208ba2c009f5e22a424c89c125526a56d8f3224de7763e30128', 'starts-tall.mp4': '29974641e6c4d2c656ee1a6b1095cfea8fa29ac0962e88b7cf63526fe485032a'};
  for (const [f, want] of Object.entries(cuts)) assert.equal(sha(`public/assets/sandboxes/${f}`), want, f);
  // A film without sound says so in its name. An MP4 names each track's kind in an `hdlr` box: every one of these has one track, of pictures.
  for (const f of Object.keys(cuts)) { const mp4 = readFileSync(join(root, `public/assets/sandboxes/${f}`)).toString('latin1'); assert.deepEqual([mp4.split('vide').length > 1, mp4.includes('soun')], [true, false], f); }
  for (const {label} of D.films) assert.match(label, /^Silent film: /);
  // The starts film opens on nine empty lanes, which as a still show no result, so its picture is its results instead.
  const results = {'starts.webp': 'ae2ef72224c6369def4269eace1dce9d766a75c444ccde64d3b9c95a6c85e265', 'starts-tall.webp': '3f56f45f5209464b7fc91d34b571d494b74a49435a411d2cb76e245d6430898d'};
  for (const [f, want] of Object.entries(results)) assert.equal(sha(`public/assets/sandboxes/${f}`), want, f);
  assert.deepEqual(readdirSync(join(root, 'public/assets/sandboxes')).sort(), D.films.flatMap(({id}) => ['-tall.mp4', '-tall.webp', '.mp4', '.webp'].map(end => id + end)).sort());
  const action = part('in-action'), says = plain(action);
  // Each can be played without script, asks for nothing until then, and makes no sound by itself.
  assert.deepEqual([...action.matchAll(/<video src="\/assets\/sandboxes\/(\w+)\.mp4" poster="\/assets\/sandboxes\/\1\.webp" data-tall="\/assets\/sandboxes\/\1-tall\.mp4" data-tall-poster="\/assets\/sandboxes\/\1-tall\.webp" width="1920" height="1080" controls muted playsinline preload="none" aria-label="[^"]+">/g)].map(m => m[1]), ['failover', 'starts']);
  assert.ok(!/autoplay|\bloop\b/.test(action));
  assert.match(says, /boat\.dev is dragged above Modal, so the fifth agent starts on boat\.dev, and the four stay where they are\. .*Its order and its limit of four are an example/);
  assert.ok(!/GPU|thin line/i.test(says), 'what only the first cuts showed');
  assert.match(says, /A to Z, not a ranking/);
  // The film stops its clock before one provider is done, and carries no size, count or day. The words beside it do.
  assert.match(says, /Grey bar Still starting\. The film’s clock stops at 10 s, before instabox\.sh’s median of 10\.78 s/);
  assert.match(plain(part('starts')), /Size 4 vCPU and 8 GB, but 16 GB at boxd\.sh Sample 10 cold starts each, 1 Jan 2027/);
  assert.ok(!/dropped|zero[- ]downtime|uninterrupted|local(?:ly)? first|fills? first|\brac(?:e|es|ing)\b/i.test(says));
});

test('the costs shown are the default hours, cheapest first, with each plan’s fee and credit in sight', () => {
  const shown = [...main.matchAll(/<li data-busy="([\d.]+)" data-light="([\d.]+)" data-fee="(\d+)" data-credit="(\d+)"[^>]*>([\s\S]*?)<\/li>/g)];
  assert.equal(shown.length, 9);
  // Shown before plans, and it says so. With plans counted, a row names the one that was.
  assert.match(plain(part('cost-explorer')), /Compute only, before plan fees/);
  assert.ok(!/larger plan/.test(words), 'no larger plan is needed for this size');
  for (const w of ['Smallest plan: $20 fee, $20 credit', 'Pro plan: $20 fee, $20 credit', 'Starter plan: $30 credit', 'Cloud range $3.40 to $47.59']) assert.ok(words.includes(w), w);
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
  // The growth report counts a button that leads to the download by its name: cta:<page>-install (ops/growth/aeo.py).
  assert.deepEqual([...main.matchAll(/<a\b[^>]*href="\/#download"[^>]*>/g)].map(m => m[0].match(/data-track="([^"]+)"/)?.[1]), ['cta:sandboxes-install', 'cta:sandboxes-install-end']);
  for (const [a] of main.matchAll(/<a\b[^>]*\bhref="https:[^>]*>/g)) assert.match(a, /data-outbound="sandboxes:[a-z-]+"/);
  for (const [, id] of main.matchAll(/href="#([^"]+)"/g)) assert.equal(main.split(`id="${id}"`).length, 2, id);
  for (const id of ['benchmarks', 'capabilities', 'cost-explorer', 'in-action', 'plugin-api', 'methodology', 'setup']) assert.equal(main.split(`<section id="${id}"`).length, 2, id);
});

test('its structured data is an article about a dataset, and the dataset is the file the page was made from', () => {
  const graph = JSON.parse(one(/<script type="application\/ld\+json">\n([\s\S]*?)\n<\/script>/g))['@graph'], node = t => graph.find(n => n['@type'] === t);
  // The day it went live is set with its release (`published` in ops/build-flagship.mjs), after the last test. The article never reads as changed before that day; its data keeps its own.
  const {datePublished, dateModified} = node('TechArticle');
  assert.equal(datePublished, '2027-01-02');
  assert.ok(dateModified >= datePublished && datePublished >= D.plugins.measured.date);
  assert.equal(node('Dataset').dateModified, D.plugins.measured.date);
  assert.equal(node('Dataset').temporalCoverage, `${D.measured.date}/${D.plugins.measured.date}`);
  assert.equal(node('Dataset').distribution.contentUrl, `${URL_}benchmarks.json`);
  assert.equal(node('Dataset').license, 'https://opensource.org/licenses/MIT');
  assert.equal(read('public/sandboxes/benchmarks.json'), read('src/landing/pages/sandboxes/data/benchmarks.json'));
});

test('no other page changes with it: its files are its own, and only the sitemap names it', () => {
  for (const f of ['public/index.html', 'public/support/index.html', 'public/integrations/index.html', 'public/compare/open-source-agent-workspaces/index.html', 'public/llms.txt', 'public/assets/site.css', 'public/assets/site.js']) assert.ok(!/\/sandboxes\/|sandboxes\.(?:css|js)|\.sb-/.test(read(f)), f);
  assert.equal(read('public/sitemap.xml').split(`<loc>${URL_}</loc>`).length, 2);
  assert.ok(existsSync(join(root, 'public/assets/sandboxes.css')) && !page.includes('/assets/site.js'));
});
