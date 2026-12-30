// Browser test of the way in: the hero, the link to a computer (.ml-box), the download field, the film's way out, the footer and Support,
// on every kind of device the page tells apart. public/ is served at https://pill.dev by the browser itself, so the pages, the clipboard and
// analytics.js behave as they do live, while no request leaves the machine: /a/e is recorded, /a/send-link answers what a check asks for,
// and everything off the site is refused. No email is ever sent.
// Run in a disposable sandbox or CI VM (it downloads a browser), not on a workstation:
//   npm i --no-save --prefix /tmp/e2e playwright@1.66.1 axe-core@4.14.1 && /tmp/e2e/node_modules/.bin/playwright install chromium
//   NODE_MODULES=/tmp/e2e/node_modules OUT=/tmp/onboarding node ops/tests/e2e/onboarding.mjs
// Env: NODE_MODULES (where playwright and axe-core are), OUT (screenshots), ENGINE (chromium, or webkit for the look of an iPhone).
import {createRequire} from 'node:module';
import {existsSync, mkdirSync, readFileSync, statSync} from 'node:fs';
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
// kind: what the page should make of it. dose: the download it fills.
const DEVICES = {
  'iphone': {ua: IOS, platform: 'iPhone', touch: 5, size: [390, 844], kind: 'phone'},
  'iphone-320': {ua: IOS, platform: 'iPhone', touch: 5, size: [320, 568], kind: 'phone'},
  'iphone-side': {ua: IOS, platform: 'iPhone', touch: 5, size: [844, 390], kind: 'phone'},
  'android': {ua: chrome('Linux; Android 16; Pixel 10', 'Mobile '), platform: 'Linux armv81', uad: 'Android', touch: 5, size: [412, 915], kind: 'phone'},
  'ipad': {ua: MAC, platform: 'MacIntel', touch: 5, size: [834, 1194], kind: 'away'},
  'ipad-side': {ua: MAC, platform: 'MacIntel', touch: 5, size: [1194, 834], kind: 'away'},
  'android-tablet': {ua: chrome('Linux; Android 16; SM-X910'), platform: 'Linux armv81', uad: 'Android', touch: 5, size: [800, 1280], kind: 'away'},
  'android-desktop-site': {ua: chrome('X11; Linux x86_64'), platform: 'Linux armv81', uad: 'Linux', touch: 5, size: [800, 1280], kind: 'away'},
  'windows': {ua: chrome('Windows NT 10.0; Win64; x64'), platform: 'Win32', uad: 'Windows', touch: 0, size: [1440, 900], kind: 'away'},
  'windows-narrow': {ua: chrome('Windows NT 10.0; Win64; x64'), platform: 'Win32', uad: 'Windows', touch: 10, size: [390, 844], kind: 'away'},
  'chromebook': {ua: chrome('X11; CrOS x86_64 16000.0.0'), platform: 'Linux x86_64', uad: 'Chrome OS', touch: 10, size: [1366, 768], kind: 'away'},
  'mac': {ua: MAC, platform: 'MacIntel', touch: 0, size: [1440, 900], kind: 'desk', dose: 'mac'},
  'mac-narrow': {ua: MAC, platform: 'MacIntel', touch: 0, size: [390, 844], kind: 'desk', dose: 'mac'},
  'mac-zoom-200': {ua: MAC, platform: 'MacIntel', touch: 0, size: [720, 450], kind: 'desk', dose: 'mac'},
  'mac-zoom-400': {ua: MAC, platform: 'MacIntel', touch: 0, size: [360, 225], kind: 'desk', dose: 'mac'},
  'linux': {ua: chrome('X11; Linux x86_64'), platform: 'Linux x86_64', uad: 'Linux', touch: 0, size: [1440, 900], kind: 'desk', dose: 'linux'},
  'linux-touch': {ua: chrome('X11; Linux x86_64'), platform: 'Linux x86_64', uad: 'Linux', touch: 10, size: [1440, 900], kind: 'desk', dose: 'linux'},
  'unknown': {ua: 'Mozilla/5.0 (X; FreeBSD amd64)', platform: 'FreeBSD amd64', touch: 0, size: [1440, 900], kind: 'other'},
  'unknown-narrow': {ua: 'Mozilla/5.0 (KAIOS)', platform: '', touch: 0, size: [390, 844], kind: 'other-narrow'},
};

const browser = await engine.launch(ENGINE === 'chromium' ? {args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader', '--enable-unsafe-swiftshader']} : {});

async function open(name, {theme = 'dark', js = true, motion = 'reduce', path = '/', size, share, clipboard = 'ok', storage = true, scale = 1, without, referer} = {}) {
  const d = DEVICES[name], [width, height] = size || d.size;
  const ctx = await browser.newContext({viewport: {width, height}, userAgent: d.ua, hasTouch: d.touch > 0, colorScheme: theme, reducedMotion: motion, javaScriptEnabled: js, deviceScaleFactor: scale});
  // away: where the page itself went off the site or to a file; tabs: the same, asked for by a tab it opened.
  const events = [], posts = [], away = [], tabs = [], errors = [];
  const own = route => { try { return route.request().frame().page() === page; } catch { return false; } };
  let arrived = 0;
  let answer = {status: 200, body: {ok: true}};
  await ctx.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.protocol === 'data:' || url.protocol === 'blob:') return route.continue();
    if (url.origin !== 'https://pill.dev') { away.push(url.href); return route.abort(); }
    if (url.pathname === without) return route.abort();
    if (url.pathname === '/a/e') { events.push(JSON.parse(route.request().postData() || '{}')); return route.fulfill({status: 204}); }
    if (url.pathname === '/a/send-link') {
      posts.push(route.request().postDataJSON());
      const a = answer;
      if (a.wait) await new Promise(r => setTimeout(r, a.wait));
      return a.abort ? route.abort() : route.fulfill({status: a.status, contentType: 'application/json', body: JSON.stringify(a.body)});
    }
    if (url.pathname.startsWith('/dl/') || url.pathname === '/discord') { (own(route) ? away : tabs).push(url.pathname + url.search); return route.fulfill({status: 204}); }
    let file = join(root, 'public', decodeURIComponent(url.pathname));
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file)) return route.fulfill({status: 404, body: 'not found'});
    return route.fulfill({status: 200, contentType: TYPES[extname(file)] || 'application/octet-stream', body: readFileSync(file)});
  });
  if (js) {
    await ctx.exposeBinding('__event', (_s, t) => { events.push(JSON.parse(t)); arrived++; });
    await ctx.addInitScript(({d, share, clipboard, storage}) => {
      const set = (k, v) => Object.defineProperty(Navigator.prototype, k, {configurable: true, get: () => v});
      set('webdriver', false); set('platform', d.platform); set('maxTouchPoints', d.touch);
      set('userAgentData', d.uad ? {platform: d.uad} : undefined);
      // What a count says is read as it is sent, not after: a press on a file starts a navigation, and WebKit drops a promise that is still waiting then.
      const said = new WeakMap();
      window.Blob = class extends Blob { constructor(parts, o) { super(parts, o); said.set(this, (parts || []).join('')); } };
      set('sendBeacon', (_u, b) => { window.__sent = (window.__sent || 0) + 1; window.__event(said.get(b)); return true; });
      if (share === 'throws') Object.defineProperty(Navigator.prototype, 'share', {configurable: true, get() { throw new Error('stopped half way'); }});
      else set('share', share ? data => { (window.__shared ||= []).push(data); return share === 'ok' ? Promise.resolve() : Promise.reject(new DOMException('no', share)); } : undefined);
      set('clipboard', {writeText: t => clipboard === 'ok' ? (window.__copied = t, Promise.resolve()) : Promise.reject(new DOMException('no', 'NotAllowedError'))});
      if (clipboard !== 'ok') document.execCommand = () => false;
      if (!storage) Object.defineProperty(window, 'sessionStorage', {get() { throw new DOMException('blocked', 'SecurityError'); }});
    }, {d, share, clipboard, storage});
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
  return {name, d, ctx, page, events, posts, away, tabs, errors, seen, settle, since, answer: a => { answer = a; }, mark: () => events.length};
}
// The stores that are out: a pill that is a link, by the /dl/ name it asks for. One still to come is a plain <span>, and is not here.
const STORES = [...readFileSync(join(root, 'public/index.html'), 'utf8').matchAll(/<a class="dl-store dl-store-live" id="hero-([a-z]+)"/g)].map(m => m[1]);
// The store a phone's own app comes from, once it is out: a phone's hero has no row, so its link stands under the box there (.hero-app).
const OWN = {iphone: 'ios', 'iphone-320': 'ios', 'iphone-side': 'ios', android: 'android'}, own = name => STORES.includes(OWN[name]) ? OWN[name] : undefined;
const PACKAGES = ['x64', 'arm64'].flatMap(cpu => ['deb', 'rpm', 'appimage'].map(kind => `linux-${cpu}-${kind}`));
const active = page => page.evaluate(() => { const a = document.activeElement; return a.id || a.className || a.tagName; });
const shot = (o, sel, file) => o.page.locator(sel).first().screenshot({path: join(OUT, file + '.png'), animations: 'disabled'});

const jobs = [];
const job = (name, fn) => jobs.push([name, fn]);

// 1. What each device sees, and that all of it fits.
for (const name of Object.keys(DEVICES)) job('sees:' + name, async () => {
  const o = await open(name), {page, d, seen} = o, k = d.kind;
  const box = k === 'phone' || k === 'other-narrow', away = k === 'away';
  check(`${name}: hero row ${box ? 'gives way to the box' : 'stays'}`, await seen('.hero .dl-row') === !box);
  // Its own store stands under the box on a phone alone. Everywhere else the link stays in the row it was written in, and the line is not there.
  const lines = await page.evaluate(() => ({ids: document.querySelectorAll('#hero-ios').length, row: [...document.querySelectorAll('.hero .dl-row a.dl-store')].map(e => e.id), line: [...document.querySelectorAll('.hero-app a')].map(e => e.id)}));
  const mine = own(name) ? [`hero-${own(name)}`] : [];
  check(`${name}: ${mine.length ? 'its own store is under the box, and no other' : 'no line about an app'}`, await seen('.hero-app') === !!mine.length && lines.line.join() === mine.join() && lines.row.join() === STORES.map(s => `hero-${s}`).filter(id => !mine.includes(id)).join() && lines.ids === 1, lines);
  for (const where of ['.hero', '#download']) {
    check(`${name}: ${where} email field shown at once: ${box}`, await seen(`${where} .ml-in`) === box);
    check(`${name}: ${where} "Send to my computer": ${away}`, await seen(`${where} .ml-open`) === away);
    const dose = await page.locator(`${where} .os.dose`).evaluateAll(els => els.map(e => e.dataset.os).join());
    check(`${name}: ${where} fills ${d.dose || 'nothing'}`, dose === (d.dose || ''), dose);
  }
  check(`${name}: the files are always in the download field`, await seen('#download .os[data-os=mac]') && await seen('#download .os[data-os=linux]'));
  check(`${name}: "Desktop downloads" names them on a phone only`, await seen('.dl-files') === box);
  check(`${name}: setup help and Discord`, await seen('.dl-help a[href="/support/"]') && await seen('.dl-help a[href="https://pill.dev/discord"]'));
  if (away) {
    for (const where of ['.hero', '#download']) {
      const btn = page.locator(`${where} .ml-open`);
      await btn.focus(); await page.keyboard.press('Enter'); await o.settle();
      check(`${name}: ${where} opens`, await seen(`${where} .ml-in`) && await btn.getAttribute('aria-expanded') === 'true');
      // The card that opens stands on the row's two edges; its button on the left one, or in the middle under the hero's centred words in a narrow window.
      const middle = where === '.hero' && d.size[0] < 500;
      const [row, last, card, btnBox, form, field, go] = await page.evaluate(w => ['.dl-row', '.dl-row>:last-child', '.ml-panel', '.ml-open', '.ml-form', '.ml-in', '.ml-go'].map(s => { const r = document.querySelector(`${w} ${s}`).getBoundingClientRect(); return [r.left, r.right, r.top, r.bottom]; }), where);
      const near = (a, b) => Math.abs(a - b) <= 0.6;
      check(`${name}: ${where} the row fills its measure, and the open card stands on its two edges`, near(last[1], row[1]) && near(card[0], row[0]) && near(card[1], row[1]), {row, last, card});
      check(`${name}: ${where} its button stands ${middle ? 'in the middle' : 'on the left edge'}`, middle ? Math.abs(btnBox[0] + btnBox[1] - card[0] - card[1]) <= 2 : near(btnBox[0], card[0]), {btnBox, card});
      check(`${name}: ${where} the field and its button are level in the card`, near(form[0] - card[0], card[1] - form[1]) && (d.size[0] < 600 ? near(field[0], go[0]) && near(field[1], go[1]) : near(field[2], go[2]) && near(field[3], go[3]) && go[0] >= field[1] - 0.6), {card, form, field, go});
      check(`${name}: ${where} the card does not repeat its button`, !await seen(`${where} .ml-lead`));
      check(`${name}: ${where} keeps the focus on its button`, /ml-open/.test(await active(page)), await active(page));
    }
    const order = await page.evaluate(() => [...document.querySelectorAll('#download a,#download button,#download summary')].filter(e => e.offsetParent && e.checkVisibility()).map(e => (e.querySelector('.dl-store-t b') || e).textContent.trim()));
    check(`${name}: in the download field the row comes first, then the box, then help`, order.join('|') === 'macOS|Choose Linux package|' + STORES.map(s => ({ios: 'App Store|', android: 'Google Play|'})[s]).join('') + 'Send to my computer|Email me the link|Copy link|Setup help|Join the Pill Discord', order);
  }
  const fit = await page.evaluate(() => {
    const out = [], w = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > w) out.push(`page ${document.documentElement.scrollWidth} > ${w}`);
    for (const e of document.querySelectorAll('.hero .ml-box *, .hero .dl-row *, .hero .hero-app *, #download *, .foot *, .hero h1, .hero p, .try')) {
      if (!e.offsetParent || e.closest('.vh') || e.matches('.ml-msg,.ml-note')) continue;
      const r = e.getBoundingClientRect();
      if (r.width && (r.left < -0.5 || r.right > w + 0.5)) out.push(`${e.className || e.tagName} leaves the page`);
      if (e.matches('a,button,summary,.dl-store') && e.scrollWidth > e.clientWidth + 1) out.push(`${e.textContent.trim()} is cut`);
      if (e.matches('.ml-open,.ml-in,.ml-go,.ml-copy,.ml-share,:is(.dl-row,.hero-app) :is(.os,.dl-store)') && r.height < 47.9) out.push(`${e.className} is ${r.height}px tall`);
      if (e.matches('.dl-help a,.foot a:not(.brand)') && r.height < 43.9) out.push(`${e.textContent.trim()} is ${r.height}px tall`);
    }
    return out;
  });
  check(`${name}: everything fits`, fit.length === 0, fit);
  check(`${name}: no script error`, o.errors.length === 0, o.errors);
  await o.ctx.close();
});

// Opening the box moves nothing but what is below it: not the headline, not the download, not its own button, the film beside it or the picture.
for (const [name, size] of [['windows'], ['windows', [905, 700]], ['windows', [1024, 768]], ['windows', [1280, 720]], ['windows', [1366, 768]], ['windows', [1366, 650]], ['windows', [1536, 730]], ['windows', [1600, 900]], ['windows', [1920, 1080]], ['windows', [2560, 1440]], ['chromebook'], ['ipad'], ['ipad-side'], ['android-tablet'], ['ipad', [507, 1194]], ['windows-narrow']]) job(`still:${name}:${size || ''}`, async () => {
  const o = await open(name, {size}), {page} = o, [w, h] = size || o.d.size, id = `${name} (${w}x${h}px)`;
  const at = () => page.evaluate(() => Object.fromEntries(['h1', 'h1+p', '.dl-row', '.ml-open', '.try', '.field'].map(s => { const r = document.querySelector('.hero ' + s).getBoundingClientRect(); return [s, [r.left + scrollX, r.top + scrollY]]; })));
  // In a short window the button itself starts under the fold: it is brought into sight first, so what is measured is the opening alone.
  await page.locator('.hero .ml-open').scrollIntoViewIfNeeded();
  const from = await page.evaluate(() => scrollY), shut = await at();
  await page.click('.hero .ml-open'); await o.settle();
  check(`${id}: the box is open`, await o.seen('.hero .ml-in'));
  const open_ = await at();
  // Stacked, the picture is below the box; in a narrow window the film is too.
  const held = ['h1', 'h1+p', '.dl-row', '.ml-open', ...(w >= 500 ? ['.try'] : []), ...(w > 900 ? ['.field'] : [])];
  const moved = held.filter(s => Math.hypot(open_[s][0] - shut[s][0], open_[s][1] - shut[s][1]) > 0.5);
  check(`${id}: opening the box moves nothing beside or above it`, moved.length === 0, moved.map(s => [s, shut[s], open_[s]]));
  if (w >= 500) {
    const line = await page.evaluate(() => { const m = s => { const r = document.querySelector('.hero ' + s).getBoundingClientRect(); return [r.left, r.right, r.top + r.height / 2]; }; return [m('.ml-open'), m('.try'), m('.ml-panel')]; });
    check(`${id}: button and film stand on one line, on the two edges of the panel`, Math.abs(line[0][2] - line[1][2]) < 1 && Math.abs(line[0][0] - line[2][0]) < 1 && Math.abs(line[1][1] - line[2][1]) < 1 && line[1][0] - line[0][1] >= 12, line);
  }
  // A card that opens under the fold is brought into sight; one that is in sight already moves the page by nothing. It keeps clear of the names under it.
  const now = await page.evaluate(() => { const r = s => document.querySelector('.hero ' + s).getBoundingClientRect(), c = r('.ml-panel'); return {top: r('.ml-open').top - document.querySelector('.top').getBoundingClientRect().bottom, free: innerHeight - c.bottom, y: scrollY, names: r('.models').top - c.bottom}; });
  check(`${id}: the whole card and its button are in the window`, now.top >= 0 && now.free >= 23.5, now);
  check(`${id}: the page moved only if it had to`, now.y === from || Math.abs(now.free - 24) <= 1, {...now, from});
  if (w >= 500) check(`${id}: the card stands 36px clear of the names under it`, Math.abs(now.names - 36) <= 1, now);
  // The open card keeps clear of the window's lower edge on the laptop size it is drawn for.
  if (w === 1440) { const free = await page.evaluate(() => innerHeight - document.querySelector('.hero .ml-panel').getBoundingClientRect().bottom); check(`${id}: the open card ends well above the fold`, free >= 48, free); }
  await o.ctx.close();
});

// On a phone the box keeps the pills' two columns: every part of it ends on the same two edges, and the halves are halves. Its words are centred in
// the hero, and start where the heading does in the download field.
for (const name of ['iphone', 'iphone-320', 'iphone-side', 'android', 'unknown-narrow']) for (const share of [undefined, 'ok']) job(`aligned:${name}:${share}`, async () => {
  const o = await open(name, {share}), {page} = o, id = `${name}, ${share ? 'share sheet' : 'no share sheet'}`;
  const got = await page.evaluate(() => {
    // Where the words themselves stand, not the box they are set in.
    const words = s => { const e = document.querySelector(s), r = document.createRange(); r.selectNodeContents(e); const b = r.getBoundingClientRect(); return [b.left, b.right]; };
    const box = s => { const e = document.querySelector(s), b = e?.getBoundingClientRect(); return e?.getClientRects().length ? [b.left, b.right] : null; };
    const of = w => Object.fromEntries(['.ml-in', '.ml-go', '.ml-copy', '.ml-share'].map(s => [s.slice(4), box(`${w} ${s}`)]));
    return {h1: box('.hero h1+p'), lead: words('.hero .ml-lead'), note: words('.hero .ml-note'), film: box('.hero .try'), ask: box('.hero-app>span'), store: box('.hero-app .dl-store'), hero: of('.hero'), download: of('#download'),
      meta: words('#download .dl-lead .meta'), dl: ['.ml-lead', '.ml-note', '.dl-files', '.dl-help'].map(s => words('#download ' + s)[0]),
      pills: [...document.querySelectorAll('#download .dl-row .os'), ...document.querySelectorAll('#download .dl-store')].map(e => { const b = e.getBoundingClientRect(); return [b.left, b.right]; }), help: box('#download .dl-help a:last-child')};
  });
  const mid = ([a, b]) => (a + b) / 2, near = (a, b, by = 0.6) => Math.abs(a - b) <= by, c = mid(got.h1);
  check(`${id}: hero words, field, note and film share one middle`, near(mid(got.lead), c, 1.5) && near(mid(got.hero.in), c, 1.5) && near(mid(got.note), c, 1.5) && near(mid(got.film), c, 1.5), got);
  for (const w of ['hero', 'download']) {
    const {in: field, go, copy, share: sh} = got[w];
    check(`${id}, ${w}: the field and the first button end on the same two edges`, near(field[0], go[0]) && near(field[1], go[1]), got[w]);
    check(`${id}, ${w}: ${share ? 'Copy link and Share are the two halves' : 'Copy link takes the whole line'}`, near(copy[0], field[0]) && (share ? near(sh[1], field[1]) && near(copy[1] - copy[0], sh[1] - sh[0]) && sh[0] - copy[1] >= 8 : !sh && near(copy[1], field[1])), got[w]);
  }
  if (own(name)) check(`${id}: under the box the question is its first half and the store its second`, near(got.ask[0], got.hero.in[0]) && near(got.store[1], got.hero.in[1]) && near(got.ask[1] - got.ask[0], got.store[1] - got.store[0]) && got.store[0] - got.ask[1] >= 8, got);
  const f = got.download.in, left = got.pills.filter(p => near(p[0], f[0])), right = got.pills.filter(p => near(p[1], f[1]));
  check(`${id}: each file takes the whole line, and the stores are its two halves`, left.length === 3 && right.length === 3 && near(got.pills[0][1], got.pills[1][1]) && right.at(-1)[0] - left.at(-1)[1] >= 8, got.pills);
  check(`${id}: the download field's words keep its heading's left edge`, got.dl.every(x => near(x, got.meta[0], 1.5)) && near(f[0], got.meta[0], 1.5), got);
  if (o.d.size[0] < 600) check(`${id}: the second link of the two starts with the second column`, near(got.help[0], right.at(-1)[0], 1.5), got);
  await o.ctx.close();
});

// A field has one line around it in every state: in use it grows heavier, wrong it turns red, and no second ring is drawn. The address to copy by
// hand stands on the same two edges, comes up selected in a quiet tone, and what is said about it keeps to one line.
for (const [name, theme] of [['iphone', 'light'], ['iphone-320', 'dark'], ['windows', 'dark'], ['ipad', 'light'], ['windows-narrow', 'light']]) job(`one-line:${name}`, async () => {
  const o = await open(name, {theme, clipboard: 'denied', share: 'ok'}), {page} = o;
  if (await o.seen('.hero .ml-open')) await page.click('.hero .ml-open');
  const lines = () => page.evaluate(() => {
    const css = getComputedStyle, probe = document.createElement('i'); probe.style.color = 'var(--accent)'; document.body.append(probe); const accent = css(probe).color; probe.style.color = 'var(--signal)'; const signal = css(probe).color; probe.remove();
    const drawn = ['.ml-form', '.ml-in', '.ml-url'].map(s => { const c = css(document.querySelector('.hero ' + s)); return {s, ring: c.outlineStyle === 'none' ? null : [c.outlineWidth, c.outlineOffset, c.outlineColor], line: c.borderTopWidth !== '0px' && !/, 0\)$|\/ 0\)$/.test(c.borderTopColor) ? c.borderTopColor : null}; });
    return {accent, signal, drawn, name: document.querySelector('.hero .ml-in').labels[0].textContent};
  });
  await page.fill('.hero .ml-in', 'nope'); await page.click('.hero .ml-go'); await o.settle(); await page.waitForTimeout(260);
  let got = await lines();
  const rings = got.drawn.filter(d => d.ring);
  check(`${name}: a bad address has one red line, on the field's own edge`, rings.length === 1 && rings[0].ring.join() === `2px,-2px,${got.accent}` && got.drawn.filter(d => d.line && d.s !== '.ml-url').length === 1 && rings[0].line === got.accent, got);
  check(`${name}: the field has its name`, got.name === 'Email address', got.name);
  await page.click('.hero .ml-copy'); await o.settle(); await page.waitForTimeout(260);
  got = await lines();
  const at = await page.evaluate(() => { const r = s => { const b = document.querySelector('.hero ' + s).getBoundingClientRect(); return [b.left, b.right, b.height]; }, m = document.querySelector('.hero .ml-msg'), g = document.createRange(); g.selectNodeContents(m); return {url: r('.ml-url'), form: r('.ml-form'), said: g.getBoundingClientRect().height, tone: getComputedStyle(document.querySelector('.hero .ml-url'), '::selection').backgroundColor}; });
  check(`${name}: the address to copy has one quiet ring`, got.drawn[2].ring && got.drawn[2].ring[1] === '-2px' && got.drawn[2].ring[2] !== got.accent && !got.drawn[2].line, got);
  check(`${name}: it stands on the field's two edges, 48px tall`, Math.abs(at.url[0] - at.form[0]) <= 0.6 && Math.abs(at.url[1] - at.form[1]) <= 0.6 && at.url[2] >= 47.9, at);
  check(`${name}: what is said keeps to one line`, at.said > 0 && at.said < 26, at.said);
  if (ENGINE === 'chromium') check(`${name}: it is not selected in Signal`, at.tone && at.tone !== got.signal && !/255, 64, 25/.test(at.tone), at.tone);
  await o.ctx.close();
});

// The buttons too: a send by Enter leaves the focus on one of them, so their ring is part of what is said. It is 2px of the text's colour, never red,
// and inside the card it stays off the card's edge and off the button over it. While a send is under way its button keeps its width and its full tone.
for (const [name, theme, slot] of [['iphone', 'light', 'hero'], ['windows', 'dark', 'hero'], ['windows', 'light', 'download'], ['ipad', 'light', 'hero']]) job(`rings:${name}:${slot}`, async () => {
  const at = slot === 'hero' ? '.hero' : '#download', id = `${name} ${slot}`, o = await open(name, {theme, share: 'ok'}), {page} = o;
  const ring = (s, pseudo) => page.evaluate(([s, pseudo]) => {
    const e = document.querySelector(s), c = getComputedStyle(e, pseudo), b = e.getBoundingClientRect(), by = parseFloat(c.outlineOffset) + parseFloat(c.outlineWidth);
    return pseudo ? {on: document.activeElement === e, w: c.outlineWidth, fg: c.outlineColor === getComputedStyle(document.body).color, own: getComputedStyle(e).outlineStyle} : {on: document.activeElement === e, w: c.outlineWidth, fg: c.outlineColor === getComputedStyle(document.body).color, top: b.top - by, bottom: b.bottom + by};
  }, [`${at} ${s}`, pseudo]);
  const box = s => page.evaluate(s => { const b = document.querySelector(s).getBoundingClientRect(); return {top: b.top, bottom: b.bottom, width: b.width}; }, `${at} ${s}`);
  if (await o.seen(`${at} .ml-open`)) {
    await page.focus(`${at} .ml-open`); await page.keyboard.press('Enter');
    const got = await ring('.ml-open', '::after');
    check(`${id}: "Send to my computer" has one quiet ring`, got.on && got.w === '2px' && got.fg && got.own === 'none', got);
  }
  const wide = await box('.ml-go');
  o.answer({status: 200, body: {ok: true}, wait: 400});
  await page.fill(`${at} .ml-in`, 'me@example.com'); await page.press(`${at} .ml-in`, 'Enter');
  await page.waitForFunction(s => document.querySelector(s).textContent === 'Sending…', `${at} .ml-go`);
  const busy = await box('.ml-go'), tone = await page.evaluate(s => getComputedStyle(document.querySelector(s)).opacity, `${at} .ml-go`);
  check(`${id}: a send under way keeps its button's width and tone`, Math.abs(busy.width - wide.width) <= 0.6 && tone === '1', {wide, busy, tone});
  await page.waitForFunction(s => /^Sent/.test(document.querySelector(s).textContent), `${at} .ml-msg`);
  const go = await ring('.ml-go'), form = await box('.ml-form');
  check(`${id}: sent by Enter, the first button has one quiet ring`, go.on && go.w === '2px' && go.fg, go);
  if (name !== 'iphone') check(`${id}: which runs on the field's own line`, Math.abs(go.top - form.top) <= 0.6 && Math.abs(go.bottom - form.bottom) <= 0.6, {go, form});
  o.answer({status: 503, body: {ok: false}});
  await page.fill(`${at} .ml-in`, 'me@example.com'); await page.press(`${at} .ml-in`, 'Enter');
  await page.waitForFunction(s => /^Couldn/.test(document.querySelector(s).textContent), `${at} .ml-msg`);
  const copy = await ring('.ml-copy'), under = await box('.ml-go');
  check(`${id}: failed by Enter, "Copy link" has one quiet ring, clear of the button over it`, copy.on && copy.w === '2px' && copy.fg && copy.top > under.bottom, {copy, under});
  await o.ctx.close();
});

// 2. Email, copy and share: what is said, where the focus goes, what is counted.
for (const [name, slot] of [['iphone', 'hero'], ['iphone', 'download'], ['ipad', 'hero'], ['windows', 'download']]) job(`email:${name}:${slot}`, async () => {
  const at = slot === 'hero' ? '.hero' : '#download', id = `${name} ${slot}`;
  const o = await open(name, {path: '/?utm_source=go&utm_medium=campaign&utm_campaign=show-hn'}), {page} = o;
  if (await o.seen(`${at} .ml-open`)) await page.click(`${at} .ml-open`);
  const input = page.locator(`${at} .ml-in`), msg = page.locator(`${at} .ml-msg`), go = page.locator(`${at} .ml-go`);
  let m = o.mark();
  // The second is one only the Worker used to refuse: it was sent and counted first.
  for (const bad of ['not-an-address', 'a..b@example.com']) {
  await input.fill(bad); await go.click(); await o.settle();
  check(`${id}: ${bad} is said, marked, and sent nowhere`, await msg.textContent() === 'Enter a valid email address.' && await input.getAttribute('aria-invalid') === 'true' && await input.getAttribute('aria-describedby') === `ml-msg-${slot}` && o.posts.length === 0 && o.since(m).length === 0, o.since(m));
  check(`${id}: ${bad} puts the focus on the field`, await active(page) === `ml-email-${slot}`);
  }
  await input.fill('me@example.com');
  check(`${id}: typing clears the mark`, await input.getAttribute('aria-invalid') === null && await msg.textContent() === '');
  o.answer({status: 200, body: {ok: true}, wait: 250}); m = o.mark();
  await input.press('Enter'); await page.evaluate(s => { const f = document.querySelector(s); f.requestSubmit(); f.requestSubmit(); }, `${at} .ml-form`);
  check(`${id}: says it is sending`, await go.textContent() === 'Sending…');
  await page.waitForFunction(s => document.querySelector(s).textContent, `${at} .ml-msg`);
  check(`${id}: sent once, from its slot, with the campaign it came by`, o.posts.length === 1 && o.posts[0].source === slot && o.posts[0].email === 'me@example.com' && o.posts[0].utm_campaign === 'show-hn', o.posts);
  check(`${id}: sent is said, the field is empty, the focus is on a button`, await msg.textContent() === 'Sent. Open the email on your computer.' && await input.inputValue() === '' && /ml-go/.test(await active(page)), await active(page));
  await o.settle();
  check(`${id}: one submit is one count, by Enter too`, o.since(m).join() === `click cta:${slot}-email-submit`, o.since(m));
  for (const [what, a, words] of [
    ['429', {status: 429, body: {ok: false, error: 'Too many requests. Try again in a minute.'}}, 'Too many requests. Try again in a minute.'],
    ['503', {status: 503, body: {ok: false, error: 'Email delivery is temporarily unavailable. Use Copy link instead.'}}, 'Couldn’t send. Copy the link instead.'],
    ['no answer', {abort: true}, 'Couldn’t send. Copy the link instead.'],
  ]) {
    o.answer(a); m = o.mark();
    await input.fill('me@example.com'); await go.click();
    await page.waitForFunction(s => document.querySelector(s).textContent, `${at} .ml-msg`); await o.settle();
    check(`${id}: ${what} says "${words}"`, await msg.textContent() === words, await msg.textContent());
    check(`${id}: ${what} keeps the address, puts the focus on Copy link and raises no keyboard`, await input.inputValue() === 'me@example.com' && /ml-copy/.test(await active(page)), await active(page));
    check(`${id}: ${what} counts one try and one failure`, o.since(m).join() === `click cta:${slot}-email-submit,handoff ${slot}:send-error`, o.since(m));
  }
  // Should the Worker ever refuse an address the page let through, the field says so and the try still has its one outcome.
  o.answer({status: 400, body: {ok: false, error: 'Enter a valid email address.'}}); m = o.mark();
  await input.fill('me@example.com'); await go.click();
  await page.waitForFunction(s => document.querySelector(s).textContent, `${at} .ml-msg`); await o.settle();
  check(`${id}: a refused address is the field's to put right`, await msg.textContent() === 'Enter a valid email address.' && await input.getAttribute('aria-invalid') === 'true' && await active(page) === `ml-email-${slot}`);
  check(`${id}: a refused address counts one try and one failure`, o.since(m).join() === `click cta:${slot}-email-submit,handoff ${slot}:send-error`, o.since(m));
  check(`${id}: no address in any count`, !/example\.com|@|a\.\.b|not-an-address/.test(JSON.stringify(o.events)));
  await shot(o, `${at} .ml-box`, `state-${name}-${slot}-failed`);
  await o.ctx.close();
});

job('copy', async () => {
  for (const [name, slot] of [['iphone', 'hero'], ['iphone', 'download'], ['windows', 'hero']]) {
    const at = slot === 'hero' ? '.hero' : '#download', id = `${name} ${slot}`;
    const o = await open(name), {page} = o;
    if (await o.seen(`${at} .ml-open`)) await page.click(`${at} .ml-open`);
    check(`${id}: no share sheet, no Share button`, !await o.seen(`${at} .ml-share`));
    let m = o.mark();
    await page.click(`${at} .ml-copy`); await o.settle();
    check(`${id}: Copy link copies the counted address`, await page.evaluate(() => window.__copied) === 'https://pill.dev/?utm_source=handoff&utm_medium=link&utm_campaign=copy#download');
    check(`${id}: and says so`, await page.locator(`${at} .ml-copy`).textContent() === 'Copied' && await page.locator(`${at} .ml-msg`).textContent() === 'Paste it on your computer.');
    check(`${id}: one copy is one count`, o.since(m).join() === `copy ${slot}:download_link`, o.since(m));
    await o.ctx.close();
    const no = await open(name, {clipboard: 'denied', storage: false});
    if (await no.seen(`${at} .ml-open`)) await no.page.click(`${at} .ml-open`);
    m = no.mark();
    await no.page.click(`${at} .ml-copy`); await no.settle();
    const sel = await no.page.evaluate(s => { const u = document.querySelector(s); return [u.value, u.value.slice(u.selectionStart, u.selectionEnd), document.activeElement === u]; }, `${at} .ml-url`);
    check(`${id}: a refused clipboard shows the address, selected`, await no.seen(`${at} .ml-url`) && sel.join() === 'https://pill.dev/#download,https://pill.dev/#download,true', sel);
    check(`${id}: and counts the failure only`, no.since(m).join() === `handoff ${slot}:copy-error`, no.since(m));
    check(`${id}: blocked storage breaks nothing`, no.errors.length === 0, no.errors);
    await shot(no, `${at} .ml-box`, `state-${name}-${slot}-copy-denied`);
    await no.ctx.close();
  }
});
const COPIED = 'https://pill.dev/?utm_source=handoff&utm_medium=link&utm_campaign=copy#download', SHARED = COPIED.replace('campaign=copy', 'campaign=share');
for (const slot of ['hero', 'download']) job('share:' + slot, async () => {
  const at = slot === 'hero' ? '.hero' : '#download';
  for (const [how, more, words, clip] of [
    ['ok', [`handoff ${slot}:shared`], '', null],
    ['AbortError', [], '', null],
    ['NotAllowedError', [`copy ${slot}:download_link`], 'Paste it on your computer.', COPIED],
    ['DataError', [`copy ${slot}:download_link`], 'Paste it on your computer.', COPIED],
  ]) {
    const o = await open('iphone', {share: how}), {page} = o, m = o.mark(), id = `share ${slot} ${how}`;
    const want = [`click cta:${slot}-share-link`, ...more];
    const clipboard = () => page.evaluate(() => window.__copied || null);
    await page.click(`${at} .ml-share`); await o.settle();
    check(`${id}: counts ${want.join(', ')}`, o.since(m).join() === want.join(), o.since(m));
    check(`${id}: says ${words || 'nothing'}`, await page.locator(`${at} .ml-msg`).textContent() === words);
    check(`${id}: the sheet is given the shared link`, await page.evaluate(() => window.__shared[0].url) === SHARED);
    check(`${id}: the clipboard holds ${clip || 'nothing'}`, await clipboard() === clip, await clipboard());
    if (how === 'ok') {
      await page.click(`${at} .ml-copy`); await o.settle();
      check(`${id}: Copy link still copies, sheet or no sheet`, await page.evaluate(() => window.__shared.length) === 1 && await clipboard() === COPIED);
    }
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
  if (want === 'get') { await page.keyboard.press('Tab'); const next = await active(page); check(`${name}: Tab goes on into the download field`, /ml-in|ml-email|btn os/.test(next), next); }
  await o.ctx.close();
});

// The other Android stores stand beside the company's details at every width above a phone, the last of them ending where the download over it does. They
// take a line of their own only on a phone, under the download. The widths are those the footer changes at, and what lies between them.
job('footer-stores', async () => {
  for (const w of [1920, 1440, 1280, 1241, 1240, 1194, 1150, 1101, 1100, 1024, 834, 761, 760, 390, 360, 320]) {
    const o = await open(w > 760 ? 'windows' : 'iphone', {path: '/support/', size: [w, 900]});
    const [stores, small, get, label, names] = await o.page.evaluate(() => ['.ft-stores', '.ft-base small', '.ft-get', '#ft-stores', '.ft-stores>span+span'].map(s => { const r = document.querySelector(s).getBoundingClientRect(); return {left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height}; }));
    const near = (a, b) => Math.abs(a - b) <= 1;
    const ok = w > 760 ? near(stores.top, small.top) && stores.left - small.right >= 32 && near(stores.right, get.right) : near(stores.left, get.left) && stores.top >= get.bottom && small.top >= stores.bottom;
    check(`footer at ${w}px: the stores stand ${w > 760 ? 'beside the company, ending under the download' : 'between the download and the company'}`, ok, {stores, small, get});
    check(`footer at ${w}px: the stores' names are one line`, names.height < 50 && (w > 1240 ? near(label.top, names.top) : label.top < names.top), {label, names});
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

// A store that is out is asked for through /dl/, in the same tab, with where the visitor came from; a click and a middle-click count once. One still to
// come is no link and takes no focus. The two are level and alike in size, told apart in both themes, and the live one answers the pointer and the key.
job('stores', async () => {
  check('the App Store is out', STORES.includes('ios'), STORES);
  for (const [name, at, theme] of [['mac', '.hero', 'light'], ['mac', '#download', 'dark'], ['linux', '.hero', 'dark'], ['windows', '#download', 'light'], ['ipad', '.hero', 'dark'], ['iphone', '#download', 'light'], ['iphone-320', '#download', 'dark'], ['mac-narrow', '.hero', 'light']]) {
    const o = await open(name, {theme, path: '/?utm_source=x&utm_medium=social&utm_campaign=launch'}), {page} = o, id = `${name} ${theme} ${at}`;
    const look = () => page.evaluate(at => [...document.querySelectorAll(`${at} .dl-store`)].map(e => { const c = getComputedStyle(e), b = e.getBoundingClientRect(); return {live: e.matches('a[href]'), to: (e.getAttribute('href') || '').split('?')[0], tab: e.tabIndex, top: b.top, w: b.width, h: b.height, ground: c.backgroundColor, line: c.borderTopColor, ring: [c.outlineStyle, c.outlineWidth, c.outlineOffset].join(' '), says: e.querySelector('small').textContent, marks: e.querySelectorAll('svg,img,use').length + [e, ...e.querySelectorAll('*')].filter(x => getComputedStyle(x).backgroundImage !== 'none' || ['::before', '::after'].some(p => !['none', 'normal'].includes(getComputedStyle(x, p).content))).length}; }), at);
    const rest = await look();
    check(`${id}: two stores, level, of one size, 48px tall`, rest.length === 2 && Math.abs(rest[0].top - rest[1].top) < 0.6 && Math.abs(rest[0].w - rest[1].w) < 0.6 && rest.every(s => s.h >= 47.9), rest);
    check(`${id}: one that is out is a link, one that is not says so and takes no focus`, rest.every(s => s.live ? s.tab === 0 && s.says !== 'Coming soon' : s.tab === -1 && s.says === 'Coming soon'), rest);
    check(`${id}: neither carries a mark`, rest.every(s => s.marks === 0), rest);
    const still = rest.find(s => !s.live), its = (all, s) => all.find(e => e.to === `/dl/${s}`);
    if (still) check(`${id}: the two are told apart by more than their words`, rest.filter(s => s.live).every(live => live.ground !== still.ground && live.line !== still.line), rest);
    for (const s of STORES) {
      const link = page.locator(`${at} .dl-store[href^="/dl/${s}"]`), want = `click ${at === '.hero' ? `hero-${s}` : 'dl'}:${s}`;
      if (o.d.touch === 0) {
        await link.hover(); await page.waitForTimeout(260);
        check(`${id} ${s}: pointed at, its line comes up`, its(await look(), s).line !== its(rest, s).line);
        await page.mouse.move(0, 0); await page.waitForTimeout(260);
      }
      await page.keyboard.press('Tab'); await link.focus();
      const ring = its(await look(), s).ring;
      check(`${id} ${s}: in use it has the row's one ring`, ring === 'solid 2px 2px', ring);
      let m = o.mark(), n = o.away.length;
      const tabs = o.tabs.length;
      await page.keyboard.press('Enter'); await o.settle(); await page.waitForTimeout(80);
      const u = o.away[n] && new URL(o.away[n], 'https://pill.dev');
      check(`${id} ${s}: Enter counts once, and asks /dl/${s} once in the same tab, with the campaign`, o.since(m).join() === want && o.away.length === n + 1 && o.tabs.length === tabs && u.pathname === `/dl/${s}` && u.searchParams.get('utm_campaign') === 'launch', [o.since(m), o.away.slice(n), o.tabs]);
      m = o.mark(); await link.click({button: 'middle'}); await page.waitForTimeout(200); await o.settle();
      check(`${id} ${s}: a middle-click counts once`, o.since(m).join() === want, o.since(m));
    }
    check(`${id}: no count is a download (the Worker's alone)`, !o.events.some(e => e.event === 'download'));
    await o.ctx.close();
  }
  // Where the stores stand over "Desktop downloads", the Tab key and a screen reader meet them there; everywhere else after the two files.
  for (const name of Object.keys(DEVICES)) {
    const o = await open(name), got = await o.page.evaluate(() => [...document.querySelectorAll('#download .dl-row>*')].filter(e => e.checkVisibility()).map(e => { const b = e.getBoundingClientRect(); return {is: e.className.split(' ')[0], x: b.left, y: b.top}; }));
    check(`${name}: the row reads in the order it stands`, got.every((e, i) => !i || e.y > got[i - 1].y + 1 || (Math.abs(e.y - got[i - 1].y) <= 1 && e.x > got[i - 1].x) || (got[i - 1].is === 'btn' && e.is === 'pkg')), got);
    await o.ctx.close();
  }
  // The answer about the phone app has the same way there, counted by its own name.
  const o = await open('mac'), {page} = o;
  await page.locator('summary[data-track="faq:phones"]').click(); await o.settle();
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
    if (!await top.isVisible()) { check(`${id}: only the hero of a phone has no packages`, at === '.hero' && ['iphone', 'iphone-side', 'android'].includes(name)); continue; }
    const where = () => page.evaluate(at => Object.fromEntries(['h1', 'h2', '.os[data-os=mac]', '.os[data-os=linux]', '.dl-store', '.dl-store~.dl-store', '.field'].map(s => [s, document.querySelector(`${at} ${s}`)]).filter(([, e]) => e).map(([s, e]) => { const r = e.getBoundingClientRect(); return [s, [r.left + scrollX, r.top + scrollY]]; })), at);
    const shut = await where();
    await top.focus();
    check(`${id}: shut, with a name and no ARIA of its own`, !await o.seen(`${at} .pkg-file`) && (await top.textContent()).trim() === 'Choose Linux package' && await top.evaluate(e => !e.getAttributeNames().some(n => n.startsWith('aria-') || n === 'role')));
    let m = o.mark();
    await page.keyboard.press('Enter'); await o.settle();
    check(`${id}: Enter opens it and keeps the focus, counted once`, await o.seen(`${at} .pkg-file`) && /btn os/.test(await active(page)) && o.since(m).join() === `click cta:${slot}-linux-options`, o.since(m));
    await page.waitForTimeout(420);
    // Under the button stand the stores, where the row is more than one line, and in a hero of one column the picture. All else holds still.
    const opened = await where(), under = s => (s.includes('dl-store') && shut[s][1] > shut['.os[data-os=linux]'][1] + 10) || (s === '.field' && w <= 900);
    const held = Object.keys(shut).filter(s => !under(s));
    const moved = held.filter(s => Math.hypot(opened[s][0] - shut[s][0], opened[s][1] - shut[s][1]) > 0.5);
    check(`${id}: opening it moves nothing beside or above it`, moved.length === 0, moved.map(s => [s, shut[s], opened[s]]));
    const got = await page.evaluate(at => {
      const r = s => { const b = document.querySelector(`${at} ${s}`).getBoundingClientRect(); return [b.left, b.right, b.top, b.bottom]; }, all = [...document.querySelectorAll(`${at} .pkg a`)];
      const words = e => { const g = document.createRange(); g.selectNodeContents(e.firstChild); return new Set([...g.getClientRects()].map(b => Math.round(b.bottom / 8))).size; };
      return {row: r('.dl-row'), card: r('.pkg-panel'), button: r('.pkg>summary'), store: r('.dl-store'), cols: [...document.querySelectorAll(`${at} .pkg-arch`)].map(e => { const b = e.getBoundingClientRect(); return [b.left, b.right, b.top, b.bottom]; }),
        tight: [...document.querySelectorAll(`${at} .dl-row :is(.os,.dl-store)`)].filter(e => { const b = e.getBoundingClientRect(), k = [...e.children].map(c => c.getBoundingClientRect()), g = document.createRange(); g.selectNodeContents(e); const i = g.getBoundingClientRect(); return Math.min(i.left, ...k.map(c => c.left)) - b.left < 11.5 || b.right - Math.max(i.right, ...k.map(c => c.right)) < 11.5; }).map(e => e.textContent.trim().replace(/\s+/g, ' ')),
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
// Someone whose Pill already runs opens the page on their phone for the phone app: its store is on the first screen, under the way to a computer and
// before the film, with no menu to open and no address to give. A tap asks for it once, by the name the row's link has everywhere else.
for (const name of ['iphone', 'android', 'iphone-320']) for (const share of [undefined, 'ok']) for (const theme of ['light', 'dark']) job(`own-store:${name}:${share}:${theme}`, async () => {
  const store = own(name);
  if (!store) return;
  const o = await open(name, {share, theme, path: '/?utm_source=x&utm_medium=social&utm_campaign=launch'}), {page} = o, id = `${name} ${theme}, ${share ? 'share sheet' : 'no share sheet'}`;
  const got = await page.evaluate(() => {
    const r = s => { const b = document.querySelector(s).getBoundingClientRect(); return {top: b.top, bottom: b.bottom, left: b.left, right: b.right}; }, link = document.querySelector('.hero-app a'), b = link.getBoundingClientRect();
    return {y: scrollY, h: innerHeight, link: r('.hero-app a'), copy: r('.hero .ml-copy'), go: r('.hero .ml-go'), film: r('.hero .try'), ask: document.querySelector('.hero-app>span').textContent, name: link.getAttribute('aria-label'), words: link.innerText.replace(/\s+/g, ' ').trim(),
      hit: [[.5, .5], [.1, .5], [.9, .5], [.5, .06], [.5, .94]].every(([x, y]) => b.bottom > innerHeight || link.contains(document.elementFromPoint(b.left + b.width * x, b.top + b.height * y)))};
  });
  check(`${id}: its store stands under the box and over the film`, got.link.top >= got.copy.bottom + 12 && got.link.bottom <= got.film.top + 0.6 && got.ask === 'Already running Pill?', got);
  // 664px is what Safari shows of an 844px iPhone with both its bars out. The narrowest phone shows it after one short scroll.
  if (name !== 'iphone-320') check(`${id}: all of it is on the first screen, Safari's bars out or not`, got.y === 0 && got.link.top >= 0 && got.link.bottom <= Math.min(got.h, 664) + 0.5, got);
  check(`${id}: the way to a computer comes first and is the filled one`, got.go.bottom < got.link.top && await page.evaluate(() => getComputedStyle(document.querySelector('.hero-app a')).backgroundColor === 'rgba(0, 0, 0, 0)'), got);
  check(`${id}: nothing lies over it, and its name has the words it shows`, got.hit && got.words.split(' ').every(w => got.name.includes(w)), got);
  // The Tab key goes from the box to the store to the film.
  await page.locator(share ? '.hero .ml-share' : '.hero .ml-copy').focus();
  if (ENGINE === 'chromium') {
    await page.keyboard.press('Tab'); const at = await active(page);
    await page.keyboard.press('Tab');
    check(`${id}: Tab meets it between the box and the film`, at === `hero-${store}` && await active(page) === 'try', [at, await active(page)]);
  }
  const m = o.mark(), n = o.away.length;
  await page.locator('.hero-app a').tap(); await o.settle(); await page.waitForTimeout(80);
  const u = o.away[n] && new URL(o.away[n], 'https://pill.dev');
  check(`${id}: a tap counts once as hero-${store}:${store}, and asks /dl/${store} once in the same tab, with the campaign`, o.since(m).join() === `click hero-${store}:${store}` && o.away.length === n + 1 && !o.tabs.length && u.pathname === `/dl/${store}` && u.searchParams.get('utm_campaign') === 'launch', [o.since(m), o.away.slice(n), o.tabs]);
  check(`${id}: no email was asked of anyone, and no script error`, o.posts.length === 0 && o.errors.length === 0, o.errors);
  await page.screenshot({path: join(OUT, `own-store-${name}-${theme}-${share ? 'share' : 'plain'}.png`)});
  await o.ctx.close();
});
// Where the device is not known the width decides, so the download field's order follows the window both ways, and the focus stays where it is. A
// phone is known, and keeps its order on its side.
const reads = page => page.evaluate(() => [...document.querySelectorAll('#download .dl-row>*')].filter(e => e.checkVisibility()).map(e => { const b = e.getBoundingClientRect(); return {is: e.matches('.dl-files') ? 'name' : e.dataset.os || (e.matches('.pkg') ? 'linux' : e.querySelector('b').textContent), x: b.left, y: b.top}; }));
const WIDE = 'mac,linux,App Store,Google Play', NARROW = 'App Store,Google Play,name,mac,linux';
for (const [name, held, sizes] of [['unknown', '', [840, 390, 840]], ['unknown-narrow', '', [390, 840, 390]], ['unknown-narrow', 'a.dl-store', [390, 840, 390, 840]], ['unknown-narrow', '.os[data-os=mac]', [390, 840, 390]], ['unknown-narrow', '.pkg>summary', [599, 600, 599]], ['iphone', 'a.dl-store', [390, 844, 390]], ['linux', '.os[data-os=mac]', [840, 390, 840]]]) job(`resized:${name}:${held}`, async () => {
  const o = await open(name, {size: [sizes[0], 844]}), {page} = o;
  if (held) await page.evaluate(s => { const e = document.querySelector('#download ' + s); e.focus({preventScroll: true}); window.__blurs = 0; e.addEventListener('blur', () => window.__blurs++); }, held);
  for (const w of sizes) {
    await page.setViewportSize({width: w, height: 844}); await page.waitForTimeout(120);
    const got = await reads(page), id = `${name}, ${held || 'nothing'} in focus, ${sizes.join(' to ')}: at ${w}px`;
    const want = name === 'iphone' || (name !== 'linux' && w < 600) ? NARROW : WIDE;
    check(`${id} the row reads in the order it stands`, got.map(e => e.is).join() === want && got.every((e, i) => !i || e.y > got[i - 1].y + 1 || e.x > got[i - 1].x || (got[i - 1].is === 'mac' && e.is === 'linux')), got);
    if (held) check(`${id} the focus has not moved`, await page.evaluate(s => document.activeElement === document.querySelector('#download ' + s) && window.__blurs === 0, held), await active(page));
  }
  check(`${name} resized: no script error`, o.errors.length === 0, o.errors);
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

// 5. No script: both files with neither filled, the address to type, and no box that could not work, in both places and at every width.
job('no-js', async () => {
  for (const name of ['iphone', 'iphone-320', 'ipad', 'ipad-side', 'windows', 'chromebook', 'mac', 'linux']) {
    const o = await open(name, {js: false});
    for (const at of ['.hero', '#download']) {
      const id = `${name} (${o.d.size[0]}px), no script, ${at}`;
      check(`${id}: both files, no box`, await o.seen(`${at} .os[data-os=mac]`) && await o.seen(`${at} .os[data-os=linux]`) && !await o.seen(`${at} .ml-box`));
      check(`${id}: neither file is filled`, await o.page.locator(`${at} .os.dose`).count() === 0);
      // The Linux packages open without script too, and each is a plain link to its file.
      check(`${id}: the Linux packages are shut, behind their button`, !await o.seen(`${at} .pkg-file`));
      await o.page.locator(`${at} .pkg>summary`).focus(); await o.page.keyboard.press('Enter');
      const files = await o.page.locator(`${at} .pkg-file:visible`).evaluateAll(els => els.map(e => e.getAttribute('href')).join()).catch(() => null);
      const plainly = files ?? (await Promise.all((await o.page.locator(`${at} .pkg-file:visible`).all()).map(e => e.getAttribute('href')))).join();
      check(`${id}: Enter opens them, all six by their plain address`, plainly === PACKAGES.map(p => `/dl/${p}`).join(), plainly);
      const stores = await Promise.all((await o.page.locator(`${at} a.dl-store:visible`).all()).map(e => e.getAttribute('href')));
      check(`${id}: a store that is out is there too, by its plain address`, stores.join() === STORES.map(s => `/dl/${s}`).join(), stores);
      if (at === '.hero') check(`${id}: and no line stands for it under the row`, !await o.seen('.hero-app'));
      if (at === '.hero' && name === 'linux') { const n = o.away.length; await o.page.click('#hero-linux-arm64-rpm'); await o.page.waitForTimeout(150); check(`${id}: a file is asked for by its plain address`, o.away.slice(n).join() === '/dl/linux-arm64-rpm', o.away); }
      await o.page.locator(`${at} .pkg>summary`).focus(); await o.page.keyboard.press('Enter');
      const plain = o.page.locator(`${at} .ml-plain`), box = await plain.boundingBox();
      check(`${id}: the address to type is there and fits`, await plain.isVisible() && /pill\.dev\/#download/.test(await plain.textContent()) && box.x >= 0 && box.x + box.width <= o.d.size[0], box);
      const row = await o.page.locator(`${at} .dl-row`).boundingBox(), gap = Math.round(box.y - row.y - row.height);
      check(`${id}: it stands clear under the files`, gap >= 14 && gap <= 32, gap);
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

// A phone that gets top.js but not the page's own script, or one whose script stops half way: both files stay in both places, and no form that
// could not work is ever shown. Without top.js the box still works by itself.
job('guard', async () => {
  const files = async (o, id) => {
    for (const at of ['.hero', '#download']) {
      check(`${id}, ${at}: both files, neither filled`, await o.seen(`${at} .os[data-os=mac]`) && await o.seen(`${at} .os[data-os=linux]`) && await o.page.locator(`${at} .os.dose`).count() === 0);
      check(`${id}, ${at}: nothing of the box is drawn`, await o.page.evaluate(w => [...document.querySelectorAll(`${w} .ml-box,${w} .ml-box *`)].every(e => e.getClientRects().length === 0), at));
    }
    check(`${id}: its store stays in the row`, !await o.seen('.hero-app') && await o.page.locator('.hero .dl-row a.dl-store:visible').count() === STORES.length);
    check(`${id}: no "Desktop downloads" over the only files there are`, !await o.seen('.dl-files'));
    check(`${id}: the page fits`, await o.page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
    for (const at of ['.hero', '#download']) { const n = o.away.length; await o.page.click(`${at} .os[data-os=mac]`); await o.settle(); check(`${id}, ${at}: the file still downloads`, o.away.slice(n).some(u => u.startsWith('/dl/mac')), o.away); }
  };
  for (const name of ['iphone', 'iphone-320', 'android', 'unknown-narrow', 'windows-narrow', 'ipad']) {
    const o = await open(name, {without: '/assets/site.js'}), id = `${name}, only site.js missing`;
    check(`${id}: top.js ran`, await o.page.evaluate(() => document.documentElement.classList.contains('ready')) && (o.d.size[0] > 760 || await o.seen('#menu')));
    await files(o, id);
    await o.ctx.close();
  }
  const half = await open('iphone', {share: 'throws'});
  check('iphone, send-link.js stops half way: it did stop', half.errors.some(e => /stopped half way/.test(e)), half.errors);
  await files(half, 'iphone, send-link.js stops half way');
  await half.ctx.close();
  const bare = await open('iphone', {without: '/assets/top.js'});
  for (const at of ['.hero', '#download']) {
    check(`iphone, only top.js missing, ${at}: the box is there`, await bare.seen(`${at} .ml-in`));
    await bare.page.click(`${at} .ml-copy`); await bare.settle();
    check(`iphone, only top.js missing, ${at}: and it works`, await bare.page.locator(`${at} .ml-msg`).textContent() === 'Paste it on your computer.');
  }
  await bare.ctx.close();
});

// The box opens with a move, unless motion is not wanted.
job('motion', async () => {
  for (const [motion, want] of [['no-preference', 'enter'], ['reduce', 'none']]) {
    const o = await open('ipad', {motion});
    await o.page.click('.hero .ml-open');
    const got = await o.page.evaluate(() => getComputedStyle(document.querySelector('.hero .ml-panel')).animationName);
    check(`motion ${motion}: the panel's animation is ${want}`, got === want, got);
    await o.page.waitForTimeout(420);
    check(`motion ${motion}: and it is there`, await o.page.evaluate(() => getComputedStyle(document.querySelector('.hero .ml-panel')).opacity) === '1');
    // Shut again, its fields are out of the Tab order.
    await o.page.click('.hero .ml-open');
    await o.page.click('.hero .pkg>summary');
    const card = await o.page.evaluate(() => { const c = s => getComputedStyle(document.querySelector('.hero ' + s)); return [c('.pkg-panel').animationName, c('.pkg-chev').transitionDuration].join(); });
    check(`motion ${motion}: the Linux packages open the same way`, card === (motion === 'reduce' ? 'none,0s' : 'enter,0.28s'), card);
    await o.page.waitForTimeout(500);
    // Shut with a move or without one, they end as they began: no room taken, and no file to tab to.
    const tall = () => o.page.evaluate(() => document.querySelector('.hero .pkg').getBoundingClientRect().height - document.querySelector('.hero .pkg>summary').getBoundingClientRect().height);
    const full = await tall();
    await o.page.click('.hero .pkg>summary'); await o.page.waitForTimeout(600);
    check(`motion ${motion}: and shut again`, full > 200 && Math.abs(await tall()) < 0.6 && !await o.seen('.hero .pkg-file'), [full, await tall()]);
    check(`motion ${motion}: shut, it leaves nothing to tab to`, !await o.seen('.hero .ml-in') && await o.page.getAttribute('.hero .ml-open', 'aria-expanded') === 'false');
    await o.ctx.close();
  }
});

// 6. axe on what this test covers, open and shut, in both themes.
for (const theme of ['dark', 'light']) job('axe:' + theme, async () => {
  for (const name of ['iphone', 'ipad', 'mac']) {
    const o = await open(name, {theme, share: 'ok'});
    for (const b of await o.page.locator('.ml-open:visible, .pkg>summary:visible').all()) await b.click();
    await o.page.waitForTimeout(80);
    await o.page.evaluate(AXE);
    const bad = await o.page.evaluate(async () => (await window.axe.run({include: [['.intro'], ['#download'], ['.foot'], ['.top']]}, {runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']})).violations.map(v => v.id + ': ' + v.nodes.map(n => n.target.join(' ')).join(', ')));
    check(`axe ${theme} ${name}`, bad.length === 0, bad);
    await o.ctx.close();
  }
});

// 7. Pictures, for a person to look at.
for (const theme of ['dark', 'light']) for (const [name, size] of [['iphone'], ['iphone-320'], ['ipad'], ['windows'], ['mac'], ['iphone-side']]) job(`shots:${name}:${theme}`, async () => {
  const o = await open(name, {theme, size, share: /iphone|ipad/.test(name) ? 'ok' : undefined, scale: /iphone/.test(name) ? 2 : 1}), {page} = o;
  await page.waitForTimeout(500);
  await page.screenshot({path: join(OUT, `${name}-${theme}-first.png`)});
  await shot(o, '#download', `${name}-${theme}-download`);
  await shot(o, '.foot', `${name}-${theme}-footer`);
  if (await o.seen('.hero .ml-open')) {
    await page.click('.hero .ml-open'); await page.click('#download .ml-open'); await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(80);
    await page.screenshot({path: join(OUT, `${name}-${theme}-first-open.png`)});
    await shot(o, '#download', `${name}-${theme}-download-open`);
  }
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
  // A phone with script has the link box in the row's place, so its hero shows the packages only without one.
  const h = await open(name, {theme, size, scale: size[0] < 600 ? 2 : 1, js: size[0] >= 600});
  await h.page.locator('.hero .pkg>summary').focus(); await h.page.keyboard.press('Enter'); await h.page.waitForTimeout(700);
  await h.page.evaluate(() => 0).catch(() => {});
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
console.log(`${ENGINE}: ${passed} passed, ${failures.length} failed; pictures in ${OUT}`);
process.exit(failures.length ? 1 : 0);
