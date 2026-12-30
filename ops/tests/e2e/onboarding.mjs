// Browser test of the way in: the hero, the download field, the film's way out, the footer and Support, on every kind of device the page tells
// apart. All of them get the same downloads. public/ is served at https://pill.dev by the browser itself, so the pages and analytics.js behave as
// they do live, while no request leaves the machine: /a/e is recorded, and everything off the site is refused. The page asks for no email address.
// Run in a disposable sandbox or CI VM (it downloads a browser), not on a workstation:
//   npm i --no-save --prefix /tmp/e2e playwright@1.66.1 axe-core@4.14.1 && /tmp/e2e/node_modules/.bin/playwright install chromium
//   NODE_MODULES=/tmp/e2e/node_modules OUT=/tmp/onboarding node ops/tests/e2e/onboarding.mjs
// Env: NODE_MODULES (where playwright and axe-core are), OUT (screenshots), ENGINE (chromium, or webkit for the look of an iPhone).
import {createRequire} from 'node:module';
import {existsSync, mkdirSync, readFileSync, statSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {dirname, extname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const require = createRequire(join(resolve(process.env.NODE_MODULES || join(root, 'node_modules')), 'x.js'));
const ENGINE = process.env.ENGINE || 'chromium', engine = require('playwright')[ENGINE], AXE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const OUT = resolve(process.env.OUT || join(tmpdir(), 'pill-onboarding'));
mkdirSync(OUT, {recursive: true});
const TYPES = {'.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.mp4': 'video/mp4', '.vtt': 'text/vtt', '.ico': 'image/x-icon'};

let passed = 0;
const failures = [];
const check = (name, ok, detail) => { if (ok) passed++; else { failures.push(name); console.log('FAIL ' + name + (detail === undefined ? '' : '  ' + JSON.stringify(detail).slice(0, 500))); } };

const IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Safari/605.1.15';
const chrome = (os, tail = '') => `Mozilla/5.0 (${os}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 ${tail}Safari/537.36`;
// dose: the download it fills. Nothing else differs from one device to another.
const DEVICES = {
  'iphone': {ua: IOS, platform: 'iPhone', touch: 5, size: [390, 844]},
  'iphone-320': {ua: IOS, platform: 'iPhone', touch: 5, size: [320, 568]},
  'iphone-side': {ua: IOS, platform: 'iPhone', touch: 5, size: [844, 390]},
  'android': {ua: chrome('Linux; Android 16; Pixel 10', 'Mobile '), platform: 'Linux armv81', uad: 'Android', touch: 5, size: [412, 915]},
  'ipad': {ua: MAC, platform: 'MacIntel', touch: 5, size: [834, 1194]},
  'ipad-side': {ua: MAC, platform: 'MacIntel', touch: 5, size: [1194, 834]},
  'android-tablet': {ua: chrome('Linux; Android 16; SM-X910'), platform: 'Linux armv81', uad: 'Android', touch: 5, size: [800, 1280]},
  'android-desktop-site': {ua: chrome('X11; Linux x86_64'), platform: 'Linux armv81', uad: 'Linux', touch: 5, size: [800, 1280]},
  'windows': {ua: chrome('Windows NT 10.0; Win64; x64'), platform: 'Win32', uad: 'Windows', touch: 0, size: [1440, 900]},
  'windows-narrow': {ua: chrome('Windows NT 10.0; Win64; x64'), platform: 'Win32', uad: 'Windows', touch: 10, size: [390, 844]},
  'chromebook': {ua: chrome('X11; CrOS x86_64 16000.0.0'), platform: 'Linux x86_64', uad: 'Chrome OS', touch: 10, size: [1366, 768]},
  'mac': {ua: MAC, platform: 'MacIntel', touch: 0, size: [1440, 900], dose: 'mac'},
  'mac-narrow': {ua: MAC, platform: 'MacIntel', touch: 0, size: [390, 844], dose: 'mac'},
  'mac-zoom-200': {ua: MAC, platform: 'MacIntel', touch: 0, size: [720, 450], dose: 'mac'},
  'mac-zoom-400': {ua: MAC, platform: 'MacIntel', touch: 0, size: [360, 225], dose: 'mac'},
  'linux': {ua: chrome('X11; Linux x86_64'), platform: 'Linux x86_64', uad: 'Linux', touch: 0, size: [1440, 900], dose: 'linux'},
  'linux-touch': {ua: chrome('X11; Linux x86_64'), platform: 'Linux x86_64', uad: 'Linux', touch: 10, size: [1440, 900], dose: 'linux'},
  'unknown': {ua: 'Mozilla/5.0 (X; FreeBSD amd64)', platform: 'FreeBSD amd64', touch: 0, size: [1440, 900]},
  'unknown-narrow': {ua: 'Mozilla/5.0 (KAIOS)', platform: '', touch: 0, size: [390, 844]},
};

// What the routes below do not catch ends here and goes no further: WebKit opens a middle-clicked tab before they hold for it, and on the live site
// each /dl/ it asked for would be counted as a download.
const stopped = [], wall = createServer((q, r) => { stopped.push(q.url); r.writeHead(403).end(); });
wall.on('connect', (q, socket) => { stopped.push(q.url); socket.on('error', () => {}); socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); });
await new Promise(done => wall.listen(0, '127.0.0.1', done));
const browser = await engine.launch({proxy: {server: `http://127.0.0.1:${wall.address().port}`}, ...(ENGINE === 'chromium' ? {args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader', '--enable-unsafe-swiftshader']} : {})});

async function open(name, {theme = 'dark', js = true, motion = 'reduce', path = '/', size, scale = 1, without, referer} = {}) {
  const d = DEVICES[name], [width, height] = size || d.size;
  const ctx = await browser.newContext({viewport: {width, height}, userAgent: d.ua, hasTouch: d.touch > 0, colorScheme: theme, reducedMotion: motion, javaScriptEnabled: js, deviceScaleFactor: scale});
  // away: where the page itself went off the site or to a file; tabs: the same, asked for by a tab it opened.
  const events = [], away = [], tabs = [], errors = [];
  const own = route => { try { return route.request().frame().page() === page; } catch { return false; } };
  let arrived = 0;
  await ctx.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.protocol === 'data:' || url.protocol === 'blob:') return route.continue();
    if (url.origin !== 'https://pill.dev') { away.push(url.href); return route.abort(); }
    if (url.pathname === without) return route.abort();
    if (url.pathname === '/a/e') { events.push(JSON.parse(route.request().postData() || '{}')); return route.fulfill({status: 204}); }
    if (url.pathname.startsWith('/dl/') || url.pathname === '/discord') { (own(route) ? away : tabs).push(url.pathname + url.search); return route.fulfill({status: 204}); }
    let file = join(root, 'public', decodeURIComponent(url.pathname));
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file)) return route.fulfill({status: 404, body: 'not found'});
    return route.fulfill({status: 200, contentType: TYPES[extname(file)] || 'application/octet-stream', body: readFileSync(file)});
  });
  if (js) {
    await ctx.exposeBinding('__event', (_s, t) => { events.push(JSON.parse(t)); arrived++; });
    await ctx.addInitScript(d => {
      const set = (k, v) => Object.defineProperty(Navigator.prototype, k, {configurable: true, get: () => v});
      set('webdriver', false); set('platform', d.platform); set('maxTouchPoints', d.touch);
      set('userAgentData', d.uad ? {platform: d.uad} : undefined);
      // What a count says is read as it is sent, not after: a press on a file starts a navigation, and WebKit drops a promise that is still waiting then.
      const said = new WeakMap();
      window.Blob = class extends Blob { constructor(parts, o) { super(parts, o); said.set(this, (parts || []).join('')); } };
      set('sendBeacon', (_u, b) => { window.__sent = (window.__sent || 0) + 1; window.__event(said.get(b)); return true; });
    }, d);
  }
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto('https://pill.dev' + path, {waitUntil: 'load', referer});
  if (js) await page.evaluate(() => document.fonts.ready);
  const seen = sel => page.locator(sel).first().isVisible();
  // A moment for the page to answer, then until every count it has sent has arrived here, however busy the machine. One it never sent is still missed.
  const settle = async () => {
    await page.waitForTimeout(60);
    for (let i = 0; js && i < 300 && arrived < await page.evaluate(() => window.__sent || 0); i++) await page.waitForTimeout(10);
  };
  // The last `n` events after a mark, as "event target".
  const since = mark => events.slice(mark).filter(e => !['scroll', 'engaged', 'pageview'].includes(e.event)).map(e => `${e.event} ${e.target}`);
  return {name, d, ctx, page, events, away, tabs, errors, seen, settle, since, mark: () => events.length};
}
// The stores that are out, by the /dl/ name each badge asks for.
const STORES = [...readFileSync(join(root, 'public/index.html'), 'utf8').matchAll(/<a class="dl-store" id="hero-([a-z]+)"/g)].map(m => m[1]);
const PACKAGES = ['x64', 'arm64'].flatMap(cpu => ['deb', 'rpm', 'appimage'].map(kind => `linux-${cpu}-${kind}`));
const active = page => page.evaluate(() => { const a = document.activeElement; return a.id || a.className || a.tagName; });
const shot = (o, sel, file) => o.page.locator(sel).first().screenshot({path: join(OUT, file + '.png'), animations: 'disabled'});

const jobs = [];
const job = (name, fn) => jobs.push([name, fn]);

// 1. Every device sees the same downloads, in the same order, in the hero and in the download field, and all of it fits.
const reads = (page, at) => page.evaluate(at => [...document.querySelectorAll(`${at} .dl-row :is(.os,.dl-store)`)].filter(e => e.checkVisibility()).map(e => { const b = e.getBoundingClientRect(); return {is: e.dataset.os || e.querySelector('img').alt, x: b.left, y: b.top + b.height / 2}; }), at);
const ROW = 'mac,linux,Download on the App Store,Get it on Google Play';
for (const name of Object.keys(DEVICES)) job('sees:' + name, async () => {
  const o = await open(name), {page, d, seen} = o;
  for (const where of ['.hero', '#download']) {
    const got = await reads(page, where);
    check(`${name}: ${where} has macOS, Linux, the App Store and Google Play, in the order they stand`, got.map(e => e.is).join() === ROW && got.every((e, i) => !i || e.y > got[i - 1].y + 1 || (Math.abs(e.y - got[i - 1].y) <= 1 && e.x > got[i - 1].x)), got);
    const dose = await page.locator(`${where} .os.dose`).evaluateAll(els => els.map(e => e.dataset.os).join());
    check(`${name}: ${where} fills ${d.dose || 'nothing'}`, dose === (d.dose || ''), dose);
  }
  if (/^(?:iphone|iphone-320|android)$/.test(name)) check(`${name}: both badges are whole on the first screen`, await page.evaluate(() => scrollY === 0 && [...document.querySelectorAll('.hero .dl-store img')].every(e => e.getBoundingClientRect().bottom <= innerHeight)));
  check(`${name}: nothing asks for an address or offers to send a link`, await page.evaluate(() => !document.querySelector('form[action*="/a/"],input[type=email],[data-send-link],[data-copy-link],[data-share-link]') && !/Email me the link|Send to my computer|Already running|Desktop downloads/i.test(document.body.innerText)));
  check(`${name}: setup help and Discord`, await seen('.dl-help a[href="/support/"]') && await seen('.dl-help a[href="https://pill.dev/discord"]'));
  const fit = await page.evaluate(() => {
    const out = [], w = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > w) out.push(`page ${document.documentElement.scrollWidth} > ${w}`);
    for (const e of document.querySelectorAll('.hero .dl-row *, #download *, .foot *, .hero h1, .hero p, .try')) {
      if (!e.offsetParent || e.closest('.vh')) continue;
      const r = e.getBoundingClientRect();
      if (r.width && (r.left < -0.5 || r.right > w + 0.5)) out.push(`${e.className || e.tagName} leaves the page`);
      if (e.matches('a,button,summary') && e.scrollWidth > e.clientWidth + 1) out.push(`${e.textContent.trim()} is cut`);
      if (e.matches('.dl-row :is(.os,.dl-store)') && r.height < 47.9) out.push(`${e.className} is ${r.height}px tall`);
      if (e.matches('.dl-help a,.foot a:not(.brand)') && r.height < 43.9) out.push(`${e.textContent.trim()} is ${r.height}px tall`);
    }
    return out;
  });
  check(`${name}: everything fits`, fit.length === 0, fit);
  check(`${name}: no script error`, o.errors.length === 0, o.errors);
  await o.ctx.close();
});

// 2. The two badges are Apple's and Google's own files, shown as they were supplied: one height, 40px or more, their own proportions, and a quarter of
// that height clear on every side, at every width and in both themes. In a phone's window they end on the pills' two edges.
const RATIO = {ios: 119.66407 / 40, android: 238.96 / 70.87};
job('badges', async () => {
  check('both stores are out', STORES.join() === 'ios,android', STORES);
  for (const theme of ['light', 'dark']) for (const w of [1920, 1440, 1280, 1061, 1060, 1024, 905, 900, 834, 768, 720, 610, 600, 599, 480, 440, 430, 412, 402, 390, 375, 371, 370, 360, 344, 320]) {
    const o = await open(w < 600 ? 'iphone' : 'mac', {theme, size: [w, 900]});
    for (const at of ['.hero', '#download']) {
      const got = await o.page.evaluate(at => {
        const box = e => { const b = e.getBoundingClientRect(); return {l: b.left, r: b.right, t: b.top, b: b.bottom, w: b.width, h: b.height}; }, q = s => document.querySelector(`${at} ${s}`);
        const words = e => { const g = document.createRange(); g.selectNodeContents(e); return box(g); };
        const near = [...document.querySelectorAll(`${at} .os`)].map(box).concat(words(q('.dl-pair')), at === '.hero' ? [words(document.querySelector('.try'))] : [...document.querySelectorAll('.dl-help a')].map(words));
        return {row: box(q('.dl-row')), pill: box(q('.os')), near, sentences: [...document.querySelectorAll(`${at} .dl-pair>span`)].map(e => { const g = document.createRange(); g.selectNodeContents(e); return new Set([...g.getClientRects()].map(b => Math.round(b.bottom / 8))).size; }), badges: [...document.querySelectorAll(`${at} .dl-store img`)].map(e => ({...box(e), hit: box(e.parentElement), loaded: e.complete && e.naturalWidth > 0,
          plain: [e, e.parentElement, e.parentElement.parentElement].every(x => { const c = getComputedStyle(x); return c.filter === 'none' && c.opacity === '1' && c.transform === 'none' && c.mixBlendMode === 'normal' && c.borderTopWidth === '0px' && c.boxShadow === 'none' && c.backgroundImage === 'none' && c.backgroundColor === 'rgba(0, 0, 0, 0)' && (x === e || c.overflow === 'visible'); })}))};
      }, at);
      const id = `${w}px ${theme} ${at}`, [a, g] = got.badges, same = (x, y, by = 0.6) => Math.abs(x - y) <= by;
      check(`${id}: both badges are drawn, with nothing of ours on them`, got.badges.length === 2 && got.badges.every(b => b.loaded && b.plain), got.badges);
      check(`${id}: they are level and of one height, 40px or more, in their own proportions`, same(a.h, g.h, 0.1) && same(a.t, g.t, 0.1) && a.h >= 40 && same(a.w / a.h, RATIO.ios, 0.02) && same(g.w / g.h, RATIO.android, 0.02), [a, g]);
      check(`${id}: a press reaches 48px or more, and never the other badge's`, a.hit.h >= 48 && g.hit.h >= 48 && a.hit.r <= g.hit.l, [a.hit, g.hit]);
      const gap = (x, y) => Math.max(x.l - y.r, y.l - x.r, x.t - y.b, y.t - x.b), clear = Math.min(gap(a, g), ...got.badges.flatMap(b => got.near.map(n => gap(b, n))));
      check(`${id}: a quarter of their height stays clear around them`, clear >= a.h / 4 - 0.1, {clear, want: a.h / 4});
      // What the app needs first is read after the badges: beside them, level with their middle, where the row has the room, and under them elsewhere.
      const [pair, next] = [got.near[2], got.near[3]], beside = got.row.r - got.row.l >= 548;
      check(`${id}: "Set up Pill on Mac or Linux first" stands ${beside ? 'beside' : 'under'} the badges and over what follows, in one line or two`, (beside ? pair.l >= g.r + a.h / 4 && Math.abs((pair.t + pair.b) / 2 - (a.t + a.b) / 2) <= 1.5 : pair.t >= a.b + a.h / 4) && next.t >= pair.b + 8 && pair.h < 48 && pair.l >= got.row.l - 0.5 && pair.r <= got.row.r + 0.5, {pair, next, row: got.row});
      check(`${id}: and neither of its sentences is broken`, got.sentences.join() === '1,1', got.sentences);
      if (w >= 600) check(`${id}: they are as tall as the pills over them`, same(a.h, got.pill.h), [a.h, got.pill.h]);
      if (w < 600) check(`${id}: they end on the pills' two edges`, same(a.l, got.pill.l, 1) && same(g.r, got.pill.r, 1), [a.l, g.r, got.pill]);
      const mid = Math.abs((a.l + g.r) / 2 - (got.row.l + got.row.r) / 2);
      if (at === '.hero' && w <= 900 && !beside) check(`${id}: they stand in the middle, as the words over them do`, mid <= 1, mid);
      else check(`${id}: they start on the row's left edge`, same(a.l, got.row.l), [a.l, got.row.l]);
      if (at === '#download' && w < 600) check(`${id}: the second link under them starts where the second badge does`, same(got.near.at(-1).l, g.l, 1.5), [got.near.at(-1).l, g.l]);
    }
    check(`${w}px ${theme}: the page fits`, await o.page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
    await o.ctx.close();
  }
});

// 3. The film's way out, by pointer and by keyboard.
for (const [name, want] of [['iphone', 'get'], ['ipad', 'get'], ['windows', 'get'], ['mac', /btn os dose/], ['linux', /btn os dose/], ['mac-narrow', /btn os dose/]]) job('film:' + name, async () => {
  const o = await open(name), {page} = o, m = o.mark();
  await page.locator('.try').focus(); await page.keyboard.press('Enter');
  await page.waitForSelector('#film[open]');
  await page.evaluate(() => { const v = document.getElementById('film-video'); for (const e of ['playing', 'playing', 'ended', 'ended']) v.dispatchEvent(new Event(e)); });
  await page.locator('.film-bar [data-film-go]').focus(); await page.keyboard.press('Enter');
  // The page hands the focus on in the frame after the film has closed, and a software-drawn page can be slow to that frame. So it is waited
  // for, never assumed, then looked at again: it must arrive, and stay. (WebKit drawing in software has taken 1.6 s; TIMES=1 prints each.)
  await page.waitForSelector('#film:not([open])', {state: 'attached'});
  const late = await page.evaluate(() => new Promise(done => {
    const t = performance.now(), look = () => { const ms = Math.round(performance.now() - t); if (document.activeElement?.closest('#download') || ms > 5000) done(ms); else setTimeout(look, 10); };
    look();
  }));
  if (process.env.TIMES) console.log(`focus after the film, ${name}: ${late} ms`);
  check(`${name}: the focus leaves the film for the download`, late <= 5000, late);
  await page.waitForTimeout(120);
  const a = await active(page);
  check(`${name}: after the film the focus is ${want === 'get' ? 'on the download heading' : 'on this machine’s file'}`, typeof want === 'string' ? a === want : want.test(a) && await page.evaluate(() => !!document.activeElement.closest('#download') && document.activeElement.dataset.os) === o.d.dose, a);
  check(`${name}: and the download field is on screen`, await page.evaluate(() => { const r = document.getElementById('download').getBoundingClientRect(); return r.top < innerHeight / 2 && r.bottom > 0; }));
  const got = o.since(m);
  check(`${name}: the film counts its opening, playing, end and way out once each`, got.join() === 'click cta:film-open,demo film:playing,demo film:ended,click cta:film-bar-download', got);
  if (want === 'get') { await page.keyboard.press('Tab'); const next = await active(page); check(`${name}: Tab goes on into the download field`, /btn os|hero-mac/.test(next), next); }
  await o.ctx.close();
});

// The other Android stores stand beside the company's details at every width above a phone, the last of them ending where the download over it does. They
// take a line of their own only on a phone, under the download. The widths are those the footer changes at, and what lies between them.
job('footer-stores', async () => {
  for (const w of [1920, 1440, 1280, 1241, 1240, 1194, 1150, 1101, 1100, 1024, 834, 761, 760, 390, 360, 320]) {
    const o = await open(w > 760 ? 'windows' : 'iphone', {path: '/support/', size: [w, 900]});
    const [stores, small, get, label, names, marks, base] = await o.page.evaluate(() => ['.ft-stores', '.ft-base small', '.ft-get', '#ft-stores', '.ft-stores>span+span', '.ft-marks', '.ft-base'].map(s => { const r = document.querySelector(s).getBoundingClientRect(); return {left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height}; }));
    const longest = await o.page.evaluate(() => { const t = document.querySelector('.ft-marks').firstChild, g = document.createRange(), lines = {}; for (let i = 0; i < t.length; i++) { g.setStart(t, i); g.setEnd(t, i + 1); const y = Math.round(g.getBoundingClientRect().top); lines[y] = (lines[y] || 0) + 1; } return Math.max(...Object.values(lines)); });
    const near = (a, b) => Math.abs(a - b) <= 1;
    const ok = w > 760 ? near(stores.top, small.top) && stores.left - small.right >= 32 && near(stores.right, get.right) : near(stores.left, get.left) && stores.top >= get.bottom && small.top >= stores.bottom;
    check(`footer at ${w}px: the stores stand ${w > 760 ? 'beside the company, ending under the download' : 'between the download and the company'}`, ok, {stores, small, get});
    check(`footer at ${w}px: the stores' names are one line`, names.height < 50 && (w > 1240 ? near(label.top, names.top) : label.top < names.top), {label, names});
    check(`footer at ${w}px: the notice on Apple's and Google's trademarks comes last, from the left edge, in lines under 80 characters`, marks.top >= Math.max(small.bottom, stores.bottom) - 0.5 && near(marks.left, base.left) && marks.right <= base.right + 0.5 && marks.height <= (w > 760 ? 92 : 120) && longest < 80, {marks, small, stores, longest});
    await o.ctx.close();
  }
});

// 4. Every named way out and jump counts once, a middle-click too, and none names the invite.
job('links', async () => {
  const o = await open('mac', {path: '/?utm_source=x&utm_medium=social&utm_campaign=launch'}), {page} = o;
  await page.evaluate(() => document.addEventListener('click', e => { if (e.target.closest('a')) e.preventDefault(); }));
  for (const [sel, want] of [
    ['.top .github', 'outbound header:github'], ['.top nav a[href="#projects"]', 'click cta:nav-demo'], ['.top .get', 'click cta:header-download'],
    ['.dl-help a[href="/support/"]', 'click cta:download-support'], ['.dl-help a[href*=discord]', 'outbound download:discord'],
    ['.foot a[href*=github]', 'outbound footer:github'], ['.foot a[href*=discord]', 'outbound footer:discord'], ['.foot a[href*="x.com"]', 'outbound footer:x'],
    ['.foot a[href*=fdroid]', 'outbound footer:fdroid'], ['.foot a[href*="app.mi.com"]', 'outbound footer:getapps'],
    ['.foot a[href="/support/"]', 'click cta:footer-support'], ['.ft-get', 'click cta:footer-download'], ['#hero-mac', 'click hero-mac:mac'], ['#download .os[data-os=mac]', 'click dl:mac'],
    ['.hero .os[data-os=linux]', 'click cta:hero-linux-options'], ['.hero .pkg-out', 'outbound hero:github-releases'],
    ['#download .os[data-os=linux]', 'click cta:download-linux-options'], ['#download .pkg-out', 'outbound download:github-releases'],
  ]) {
    const m = o.mark();
    await page.click(sel); await o.settle();
    check(`${want} counts once`, o.since(m).join() === want, o.since(m));
  }
  const m = o.mark();
  await page.click('.foot a[href*=discord]', {button: 'middle'}); await page.waitForTimeout(200);
  check('a middle-click on Discord counts once', o.since(m).join() === 'outbound footer:discord', o.since(m));
  check('every count carries the campaign', o.events.every(e => e.utm_campaign === 'launch'));
  check('no count names the invite', !/discord\.gg|pilldotdev|pill\.dev\/discord/.test(JSON.stringify(o.events)));
  check('a download carries its campaign to the Worker', /utm_campaign=launch/.test(await page.getAttribute('#hero-mac', 'href')));
  await o.ctx.close();
  const s = await open('mac', {path: '/support/'});
  await s.page.evaluate(() => document.addEventListener('click', e => { if (e.target.closest('a')) e.preventDefault(); }));
  const n = s.mark();
  await s.page.click('.facts a[href*=discord]'); await s.settle();
  check('Support names Discord', s.since(n).join() === 'outbound support:discord', s.since(n));
  const get = s.mark();
  await s.page.click('#support-ios'); await s.settle();
  check('Support counts its way to the App Store by its own name', s.since(get).join() === 'click support-ios:ios', s.since(get));
  check('Support facts read in order', (await s.page.locator('.facts dt').allTextContents()).join() === 'Email,Bugs,Docs,Community,Security');
  await s.ctx.close();
});

// A store is asked for through /dl/, in the same tab, with where the visitor came from; a click, a tap and a middle-click count once. Its name starts
// with the words on the badge. Pointed at, a badge does not move or change (Apple's rule); in use it has the row's one ring, clear of the artwork.
job('stores', async () => {
  const SAYS = {ios: 'Download on the App Store: Pill for iPhone and iPad', android: 'Get it on Google Play: Pill for Android'};
  for (const [name, at, theme] of [['mac', '.hero', 'light'], ['mac', '#download', 'dark'], ['linux', '.hero', 'dark'], ['windows', '#download', 'light'], ['ipad', '.hero', 'dark'], ['iphone', '.hero', 'light'], ['iphone', '#download', 'light'], ['iphone-320', '.hero', 'dark'], ['android', '.hero', 'dark'], ['mac-narrow', '.hero', 'light']]) {
    const o = await open(name, {theme, path: '/?utm_source=x&utm_medium=social&utm_campaign=launch'}), {page} = o, id = `${name} ${theme} ${at}`;
    for (const s of STORES) {
      const link = page.locator(`${at} .dl-store[href^="/dl/${s}"]`), want = `click ${at === '.hero' ? `hero-${s}` : 'dl'}:${s}`;
      const look = () => link.evaluate(e => { const c = getComputedStyle(e), i = e.firstElementChild, k = getComputedStyle(i), b = i.getBoundingClientRect(); return {art: [b.left + scrollX, b.top + scrollY, b.width, b.height, k.filter, k.opacity, c.transform, c.backgroundColor].join(), ring: [c.outlineStyle, c.outlineWidth].join(' '), off: b.top - e.getBoundingClientRect().top + parseFloat(c.outlineOffset)}; });
      check(`${id} ${s}: its name starts with the words on the badge`, await link.getAttribute('aria-label') === SAYS[s] && SAYS[s].startsWith(await link.locator('img').getAttribute('alt')));
      await link.scrollIntoViewIfNeeded();
      const rest = await look();
      if (o.d.touch === 0) {
        await link.hover(); await page.waitForTimeout(260);
        check(`${id} ${s}: pointed at, the badge stays as it is`, (await look()).art === rest.art, [rest, await look()]);
        await page.mouse.move(0, 0);
      }
      await page.keyboard.press('Tab'); await link.focus();
      const held = await look();
      check(`${id} ${s}: in use it has the row's one ring, clear of the artwork`, held.ring === 'solid 2px' && held.off >= 2 && held.art === rest.art, held);
      let m = o.mark(), n = o.away.length;
      const tabs = o.tabs.length;
      if (o.d.touch && at === '.hero') await link.tap(); else await page.keyboard.press('Enter');
      await o.settle(); await page.waitForTimeout(80);
      const u = o.away[n] && new URL(o.away[n], 'https://pill.dev');
      check(`${id} ${s}: it counts once, and asks /dl/${s} once in the same tab, with the campaign`, o.since(m).join() === want && o.away.length === n + 1 && o.tabs.length === tabs && u.pathname === `/dl/${s}` && u.searchParams.get('utm_campaign') === 'launch', [o.since(m), o.away.slice(n), o.tabs]);
      m = o.mark(); await link.click({button: 'middle'}); await page.waitForTimeout(200); await o.settle();
      check(`${id} ${s}: a middle-click counts once`, o.since(m).join() === want, o.since(m));
    }
    check(`${id}: no count is a download (the Worker's alone)`, !o.events.some(e => e.event === 'download'));
    await o.ctx.close();
  }
  // The answer about the phone app has the same way there, counted by its own name.
  const o = await open('mac'), {page} = o;
  await page.locator('summary[data-track="faq:phones"]').click(); await o.settle();
  // Nothing on the site sends the download, so the answer says where to get it: on the page, in what search engines read and in llms.txt.
  const FIRST = 'so download Pill on your Mac or Linux computer first. If you are on another device now, open pill.dev on that computer.', SENT = /send (?:the|a) (?:download|link)/i;
  const said = {
    page: (await page.locator('summary[data-track="faq:phones"]+p').innerText()).replace(/\s+/g, ' '),
    data: await page.evaluate(() => [...document.querySelectorAll('script[type="application/ld+json"]')].flatMap(s => { const d = JSON.parse(s.textContent); return d['@graph'] || [d]; }).find(d => d['@type'] === 'FAQPage').mainEntity.find(q => q.name === 'Is there a phone app?').acceptedAnswer.text),
    llms: readFileSync(join(root, 'public/llms.txt'), 'utf8').split('### Is there a phone app?')[1].split('###')[0],
  };
  for (const [where, words] of Object.entries(said)) check(`the answer about the phone app (${where}) says to download Pill on a computer first, and offers to send nothing`, words.includes(FIRST) && !SENT.test(words), words);
  const m = o.mark(), n = o.away.length;
  await page.click('#faq-ios'); await o.settle(); await page.waitForTimeout(80);
  check('the FAQ asks for the App Store by its own name', o.since(m).join() === 'click faq-ios:ios' && o.away.slice(n).join().startsWith('/dl/ios'), [o.since(m), o.away.slice(n)]);
  await o.ctx.close();
});

// The Linux packages, in the hero and in the download field: a button that opens six files under the row, and moves nothing beside or above it.
const LINUXES = [['linux'], ['linux', [1366, 768]], ['linux', [1280, 720]], ['linux', [1070, 760]], ['linux', [1024, 768]], ['linux', [905, 700]], ['linux', [834, 1194]], ['linux', [720, 450]], ['linux', [610, 800]], ['linux', [390, 844]], ['linux', [360, 740]], ['linux', [320, 568]], ['linux', [360, 225]], ['mac'], ['ipad'], ['windows'], ['iphone'], ['iphone-side'], ['android', [360, 740]], ['unknown']];
for (const [name, size] of LINUXES) job(`packages:${name}:${size || ''}`, async () => {
  const o = await open(name, {size}), {page} = o, [w] = size || o.d.size;
  for (const [at, slot] of [['.hero', 'hero'], ['#download', 'download']]) {
    const id = `${name} (${(size || o.d.size).join('x')}px) ${slot}`, top = page.locator(`${at} .pkg>summary`);
    const where = () => page.evaluate(at => Object.fromEntries(['h1', 'h2', '.os[data-os=mac]', '.os[data-os=linux]', '.dl-store', '.dl-store~.dl-store', '.field'].map(s => [s, document.querySelector(`${at} ${s}`)]).filter(([, e]) => e).map(([s, e]) => { const r = e.getBoundingClientRect(); return [s, [r.left + scrollX, r.top + scrollY]]; })), at);
    const shut = await where();
    await top.focus();
    check(`${id}: shut, with a name and no ARIA of its own`, !await o.seen(`${at} .pkg-file`) && (await top.textContent()).trim() === 'Choose Linux package' && await top.evaluate(e => !e.getAttributeNames().some(n => n.startsWith('aria-') || n === 'role')));
    let m = o.mark();
    await page.keyboard.press('Enter'); await o.settle();
    check(`${id}: Enter opens it and keeps the focus, counted once`, await o.seen(`${at} .pkg-file`) && /btn os/.test(await active(page)) && o.since(m).join() === `click cta:${slot}-linux-options`, o.since(m));
    await page.waitForTimeout(420);
    // Under the button stand the stores, where the row is more than one line, and in a hero of one column the picture. All else holds still.
    const opened = await where(), under = s => s.includes('dl-store') || (s === '.field' && w <= 900);
    const held = Object.keys(shut).filter(s => !under(s));
    const moved = held.filter(s => Math.hypot(opened[s][0] - shut[s][0], opened[s][1] - shut[s][1]) > 0.5);
    check(`${id}: opening it moves nothing beside or above it`, moved.length === 0, moved.map(s => [s, shut[s], opened[s]]));
    const got = await page.evaluate(at => {
      const r = s => { const b = document.querySelector(`${at} ${s}`).getBoundingClientRect(); return [b.left, b.right, b.top, b.bottom]; }, all = [...document.querySelectorAll(`${at} .pkg a`)];
      const words = e => { const g = document.createRange(); g.selectNodeContents(e.firstChild); return new Set([...g.getClientRects()].map(b => Math.round(b.bottom / 8))).size; };
      return {row: r('.dl-row'), card: r('.pkg-panel'), button: r('.pkg>summary'), store: r('.dl-store'), cols: [...document.querySelectorAll(`${at} .pkg-arch`)].map(e => { const b = e.getBoundingClientRect(); return [b.left, b.right, b.top, b.bottom]; }),
        tight: [...document.querySelectorAll(`${at} .dl-row .os`)].filter(e => { const b = e.getBoundingClientRect(), k = [...e.children].map(c => c.getBoundingClientRect()), g = document.createRange(); g.selectNodeContents(e); const i = g.getBoundingClientRect(); return Math.min(i.left, ...k.map(c => c.left)) - b.left < 11.5 || b.right - Math.max(i.right, ...k.map(c => c.right)) < 11.5; }).map(e => e.textContent.trim().replace(/\s+/g, ' ')),
        small: all.filter(e => e.getBoundingClientRect().height < 47.9).length, cut: all.filter(e => e.scrollWidth > e.clientWidth + 1 || words(e) > 1).map(e => e.textContent), wide: document.documentElement.scrollWidth - document.documentElement.clientWidth};
    }, at);
    const near = (a, b) => Math.abs(a - b) <= 0.6;
    check(`${id}: the card stands on the row's two edges, under its button`, near(got.card[0], got.row[0]) && near(got.card[1], got.row[1]) && got.card[2] - got.button[3] >= 8, got);
    check(`${id}: and nearer its button than the stores under it`, got.store[2] < got.card[3] || got.store[2] - got.card[3] >= 2 * (got.card[2] - got.button[3]), got);
    check(`${id}: the two processors stand ${w < 600 ? 'one over the other' : 'side by side'}`, w < 600 ? got.cols[1][2] >= got.cols[0][3] : near(got.cols[0][2], got.cols[1][2]) && got.cols[1][0] >= got.cols[0][1] + 8, got.cols);
    check(`${id}: every link is 48px tall, on one line, and the page fits`, got.small === 0 && got.cut.length === 0 && got.wide <= 0, got);
    check(`${id}: every mark and word of the row keeps clear of its pill's round ends`, got.tight.length === 0, got.tight);
    // The keyboard meets the files in the order they read, then the mirror, then what comes after the row. WebKit brings one into sight a moment after the key.
    const met = [];
    for (let i = 0; i < 7; i++) { await page.keyboard.press('Tab'); met.push(await page.evaluate(async () => { const a = document.activeElement, inSight = () => { const r = a.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight + 0.5; }; for (let i = 0; i < 40 && !inSight(); i++) await new Promise(r => setTimeout(r, 10)); return (a.getAttribute('aria-label') || a.textContent.trim()) + (inSight() ? '' : ' (out of sight)'); })); }
    const F = ['Ubuntu / Debian (.deb)', 'Fedora / RHEL (.rpm)', 'AppImage'];
    check(`${id}: Tab goes through the six by their full names, then the mirror`, met.join('|') === [...F.map(f => f + ', Intel / AMD 64-bit'), ...F.map(f => f + ', ARM64'), 'GitHub Releases mirror'].join('|'), met);
    m = o.mark();
    await top.focus(); await page.keyboard.press('Space'); await o.settle();
    check(`${id}: Space shuts it, which is not counted`, !await o.seen(`${at} .pkg-file`) && o.since(m).length === 0, o.since(m));
  }
  check(`${name} (${(size || o.d.size).join('x')}px): no script error`, o.errors.length === 0, o.errors);
  await o.ctx.close();
});
// Opened by hand near the foot of the window, the whole card comes into sight; where it already is, the page stays.
job('packages:in-sight', async () => {
  for (const motion of ['reduce', 'no-preference']) for (const size of [[1440, 900], [1366, 650], [1280, 720], [390, 844]]) {
    const o = await open('linux', {size, motion}), {page} = o;
    await page.click('.hero .pkg>summary'); await page.waitForTimeout(motion === 'reduce' ? 450 : 1400);
    const now = await page.evaluate(() => { const c = document.querySelector('.hero .pkg-panel').getBoundingClientRect(), b = document.querySelector('.hero .pkg>summary').getBoundingClientRect(); return {bar: document.querySelector('.top').getBoundingClientRect().bottom, button: b.top, end: c.bottom, h: innerHeight, y: scrollY}; });
    check(`${size.join('x')}, motion ${motion}: the card and its button are in the window`, now.button >= now.bar - 0.5 && (now.end <= now.h + 0.5 || now.button <= now.bar + 40), now);
    await o.ctx.close();
  }
});
// How to tell the processor never breaks inside "64-bit", at any width.
job('packages:64-bit', async () => {
  for (const at of ['.hero', '#download']) {
    const o = await open('linux', {size: [320, 800]}), {page} = o, broken = [];
    await page.evaluate(at => { document.querySelector(`${at} .pkg`).open = true; }, at);
    for (let w = 320; w <= 1200; w += w < 620 ? 1 : 10) {
      await page.setViewportSize({width: w, height: 800});
      if (await page.evaluate(at => { const p = document.querySelector(`${at} .pkg-cpu`), t = [...p.childNodes].find(n => n.nodeType === 3 && n.data.includes('64-bit')), i = t.data.indexOf('64-bit'), g = document.createRange(); g.setStart(t, i); g.setEnd(t, i + 6); return new Set([...g.getClientRects()].map(b => Math.round(b.top))).size > 1; }, at)) broken.push(w);
    }
    check(`${at}: "64-bit" stays whole from 320 to 1200px`, broken.length === 0, broken);
    await o.ctx.close();
  }
});
// Each file is asked for by its own address, with where the visitor came from; a click and a middle-click count once, a right click never, and all carry.
for (const [at, slot] of [['.hero', 'hero'], ['#download', 'dl']]) job(`packages:files:${slot}`, async () => {
  const from = 'utm_source=hn&utm_medium=social&utm_campaign=launch', o = await open('linux', {path: '/?' + from, referer: 'https://news.ycombinator.com/item?id=1'}), {page} = o;
  await page.click(`${at} .pkg>summary`); await o.settle();
  for (const p of PACKAGES) {
    const link = page.locator(`${at} .pkg-file[href^="/dl/${p}"]`), name = `${slot === 'hero' ? `hero-${p}` : 'dl'}:${p}`;
    check(`${slot} ${p}: ${slot === 'hero' ? 'has its id' : 'has no id'}`, await link.getAttribute('id') === (slot === 'hero' ? `hero-${p}` : null));
    let m = o.mark(), n = o.away.length;
    await link.click({button: 'right'}); await o.settle();
    const href = new URL(await link.getAttribute('href'), 'https://pill.dev');
    check(`${slot} ${p}: a right click carries the campaign and counts nothing`, o.since(m).length === 0 && href.pathname === `/dl/${p}` && ['utm_source=hn', 'utm_medium=social', 'utm_campaign=launch', 'ref=news.ycombinator.com'].every(q => href.search.includes(q)), href.href);
    await page.keyboard.press('Escape');
    await link.click(); await o.settle(); await page.waitForTimeout(60);
    check(`${slot} ${p}: a click counts once`, o.since(m).join() === `click ${name}`, o.since(m));
    const asked = o.away.slice(n), u = asked[0] && new URL(asked[0], 'https://pill.dev');
    check(`${slot} ${p}: one request, to its own address, with the campaign`, asked.length === 1 && u.pathname === `/dl/${p}` && u.searchParams.get('utm_source') === 'hn' && u.searchParams.get('utm_medium') === 'social' && u.searchParams.get('utm_campaign') === 'launch' && u.searchParams.get('ref') === 'news.ycombinator.com' && u.searchParams.getAll('utm_source').length === 1, asked);
    m = o.mark(); n = o.tabs.length;
    await link.click({button: 'middle'});
    // The new tab asks in its own time. Playwright's WebKit may not ask at all until something else happens, so there the link itself is read.
    for (let i = 0; ENGINE === 'chromium' && i < 500 && o.tabs.length === n; i++) await page.waitForTimeout(10);
    await page.waitForTimeout(60); await o.settle();
    const opened = ENGINE === 'chromium' ? o.tabs.slice(n) : [await link.getAttribute('href')];
    check(`${slot} ${p}: a middle-click counts once and carries`, o.since(m).join() === `click ${name}` && opened.length === 1 && opened[0].startsWith(`/dl/${p}?`) && opened[0].includes('utm_campaign=launch'), [o.since(m), opened]);
  }
  // Pointed at, a file is told from its card and from the others, in both themes.
  for (const theme of ['light', 'dark']) {
    await page.evaluate(t => { document.documentElement.dataset.theme = t; }, theme);
    await page.mouse.move(0, 0); await page.waitForTimeout(260);
    const tone = s => page.locator(`${at} ${s}`).first().evaluate(e => getComputedStyle(e).backgroundColor), card = await tone('.pkg-panel'), rest = await tone('.pkg-file');
    await page.locator(`${at} .pkg-file`).first().hover(); await page.waitForTimeout(260);
    const over = await tone('.pkg-file');
    check(`${slot} ${theme}: a file pointed at stands off its card`, new Set([card, rest, over]).size === 3, {card, rest, over});
  }
  check(`${slot}: no count is a download (the Worker's alone)`, !o.events.some(e => e.event === 'download'));
  check(`${slot}: every count carries the campaign`, o.events.every(e => e.utm_campaign === 'launch' && e.ref === 'news.ycombinator.com'));
  check(`${slot}: nothing asks for the bare /dl/linux`, ![...o.away, ...o.tabs].some(a => /^\/dl\/linux(?:$|\?)/.test(a)), [o.away, o.tabs]);
  await o.ctx.close();
});
// The row holds its order and the focus while the window changes its width.
for (const [name, held, sizes] of [['unknown', '', [840, 390, 840]], ['iphone', 'a.dl-store', [390, 844, 390]], ['linux', '.os[data-os=mac]', [840, 390, 840]], ['android', '.pkg>summary', [599, 600, 599]]]) job(`resized:${name}:${held}`, async () => {
  const o = await open(name, {size: [sizes[0], 844]}), {page} = o;
  if (held) await page.evaluate(s => document.querySelector('#download ' + s).focus({preventScroll: true}), held);
  for (const w of sizes) {
    await page.setViewportSize({width: w, height: 844}); await page.waitForTimeout(120);
    const got = await reads(page, '#download');
    check(`${name}, ${held || 'nothing'} in focus, at ${w}px: the row reads as it stands, and the focus has not moved`, got.map(e => e.is).join() === ROW && (!held || await page.evaluate(s => document.activeElement === document.querySelector('#download ' + s), held)), got);
  }
  await o.ctx.close();
});
// #linux-packages opens the download field's packages, on arrival and on a later link, without counting a press. The hero's stay shut.
job('packages:hash', async () => {
  const inSight = page => page.evaluate(() => { const r = document.querySelector('#linux-packages>summary').getBoundingClientRect(); return r.top >= document.querySelector('.top').getBoundingClientRect().bottom - 0.5 && r.bottom <= innerHeight; });
  for (const [name, size] of [['linux'], ['mac'], ['ipad'], ['iphone'], ['android', [360, 740]]]) {
    const o = await open(name, {size, path: '/?utm_source=readme&utm_medium=link&utm_campaign=linux#linux-packages'}), {page} = o;
    await page.waitForTimeout(700); await o.settle();
    check(`${name}: arriving at #linux-packages finds them open, the hero's shut`, await page.evaluate(() => [document.querySelector('#linux-packages').open, document.querySelector('.hero .pkg').open].join()) === 'true,false');
    check(`${name}: and in sight`, await inSight(page), await page.evaluate(() => [scrollY, document.querySelector('#linux-packages').getBoundingClientRect().top, innerHeight]));
    check(`${name}: with the campaign taken off the address and the section left on it`, page.url() === 'https://pill.dev/#linux-packages', page.url());
    check(`${name}: and no press counted`, o.since(0).length === 0, o.since(0));
    await page.locator('#linux-packages>summary').focus(); await page.keyboard.press('Enter');
    check(`${name}: they shut again`, !await o.seen('#linux-packages .pkg-file'));
    await o.ctx.close();
  }
  const later = await open('linux');
  check('without the hash they are shut', !await later.seen('#linux-packages .pkg-file'));
  await later.page.evaluate(() => { location.hash = 'linux-packages'; }); await later.page.waitForTimeout(700);
  check('a later #linux-packages opens them, in sight', await later.seen('#linux-packages .pkg-file') && await inSight(later.page));
  await later.page.evaluate(() => { location.hash = 'download'; }); await later.settle();
  check('and #download still leads to the field', await later.page.evaluate(() => { const r = document.getElementById('download').getBoundingClientRect(); return r.top < innerHeight / 2 && r.bottom > 0; }));
  check('none of it is counted', later.since(0).length === 0, later.since(0));
  await later.ctx.close();
  for (const without of [undefined, '/assets/site.js']) {
    const o = await open('linux', {path: '/#linux-packages', js: !!without, without});
    await o.page.waitForTimeout(400);
    check(`${without ? 'site.js missing' : 'no script'}: #linux-packages leads to their button, in sight`, await o.seen('#linux-packages>summary') && await o.page.locator('#linux-packages>summary').boundingBox().then(b => b.y >= 0 && b.y + b.height <= 900));
    await o.ctx.close();
  }
});

// 5. No script: the same four downloads with neither file filled, in both places and at every width.
job('no-js', async () => {
  for (const name of ['iphone', 'iphone-320', 'ipad', 'ipad-side', 'windows', 'chromebook', 'mac', 'linux']) {
    const o = await open(name, {js: false});
    for (const at of ['.hero', '#download']) {
      const id = `${name} (${o.d.size[0]}px), no script, ${at}`;
      check(`${id}: both files`, await o.seen(`${at} .os[data-os=mac]`) && await o.seen(`${at} .os[data-os=linux]`));
      check(`${id}: neither file is filled`, await o.page.locator(`${at} .os.dose`).count() === 0);
      // The Linux packages open without script too, and each is a plain link to its file.
      check(`${id}: the Linux packages are shut, behind their button`, !await o.seen(`${at} .pkg-file`));
      await o.page.locator(`${at} .pkg>summary`).focus(); await o.page.keyboard.press('Enter');
      const files = await o.page.locator(`${at} .pkg-file:visible`).evaluateAll(els => els.map(e => e.getAttribute('href')).join()).catch(() => null);
      const plainly = files ?? (await Promise.all((await o.page.locator(`${at} .pkg-file:visible`).all()).map(e => e.getAttribute('href')))).join();
      check(`${id}: Enter opens them, all six by their plain address`, plainly === PACKAGES.map(p => `/dl/${p}`).join(), plainly);
      const stores = await Promise.all((await o.page.locator(`${at} a.dl-store:visible`).all()).map(e => e.getAttribute('href')));
      check(`${id}: both stores are there too, by their plain address`, stores.join() === STORES.map(s => `/dl/${s}`).join(), stores);
      if (at === '.hero' && name === 'linux') { const n = o.away.length; await o.page.click('#hero-linux-arm64-rpm'); await o.page.waitForTimeout(150); check(`${id}: a file is asked for by its plain address`, o.away.slice(n).join() === '/dl/linux-arm64-rpm', o.away); }
      await o.page.locator(`${at} .pkg>summary`).focus(); await o.page.keyboard.press('Enter');
    }
    if (['iphone', 'ipad-side', 'windows'].includes(name)) { await o.page.screenshot({path: join(OUT, `nojs-${name}-first.png`)}); await shot(o, '#download', `nojs-${name}-download`); }
    await o.ctx.close();
  }
  // Script on, but the page's own never arrives: still no guess at the machine.
  for (const name of ['windows', 'mac']) {
    const o = await open(name, {without: '/assets/site.js'});
    check(`${name}, site.js missing: both files, neither filled`, await o.seen('.hero .os[data-os=mac]') && await o.seen('#download .os[data-os=linux]') && await o.page.locator('.os.dose').count() === 0);
    await o.ctx.close();
  }
});

// Without the page's own script, or without the bar's, the downloads are all there and still work.
job('guard', async () => {
  for (const without of ['/assets/site.js', '/assets/top.js']) for (const name of ['iphone', 'iphone-320', 'android', 'unknown-narrow', 'ipad']) {
    const o = await open(name, {without}), id = `${name}, only ${without} missing`;
    for (const at of ['.hero', '#download']) {
      const got = await reads(o.page, at), n = o.away.length;
      check(`${id}, ${at}: the same four downloads, neither file filled`, got.map(e => e.is).join() === ROW && await o.page.locator(`${at} .os.dose`).count() === 0, got);
      await o.page.click(`${at} .os[data-os=mac]`); await o.settle();
      check(`${id}, ${at}: the file still downloads`, o.away.slice(n).some(u => u.startsWith('/dl/mac')), o.away);
    }
    check(`${id}: the page fits`, await o.page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
    await o.ctx.close();
  }
});

// The Linux packages open with a move, unless motion is not wanted.
job('motion', async () => {
  for (const [motion, want] of [['no-preference', 'enter'], ['reduce', 'none']]) {
    const o = await open('ipad', {motion});
    await o.page.click('.hero .pkg>summary');
    const card = await o.page.evaluate(() => { const c = s => getComputedStyle(document.querySelector('.hero ' + s)); return [c('.pkg-panel').animationName, c('.pkg-chev').transitionDuration].join(); });
    check(`motion ${motion}: the card's animation is ${want}`, card === (motion === 'reduce' ? 'none,0s' : 'enter,0.28s'), card);
    await o.page.waitForTimeout(500);
    // Shut with a move or without one, they end as they began: no room taken, and no file to tab to.
    const tall = () => o.page.evaluate(() => document.querySelector('.hero .pkg').getBoundingClientRect().height - document.querySelector('.hero .pkg>summary').getBoundingClientRect().height);
    const full = await tall();
    await o.page.click('.hero .pkg>summary'); await o.page.waitForTimeout(600);
    check(`motion ${motion}: and shut again`, full > 200 && Math.abs(await tall()) < 0.6 && !await o.seen('.hero .pkg-file'), [full, await tall()]);
    await o.ctx.close();
  }
});

// 6. axe on what this test covers, open and shut, in both themes.
for (const theme of ['dark', 'light']) job('axe:' + theme, async () => {
  for (const name of ['iphone', 'ipad', 'mac']) {
    const o = await open(name, {theme});
    for (const b of await o.page.locator('.pkg>summary:visible').all()) await b.click();
    await o.page.waitForTimeout(80);
    await o.page.evaluate(AXE);
    const bad = await o.page.evaluate(async () => (await window.axe.run({include: [['.intro'], ['#download'], ['.foot'], ['.top']]}, {runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']})).violations.map(v => v.id + ': ' + v.nodes.map(n => n.target.join(' ')).join(', ')));
    check(`axe ${theme} ${name}`, bad.length === 0, bad);
    await o.ctx.close();
  }
});

// 7. Pictures, for a person to look at.
for (const theme of ['dark', 'light']) for (const [name, size] of [['iphone'], ['iphone-320'], ['ipad'], ['windows'], ['mac'], ['iphone-side']]) job(`shots:${name}:${theme}`, async () => {
  const o = await open(name, {theme, size, scale: /iphone/.test(name) ? 2 : 1}), {page} = o;
  await page.waitForTimeout(500);
  await page.screenshot({path: join(OUT, `${name}-${theme}-first.png`)});
  await shot(o, '#download', `${name}-${theme}-download`);
  await shot(o, '.foot', `${name}-${theme}-footer`);
  await o.ctx.close();
});
// The Linux packages, shut and open, at the sizes they are drawn for.
for (const theme of ['dark', 'light']) for (const [name, size] of [['linux', [1440, 900]], ['mac', [1280, 720]], ['ipad', [834, 1194]], ['iphone', [390, 844]], ['android', [360, 740]]]) job(`shots:packages:${name}:${size}:${theme}`, async () => {
  const o = await open(name, {theme, size, scale: size[0] < 600 ? 2 : 1}), {page} = o, file = `packages-${size.join('x')}-${theme}`;
  await page.waitForTimeout(500);
  await page.screenshot({path: join(OUT, `${file}-hero-shut.png`)});
  // A section taller than the window is pictured in one piece, so the bar that stays at the top would be drawn across it.
  await page.addStyleTag({content: '.top{visibility:hidden}'});
  await shot(o, '#download', `${file}-download-shut`);
  await page.click('#download .pkg>summary'); await page.waitForTimeout(450);
  await shot(o, '#download', `${file}-download-open`);
  await o.ctx.close();
  const h = await open(name, {theme, size, scale: size[0] < 600 ? 2 : 1});
  await h.page.locator('.hero .pkg>summary').focus(); await h.page.keyboard.press('Enter'); await h.page.waitForTimeout(700);
  await h.page.screenshot({path: join(OUT, `${file}-hero-open.png`)});
  await h.ctx.close();
});
for (const theme of ['dark', 'light']) job('shots:guard:' + theme, async () => {
  const o = await open('iphone', {theme, without: '/assets/site.js', scale: 2});
  await o.page.screenshot({path: join(OUT, `guard-iphone-${theme}-first.png`)});
  await shot(o, '#download', `guard-iphone-${theme}-download`);
  await o.ctx.close();
});
job('shots:support', async () => {
  for (const name of ['mac', 'iphone']) { const o = await open(name, {path: '/support/'}); await o.page.screenshot({path: join(OUT, `support-${name}.png`)}); await o.ctx.close(); }
});

// A few at a time, each in a context of its own.
const queue = jobs.filter(([n]) => !process.env.ONLY || new RegExp(process.env.ONLY).test(n));
await Promise.all(Array.from({length: Number(process.env.WORKERS) || 6}, async () => {
  for (let j; (j = queue.shift());) { try { await j[1](); } catch (e) { check(j[0] + ' ran', false, String(e).slice(0, 400)); } }
}));
await browser.close();
wall.close();
if (stopped.length) console.log(`${stopped.length} request(s) the routes missed were stopped here: ${[...new Set(stopped)].join(', ')}`);
console.log(`${ENGINE}: ${passed} passed, ${failures.length} failed; pictures in ${OUT}`);
process.exit(failures.length ? 1 : 0);
