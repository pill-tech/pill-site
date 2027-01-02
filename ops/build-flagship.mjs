#!/usr/bin/env node
// Builds the pill.dev site from src/landing/ into public/.
//   node ops/build-flagship.mjs           write every generated file in public/ (see OUT below)
//   node ops/build-flagship.mjs --check   exit 0 iff public/ already matches src/landing/, byte for byte
// src/landing/ is the site source with /dl/mac and the six /dl/linux-<cpu>-<format> links, the analytics hooks
// (data-track, data-demo-track, data-demo-change) and the update-check wording.
// Every local address starts at "/", so 404.html works on any unknown path.
// Each page also loads the site's cookieless analytics (public/assets/analytics.js, hand-written,
// workers/site-analytics) with a content-hash ?v=, except 404.html.
// Every page loads assets/top.js: the bar's theme toggle (kept in memory, never stored), its phone menu, and its edge once the page moves under it (the bar stays without it).
// For search engines and AI answer engines it also writes robots.txt, sitemap.xml (its dates kept in
// ops/lastmod.json), llms.txt (src/landing/llms.md, with the questions taken from the FAQ section) and
// JSON-LD on each indexed page. The FAQ markup is read from the FAQ section itself, so it never drifts from it.
import {readFileSync as rd, writeFileSync as wr, mkdirSync, existsSync, readdirSync, statSync} from 'node:fs';
import {dirname, join, relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {esc, integrations} from './integrations-pages.mjs';
import {check as checkLocales, locales} from './locale-pages.mjs';
import {sandboxes, UNBOUND} from './sandboxes-page.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'src/landing');
const pub = join(root, 'public');
const read = f => rd(join(src, f), 'utf8');
const sha = s => createHash('sha256').update(s).digest('hex').slice(0, 8);

// Brand files are used as supplied. The bar and the footer show the lockup as a file per theme (static/assets/pill-dev-lockup-on-*.svg);
// the 404 page draws the mascot inline.
const svg = f => read('brand/' + f).trim().replace(/ width="[\d.]+" height="[\d.]+"/, '');
// The mascot's eyes get a group each, so they can blink.
const eye = s => s.replace(/(<ellipse cx="-?54" cy="72"[^>]*\/><circle[^>]*\/><circle[^>]*\/>)/g, '<g class="eye">$1</g>');
const quiet = s => s.replace(' role="img" aria-label="pill.dev"><title>pill.dev</title>', ' aria-hidden="true">');
const SVG = {
  PAL: quiet(eye(svg('pill-dev-mascot.svg'))),
};

// Two faces ship: Instrument Sans for everything, and the brand's code face, JetBrains Mono, for the install command.
const face = '@font-face{font-family:"Instrument Sans";src:url(/fonts/InstrumentSans-latin.woff2) format("woff2");font-weight:400 700;font-stretch:75% 100%;font-display:swap}\n'
  + '@font-face{font-family:"JetBrains Mono";src:url(/fonts/JetBrainsMono-latin.woff2) format("woff2");font-weight:400 700;font-display:swap}';
const cat = (dir, files) => files.map(f => read(`${dir}/${f}`)).join('\n');
const iife = (dir, files) => "(function(){'use strict';\n" + files.map(f => `// ${f}\n` + read(`${dir}/${f}`)).join('\n') + '\n})();\n';
// The stylesheet is site.css, then a file for each part of the home page that has its own (the hero's field, the film, a
// project's threads, the list they cross out, the dial, the catalogue, the three chats), then the pages beside it.
// The home page's scripts run as five groups, each in a scope of its own behind its own guard, so an error in one can never stop
// the download for this machine: the demos (workbook.js, the .xlsx export; site.js; mind.js, the list the
// threads cross out; dial.js, the example of a project's rules; tools.js, the catalogue; projects.js, the six projects and their threads), film.js
// (the film, opened in the page), field.js (the hero's moving field), texts.js (the three chats), dl.js (this machine's
// download, and the Linux packages).
// Each group gets the same two helpers, $ and $$; an error is thrown again on its own, so the console still shows it.
const CSS = ['site.css', 'field.css', 'film.css', 'projects.css', 'mind.css', 'dial.css', 'tools.css', 'texts.css', 'pages.css'];
const JS = [['workbook.js', 'site.js', 'mind.js', 'dial.js', 'tools.js', 'projects.js'], ['film.js'], ['field.js'], ['texts.js'], ['dl.js']];
const TOP = ['top.js'];
for (const f of [...CSS.map(f => 'css/' + f), ...JS.flat().map(f => 'js/' + f), ...TOP.map(f => 'js/' + f)]) if (!existsSync(join(src, f))) throw new Error(`src/landing/${f} is missing`);
const HELPERS = 'const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];\n';
const guarded = (dir, files) => "(function(){'use strict';\n" + HELPERS + 'try{\n' + files.map(f => `// ${f}\n` + read(`${dir}/${f}`)).join('\n') + '\n}catch(e){setTimeout(()=>{throw e})}\n})();\n';
// The pages under /integrations/ (all but QuickBooks', written by hand) are made from src/landing/data/integrations-*.json and two
// templates by ops/integrations-pages.mjs. Their stylesheet and the directory's script are files of their own, which no other page loads.
const DATA = f => JSON.parse(read(`data/integrations-${f}.json`));
const INT = integrations({manifest: DATA('manifest'), icons: DATA('icons'), copy: DATA('copy'), hub: read('pages/integrations/index.html'), detail: read('pages/integrations/_detail.html')});
// /zh/ and /zh-tw/ (ops/locale-pages.mjs) load a stylesheet and a script of their own, and none of the files above.
const LOCALES = locales({
  words: ['zh-cn', 'zh-tw'].map(f => JSON.parse(read(`locales/${f}.json`))),
  parts: Object.fromEntries(['page', 'files', 'away', 'phone', 'others', 'cmd'].map(f => [f, read(`pages/zh/_${f}.html`)])),
  file: p => existsSync(join(src, 'static', p)) ? rd(join(src, 'static', p)) : undefined,
});
// The sandbox field report: its page and the one file of measurements it is filled from (ops/sandboxes-page.mjs).
const SBX_DATA = read('pages/sandboxes/data/benchmarks.json');
const SBX = sandboxes({html: read('pages/sandboxes/index.html'), data: JSON.parse(SBX_DATA), has: p => existsSync(join(src, 'static', p))});
const BUNDLES = {
  'assets/site.css': face + '\n' + cat('css', CSS),
  'assets/site.js': JS.map(g => guarded('js', g)).join(''),
  'assets/top.js': iife('js', TOP),
  'assets/integrations.css': read('css/integrations.css'),
  'assets/integrations.js': guarded('js', ['integrations.js']),
  // The engineering essay's own stylesheet and script, which no other page loads: a change to them moves no other page.
  'assets/architecture.css': read('css/architecture.css'),
  'assets/architecture.js': guarded('js', ['architecture.js']),
  'assets/zh.css': read('css/zh.css'),
  'assets/zh.js': iife('js', ['zh.js']),
  // The same for the sandbox field report.
  'assets/sandboxes.css': read('css/sandboxes.css'),
  'assets/sandboxes.js': guarded('js', ['sandboxes.js']),
  'assets/integrations.svg': INT.sprite,
  'assets/integrations.json': INT.index,
};
// How many integrations are built in, how many ask for no sign-in and how many connect each way, wherever a page says it.
const counted = (s, n = INT) => s
  .replaceAll('{{count}}', n.count)
  .replaceAll('{{open}}', n.open)
  .replaceAll('{{cli}}', n.cli)
  .replaceAll('{{localMcp}}', n.localMcp)
  .replaceAll('{{hostedMcp}}', n.hostedMcp)
  .replaceAll('{{mcp}}', n.mcp)
  .replaceAll('{{listed}}', INT.count)
  .replaceAll('{{release}}', n.release);
// The essay counts what the stable v1.0.3 offers (pill-tech/pill at f62830b15b44, without the two the hub holds back). The site's own data is
// still v1.0.1's: a sync would change the home page, the directory and the comparisons, which are held as they are until 9 January 2027 to be
// measured. That sync takes the counts out, and the essay's line on what the directory describes.
const SHIPPED = {release: 'v1.0.3', count: 247, open: 80, cli: 121, localMcp: 25, hostedMcp: 101, mcp: 126};
const versioned = f => `/${f}?v=${sha(BUNDLES[f])}`;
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

const DESC = `Free, open-source AI workspace for macOS and Linux. Every project is its own hive mind with shared memory, parallel threads, and ${INT.count} built-in integrations.`;
const PAGES = [
  {key: 'home', file: 'index.html', title: 'Pill: what if all your agents operated as a singular hive mind?', desc: DESC, js: true, analytics: true},
  {key: 'privacy', file: 'privacy/index.html', title: 'Privacy policy: Pill', crumb: 'Privacy policy', desc: 'How Pill Technologies OÜ handles personal data across Pill, pill.dev, pill.link, and oauth.pill.dev, and your rights.', analytics: true},
  {key: 'support', file: 'support/index.html', title: 'Support: Pill', crumb: 'Support', desc: 'Get help with Pill: Discord, email, GitHub issues, docs, and pairing your phone.', analytics: true},
  {key: 'terms', file: 'terms/index.html', title: 'Terms of use and End-User License Agreement (EULA): Pill', crumb: 'Terms of use and EULA', desc: 'The terms for using Pill and pill.dev, and the End-User License Agreement (EULA) for the Pill software.', analytics: true},
  {key: 'use-cases/local-first-ai-workspace', file: 'use-cases/local-first-ai-workspace/index.html', title: 'Local-first AI workspace with shared memory: Pill', crumb: 'Local-first AI workspace', desc: 'Self-host Pill on macOS or Linux. See what your Hub stores, what AI providers receive and how agents share project memory.', analytics: true},
  {key: 'compare/desktop-agents', file: 'compare/desktop-agents/index.html', title: 'Pill vs Claude Desktop, Claude Code, Cursor and Goose', crumb: 'Compare desktop AI agents', desc: 'Compare Pill, Claude Desktop and Claude Code, Cursor (now Grok Build), and Goose across shared memory, models, MCP, approvals and local storage.', analytics: true},
  {key: 'compare/self-hosted-ai-workspaces', file: 'compare/self-hosted-ai-workspaces/index.html', title: 'Pill vs OpenClaw, AnythingLLM and LibreChat', crumb: 'Compare self-hosted AI workspaces', desc: 'Compare Pill, OpenClaw, AnythingLLM and LibreChat across shared memory, AI models, MCP integrations, approvals, storage and telemetry.', analytics: true},
  // deferLlms: indexed, but left out of llms.txt (and Support) until 9 January 2027, while what those two lead to is being measured.
  // article: what its JSON-LD says beside the page's own words. Its date is the day the page says it was checked.
  {key: 'compare/agent-workflows', file: 'compare/agent-workflows/index.html', title: 'Pill vs. CrewAI and Devin: AI agent workflows', crumb: 'Compare AI agent workflows', desc: 'Compare Pill, CrewAI and Devin on one bug, from report to release: where you report it, who runs the handoffs, how failed tests loop back and who signs off.', analytics: true, deferLlms: true,
    article: {headline: 'Compare AI agent workflows: Pill vs. CrewAI and Devin', date: '2026-12-28', about: [{name: 'CrewAI', url: 'https://docs.crewai.com/'}, {name: 'Devin', url: 'https://docs.devin.ai/'}]}},
  {key: 'compare/open-source-agent-workspaces', file: 'compare/open-source-agent-workspaces/index.html', title: 'Pill vs Claude Desktop, Devin Desktop, n8n Werk and Pi Roam', crumb: 'Compare AI agent workspaces', desc: 'Compare open-source workspaces Pill, n8n Werk and Pi Roam with Claude Desktop and Devin Desktop: models, MCP, sandboxing, platforms and telemetry.', analytics: true, deferLlms: true, css: true,
    article: {headline: 'Compare AI agent workspaces: Pill vs Claude Desktop, Devin Desktop, n8n Werk and Pi Roam', date: '2026-12-29', about: [{name: 'Claude Desktop', url: 'https://claude.com/download'}, {name: 'Devin Desktop', url: 'https://devin.ai/desktop'}, {name: 'n8n Werk', url: 'https://github.com/n8n-io/werk'}, {name: 'Pi Roam', url: 'https://pi.dev/roam'}]}},
  {key: 'compare/multi-agent-coding-workspaces', file: 'compare/multi-agent-coding-workspaces/index.html', title: 'Pill vs Orca, Chord, OpenCode and Substate', crumb: 'Compare multi-agent coding workspaces', desc: 'Compare Pill, Orca, Chord, OpenCode and Substate across multi-CLI workflows, shared memory, MCP, sandboxing, platforms and telemetry.', analytics: true, deferLlms: true, css: true,
    article: {headline: 'Compare multi-agent coding workspaces: Pill vs Orca, Chord, OpenCode and Substate', date: '2026-12-31', about: [{name: 'Orca', url: 'https://orca.dev/'}, {name: 'Chord', url: 'https://chord.xerus.ai/'}, {name: 'OpenCode', url: 'https://opencode.ai/'}, {name: 'Substate', url: 'https://substate.dev/'}]}},
  // `published` is the day it goes live (YYYY-MM-DD), for the article's structured data. It is set with the release that takes it live.
  {key: 'architecture', file: 'architecture/index.html', title: 'Pill architecture: local-first hub, libkrun microVMs', crumb: 'Architecture', desc: 'How Pill splits a single-writer SQLite hub from Rust nodes, isolates agents in zero-credential libkrun microVMs and signs releases on hardware YubiKeys.', analytics: true, essay: true, published: '2026-12-29'},
  // Its own share card, stylesheet and script, and its words from SBX. `published` is set with its release, as the architecture page's is. deferLlms: out of llms.txt until 9 January 2027, as the comparisons are.
  {key: 'sandboxes', file: 'sandboxes/index.html', title: 'Pill sandboxes: start times, prices and an open plugin API', crumb: 'Sandboxes', desc: 'Measured start times, the cost of 100 agent-hours and what each of nine cloud sandbox providers can do in Pill, beside local microVMs and your own servers.', analytics: true, deferLlms: true, sandboxes: true, published: '2027-01-02', body: SBX.body,
    og: {image: 'https://pill.dev/sandboxes/og.png', width: '1200', height: '630', alt: 'One workspace, every sandbox. A Pill hub starts agents on your own machine, or through sandbox:auto on your servers and nine clouds.'}},
  ...INT.pages,
  // Intuit's app listing opens these three around a QuickBooks sign-in, so none of them loads the analytics script.
  {key: 'integrations/quickbooks', file: 'integrations/quickbooks/index.html', title: 'QuickBooks Online: Pill', crumb: 'QuickBooks Online', desc: 'Connect QuickBooks Online to Pill: how sign-in works, what Pill can reach, and where your data goes.'},
  {key: 'integrations/quickbooks/disconnect', file: 'integrations/quickbooks/disconnect/index.html', title: 'Disconnect QuickBooks Online: Pill', crumb: 'Disconnect QuickBooks', desc: 'How to disconnect QuickBooks Online from Pill, in Pill or in QuickBooks.'},
  {key: 'integrations/quickbooks/reconnect', file: 'integrations/quickbooks/reconnect/index.html', title: 'Connect or reconnect QuickBooks Online: Pill', crumb: 'Connect or reconnect QuickBooks', desc: 'How to connect QuickBooks Online to Pill, or sign in again when access has ended.'},
  ...LOCALES.pages,
  {key: '404', file: '404.html', title: 'Page not found: Pill', desc: 'This page does not exist.', noindex: true},
];
// The pages above a page, nearest last: /integrations/quickbooks/ for /integrations/quickbooks/disconnect/.
const above = pg => PAGES.filter(p => pg.key.startsWith(p.key + '/')).sort((a, b) => a.key.length - b.key.length);
// The home page is written one section to a file, in the order the page reads. A page with pages under it is a folder's index.html,
// and so is every page inside a folder.
const source = key => key === 'home'
  ? readdirSync(join(src, 'pages/home')).filter(f => f.endsWith('.html')).sort().map(f => read('pages/home/' + f)).join('\n')
  : read(key.includes('/') ? `pages/${key}/index.html` : `pages/${key}.html`);

const SITE = 'https://pill.dev';
const OG = {image: SITE + '/assets/og.png', width: '1200', height: '630', alt: 'pill.dev: What if all your agents operated as a singular hive mind? A woven capsule at the centre of a field of strands.'};

// The questions, as a page shows them: each <summary> and the <p> under it, tags taken out.
const ENT = {amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: '\u00a0'};
const text = h => h.replace(/<[^>]+>/g, '').replace(/&(#\d+|#x[0-9a-f]+|\w+);/gi, (m, e) =>
  e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e] ?? m).replace(/\s+/g, ' ').trim();
// An entity text() does not know survives it: the build stops on one (below) rather than ship "&rsquo;" to crawlers.
const ENT_LEFT = /&(?:#\d+|#x[0-9a-f]+|\w+);/i;
const questions = html => [...counted(html).matchAll(/<details\b[^>]*>\s*<summary\b[^>]*>([\s\S]*?)<\/summary>\s*<p>([\s\S]*?)<\/p>\s*<\/details>/g)]
  .map(m => ({q: text(m[1]), a: text(m[2])}));
const FAQ = questions(read('pages/home/10-faq.html'));

const ORG_ID = SITE + '/#organization', SITE_ID = SITE + '/#website';
const org = {
  '@type': 'Organization', '@id': ORG_ID, name: 'Pill Technologies OÜ', url: SITE,
  logo: SITE + '/icon-512.png', email: 'support@pill.dev', identifier: '17658519',
  address: {'@type': 'PostalAddress', streetAddress: 'Ahtri tn 12', postalCode: '15551', addressLocality: 'Tallinn', addressRegion: 'Harju maakond', addressCountry: 'EE'},
  sameAs: ['https://x.com/pilldotdev', 'https://github.com/pill-tech', 'https://github.com/pill-tech/pill'],
};
const website = {'@type': 'WebSite', '@id': SITE_ID, name: 'Pill', alternateName: 'pill.dev', url: SITE + '/', inLanguage: 'en', publisher: {'@id': ORG_ID}};
const faqPage = (faq, url) => ({'@type': 'FAQPage', '@id': url + '#faq', url, isPartOf: {'@id': SITE_ID},
  mainEntity: faq.map(f => ({'@type': 'Question', name: f.q, acceptedAnswer: {'@type': 'Answer', text: f.a}}))});
function graph(pg, url) {
  if (pg.key === 'home') return [
    org, website,
    {'@type': 'SoftwareApplication', '@id': SITE + '/#software', name: 'Pill', description: pg.desc, url: SITE + '/',
      applicationCategory: 'BusinessApplication', operatingSystem: 'macOS, Linux',
      license: 'https://opensource.org/licenses/MIT', downloadUrl: SITE + '/#download', image: OG.image,
      offers: {'@type': 'Offer', price: '0', priceCurrency: 'USD'}, publisher: {'@id': ORG_ID}},
    faqPage(FAQ, SITE + '/'),
  ];
  if (pg.locale) return [
    {'@type': 'WebPage', '@id': url, url, name: pg.title, description: pg.desc, inLanguage: pg.locale.lang, isPartOf: {'@id': SITE_ID}, publisher: {'@id': ORG_ID}, about: {'@id': url + '#software'}, breadcrumb: {'@id': url + '#breadcrumb'}},
    {'@type': 'SoftwareApplication', '@id': url + '#software', name: 'Pill', description: pg.desc, url, inLanguage: pg.locale.lang,
      applicationCategory: 'BusinessApplication', operatingSystem: 'macOS, Linux',
      license: 'https://opensource.org/licenses/MIT', downloadUrl: url + '#download', image: pg.locale.cardImage ?? OG.image,
      offers: {'@type': 'Offer', price: '0', priceCurrency: 'USD'}, publisher: {'@id': ORG_ID}},
    {'@type': 'BreadcrumbList', '@id': url + '#breadcrumb', itemListElement: [
      {'@type': 'ListItem', position: 1, name: 'Pill', item: SITE + '/'},
      {'@type': 'ListItem', position: 2, name: pg.crumb, item: url},
    ]},
  ];
  // The directory lists every integration. A page of one says what it is about, and its steps as a HowTo, word for word as it shows them.
  const list = {'@type': 'ItemList', '@id': url + '#list', numberOfItems: INT.count, itemListElement: (pg.items || []).map((e, i) => ({'@type': 'ListItem', position: i + 1, name: e.name, url: `${url}${e.slug}/`}))};
  const extra = pg.ig === 'hub' ? {'@type': 'CollectionPage', mainEntity: list}
    : pg.ig ? {about: [{'@id': SITE + '/#software'}, {'@type': 'Thing', name: pg.crumb}], mainEntity: {'@id': url + '#setup'}} : {};
  // The essay is an article under its full title, which the page shows whole beneath its name.
  if (pg.essay) Object.assign(extra, {'@type': 'TechArticle', headline: text(source(pg.key).match(/<p class="arch-say">([\s\S]*?)<\/p>/)[1]), mainEntityOfPage: url, about: {'@id': SITE + '/#software'},
    author: {'@type': 'Organization', '@id': ORG_ID, name: org.name, url: SITE}, image: OG.image, isAccessibleForFree: true, ...(pg.published && {datePublished: pg.published})});
  const howTo = {'@type': 'HowTo', '@id': url + '#setup', name: pg.setup, inLanguage: 'en', step: (pg.steps || []).map((t, i) => ({'@type': 'HowToStep', position: i + 1, text: t}))};
  const trail = {'@type': 'BreadcrumbList', '@id': url + '#breadcrumb', itemListElement: [
    {'@type': 'ListItem', position: 1, name: 'Home', item: SITE + '/'},
    ...[...above(pg), pg].map((p, i) => ({'@type': 'ListItem', position: i + 2, name: p.crumb, item: pageUrl(p)})),
  ]};
  // The field report is an article about a dataset: every run behind it, in one file beside the page.
  if (pg.sandboxes) return [
    {'@type': 'TechArticle', '@id': url + '#article', url, mainEntityOfPage: url, headline: 'One workspace, every sandbox', description: pg.desc, inLanguage: 'en',
      ...(pg.published && {datePublished: pg.published}), dateModified: [SBX.until, pg.published ?? ''].sort().at(-1), isPartOf: {'@id': SITE_ID}, author: {'@type': 'Organization', '@id': ORG_ID, name: org.name, url: SITE}, publisher: {'@id': ORG_ID},
      image: pg.og.image, isAccessibleForFree: true, about: {'@id': SITE + '/#software'}, mainEntity: {'@id': url + '#data'}},
    {'@type': 'Dataset', '@id': url + '#data', name: 'Pill sandbox start times and prices', description: `Start times of cloud, self-hosted and local sandboxes measured in Pill from ${SBX.date} to ${SBX.until}, with list prices and capabilities for nine cloud providers.`, url: url + '#benchmarks',
      dateModified: SBX.until, temporalCoverage: `${SBX.date}/${SBX.until}`, version: SBX.release.version, license: 'https://opensource.org/licenses/MIT', isAccessibleForFree: true, creator: {'@type': 'Organization', '@id': ORG_ID, name: org.name, url: SITE},
      variableMeasured: ['Cold start', 'Wake', 'Hourly price', 'Largest size'], distribution: {'@type': 'DataDownload', encodingFormat: 'application/json', contentUrl: url + 'benchmarks.json'}},
    trail,
  ];
  if (pg.article) return [
    {'@type': 'TechArticle', '@id': url + '#article', url, mainEntityOfPage: url, headline: pg.article.headline, description: pg.desc, inLanguage: 'en',
      datePublished: pg.article.date, dateModified: pg.article.date, isPartOf: {'@id': SITE_ID}, publisher: {'@id': ORG_ID},
      about: [{'@id': SITE + '/#software'}, ...pg.article.about.map(a => ({'@type': 'SoftwareApplication', ...a}))]},
    trail,
    faqPage(questions(source(pg.key)), url),
  ];
  return [
    {'@type': 'WebPage', '@id': url, url, name: pg.crumb, description: pg.desc, inLanguage: 'en', isPartOf: {'@id': SITE_ID}, publisher: {'@id': ORG_ID}, breadcrumb: {'@id': url + '#breadcrumb'}, ...extra},
    trail,
    ...(pg.ig === 'detail' ? [howTo] : []),
  ];
}
// JSON in a <script> element: "<" is written as \u003c, so no string in it can close the element.
const ld = (pg, url) => `<script type="application/ld+json">\n${JSON.stringify({'@context': 'https://schema.org', '@graph': graph(pg, url)}, null, 2).replaceAll('<', '\\u003c')}\n</script>`;

// A drawing's words for a screen reader are its own <desc>, so the page and the drawing never tell two stories.
const DRAWN = {d1: 'exp03-d1-state-vs-execution', d2: 'exp03-d2-libkrun-egress', d3: 'exp03-d3-yubikey-supply-chain'};
const drawn = Object.entries(DRAWN).map(([k, f]) => [`{{${k}}}`, esc(text(read(`static/assets/architecture/${f}-dark.svg`).match(/<desc[^>]*>([\s\S]*?)<\/desc>/)[1]))]);

const pageUrl = pg => SITE + '/' + pg.file.replace(/index\.html$/, '');
function page(pg) {
  const L = pg.locale, ogTitle = L ? L.card : pg.key === 'home' ? 'Pill' : pg.title;
  // A page's own share card, where it has one: a Chinese page's is in its locale file, the field report's in PAGES.
  const og = L ? {...OG, image: L.cardImage ?? OG.image, alt: esc(L.cardAlt)} : pg.og ?? OG;
  const url = pageUrl(pg);
  const fill = s => {
    let t = counted(s, pg.essay ? SHIPPED : INT).replaceAll('{{p}}', '/').replaceAll('{{sprite}}', versioned('assets/integrations.svg')).replaceAll('{{index}}', versioned('assets/integrations.json'));
    for (const [k, v] of Object.entries(SVG)) t = t.replaceAll(`<!--${k}-->`, v);
    for (const [k, v] of drawn) t = t.replaceAll(k, () => v);
    return t;
  };
  // A section link is a plain anchor on the home page and a link back to it from anywhere else.
  const home = pg.key === 'home' ? '' : '/';
  // "Integrations" in the bar is that section on the home page, and the directory from anywhere else.
  const nav = fill(keep(read('partials/header.html')).replaceAll('{{i}}', home ? '/integrations/' : '#integrations').replaceAll('{{h}}', home));
  const body = fill(keep(bare(pg.body ?? source(pg.key))));
  const foot = fill(keep(read('partials/footer.html')).replaceAll('{{h}}', home));
  // A page in Chinese is one template with its own bar and footer. Its script comes first and is not deferred: it names the device before the
  // page is drawn, so the first button is the right one from the first frame.
  const [ground, paper] = L ? ['#121311', '#f4f4f1'] : ['#0d0e0e', '#f9f8f4'];
  const head = [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">',
    // Says both modes are drawn before the stylesheet has arrived, so a first load in dark mode does not start on a white page.
    '<meta name="color-scheme" content="light dark">',
    `<title>${esc(pg.title)}</title>`,
    `<meta name="description" content="${esc(pg.desc)}">`,
    pg.noindex ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${url}">`,
    ...(L ? L.alternates.map(([lang, href]) => `<link rel="alternate" hreflang="${lang}" href="${href}">`) : []),
    `<meta property="og:type" content="${pg.essay || pg.sandboxes ? 'article' : 'website'}">`,
    `<meta property="og:url" content="${url}">`,
    '<meta property="og:site_name" content="Pill">',
    `<meta property="og:locale" content="${L ? L.og : 'en_US'}">`,
    ...(L ? L.ogOther.map(o => `<meta property="og:locale:alternate" content="${o}">`) : []),
    `<meta property="og:title" content="${esc(ogTitle)}">`,
    `<meta property="og:description" content="${esc(pg.desc)}">`,
    `<meta property="og:image" content="${og.image}">`,
    `<meta property="og:image:width" content="${og.width}">`,
    `<meta property="og:image:height" content="${og.height}">`,
    `<meta property="og:image:alt" content="${og.alt}">`,
    '<meta name="twitter:card" content="summary_large_image">',
    '<meta name="twitter:site" content="@pilldotdev">',
    `<meta name="twitter:title" content="${esc(ogTitle)}">`,
    `<meta name="twitter:description" content="${esc(pg.desc)}">`,
    `<meta name="twitter:image" content="${og.image}">`,
    `<meta name="twitter:image:alt" content="${og.alt}">`,
    '<link rel="preload" href="/fonts/InstrumentSans-latin.woff2" as="font" type="font/woff2" crossorigin>',
    ...(L ? [`<script src="${versioned('assets/zh.js')}"></script>`, `<link rel="stylesheet" href="${versioned('assets/zh.css')}">`] : [
      `<link rel="stylesheet" href="/assets/site.css?v=${sha(BUNDLES['assets/site.css'])}">`,
      `<script defer src="/assets/top.js?v=${sha(BUNDLES['assets/top.js'])}"></script>`,
    ]),
    // A page's few rules of its own (page.css beside it), where one in site.css would move the ?v= on every page.
    pg.css ? `<style>\n${read(`pages/${pg.key}/page.css`).replace(/[ \t]*\/\*[\s\S]*?\*\/\n?/g, '').trim()}\n</style>` : '',
    pg.ig ? `<link rel="stylesheet" href="${versioned('assets/integrations.css')}">` : '',
    pg.ig === 'hub' ? `<script defer src="${versioned('assets/integrations.js')}"></script>` : '',
    pg.essay ? `<link rel="stylesheet" href="${versioned('assets/architecture.css')}">` : '',
    pg.essay ? `<script defer src="${versioned('assets/architecture.js')}"></script>` : '',
    pg.sandboxes ? `<link rel="stylesheet" href="${versioned('assets/sandboxes.css')}">` : '',
    pg.sandboxes ? `<script defer src="${versioned('assets/sandboxes.js')}"></script>` : '',
    pg.js ? `<script defer src="/assets/site.js?v=${sha(BUNDLES['assets/site.js'])}"></script>` : '',
    pg.analytics ? ANALYTICS : '',
    '<link rel="icon" href="/favicon.ico" sizes="48x48">',
    '<link rel="icon" href="/favicon.svg" type="image/svg+xml">',
    '<link rel="icon" href="/favicon-32x32.png" sizes="32x32" type="image/png">',
    '<link rel="icon" href="/favicon-16x16.png" sizes="16x16" type="image/png">',
    '<link rel="apple-touch-icon" href="/apple-touch-icon.png">',
    // The manifest is in English and starts at /: a page in Chinese saved to a home screen without one opens at its own address.
    L ? '' : '<link rel="manifest" href="/manifest.webmanifest">',
    `<meta name="theme-color" content="${ground}" media="(prefers-color-scheme: dark)">`,
    `<meta name="theme-color" content="${paper}" media="(prefers-color-scheme: light)">`,
    pg.noindex ? '' : ld(pg, url),
  ].filter(Boolean).join('\n');
  if (L) return `<!doctype html>\n<html lang="${L.lang}">\n<head>\n${head}\n</head>\n<body class="p-zh">\n${keep(pg.body).trim()}\n</body>\n</html>\n`;
  return `<!doctype html>\n<html lang="en">\n<head>\n${head}\n</head>\n<body class="p-${pg.key.replaceAll('/', '-')}">\n${nav}\n${body}\n${foot}\n</body>\n</html>\n`;
}

// Everything in src/landing/static/ is copied as it is: favicons, icons, fonts, og.png. The manifest alone has a count to fill in.
const walk = d => readdirSync(d).flatMap(f => statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]);
const OUT = {};
for (const f of walk(join(src, 'static'))) OUT[relative(join(src, 'static'), f)] = rd(f);
OUT['manifest.webmanifest'] = Buffer.from(counted(OUT['manifest.webmanifest'].toString()));
for (const [f, s] of Object.entries(BUNDLES)) OUT[f] = Buffer.from(s);
for (const pg of PAGES) OUT[pg.file] = Buffer.from(page(pg));
OUT['sandboxes/benchmarks.json'] = Buffer.from(SBX_DATA);

// For crawlers. The sitemap names every indexed page with the day its built HTML last changed.
// Those days are kept in ops/lastmod.json beside a hash of the page: a build that changes a page gives it today's
// date (UTC), and --check fails while the file is behind, so a date is never guessed and never goes stale.
// A staged page is built but not announced yet, so none of this names it (ops/locale-pages.mjs).
const INDEXED = PAGES.filter(pg => !pg.noindex && !pg.staged);
const LEDGER = join(root, 'ops/lastmod.json');
const ledger = existsSync(LEDGER) ? JSON.parse(rd(LEDGER, 'utf8')) : {};
const today = new Date().toISOString().slice(0, 10);
const lastmod = {};
// The hash leaves out the assets' ?v= hashes, so a CSS or script change alone does not move a page's date.
for (const pg of INDEXED) {
  const h = sha(OUT[pg.file].toString().replace(/\?v=[0-9a-f]{8}/g, ''));
  lastmod[pg.key] = ledger[pg.key]?.sha === h ? ledger[pg.key] : {sha: h, date: today};
}
const LEDGER_OUT = JSON.stringify(lastmod, null, 2) + '\n';
OUT['sitemap.xml'] = Buffer.from('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
  + INDEXED.map(pg => `  <url>\n    <loc>${pageUrl(pg)}</loc>\n    <lastmod>${lastmod[pg.key].date}</lastmod>\n  </url>\n`).join('') + '</urlset>\n');
// Search engines and AI answer engines are welcome everywhere. The named agents get their own group, so a
// default added above this file (Cloudflare's managed robots.txt) cannot leave them out by accident.
const BOTS = ['Googlebot', 'Bingbot', 'OAI-SearchBot', 'ChatGPT-User', 'PerplexityBot', 'ClaudeBot', 'Claude-SearchBot', 'Google-Extended', 'Applebot', 'Applebot-Extended'];
OUT['robots.txt'] = Buffer.from(['User-agent: *', 'Allow: /', '', ...BOTS.flatMap(b => [`User-agent: ${b}`, 'Allow: /', '']), `Sitemap: ${SITE}/sitemap.xml`, ''].join('\n'));
// llms.txt (llmstxt.org): src/landing/llms.md as written, with the FAQ's questions and answers in place of <!--FAQ-->.
// A function replacer, so a "$&" or "$'" in an answer is written as it is.
const faqMd = FAQ.map(f => `### ${f.q}\n\n${f.a}`).join('\n\n');
OUT['llms.txt'] = Buffer.from(counted(read('llms.md')).replace('<!--FAQ-->', () => faqMd).replace('<!--INTEGRATIONS-->', () => INT.llms));

// What must hold of what ships, checked before anything is written.
const problems = [...LOCALES.problems, ...checkLocales(LOCALES.pages, pg => OUT[pg.file].toString(), ['index.html', 'sitemap.xml', 'llms.txt', 'robots.txt'].map(f => [f, OUT[f].toString()]))];
// Cloudflare Pages serves no file of 25 MiB or more (its per-file limit): every file it would be sent, built or
// hand-written, stays under it, so a heavier film fails here and not halfway through a deploy.
const MAX_FILE = 25 * 1024 * 1024;
{
  const sizes = new Map(walk(pub).map(f => [relative(pub, f), statSync(f).size]));
  for (const [p, b] of Object.entries(OUT)) sizes.set(p, b.length);
  for (const [p, n] of sizes) if (n >= MAX_FILE) problems.push(`public/${p}: ${(n / 1048576).toFixed(1)} MiB, at or over Cloudflare Pages' 25 MiB per-file limit`);
}
// public/_redirects (hand-written, like _headers): each rule is `from to [code]`, and a local `to` must exist, so a
// retired address (the film's first file) always lands on one that is served.
const SHORT = new Set(); // the addresses it sends on, which a page may link to (/press-kit)
if (existsSync(join(pub, '_redirects'))) rd(join(pub, '_redirects'), 'utf8').split('\n').forEach((raw, i) => {
  const line = raw.trim(), at = `_redirects: line ${i + 1}`;
  if (!line || line.startsWith('#')) return;
  const [from, to, code = '302', ...rest] = line.split(/\s+/);
  if (!to || rest.length || !/^\//.test(from) || !/^(?:30[12378]|200)$/.test(code)) { problems.push(`${at} is not "from to [code]"`); return; }
  SHORT.add(from);
  const path = to.replace(/[?#].*$/, '');
  if (path.startsWith('/') && !path.includes(':') && !path.includes('*') && !OUT[path.slice(1)] && !existsSync(join(pub, path))) problems.push(`${at}: ${path} does not exist`);
  // Cloudflare follows a redirect even when a file is still there; a retired file is left behind by mistake, so it fails here.
  if (OUT[from.slice(1)] || existsSync(join(pub, from))) problems.push(`${at}: ${from} still exists: delete the retired file`);
});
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
  for (const m of html.matchAll(/\b(?:href|src|data-poster|poster)="([^"]*)"/g)) {
    const u = m[1];
    if (/^(?:https?:|mailto:|#|\/)/.test(u)) continue;
    problems.push(`${pg.file}: relative address ${u}`);
  }
  for (const m of html.matchAll(/\b(?:href|src|data-poster|poster)="(\/[^"#?]*)/g)) {
    const p = m[1].endsWith('/') ? m[1] + 'index.html' : m[1];
    if (p.startsWith('/dl/')) continue; // served by workers/site-analytics
    if (!OUT[p.slice(1)] && !existsSync(join(pub, p)) && !SHORT.has(p)) problems.push(`${pg.file}: ${m[1]} does not exist`);
  }
  // A link into a page (/privacy/#quickbooks) lands on a part that is there.
  for (const m of html.matchAll(/\bhref="(\/[^"#?]*)?#([^"]+)"/g)) {
    const to = m[1] ? OUT[m[1].slice(1) + 'index.html'] : html;
    if (to && !to.toString().includes(` id="${m[2]}"`)) problems.push(`${pg.file}: ${m[1] || ''}#${m[2]} does not exist`);
  }
}
const home = OUT['index.html'].toString();
// Every /dl/ link on the page is a file or a store that is out: macOS, each Linux package and each such store once in the hero and once in the
// download field, and the stores once more in the answer about the phone app, between the two. The bare
// /dl/linux names no file (it is an old address, kept by the Worker), so no page of the site sends anyone there.
const LINUX_CPU = [['x64', 'Intel / AMD 64-bit'], ['arm64', 'ARM64']], LINUX_FILE = [['deb', 'Ubuntu / Debian (.deb)'], ['rpm', 'Fedora / RHEL (.rpm)'], ['appimage', 'AppImage']];
// A store is out once the Worker has its address (wrangler.toml), so a pill is never a link to nowhere, and a badge never stands for an app that is not out.
const VARS = rd(join(root, 'workers/site-analytics/wrangler.toml'), 'utf8');
// The other stores with a public page for the Android app: in every page's footer, by name.
const MARKS = 'Apple, the Apple logo, iPhone, iPad, and macOS are trademarks of Apple Inc., registered in the U.S. and other countries. App Store is a service mark of Apple Inc., registered in the U.S. and other countries. Google Play and the Google Play logo are trademarks of Google LLC.';
const MORE_STORES = [['footer:fdroid', 'https://fdroid.pill.dev/', 'F-Droid'], ['footer:getapps', 'https://global.app.mi.com/details?id=dev.pill.app', 'Xiaomi GetApps']];
const STORES = [['ios', 'DL_IOS_URL', 'App Store', 'iPhone and iPad'], ['android', 'DL_ANDROID_URL', 'Google Play', 'Android']]
  .map(([key, name, store, device]) => ({key, store, device, live: new RegExp(`^${name} = "https://`, 'm').test(VARS)}));
// Each of the two is shown by its own badge: the file as Apple or Google supplies it, byte for byte (`sha`), and nothing drawn by us. To take a newer one,
// replace the file in src/landing/static/assets/ and put its hash here. "Get it on Google Play" comes from Google's Partner Marketing Hub, behind its terms.
//   Apple   https://toolbox.marketingtools.apple.com/api/badges/download-on-the-app-store/black/en-us (Download_on_the_App_Store_Badge_US-UK_RGB_blk_4SVG_092917)
//   Google  https://partnermarketinghub.withgoogle.com/brands/google-play/google-play/lockups-icons-badges/ (Badge_GetItOnGP_enus_Digital_Fullcolor_GooglePlay, 6 October 2026)
const BADGES = {
  ios: {file: 'assets/badge-app-store.svg', words: 'Download on the App Store', width: 120, height: 40, sha: 'a26fc5b38380272c92e9019a2eb8b45542a66814b3e2b203772db8904b9fb99f'},
  android: {file: 'assets/badge-google-play.svg', words: 'Get it on Google Play', width: 135, height: 40, sha: '4ffa4c7edd2f10b297ca4de2131eddaa00d03b2278d1e178fe512920d824ca34'},
};
const badge = (s, id) => `<a class="dl-store"${id} href="/dl/${s.key}" aria-label="${BADGES[s.key].words}: Pill for ${s.device}"><img src="/${BADGES[s.key].file}" alt="${BADGES[s.key].words}" width="${BADGES[s.key].width}" height="${BADGES[s.key].height}"></a>`;
{
  const stores = STORES.filter(s => s.live).map(s => s.key);
  const want = ['mac', ...LINUX_CPU.flatMap(([cpu]) => LINUX_FILE.map(([kind]) => `linux-${cpu}-${kind}`)), ...stores];
  const got = [...home.matchAll(/href="\/dl\/([^"]*)"/g)].map(m => m[1]);
  if (got.join() !== [...want, ...stores, ...want].join()) problems.push(`index.html: its /dl/ links are not macOS, the six Linux packages and the stores that are out, in the hero and again in the download field, with those stores in the FAQ between (${got.join(', ')})`);
  for (const s of STORES) if (!s.live) for (const pg of PAGES) if (OUT[pg.file].toString().includes(`href="/dl/${s.key}"`)) problems.push(`${pg.file}: links /dl/${s.key}, which the Worker has no address for`);
  for (const pg of PAGES) if (/href="\/dl\/linux["?#]/.test(OUT[pg.file].toString())) problems.push(`${pg.file}: links the bare /dl/linux, which names no file`);
}
// The Hub on the stable track and the desktop app check on their own times (SECURITY.md of pill-tech/pill), so the figure says whose it is.
if (!/<span>Stable Hub updates<\/span><b>About every 6 hours<\/b>/.test(home) || /Once a day/.test(home)) problems.push('index.html: the update check must read "Stable Hub updates", "About every 6 hours"');
// The download is one row of four, the same in the hero and in the download field, on every device: macOS (/dl/mac, workers/site-analytics), Linux
// (a <details> with its six packages), then the App Store's and Google Play's badges. The page asks nobody for an address: it has no form that emails the link.
{
  const hero = (home.match(/<section class="wrap hero"[^>]*>([\s\S]*?)<\/section>/) || [])[1] || '';
  const download = (home.match(/<section class="block" id="download"[^>]*>([\s\S]*?)<\/section>/) || [])[1] || '';
  for (const m of home.matchAll(/\sclass="([^"]*)"/g)) for (const c of m[1].split(/\s+/)) if (/^(?:ml-|for-(?:phone|desk)$|hero-app$|send-link$)/.test(c)) problems.push(`index.html: class ${c} is left of the emailed link`);
  if (/\/a\/send-link|\bEmail me the link\b|\bSend to my computer\b|\bAlready running\b|type="email"/.test(home)) problems.push('index.html: the emailed link is back; every device gets the same downloads');
  // Nor does a word of it promise to: the answer about the phone app says where to download Pill, on the page, in its FAQPage and in llms.txt.
  for (const [f, b] of Object.entries(OUT)) if (/\.(?:html|txt|js|json)$/.test(f) && /\bsend (?:the|a|this|your) (?:download|link)\b/i.test(b.toString())) problems.push(`${f}: offers to send the download, which nothing on the site does`);
  if (!/so <a href="#download">download Pill on your Mac or Linux computer<\/a> first\. If you are on another device now, open pill\.dev on that computer\./.test(home.replace(/<span class="nm" translate="no">(.*?)<\/span>/g, '$1'))) problems.push('index.html: the answer about the phone app does not say to download Pill on a Mac or Linux computer first, and how from another device');
  if (/\/a\/send-link|can-send/.test(BUNDLES['assets/site.js'])) problems.push('assets/site.js: the emailed link is back');
  const ids = [...home.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]), twice = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (twice.length) problems.push(`index.html: an id is used twice: ${twice.join(', ')}`);
  if (!/<h2 id="get" tabindex="-1">/.test(download)) problems.push('index.html: the download heading cannot take the focus from the film (tabindex="-1")');
  if (!(hero.indexOf('<div class="dl-row">') >= 0 && hero.indexOf('<div class="dl-row">') < hero.indexOf('<a class="try"'))) problems.push('index.html: the hero must read .dl-row, then the film link');
  if (!/<symbol id="chev" /.test(home)) problems.push('index.html: the #chev icon the Linux button uses is missing');
  for (const id of ['apple', 'linux']) if (!new RegExp(`<symbol id="${id}" viewBox="[^"]+"><path d="`).test(home)) problems.push(`index.html: the #${id} platform mark is missing`);
}
if (/href="mailto:\?/.test(home)) problems.push('index.html: a mailto: link with no recipient is left');
{
  const css = BUNDLES['assets/site.css'];
  const has = (re, what) => { if (!re.test(css)) problems.push(`assets/site.css: ${what}`); };
  for (const m of css.matchAll(/\.(ml-[a-z]+|hero-app|is-(?:phone|away|desk|other)|can-send|for-(?:phone|desk))(?![\w-])/g)) problems.push(`assets/site.css: a rule for .${m[1]} is left of the emailed link`);
  // The row of downloads is there on every device and at every width: nothing hides it.
  for (const m of css.matchAll(/([^{}]*)\{[^{}]*(?:display:none|visibility:hidden)/g)) if (/\.(?:dl-row|dl-stores?|os|pkg)(?![\w-])/.test(m[1])) problems.push(`assets/site.css: ${m[1].trim().split('\n').pop()} hides a download`);
  // The hero's words and picture hold to the top of their row, so opening the packages under the words moves neither.
  for (const part of ['intro', 'field']) has(new RegExp(`\\.hero \\.${part}\\{grid-area:1/[12];align-self:start`), `beside the field, .hero .${part} must hold to the top (align-self:start), or the open packages move it`);
  // Both platform marks (Apple and Tux, on the downloads) stay at every width.
  for (const m of css.matchAll(/([^{}]*)\{[^{}]*display:none/g)) if (/\.(?:os-ico|pkg-chev)(?![\w-])/.test(m[1])) problems.push(`assets/site.css: ${m[1].trim().split('\n').pop()} hides a mark of the row`);
  if (!/\.dl-row \.os \.os-ico\{[^}]*fill:currentColor;stroke:none/.test(css)) problems.push('assets/site.css: the platform marks must be solid (fill:currentColor; stroke:none)');
  // A badge is shown as it was supplied: sized by its height alone, and never recoloured, reshaped, cropped, moved, faded or framed, on hover either.
  for (const [f, sheet] of [['assets/site.css', css], ['assets/zh.css', BUNDLES['assets/zh.css'].replace(/\/\*[\s\S]*?\*\//g, '')]]) for (const m of sheet.matchAll(/([^{}]*\.dl-stores?(?![\w-])[^{}]*)\{([^{}]*)\}/g)) {
    const bad = m[2].match(/(?:^|[;{]\s*)((?:-webkit-)?(?:filter|backdrop-filter|mix-blend-mode|opacity|transform|translate|scale|rotate|animation|transition|mask|clip-path|content|background|border(?!-radius)|box-shadow|object-fit|object-position|aspect-ratio|overflow)[a-z-]*):|url\(/);
    if (bad) problems.push(`${f}: ${m[1].trim().split('\n').pop()} changes a store's badge (${bad[1] || 'url()'})`);
  }
  has(/\.dl-stores\{--badge:50px;--clear:calc\(var\(--badge\)\/4\);[^}]*gap:var\(--clear\)/, 'the badges must stand a quarter of their height apart, and as tall as the pills');
  has(/\.dl-store img\{width:auto;max-width:none;height:var\(--badge\)\}/, 'both badges must be sized by one height');
}
// The ways to other people: Discord by its own address (a redirect, so the invite behind it can change), in the download field, the footer
// and on the support page. Every link that leaves for GitHub, X or Discord from those parts is counted by a fixed name.
for (const [file, slots] of [['index.html', ['header:github', 'hero:github-releases', 'download:github-releases', 'download:discord', 'footer:github', 'footer:discord', 'footer:x']], ['support/index.html', ['support:discord', 'support:issues', 'support:docs', 'footer:discord']]]) {
  const html = OUT[file].toString();
  for (const n of slots) if (!html.includes(`data-outbound="${n}"`)) problems.push(`${file}: no link is counted as ${n}`);
  for (const m of html.matchAll(/<a\b[^>]*data-outbound="[a-z]+:discord"[^>]*>/g)) if (!m[0].includes('href="https://pill.dev/discord"')) problems.push(`${file}: a Discord link does not go through https://pill.dev/discord`);
  if (/discord\.(?:gg|com)/.test(html)) problems.push(`${file}: names a Discord invite; link https://pill.dev/discord`);
}
// The same everywhere else: an invite written into a page dies with the invite, so none is, and every page's footer has the address.
for (const [f, b] of Object.entries(OUT)) if (/\.(?:html|txt|js|json)$/.test(f) && /discord\.gg|discord(?:app)?\.com\/invite/i.test(b.toString())) problems.push(`${f}: names a Discord invite; link https://pill.dev/discord`);
for (const pg of PAGES) if (!OUT[pg.file].toString().includes('<a href="https://pill.dev/discord" data-outbound="footer:discord">')) problems.push(`${pg.file}: no Discord link in the footer`);
// So are the other stores that have the Android app. Their label names the store they stand beside, since most of these pages name none.
// They go by their names alone: no mark, and no badge. Under them, once on every page, is the notice Apple and Google ask for beside their badges.
for (const pg of PAGES) {
  // A page in another language says it in its own (ops/locale-pages.mjs); the notice is in English on every page, and there it is marked as such.
  const others = pg.locale?.others ?? 'Alternatives to Google Play', marks = `<p class="ft-marks"${pg.locale ? ' lang="en"' : ''}>${MARKS}</p>`;
  const group = (OUT[pg.file].toString().split(`<div class="ft-stores" role="group" aria-labelledby="ft-stores"><span id="ft-stores">${others}</span>`)[1] || '').split('</div>')[0];
  for (const [slot, url, name] of MORE_STORES) if (!group.includes(`<a href="${url}" data-outbound="${slot}">${name}</a>`)) problems.push(`${pg.file}: no ${name} link in the footer`);
  if (/<(?:svg|img|picture)\b/.test(group)) problems.push(`${pg.file}: a store in the footer carries a mark; it goes by its name alone`);
  const html = OUT[pg.file].toString(), said = html.replaceAll('<span class="nm" translate="no">', '').split(marks).length - 1;
  if (said !== 1) problems.push(`${pg.file}: the footer does not carry the notice on Apple's and Google's trademarks once`);
  // The badges are the downloads of the home page, in each of its languages, and nothing else.
  for (const s of STORES) { const n = html.split(BADGES[s.key].file).length - 1, want = (pg.key === 'home' || pg.locale) && s.live ? 2 : 0; if (n !== want) problems.push(`${pg.file}: has the ${s.store} badge ${n} times, not ${want}`); }
}
for (const s of STORES) {
  const got = createHash('sha256').update(OUT[BADGES[s.key].file] || '').digest('hex');
  if (got !== BADGES[s.key].sha) problems.push(`${BADGES[s.key].file}: is not the ${s.store} badge as it was supplied (${got})`);
}
{
  const section = (re) => (home.match(re) || [])[1] || '';
  const parts = { hero: section(/<section class="wrap hero"[^>]*>([\s\S]*?)<\/section>/), download: section(/<section class="block" id="download"[^>]*>([\s\S]*?)<\/section>/) };
  // What stands between a <div> and its own end, however many are inside it.
  const inside = (html, open) => {
    const i = html.indexOf(open);
    let deep = 0;
    if (i >= 0) for (const m of html.slice(i).matchAll(/<(\/?)div\b[^>]*>/g)) if (!(deep += m[1] ? -1 : 1)) return html.slice(i + open.length, i + m.index);
    return '';
  };
  const pickers = {};
  for (const [where, html] of Object.entries(parts)) {
    const row = inside(html, '<div class="dl-row">');
    if (!row) { problems.push(`index.html: no .dl-row in the ${where}`); continue; }
    const kids = [...row.matchAll(/<(?:a class="(btn os(?: dose)?)"|details class="(pkg)"|[a-z]+ class="(dl-store)[" ])/g)].map(k => k[1] || k[2] || k[3]);
    if (kids.join('|') !== ['btn os', 'pkg', ...STORES.filter(s => s.live).map(() => 'dl-store')].join('|')) problems.push(`index.html: the ${where} .dl-row is not macOS, Linux, App Store, Google Play, with neither download filled before dl.js knows the machine (${kids.join(', ')})`);
    if (!/href="\/dl\/mac" data-os="mac" aria-label="Download Pill for macOS"><svg class="os-ico" aria-hidden="true"><use href="#apple"\/><\/svg>macOS<\/a>/.test(row)) problems.push(`index.html: the ${where} macOS download is not /dl/mac, with its Apple mark and a name that gives no version`);
    // The stores that are out, each by its own badge and nothing else: Apple's first, as Apple asks. Its name starts with the words on it, then says
    // for what. The hero's carry an id.
    const want = STORES.filter(s => s.live).map(s => badge(s, where === 'hero' ? ` id="hero-${s.key}"` : '')).join(''), got = inside(row, '<div class="dl-stores">').replace(/>\s+</g, '><').trim();
    if (got !== want) problems.push(`index.html: the ${where} stores are not Apple's and Google's own badges, one link each, for the stores workers/site-analytics/wrangler.toml has an address for`);
    // The app is of no use by itself, so the last thing in the row, read after the badges, says what comes first.
    const FIRST = 'Set up Pill on Mac or Linux first. Then pair the mobile app.', first = (row.match(/<\/a>\s*<\/div>\s*<p class="dl-pair">(.*)<\/p>\s*$/) || [])[1] || '';
    if (first.replace(/<[^>]+>/g, '') !== FIRST) problems.push(`index.html: the ${where} badges are not followed by "${FIRST}"`);
    // The Linux packages: a native <details>, shut as written, whose <summary> is the row's second button. It says its own name and state, so it
    // carries no ARIA. Opening it is counted by name (analytics.js counts a <summary> when it opens); each file under it is a plain link that
    // works without script. A file reads the same in both columns, so its full name adds the processor after the words that show.
    const slot = where === 'hero' ? 'hero' : 'dl', bad = what => problems.push(`index.html: the ${where} Linux packages ${what}`);
    const picker = (row.match(/<details class="pkg"[^>]*>[\s\S]*?<\/details>/) || [''])[0].replaceAll(' translate="no"', '');
    if (!picker.startsWith(where === 'hero' ? '<details class="pkg">' : '<details class="pkg" id="linux-packages">')) bad(where === 'hero' ? 'are not a shut <details> without an id' : 'are not a shut <details id="linux-packages">');
    if (!picker.includes(`<summary class="btn os" data-os="linux" data-track="cta:${where}-linux-options"><svg class="os-ico" aria-hidden="true"><use href="#linux"/></svg>Choose Linux package<svg class="pkg-chev" aria-hidden="true"><use href="#chev"/></svg></summary>`)) bad('do not open from "Choose Linux package", with its Tux mark, counted by its own name');
    for (const [cpu, name] of LINUX_CPU) {
      if (!picker.includes(`<div class="pkg-arch" role="group" aria-labelledby="${slot}-linux-${cpu}-h">`) || !picker.includes(`<p class="pkg-h" id="${slot}-linux-${cpu}-h">${name}</p>`)) bad(`have no group named ${name}`);
      for (const [kind, label] of LINUX_FILE)
        if (!picker.includes(`<a class="pkg-file"${where === 'hero' ? ` id="hero-linux-${cpu}-${kind}"` : ''} href="/dl/linux-${cpu}-${kind}" aria-label="${label}, ${name}"><span>${label.replace(/\(.+\)$/, '<span>$&</span>')}</span><svg aria-hidden="true">`)) bad(`lack ${label} for ${name}, named in the hero alone`);
    }
    if (!picker.includes('Run <code>uname -m</code>: <code>x86_64</code> is Intel / AMD 64-bit; <code>aarch64</code> or <code>arm64</code> is ARM64.')) bad('do not say how to tell the processor');
    if (!picker.includes(`<a class="pkg-out" href="https://github.com/pill-tech/pill/releases/latest" data-outbound="${where}:github-releases">GitHub Releases mirror<svg aria-hidden="true">`)) bad('have no GitHub Releases mirror, counted as a way out');
    pickers[where] = picker.replace(/ id="(?:linux-packages|hero-linux-[a-z0-9]+-(?:deb|rpm|appimage))"/g, '').replace(/"(?:hero|dl)-linux-/g, '"SLOT-linux-').replace(/"(cta:)?(?:hero|download)([-:])/g, '"$1SLOT$2').replace(/>\s+</g, '><');
  }
  if (pickers.hero !== pickers.download) problems.push('index.html: the Linux packages differ between the hero and the download field');
}
// macOS and Linux stand side by side over the two badges; under 600px macOS and Linux take a line each. What opens under Linux spans
// the row at every width, and everything in it that is pressed is at least 48px tall.
{
  const css = BUNDLES['assets/site.css'], phone = (css.match(/@media\(max-width:599px\)\{\n([\s\S]*?)\n\}/) || [])[1] || '';
  const has = (re, what, s = css) => { if (!re.test(s)) problems.push(`assets/site.css: ${what}`); };
  has(/\.dl-row\{[^}]*display:grid;grid-template-columns:var\(--dl-cols\)/, '.dl-row must stand in the columns of --dl-cols');
  has(/html\{--row-w:564px;--dl-cols:repeat\(2,minmax\(0,1fr\)\);--lx-w:calc\(50% - 5px\);--lx-x:calc\(50% \+ 5px\);/, 'macOS and Linux must stand side by side');
  has(/\.dl-row>\.pkg\{grid-area:var\(--lx-at\)\/1\/auto\/-1\}/, 'the Linux packages must span the row');
  has(/html\{[^}]*--lx-w:100%;--lx-x:0px;--mac-end:-1;--lx-at:2\}/, 'under 600px macOS and Linux must take a line each, over the two badges', phone);
  for (const m of css.matchAll(/([^{}]*)\{[^{}]*min-height:([\d.]+)px/g)) if (/\.os(?![\w-])/.test(m[1]) && !(m[2] >= 48)) problems.push(`assets/site.css: ${m[1].trim().split('\n').pop()} makes a download under 48px tall`);
  has(/\.dl-row \.os\{[^}]*min-height:50px/, 'macOS and Linux must have a height');
  for (const c of ['pkg-file', 'pkg-out']) has(new RegExp(`\\.${c}\\{[^}]*min-height:48px`), `.${c} must be at least 48px tall`);
}
if (!/location\.hash==='#linux-packages'/.test(BUNDLES['assets/site.js'])) problems.push('assets/site.js: dl.js must open the Linux packages for a visit to #linux-packages');
if (!/\$\$\('\.os\[data-os\]'\)/.test(BUNDLES['assets/site.js'])) problems.push("assets/site.js: dl.js must set the filled download in both rows ($$('.os[data-os]'))");
// The site-wide policy: exactly one Content-Security-Policy line in _headers, under `/*`, never detached
// (`! Content-Security-Policy`) for any path, checked directive by directive: no plugins, no <base> to
// re-point relative URLs, no framing, and forms only to the site itself. A directive named twice fails:
// browsers enforce the first copy (CSP3 2.2.1), so a later 'none' would hide an earlier `*`.
// The file is read the way Cloudflare Pages reads it (workers-sdk parseHeaders.ts): each line trimmed, blank and
// `#` lines skipped, a line over 2,000 characters dropped, a line starting with `/` or `scheme://` opening a rule,
// and any other line a header (`name: value`) or an unset (`! name`) of the rule above it; past 100 rules the
// rest of the file is dropped. The length counts the whole line with its indentation, as the Pages docs do, so
// it holds under the parser's trimmed count too. Indentation means nothing to Cloudflare, so an indented path or
// an unindented header fails here: the file reads one way and is served another. Every non-comment line is
// printable ASCII (plus tabs), so any other character fails too.
{
  const MAX_LINE = 2000, MAX_RULES = 100, PATH = /^([^\s]+:\/\/|\/)/;
  const csps = [];
  let block = null, detached = 0, rules = 0;
  rd(join(pub, '_headers'), 'utf8').split('\n').forEach((raw, i) => {
    const rawLine = raw.replace(/\r$/, ''), line = rawLine.trim(), at = `_headers: line ${i + 1}`;
    if (!line || line.startsWith('#')) return;
    if (rawLine.length > MAX_LINE) { problems.push(`${at} is ${rawLine.length} characters, over Cloudflare's ${MAX_LINE} (the line is dropped)`); return; }
    const odd = /[^\t\x20-\x7e]/u.exec(rawLine);
    if (odd) problems.push(`${at} has a character outside printable ASCII (U+${odd[0].codePointAt(0).toString(16).toUpperCase().padStart(4, '0')})`);
    const indented = /^[\t ]/.test(raw);
    if (PATH.test(line)) {
      rules++;
      if (indented) problems.push(`${at} is an indented path (Cloudflare starts a new rule there)`);
      block = line;
      return;
    }
    if (block === null) { problems.push(`${at} is a header before any path (Cloudflare ignores it)`); return; }
    if (!indented) problems.push(`${at} is an unindented header (Cloudflare reads it under ${block})`);
    if (/^!\s*Content-Security-Policy$/i.test(line)) detached++;
    const m = /^Content-Security-Policy\s*:(.*)$/i.exec(line);
    if (m) csps.push({block, value: m[1]});
  });
  if (rules > MAX_RULES) problems.push(`_headers: ${rules} URL rules, over Cloudflare's ${MAX_RULES}`);
  if (detached) problems.push(`_headers: ${detached} "! Content-Security-Policy" line(s) strip the policy`);
  if (csps.length !== 1) problems.push(`_headers: ${csps.length} Content-Security-Policy lines, want 1`);
  else if (csps[0].block !== '/*') problems.push(`_headers: the Content-Security-Policy is under ${csps[0].block}, not /*`);
  const csp = new Map();
  for (const [k, ...v] of (csps[0]?.value || '').split(';').map(d => d.trim().split(/\s+/)).filter(d => d[0])) {
    const name = k.toLowerCase();
    if (csp.has(name)) problems.push(`_headers: CSP repeats ${name}`);
    else csp.set(name, v.join(' '));
  }
  for (const [k, want] of [['form-action', "'self'"], ['object-src', "'none'"], ['base-uri', "'none'"], ['frame-ancestors', "'none'"]])
    if (csp.get(k) !== want) problems.push(`_headers: CSP ${k} is not ${want}`);
}
if (!/\bResend\b/.test(OUT['privacy/index.html'].toString())) problems.push('privacy/index.html: does not say the address goes to Resend');
// The app stores read the policy for what the mobile app sends: the push relay, Firebase on Android, and each permission it asks for.
{
  const privacy = text(OUT['privacy/index.html'].toString());
  for (const w of ['pill.link/v1/push/send', 'push_wake', 'Firebase Cloud Messaging', 'Firebase installation ID', 'Camera', 'Microphone', 'Face ID', 'App Group keychain'])
    if (!privacy.includes(w)) problems.push(`privacy/index.html: does not mention ${w}`);
}
// Intuit reviewed the three QuickBooks pages and that part of the privacy policy as they stand, so a change to a word, a link, a title or
// a description of theirs fails here. After a change Intuit has been told of, put the hash it prints in REVIEWED.
const QUICKBOOKS = key => key === 'integrations/quickbooks' || key.startsWith('integrations/quickbooks/');
{
  const REVIEWED = {'integrations/quickbooks': '8384c3cf', 'integrations/quickbooks/disconnect': '3947ecc7', 'integrations/quickbooks/reconnect': '27b33dcd', 'privacy/#quickbooks': '340cdbe2'};
  const now = {'privacy/#quickbooks': sha((OUT['privacy/index.html'].toString().match(/<h2 id="quickbooks">[\s\S]*?<h2>Your QuickBooks data<\/h2>[\s\S]*?(?=<h2\b|<\/article>)/) || [''])[0])};
  for (const pg of PAGES) if (QUICKBOOKS(pg.key)) now[pg.key] = sha([pg.title, pg.desc, (OUT[pg.file].toString().match(/<main[\s\S]*<\/main>/) || [''])[0]].join('\n'));
  for (const k of new Set([...Object.keys(REVIEWED), ...Object.keys(now)])) if (now[k] !== REVIEWED[k]) problems.push(`${k}: not as Intuit reviewed it (${now[k]}, was ${REVIEWED[k]})`);
}
// What Intuit's review of the QuickBooks app reads: the sign-in broker (workers/oauth-broker) in the policy, the EULA in the terms,
// and three pages that load no analytics and link to the policy, the terms and support.
{
  const privacy = text(OUT['privacy/index.html'].toString());
  for (const w of ['oauth.pill.dev', 'Intuit', 'Workers Logs', 'to train'])
    if (!privacy.includes(w)) problems.push(`privacy/index.html: does not mention ${w}`);
  const terms = text(OUT['terms/index.html'].toString());
  for (const w of ['End-User License Agreement', 'QuickBooks Online', 'Estonian law'])
    if (!terms.includes(w)) problems.push(`terms/index.html: does not mention ${w}`);
  for (const pg of PAGES) if (pg.key.startsWith('integrations/')) {
    const html = OUT[pg.file].toString();
    if (QUICKBOOKS(pg.key) && html.includes('/assets/analytics.js')) problems.push(`${pg.file}: loads analytics`);
    for (const w of ['href="/privacy/"', 'href="/terms/"', 'href="mailto:support@pill.dev"'])
      if (!(html.match(/<main[\s\S]*<\/main>/) || [''])[0].includes(w)) problems.push(`${pg.file}: no ${w} in the page`);
  }
}
// The support page the apps link to: the address, the issue tracker and the pairing steps.
{
  const support = OUT['support/index.html'].toString();
  for (const w of ['href="mailto:support@pill.dev"', 'href="https://github.com/pill-tech/pill/issues"', '<ol class="doc-steps">'])
    if (!support.includes(w)) problems.push(`support/index.html: no ${w}`);
}
// The pages beside the home page share its stylesheet, so they never take the home page's list classes (.steps, .rows): those carry its icons and grids.
for (const pg of PAGES) if (pg.key !== 'home' && /class="(?:[^"]* )?(?:steps|rows)(?: [^"]*)?"/.test(OUT[pg.file].toString())) problems.push(`${pg.file}: uses the home page's .steps or .rows`);
for (const pg of PAGES) if (pg.key !== '404' && !OUT[pg.file].toString().includes('href="/support/"')) problems.push(`${pg.file}: no link to /support/`);
if (/url\((?!\/|data:|"data:|'data:)/.test(BUNDLES['assets/site.css'])) problems.push('assets/site.css: a url() that is not root-relative');
// The bar stays at the top of the window on every page, and every page loads what draws its edge.
if (!/\.top\{position:sticky;top:0;z-index:20;/.test(BUNDLES['assets/site.css'])) problems.push('assets/site.css: .top is not sticky at the top');
for (const pg of PAGES) if (!OUT[pg.file].toString().includes('<header class="top">')) problems.push(`${pg.file}: no <header class="top">`);
// Crawlers: robots.txt points at the sitemap; the sitemap names each indexed page once, and not the 404.
const robots = OUT['robots.txt'].toString(), sitemap = OUT['sitemap.xml'].toString(), llms = OUT['llms.txt'].toString();
if (!robots.split('\n').includes(`Sitemap: ${SITE}/sitemap.xml`)) problems.push('robots.txt: no Sitemap: line');
if (/^Disallow:\s*\S/m.test(robots)) problems.push('robots.txt: a Disallow rule');
for (const b of BOTS) if (!robots.includes(`User-agent: ${b}\nAllow: /\n`)) problems.push(`robots.txt: ${b} is not allowed /`);
const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
if (!sitemap.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">') || !sitemap.trimEnd().endsWith('</urlset>')) problems.push('sitemap.xml: not a urlset');
if (locs.join() !== INDEXED.map(pageUrl).join()) problems.push(`sitemap.xml: names ${locs.join(', ')}`);
if ((sitemap.match(/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/g) || []).length !== locs.length) problems.push('sitemap.xml: a page without a <lastmod> date');
if (/404/.test(sitemap)) problems.push('sitemap.xml: names the 404 page');
// llms.txt: an H1, the summary, every question with its answer, and nothing left of the template.
if (!llms.startsWith('# Pill\n\n> ')) problems.push('llms.txt: does not open with "# Pill" and a summary');
if (/<!--|-->/.test(llms)) problems.push('llms.txt: a comment or placeholder is left in it');
for (const f of FAQ) if (!llms.includes(`### ${f.q}\n\n${f.a}`)) problems.push(`llms.txt: the question "${f.q}" is missing`);
// A page marked deferLlms is not in it yet: linked there, the mark comes off.
for (const pg of INDEXED) if (llms.includes(`(${pageUrl(pg)})`) === !!pg.deferLlms) problems.push(`llms.txt: ${pg.deferLlms ? 'links to a page marked deferLlms' : 'no link to'} ${pageUrl(pg)}`);
// JSON-LD: one block on each indexed page, none on the 404, and it parses. The home page's FAQ markup is the FAQ section, question for question.
const faqCount = (home.match(/<details class="qa\b/g) || []).length;
FAQ.forEach((f, i) => { if (ENT_LEFT.test(f.q + ' ' + f.a)) problems.push(`FAQ: question ${i + 1} keeps an HTML entity after decoding: ${(f.q + ' ' + f.a).match(ENT_LEFT)[0]}`); });
if (!faqCount || FAQ.length !== faqCount) problems.push(`FAQ: read ${FAQ.length} questions from 10-faq.html, the page shows ${faqCount}`);
for (const pg of PAGES) {
  const blocks = [...OUT[pg.file].toString().matchAll(/<script type="application\/ld\+json">\n([\s\S]*?)\n<\/script>/g)];
  if (blocks.length !== (pg.noindex ? 0 : 1)) { problems.push(`${pg.file}: ${blocks.length} JSON-LD blocks, wants ${pg.noindex ? 0 : 1}`); continue; }
  if (pg.noindex) continue;
  let data;
  try { data = JSON.parse(blocks[0][1]); } catch (e) { problems.push(`${pg.file}: JSON-LD does not parse: ${e.message}`); continue; }
  const types = (data['@graph'] || []).map(n => n['@type']);
  const want = pg.key === 'home' ? ['Organization', 'WebSite', 'SoftwareApplication', 'FAQPage'] : pg.sandboxes ? ['TechArticle', 'Dataset', 'BreadcrumbList'] : pg.article ? ['TechArticle', 'BreadcrumbList', 'FAQPage'] : pg.essay ? ['TechArticle', 'BreadcrumbList']
    : pg.locale ? ['WebPage', 'SoftwareApplication', 'BreadcrumbList']
    : pg.ig === 'hub' ? ['CollectionPage', 'BreadcrumbList'] : pg.ig ? ['WebPage', 'BreadcrumbList', 'HowTo'] : ['WebPage', 'BreadcrumbList'];
  if (data['@context'] !== 'https://schema.org' || types.join() !== want.join()) problems.push(`${pg.file}: JSON-LD @graph is ${types.join(', ')}, wants ${want.join(', ')}`);
  const by = t => data['@graph'].find(n => n['@type'] === t);
  if (pg.key === 'home') {
    const qs = by('FAQPage')?.mainEntity || [];
    if (qs.length !== faqCount) problems.push(`index.html: FAQPage has ${qs.length} questions, the page shows ${faqCount}`);
    qs.forEach((q, i) => {
      if (q.name !== FAQ[i]?.q || q.acceptedAnswer?.text !== FAQ[i]?.a || /[<>]/.test(q.name + q.acceptedAnswer?.text)) problems.push(`index.html: FAQPage question ${i + 1} is not the page's`);
    });
    const app = by('SoftwareApplication');
    if (app?.offers?.price !== '0' || app?.operatingSystem !== 'macOS, Linux') problems.push('index.html: SoftwareApplication offer or operating system');
    // Its files follow the stable release by themselves, so a version beside them, in words, in a name or in the data, is wrong from the next one on.
    // Read as written and as shown: the page wraps its product names in tags, which would hide "Pill 1.0" from the first alone.
    const stale = `${home}\n${text(home)}`.match(/\bPill v?\d+\.\d+[\d.]*|"softwareVersion"/);
    if (stale) problems.push(`index.html: says ${stale[0]}, which the next release makes untrue`);
  } else {
    const items = by('BreadcrumbList')?.itemListElement || [];
    const trail = [...above(pg), pg];
    if (pg.article) {
      const qs = by('FAQPage')?.mainEntity || [], shown = (OUT[pg.file].toString().match(/<details class="qa\b/g) || []).length;
      if (!shown || qs.length !== shown) problems.push(`${pg.file}: FAQPage has ${qs.length} questions, the page shows ${shown}`);
      for (const q of qs) if (ENT_LEFT.test(q.name + ' ' + q.acceptedAnswer.text)) problems.push(`${pg.file}: a question keeps an HTML entity after decoding: ${q.name}`);
    }
    if (items.map(i => i.item).join() !== [SITE + '/', ...trail.map(pageUrl)].join() || items.slice(1).map(i => i.name).join() !== trail.map(p => p.crumb).join()) problems.push(`${pg.file}: BreadcrumbList is not Home -> ${trail.map(p => p.crumb).join(' -> ')}`);
  }
}
// The integrations. Every one the hub offers has its page, and none it holds back does; the directory, its JSON-LD, the sitemap and
// llms.txt name the same ones; and nothing of how the hub installs, confines or signs in to a tool is in anything that ships.
{
  const made = PAGES.filter(pg => pg.ig === 'detail'), hub = OUT['integrations/index.html'].toString(), slugs = made.map(pg => pg.key.slice('integrations/'.length));
  if (made.length !== INT.count || new Set(slugs).size !== INT.count) problems.push(`integrations: ${made.length} pages for ${INT.count} integrations`);
  const listed = [...((hub.match(/<div class="ig-lists">[\s\S]*?<section class="block paper"/) || [''])[0]).matchAll(/<a class="ig" href="\/integrations\/([^"\/]+)\/">/g)].map(m => m[1]);
  if (listed.join() !== slugs.join()) problems.push('integrations/index.html: does not list each integration once, in the order of its pages');
  const ld = JSON.parse((hub.match(/<script type="application\/ld\+json">\n([\s\S]*?)\n<\/script>/) || [, '{}'])[1])['@graph']?.[0]?.mainEntity;
  if (ld?.numberOfItems !== INT.count || ld.itemListElement.map(i => i.url).join() !== made.map(pageUrl).join()) problems.push('integrations/index.html: its ItemList is not the integrations');
  for (const s of INT.held) if (s !== 'quickbooks')
    for (const f of ['sitemap.xml', 'llms.txt', 'integrations/index.html', 'assets/integrations.json', 'assets/integrations.svg'])
      if (new RegExp(`/integrations/${s}/|"s":"${s}"|id="${s}"`).test(OUT[f].toString())) problems.push(`${f}: names ${s}, which the hub holds back`);
  // A page that is no longer made stays in public/ until someone deletes it, and would still be served.
  if (existsSync(join(pub, 'integrations'))) for (const f of walk(join(pub, 'integrations')).map(f => relative(pub, f))) if (!OUT[f]) problems.push(`public/${f}: nothing makes it; delete it`);
  for (const [f, b] of Object.entries(OUT)) if (/\.(?:html|txt)$/.test(f) && /\b\d+\+ (?:built-in )?integrations/.test(text(b.toString()))) problems.push(`${f}: gives a rounded count of integrations; write {{count}}`);
  const seen = {title: new Map(), desc: new Map()};
  for (const pg of INDEXED) for (const k of ['title', 'desc']) {
    if (!pg[k]?.trim()) problems.push(`${pg.file}: no ${k}`);
    else if (seen[k].has(pg[k])) problems.push(`${pg.file}: the same ${k} as ${seen[k].get(pg[k])}`);
    else seen[k].set(pg[k], pg.file);
    if (pg.ig && pg[k].length > (k === 'title' ? 65 : 158)) problems.push(`${pg.file}: a ${k} of ${pg[k].length} characters`);
  }
  const INSIDE = new RegExp([
    'dev\\.pill\\.', 'pill-plugin', '\\{endpoint\\}', '~/\\.', '~/Library', '/var/run/', '\\.sock\\b',
    '\\b(?:isolate_home|config_dir_\\w+|extra_dir_envs|file_envs|secret_config_file|seed_files|arg_bindings|profile_flag|multi_profile)\\b',
    '\\b(?:blocked_\\w+|block_(?:bare_env_vars|coder_paths|dotted_flags)|non_path_flags|normalize_blocked_flags|env_overrides|output_redaction|allow_read_only_stdin|exec_helpers|tier_(?:runtime|subcommands)|proxy_(?:allowed|max_tier|opt_in)|requires_socket_gate|capability_tiers|execution_locality|os_support)\\b',
    '\\b(?:download_urls|sha256|package_spec|git_url|git_rev|asset_pattern|max_(?:download|unpacked)_bytes|binary_name)\\b',
    '\\b(?:login_(?:complete_)?args|logout_args|test_(?:args|cleanup_args|json_match|mcp_tool)|legacy_provider|remote_mcp_\\w+|api_key_guided|oauth_pkce|agent_hints|setup_note)\\b',
  ].join('|'), 'i');
  // The names some of these programs go by inside Pill, which nobody looks for and the app does not show.
  const WRAPPER = /\b(?:Baku|BrowserSkill|Comfy CLI|Nextcloud MCP Server|Himalaya)\b/;
  // The engineering essay is about the public source, so it and its drawings may name these three, and nothing else of the list.
  const SOURCE = /~\/\.ssh\b|\bpill-plugin\.json\b|\bHKDF-SHA256\b/g;
  // The app's own name in an Android store reads like a plugin id. It is public in the one address that needs it, whole, and nowhere else.
  const STORE_PAGE = /https:\/\/global\.app\.mi\.com\/details\?id=dev\.pill\.app(?=["\s)]|$)/g;
  for (const [f, b] of Object.entries(OUT)) if (/\.(?:html|txt|xml|json|css|js|svg)$/.test(f)) {
    const said = b.toString().replace(STORE_PAGE, '');
    const t = /^(?:assets\/)?architecture\//.test(f) ? said.replace(SOURCE, '') : said, m = INSIDE.exec(t) || (/integrations|llms/.test(f) && (WRAPPER.exec(t) || /\b[0-9a-f]{40,64}\b/.exec(t)));
    if (m) problems.push(`${f}: says "${m[0]}", which is internal to Pill`);
  }
  for (const pg of made) {
    const main = (OUT[pg.file].toString().match(/<main[\s\S]*<\/main>/) || [''])[0], count = re => (main.match(re) || []).length;
    // The prompts are a person's words: a cluster has nodes, and a paper undefined references.
    const own = main.replace(/<ul class="doc-asks">[\s\S]*?<\/ul>/, '');
    if (/\{\{|\{\w+\}/.test(main) || /\bundefined\b|\[object/.test(own)) problems.push(`${pg.file}: a placeholder is left in it`);
    if (count(/<li><a class="ig" /g) < 4 || count(/<ul class="doc-asks">\n(?:\s*<li>[^\n]+<\/li>\n){3}\s*<\/ul>/g) !== 1 || count(/<ol class="doc-steps">\n(?:\s*<li>[^\n]+<\/li>\n){3,5}\s*<\/ol>/g) !== 1) problems.push(`${pg.file}: wants three to five steps, three prompts and at least four related integrations`);
    // What a hosted service does is done on its servers, and a sign-in is not promised to be gone the moment it is disconnected.
    if (/on your Hub/.test(pg.desc) || /straight away|immediately/.test(own)) problems.push(`${pg.file}: promises where the work is done, or that a sign-in is gone at once`);
    if (!text(own).includes('Pill is an AI workspace you run on your computer') || own.indexOf('class="ig-pill"') > own.indexOf('class="button signal"')) problems.push(`${pg.file}: asks for an install before it says what Pill is`);
    if (/<dd>(?:macOS|Linux) only<\/dd>/.test(own) !== /<p class="ig-only">[^<]+<\/p>\s*<a class="button/.test(own)) problems.push(`${pg.file}: does not say its one platform ahead of the install`);
    if (/\bnodes?\b/i.test(text(own).replace(/Node\.js/g, ''))) problems.push(`${pg.file}: says "node" (it is a Hub, or a connected machine)`);
  }
}
// The field report ships with every number in its place: a [BENCH: or [PRICE: left anywhere means the data did not reach the page.
for (const [f, b] of Object.entries(OUT)) if (/\.(?:html|json|txt|xml|css|js)$/.test(f)) {
  const m = UNBOUND.exec(b.toString());
  if (m) problems.push(`${f}: ${m[0]} was never filled in (src/landing/pages/sandboxes/data/benchmarks.json)`);
}
// Social cards: every page names the image with its size and its alt text, for Open Graph and for X.
for (const pg of PAGES) for (const t of ['og:site_name', 'og:locale', 'og:image:width', 'og:image:height', 'og:image:alt', 'twitter:title', 'twitter:description', 'twitter:image', 'twitter:image:alt'])
  if (!OUT[pg.file].toString().includes(`="${t}" content="`)) problems.push(`${pg.file}: no ${t}`);
const manifest = JSON.parse(OUT['manifest.webmanifest'].toString());
if (manifest.start_url !== '/' || !manifest.description) problems.push('manifest.webmanifest: start_url or description');
const headers = rd(join(pub, '_headers'), 'utf8');
for (const f of ['robots.txt', 'sitemap.xml', 'llms.txt']) if (!headers.includes(`\n/${f}\n  Cache-Control: public, max-age=3600\n`)) problems.push(`_headers: no Cache-Control for /${f}`);
// /install.sh and /install.ps1 are pill/scripts/ from pill-tech/pill, byte for byte, never edited here: ops/sync-installers.mjs
// copies them and writes ops/installers.json (commit, each file's SHA-256 and size); other bytes, or a copy cut short, fail.
// They are the emergency fallback: workers/site-analytics serves the stable release's own scripts first, so a release needs no re-sync.
{
  const sync = 'run node ops/sync-installers.mjs <pill checkout> <rev>';
  const WANT = {'install.sh': 'pill/scripts/install.sh', 'install.ps1': 'pill/scripts/install.ps1'};
  const ledgerFile = join(root, 'ops/installers.json');
  const ledger = existsSync(ledgerFile) ? JSON.parse(rd(ledgerFile, 'utf8')) : null;
  if (!ledger) problems.push(`ops/installers.json is missing; ${sync}`);
  else if (ledger.repo !== 'pill-tech/pill' || !/^[0-9a-f]{40}$/.test(ledger.commit || '')) problems.push('ops/installers.json: not pill-tech/pill at a full commit');
  for (const [name, path] of Object.entries(WANT)) {
    const file = join(pub, name), want = ledger?.files?.[name];
    if (!existsSync(file)) { problems.push(`public/${name} is missing; ${sync}`); continue; }
    const body = rd(file), text = body.toString('utf8');
    if (want?.path !== path) problems.push(`ops/installers.json: ${name} is not ${path}`);
    else if (body.length !== want.bytes || createHash('sha256').update(body).digest('hex') !== want.sha256)
      problems.push(`public/${name}: not the bytes ops/installers.json names; ${sync}`);
    if (!/^# BEGIN PILL RELEASE KEYS\r?\n[\s\S]*\n# END PILL RELEASE KEYS\r?$/m.test(text)) problems.push(`public/${name}: no release keys block`);
    if (!headers.includes(`\n/${name}\n  Content-Type: text/plain; charset=utf-8\n`)) problems.push(`_headers: /${name} is not served as text/plain; charset=utf-8`);
  }
  const sh = existsSync(join(pub, 'install.sh')) ? rd(join(pub, 'install.sh'), 'utf8') : '';
  if (sh && (!sh.startsWith('#!/usr/bin/env bash\n') || !sh.endsWith('\nmain "$@"\n'))) problems.push('public/install.sh: not a whole installer (#!/usr/bin/env bash first, main "$@" last)');
}
if (problems.length) {
  console.error('build-flagship:\n  ' + problems.join('\n  '));
  process.exit(1);
}

if (process.argv.includes('--check')) {
  const stale = Object.entries(OUT).filter(([p, b]) => !existsSync(join(pub, p)) || !rd(join(pub, p)).equals(b)).map(([p]) => 'public/' + p);
  if (!existsSync(LEDGER) || rd(LEDGER, 'utf8') !== LEDGER_OUT) stale.push('ops/lastmod.json');
  if (stale.length) {
    console.error(`build-flagship: out of date: ${stale.join(', ')}; run node ops/build-flagship.mjs`);
    process.exit(1);
  }
  console.log(`build-flagship: public/ matches src/landing/ (${Object.keys(OUT).length} files)`);
} else {
  for (const [p, b] of Object.entries(OUT)) {
    mkdirSync(dirname(join(pub, p)), {recursive: true});
    wr(join(pub, p), b);
    console.log(`public/${p}`, (b.length / 1024).toFixed(1) + ' KB');
  }
  wr(LEDGER, LEDGER_OUT);
  console.log('ops/lastmod.json');
}
