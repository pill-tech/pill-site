// /zh/ and /zh-tw/ as they ship: every word from the locale files and in its own region's Chinese, nothing of the English site changed or loaded,
// staged until they are announced, and ready for the captures (ops/locale-pages.mjs).
// Standard library only. Run: node --test ops/tests/zh.test.mjs

import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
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
    assert.deepEqual([...html.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)">/g)].map(m => [m[1], m[2]]), [['zh-Hans', 'https://pill.dev/zh/'], ['zh-Hant', 'https://pill.dev/zh-tw/']]);
    assert.equal(content('name', 'description'), t.description);
    assert.equal(content('property', 'og:url'), url);
    assert.equal(content('property', 'og:locale'), t.og);
    assert.equal(content('property', 'og:locale:alternate'), o.og);
    for (const [k, p] of [['property', 'og'], ['name', 'twitter']]) {
      assert.equal(content(k, `${p}:title`), t.card);
      assert.equal(content(k, `${p}:description`), t.description);
      assert.equal(content(k, `${p}:image:alt`), t.cardAlt);
    }
    const graph = JSON.parse(one(html, /<script type="application\/ld\+json">\n([\s\S]*?)\n<\/script>/g))['@graph'], [page, app, crumbs] = graph;
    assert.deepEqual(graph.map(n => n['@type']), ['WebPage', 'SoftwareApplication', 'BreadcrumbList']);
    assert.deepEqual([page.inLanguage, app.inLanguage, app.description, app.operatingSystem, app.downloadUrl], [t.lang, t.lang, t.description, 'macOS, Linux', `${url}#download`]);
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

test('the downloads: macOS and the six Linux packages twice, never the bare /dl/linux, and no way that writes in English', () => {
  for (const {t, html} of PAGES) {
    assert.deepEqual([...html.matchAll(/href="(\/dl\/[^"]*)"/g)].map(m => m[1]), ['/dl/mac', ...LINUX, '/dl/mac', ...LINUX]);
    assert.ok(!/href="\/#|\/a\/send-link|type="email"/.test(html));
    assert.equal(html.split(`value="https://pill.dev/go/${t.handoff}"`).length, 3);
    assert.equal(html.split(`href="https://fdroid.pill.dev/" data-outbound="${t.fdroid}"`).length, 3);
    assert.ok(!/App Store|Google Play|apps\.apple|play\.google/.test(html));
    // Without script the address is in words, in the hero and in the download section.
    assert.equal([...html.matchAll(/<noscript><p class="note plain">/g)].length, 2);
    // Every link to an English page says so, but the names that are the same in any language.
    for (const m of html.match(/<footer[\s\S]*<\/footer>/)[0].matchAll(/<a href="(\/(?:integrations|support|privacy|terms)\/)"[^>]*>([^<]+)</g)) assert.match(m[2], / \(English\)$/, m[1]);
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

test('the English site does not know them while they are staged', () => {
  assert.equal(STAGED, true, 'live now: this test and the frames below go with the flag');
  for (const f of ['public/index.html', 'public/sitemap.xml', 'public/llms.txt', 'public/robots.txt', 'ops/lastmod.json', 'public/_redirects', 'public/_headers']) assert.ok(!/\bzh(?:-tw)?\b/.test(read(f)), f);
  for (const f of ['public/index.html', 'public/support/index.html', 'public/404.html']) assert.ok(!/hreflang|zh\.css|zh\.js/.test(read(f)), f);
});

// ---- the captures ----

const webp = (w, h) => {
  const b = Buffer.alloc(30);
  b.write('RIFF', 0, 'latin1'); b.writeUInt32LE(22, 4); b.write('WEBPVP8X', 8, 'latin1'); b.writeUInt32LE(10, 16); b.writeUIntLE(w - 1, 24, 3); b.writeUIntLE(h - 1, 27, 3);
  return b;
};
const png = (w, h) => { const b = Buffer.alloc(24); b.write('\x89PNG\r\n\x1a\n', 0, 'latin1'); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b; };
const ALL = {
  'zh/s01-desktop-dark.webp': webp(2880, 1800), 'zh/s01-desktop-light.webp': webp(2880, 1800), 'zh/s04-mobile-dark.webp': webp(780, 1688), 'zh/s04-mobile-light.webp': webp(780, 1688),
  'zh-tw/s02-desktop-dark.webp': webp(2880, 1800), 'zh-tw/s02-desktop-light.webp': webp(2880, 1800), 'zh-tw/s04-mobile-dark.webp': webp(780, 1688), 'zh-tw/s04-mobile-light.webp': webp(780, 1688),
  'zh/og.png': png(1200, 630), 'zh-tw/og.png': png(1200, 630),
};
const HEAVY = readdirSync(join(root, 'public/assets')).filter(f => /\.(?:zip|mp4)$/.test(f));
/** A copy of the site with these files put in, built. */
async function build(files, {live} = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pill-zh-'));
  try {
    await Promise.all(['src', 'public', 'ops'].map(part => cp(join(root, part), join(dir, part), {recursive: true, filter: f => !/ops\/(?:growth|growth-dashboard|tests)$|\.(?:zip|mp4)$/.test(f)})));
    // The press kits and the film are 37 MB that no check here reads: a stand-in each, so the addresses that lead to them still do.
    for (const f of HEAVY) for (const to of ['src/landing/static/assets', 'public/assets']) writeFileSync(join(dir, to, f), '');
    for (const [f, b] of Object.entries(files)) { const to = join(dir, 'src/landing/static/assets', f); mkdirSync(dirname(to), {recursive: true}); writeFileSync(to, b); }
    if (live) {
      const f = join(dir, 'ops/locale-pages.mjs');
      writeFileSync(f, readFileSync(f, 'utf8').replace('export const STAGED = true;', 'export const STAGED = false;'));
      const md = join(dir, 'src/landing/llms.md');
      writeFileSync(md, readFileSync(md, 'utf8') + '\n- [简体中文](https://pill.dev/zh/)\n- [繁體中文](https://pill.dev/zh-tw/)\n');
    }
    let out = '';
    const status = await new Promise((done, fail) => {
      const run = spawn(process.execPath, [join(dir, 'ops/build-flagship.mjs')]);
      for (const s of [run.stdout, run.stderr]) s.setEncoding('utf8').on('data', t => { out += t; });
      run.on('error', fail).on('close', done);
    });
    const get = f => existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8') : '';
    return {status, out, zh: get('public/zh/index.html'), tw: get('public/zh-tw/index.html'), home: get('public/index.html'), sitemap: get('public/sitemap.xml')};
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
}

// Each is a build of its own in a folder of its own, so they run side by side.
const {'zh-tw/s04-mobile-light.webp': _, ...ONE_THEME} = ALL;
const BUILT = {
  all: build(ALL), half: build({...ALL, 'zh/s01-desktop-dark-1x.webp': webp(1440, 900)}), wrong: build({...ALL, 'zh/s01-desktop-dark.webp': webp(1440, 900)}),
  oneTheme: build(ONE_THEME), early: build({}, {live: true}), live: build(ALL, {live: true}),
};
// A build that throws is reported by the test that waits for it.
for (const b of Object.values(BUILT)) b.catch(() => {});

test('until a capture is in, its frame is empty and names the files it waits for', () => {
  for (const {t, html} of PAGES) {
    const frames = [...html.matchAll(/<div class="shot empty" role="img" aria-label="([^"]+)" data-slot="([^"]+)">/g)].map(m => [m[2], m[1]]);
    assert.deepEqual(frames, [[t.slots.desktop, t.desktopAlt], [t.slots.mobile, t.mobileAlt]]);
    for (const base of [t.media.desktop, t.media.mobile]) for (const m of ['dark', 'light']) assert.ok(html.includes(`<code translate="no">${base.split('/').pop()}-${m}.webp</code>`), base);
  }
});

test('the captures put in place take the frames’ place, a theme each, and change nothing else', async () => {
  const r = await BUILT.all;
  assert.equal(r.status, 0, r.out);
  for (const [html, {t}] of [[r.zh, CN], [r.tw, TW]]) {
    assert.ok(!html.includes('class="shot empty"'));
    for (const [kind, w, h] of [['desktop', 1440, 900], ['mobile', 390, 844]]) for (const m of ['dark', 'light'])
      assert.ok(html.includes(`<img class="shot on-${m}" src="${t.media[kind]}-${m}.webp" width="${w}" height="${h}" alt="${t[kind + 'Alt']}" loading="lazy" decoding="async">`), `${kind} ${m}`);
    assert.ok(html.includes(`<meta property="og:image" content="https://pill.dev${t.media.card}">`));
  }
  assert.equal(r.home, read('public/index.html'));
  assert.equal(r.sitemap, read('public/sitemap.xml'));
});

test('a half-size copy beside a capture is offered to small screens', async () => {
  const r = await BUILT.half;
  assert.equal(r.status, 0, r.out);
  assert.match(r.zh, /srcset="\/assets\/zh\/s01-desktop-dark-1x\.webp 1440w, \/assets\/zh\/s01-desktop-dark\.webp 2880w" sizes="/);
});

test('a capture of the wrong size, or in one theme alone, stops the build', async () => {
  const wrong = await BUILT.wrong;
  assert.equal(wrong.status, 1);
  assert.match(wrong.out, /s01-desktop-dark\.webp: 1440x900, wants 2880x1800/);
  const half = await BUILT.oneTheme;
  assert.equal(half.status, 1);
  assert.match(half.out, /s04-mobile: only the dark picture is there/);
});

test('live: every capture must be in, and the sitemap names both pages', async () => {
  const early = await BUILT.early;
  assert.equal(early.status, 1);
  for (const w of ['/assets/zh/s01-desktop', '/assets/zh-tw/s02-desktop', '/assets/zh/og.png']) assert.ok(early.out.includes(w), w);
  const live = await BUILT.live;
  assert.equal(live.status, 0, live.out);
  for (const {t} of PAGES) assert.equal(live.sitemap.split(`<loc>https://pill.dev${t.path}</loc>`).length, 2);
  // Announcing them still leaves the home page as it is.
  assert.equal(live.home, read('public/index.html'));
});

test('size() reads the three kinds of WebP and PNG', () => {
  assert.deepEqual(size(webp(2880, 1800)), [2880, 1800]);
  assert.deepEqual(size(png(1200, 630)), [1200, 630]);
  assert.deepEqual(size(readFileSync(join(root, 'src/landing/static/assets/og.png'))), [1200, 630]);
  assert.deepEqual(size(readFileSync(join(root, 'src/landing/static/assets/clay.webp'))).every(n => n > 100 && n < 4000), true);
  assert.deepEqual(size(Buffer.from('not a picture at all, but long enough')), [0, 0]);
});
