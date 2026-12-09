#!/usr/bin/env node
// Builds the flagship landing page from src/flagship/ into public/.
//   node ops/build-flagship.mjs           write public/index.html, public/assets/flagship.{css,js}
//   node ops/build-flagship.mjs --check   exit 0 iff those files already match src/flagship/
// Both also stamp (or check) /assets/analytics.js?v=<hash> in the hand-written subpages.
// src/flagship/ is the Creative Master's approved source, copied verbatim; do not edit it here.
// Transforms mirror the approved flagship/build.mjs, with the font and script served as files
// (CSP script-src 'self') instead of inlined. SVGs come from public/assets/ (same bytes as the brand kit).
import {readFileSync as rd, writeFileSync as wr, existsSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pub = join(root, 'public');
const src = f => rd(join(root, 'src/flagship', f), 'utf8');
const has = f => existsSync(join(root, 'src/flagship', f));
const svg = p => rd(join(pub, 'assets', p), 'utf8').trim().replace(/ width="[\d.]+" height="[\d.]+"/, '');
// The mascot's eyes get a group each, so they can blink.
const eye = s => s.replace(/(<ellipse cx="-?54" cy="72"[^>]*\/><circle[^>]*\/><circle[^>]*\/>)/g, '<g class="eye">$1</g>');
// One lockup and one wordmark serve both themes: their Paper strokes take the text colour.
const themed = s => s.replaceAll('#F4F4F1', 'currentColor');
const assets = {
  LOCKUP: themed(svg('pill-dev-lockup-on-dark.svg')),
  WORDMARK: themed(svg('pill-dev-wordmark-on-dark.svg')).replace('<svg ', '<svg aria-hidden="true" '),
  LOCKUP2: eye(themed(svg('pill-dev-lockup-on-dark.svg'))).replaceAll('lkd', 'lkf').replace(' role="img" aria-label="pill.dev"><title>pill.dev</title>', ' aria-hidden="true">'),
  PAL: eye(svg('pill-dev-mascot.svg')).replace(' role="img" aria-label="pill.dev"><title>pill.dev</title>', ' aria-hidden="true">'),
};

const CSS = ['base.css', 'board.css', 'tiles.css', 'need.css', 'post.css', 'below.css', 'get.css'];
const JS = ['kit.js', 'data.js', 'sim.js', 'tiles.js', 'need.js', 'gfx.js', 'post.js', 'you.js', 'below.js', 'get.js', 'main.js'];
for (const f of [...CSS, ...JS, 'index.html']) if (!has(f)) throw new Error(`src/flagship/${f} is missing`);

const face = '@font-face{font-family:"Instrument Sans";src:url(/fonts/InstrumentSans-latin.woff2) format("woff2");font-weight:400 700;font-stretch:75% 100%;font-display:block}';
const css = face + '\n' + CSS.map(src).join('\n');
const js = "(function(){'use strict';\n" + JS.map(f => `// ${f}\n` + src(f)).join('\n') + '\n})();\n';
// The site's own cookieless analytics (workers/site-analytics), hand-written in public/assets/.
const analyticsJs = rd(join(pub, 'assets/analytics.js'), 'utf8');

let body = src('index.html')
  .replace('<!--BELOW-->', () => ['below.html', 'get.html'].filter(has).map(src).join('\n'))
  .replace('<!--FOOT-->', () => (has('foot.html') ? src('foot.html') : ''));
for (const [k, v] of Object.entries(assets)) body = body.replaceAll(`<!--${k}-->`, v);

const v = s => createHash('sha256').update(s).digest('hex').slice(0, 8);
const title = 'pill.dev: an open-source hive mind for your projects';
const desc = 'An open-source hive mind that builds, ships, markets, and runs your projects end to end.';
const org = {
  '@context': 'https://schema.org',
  '@type': 'Organization',
  name: 'Pill Technologies OÜ',
  url: 'https://pill.dev',
  logo: 'https://pill.dev/icon-512.png',
  email: 'support@pill.dev',
  identifier: '17658519',
  address: {
    '@type': 'PostalAddress',
    streetAddress: 'Ahtri tn 12',
    postalCode: '15551',
    addressLocality: 'Tallinn',
    addressRegion: 'Harju maakond',
    addressCountry: 'EE',
  },
  sameAs: ['https://x.com/pilldotdev', 'https://github.com/pill-tech/pill'],
};
const head = [
  '<meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width,initial-scale=1">',
  `<title>${title}</title>`,
  `<meta name="description" content="${desc}">`,
  '<link rel="canonical" href="https://pill.dev/">',
  '<meta property="og:type" content="website">',
  '<meta property="og:url" content="https://pill.dev/">',
  '<meta property="og:title" content="pill.dev">',
  `<meta property="og:description" content="${desc}">`,
  '<meta property="og:image" content="https://pill.dev/assets/og.png">',
  '<meta name="twitter:card" content="summary_large_image">',
  '<meta name="twitter:site" content="@pilldotdev">',
  '<link rel="preload" href="/fonts/InstrumentSans-latin.woff2" as="font" type="font/woff2" crossorigin>',
  `<link rel="stylesheet" href="/assets/flagship.css?v=${v(css)}">`,
  `<script defer src="/assets/flagship.js?v=${v(js)}"></script>`,
  `<script defer src="/assets/analytics.js?v=${v(analyticsJs)}"></script>`,
  '<link rel="icon" href="/favicon.ico" sizes="48x48">',
  '<link rel="icon" href="/favicon.svg" type="image/svg+xml">',
  '<link rel="icon" href="/favicon-32x32.png" sizes="32x32" type="image/png">',
  '<link rel="icon" href="/favicon-16x16.png" sizes="16x16" type="image/png">',
  '<link rel="apple-touch-icon" href="/apple-touch-icon.png">',
  '<link rel="manifest" href="/manifest.webmanifest">',
  '<meta name="theme-color" content="#121311" media="(prefers-color-scheme: dark)">',
  '<meta name="theme-color" content="#F4F4F1" media="(prefers-color-scheme: light)">',
  `<script type="application/ld+json">\n${JSON.stringify(org, null, 2)}\n</script>`,
].join('\n');
const html = `<!doctype html>\n<html lang="en">\n<head>\n${head}\n</head>\n<body>${body}</body>\n</html>\n`;

// The hand-written subpages load the same analytics.js, with the same ?v=, so they never
// get a stale copy from the 1 h /assets/* cache. Each must already have the tag.
const analyticsTag = `<script defer src="/assets/analytics.js?v=${v(analyticsJs)}"></script>`;
const stamped = {};
for (const p of ['privacy/index.html', 'terms/index.html']) {
  const page = rd(join(pub, p), 'utf8');
  const re = /<script defer src="\/assets\/analytics\.js(\?v=[0-9a-f]{8})?"><\/script>/g;
  if ((page.match(re) || []).length !== 1) throw new Error(`public/${p} needs exactly one /assets/analytics.js script tag`);
  stamped[p] = page.replace(re, analyticsTag);
}

const out = {'index.html': html, 'assets/flagship.css': css, 'assets/flagship.js': js, ...stamped};
if (process.argv.includes('--check')) {
  const stale = Object.entries(out).filter(([p, s]) => !existsSync(join(pub, p)) || rd(join(pub, p), 'utf8') !== s).map(([p]) => p);
  if (stale.length) {
    console.error(`build-flagship: out of date: ${stale.map(p => 'public/' + p).join(', ')}; run node ops/build-flagship.mjs`);
    process.exit(1);
  }
  console.log('build-flagship: public/ matches src/flagship/');
} else {
  for (const [p, s] of Object.entries(out)) {
    wr(join(pub, p), s);
    console.log(`public/${p}`, (Buffer.byteLength(s) / 1024).toFixed(1) + ' KB');
  }
}
