// Browser test of /sandboxes/, read from public/ as if at https://pill.dev, with the policy of its _headers. No request leaves the machine.
//   look   the page at eight sizes, light and dark: axe-core, nothing wider than the window, no error, no type under 13px, every heading on two lines
//          or fewer, never two Signal buttons in one window, every row on the page's own rails and no word past its edges; a picture of the whole page and
//          of the first screen for each in OUT
//   act    a start plays back in the time it was measured at; the filters keep the providers that have everything asked for; the table sorts; the costs
//          are the JSON's own sums at any hours, load and plan, a bar is as long as its cost and nothing at $0; on a phone, by touch, the controls say what
//          they changed beside themselves; Tab never stops on what is not drawn; a link to a closed row opens it below the bar, whatever the filters keep
//          and with motion too; the first screen has its links in sight; the short links' anchors land; what is copied is what is shown; the download is counted
//          once; a film plays at a press, in the cut that fits the window, and goes back to its picture; without script and with reduced motion nothing
//          is missing
// Run in a disposable sandbox or CI VM (it downloads a browser), not on a workstation:
//   npm i --no-save --prefix /tmp/e2e playwright@1.66.1 axe-core@4.14.1 && /tmp/e2e/node_modules/.bin/playwright install chromium
//   NODE_MODULES=/tmp/e2e/node_modules OUT=/tmp/sandboxes node ops/tests/e2e/sandboxes.mjs [look] [act]
// Playwright's Chromium cannot decode the films (H.264). To see them play, install Google Chrome (playwright install chrome) and set CHANNEL=chrome.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {existsSync, mkdirSync, readFileSync, statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, extname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {median, monthly, seconds, spread, usd} from '../../sandboxes-page.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..'), pub = join(root, 'public');
const require = createRequire(join(resolve(process.env.NODE_MODULES || join(root, 'node_modules')), 'x.js'));
const {chromium} = require('playwright'), AXE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const OUT = resolve(process.env.OUT || join(tmpdir(), 'pill-sandboxes'));
mkdirSync(OUT, {recursive: true});
const parts = process.argv.slice(2).length ? process.argv.slice(2) : ['look', 'act'];
const SITE = 'https://pill.dev', PATH = '/sandboxes/', D = JSON.parse(readFileSync(join(pub, 'sandboxes/benchmarks.json'), 'utf8'));
const TYPES = {'.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.mp4': 'video/mp4', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json'};
const CSP = /^\s*Content-Security-Policy:\s*(.*)$/m.exec(readFileSync(join(pub, '_headers'), 'utf8'))[1];
const browser = await chromium.launch(process.env.CHANNEL ? {channel: process.env.CHANNEL} : {});
const failures = [];
let passed = 0;
const check = async (name, options, run) => {
  const context = await browser.newContext({reducedMotion: 'reduce', ...options}), page = await context.newPage(), events = [], errors = [];
  await context.route('**/*', r => {
    const url = new URL(r.request().url());
    if (url.origin !== SITE) { errors.push(`asks for ${url.href}`); return r.abort(); }
    if (url.pathname === '/a/e') { events.push(JSON.parse(r.request().postData() || '{}')); return r.fulfill({status: 204}); }
    let file = join(pub, decodeURIComponent(url.pathname));
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file)) return r.fulfill({status: 404, body: 'not found'});
    const headers = {'content-type': TYPES[extname(file)] || 'application/octet-stream', 'content-security-policy': CSP}, body = readFileSync(file);
    // A film is asked for in parts, as Cloudflare Pages serves it.
    const part = /^bytes=(\d+)-(\d*)$/.exec(r.request().headers().range || '');
    if (!part) return r.fulfill({status: 200, headers, body});
    const from = +part[1], to = Math.min(part[2] ? +part[2] : body.length - 1, body.length - 1);
    return r.fulfill({status: 206, headers: {...headers, 'accept-ranges': 'bytes', 'content-range': `bytes ${from}-${to}/${body.length}`}, body: body.subarray(from, to + 1)});
  });
  // analytics.js counts nothing for a browser that says it is automated. Without a beacon it falls back to fetch, whose body can be read here.
  await context.addInitScript(() => { Object.defineProperty(Navigator.prototype, 'webdriver', {get: () => false}); Navigator.prototype.sendBeacon = () => false; });
  page.on('console', m => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', e => errors.push(String(e)));
  try { await run(page, events); assert.deepEqual(errors, []); passed++; } catch (e) { failures.push(name); console.log(`FAIL ${name}: ${String(e.message).split('\n').slice(0, 14).join(' / ')}`); }
  await context.close();
};
// The checks run a few at a time: each has a context of its own.
const all = async (jobs, width = 4) => { await Promise.all(Array.from({length: width}, async () => { for (let j; (j = jobs.shift());) await check(...j); })); };
const open = (p, hash = '') => p.goto(SITE + PATH + hash, {waitUntil: 'load'}).then(() => p.evaluate(() => document.fonts.ready.then(() => 0)));

const SIZES = [['wide', 1920, 1080], ['desktop', 1440, 900], ['laptop', 1280, 720], ['small-laptop', 1024, 768], ['ipad', 834, 1194], ['wide-phone', 480, 900], ['phone', 390, 844], ['small-phone', 320, 640]];
const look = () => all(SIZES.flatMap(([size, width, height]) => ['light', 'dark'].flatMap(colorScheme => [
  [`${size}-${colorScheme}`, {viewport: {width, height}, colorScheme}, async p => {
    await open(p);
    await p.screenshot({path: join(OUT, `${size}-${colorScheme}-fold.jpg`), type: 'jpeg', quality: 82});
    await p.evaluate(() => { for (const d of document.querySelectorAll('.sb-det')) d.open = true; });
    await p.screenshot({path: join(OUT, `${size}-${colorScheme}.jpg`), type: 'jpeg', quality: 78, fullPage: true});
    await p.evaluate(() => Promise.all([...document.querySelectorAll('.sb-frame video')].map(v => { const i = new Image(); i.src = v.poster; return i.decode(); })));
    // Parts of the page by themselves, without the bar that would stand over them.
    await p.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; document.querySelector('.top').style.visibility = 'hidden'; });
    for (const id of ['plugins', 'cost-explorer', 'in-action', 'plugin-api', 'methodology']) await p.locator(`#${id}`).screenshot({path: join(OUT, `${size}-${colorScheme}-${id}.jpg`), type: 'jpeg', quality: 82});
    await p.evaluate(() => { document.querySelector('.top').style.visibility = ''; });
    const got = await p.evaluate(() => {
      const E = document.documentElement, seen = e => e.getClientRects().length > 0 && !e.closest('.live,.vh,thead');
      const lines = e => { const boxes = []; for (const t = document.createTreeWalker(e, 4), r = document.createRange(); t.nextNode();) { r.selectNodeContents(t.currentNode); boxes.push(...r.getClientRects()); } let n = 0, last = -Infinity; for (const y of boxes.filter(b => b.width > 1).map(b => b.bottom).sort((a, b) => a - b)) { if (y - last > 12) n++; last = y; } return n; };
      const main = [...document.querySelectorAll('main *')].filter(seen), signal = main.filter(e => getComputedStyle(e).backgroundColor === 'rgb(255, 64, 25)');
      return {
        over: E.scrollWidth - E.clientWidth,
        small: main.filter(e => !e.closest('svg') && [...e.childNodes].some(n => n.nodeType === 3 && n.data.trim()) && parseFloat(getComputedStyle(e).fontSize) < 13).map(e => e.textContent.slice(0, 30)),
        tall: main.filter(e => /^H[123]$/.test(e.tagName) && lines(e) > 2).map(e => `${lines(e)}: ${e.textContent}`),
        past: main.filter(e => !e.closest('pre,svg') && e.getBoundingClientRect().right > innerWidth + 1).map(e => `${e.tagName}.${e.className}`),
        // A number and its unit, a price or a clock is never broken over two lines, nor cut by its cell.
        broken: main.filter(e => e.matches('.sb-num,.sb-cost b') && new Set([...e.getClientRects()].map(r => Math.round(r.top))).size > 1).map(e => e.textContent),
        cut: main.filter(e => e.matches('td,th,dd,.sb-pill p,.sb-who,.sb-took') && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline').map(e => `${e.className || e.tagName}: ${e.textContent.trim().slice(0, 40)}`),
        press: main.filter(e => e.matches('button,.button,summary,input:not([type=radio],[type=checkbox])')).filter(e => { const r = e.getBoundingClientRect(); return r.height < (e.closest('th') ? 24 : 44); }).map(e => e.textContent.slice(0, 20)),
        // The cut each film has here, and the shape of its frame.
        // A place, and the words that stand for a time, each on one line beside the times.
        parted: [...document.querySelectorAll('.sb-plug td[data-l=Location],.sb-plug .sb-q')].filter(e => lines(e) > 1).map(e => e.textContent),
        films: [...document.querySelectorAll('.sb-frame')].map(f => { const v = f.querySelector('video'), r = v.getBoundingClientRect(); return [v.src.split('/').pop(), v.poster.split('/').pop(), (r.width / r.height).toFixed(2), v.controls]; }),
        signal: signal.length,
        // The rails: what a row shows, and what a press opens, all start on one line and end on the page's right edge, and no word stands outside it.
        rails: (() => {
          const edge = document.querySelector('.sb-h').getBoundingClientRect(), all = [...document.querySelectorAll('.sb-main,.sb-det>:not(summary,p)')].map(e => e.getBoundingClientRect());
          const words = main.filter(e => !e.closest('pre,.sb-pill,h1,output') && !e.querySelector('button')).filter(e => [...e.childNodes].some(n => { if (n.nodeType !== 3 || !n.data.trim()) return false; const r = document.createRange(); r.selectNodeContents(n); return [...r.getClientRects()].some(b => b.width > 1 && (b.left < edge.left - 2 || b.right > edge.right + 2)); }));
          return {starts: [...new Set(all.map(b => Math.round(b.left - edge.left)))], ends: [...new Set(all.map(b => Math.round(edge.right - b.right)))], out: words.map(e => e.textContent.trim().slice(0, 30)), third: Math.round((edge.width + parseFloat(getComputedStyle(document.querySelector('.sb-row')).columnGap)) / 3)};
        })(),
      };
    });
    assert.ok(got.over <= 0, `${got.over}px wider than the window`);
    for (const k of ['small', 'tall', 'past', 'broken', 'cut', 'press', 'parted']) assert.deepEqual(got[k], [], k);
    assert.deepEqual(got.rails.out, [], 'words outside the page’s edges');
    assert.deepEqual(got.rails.ends, [0], 'a row that ends off the right edge');
    assert.ok(Math.max(...got.rails.starts) - Math.min(...got.rails.starts) <= 1 && Math.abs(got.rails.starts[0] - (width < 800 ? 0 : got.rails.third)) <= 1, `rows start at ${got.rails.starts}, not ${got.rails.third}`);
    // Beside each other, the links and the names they lead to stand on one line.
    if (width >= 1100) assert.ok(await p.evaluate(() => { const top = e => { const r = document.createRange(); r.selectNodeContents(e); return r.getClientRects()[0].top; }; return Math.abs(top(document.querySelector('.sb-index b')) - top(document.querySelector('.sb-on>p'))) <= 1; }), 'the links are off the line of the names');
    assert.deepEqual(got.films, D.films.map(({id}) => width < 480 ? [`${id}-tall.mp4`, `${id}-tall.webp`, id === 'starts' ? '0.66' : '0.70', false] : [`${id}.mp4`, `${id}.webp`, '1.78', false]));
    // The button of a film stands on bare ground: under it, 3px round it and 10px to its left, where a title may end, the picture as it is drawn here has one
    // colour. And the frame cuts nothing off.
    const under = await p.evaluate(() => Promise.all([...document.querySelectorAll('.sb-frame')].map(async f => {
      const v = f.querySelector('video'), r = v.getBoundingClientRect(), b = f.querySelector('.sb-play>span').getBoundingClientRect(), i = new Image();
      i.src = v.poster;
      await i.decode();
      const k = r.width / i.naturalWidth, top = parseFloat(getComputedStyle(v).objectPosition.split(' ')[1]) / 100 * (i.naturalHeight - r.height / k), c = Object.assign(document.createElement('canvas'), {width: i.naturalWidth, height: i.naturalHeight}), g = c.getContext('2d', {willReadFrequently: true});
      g.drawImage(i, 0, 0);
      const drawn = (x, y, w, h) => { const d = g.getImageData(Math.round(x), Math.round(y), Math.round(w), Math.round(h)).data, far = [0, 1, 2].map(n => { let lo = 255, hi = 0; for (let at = n; at < d.length; at += 4) { lo = Math.min(lo, d[at]); hi = Math.max(hi, d[at]); } return hi - lo; }); return Math.max(...far); };
      const cut = i.naturalHeight - r.height / k - top;
      return {name: v.poster.split('/').pop(), button: drawn((b.left - r.left - 10) / k, (b.top - r.top - 3) / k + top, (b.width + 13) / k, (b.height + 6) / k), above: top > 1 ? drawn(0, 0, i.naturalWidth, top) : 0, below: cut > 1 ? drawn(0, i.naturalHeight - cut, i.naturalWidth, cut) : 0};
    })));
    for (const u of under) assert.ok(u.button <= 12 && u.above <= 12 && u.below <= 12, `a film’s button or frame is on its picture: ${JSON.stringify(u)}`);
    assert.equal(got.signal, 1, 'one Signal button on the page');
  }],
  // axe-core is a script of its own, which the page's policy would refuse.
  [`${size}-${colorScheme}: axe`, {viewport: {width, height}, colorScheme, bypassCSP: true}, async p => {
    await open(p);
    await p.evaluate(() => { for (const d of document.querySelectorAll('.sb-det')) d.open = true; });
    await p.evaluate(AXE);
    const {violations} = await p.evaluate(() => axe.run(document, {resultTypes: ['violations']}));
    assert.deepEqual(violations.map(v => `${v.id} (${v.impact}) at ${v.nodes.slice(0, 3).map(n => n.target.join(' ')).join(', ')}`), []);
  }],
])));

const DESKTOP = {viewport: {width: 1440, height: 900}}, PHONE = {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true};
const names = p => p.evaluate(() => [...document.querySelectorAll('.sb-caps tbody tr')].filter(r => !r.hidden).map(r => r.dataset.name));
const bill = p => p.evaluate(() => [...document.querySelectorAll('.sb-costs li')].slice(1).map(li => [li.querySelector('.sb-who b').textContent, li.querySelector('.sb-cost b').textContent]));
const owed = (hours, how = {}) => D.providers.map(v => [v.name, monthly(v.price, hours, how)]).sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0])).map(([n, c]) => [n, usd(c)]);
const set = (p, hours) => p.evaluate(h => { const i = document.querySelector('#sb-hours'); i.value = h; i.dispatchEvent(new Event('input', {bubbles: true})); }, hours);
// Every bar as long as its cost on the scale below it, to a pixel: none longer for being small, and nothing drawn for $0.
const crooked = async p => {
  await p.waitForTimeout(550);
  return p.evaluate(() => {
    const most = +document.querySelector('#sb-most').textContent.slice(1);
    return [...document.querySelectorAll('.sb-costs li')].map(li => {
      const cost = +li.querySelector('.sb-cost b').textContent.slice(1), bar = li.querySelector('.sb-bar'), is = bar.firstElementChild.getBoundingClientRect().width, due = cost / most * bar.getBoundingClientRect().width;
      return Math.abs(is - due) <= 1 && (cost || !is) ? '' : `${li.querySelector('.sb-who b').textContent}: ${is.toFixed(1)}px for ${cost}, not ${due.toFixed(1)}`;
    }).filter(Boolean);
  });
};
// Where the focus is, and whether anything is drawn there.
const focus = p => p.evaluate(() => { const e = document.activeElement, r = e.getClientRects()[0] ?? e.getBoundingClientRect(), on = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return [e.textContent.trim(), !!on && (e === on || e.contains(on))]; });
const SORTS = ['Provider', 'Largest named size', `${D.pricing.size} an\u00a0hour`], TERMS = 'What the features mean';
const TABLET = {viewport: {width: 834, height: 1194}, hasTouch: true};
// The page at rest: the same place for a fifth of a second.
const still = p => p.evaluate(async () => { for (let last = -1, same = 0; same < 12;) { await new Promise(requestAnimationFrame); same = scrollY === last ? same + 1 : 0; last = scrollY; } });
// The row a link opened: it is open, just under the bar, and what it holds has begun above the foot of the window.
const arrived = async (p, id) => {
  await still(p);
  const at = await p.evaluate(id => { const s = document.getElementById(id), d = s.parentElement, bar = document.querySelector('.top').getBoundingClientRect().bottom; return {open: [...document.querySelectorAll('.sb-det[open]>summary')].map(s => s.id), top: s.getBoundingClientRect().top - bar, holds: innerHeight - s.nextElementSibling.getBoundingClientRect().top, seen: d.contains(document.elementFromPoint(innerWidth / 2, s.getBoundingClientRect().top + 8)), focus: document.activeElement === s}; }, id);
  assert.ok(at.open.includes(id) && at.top >= 0 && at.top < 60 && at.holds > 120 && at.seen && at.focus, `#${id}: ${JSON.stringify(at)}`);
  return at.open;
};
const act = () => all([
  // Under 800px the table's header is not drawn, so its three buttons are no stop for the focus. They are on either side of that width.
  ...[[390, 844], [799, 900], [800, 900], [1440, 900]].map(([width, height]) => [`Tab goes only where something is drawn at ${width}`, {viewport: {width, height}}, async p => {
    await open(p);
    await p.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; });
    const between = width < 800 ? [] : SORTS, walk = async (key, n) => { const seen = []; for (let i = 0; i < n; i++) { await p.keyboard.press(key); seen.push(await focus(p)); } return seen; };
    await p.focus('[data-need=ttl]');
    assert.deepEqual(await walk('Tab', between.length + 1), [...between, TERMS].map(t => [t, true]));
    assert.deepEqual(await walk('Shift+Tab', between.length + 1), [...[...between].reverse(), 'Timed end'].map(t => [t, true]));
    // The header says what it said to a screen reader, at any width.
    assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.sb-caps thead [role=columnheader]')].map(h => h.textContent).filter((_, i) => [0, 1, 9, 10].includes(i))), [SORTS[0], 'Threads', SORTS[1], SORTS[2]]);
    assert.equal(await p.locator('.sb-caps').getByRole('columnheader').count(), 11);
    // All of the page, there and back, without one unseen stop.
    await p.evaluate(() => { document.activeElement.blur(); scrollTo(0, 0); });
    const lost = [];
    for (const key of ['Tab', 'Shift+Tab']) for (let i = 0; i < 90; i++) { await p.keyboard.press(key); const [what, drawn] = await focus(p); if (await p.evaluate(() => !!document.activeElement.closest('main')) && !drawn && !await p.evaluate(() => document.activeElement.matches('input,video'))) lost.push(`${key}: ${what.slice(0, 30)}`); }
    assert.deepEqual(lost, []);
  }]),
  ['a window made narrower and wider again keeps the focus and the sort', {viewport: {width: 800, height: 900}}, async p => {
    await open(p);
    await p.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; });
    await p.focus('.sb-caps th[data-sort=size] button');
    await p.keyboard.press('Enter');
    const sorted = await names(p);
    assert.deepEqual(sorted.slice(0, 3), ['boat.dev', 'instabox.sh', 'modal.com']);
    await p.setViewportSize({width: 799, height: 900});
    await p.waitForFunction(() => document.activeElement === document.body);
    assert.deepEqual(await names(p), sorted);
    await p.keyboard.press('Tab');
    assert.deepEqual(await focus(p), [TERMS, true]);
    await p.setViewportSize({width: 800, height: 900});
    await p.waitForFunction(() => document.querySelector('.sb-caps th button').tabIndex === 0);
    await p.keyboard.press('Shift+Tab');
    assert.deepEqual(await focus(p), [SORTS[2], true]);
    await p.keyboard.press('Enter');
    assert.deepEqual([(await names(p))[0], await p.getAttribute('.sb-caps th[data-sort=price]', 'aria-sort')], ['instabox.sh', 'ascending']);
  }],
  // What the month leaves out, and the rules behind the first film: by key, by press and by touch, with motion and without, whatever the filters keep.
  ...[['desktop', DESKTOP], ['tablet', TABLET], ['phone', PHONE]].flatMap(([size, options]) => ['reduce', 'no-preference'].map(reducedMotion => [`a link opens the row it names at ${options.viewport.width}, motion ${reducedMotion}`, {...options, reducedMotion}, async (p, events) => {
    await open(p);
    const follow = async (id, how) => { const a = p.locator(`.sb a[href="#${id}"]`); await a.scrollIntoViewIfNeeded(); await still(p); if (how === 'key') { await a.focus(); await p.keyboard.press('Enter'); } else if (options.hasTouch) await a.tap(); else await a.click(); };
    const close = () => p.evaluate(() => { for (const d of document.querySelectorAll('.sb-det')) d.open = false; });
    for (const how of ['key', 'press']) for (const id of ['routing', 'gpus', 'macos']) {
      await follow(id, how);
      assert.deepEqual(await arrived(p, id), [id], 'only the row that was linked to');
      await close();
    }
    for (const needs of [['gpus'], ['macos'], ['gpus', 'macos'], ['']]) {
      await p.click('[data-need=""]');
      for (const n of needs) await p.click(`[data-need="${n}"]`);
      assert.deepEqual(await names(p), {gpus: ['instabox.sh', 'modal.com'], macos: ['daytona.io', 'instabox.sh'], 'gpus,macos': ['instabox.sh'], '': D.providers.map(v => v.name).sort()}[needs.join()]);
      for (const id of ['gpus', 'macos']) { await follow(id, 'press'); assert.deepEqual(await arrived(p, id), [id], `${needs} then ${id}`); await close(); }
    }
    // Followed again when it was shut by hand, and it is a row like any other once there.
    await follow('gpus', 'key');
    await arrived(p, 'gpus');
    await p.keyboard.press('Enter');
    assert.equal(await p.locator('.sb-det[open]').count(), 0);
    await follow('gpus', 'key');
    await arrived(p, 'gpus');
    if (reducedMotion === 'reduce') await p.screenshot({path: join(OUT, `${size}-gpus-from-cost.jpg`), type: 'jpeg', quality: 82});
    assert.deepEqual(events.filter(e => /^faq:/.test(e.target)), [], 'a link counted as a press of the row');
  }])),
  ...['routing', 'gpus', 'macos'].flatMap(id => [DESKTOP, PHONE].map(options => [`#${id} is open to who comes with it, at ${options.viewport.width}`, {...options, reducedMotion: 'no-preference'}, async p => {
    await open(p, `#${id}`);
    await p.waitForTimeout(400);
    assert.deepEqual(await arrived(p, id), [id]);
  }])),
  ...[DESKTOP, PHONE].map(options => [`Back returns to the cost note at ${options.viewport.width}`, options, async p => {
    await open(p);
    const a = p.locator('.sb a[href="#gpus"]');
    await a.scrollIntoViewIfNeeded();
    await a.click();
    await arrived(p, 'gpus');
    await p.goBack();
    await still(p);
    assert.equal(await p.locator('.sb-det[open]').count(), 0);
    assert.ok(await a.evaluate(e => { const r = e.getBoundingClientRect(); return r.top >= document.querySelector('.top').getBoundingClientRect().bottom && r.bottom <= innerHeight; }), 'the note is out of sight');
    // And on again, to the row that was open.
    await p.goForward();
    await arrived(p, 'gpus');
    // A row opened by hand is the visitor's own, and no link closes it.
    await p.goBack();
    await p.evaluate(() => { document.querySelector('#macos').parentElement.open = true; });
    await a.click();
    assert.deepEqual(await arrived(p, 'gpus'), ['gpus', 'macos']);
    await p.goBack();
    await still(p);
    assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.sb-det[open]>summary')].map(s => s.id)), ['macos']);
  }]),
  // From the short link for failover, the rules are under the first film and reached from its words.
  ...[DESKTOP, TABLET, PHONE].map(options => [`the routing rules are near #in-action at ${options.viewport.width}`, options, async p => {
    await open(p, '#in-action');
    const at = await p.evaluate(() => { const y = q => document.querySelector(q).getBoundingClientRect().top; return {cue: y('#failover a[href="#routing"]') - y('#in-action h2'), row: y('#routing') - y('#in-action h2'), film: y('#failover .sb-frame'), cueY: y('#failover a[href="#routing"]'), next: y('#starts') - y('#routing'), open: document.querySelector('#routing').parentElement.open}; });
    assert.ok(at.cue > 0 && at.cue < options.viewport.height - 140 && at.next > 0 && !at.open, JSON.stringify(at));
    if (options.viewport.width < 800) assert.ok(at.cueY < at.film, 'the film comes before the way past it');
    console.log(`routing at ${options.viewport.width}: the words ${Math.round(at.cue)}px and the row ${Math.round(at.row)}px below the heading`);
  }]),
  // What it is, where agents run, the way out and the way to each part, before any scrolling.
  ...[[1440, 900], [1280, 720], [834, 1194], [390, 844]].map(([width, height]) => [`the first screen at ${width} by ${height}`, {viewport: {width, height}}, async p => {
    await open(p);
    const low = await p.evaluate(() => ['h1', '.sb-lead p', '.button.signal', '.sb-pill', '.sb-start figcaption b', ...[1, 2, 3, 4, 5].map(n => `.sb-index a:nth-child(${n}) b`)].map(q => [q, document.querySelector('.sb ' + q).getBoundingClientRect().bottom]).filter(([, y]) => y > innerHeight));
    assert.deepEqual(low, []);
  }]),
  ['by touch on a phone, the controls answer beside themselves', PHONE, async p => {
    await open(p);
    await p.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; document.querySelector('.sb-load').scrollIntoView({block: 'center'}); });
    const inSight = q => p.evaluate(q => { const r = document.querySelector(q).getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }, q), at = () => p.evaluate(() => document.querySelector('.sb-costs').getBoundingClientRect().top + scrollY), before = await at();
    await p.locator('.sb-load label').nth(1).tap();
    assert.equal(await p.textContent('#sb-moved dd'), 'boxd.sh $10.30, sprites.dev $12.60');
    assert.equal(await p.textContent('#sb-said'), 'Changed: boxd.sh $10.30, sprites.dev $12.60. Cloud range $3.40 to $47.59.');
    assert.ok(await inSight('#sb-moved') && await inSight('.sb-load'), 'the answer is out of sight of the switch');
    await p.screenshot({path: join(OUT, 'phone-light-use.jpg'), type: 'jpeg', quality: 82});
    await p.locator('.sb-load label').nth(0).tap();
    await p.locator('.sb-plan').tap();
    assert.equal(await p.textContent('#sb-moved dd'), 'modal.com $17.59, boat.dev $20.00, instabox.sh $20.00');
    assert.ok(await p.locator('.sb-basis .sb-with').isVisible() && !await p.locator('.sb-basis .sb-use').isVisible());
    assert.ok(await p.getByText('Smallest plan: $20 fee, $20 credit').isVisible());
    assert.equal(await at(), before, 'the rows jump as the answer comes');
    // A thumb on the slider, dragged to its left end: ten hours, which modal.com's credit pays for whole.
    const box = await p.locator('#sb-hours').boundingBox(), cdp = await p.context().newCDPSession(p), y = box.y + box.height / 2, from = box.x + 17 + (box.width - 34) * 90 / 490;
    const touch = (type, x) => cdp.send('Input.dispatchTouchEvent', {type, touchPoints: type === 'touchEnd' ? [] : [{x, y}]});
    await touch('touchStart', from);
    for (let i = 1; i <= 8; i++) await touch('touchMove', from + (box.x + 2 - from) * i / 8);
    await touch('touchEnd');
    assert.equal(await p.textContent('#sb-h'), '10');
    assert.deepEqual(await bill(p), owed(10, {plan: true}));
    assert.equal(await p.textContent('#sb-moved dd'), '', 'every total moved, so none is named');
    assert.match(await p.getAttribute('#sb-hours', 'aria-valuetext'), /^10 hours, \$0\.00 to \$20\.00 in the cloud$/);
    assert.deepEqual(await crooked(p), []);
    assert.equal(await p.evaluate(() => [...document.querySelectorAll('.sb-costs li')].find(li => li.textContent.includes('modal.com')).querySelector('i').getBoundingClientRect().width), 0);
  }],
  ...[['the local start', '.sb-start', '.sb-pill .sb-clock', '.sb-pill .sb-over', median(D.local.first_command)], ['the hub starts', '.sb-race', '.sb-lanes li:last-child .sb-took b span', '.sb-lanes li:last-child i:last-child', median(D.hub.targets.at(-1).trials)]].map(([name, box, says, fill, ms]) =>
    [`${name} play back in the time measured`, DESKTOP, async p => {
      await open(p);
      // Read against the time of the very frame that drew it, so a busy machine that drops frames changes nothing: from the first frame to the last,
      // the clock on the page and the browser's own must run together.
      const got = await p.evaluate(async ([box, says, ms]) => {
        const el = document.querySelector(box), t = el.querySelector(says.split(' ').slice(1).join(' ')), last = (Math.round(ms / 10) / 100).toFixed(2), seen = [];
        el.querySelector('.sb-again').click();
        for (const from = performance.now(); performance.now() - from < ms + 3000;) {
          const at = await new Promise(requestAnimationFrame);
          seen.push([at, +t.textContent * 1000]);
          if (seen.length > 1 && t.textContent === last) break;
        }
        return {seen, text: t.textContent};
      }, [box, says, ms]);
      assert.equal(got.text, seconds(ms));
      const running = got.seen.slice(0, -1), zero = got.seen[0][0];
      assert.equal(got.seen[0][1], 0, 'it starts from nothing');
      assert.ok(running.length > 5, `${running.length} frames`);
      for (const [at, says] of running) assert.ok(Math.abs(at - zero - says) <= 6, `${(at - zero).toFixed(0)} ms in, the clock says ${says}`);
      const [end] = got.seen.at(-1), [before] = running.at(-1);
      assert.ok(before - zero <= ms + 5 && end - zero >= ms - 5, `it ends between ${(before - zero).toFixed(0)} and ${(end - zero).toFixed(0)} ms, not at ${ms}`);
      assert.ok((await p.locator(fill).boundingBox()).width > 0);
    }]),
  ['the filters keep the providers that have everything asked for', DESKTOP, async (p, events) => {
    await open(p);
    const every = D.providers.map(v => v.name).sort();
    assert.deepEqual(await names(p), every);
    await p.click('[data-need=gpus]');
    assert.deepEqual(await names(p), ['instabox.sh', 'modal.com']);
    assert.equal(await p.textContent('.sb-count'), '2 of 9 providers');
    await p.click('[data-need=macos]');
    assert.deepEqual(await names(p), ['instabox.sh']);
    await p.click('[data-need=warm]');
    assert.deepEqual(await names(p), []);
    assert.ok(await p.locator('.sb-none-left').isVisible() && !await p.locator('.sb-caps').isVisible());
    await p.click('[data-need=""]');
    assert.deepEqual(await names(p), every);
    assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.sb-filter [aria-pressed=true]')].map(b => b.textContent)), ['All']);
    assert.deepEqual(events.filter(e => e.event === 'demo').map(e => e.target), ['sandboxes:need-gpus', 'sandboxes:need-macos', 'sandboxes:need-warm']);
  }],
  ['the table sorts by name, size and price', DESKTOP, async p => {
    await open(p);
    const press = k => p.click(`.sb-caps th[data-sort=${k}] button`), first = async () => (await names(p))[0];
    await press('price');
    assert.equal(await first(), 'instabox.sh');
    assert.equal(await p.getAttribute('.sb-caps th[data-sort=price]', 'aria-sort'), 'ascending');
    await press('price');
    assert.equal(await first(), 'modal.com');
    await press('size');
    assert.deepEqual((await names(p)).slice(0, 3), ['boat.dev', 'instabox.sh', 'modal.com']);
    await press('name');
    assert.equal(await first(), 'blaxel.ai');
    assert.equal(await p.locator('.sb-caps th[aria-sort]').count(), 1);
  }],
  ['the costs are the sums of the data at any hours, load and plan', DESKTOP, async p => {
    await open(p);
    assert.deepEqual(await bill(p), owed(100));
    for (const hours of [10, 100, 240, 500]) {
      await set(p, hours);
      for (const load of ['busy', 'light']) for (const plan of [false, true]) {
        await p.locator(`[name=load][value=${load}]`).check({force: true});
        await p.locator('#sb-plan').setChecked(plan, {force: true});
        assert.deepEqual(await bill(p), owed(hours, {light: load === 'light', plan}), `${hours} ${load} ${plan}`);
      }
      assert.equal(await p.textContent('#sb-h'), String(hours));
      assert.equal(await p.textContent('#sb-each'), `€${spread(D.pricing.server.eur_month, hours)}`);
      assert.deepEqual(await crooked(p), [], `bars at ${hours} hours`);
    }
    // By keyboard, too.
    await set(p, 100);
    await p.focus('#sb-hours');
    await p.keyboard.press('ArrowRight');
    assert.equal(await p.textContent('#sb-h'), '110');
  }],
  ...['benchmarks', 'cost-explorer', 'plugin-api', 'in-action'].flatMap(id => [DESKTOP, PHONE].map(options => [`#${id} lands below the bar at ${options.viewport.width}`, options, async p => {
    await open(p, `?utm_source=x&utm_medium=social&utm_campaign=sandbox-bench#${id}`);
    await p.waitForTimeout(300);
    const at = await p.evaluate(i => document.getElementById(i).getBoundingClientRect().top - document.querySelector('.top').getBoundingClientRect().bottom, id);
    assert.ok(at >= -1 && at < 60, `#${id} lands ${at}px below the bar`);
    // The tags leave the address bar and the section stays in it.
    assert.equal(p.url(), `${SITE}${PATH}#${id}`);
  }])),
  ...[['failover', DESKTOP], ['starts', PHONE]].map(([id, options]) => [`the film "${id}" plays at a press and goes back to its picture, at ${options.viewport.width}`, options, async (p, events) => {
    await open(p);
    const n = D.films.findIndex(f => f.id === id), box = p.locator('.sb-frame').nth(n), state = () => box.evaluate(f => { const v = f.querySelector('video'); return {cut: v.src.split('/').pop(), controls: v.controls, muted: v.muted, paused: v.paused, at: v.currentTime, ready: v.readyState, button: f.querySelector('.sb-play').getClientRects().length > 0, error: v.error?.message ?? null}; });
    assert.deepEqual(await state(), {cut: options === PHONE ? `${id}-tall.mp4` : `${id}.mp4`, controls: false, muted: true, paused: true, at: 0, ready: 0, button: true, error: null});
    await box.scrollIntoViewIfNeeded();
    await box.locator('.sb-play').click();
    assert.deepEqual(events.filter(e => e.event === 'demo').map(e => e.target).filter(t => t.includes(':play-')), [`sandboxes:play-${id}`]);
    const plays = await p.evaluate(() => document.createElement('video').canPlayType('video/mp4; codecs="avc1.64002a, mp4a.40.2"') !== '');
    if (!plays) { assert.ok(!process.env.CHANNEL, 'this browser should play H.264'); const s = await state(); assert.ok(s.controls && !s.button); return; }
    await p.waitForFunction(n => document.querySelectorAll('.sb-frame video')[n].currentTime > 1.5, n);
    const on = await state();
    assert.ok(on.controls && on.muted && !on.paused && !on.button && !on.error, JSON.stringify(on));
    await box.screenshot({path: join(OUT, `film-${id}-playing.jpg`), type: 'jpeg', quality: 82});
    const [w, h, length] = await box.evaluate(f => { const v = f.querySelector('video'); return [v.videoWidth, v.videoHeight, v.duration]; });
    assert.deepEqual([w, h], options === PHONE ? [1080, 1920] : [1920, 1080]);
    assert.equal(Math.round(length), D.films[n].seconds);
    await box.evaluate(f => { const v = f.querySelector('video'); v.currentTime = v.duration - .4; });
    await p.waitForFunction(n => document.querySelectorAll('.sb-frame .sb-play')[n].getClientRects().length > 0, n);
    const end = await state();
    assert.ok(!end.controls && end.paused && end.at === 0 && end.button, JSON.stringify(end));
    // It can be played again, and the other one was never asked for.
    await box.locator('.sb-play').click();
    await p.waitForFunction(n => document.querySelectorAll('.sb-frame video')[n].currentTime > .3, n);
    assert.equal(await p.evaluate(n => document.querySelectorAll('.sb-frame video')[1 - n].readyState, n), 0);
  }]),
  ['turning a phone changes the cut of a film that is not playing', PHONE, async p => {
    await open(p);
    const cuts = () => p.evaluate(() => [...document.querySelectorAll('.sb-frame video')].map(v => v.src.split('/').pop()));
    assert.deepEqual(await cuts(), ['failover-tall.mp4', 'starts-tall.mp4']);
    await p.setViewportSize({width: 844, height: 390});
    await p.waitForFunction(() => !document.querySelector('.sb-frame.tall'));
    assert.deepEqual(await cuts(), ['failover.mp4', 'starts.mp4']);
  }],
  ['what is copied is what is shown', {...DESKTOP, permissions: ['clipboard-read', 'clipboard-write']}, async (p, events) => {
    await open(p);
    const boxes = await p.locator('.sb-code').count();
    assert.equal(boxes, 1, 'the outline of a run is not a thing to copy');
    for (let n = 0; n < boxes; n++) {
      const box = p.locator('.sb-code').nth(n);
      await box.locator('button').click();
      await p.waitForFunction(n => document.querySelectorAll('.sb-code button span:first-child')[n].textContent === 'Copied', n);
      assert.equal(await p.evaluate(() => navigator.clipboard.readText()), await box.locator('code').textContent());
    }
    assert.deepEqual(events.filter(e => e.event === 'copy').map(e => [e.target, e.path]), [['code_snippet', PATH]]);
  }],
  ...[DESKTOP, PHONE].map(options => [`the download is counted and lands on the home page's, at ${options.viewport.width}`, options, async (p, events) => {
    await open(p);
    await p.evaluate(() => document.addEventListener('click', e => e.preventDefault(), {once: true}));
    await p.click('.sb-lead .button.signal');
    await p.waitForTimeout(200);
    assert.deepEqual(events.filter(e => e.event === 'click').map(e => [e.target, e.path]), [['cta:sandboxes-install', PATH]]);
    await p.click('.sb-lead .button.signal');
    await p.waitForURL(SITE + '/#download');
  }]),
  ['without script it is whole', {...DESKTOP, javaScriptEnabled: false}, async p => {
    await p.goto(SITE + PATH, {waitUntil: 'load'});
    assert.equal(await p.locator('main button:visible,main input:visible').count(), 0);
    assert.equal(await p.locator('.sb-caps tbody tr:visible').count(), D.providers.length);
    assert.deepEqual(await p.locator('.sb-costs li:visible').count(), D.providers.length + 1);
    assert.ok(await p.locator('.sb-pill .sb-over').isVisible());
    assert.equal(await p.locator('.sb-frame video[controls]:visible').count(), D.films.length);
    await p.screenshot({path: join(OUT, 'no-script.jpg'), type: 'jpeg', quality: 70, fullPage: true});
  }],
  ['with motion, everything comes to rest whole', {...DESKTOP, reducedMotion: 'no-preference', colorScheme: 'dark'}, async p => {
    await open(p);
    await p.waitForTimeout(500);
    await p.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; });
    await p.waitForTimeout(1800);
    assert.equal(await p.textContent('.sb-pill .sb-clock'), seconds(median(D.local.first_command)));
    for (const q of ['.sb-top>*', '.sb-h>*', '.sb-say', '.sb-main', '.sb-folds', '.sb-three>*', '.sb-mend']) {
      const rest = await p.evaluate(async q => { const out = []; for (const e of document.querySelectorAll(q)) { e.scrollIntoView({block: 'center'}); await new Promise(d => setTimeout(d, 150)); const s = getComputedStyle(e); out.push([s.opacity, s.transform]); } return out; }, q);
      assert.ok(rest.every(([o, t]) => o === '1' && ['none', 'matrix(1, 0, 0, 1, 0, 0)'].includes(t)), `${q}: ${rest}`);
    }
  }],
]);

if (parts.includes('look')) await look();
if (parts.includes('act')) await act();
await browser.close();
console.log(`${passed} passed, ${failures.length} failed${failures.length ? `: ${failures.join(', ')}` : ''}`);
process.exitCode = failures.length ? 1 : 0;
