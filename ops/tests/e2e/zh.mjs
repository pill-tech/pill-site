// Browser test of /zh/ and /zh-tw/, read from public/ as if at https://pill.dev, with the policy of its _headers. No request leaves the machine.
//   look   each page at the sizes and in the themes it ships in: axe-core, nothing wider than the window, no word of a heading cut in two, the
//          first step in the first window; a picture of each in OUT
//   act    what each device is offered first, and what every press there does and counts: files, packages, commands, copy, share, a refused
//          clipboard, no script, the bar's menu and theme, and the way from one script to the other
// Run in a disposable sandbox or CI VM (it downloads a browser), not on a workstation. It needs a Chinese face: apt-get install fonts-noto-cjk
//   npm i --no-save --prefix /tmp/e2e playwright@1.66.1 axe-core@4.14.1 && /tmp/e2e/node_modules/.bin/playwright install chromium
//   NODE_MODULES=/tmp/e2e/node_modules OUT=/tmp/zh node ops/tests/e2e/zh.mjs [look] [act]
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {existsSync, mkdirSync, readFileSync, statSync, writeFileSync} from 'node:fs';
import {availableParallelism, tmpdir} from 'node:os';
import {dirname, extname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..'), pub = join(root, 'public');
const require = createRequire(join(resolve(process.env.NODE_MODULES || join(root, 'node_modules')), 'x.js'));
const {chromium} = require('playwright'), AXE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const OUT = resolve(process.env.OUT || join(tmpdir(), 'pill-zh'));
mkdirSync(OUT, {recursive: true});
const parts = process.argv.slice(2).length ? process.argv.slice(2) : ['look', 'act'];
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
  iphone: {ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1', platform: 'iPhone', touch: 5, os: 'away', w: 390, h: 844},
  ipad: {ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15', platform: 'MacIntel', touch: 5, os: 'away', w: 834, h: 1194},
  windows: {ua: UA('Windows NT 10.0; Win64; x64'), platform: 'Win32', touch: 0, os: 'away', w: 1440, h: 900},
  chromebook: {ua: UA('X11; CrOS x86_64 14541.0.0'), platform: 'Linux x86_64', touch: 0, os: 'away', w: 1280, h: 800},
  'android-tablet-desktop-site': {ua: UA('X11; Linux x86_64'), platform: 'Linux aarch64', touch: 5, os: 'away', w: 1000, h: 1400},
  harmony: {ua: UA('Phone; OpenHarmony 5.0', 'Chrome/132.0.0.0 Safari/537.36 ArkWeb/6.0 Mobile'), platform: 'Linux aarch64', touch: 5, os: 'away', w: 390, h: 844},
  unknown: {ua: 'Something/1.0', platform: '', touch: 0, os: 'away', w: 1280, h: 800},
};

const browser = await chromium.launch();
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

const LOOK = [['desktop', 1440, 900, 'mac'], ['laptop', 1280, 720, 'linux'], ['half-window', 1000, 800, 'mac'], ['windows', 1440, 900, 'windows'], ['tablet', 834, 1194, 'ipad'], ['phone', 390, 844, 'iphone'], ['android', 390, 844, 'android'], ['small-phone', 360, 740, 'iphone'], ['smallest', 320, 640, 'android']];
async function look() {
  for (const t of PAGES) for (const [size, width, height, device] of LOOK) for (const colorScheme of ['light', 'dark']) {
    const name = `${t.path.replaceAll('/', '')}-${size}-${colorScheme}`;
    check(name, {device, viewport: {width, height}, colorScheme}, async p => {
      await open(p, t);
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
          shots: [...document.querySelectorAll('.shot')].filter(shown).map(e => [Math.round(box(e).width), Math.round(box(e).height)]),
          small: [...document.querySelectorAll('a,button,summary')].filter(e => shown(e) && !e.closest('dd') && !e.closest('.foot') && !e.matches('.skip') && box(e).height < 43.5).map(e => `${e.textContent.trim()} ${Math.round(box(e).height)}`),
          background: getComputedStyle(document.body).backgroundColor,
        };
      });
      await p.screenshot({path: join(OUT, name + '.png')});
      await p.screenshot({path: join(OUT, name + '-full.png'), fullPage: true});
      console.log(name, JSON.stringify({first: got.first, shots: got.shots}));
      assert.ok(got.over <= 0, `${got.over}px wider than the window`);
      assert.deepEqual(got.past, [], 'leaves the window');
      assert.deepEqual(got.cut, [], 'a heading breaks inside a phrase');
      for (const [h, n] of got.lines) assert.ok(n <= 2, `${h}: ${n} lines`);
      assert.equal(got.first.length, 1, 'the hero has one filled button');
      assert.ok(got.first[0].bottom <= height, `the first step ends at ${got.first[0].bottom} of ${height}`);
      assert.deepEqual(got.small, [], 'under 44px tall');
      assert.equal(got.background, colorScheme === 'dark' ? 'rgb(18, 19, 17)' : 'rgb(244, 244, 241)');
      if (width > 760) assert.ok(Math.abs(got.shots[0][1] - got.shots[1][1]) <= 2, `the two screens are ${got.shots[0][1]} and ${got.shots[1][1]} tall`);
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
      assert.deepEqual(filled, [words({mac: t.mac, linux: t.linux, android: t.androidGet, away: t.awayCopy}[d.os])]);
      const files = await seen(p, '.hero .files').count();
      assert.equal(files, d.os === 'mac' || d.os === 'linux' ? 1 : 0, 'the hero’s files');
      // Below, the files are there for everyone, after the link where Pill does not run.
      assert.equal(await seen(p, '#download .files').count(), 1);
      assert.equal(await seen(p, '#download .away').count(), d.os === 'mac' || d.os === 'linux' ? 0 : 1);
      assert.equal(await p.locator('#linux-packages').evaluate(e => e.open), d.os === 'linux');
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
      await p.click('.hero summary');
      assert.deepEqual(await seen(p, '.hero .pkg-file').evaluateAll(l => l.map(a => a.getAttribute('href'))), PACKAGES);
      assert.deepEqual(await seen(p, '#download .pkg-file').evaluateAll(l => l.map(a => a.getAttribute('href'))), PACKAGES);
      assert.ok(events.some(e => e.target === 'cta:hero-linux-options'));
      await p.screenshot({path: join(OUT, `${t.path.replaceAll('/', '')}-linux-open.png`)});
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
      await p.click('.hero summary');
      assert.equal(await seen(p, '.hero .pkg-file').count(), 6);
      await p.screenshot({path: join(OUT, `${t.path.replaceAll('/', '')}-ipad-files.png`)});
    });
    check(at('Android: out to F-Droid by its own name, or down to the computer part'), {device: 'android'}, async (p, {events}) => {
      await open(p, t);
      await p.click('.hero .pair-new');
      await p.waitForTimeout(80);
      assert.equal(new URL(p.url()).hash, '#desktop-downloads');
      assert.ok(await p.locator('#download .away-copy').evaluate(e => e.getBoundingClientRect().top >= 0 && e.getBoundingClientRect().bottom <= innerHeight));
      await p.evaluate(() => document.addEventListener('click', e => e.preventDefault()));
      await p.locator('.hero .pair > .btn').click();
      await p.waitForTimeout(80);
      assert.ok(events.some(e => e.event === 'outbound' && e.target === t.fdroid));
    });
    check(at('without script: both files, the address in words, every link'), {device: 'iphone', javaScriptEnabled: false}, async p => {
      await p.goto(SITE + t.path);
      assert.equal(await seen(p, '.hero [href="/dl/mac"]').count(), 1);
      await p.locator('.hero summary').click();
      assert.equal(await seen(p, '.hero .pkg-file').count(), 6);
      assert.equal(await p.locator('.hero .plain').innerText(), words(t.awayPlain));
      assert.equal(await seen(p, 'button').count(), 0, 'a button that does nothing');
      assert.equal(await seen(p, '.top nav a').count(), 7);
      await p.screenshot({path: join(OUT, `${t.path.replaceAll('/', '')}-no-script.png`)});
    });
    check(at('its script does not arrive: both files, and no button that does nothing'), {broken: true}, async p => {
      await p.route('**/assets/zh.js*', r => r.abort());
      await p.goto(SITE + t.path);
      assert.equal(await seen(p, '.hero [href="/dl/mac"]').count(), 1);
      assert.equal(await seen(p, '.hero summary').count(), 1);
      assert.equal(await seen(p, 'button').count(), 0);
    });
    check(at('the menu on a phone, and the theme'), {device: 'iphone', colorScheme: 'light'}, async p => {
      await open(p, t);
      const menu = p.locator('#menu');
      assert.equal(await seen(p, '#sheet a').count(), 0);
      await menu.click();
      assert.equal(await menu.getAttribute('aria-expanded'), 'true');
      assert.equal(await seen(p, '#sheet a').count(), 7);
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
    check(at('the change runs once, as it comes into view'), {reducedMotion: 'no-preference'}, async p => {
      await open(p, t);
      assert.equal(await p.locator('.lane.wait').count(), 1);
      await p.evaluate(() => document.querySelector('#workflow').scrollIntoView());
      await p.waitForTimeout(1300);
      await p.screenshot({path: join(OUT, `${t.path.replaceAll('/', '')}-lanes-mid.png`)});
      await p.waitForTimeout(2200);
      assert.equal(await p.locator('.lane.wait').count(), 0);
      await p.screenshot({path: join(OUT, `${t.path.replaceAll('/', '')}-lanes-end.png`)});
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
