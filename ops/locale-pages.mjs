// The two pages in Chinese, /zh/ (Simplified, zh-CN) and /zh-tw/ (Traditional, zh-TW), made from one template and two files of words.
// ops/build-flagship.mjs calls this and writes what it gives back.
//   src/landing/pages/zh/_page.html     the page; _files, _away, _phone, _others and _cmd are the parts of it
//   src/landing/locales/zh-cn.json      every word of /zh/
//   src/landing/locales/zh-tw.json      every word of /zh-tw/, written on its own and never converted from the other
//   src/landing/css/zh.css, js/zh.js    theirs alone: no file of the English home page is loaded or changed
//
// STAGED is false: sitemap.xml, llms.txt and ops/lastmod.json name both pages, and the build stops on a picture that is missing.
// Set to true, with both addresses taken out of src/landing/llms.md, the pages are built but not announced: those three files leave them out, so
// every address that is already public stays as it is, and a picture that has not been taken yet is an empty frame that says which file it waits for.
import {esc} from './integrations-pages.mjs';

export const STAGED = false;

const SITE = 'https://pill.dev';
const RELEASES = 'https://github.com/pill-tech/pill/releases/latest';
// The real interface, captured at twice the size it is shown (pill's Wave I8/I9): <base>-dark.webp and <base>-light.webp, in
// src/landing/static/assets/zh/ and zh-tw/. A half-size <base>-dark-1x.webp beside one is offered to a small screen by itself.
// `diff` and `ask` are details, one uncut piece each of a desktop capture (README.md says which). A detail with a `narrow` size has a tighter
// piece for a phone, <base>-narrow-dark.webp and -light.webp, so its code is still its own size there.
const SHOTS = {desktop: {w: 1440, h: 900, sizes: '(max-width:999px) 90vw, 76vw'}, mobile: {w: 390, h: 844, sizes: '(max-width:599px) 90vw, (max-width:999px) 360px, 22vw'},
  diff: {w: 444, h: 400, narrow: {w: 334, h: 162}}, ask: {w: 444, h: 400}};
const CARD = {w: 1200, h: 630};
const CPU = ['x64', 'arm64'];
const FILES = [['deb', 'Ubuntu / Debian <span>(.deb)</span>'], ['rpm', 'Fedora / RHEL <span>(.rpm)</span>'], ['appimage', 'AppImage']];
const COMMANDS = {brew: 'brew install --cask pill-tech/tap/pill', cli: "curl --proto '=https' --tlsv1.2 -fsSL https://pill.dev/install.sh | bash"};

// The two stores Pill is in, by their own badges: Apple's first, as Apple asks. The files are theirs, checked byte for byte by build-flagship.mjs (BADGES).
const STORES = {ios: ['badge-app-store.svg', 120, 40], android: ['badge-google-play.svg', 135, 40]};
const badge = (t, key, id) => { const [f, w, h] = STORES[key]; return `<a class="dl-store for-${key}"${id} href="/dl/${key}" aria-label="${esc(t[key + 'Get'])}"><img src="/assets/${f}" alt="${esc(t[key + 'Alt'])}" width="${w}" height="${h}"></a>`; };

const plain = s => s.replace(/<[^>]+>/g, '');
// "|" in a heading is where it may break: each part stays on a line of its own accord, so no word is cut in two.
const phrased = s => s.split('|').map(p => `<span class="ph">${p}</span>`).join('');
// A paragraph does not end in a character or two on a line of their own, and a name does not break at its hyphen.
const TAIL = /[\u4e00-\u9fff]{4}[。？]$/, NAMES = /F-Droid|SHA-256(?: 校[\u4e00-\u9fff]{2})?/g;
const set = s => s.replace(NAMES, '<span class="nb">$&</span>').replace(TAIL, '<span class="nb">$&</span>');
// A line or two under a control or a picture is read by its clauses: where one line cannot hold two, the second starts its own (.cl).
const clauses = s => s.split(/(?<=[，；：。？、])(?=.)/).map(c => `<span class="cl">${set(c)}</span>`).join('');
// A command breaks between its words and never inside one, and a pipe goes with what it leads to.
const command = s => s.split(/ (?!bash)/).map(w => `<span class="nb">${esc(w)}</span>`).join(' ');
const facts = list => list.map(f => `<span>${f}</span>`).join('<span class="sep" aria-hidden="true">/</span>');

// The size of a WebP or a PNG, from its first bytes.
export function size(b) {
  if (b.toString('latin1', 1, 4) === 'PNG') return [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WEBP') return [0, 0];
  const kind = b.toString('latin1', 12, 16);
  if (kind === 'VP8X') return [b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1];
  if (kind === 'VP8L') { const n = b.readUInt32LE(21); return [(n & 0x3fff) + 1, ((n >> 14) & 0x3fff) + 1]; }
  return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
}

/**
 * `words` are the locale files, `parts` the template's files by name, `file(path)` the bytes a public address is served from (or undefined).
 * Gives the PAGES entries: {key, file, title, desc, crumb, locale, html, staged, analytics}.
 */
export function locales({words, parts: written, file}) {
  const problems = [];
  // The notes in the template are for whoever edits it.
  const parts = Object.fromEntries(Object.entries(written).map(([k, html]) => [k, html.replace(/[ \t]*<!--[\s\S]*?-->\n?/g, '')]));
  // Both have the same strings, so neither page can lose one the other has.
  const [a, b] = words.map(t => Object.keys(t).join());
  if (a !== b) problems.push('src/landing/locales: the two files do not have the same keys, in the same order');

  const bytes = (path, w, h) => {
    const b = file(path);
    if (b) { const [bw, bh] = size(b); if (bw !== w || bh !== h) problems.push(`${path}: ${bw}x${bh}, wants ${w}x${h}`); }
    return b;
  };
  const shot = (t, kind) => {
    const {w, h, sizes, narrow} = SHOTS[kind], base = t.media[kind], themes = ['dark', 'light'].filter(m => bytes(`${base}-${m}.webp`, w * 2, h * 2) && (!narrow || bytes(`${base}-narrow-${m}.webp`, narrow.w * 2, narrow.h * 2)));
    // The whole desktop is 20 MB once decoded, so it may come a moment after its frame. The rest are drawn with the page: left to `async`, a browser
    // can paint the frame alone when the page is scrolled fast, or taken whole as a picture.
    const decoding = kind === 'desktop' ? 'async' : 'sync';
    // The two cuts of a detail are pictures of their own, shown by the stylesheet as the two themes are, and not a <picture>: a browser chooses
    // that one's source again each time the window changes, and can leave it empty until it has.
    const cut = at => `<div class="at-${at}">${themes.map(m => `<img class="shot on-${m}" src="${base}${at === 'narrow' ? '-narrow' : ''}-${m}.webp" width="${at === 'narrow' ? narrow.w : w}" height="${at === 'narrow' ? narrow.h : h}" alt="${esc(t[kind + 'Alt'])}" loading="lazy" decoding="${decoding}">`).join('')}</div>`;
    if (themes.length === 2 && narrow) return cut('wide') + cut('narrow');
    if (themes.length === 2) return themes.map(m => {
      const src = `${base}-${m}.webp`, half = `${base}-${m}-1x.webp`, set = sizes && bytes(half, w, h) ? ` srcset="${half} ${w}w, ${src} ${w * 2}w" sizes="${sizes}"` : '';
      // Lazy, though it is near the top: a browser never fetches a lazy picture that is not shown, so each theme loads its own alone.
      return `<img class="shot on-${m}" src="${src}"${set} width="${w}" height="${h}" alt="${esc(t[kind + 'Alt'])}" loading="lazy" decoding="${decoding}">`;
    }).join('');
    if (themes.length) problems.push(`${base}: only the ${themes[0]} picture is there`);
    if (!STAGED) problems.push(`${base}-dark.webp and -light.webp${narrow ? ", or their -narrow- pair," : ""} are missing, and the page is live`);
    return `<div class="shot empty" role="img" aria-label="${esc(t[kind + 'Alt'])}" data-slot="${t.slots[kind]}"><p aria-hidden="true"><b>${t.slots[kind]}</b><code>${w} × ${h} @2x</code><code>${base.split('/').pop()}-dark.webp</code><code>${base.split('/').pop()}-light.webp</code></p></div>`;
  };

  const langs = t => [...words.map(o => ({href: o.path, name: o.name, lang: o.script, here: o === t})), {href: '/', name: 'English', lang: 'en'}]
    .map(o => `<a href="${o.href}" hreflang="${o.lang}" lang="${o.lang}"${o.here ? ' aria-current="page"' : ''}>${o.name}</a>`).join('');

  const render = t => {
    const url = `${SITE}/go/${t.handoff}`;
    const packages = slot => CPU.map(cpu => `<div class="pkg-arch" role="group" aria-labelledby="${slot}-linux-${cpu}-h"><p class="pkg-h" id="${slot}-linux-${cpu}-h">${t[cpu]}</p>`
      // The hero's links have ids, so analytics.js tells its clicks (hero-linux-x64-deb:linux-x64-deb) from the download section's (dl:linux-x64-deb), as on the home page.
      + FILES.map(([kind, name]) => `<a class="pkg-file"${slot === 'hero' ? ` id="hero-linux-${cpu}-${kind}"` : ''} href="/dl/linux-${cpu}-${kind}" aria-label="${plain(name)}${t.comma}${t[cpu]}"><span>${name}</span><svg aria-hidden="true"><use href="#down"/></svg></a>`).join('') + '</div>').join('');
    const own = {
      ...Object.fromEntries(['h1', 'workflow', 'beat1', 'beat2', 'beat3', 'reply', 'privacy'].map(k => [k, phrased(t[k])])),
      ...Object.fromEntries(['lead', 'beat1Text', 'beat2Text', 'beat3Text', 'replyText'].map(k => [k, set(t[k])])),
      ...Object.fromEntries(['account', 'desktopCaption', 'mobileCaption', 'macHint', 'cpu', 'appimage', 'cliHub', 'phoneNote', 'androidNote', 'awayNew', 'awayPlain'].map(k => [k, clauses(t[k])])),
      pairFirst: t.pairFirst.map(s => `<span>${s}</span>`).join(''),
      facts: facts(t.facts), meta: facts(t.meta), langs: langs(t), url, ...Object.fromEntries(Object.keys(SHOTS).map(k => [k, shot(t, k)])),
      privacyItems: t.privacyItems.map(([h, p]) => `<div><dt>${h}</dt><dd>${set(p).replace('{{security}}', '<a href="https://github.com/pill-tech/pill/blob/main/SECURITY.md" data-outbound="privacy:security">SECURITY.md (English)</a>')}</dd></div>`).join(''),
    };
    // As with the packages, the hero's badges have ids: hero-ios:ios there, dl:ios in the download section.
    const badges = slot => Object.fromEntries(Object.keys(STORES).map(k => [k + 'Badge', badge(t, k, slot === 'hero' ? ` id="hero-${k}"` : '')]));
    const fill = (html, more = badges('download')) => html
      .replace(/\{\{>(\w+) (\w+)\}\}/g, (_, part, slot) => fill(parts[part].trim(), part === 'cmd'
        ? {cmd: slot, command: command(COMMANDS[slot]), copy: t[slot + 'Copy'], done: t[slot + 'Copied'], ok: t[slot + 'Ok'], denied: t[slot + 'Denied']}
        : {slot, ...badges(slot), 'id mac': slot === 'hero' ? 'id="hero-mac" ' : '', pkg: slot === 'hero' ? '' : ' id="linux-packages"', packages: packages(slot),
          more: slot === 'hero' ? `<button class="link more" type="button" aria-expanded="false" aria-controls="files-hero">${t.awayMore}<svg class="chev" aria-hidden="true"><use href="#chev"/></svg></button>` : ''}))
      .replace(/\{\{([\w ]+)\}\}/g, (_, k) => {
        const v = more[k] ?? own[k] ?? t[k];
        if (typeof v !== 'string') throw new Error(`src/landing/pages/zh: nothing for {{${k}}} in ${t.lang}`);
        return v;
      });
    return fill(parts.page);
  };

  const pages = words.map(t => {
    const card = bytes(t.media.card, CARD.w, CARD.h);
    if (!card && !STAGED) problems.push(`${t.media.card} is missing, and the page is live`);
    return {
      key: t.path.slice(1, -1), file: `${t.path.slice(1)}index.html`, title: t.title, desc: t.description, crumb: t.name, analytics: true, staged: STAGED, body: render(t),
      locale: {
        others: t.others, lang: t.lang, og: t.og, ogOther: words.filter(o => o !== t).map(o => o.og), card: t.card, cardAlt: t.cardAlt, cardImage: card ? SITE + t.media.card : undefined,
        alternates: words.map(o => [o.script, SITE + o.path]),
      },
    };
  });
  return {pages, problems};
}

// What must hold of the two pages as they ship: build-flagship.mjs adds these to its own.
export function check(pages, html, others) {
  const problems = [];
  const want = ['mac', ...CPU.flatMap(cpu => FILES.map(([kind]) => `linux-${cpu}-${kind}`)), ...Object.keys(STORES)];
  for (const pg of pages) {
    const h = html(pg), bad = what => problems.push(`${pg.file}: ${what}`);
    if (!h.includes(`<html lang="${pg.locale.lang}">`)) bad('its language is not on <html>');
    const dl = [...h.matchAll(/href="\/dl\/([^"]*)"/g)].map(m => m[1]);
    if (dl.join() !== [...want, ...want].join()) bad(`its /dl/ links are not macOS, the six Linux packages and the two stores, in the hero and again in the download section (${dl.join(', ')})`);
    if (/linux-packages"[^>]*href|href="\/#|send-link|type="email"/.test(h)) bad('sends someone to a part of the English page, or has its email form');
    if (/\{\{|\}\}/.test(h)) bad('a placeholder is left in it');
    // A store is reached by its badge, through the Worker, which counts it. Every other link to an app store would be counted by nobody.
    if (/apps\.apple\.com|play\.google\.com/.test(h)) bad('links a store past /dl/');
    const ids = [...h.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]), twice = ids.filter((id, i) => ids.indexOf(id) !== i);
    if (twice.length) bad(`an id is used twice: ${twice.join(', ')}`);
    for (const m of h.matchAll(/\b(?:src|href)="(https?:\/\/[^"]+)"/g)) if (/<(?:script|link rel="(?:stylesheet|preload)"|img)\b[^>]*$/.test(h.slice(0, m.index))) bad(`loads ${m[1]} from another host`);
    for (const f of ['/assets/site.css', '/assets/site.js', '/assets/top.js']) if (h.includes(f)) bad(`loads the English site's ${f}`);
    for (const p of pages) if (!h.includes(`<link rel="alternate" hreflang="${p.locale.alternates[pages.indexOf(p)][0]}" href="${SITE}${'/' + p.file.replace('index.html', '')}">`)) bad(`no alternate for ${p.file}`);
  }
  // Until they are announced, nothing that is already public says they are there.
  for (const [f, text] of others) for (const pg of pages) if (pg.staged && text.includes(SITE + '/' + pg.file.replace('index.html', ''))) problems.push(`${f}: names /${pg.key}/, which is staged`);
  return problems;
}
