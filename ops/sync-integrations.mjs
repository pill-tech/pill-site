#!/usr/bin/env node
// Writes the public facts of Pill's built-in integrations, and their icons, for the pages under /integrations/.
//   node ops/sync-integrations.mjs <pill checkout> [rev]           write src/landing/data/integrations-{manifest,icons}.json
//   node ops/sync-integrations.mjs --check                         the two files and integrations-copy.json agree
//   node ops/sync-integrations.mjs --check <pill checkout> [rev]   the same, and the two files are what that commit gives
// <pill checkout> is a clone of pill-tech/pill; rev (default origin/main) is the commit to read.
//
// Nothing is copied from a plugin manifest as it is. entry() below names each fact that may be public and writes it in
// words of this site's own; a field it does not name never reaches this repository. An icon is written again from the
// shapes and paints it is allowed to have.
//
// What the hub holds back (HIDDEN_BUILT_IN_INTEGRATIONS, crates/hub/src/integrations.rs) is read from the hub's own
// source: those are named under "held" and get no page until the hub offers them. Their copy stays in
// integrations-copy.json, so a sync after that publishes them.

import {execFileSync} from 'node:child_process';
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const REPO = 'pill-tech/pill';
const PLUGINS = 'pill/plugins/integrations';
const HUB = 'pill/crates/hub/src/integrations.rs';
const ID = 'dev.pill.';
const data = join(dirname(fileURLToPath(import.meta.url)), '..', 'src/landing/data');
const MANIFEST = join(data, 'integrations-manifest.json'), ICONS = join(data, 'integrations-icons.json'), COPY = join(data, 'integrations-copy.json');

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const FIELDS = ['slug', 'name', 'category', 'subcategory', 'summary', 'about', 'mode', 'runs_on', 'platforms', 'levels', 'sign_in', 'online', 'mac_permissions', 'accounts', 'leaves', 'instead'];
const NEEDS = ['slug', 'name', 'category', 'summary', 'mode', 'runs_on', 'platforms', 'levels', 'sign_in', 'online', 'leaves'];
const ONE_OF = {
  mode: ['cli', 'stdio_mcp', 'remote_mcp'],
  runs_on: ['any_machine', 'one_machine', 'mac', 'hub'],
  platforms: ['macos', 'linux'],
  levels: ['read_only', 'standard', 'admin'],
  sign_in: ['remote_mcp_oauth', 'oauth_pkce', 'api_key_guided', 'device_code', 'local_permission', 'none', 'session_vault', 'browser_session', 'qr_code', 'extension_pair'],
  online: ['yes', 'no', 'unsaid'],
  leaves: ['disconnect', 'remove'],
  mac_permissions: ['calendars', 'reminders', 'automation', 'full_disk_access'],
};
const RUNS_ON = {any_node: 'any_machine', local_host_only: 'one_machine', macos_node_only: 'mac', hub_direct: 'hub'};
// Pill 1.0 runs on these two. What a tool supports beyond them is not said until Pill does.
const SHIPS = ['macos', 'linux'];

const problems = [];
const bad = (at, say) => problems.push(`${at}: ${say}`);
const json = f => JSON.parse(readFileSync(f, 'utf8'));
const write = o => JSON.stringify(o, null, 1) + '\n';

// Many files of one commit in one git process: `cat-file --batch` answers each `<commit>:<path>` in turn.
function reader(checkout, rev) {
  const git = (args, input) => execFileSync('git', ['-C', checkout, ...args], {input, maxBuffer: 256 << 20});
  const commit = git(['rev-parse', '--verify', '--end-of-options', `${rev}^{commit}`]).toString().trim();
  const list = path => git(['ls-tree', '--name-only', commit, `${path}/`]).toString().split('\n').filter(Boolean);
  const files = paths => {
    const out = git(['cat-file', '--batch'], paths.map(p => `${commit}:${p}\n`).join('')), got = {};
    let i = 0;
    for (const p of paths) {
      const end = out.indexOf(10, i), head = out.subarray(i, end).toString();
      i = end + 1;
      const size = /^[0-9a-f]{40,64} blob (\d+)$/.exec(head);
      if (!size) continue; // "<name> missing"
      got[p] = out.subarray(i, i + +size[1]).toString('utf8');
      i += +size[1] + 1;
    }
    return got;
  };
  return {commit, list, files};
}

// Only these reach the site, each under a name of the site's own.
function entry(slug, m, shown) {
  const run = m.runtime || {}, auth = m.auth || {};
  const flows = auth.flow ? [auth.flow] : (auth.providers || []).map(p => p.flow);
  const hosts = m.permissions?.network;
  const e = {
    slug,
    name: shown(slug),
    category: m.category,
    subcategory: m.subcategory || undefined,
    summary: (m.summary || '').trim().replace(/\.$/, ''),
    about: (m.about || '').trim() || undefined,
    mode: run.mode,
    runs_on: RUNS_ON[run.execution_locality],
    platforms: SHIPS.filter(os => (run.os_support || []).includes(os)),
    levels: ONE_OF.levels.filter(l => (run.capability_tiers || []).includes(l)),
    // Several ways in: each kind once, in the order they are offered. "none" beside another is a way in too.
    sign_in: [...new Set(flows)],
    // Whether it reaches the network at all, never which hosts. A program that only talks to this machine does not.
    online: !Array.isArray(hosts) ? 'unsaid' : hosts.some(h => !/^(?:127\.0\.0\.1|localhost|\[?::1\]?)(?::|$)/.test(h)) ? 'yes' : 'no',
    mac_permissions: m.permissions?.os_permissions?.length ? [...m.permissions.os_permissions] : undefined,
    accounts: m.profiles?.multi_profile === true || undefined,
    // The app's last button: Remove for a tool that keeps no profile, Disconnect for one that does (leaveSays, Detail.tsx). One with
    // nothing to sign in to still keeps a profile where a vendor hosts it, where it belongs to one machine, or where adding it asks for
    // anything (NoneKind, SetupKinds.tsx).
    leaves: flows.some(f => f !== 'none') || run.mode === 'remote_mcp' || run.per_machine || ['local_host_only', 'macos_node_only'].includes(run.execution_locality) || auth.fields?.length || auth.secrets?.length ? 'disconnect' : 'remove',
    instead: m.instead ? {slug: m.instead.id.replace(ID, ''), name: shown(m.instead.id.replace(ID, '')), says: m.instead.says} : undefined,
  };
  return JSON.parse(JSON.stringify(e));
}

// An icon is drawn again from what it may hold: these shapes, these attributes, and values that can only be a number, a path, a
// colour or a word. Anything else stops the sync. The root's paint moves to a group, so the site's own svg rules cannot replace it.
const SHAPES = new Set(['path', 'circle', 'ellipse', 'rect', 'polyline', 'polygon', 'line']);
const PAINT = {
  fill: /^(?:none|currentColor|#[0-9a-f]{3}|#[0-9a-f]{6})$/i, stroke: /^(?:none|currentColor|#[0-9a-f]{3}|#[0-9a-f]{6})$/i,
  'fill-opacity': /^[\d.]+$/, 'stroke-opacity': /^[\d.]+$/, opacity: /^[\d.]+$/, 'stroke-width': /^[\d.]+$/,
  'stroke-linecap': /^(?:round|butt|square)$/, 'stroke-linejoin': /^(?:round|miter|bevel)$/, 'fill-rule': /^(?:evenodd|nonzero)$/, 'clip-rule': /^(?:evenodd|nonzero)$/,
  transform: /^(?:(?:rotate|translate|scale|matrix|skewX|skewY)\([-\d.,\s e]+\)\s*)+$/,
};
const NUMBER = /^-?[\d.]+$/;
const SHAPE = {
  ...PAINT, d: /^[-\d.,\s eMmLlHhVvCcSsQqTtAaZz]+$/, points: /^[-\d.,\s e]+$/,
  ...Object.fromEntries(['cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'width', 'height', 'x1', 'x2', 'y1', 'y2'].map(k => [k, NUMBER])),
};
function icon(slug, svg) {
  const attrs = (s, may) => [...s.matchAll(/([\w:-]+)\s*=\s*"([^"]*)"/g)].map(([, k, v]) => {
    if (!may[k]?.test(v)) bad(slug, `icon.svg: ${k}="${v.slice(0, 40)}" is not allowed`);
    return `${k}="${v}"`;
  }).join(' ');
  const root = /^\s*<svg\b([^>]*)>([\s\S]*)<\/svg>\s*$/.exec(svg);
  if (!root || !/\sviewBox="0 0 24 24"/.test(root[1])) { bad(slug, 'icon.svg: not one <svg viewBox="0 0 24 24">'); return ''; }
  const paint = attrs(root[1].replace(/\s(?:xmlns|viewBox)="[^"]*"/g, ''), PAINT);
  const shapes = [];
  const left = root[2].replace(/<([a-zA-Z]+)\b([^<>]*?)\s*(?:\/>|><\/\1>)/g, (all, tag, a) => {
    if (!SHAPES.has(tag)) bad(slug, `icon.svg: <${tag}> is not allowed`);
    shapes.push(`<${tag} ${attrs(a, SHAPE)}/>`);
    return '';
  });
  if (left.trim() || !shapes.length) bad(slug, `icon.svg: ${left.trim().slice(0, 40) || 'nothing drawn'}`);
  return paint ? `<g ${paint}>${shapes.join('')}</g>` : shapes.join('');
}

function derive(checkout, rev) {
  const {commit, list, files} = reader(checkout, rev);
  const slugs = list(PLUGINS).map(p => p.slice(PLUGINS.length + 1)).filter(s => SLUG.test(s)).sort();
  const got = files([HUB, ...slugs.flatMap(s => [`${PLUGINS}/${s}/pill-plugin.json`, `${PLUGINS}/${s}/icon.svg`])]);
  const found = {};
  for (const s of slugs) {
    const m = got[`${PLUGINS}/${s}/pill-plugin.json`];
    if (!m) { bad(s, 'no pill-plugin.json'); continue; }
    found[s] = JSON.parse(m);
    if (found[s].id !== ID + s) bad(s, 'its id is not its folder\'s');
  }
  const list_ = /pub const HIDDEN_BUILT_IN_INTEGRATIONS: &\[&str\] = &\[([^\]]*)\];/.exec(got[HUB] || '');
  if (!list_) { bad(HUB, 'HIDDEN_BUILT_IN_INTEGRATIONS is not there'); return {}; }
  const held = [...list_[1].matchAll(/"([^"]+)"/g)].map(m => m[1]).sort();
  for (const s of held) if (!found[s]) bad(s, 'held back by the hub, and not in the catalog');
  const shown = s => found[s] ? found[s].display_name || found[s].name : undefined;
  const integrations = [], icons = {};
  for (const s of slugs) {
    if (!found[s] || held.includes(s)) continue;
    integrations.push(entry(s, found[s], shown));
    icons[s] = icon(s, got[`${PLUGINS}/${s}/icon.svg`] || '');
  }
  return {manifest: {repo: REPO, commit, count: integrations.length, held, integrations}, icons};
}

// What must hold of the three files, whoever wrote them.
function agree({manifest, icons, copy}) {
  const all = manifest.integrations, slugs = all.map(e => e.slug), at = Object.fromEntries(all.map(e => [e.slug, e]));
  if (manifest.repo !== REPO || !/^[0-9a-f]{40}$/.test(manifest.commit || '')) bad('integrations-manifest.json', `not ${REPO} at a full commit`);
  if (manifest.count !== all.length) bad('integrations-manifest.json', `says ${manifest.count}, holds ${all.length}`);
  if (slugs.join() !== [...new Set(slugs)].sort().join()) bad('integrations-manifest.json', 'not each slug once, in order');
  for (const k of Object.keys(manifest)) if (!['repo', 'commit', 'count', 'held', 'integrations'].includes(k)) bad('integrations-manifest.json', `field ${k} is not allowed`);
  for (const e of all) {
    for (const k of Object.keys(e)) if (!FIELDS.includes(k)) bad(e.slug, `field ${k} is not allowed`);
    for (const k of NEEDS) if (e[k] === undefined || e[k].length === 0) bad(e.slug, `no ${k}`);
    for (const [k, may] of Object.entries(ONE_OF)) for (const v of [e[k] ?? []].flat()) if (!may.includes(v)) bad(e.slug, `${k} is ${v}`);
    if (!SLUG.test(e.slug) || manifest.held.includes(e.slug)) bad(e.slug, 'not a slug, or held back');
    const cat = copy.categories[e.category];
    if (!cat) bad(e.slug, `category ${e.category} has no label`);
    else if (e.subcategory ? !cat.subcategories[e.subcategory] : Object.keys(cat.subcategories).length) bad(e.slug, `subcategory ${e.subcategory} has no label`);
    if (!e.about && !copy.aboutFallbacks[e.slug]) bad(e.slug, 'no about, and no fallback for it');
    // A sign-in is described by what its own setup asks for, never by its kind alone.
    if (e.sign_in.some(f => f !== 'none') && !copy.setup[e.slug]?.steps?.length) bad(e.slug, 'signs in, and integrations-copy.json has no setup steps for it');
    if (e.instead && (at[e.instead.slug]?.name !== e.instead.name || Object.keys(e.instead).sort().join() !== 'name,says,slug')) bad(e.slug, 'points to an integration that is not offered');
  }
  if (Object.keys(icons).join() !== slugs.join()) bad('integrations-icons.json', 'not one icon for each integration, in order');
  // The copy covers every built-in, the held ones too, so one the hub starts to offer has its words ready.
  const every = [...slugs, ...manifest.held].sort(), said = new Map();
  if (Object.keys(copy.prompts).sort().join() !== every.join())
    for (const s of new Set([...every, ...Object.keys(copy.prompts)])) if (!every.includes(s) || !copy.prompts[s]) bad(s, every.includes(s) ? 'no prompts in integrations-copy.json' : 'prompts for an integration that is not built in');
  for (const [s, asks] of Object.entries(copy.prompts)) {
    if (!Array.isArray(asks) || asks.length !== 3 || asks.some(a => typeof a !== 'string' || !a.trim())) bad(s, 'does not have three prompts');
    else for (const a of asks) { if (said.has(a)) bad(s, `has the same prompt as ${said.get(a)}`); said.set(a, s); }
  }
  for (const [k, of] of [['toolAliases', Object.keys(copy.toolAliases)], ['aboutFallbacks', Object.keys(copy.aboutFallbacks)], ['aboutOverrides', Object.keys(copy.aboutOverrides)], ['onlineTools', copy.onlineTools], ['hosts', Object.keys(copy.hosts)], ...['setup', 'searchTerms', 'factsFor', 'whereDataGoesFor', 'disconnectFor'].map(k => [k, Object.keys(copy[k])]), ['attributions', [...copy.attributions.genericSlugs, ...Object.keys(copy.attributions.overrides)]]])
    for (const s of of) if (!every.includes(s)) bad(`integrations-copy.json ${k}`, `${s} is not built in`);
}

const args = process.argv.slice(2), check = args[0] === '--check';
const [checkout, rev = 'origin/main'] = check ? args.slice(1) : args;
if ((!check && !checkout) || checkout?.startsWith('-') || rev.startsWith('-')) {
  console.error('usage: node ops/sync-integrations.mjs <pill checkout> [rev]\n       node ops/sync-integrations.mjs --check [<pill checkout> [rev]]');
  process.exit(2);
}
const stop = () => {
  if (!problems.length) return;
  console.error('sync-integrations:\n  ' + problems.join('\n  '));
  process.exit(1);
};
const copy = json(COPY);
let now = check && existsSync(MANIFEST) && existsSync(ICONS) ? {manifest: json(MANIFEST), icons: json(ICONS)} : null;
if (check && !now) { bad('src/landing/data', 'integrations-manifest.json or integrations-icons.json is missing'); stop(); }
if (checkout) {
  const fresh = derive(checkout, rev);
  stop();
  if (check) {
    // The commit alone may move: what is compared is what the pages are made of.
    const facts = o => write({...o.manifest, commit: ''}) + write(o.icons);
    if (facts(fresh) !== facts(now)) bad('src/landing/data', `behind ${REPO} at ${fresh.manifest.commit}; run node ops/sync-integrations.mjs <pill checkout> [rev]`);
  } else now = fresh;
}
agree({...now, copy});
stop();
const n = now.manifest;
if (!check) {
  writeFileSync(MANIFEST, write(n));
  writeFileSync(ICONS, write(now.icons));
}
console.log(`sync-integrations: ${n.count} offered, ${n.held.length} held back, ${Object.keys(copy.prompts).length} with copy, at ${n.commit}${check ? '' : ', written'}`);
