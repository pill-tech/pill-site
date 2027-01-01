// /zh/ and /zh-tw/ as they ship: every word from the locale files and in its own region's Chinese, nothing of the English site changed or loaded,
// named in the sitemap and llms.txt and by no English page, and each with its own captures (ops/locale-pages.mjs).
// Standard library only. Run: node --test ops/tests/zh.test.mjs

import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {cp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {size, STAGED} from '../locale-pages.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = f => readFileSync(join(root, f), 'utf8');
const PAGES = ['zh-cn', 'zh-tw'].map(f => ({t: JSON.parse(read(`src/landing/locales/${f}.json`)), source: read(`src/landing/locales/${f}.json`)})).map(p => ({...p, html: read(`public${p.t.path}index.html`)}));
const [CN, TW] = PAGES;
const plain = h => h.replace(/<[^>]+>/g, '').replaceAll('|', '').replaceAll('{{security}}', 'SECURITY.md (English)');
const one = (html, re) => { const all = [...html.matchAll(re)]; assert.equal(all.length, 1, String(re)); return all[0][1]; };
const LINUX = ['x64', 'arm64'].flatMap(c => ['deb', 'rpm', 'appimage'].map(f => `/dl/linux-${c}-${f}`));

test('each head is that page’s own: language, address, the other script, card and structured data', () => {
  for (const {t, html} of PAGES) {
    const url = `https://pill.dev${t.path}`, o = PAGES.find(p => p.t !== t).t, content = (k, n) => one(html, new RegExp(`<meta ${k}="${n}" content="([^"]*)">`, 'g'));
    assert.ok(html.startsWith(`<!doctype html>\n<html lang="${t.lang}">`));
    assert.equal(one(html, /<title>([^<]+)<\/title>/g), t.title);
    assert.equal(one(html, /<link rel="canonical" href="([^"]+)">/g), url);
    // The site's manifest is in English and opens /: saved to a home screen, these pages open at their own address without one.
    assert.ok(!/rel="manifest"/.test(html));
    assert.deepEqual([...html.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)">/g)].map(m => [m[1], m[2]]), [['zh-Hans', 'https://pill.dev/zh/'], ['zh-Hant', 'https://pill.dev/zh-tw/']]);
    assert.equal(content('name', 'description'), t.description);
    assert.equal(content('property', 'og:url'), url);
    assert.equal(content('property', 'og:image'), `https://pill.dev${t.media.card}`);
    assert.equal(content('name', 'twitter:image'), `https://pill.dev${t.media.card}`);
    assert.equal(content('property', 'og:locale'), t.og);
    assert.equal(content('property', 'og:locale:alternate'), o.og);
    for (const [k, p] of [['property', 'og'], ['name', 'twitter']]) {
      assert.equal(content(k, `${p}:title`), t.card);
      assert.equal(content(k, `${p}:description`), t.description);
      assert.equal(content(k, `${p}:image:alt`), t.cardAlt);
    }
    const graph = JSON.parse(one(html, /<script type="application\/ld\+json">\n([\s\S]*?)\n<\/script>/g))['@graph'], [page, app, crumbs] = graph;
    assert.deepEqual(graph.map(n => n['@type']), ['WebPage', 'SoftwareApplication', 'BreadcrumbList']);
    assert.deepEqual([page.inLanguage, app.inLanguage, app.description, app.operatingSystem, app.downloadUrl, app.image], [t.lang, t.lang, t.description, 'macOS, Linux', `${url}#download`, `https://pill.dev${t.media.card}`]);
    assert.deepEqual(crumbs.itemListElement.map(i => [i.position, i.name, i.item]), [[1, 'Pill', 'https://pill.dev/'], [2, t.name, url]]);
  }
});

test('every string is on its page, and both pages have the same ones', () => {
  assert.deepEqual(Object.keys(CN.t), Object.keys(TW.t));
  const settings = new Set(['script', 'og', 'path', 'media', 'slots', 'comma', 'handoff']);
  for (const {t, html} of PAGES) {
    const shown = plain(html.replace(/<script[\s\S]*?<\/script>/g, '')), body = html.replaceAll(/<span class="nm" translate="no">([^<]*)<\/span>/g, '$1');
    for (const [k, v] of Object.entries(t)) if (!settings.has(k)) for (const s of [v].flat(2)) assert.ok(shown.includes(plain(s)) || body.includes(`"${s}"`), `${t.lang} ${k}: ${s}`);
  }
});

test('each is written in its own region’s Chinese', () => {
  // Words of one region that read as foreign in the other (the project's glossary), and the other's quotation marks.
  const FOREIGN = {
    'zh-CN': /[「」『』]|智慧|軟|網|專案|收件匣|對話串|檔案|核准|交付成果|桌機|指令|資料夾|安裝/,
    'zh-TW': /[“”‘’]|项|软|网|默认|保存|搜索|登录|运行|代码|命令|链接|设备|项目|收件箱|智能体|智能體|交付物|會話|视图|批准|並行|校驗和|脚本|腳本|身份|接口/,
  };
  for (const {t, source} of PAGES) {
    // Each script's own name is written its own way on both pages, and the switcher takes it from the other file.
    assert.equal(source.match(FOREIGN[t.lang])?.[0], undefined, t.lang);
    assert.ok(!/您|！|一下|哦|啦|成功|进行|進行|赋能|賦能|一站式|神器/.test(source), t.lang);
    // One space between Chinese and Latin or a figure, none beside full-width punctuation.
    for (const s of Object.values(JSON.parse(source)).flat(2).filter(s => typeof s === 'string').map(plain)) {
      assert.ok(!/[\u4e00-\u9fff][A-Za-z0-9]|[A-Za-z0-9][\u4e00-\u9fff]/.test(s), s);
      assert.ok(!/ [，。、：；（）“”「」]|[，。、：；（）“”「」] /.test(s), s);
    }
  }
});

test('the downloads: macOS, the six Linux packages and the two stores twice, never the bare /dl/linux, and no way that writes in English', () => {
  for (const {t, html} of PAGES) {
    assert.deepEqual([...html.matchAll(/href="(\/dl\/[^"]*)"/g)].map(m => m[1]), ['/dl/mac', ...LINUX, '/dl/ios', '/dl/android', '/dl/mac', ...LINUX, '/dl/ios', '/dl/android']);
    assert.ok(!/href="\/#|\/a\/send-link|type="email"/.test(html));
    assert.equal(html.split(`value="https://pill.dev/go/${t.handoff}"`).length, 3);
    assert.ok(!/apps\.apple|play\.google/.test(html));
    // Without script the address is in words, in the hero and in the download section.
    assert.equal([...html.matchAll(/<noscript><p class="note plain">/g)].length, 2);
    // Every link to an English page says so, but the names that are the same in any language.
    for (const m of html.match(/<footer[\s\S]*<\/footer>/)[0].matchAll(/<a href="(\/(?:integrations|support|privacy|terms)\/)"[^>]*>([^<]+)</g)) assert.match(m[2], / \(English\)$/, m[1]);
  }
});

test('the stores: each by its own badge, Apple’s first, named in Chinese; the others by name alone, beside Google Play and in the footer', () => {
  const badge = (t, key, id = '') => { const [f, w] = {ios: ['app-store', 120], android: ['google-play', 135]}[key]; return `<a class="dl-store for-${key}"${id} href="/dl/${key}" aria-label="${t[key + 'Get']}"><img src="/assets/badge-${f}.svg" alt="${t[key + 'Alt']}" width="${w}" height="40"></a>`; };
  for (const {t, html} of PAGES) {
    const flat = html.replaceAll('<span class="nm" translate="no">Pill</span>', 'Pill').replace(/>\s+</g, '><'), [hero, download] = [flat.slice(0, flat.indexOf('id="workflow"')), flat.slice(flat.indexOf('id="download"'), flat.indexOf('id="privacy"'))];
    // The hero's have ids, so its clicks are told from the download section's (hero-ios:ios, dl:ios). Right after the two: what comes first.
    assert.ok(hero.includes(`<div class="dl-stores">${badge(t, 'ios', ' id="hero-ios"')}${badge(t, 'android', ' id="hero-android"')}</div><p class="dl-pair">${t.pairFirst.map(s => `<span>${s}</span>`).join('')}</p>`), t.lang);
    for (const key of ['ios', 'android']) assert.ok(download.includes(`<h3 id="${key}">${t[key]}</h3><div class="dl-stores">${badge(t, key)}</div>`), `${t.lang} ${key}`);
    // Below, what both need first is said once, before the two of them.
    assert.equal(plain(one(download, /<div class="dl-phone"><div class="dl-lead">(<p class="ask">.*?<\/p><p class="note">.*?<\/p>)<\/div><section class="dl-ios"/g)), t.hubLead + t.phoneNote);
    assert.equal(plain(download).split(t.phoneNote).length, 2, t.lang);
    assert.ok(download.indexOf('id="ios"') < download.indexOf('id="android"'));
    for (const [part, slot] of [[hero, 'hero'], [download, 'download']])
      assert.ok(part.includes(`<div class="others" role="group" aria-labelledby="${slot}-others"><p id="${slot}-others">${t.others}</p><div><a href="https://fdroid.pill.dev/" data-outbound="${t.fdroid}" aria-describedby="${slot}-verify">${t.fdroidGet}</a><a href="https://global.app.mi.com/details?id=dev.pill.app" data-outbound="${t.getapps}">${t.getappsGet}</a></div></div>`), `${t.lang} ${slot}`);
    // On a phone the hero says what comes first under the badge, and what to check before F-Droid or an APK after the link to a computer. F-Droid's own
    // link carries that, wherever it stands.
    assert.equal(plain(one(hero, /<div class="phone">[\s\S]*?<p class="note">(.*?)<\/p><\/div>/g)), t.phoneNote);
    for (const [part, slot] of [[hero, 'hero'], [download, 'download']]) assert.equal(plain(one(part, new RegExp(`<p class="note(?: verify)?" id="${slot}-verify">(.*?)</p>`, 'g'))), t.androidNote);
    assert.ok(hero.indexOf('class="away"') < hero.indexOf('id="hero-verify"'));
    const foot = flat.slice(flat.indexOf('<footer'));
    assert.ok(foot.includes(`<span id="ft-stores">${t.others}</span><span><a href="https://fdroid.pill.dev/" data-outbound="footer:fdroid">F-Droid</a><a href="https://global.app.mi.com/details?id=dev.pill.app" data-outbound="footer:getapps">Xiaomi GetApps</a></span>`), t.lang);
    // Word for word the notice of the English pages.
    assert.equal(one(foot, /<p class="ft-marks" lang="en">([^<]+)<\/p>/g), one(read('src/landing/partials/footer.html'), /<p class="ft-marks">([^<]+)<\/p>/g));
  }
});

test('they load their own stylesheet and script and the shared analytics once, and nothing from another host', () => {
  for (const {html} of PAGES) {
    assert.deepEqual([...html.matchAll(/<(?:script|link rel="stylesheet")[^>]* (?:src|href)="([^"?]+)/g)].map(m => m[1]), ['/assets/zh.js', '/assets/zh.css', '/assets/analytics.js']);
    assert.ok(!/<(?:img|script|source|iframe|video)[^>]* src="(?!\/)/.test(html));
  }
  const css = read('public/assets/zh.css');
  assert.deepEqual([...css.matchAll(/url\(([^)]+)\)/g)].map(m => m[1]), ['/fonts/InstrumentSans-latin.woff2', '/fonts/JetBrainsMono-latin.woff2']);
  // What many browsers in use there do not have yet would leave the page without its colours.
  assert.ok(!/light-dark\(|color-mix\(|:has\(|@container/.test(css.replace(/\/\*[\s\S]*?\*\//g, '')));
  // Quotation marks and the ellipsis come from the Chinese face.
  assert.ok(!/U\+20(?:18|19|1C|1D|26)/i.test(css));
});

test('the sitemap and llms.txt name each once, and no English page or shared file knows them', () => {
  assert.equal(STAGED, false);
  for (const {t} of PAGES) {
    assert.equal(read('public/sitemap.xml').split(`<loc>https://pill.dev${t.path}</loc>`).length, 2, t.path);
    assert.equal(read('public/llms.txt').split(`[${t.name}](https://pill.dev${t.path})`).length, 2, t.path);
    assert.ok(JSON.parse(read('ops/lastmod.json'))[t.path.slice(1, -1)], t.path);
  }
  for (const f of ['public/index.html', 'public/robots.txt', 'public/_redirects', 'public/_headers']) assert.ok(!/\bzh(?:-tw)?\b/.test(read(f)), f);
  for (const f of ['public/index.html', 'public/support/index.html', 'public/404.html']) assert.ok(!/hreflang|zh\.css|zh\.js/.test(read(f)), f);
});

test('a command breaks between its words alone, and is copied as one line', () => {
  for (const {html} of PAGES) {
    const codes = [...html.matchAll(/<code [^>]*tabindex="-1"[^>]*>(.*?)<\/code>/g)].map(m => m[1]);
    assert.deepEqual(codes.map(c => c.replace(/<[^>]+>/g, '').replaceAll('&#39;', "'").replaceAll('&#x27;', "'")), ['brew install --cask pill-tech/tap/pill', "curl --proto '=https' --tlsv1.2 -fsSL https://pill.dev/install.sh | bash"]);
    for (const c of codes) assert.match(c, /^<span class="nb">[^<]+<\/span>(?: <span class="nb">[^<]+<\/span>)+$/);
  }
});

// ---- the captures ----

const webp = (w, h) => {
  const b = Buffer.alloc(30);
  b.write('RIFF', 0, 'latin1'); b.writeUInt32LE(22, 4); b.write('WEBPVP8X', 8, 'latin1'); b.writeUInt32LE(10, 16); b.writeUIntLE(w - 1, 24, 3); b.writeUIntLE(h - 1, 27, 3);
  return b;
};
const ASSETS = 'src/landing/static/assets';
const PICTURES = PAGES.flatMap(({t}) => [...[t.media.desktop, t.media.mobile, t.media.diff, t.media.diff + '-narrow', t.media.ask].flatMap(b => ['dark', 'light'].map(m => `${b}-${m}.webp`)), t.media.card].map(f => f.replace('/assets/', '')));
const PIXELS = [[/og\.png$/, 1200, 630], [/desktop/, 2880, 1800], [/mobile/, 780, 1688], [/narrow/, 668, 324], [/diff|ask/, 888, 800]];

test('each page shows its two captures and two details of them, one of each theme, and its card is its own', () => {
  for (const {t, html} of PAGES) {
    assert.ok(!html.includes('class="shot empty"'));
    // The desktop's stands twice: beside the phone's, and on a phone behind a line of its own. Its words go with the whole of it alone.
    for (const [kind, w, h, times] of [['desktop', 1440, 900, 2], ['mobile', 390, 844, 1], ['diff', 444, 400, 1], ['ask', 444, 400, 1]]) for (const m of ['dark', 'light'])
      assert.equal(html.split(`<img class="shot on-${m}" src="${t.media[kind]}-${m}.webp" width="${w}" height="${h}" alt="${t[kind + 'Alt']}" loading="lazy" decoding="${kind === 'desktop' ? 'async' : 'sync'}">`).length, times + 1, `${t.lang} ${kind} ${m}`);
    for (const m of ['dark', 'light']) assert.ok(html.includes(`<img class="shot on-${m}" src="${t.media.diff}-narrow-${m}.webp" width="334" height="162" alt="${t.diffAlt}" loading="lazy" decoding="sync">`), `${t.lang} narrow ${m}`);
    assert.equal(html.match(/<img class="shot /g).length, 12);
    assert.ok(!html.includes('<picture'));
  }
  for (const f of PICTURES) {
    const b = readFileSync(join(root, ASSETS, f));
    assert.deepEqual(size(b), PIXELS.find(([re]) => re.test(f)).slice(1), f);
    // A Mac's screen is Display P3. A capture that lost its colour profile is drawn as if it were sRGB, and the brand's red is not its red.
    if (f.endsWith('.webp')) assert.equal(b.toString('latin1', 30, 34), 'ICCP', `${f} has no colour profile (cwebp -metadata icc)`);
    assert.ok(b.equals(readFileSync(join(root, 'public/assets', f))), f);
  }
});

const HEAVY = readdirSync(join(root, 'public/assets'), {recursive: true}).filter(f => /\.(?:zip|mp4)$/.test(f));
/** A copy of the site with these files put in and those left out, built. */
async function build(files, {without = [], staged} = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pill-zh-'));
  try {
    await Promise.all(['src', 'public', 'ops'].map(part => cp(join(root, part), join(dir, part), {recursive: true, filter: f => !/ops\/(?:growth|growth-dashboard|tests)$|\.(?:zip|mp4)$/.test(f)})));
    // The build asks the Worker's settings which stores are out.
    await cp(join(root, 'workers/site-analytics/wrangler.toml'), join(dir, 'workers/site-analytics/wrangler.toml'));
    // The press kits and the films are 60 MB that no check here reads: a stand-in each, so the addresses that lead to them still do.
    for (const f of HEAVY) for (const to of [ASSETS, 'public/assets']) writeFileSync(join(dir, to, f), '');
    for (const f of without) for (const at of [ASSETS, 'public/assets']) rmSync(join(dir, at, f));
    for (const [f, b] of Object.entries(files)) writeFileSync(join(dir, ASSETS, f), b);
    if (staged) for (const [f, from, to] of [['ops/locale-pages.mjs', 'export const STAGED = false;', 'export const STAGED = true;'], ['src/landing/llms.md', /^.*\(https:\/\/pill\.dev\/zh(?:-tw)?\/\).*\n/gm, '']]) {
      const was = readFileSync(join(dir, f), 'utf8'), now = was.replace(from, to);
      assert.notEqual(now, was, f);
      writeFileSync(join(dir, f), now);
    }
    let out = '';
    const status = await new Promise((done, fail) => {
      const run = spawn(process.execPath, [join(dir, 'ops/build-flagship.mjs')]);
      for (const s of [run.stdout, run.stderr]) s.setEncoding('utf8').on('data', t => { out += t; });
      run.on('error', fail).on('close', done);
    });
    const get = f => readFileSync(join(dir, f), 'utf8');
    return {status, out, zh: get('public/zh/index.html'), tw: get('public/zh-tw/index.html'), home: get('public/index.html'), maps: get('public/sitemap.xml') + get('public/llms.txt') + get('ops/lastmod.json')};
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
}

// Each is a build of its own in a folder of its own, so they run side by side.
const BUILT = {
  half: build({'zh/s01-desktop-dark-1x.webp': webp(1440, 900)}), wrong: build({'zh/s01-desktop-dark.webp': webp(1440, 900)}),
  oneTheme: build({}, {without: ['zh-tw/s04-mobile-light.webp']}), missing: build({}, {without: PICTURES}), staged: build({}, {without: PICTURES, staged: true}),
};
// A build that throws is reported by the test that waits for it.
for (const b of Object.values(BUILT)) b.catch(() => {});

test('a half-size copy beside a capture is offered to small screens', async () => {
  const r = await BUILT.half;
  assert.equal(r.status, 0, r.out);
  assert.match(r.zh, /srcset="\/assets\/zh\/s01-desktop-dark-1x\.webp 1440w, \/assets\/zh\/s01-desktop-dark\.webp 2880w" sizes="/);
});

test('a capture that is missing, of the wrong size, or in one theme alone stops the build', async () => {
  const [wrong, half, missing] = await Promise.all([BUILT.wrong, BUILT.oneTheme, BUILT.missing]);
  assert.deepEqual([wrong.status, half.status, missing.status], [1, 1, 1]);
  assert.match(wrong.out, /s01-desktop-dark\.webp: 1440x900, wants 2880x1800/);
  assert.match(half.out, /s04-mobile: only the dark picture is there/);
  for (const w of ['/assets/zh/s01-desktop', '/assets/zh-tw/s02-desktop', '/assets/zh/og.png']) assert.ok(missing.out.includes(w), w);
});

test('staged again, nothing public names them, a missing capture is an empty frame that says which files it waits for, and the home page stays', async () => {
  const r = await BUILT.staged;
  assert.equal(r.status, 0, r.out);
  assert.ok(!/pill\.dev\/zh|"zh(?:-tw)?"/.test(r.maps));
  for (const [html, {t}] of [[r.zh, CN], [r.tw, TW]]) {
    const frames = [...html.matchAll(/<div class="shot empty" role="img" aria-label="([^"]+)" data-slot="([^"]+)">/g)].map(m => [m[2], m[1]]);
    assert.deepEqual(frames, [[t.slots.desktop, t.desktopAlt], [t.slots.mobile, t.mobileAlt], [t.slots.desktop, t.desktopAlt], [t.slots.diff, t.diffAlt], [t.slots.ask, t.askAlt]]);
    for (const base of [t.media.desktop, t.media.mobile, t.media.diff, t.media.ask]) for (const m of ['dark', 'light']) assert.ok(html.includes(`<code translate="no">${base.split('/').pop()}-${m}.webp</code>`), base);
  }
  assert.equal(r.home, read('public/index.html'));
});

test('size() reads the three kinds of WebP and PNG', () => {
  assert.deepEqual(size(webp(2880, 1800)), [2880, 1800]);
  assert.deepEqual(size(readFileSync(join(root, 'src/landing/static/assets/og.png'))), [1200, 630]);
  assert.deepEqual(size(readFileSync(join(root, 'src/landing/static/assets/clay.webp'))).every(n => n > 100 && n < 4000), true);
  assert.deepEqual(size(Buffer.from('not a picture at all, but long enough')), [0, 0]);
});
