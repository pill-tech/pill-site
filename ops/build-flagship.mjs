#!/usr/bin/env node
// Builds the pill.dev site from src/landing/ into public/.
//   node ops/build-flagship.mjs           write every generated file in public/ (see OUT below)
//   node ops/build-flagship.mjs --check   exit 0 iff public/ already matches src/landing/, byte for byte
// src/landing/ is the Creative Master's approved Round 5 source (build c23d9cbf), with the port's
// changes on top: /dl/mac and /dl/linux, the analytics hooks (data-track, data-demo-track,
// data-demo-change) and the update-check wording. The transforms are the approved src/build.mjs
// with --root: every local address starts at "/", so 404.html works on any unknown path.
// Each page also loads the site's cookieless analytics (public/assets/analytics.js, hand-written,
// workers/site-analytics) with a content-hash ?v=, except 404.html.
import {readFileSync as rd, writeFileSync as wr, mkdirSync, existsSync, readdirSync, statSync} from 'node:fs';
import {dirname, join, relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'src/landing');
const pub = join(root, 'public');
const read = f => rd(join(src, f), 'utf8');
const sha = s => createHash('sha256').update(s).digest('hex').slice(0, 8);

// Brand files are used as supplied. One lockup serves both themes: its Paper strokes take the text colour.
const svg = f => read('brand/' + f).trim().replace(/ width="[\d.]+" height="[\d.]+"/, '');
const themed = s => s.replaceAll('#F4F4F1', 'currentColor');
// The mascot's eyes get a group each, so they can blink.
const eye = s => s.replace(/(<ellipse cx="-?54" cy="72"[^>]*\/><circle[^>]*\/><circle[^>]*\/>)/g, '<g class="eye">$1</g>');
const quiet = s => s.replace(' role="img" aria-label="pill.dev"><title>pill.dev</title>', ' aria-hidden="true">');
const SVG = {
  LOCKUP: themed(svg('pill-dev-lockup-on-dark.svg')),
  WORDMARK: themed(svg('pill-dev-wordmark-on-dark.svg')).replace('<svg ', '<svg aria-hidden="true" '),
  PAL: quiet(eye(svg('pill-dev-mascot.svg'))),
};

// One face ships. No page sets code, so the brand's code face (JetBrains Mono) is not sent: --mono falls to the system's.
const face = '@font-face{font-family:"Instrument Sans";src:url(/fonts/InstrumentSans-latin.woff2) format("woff2");font-weight:400 700;font-stretch:75% 100%;font-display:swap}';
const cat = (dir, files) => files.map(f => read(`${dir}/${f}`)).join('\n');
const iife = (dir, files) => "(function(){'use strict';\n" + files.map(f => `// ${f}\n` + read(`${dir}/${f}`)).join('\n') + '\n})();\n';
const CSS = ['base.css', 'chrome.css', 'parts.css', 'app.css', 'hero.css', 'intro.css', 'minds.css', 'letter.css', 'places.css', 'dial.css', 'uses.css', 'texts.css', 'yours.css', 'faq.css', 'get.css', 'pages.css'];
const JS = ['base.js', 'motion.js', 'hero.js', 'dial.js', 'dl.js'];
for (const f of [...CSS.map(f => 'css/' + f), ...JS.map(f => 'js/' + f)]) if (!existsSync(join(src, f))) throw new Error(`src/landing/${f} is missing`);
const BUNDLES = {
  'assets/site.css': face + '\n' + cat('css', CSS),
  'assets/site.js': iife('js', JS),
};
// The site's own cookieless analytics (workers/site-analytics), hand-written in public/assets/.
const ANALYTICS = `<script defer src="/assets/analytics.js?v=${sha(rd(join(pub, 'assets/analytics.js'), 'utf8'))}"></script>`;

// What a browser's translation must leave alone: code and commands, and the product's name where it is read as a word.
// The name in prose is Pill, with a capital. The domain is pill.dev. The company's legal name is left whole.
const NAME = /(?<![@\w.\/-])(?:pill\.dev|Pill(?! Technologies))(?![\w\/-])/g;
function keep(html) {
  let out = '', code = 0;
  for (const part of html.split(/(<[^>]+>)/)) {
    if (part[0] !== '<') { out += code ? part : part.replace(NAME, '<span class="nm" translate="no">$&</span>'); continue; }
    const m = part.match(/^<(\/?)(code|pre|kbd|samp)\b/);
    if (m) code += m[1] ? -1 : 1;
    out += m && !m[1] ? part.replace(/^<\w+/, '$& translate="no"') : part;
  }
  return out;
}

// A note for whoever edits a page stays in the source: every comment but a placeholder is left out of what ships.
const bare = html => html.replace(/[ \t]*<!--(?![A-Z]+-->)[\s\S]*?-->\n?/g, '');

const DESC = 'Pill is a hive mind for your work and your life. Many AI agents share one memory, do the job from your computer and bring back only what needs your yes.';
const PAGES = [
  {key: 'home', file: 'index.html', title: 'Pill: a hive mind for your work and your life', desc: DESC, js: true, analytics: true},
  {key: 'privacy', file: 'privacy/index.html', title: 'Privacy policy: Pill', desc: 'How Pill Technologies OÜ handles personal data on pill.dev.', analytics: true},
  {key: 'terms', file: 'terms/index.html', title: 'Terms of use: Pill', desc: 'The terms for using the pill.dev website.', analytics: true},
  {key: '404', file: '404.html', title: 'Page not found: Pill', desc: 'This page does not exist.', noindex: true},
];
// The home page is written one section to a file, in the order the page reads.
const source = key => key === 'home'
  ? readdirSync(join(src, 'pages/home')).filter(f => f.endsWith('.html')).sort().map(f => read('pages/home/' + f)).join('\n')
  : read(`pages/${key}.html`);

const org = {
  '@context': 'https://schema.org', '@type': 'Organization', name: 'Pill Technologies OÜ', url: 'https://pill.dev',
  logo: 'https://pill.dev/icon-512.png', email: 'support@pill.dev', identifier: '17658519',
  address: {'@type': 'PostalAddress', streetAddress: 'Ahtri tn 12', postalCode: '15551', addressLocality: 'Tallinn', addressRegion: 'Harju maakond', addressCountry: 'EE'},
  sameAs: ['https://x.com/pilldotdev', 'https://github.com/pill-tech/pill'],
};

function page(pg) {
  const url = 'https://pill.dev/' + pg.file.replace(/index\.html$/, '');
  const fill = s => {
    let t = s.replaceAll('{{p}}', '/');
    for (const [k, v] of Object.entries(SVG)) t = t.replaceAll(`<!--${k}-->`, v);
    return t;
  };
  // A section link is a plain anchor on the home page and a link back to it from anywhere else.
  const home = pg.key === 'home' ? '' : '/';
  const nav = fill(keep(read('partials/header.html')).replaceAll('{{h}}', home));
  const body = fill(keep(bare(source(pg.key))));
  const foot = fill(keep(read('partials/footer.html')).replaceAll('{{h}}', home));
  const head = [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    // Says both modes are drawn before the stylesheet has arrived, so a first load in dark mode does not start on a white page.
    '<meta name="color-scheme" content="light dark">',
    `<title>${pg.title}</title>`,
    `<meta name="description" content="${pg.desc}">`,
    pg.noindex ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${url}">`,
    '<meta property="og:type" content="website">',
    `<meta property="og:url" content="${url}">`,
    `<meta property="og:title" content="${pg.key === 'home' ? 'Pill' : pg.title}">`,
    `<meta property="og:description" content="${pg.desc}">`,
    '<meta property="og:image" content="https://pill.dev/assets/og.png">',
    '<meta name="twitter:card" content="summary_large_image">',
    '<meta name="twitter:site" content="@pilldotdev">',
    '<link rel="preload" href="/fonts/InstrumentSans-latin.woff2" as="font" type="font/woff2" crossorigin>',
    `<link rel="stylesheet" href="/assets/site.css?v=${sha(BUNDLES['assets/site.css'])}">`,
    pg.js ? `<script defer src="/assets/site.js?v=${sha(BUNDLES['assets/site.js'])}"></script>` : '',
    pg.analytics ? ANALYTICS : '',
    '<link rel="icon" href="/favicon.ico" sizes="48x48">',
    '<link rel="icon" href="/favicon.svg" type="image/svg+xml">',
    '<link rel="icon" href="/favicon-32x32.png" sizes="32x32" type="image/png">',
    '<link rel="icon" href="/favicon-16x16.png" sizes="16x16" type="image/png">',
    '<link rel="apple-touch-icon" href="/apple-touch-icon.png">',
    '<link rel="manifest" href="/manifest.webmanifest">',
    '<meta name="theme-color" content="#121311" media="(prefers-color-scheme: dark)">',
    '<meta name="theme-color" content="#F4F4F1" media="(prefers-color-scheme: light)">',
    pg.key === 'home' ? `<script type="application/ld+json">\n${JSON.stringify(org, null, 2)}\n</script>` : '',
  ].filter(Boolean).join('\n');
  return `<!doctype html>\n<html lang="en">\n<head>\n${head}\n</head>\n<body class="p-${pg.key}">\n${nav}\n${body}\n${foot}\n</body>\n</html>\n`;
}

// Everything in src/landing/static/ is copied as it is: favicons, icons, manifest, fonts, og.png.
const walk = d => readdirSync(d).flatMap(f => statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]);
const OUT = {};
for (const f of walk(join(src, 'static'))) OUT[relative(join(src, 'static'), f)] = rd(f);
for (const [f, s] of Object.entries(BUNDLES)) OUT[f] = Buffer.from(s);
for (const pg of PAGES) OUT[pg.file] = Buffer.from(page(pg));

// What must hold of what ships, checked before anything is written.
const problems = [];
const tagRe = /<script defer src="\/assets\/analytics\.js\?v=[0-9a-f]{8}"><\/script>/g;
for (const pg of PAGES) {
  const html = OUT[pg.file].toString();
  const n = (html.match(tagRe) || []).length;
  if (n !== (pg.analytics ? 1 : 0)) problems.push(`${pg.file}: /assets/analytics.js?v= appears ${n} times, wants ${pg.analytics ? 1 : 0}`);
  if (pg.analytics && !html.includes(ANALYTICS)) problems.push(`${pg.file}: analytics.js ?v= is not the hash of public/assets/analytics.js`);
  // No script that runs inline (CSP script-src 'self'): every <script> has a src, or is JSON-LD data.
  for (const m of html.matchAll(/<script\b([^>]*)>/g)) if (!/\bsrc="\//.test(m[1]) && !/type="application\/ld\+json"/.test(m[1])) problems.push(`${pg.file}: inline script <script${m[1]}>`);
  if (/\son[a-z]+="/i.test(html)) problems.push(`${pg.file}: inline event handler attribute`);
  // Every local address starts at the root, so the 404 page resolves on any path.
  for (const m of html.matchAll(/\b(?:href|src)="([^"]*)"/g)) {
    const u = m[1];
    if (/^(?:https?:|mailto:|#|\/)/.test(u)) continue;
    problems.push(`${pg.file}: relative address ${u}`);
  }
  for (const m of html.matchAll(/\b(?:href|src)="(\/[^"#?]*)/g)) {
    const p = m[1].endsWith('/') ? m[1] + 'index.html' : m[1];
    if (p.startsWith('/dl/')) continue; // served by workers/site-analytics
    if (!OUT[p.slice(1)] && !existsSync(join(pub, p))) problems.push(`${pg.file}: ${m[1]} does not exist`);
  }
}
const home = OUT['index.html'].toString();
for (const os of ['mac', 'linux']) if (!home.includes(`href="/dl/${os}" data-os="${os}"`)) problems.push(`index.html: the ${os} download is not /dl/${os}`);
if (!/<span>Update check<\/span><b>Every 6 hours<\/b>/.test(home) || /Once a day/.test(home)) problems.push('index.html: the update check must read "Every 6 hours"');
if (/url\((?!\/|data:|"data:|'data:)/.test(BUNDLES['assets/site.css'])) problems.push('assets/site.css: a url() that is not root-relative');
if (problems.length) {
  console.error('build-flagship:\n  ' + problems.join('\n  '));
  process.exit(1);
}

if (process.argv.includes('--check')) {
  const stale = Object.entries(OUT).filter(([p, b]) => !existsSync(join(pub, p)) || !rd(join(pub, p)).equals(b)).map(([p]) => p);
  if (stale.length) {
    console.error(`build-flagship: out of date: ${stale.map(p => 'public/' + p).join(', ')}; run node ops/build-flagship.mjs`);
    process.exit(1);
  }
  console.log(`build-flagship: public/ matches src/landing/ (${Object.keys(OUT).length} files)`);
} else {
  for (const [p, b] of Object.entries(OUT)) {
    mkdirSync(dirname(join(pub, p)), {recursive: true});
    wr(join(pub, p), b);
    console.log(`public/${p}`, (b.length / 1024).toFixed(1) + ' KB');
  }
}
