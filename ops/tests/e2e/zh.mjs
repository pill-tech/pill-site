// Browser test of /zh/ and /zh-tw/, read from public/ as if at https://pill.dev, with the policy of its _headers. No request leaves the machine.
//   look   each page at the sizes and in the themes it ships in: axe-core, nothing wider than the window, no word of a heading cut in two, the
//          first step in the first window, each picture's own theme loaded and no other, large enough to read, nothing past the outline of its
//          button; a picture of each in OUT
//   act    what each device is offered first, and what every press there does and counts: files, packages, commands, copy, share, a refused
//          clipboard, no script, the bar's menu and theme, and the way from one script to the other
// Run in a disposable sandbox or CI VM (it downloads a browser), not on a workstation. It needs a Chinese face: apt-get install fonts-noto-cjk
//   npm i --no-save --prefix /tmp/e2e playwright@1.66.1 axe-core@4.14.1 && /tmp/e2e/node_modules/.bin/playwright install chromium
//   NODE_MODULES=/tmp/e2e/node_modules OUT=/tmp/zh node ops/tests/e2e/zh.mjs [look] [act]
// BROWSER=firefox or webkit (installed the same way) runs `look` in that engine.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {existsSync, mkdirSync, readFileSync, statSync, writeFileSync} from 'node:fs';
import {availableParallelism, tmpdir} from 'node:os';
import {dirname, extname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..'), pub = join(root, 'public');
const require = createRequire(join(resolve(process.env.NODE_MODULES || join(root, 'node_modules')), 'x.js'));
const playwright = require('playwright'), engine = process.env.BROWSER || 'chromium', AXE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const OUT = resolve(process.env.OUT || join(tmpdir(), 'pill-zh'));
mkdirSync(OUT, {recursive: true});
const parts = process.argv.slice(2).length ? process.argv.slice(2) : engine === 'chromium' ? ['look', 'act'] : ['look'];
const PAGES = ['zh-cn', 'zh-tw'].map(f => JSON.parse(readFileSync(join(root, `src/landing/locales/${f}.json`), 'utf8')));
const words = s => s.replace(/<[^>]+>/g, '').replaceAll('|', '');

const TYPES = {'.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json'};
const CSP = /^\s*Content-Security-Policy:\s*(.*)$/m.exec(readFileSync(join(pub, '_headers'), 'utf8'))[1];
const SITE = 'https://pill.dev';

// What a browser says it is on each device. `touch` is maxTouchPoints.
const UA = (os, tail = 'Chrome/143.0.0.0 Safari/537.36') => `Mozilla/5.0 (${os}) AppleWebKit/537.36 (KHTML, like Gecko) ${tail}`;
const DEVICES = {
  mac: {ua: UA('Macintosh; Intel Mac OS X 10_15_7'), platform: 'MacIntel', touch: 0, os: 'mac', w: 1440, h: 900},
  linux: {ua: UA('X11; Linux x86_64'), platform: 'Linux x86_64', touch: 0, os: 'linux', w: 1440, h: 900},
  android: {ua: UA('Linux; Android 15; Pixel 9', 'Chrome/143.0.0.0 Mobile Safari/537.36'), platform: 'Linux armv81', touch: 5, os: 'android', w: 390, h: 844},
  iphone: {ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1', platform: 'iPhone', touch: 5, os: 'ios', w: 390, h: 844},
  ipad: {ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15', platform: 'MacIntel', touch: 5, os: 'ios', w: 834, h: 1194},
  windows: {ua: UA('Windows NT 10.0; Win64; x64'), platform: 'Win32', touch: 0, os: 'away', w: 1440, h: 900},
  chromebook: {ua: UA('X11; CrOS x86_64 14541.0.0'), platform: 'Linux x86_64', touch: 0, os: 'away', w: 1280, h: 800},
  'android-tablet-desktop-site': {ua: UA('X11; Linux x86_64'), platform: 'Linux aarch64', touch: 5, os: 'away', w: 1000, h: 1400},
  harmony: {ua: UA('Phone; OpenHarmony 5.0', 'Chrome/132.0.0.0 Safari/537.36 ArkWeb/6.0 Mobile'), platform: 'Linux aarch64', touch: 5, os: 'away', w: 390, h: 844},
  unknown: {ua: 'Something/1.0', platform: '', touch: 0, os: 'away', w: 1280, h: 800},
};

const browser = await playwright[engine].launch();
const failures = [];
let passed = 0;
// Each check has a browser context of its own, so several run at once.
const queue = [];
const check = (...args) => { queue.push(() => one(...args)); };
const one = async (name, {device = 'mac', share, clipboard = 'works', broken, ...options}, run) => {
  const d = DEVICES[device], context = await browser.newContext({viewport: {width: d.w, height: d.h}, userAgent: d.ua, reducedMotion: 'reduce', ...options}), page = await context.newPage(), events = [], errors = [], asked = [];
  await context.route('**/*', r => {
    const url = new URL(r.request().url());
    if (url.origin !== SITE) { errors.push(`asks for ${url.href}`); return r.abort(); }
    if (url.pathname === '/a/e') { events.push(JSON.parse(r.request().postData() || '{}')); return r.fulfill({status: 204}); }
    asked.push(url.pathname + url.search);
    if (url.pathname.startsWith('/dl/')) return r.fulfill({status: 204});
    let file = join(pub, decodeURIComponent(url.pathname));
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file)) return r.fulfill({status: 404, body: 'not found'});
    return r.fulfill({status: 200, headers: {'content-type': TYPES[extname(file)] || 'application/octet-stream', 'content-security-policy': CSP}, body: readFileSync(file)});
  });
  // analytics.js counts nothing for a browser that says it is automated. Without a beacon it falls back to fetch, whose body can be read here.
  await context.addInitScript(({platform, touch, share, clipboard}) => {
    const set = (k, v) => Object.defineProperty(Navigator.prototype, k, {get: () => v, configurable: true});
    set('webdriver', false); set('platform', platform); set('maxTouchPoints', touch); set('userAgentData', undefined);
    Navigator.prototype.sendBeacon = () => false;
    window.copied = []; window.shared = [];
    set('clipboard', {writeText: async t => { if (clipboard !== 'works') throw new Error('refused'); window.copied.push(t); }});
    if (clipboard !== 'works') document.execCommand = () => false;
    if (share) Navigator.prototype.share = async o => { window.shared.push(o); if (share === 'closed') throw new DOMException('closed', 'AbortError'); };
    else delete Navigator.prototype.share;
  }, {platform: d.platform, touch: d.touch, share, clipboard});
  page.on('console', m => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', e => errors.push(String(e)));
  try { await run(page, {events, asked}); assert.deepEqual(errors, broken ? ['Failed to load resource: net::ERR_FAILED'] : []); passed++; } catch (e) { failures.push(name); console.log(`FAIL ${name}: ${String(e.message).split('\n').slice(0, 8).join(' / ')}`); }
  await context.close();
};
const open = async (p, t, hash = '') => { const r = await p.goto(SITE + t.path + hash, {waitUntil: 'networkidle'}); assert.equal(r.status(), 200); await p.evaluate(() => document.fonts.ready); };

const LOOK = [['desktop', 1440, 900, 'mac'], ['laptop', 1280, 800, 'mac'], ['laptop-linux', 1280, 720, 'linux'], ['between', 1200, 800, 'linux'], ['half-window', 1000, 800, 'mac'], ['windows', 1440, 900, 'windows'], ['tablet', 834, 1194, 'ipad'], ['small-tablet', 768, 1024, 'ipad'], ['zoomed', 720, 450, 'linux'], ['phone', 390, 844, 'iphone'], ['android', 390, 844, 'android'], ['small-phone', 360, 740, 'iphone'], ['small-android', 360, 740, 'android'], ['smallest', 320, 640, 'android']];
async function look() {
  for (const t of PAGES) for (const [size, width, height, device] of LOOK) for (const colorScheme of ['light', 'dark']) {
    const name = `${t.path.replaceAll('/', '')}-${size}-${colorScheme}`;
    check(name, {device, viewport: {width, height}, colorScheme}, async (p, {asked}) => {
      await open(p, t);
      // A lazy picture is fetched as it comes near: it is decoded once it is there, since Firefox and WebKit refuse to before.
      const shown = await p.locator('.shot').locator('visible=true').evaluateAll(async l => { for (const e of l) { e.scrollIntoView(); for (let i = 0; i < 400 && !(e.complete && e.naturalWidth); i++) await new Promise(r => setTimeout(r, 25)); await e.decode(); } scrollTo(0, 0); return l.map(e => [e.currentSrc, e.naturalWidth, e.naturalHeight]); });
      // A phone has its own screen and the narrow Diff, and the whole desktop only on request.
      const want = width > 760 ? [[t.media.desktop, 2880, 1800], [t.media.mobile, 780, 1688], [t.media.diff, 888, 800], [t.media.ask, 888, 800]] : [[t.media.mobile, 780, 1688], [`${t.media.diff}-narrow`, 668, 324], [t.media.ask, 888, 800]];
      assert.deepEqual(shown, want.map(([b, ...px]) => [`${SITE}${b}-${colorScheme}.webp`, ...px]));
      assert.equal(asked.filter(a => /\.webp/.test(a)).length, want.length, 'a picture that is not shown is fetched too');
      const got = await p.evaluate(() => {
        const D = document.documentElement, shown = e => e.getClientRects().length > 0, box = e => e.getBoundingClientRect();
        // The filled button of the hero: the first thing to do.
        const first = [...document.querySelectorAll('.hero .btn')].filter(e => shown(e) && getComputedStyle(e).backgroundColor === 'rgb(255, 64, 25)');
        return {
          over: D.scrollWidth - D.clientWidth,
          past: [...document.querySelectorAll('main *, header *, footer *')].filter(e => shown(e) && !e.closest('svg,.vh,.say') && (box(e).right > innerWidth + 1 || box(e).left < -1)).map(e => e.className || e.tagName).slice(0, 5),
          cut: [...document.querySelectorAll('.ph')].filter(e => e.getClientRects().length && e.offsetHeight > parseFloat(getComputedStyle(e).lineHeight) * 1.5).map(e => e.textContent),
          lines: [...document.querySelectorAll('h1,h2')].map(h => [h.textContent, Math.round(box(h).height / parseFloat(getComputedStyle(h).lineHeight))]),
          first: first.map(e => ({text: e.textContent.trim(), bottom: Math.round(box(e).bottom), height: Math.round(box(e).height)})),
          shots: [...document.querySelectorAll('.shot')].filter(e => e.checkVisibility()).map(e => [Math.round(box(e).width), Math.round(box(e).height)]),
          // How large each picture is beside the app itself: 1 is the size the app has on the screen.
          scale: [...document.querySelectorAll('.shot')].filter(e => e.checkVisibility()).map(e => (box(e).width - 2 * parseFloat(getComputedStyle(e).paddingLeft)) / (e.naturalWidth / 2)),
          spills: [...document.querySelectorAll('.btn,.pkg-file,.get,.cmd-copy')].filter(shown).filter(e => { const r = document.createRange(); r.selectNodeContents(e); const c = r.getBoundingClientRect(), b = box(e); return c.left < b.left + 9 || c.right > b.right - 9; }).map(e => e.textContent.trim()),
          small: [...document.querySelectorAll('a,button,summary')].filter(e => shown(e) && !e.closest('dd') && !e.closest('.foot') && !e.matches('.skip') && box(e).height < 43.5).map(e => `${e.textContent.trim()} ${Math.round(box(e).height)}`),
          background: getComputedStyle(document.body).backgroundColor,
          // The parts for a phone stand on one line where they stand side by side.
          heads: ['#ios', '#android'].map(s => document.querySelector(s)).map(e => [Math.round(box(e).left), Math.round(box(e).top)]),
          // A clause that takes two lines does not leave its last characters alone on the second.
          stubs: [...document.querySelectorAll('.cl')].filter(e => shown(e) && e.checkVisibility()).filter(e => {
            const r = document.createRange(), rows = []; r.selectNodeContents(e);
            // Code and text on one line differ in height, not in their middle by much.
            for (const q of [...r.getClientRects()].map(q => ({mid: (q.top + q.bottom) / 2, left: q.left, right: q.right})).sort((a, b) => a.mid - b.mid)) { const at = rows.at(-1); if (at && q.mid - at.mid < 10) { at.left = Math.min(at.left, q.left); at.right = Math.max(at.right, q.right); } else rows.push(q); }
            return rows.length > 1 && rows.at(-1).right - rows.at(-1).left < 56;
          }).map(e => e.textContent),
          // Nor is it broken between two Chinese characters: each pair of them stands on one line.
          torn: [...document.querySelectorAll('.cl')].filter(e => shown(e) && e.checkVisibility()).flatMap(e => {
            const r = document.createRange(), walk = document.createTreeWalker(e, NodeFilter.SHOW_TEXT), torn = [];
            for (let n; (n = walk.nextNode());) for (let i = 1; i < n.length; i++) if (/^[\u4e00-\u9fff]{2}$/.test(n.data.slice(i - 1, i + 1))) { const at = k => { r.setStart(n, k); r.setEnd(n, k + 1); return r.getBoundingClientRect().top; }; if (Math.abs(at(i) - at(i - 1)) > 6) torn.push(`${n.data.slice(0, i)} / ${n.data.slice(i)}`); }
            return torn;
          }),
          others: Object.fromEntries([...document.querySelectorAll('.others')].filter(shown).map(e => [e.querySelector('p').id, [...e.querySelectorAll('a')].map(a => Math.round(box(a).top))])),
          // What stands on the middle of the page, and the two commands with the links under them.
          middle: ['.act', '.dl-head .facts', '.dl-cli', '#android', '.privacy dl', '.foot nav', '.ft-stores'].map(s => Math.round(box(document.querySelector(s)).left)),
          level: ['.cmd', ':scope > .link'].map(s => ['.dl-app', '.dl-cli'].map(c => Math.round(box(document.querySelector(c).querySelector(s)).top))),
          lead: Math.round(box(document.querySelector('.dl-lead')).bottom), leadRight: Math.round(box(document.querySelector('.dl-lead')).right),
          // The trademark notice is one long paragraph of English: the most characters on a line of it.
          notice: (() => { const e = document.querySelector('.ft-marks'), r = document.createRange(), t = e.firstChild, n = new Map(); for (let i = 0; i < t.length; i++) { r.setStart(t, i); r.setEnd(t, i + 1); const y = Math.round(r.getBoundingClientRect().top); n.set(y, (n.get(y) || 0) + 1); } return Math.max(...n.values()); })(),
          // Each badge as it was supplied, and what is drawn nearest to it: nothing comes within a quarter of its height. What a closed <details> holds has a box, and is not drawn.
          badges: [...document.querySelectorAll('.dl-store img')].filter(shown).map(e => {
            const b = box(e), near = [...document.querySelectorAll('main .ask, main .note, main .dl-pair, main .others, main h3, main .btn, main .dl-store img')].filter(o => o !== e && shown(o) && o.checkVisibility()).map(o => { const r = box(o); return Math.hypot(Math.max(0, b.left - r.right, r.left - b.right), Math.max(0, b.top - r.bottom, r.top - b.bottom)); });
            return {src: new URL(e.currentSrc).pathname, hero: !!e.closest('.hero'), ratio: b.width / b.height, height: b.height, bottom: Math.round(b.bottom), clear: Math.min(...near) / b.height, drawn: e.complete && e.naturalWidth > 0};
          }),
        };
      });
      await p.screenshot({path: join(OUT, name + '.png')});
      // The whole page, as a visitor gets it after a change of the window: every picture is drawn in it, and none is its empty frame.
      const whole = await p.screenshot({path: join(OUT, name + '-full.png'), fullPage: true});
      const empty = await p.locator('.shot').locator('visible=true').evaluateAll(async (l, png) => {
        const page = await createImageBitmap(new Blob([Uint8Array.from(atob(png), c => c.charCodeAt(0))])), pen = Object.assign(document.createElement('canvas'), {width: 60, height: 60}).getContext('2d', {willReadFrequently: true});
        return l.filter(e => {
          const r = e.getBoundingClientRect();
          pen.drawImage(page, r.left + 14, r.top + scrollY + 14, r.width - 28, r.height - 28, 0, 0, 60, 60);
          const reds = pen.getImageData(0, 0, 60, 60).data.filter((_, i) => i % 4 === 0);
          return Math.max(...reds) - Math.min(...reds) < 12;
        }).map(e => e.currentSrc);
      }, whole.toString('base64'));
      assert.deepEqual(empty, [], 'an empty frame where a picture is');
      console.log(name, JSON.stringify({first: got.first, shots: got.shots, scale: got.scale.map(n => +n.toFixed(2))}));
      assert.ok(got.over <= 0, `${got.over}px wider than the window`);
      assert.deepEqual(got.past, [], 'leaves the window');
      assert.deepEqual(got.cut, [], 'a heading breaks inside a phrase');
      if (width >= 360) assert.deepEqual([got.stubs, got.torn], [[], []], 'a clause ends in a character or two, or breaks inside a word');
      for (const [h, n] of got.lines) assert.ok(n <= 2, `${h}: ${n} lines`);
      assert.ok(got.notice <= 80, `the notice has ${got.notice} characters on a line`);
      assert.equal(got.first.length, 1, 'the hero has one filled button');
      // On a phone or a tablet the first step is its own store, and the link to a computer comes right after it: both in the first window, from 360 by 740.
      const phone = {iphone: 'app-store', ipad: 'app-store', android: 'google-play'}[device], step = phone ? got.badges[0].bottom : got.first[0].bottom;
      assert.ok(step <= height, `the first step ends at ${step} of ${height}`);
      if (phone && height >= 740) assert.ok(got.first[0].bottom <= height - 8, `the link to a computer ends at ${got.first[0].bottom} of ${height}`);
      if (got.heads[0][0] !== got.heads[1][0]) assert.equal(got.heads[0][1], got.heads[1][1], 'the headings of the two apps');
      const APPLE = '/assets/badge-app-store.svg', GOOGLE = '/assets/badge-google-play.svg';
      assert.deepEqual(got.badges.map(b => [b.src, b.hero]), phone ? [[`/assets/badge-${phone}.svg`, true], [APPLE, false], [GOOGLE, false]] : [[APPLE, true], [GOOGLE, true], [APPLE, false], [GOOGLE, false]], 'the badges');
      for (const b of got.badges) assert.ok(b.drawn && b.height >= 40 && Math.abs(b.ratio - (b.src === APPLE ? 119.664 / 40 : 238.96 / 70.87)) < .03 && b.clear >= .245, `a badge is not as it was supplied: ${JSON.stringify(b)}`);
      assert.deepEqual(got.small, [], 'under 44px tall');
      if (width > 999) assert.equal(new Set(got.middle).size, 1, `what stands on the middle of the page is at ${got.middle}`);
      if (width > 1279 && device === 'mac') for (const [app, cli] of got.level) assert.ok(Math.abs(app - cli) <= 1, `the two commands and their links: ${JSON.stringify(got.level)}`);
      // The two other Android stores stand on one line, but on the very smallest phones.
      if (width >= 360) for (const [slot, tops] of Object.entries(got.others)) assert.equal(new Set(tops).size, 1, `the other stores (${slot}) stand at ${tops}`);
      // What both apps need first is said before either of them.
      assert.ok(got.lead <= got.heads[0][1] || got.leadRight <= got.heads[0][0], 'the lead of the two apps');
      assert.equal(got.background, colorScheme === 'dark' ? 'rgb(18, 19, 17)' : 'rgb(244, 244, 241)');
      assert.deepEqual(got.spills, [], 'runs past the outline of its button');
      if (width > 999) assert.ok(Math.abs(got.shots[0][1] - got.shots[1][1]) <= 2, `the two screens are ${got.shots[0][1]} and ${got.shots[1][1]} tall`);
      // The change from .2f to .4f and the two answers are read without zooming. The least each may be shown at, 1 being the app's own size:
      // the phone's screen (from 1000 across it stands beside the desktop's instead), the request, and the Diff, whose code is 12px there.
      const [screen, request] = {320: [.69, .61], 360: [.78, .69]}[width] ?? [.78, .74], [m, diff, ask] = got.scale.slice(-3);
      if (width < 1000) assert.ok(m >= screen, `the phone’s screen is at ${m.toFixed(2)}`);
      assert.ok(ask >= request, `the request is at ${ask.toFixed(2)}`);
      assert.ok(diff * 12 >= 9.6, `the Diff’s code is ${(diff * 12).toFixed(1)}px`);
      assert.ok(Math.max(...got.scale) <= 1.34, 'a picture is larger than its pixels');
      assert.deepEqual(await p.locator('.beat h3').evaluateAll(l => l.map(e => getComputedStyle(e, '::before').content)), ['"01"', '"02"', '"03"']);
      await p.evaluate(AXE);
      const bad = await p.evaluate(async () => (await axe.run(document, {runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']})).violations.map(v => `${v.id}: ${v.nodes.slice(0, 3).map(n => n.target.join(' ')).join(', ')}`));
      assert.deepEqual(bad, []);
    });
  }
}

const PACKAGES = ['x64', 'arm64'].flatMap(c => ['deb', 'rpm', 'appimage'].map(f => `/dl/linux-${c}-${f}`));
async function act() {
  for (const t of PAGES) {
    const at = n => `${t.path} ${n}`, seen = (p, s) => p.locator(s).locator('visible=true');
    for (const [device, d] of Object.entries(DEVICES)) check(at(`${device}: its own first step`), {device}, async p => {
      await open(p, t);
      assert.equal(await p.evaluate(() => [...document.documentElement.classList].find(c => c.startsWith('os-'))), 'os-' + d.os);
      const filled = await p.evaluate(() => [...document.querySelectorAll('.hero .btn')].filter(e => e.getClientRects().length && getComputedStyle(e).backgroundColor === 'rgb(255, 64, 25)').map(e => e.textContent.trim()));
      assert.deepEqual(filled, [words({mac: t.mac, linux: t.linux}[d.os] ?? t.awayCopy)]);
      const files = await seen(p, '.hero .files').count();
      assert.equal(files, d.os === 'mac' || d.os === 'linux' ? 1 : 0, 'the hero’s files');
      // Below, the files are there for everyone, after the link where Pill does not run.
      assert.equal(await seen(p, '#download .files').count(), 1);
      assert.equal(await seen(p, '#download .away').count(), d.os === 'mac' || d.os === 'linux' ? 0 : 1);
      assert.equal(await p.locator('#linux-packages').evaluate(e => e.open), d.os === 'linux');
      // Its own store alone in the hero of a phone or a tablet, before the link to a computer, to the eye and to the Tab key; both, after it, for everyone else.
      const phone = d.os === 'ios' || d.os === 'android';
      assert.deepEqual(await seen(p, '.hero .dl-store').evaluateAll(l => l.map(a => a.id)), phone ? ['hero-' + d.os] : ['hero-ios', 'hero-android']);
      assert.equal(await seen(p, '#download .dl-store').count(), 2);
      assert.equal(await seen(p, '.hero .others').count(), d.os === 'android' ? 1 : 0);
      assert.equal((await seen(p, '.hero .phone > p:not(.ask)').innerText()).trim(), words(phone ? t.phoneNote : t.pairFirst.join('')));
      // On Android, what to check before F-Droid or an APK, after the link to a computer.
      assert.deepEqual((await seen(p, '.hero .verify').allInnerTexts()).map(s => s.trim()), d.os === 'android' ? [words(t.androidNote)] : []);
      if (d.os !== 'mac' && d.os !== 'linux') for (const scope of ['.hero', '#download']) assert.equal((await seen(p, `${scope} .away .ask`).innerText()).trim(), phone ? t.awayNew : t.away);
      const [store, first] = await p.evaluate(() => ['.hero .dl-store', '.hero .btn'].map(s => { const e = [...document.querySelectorAll(s)].find(e => e.getClientRects().length); return {top: e.getBoundingClientRect().top, at: [...document.querySelectorAll('a,button,summary')].indexOf(e)}; }));
      assert.ok(phone ? store.top < first.top && store.at < first.at : store.top > first.top && store.at > first.at, JSON.stringify({store, first}));
    });
    for (const [device, key] of [['mac', 'ios'], ['mac', 'android'], ['iphone', 'ios'], ['ipad', 'ios'], ['android', 'android']]) check(at(`${device}: ${key === 'ios' ? 'the App Store' : 'Google Play'}, counted by its place, with where the visit came from`), {device}, async (p, {events, asked}) => {
      await p.goto(`${SITE}${t.path}?utm_source=x&utm_medium=social&utm_campaign=${t.lang.toLowerCase()}-demo`, {waitUntil: 'networkidle'});
      for (const [press, target] of [[`#hero-${key}`, `hero-${key}:${key}`], [`#download .for-${key}`, `dl:${key}`]]) {
        assert.equal(await p.locator(press).getAttribute('aria-label'), t[key + 'Get']);
        await p.click(press);
        await p.waitForTimeout(100);
        assert.ok(asked.includes(`/dl/${key}?utm_source=x&utm_medium=social&utm_campaign=${t.lang.toLowerCase()}-demo`), asked.join());
        assert.equal(events.filter(e => e.event === 'click' && e.target === target && e.path === t.path && e.utm_source === 'x').length, 1, target);
      }
    });
    check(at('macOS: the download carries where the visit came from'), {}, async (p, {events, asked}) => {
      await p.goto(`${SITE}${t.path}?utm_source=x&utm_medium=social&utm_campaign=${t.lang.toLowerCase()}-demo`, {waitUntil: 'networkidle'});
      assert.equal(new URL(p.url()).search, '');
      await p.click('#hero-mac');
      await p.waitForTimeout(100);
      assert.ok(asked.includes(`/dl/mac?utm_source=x&utm_medium=social&utm_campaign=${t.lang.toLowerCase()}-demo`), asked.join());
      assert.ok(events.some(e => e.event === 'click' && e.target === 'hero-mac:mac' && e.path === t.path && e.utm_source === 'x'));
      assert.equal(events.filter(e => e.event === 'pageview').length, 1);
    });
    check(at('Linux: six files, open in the download section, one press away in the hero'), {device: 'linux'}, async (p, {events}) => {
      await open(p, t);
      assert.equal(await seen(p, '.hero .pkg-file').count(), 0);
      await p.click('.hero .pkg summary');
      assert.deepEqual(await seen(p, '.hero .pkg-file').evaluateAll(l => l.map(a => a.getAttribute('href'))), PACKAGES);
      assert.deepEqual(await seen(p, '#download .pkg-file').evaluateAll(l => l.map(a => a.getAttribute('href'))), PACKAGES);
      assert.ok(events.some(e => e.target === 'cta:hero-linux-options'));
      await p.screenshot({path: join(OUT, `${t.path.replaceAll('/', '')}-linux-open.png`)});
    });
    for (const [width, height] of [[1440, 900], [834, 900], [720, 450], [360, 740]]) check(at(`Linux at ${width}: its own button is first, to the eye and to the Tab key`), {device: 'linux', viewport: {width, height}}, async p => {
      await open(p, t);
      for (const scope of ['.hero', '#download']) {
        const [linux, mac, order] = await p.locator(`${scope} .files`).evaluate(f => { const l = f.querySelector('summary'), m = f.querySelector('[data-os=mac]'), b = e => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top)]; }; return [b(l), b(m), l.compareDocumentPosition(m) & Node.DOCUMENT_POSITION_FOLLOWING]; });
        assert.ok(order, `${scope}: the order of the page`);
        assert.ok(linux[0] < mac[0] || linux[1] < mac[1], `${scope}: Linux at ${linux}, Mac at ${mac}`);
      }
      assert.ok(await p.locator('.hero .pkg summary').evaluate(e => e.getBoundingClientRect().bottom <= innerHeight), 'in the first window');
    });
    for (const width of [390, 360, 320]) for (const share of ['works', undefined]) check(at(`${width}: the link’s buttons stay in the column, sharing ${share ? 'there' : 'not there'}`), {device: 'iphone', viewport: {width, height: 740}, share}, async p => {
      await open(p, t);
      for (const scope of ['.hero', '#download']) {
        const r = await p.locator(`${scope} .away-row`).evaluate(e => { const c = e.getBoundingClientRect(); return [...e.children].filter(b => b.getClientRects().length).map(b => { const r = b.getBoundingClientRect(); return [c.left - r.left, r.right - c.right, r.height]; }); });
        assert.equal(r.length, share ? 2 : 1);
        for (const [left, right, height] of r) assert.ok(left <= .5 && right <= .5 && height >= 44, `${scope}: ${r}`);
      }
      await p.screenshot({path: join(OUT, `${t.path.replaceAll('/', '')}-${width}-${share ? 'share' : 'no-share'}.png`)});
    });
    for (const js of [true, false]) check(at(`phone: the whole desktop on request${js ? '' : ', without script too'}`), {device: 'iphone', colorScheme: 'dark', javaScriptEnabled: js}, async (p, {asked}) => {
      await p.goto(SITE + t.path, {waitUntil: 'networkidle'});
      const more = p.locator('.shot-more'), whole = `${t.media.desktop}-dark.webp`;
      assert.equal((await more.locator('summary').innerText()).trim(), t.desktopOpen);
      await more.scrollIntoViewIfNeeded();
      await p.waitForTimeout(150);
      // Without script a browser fetches lazy pictures at once: there it only has to open.
      if (js) assert.ok(!asked.includes(whole), 'fetched before it is asked for');
      await more.locator('summary').click();
      await p.waitForTimeout(400);
      assert.ok(asked.includes(whole));
      assert.equal(await seen(p, '.shot-more .shot').count(), 1);
      assert.equal((await more.locator('figcaption').innerText()).trim(), t.desktopCaption);
      if (js) await p.screenshot({path: join(OUT, `${t.path.replaceAll('/', '')}-desktop-open.png`)});
    });
    for (const [width, height] of [[740, 360], [600, 300]]) check(at(`the menu in a window ${height} tall ends inside it`), {device: 'iphone', viewport: {width, height}}, async p => {
      await open(p, t);
      await p.click('#menu');
      assert.ok(await p.locator('#sheet').evaluate(e => e.getBoundingClientRect().bottom <= innerHeight));
      const last = p.locator('#sheet a').last();
      await last.scrollIntoViewIfNeeded();
      assert.ok(await last.evaluate(e => { const a = e.getBoundingClientRect(), s = document.querySelector('#sheet').getBoundingClientRect(); return a.top >= s.top && a.bottom <= s.bottom + 1; }), 'its last link can be reached');
      await p.screenshot({path: join(OUT, `${t.path.replaceAll('/', '')}-menu-${height}.png`)});
    });
    check(at('the address of the packages opens them'), {}, async p => { await open(p, t, '#linux-packages'); assert.ok(await p.locator('#linux-packages').evaluate(e => e.open)); });
    for (const [cmd, name, target] of [['brew', 'brew', 'brew'], ['cli', 'cli', 'install_sh']]) {
      check(at(`${cmd}: copied, said and counted once`), {}, async (p, {events}) => {
        await open(p, t);
        const box = p.locator(`[data-cmd=${cmd}]`), b = box.locator('button');
        assert.equal((await b.innerText()).trim(), t[name + 'Copy']);
        await b.click();
        await p.waitForTimeout(80);
        assert.equal((await b.innerText()).trim(), t[name + 'Copied']);
        assert.equal(await box.locator('[role=status]').textContent(), t[name + 'Ok']);
        assert.deepEqual(await p.evaluate(() => window.copied), [await box.locator('code').textContent()]);
        assert.deepEqual(events.filter(e => e.event === 'copy').map(e => e.target), [target]);
        await p.waitForTimeout(4100);
        assert.equal((await b.innerText()).trim(), t[name + 'Copy']);
        assert.equal(await box.locator('[role=status]').textContent(), '');
      });
      check(at(`${cmd}: a refused clipboard selects the command`), {clipboard: 'refused'}, async (p, {events}) => {
        await open(p, t);
        const box = p.locator(`[data-cmd=${cmd}]`);
        await box.locator('button').click();
        await p.waitForTimeout(80);
        assert.equal(await box.locator('[role=status]').innerText(), t[name + 'Denied']);
        assert.equal(await p.evaluate(() => getSelection().toString().trim()), (await box.locator('code').textContent()).trim());
        assert.equal(events.filter(e => e.event === 'copy').length, 0);
      });
    }
    for (const [slot, scope] of [['hero', '.hero'], ['download', '#download']]) {
      const link = `${SITE}/go/${t.handoff}`;
      check(at(`${slot}: the link to a computer, copied`), {device: 'iphone'}, async (p, {events}) => {
        await open(p, t);
        await p.click(`${scope} .away-copy`);
        await p.waitForTimeout(80);
        assert.deepEqual(await p.evaluate(() => window.copied), [link]);
        assert.equal(await p.locator(`${scope} .away .say`).innerText(), t.awayOk);
        assert.ok(await p.locator(`${scope} .away-url`).isHidden() && await p.locator(`${scope} .away-share`).isHidden());
        assert.deepEqual(events.filter(e => e.event === 'copy').map(e => e.target), [`${slot}:download_link`]);
        if (slot === 'hero') await p.screenshot({path: join(OUT, `${t.path.replaceAll('/', '')}-copied.png`)});
      });
      check(at(`${slot}: a refused clipboard shows the address, selected`), {device: 'iphone', clipboard: 'refused'}, async (p, {events}) => {
        await open(p, t);
        await p.click(`${scope} .away-copy`);
        await p.waitForTimeout(80);
        assert.equal(await p.locator(`${scope} .away .say`).innerText(), t.awayDenied);
        assert.deepEqual(await p.locator(`${scope} .away-url`).evaluate(e => [e.value, e.selectionEnd - e.selectionStart, document.activeElement === e]), [link, link.length, true]);
        assert.deepEqual(events.filter(e => e.event === 'handoff').map(e => e.target), [`${slot}:copy-error`]);
        if (slot === 'hero') await p.screenshot({path: join(OUT, `${t.path.replaceAll('/', '')}-refused.png`)});
      });
      check(at(`${slot}: shared, in this page's own words`), {device: 'iphone', share: 'works'}, async (p, {events}) => {
        await open(p, t);
        await p.click(`${scope} .away-share`);
        await p.waitForTimeout(80);
        assert.deepEqual(await p.evaluate(() => window.shared), [{title: t.shareTitle, text: t.shareText, url: link}]);
        assert.deepEqual(events.filter(e => e.event === 'handoff').map(e => e.target), [`${slot}:shared`]);
      });
      check(at(`${slot}: a closed share sheet is an answer`), {device: 'iphone', share: 'closed'}, async (p, {events}) => {
        await open(p, t);
        await p.click(`${scope} .away-share`);
        await p.waitForTimeout(80);
        assert.equal(events.filter(e => e.event === 'handoff' || e.event === 'copy').length, 0);
        assert.equal(await p.locator(`${scope} .away .say`).textContent(), '');
      });
    }
    check(at('iPad: the files are its own choice, and neither is filled'), {device: 'ipad'}, async p => {
      await open(p, t);
      await p.click('.hero .more');
      assert.equal(await p.locator('.hero .more').getAttribute('aria-expanded'), 'true');
      assert.equal(await seen(p, '.hero [href="/dl/mac"]').count(), 1);
      assert.equal(await p.evaluate(() => [...document.querySelectorAll('[data-os]')].filter(e => getComputedStyle(e).backgroundColor !== 'rgba(0, 0, 0, 0)').length), 0);
      await p.click('.hero .pkg summary');
      assert.equal(await seen(p, '.hero .pkg-file').count(), 6);
      await p.screenshot({path: join(OUT, `${t.path.replaceAll('/', '')}-ipad-files.png`)});
    });
    check(at('Android: out to F-Droid and GetApps, each by its own name, in the hero, below and in the footer'), {device: 'android'}, async (p, {events}) => {
      await open(p, t);
      await p.evaluate(() => document.addEventListener('click', e => e.preventDefault()));
      for (const scope of ['.hero', '#download']) for (const [name, text] of [[t.fdroid, t.fdroidGet], [t.getapps, t.getappsGet]]) {
        assert.equal((await seen(p, `${scope} [data-outbound="${name}"]`).innerText()).trim(), text);
        await p.click(`${scope} [data-outbound="${name}"]`);
      }
      for (const name of ['footer:fdroid', 'footer:getapps']) await p.click(`[data-outbound="${name}"]`);
      await p.waitForTimeout(80);
      assert.deepEqual(events.filter(e => e.event === 'outbound').map(e => e.target), [t.fdroid, t.getapps, t.fdroid, t.getapps, 'footer:fdroid', 'footer:getapps']);
    });
    check(at('without script: both files, the address in words, every link'), {device: 'iphone', javaScriptEnabled: false}, async p => {
      await p.goto(SITE + t.path);
      assert.equal(await seen(p, '.hero [href="/dl/mac"]').count(), 1);
      await p.locator('.hero .pkg summary').click();
      assert.equal(await seen(p, '.hero .pkg-file').count(), 6);
      assert.equal(await p.locator('.hero .plain').innerText(), words(t.awayPlain));
      assert.deepEqual(await seen(p, '.dl-store').evaluateAll(l => l.map(a => a.getAttribute('href'))), ['/dl/ios', '/dl/android', '/dl/ios', '/dl/android']);
      assert.equal(await seen(p, '.hero .dl-pair').count(), 1);
      assert.equal(await seen(p, '.hero .phone .note, .hero .others, .hero .verify').count(), 0);
      assert.equal(await seen(p, 'button').count(), 0, 'a button that does nothing');
      assert.equal(await seen(p, '.top nav a').count(), 7);
      for (const width of [1440, 834, 390, 320]) {
        await p.setViewportSize({width, height: 900});
        const [button, page] = await p.evaluate(() => ['.top .get', 'main .hero'].map(s => document.querySelector(s).getBoundingClientRect().right));
        assert.ok(Math.abs(button - page) <= 1, `at ${width} the bar's button ends at ${button}, the page at ${page}`);
      }
      await p.setViewportSize({width: 390, height: 844});
      await p.screenshot({path: join(OUT, `${t.path.replaceAll('/', '')}-no-script.png`)});
    });
    check(at('its script does not arrive: both files, and no button that does nothing'), {broken: true}, async p => {
      await p.route('**/assets/zh.js*', r => r.abort());
      await p.goto(SITE + t.path);
      assert.equal(await seen(p, '.hero [href="/dl/mac"]').count(), 1);
      assert.equal(await seen(p, '.hero .pkg summary').count(), 1);
      assert.equal(await seen(p, 'button').count(), 0);
    });
    check(at('the menu on a phone, and the theme'), {device: 'iphone', colorScheme: 'light'}, async p => {
      await open(p, t);
      const menu = p.locator('#menu');
      assert.equal(await seen(p, '#sheet a').count(), 0);
      await menu.click();
      assert.equal(await menu.getAttribute('aria-expanded'), 'true');
      assert.equal(await seen(p, '#sheet a').count(), 7);
      const edge = await p.locator('#sheet').evaluate(e => { const s = getComputedStyle(e); return [parseFloat(s.borderBottomWidth), s.borderBottomColor, Math.round(e.getBoundingClientRect().left), Math.round(e.getBoundingClientRect().right) - innerWidth]; });
      assert.ok(edge[0] >= 1, 'the open menu has no edge against the page');
      assert.deepEqual(edge.slice(1), ['rgb(18, 19, 17)', 0, 0]);
      await p.screenshot({path: join(OUT, `${t.path.replaceAll('/', '')}-menu.png`)});
      await p.keyboard.press('Escape');
      assert.equal(await menu.getAttribute('aria-expanded'), 'false');
      assert.ok(await menu.evaluate(e => document.activeElement === e));
      await p.click('#theme');
      assert.equal(await p.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(18, 19, 17)');
      assert.equal(await p.locator('#theme').getAttribute('aria-label'), t.theme);
      assert.equal(await p.evaluate(() => document.cookie + localStorage.length), '0');
    });
    check(at('from one script to the other, by hand, with the visit’s source kept'), {}, async p => {
      await p.goto(`${SITE}${t.path}?utm_source=x&utm_campaign=a`, {waitUntil: 'networkidle'});
      const o = PAGES.find(x => x !== t);
      await p.click(`.top .langs a[href="${o.path}"]`);
      await p.waitForLoadState('networkidle');
      assert.equal(await p.evaluate(() => document.documentElement.lang), o.lang);
      assert.equal(await p.evaluate(() => JSON.parse(sessionStorage.getItem('pill_attr')).utm_source), 'x');
    });
    for (const device of ['mac', 'iphone']) check(at(`${device}: the change runs once, as it comes into view`), {device, reducedMotion: 'no-preference'}, async p => {
      await open(p, t);
      assert.equal(await p.locator('.lane.wait').count(), 1);
      await p.evaluate(() => document.querySelector('#workflow').scrollIntoView());
      await p.waitForTimeout(1300);
      await p.screenshot({path: join(OUT, `${t.path.replaceAll('/', '')}-${device}-lanes-mid.png`)});
      await p.waitForTimeout(2200);
      assert.equal(await p.locator('.lane.wait').count(), 0);
      await p.screenshot({path: join(OUT, `${t.path.replaceAll('/', '')}-${device}-lanes-end.png`)});
    });
  }
}
if (parts.includes('look')) await look();
if (parts.includes('act')) await act();
await Promise.all(Array.from({length: Math.max(2, availableParallelism())}, async () => { while (queue.length) await queue.shift()(); }));
await browser.close();
writeFileSync(join(OUT, 'result.json'), JSON.stringify({passed, failures}, null, 2));
console.log(`${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
