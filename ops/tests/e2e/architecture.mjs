// Browser test of /architecture/, read from public/ as if at https://pill.dev, with the policy of its _headers. No request leaves the machine.
//   look   the page at seven sizes, light and dark: axe-core, nothing wider than the window, no error, no type under 13px, every heading on two lines
//          or fewer, no short name in code broken across lines, one file for each drawing in its theme and layout; a picture of each in OUT
//   act    the contents mark the part being read and step aside under a drawing; a copied command is the command, counted once; the install lands on
//          the download and counts once; Support leads here; without script and with reduced motion nothing is missing
// Run in a disposable sandbox or CI VM (it downloads a browser), not on a workstation:
//   npm i --no-save --prefix /tmp/e2e playwright@1.66.1 axe-core@4.14.1 && /tmp/e2e/node_modules/.bin/playwright install chromium
//   NODE_MODULES=/tmp/e2e/node_modules OUT=/tmp/architecture node ops/tests/e2e/architecture.mjs [look] [act]
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {existsSync, mkdirSync, readFileSync, statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, extname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..'), pub = join(root, 'public');
const require = createRequire(join(resolve(process.env.NODE_MODULES || join(root, 'node_modules')), 'x.js'));
const {chromium} = require('playwright'), AXE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const OUT = resolve(process.env.OUT || join(tmpdir(), 'pill-architecture'));
mkdirSync(OUT, {recursive: true});
const parts = process.argv.slice(2).length ? process.argv.slice(2) : ['look', 'act'];
const SITE = 'https://pill.dev', PATH = '/architecture/', COMMAND = "curl --proto '=https' --tlsv1.2 -fsSL https://pill.dev/install.sh | bash";
const TYPES = {'.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.mp4': 'video/mp4', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json'};
const CSP = /^\s*Content-Security-Policy:\s*(.*)$/m.exec(readFileSync(join(pub, '_headers'), 'utf8'))[1];
const browser = await chromium.launch();
const failures = [];
let passed = 0;
const check = async (name, options, run) => {
  const context = await browser.newContext({reducedMotion: 'reduce', ...options}), page = await context.newPage(), events = [], errors = [], asked = [];
  await context.route('**/*', r => {
    const url = new URL(r.request().url());
    if (url.origin !== SITE) { errors.push(`asks for ${url.href}`); return r.abort(); }
    if (url.pathname === '/a/e') { events.push(JSON.parse(r.request().postData() || '{}')); return r.fulfill({status: 204}); }
    asked.push(url.pathname);
    let file = join(pub, decodeURIComponent(url.pathname));
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file)) return r.fulfill({status: 404, body: 'not found'});
    return r.fulfill({status: 200, headers: {'content-type': TYPES[extname(file)] || 'application/octet-stream', 'content-security-policy': CSP}, body: readFileSync(file)});
  });
  // analytics.js counts nothing for a browser that says it is automated. Without a beacon it falls back to fetch, whose body can be read here.
  await context.addInitScript(() => { Object.defineProperty(Navigator.prototype, 'webdriver', {get: () => false}); Navigator.prototype.sendBeacon = () => false; });
  page.on('console', m => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', e => errors.push(String(e)));
  try { await run(page, events, asked); assert.deepEqual(errors, []); passed++; } catch (e) { failures.push(name); console.log(`FAIL ${name}: ${String(e.message).split('\n').slice(0, 6).join(' / ')}`); }
  await context.close();
};
// The checks run a few at a time: each has a context of its own.
const all = async (jobs, width = 4) => { await Promise.all(Array.from({length: width}, async () => { for (let j; (j = jobs.shift());) await check(...j); })); };
const jump = (p, id) => p.evaluate(i => { document.documentElement.style.scrollBehavior = 'auto'; document.getElementById(i).scrollIntoView(); return new Promise(d => requestAnimationFrame(() => requestAnimationFrame(d))); }, id);

const SIZES = [['wide', 1920, 1080], ['desktop', 1440, 900], ['laptop', 1280, 720], ['small-laptop', 1024, 768], ['ipad', 834, 1194], ['phone', 390, 844], ['small-phone', 320, 640]];
const look = () => all(SIZES.flatMap(([size, width, height]) => ['light', 'dark'].flatMap(colorScheme => [
  [`${size}-${colorScheme}`, {viewport: {width, height}, colorScheme}, async (p, events, asked) => {
    const answer = await p.goto(SITE + PATH, {waitUntil: 'load'});
    assert.equal(answer.status(), 200);
    await p.evaluate(async () => { await document.fonts.ready; for (const i of document.images) if (i.offsetParent) i.loading = 'eager'; await Promise.all([...document.images].filter(i => i.offsetParent).map(i => i.decode())); });
    const got = await p.evaluate(() => {
      const D = document.documentElement, seen = e => e.getClientRects().length > 0 && !e.closest('.live');
      const lines = e => { const r = document.createRange(); r.selectNodeContents(e); let n = 0, last = -99; for (const y of [...r.getClientRects()].filter(b => b.width > 1).map(b => b.bottom).sort((a, b) => a - b)) { if (y - last > 12) n++; last = y; } return n; };
      const main = [...document.querySelectorAll('main *')].filter(seen);
      return {
        over: D.scrollWidth - D.clientWidth,
        small: main.filter(e => [...e.childNodes].some(n => n.nodeType === 3 && n.data.trim()) && parseFloat(getComputedStyle(e).fontSize) < 13).map(e => e.textContent.slice(0, 30)),
        tall: main.filter(e => /^H[123]$/.test(e.tagName) && lines(e) > 2).map(e => e.textContent),
        broken: main.filter(e => e.matches('code:not(.w,pre code)') && new Set([...e.getClientRects()].map(r => Math.round(r.top))).size > 1).map(e => e.textContent),
        past: main.filter(e => e.getBoundingClientRect().right > innerWidth + 1).map(e => `${e.tagName}.${e.className}`),
        measure: Math.max(...main.filter(e => e.matches('section>p:not(.arch-say,.actions)')).map(e => e.getBoundingClientRect().width / parseFloat(getComputedStyle(e).fontSize))),
      };
    });
    await p.screenshot({path: join(OUT, `${size}-${colorScheme}.png`)});
    assert.ok(got.over <= 0, `${got.over}px wider than the window`);
    for (const k of ['small', 'tall', 'broken', 'past']) assert.deepEqual(got[k], [], k);
    assert.ok(got.measure <= 35, `a line of text is ${got.measure.toFixed(1)}em long`);
    const drawn = [...new Set(asked.filter(u => u.startsWith('/assets/architecture/')))].sort();
    assert.equal(drawn.length, 3);
    for (const u of drawn) assert.ok(u.endsWith(`-${colorScheme}.svg`) && u.includes('-mobile-') === width < 1000, u);
  }],
  // axe-core is a script of its own, which the page's policy would refuse.
  [`${size}-${colorScheme}: axe`, {viewport: {width, height}, colorScheme, bypassCSP: true}, async p => {
    await p.goto(SITE + PATH, {waitUntil: 'load'});
    await p.evaluate(AXE);
    const {violations} = await p.evaluate(() => axe.run(document, {resultTypes: ['violations']}));
    assert.deepEqual(violations.map(v => `${v.id} (${v.impact}) at ${v.nodes.slice(0, 3).map(n => n.target.join(' ')).join(', ')}`), []);
  }],
])));

const DESKTOP = {viewport: {width: 1440, height: 900}};
const act = () => all([
  ['the contents follow the reading', DESKTOP, async p => {
    await p.goto(SITE + PATH, {waitUntil: 'load'});
    const ids = await p.evaluate(() => [...document.querySelectorAll('.arch-b>section')].map(s => s.id));
    for (const id of ids) {
      await jump(p, id);
      assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.arch-toc [aria-current]')].map(a => a.hash)), [`#${id}`]);
      const at = await p.evaluate(i => document.getElementById(i).getBoundingClientRect().top - document.querySelector('.top').getBoundingClientRect().bottom, id);
      assert.ok(at >= 0 && at < 40, `#${id} lands ${at}px below the bar`);
    }
    // A drawing takes the whole width: while it is over the contents they are not seen, and they come back after it.
    const under = y => p.evaluate(async y => { const f = document.querySelector('.arch-fig').getBoundingClientRect(); scrollTo(0, scrollY + f.top + y); await new Promise(d => setTimeout(d, 350)); return getComputedStyle(document.querySelector('.arch-toc')).opacity; }, y);
    assert.equal(await under(-200), '0');
    assert.equal(await under(900), '1');
  }],
  ...[['desktop', DESKTOP], ['phone', {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true}]].flatMap(([size, options]) => [
    [`the command is copied, on a ${size}`, {...options, permissions: ['clipboard-read', 'clipboard-write']}, async (p, events) => {
      await p.goto(SITE + PATH, {waitUntil: 'load'});
      for (const n of [0, 1]) {
        const button = p.locator('.arch-cmd button').nth(n);
        assert.ok((await button.boundingBox()).height >= 44);
        await button.click();
        await p.waitForFunction(n => document.querySelectorAll('.arch-cmd button')[n].textContent === 'Copied', n);
        assert.equal(await p.evaluate(() => navigator.clipboard.readText()), COMMAND);
        await p.waitForFunction(n => document.querySelectorAll('.arch-cmd button')[n].textContent === 'Copy', n);
      }
      assert.deepEqual(events.filter(e => e.event === 'copy').map(e => [e.target, e.path]), [['install_sh', PATH], ['install_sh', PATH]]);
    }],
    [`the install is counted and lands on the download, on a ${size}`, options, async (p, events) => {
      await p.goto(SITE + PATH, {waitUntil: 'load'});
      await p.evaluate(() => document.addEventListener('click', e => e.preventDefault(), {once: true}));
      await p.click('.arch-end .button.signal');
      await p.waitForTimeout(200);
      assert.deepEqual(events.filter(e => e.event === 'click').map(e => [e.target, e.path]), [['cta:architecture-install', PATH]]);
      await p.click('.arch-end .button.signal');
      await p.waitForURL(SITE + '/#download');
    }],
  ]),
  ['where the clipboard is refused, the command is selected', DESKTOP, async p => {
    await p.addInitScript(() => { Object.defineProperty(navigator, 'clipboard', {value: {writeText: () => Promise.reject(new Error('no'))}}); });
    await p.goto(SITE + PATH, {waitUntil: 'load'});
    await p.locator('.arch-cmd button').first().click();
    await p.waitForFunction(() => document.querySelector('.arch-cmd button').textContent === 'Selected');
    assert.equal(await p.evaluate(() => String(getSelection())), COMMAND);
  }],
  ['the theme button changes the drawings', {...DESKTOP, colorScheme: 'light'}, async p => {
    await p.goto(SITE + PATH, {waitUntil: 'load'});
    await p.click('#theme');
    assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.arch-fig picture')].map(e => [e.className, getComputedStyle(e).display !== 'none']).slice(0, 2)), [['on-dark', true], ['on-light', false]]);
  }],
  ['without script it is whole', {...DESKTOP, javaScriptEnabled: false}, async p => {
    await p.goto(SITE + PATH, {waitUntil: 'load'});
    assert.ok(await p.locator('.arch-toc a').first().isVisible() && await p.locator('.arch-cmd code').first().isVisible());
    assert.equal(await p.locator('.arch-cmd button:visible').count(), 0);
  }],
  ['with motion, everything comes to rest whole', {...DESKTOP, reducedMotion: 'no-preference'}, async p => {
    await p.goto(SITE + PATH, {waitUntil: 'load'});
    await p.waitForTimeout(1300);
    assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.arch-top>*,.arch h1 span')].filter(e => getComputedStyle(e).opacity !== '1').length), 0);
    for (const q of ['.arch-fig picture', '.arch-split i', '.arch-nums dt']) {
      const rest = await p.evaluate(async q => { const e = [...document.querySelectorAll(q)].find(e => e.offsetParent); document.documentElement.style.scrollBehavior = 'auto'; e.scrollIntoView({block: 'center'}); await new Promise(d => setTimeout(d, 200)); const s = getComputedStyle(e); return [s.opacity, s.transform]; }, q);
      assert.ok(rest[0] === '1' && ['none', 'matrix(1, 0, 0, 1, 0, 0)'].includes(rest[1]), `${q}: ${rest}`);
    }
  }],
  ['Support leads here', DESKTOP, async p => {
    await p.goto(SITE + '/support/', {waitUntil: 'load'});
    await p.click(`main a[href="${PATH}"]`);
    await p.waitForURL(SITE + PATH);
  }],
]);

if (parts.includes('look')) await look();
if (parts.includes('act')) await act();
await browser.close();
console.log(`${passed} passed, ${failures.length} failed; pictures in ${OUT}`);
process.exit(failures.length ? 1 : 0);
