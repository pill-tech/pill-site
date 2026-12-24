// The pages under /integrations/: what ops/sync-integrations.mjs lets through, and what ops/build-flagship.mjs refuses to ship.
// Each case changes a copy of the site and expects the build to say why it stops. Standard library only.
// Run: node --test ops/tests/integrations.test.mjs

import assert from 'node:assert/strict';
import {execFile, execFileSync} from 'node:child_process';
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {describe, test} from 'node:test';
import {fileURLToPath} from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = f => readFileSync(join(root, f), 'utf8');
const manifest = JSON.parse(read('src/landing/data/integrations-manifest.json'));
const DATA = 'src/landing/data/integrations-';

const run = (dir, script, ...args) => new Promise(ok => execFile(process.execPath, [join(dir, 'ops', script), ...args], {encoding: 'utf8', maxBuffer: 32 << 20}, (e, out, err) => ok({status: e ? e.code : 0, out: out + err})));
/** A copy of the site (no film, no workers, no .git), changed by `change`, given to `then`. */
async function site(change, then) {
  const dir = mkdtempSync(join(tmpdir(), 'pill-int-'));
  try {
    for (const part of ['src', 'public', 'ops']) cpSync(join(root, part), join(dir, part), {recursive: true});
    const edit = (f, by) => writeFileSync(join(dir, f), by(readFileSync(join(dir, f), 'utf8')));
    change({dir, edit, json: (f, by) => edit(f, t => { const o = JSON.parse(t); by(o); return JSON.stringify(o, null, 1) + '\n'; })});
    return await then(dir);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
}
const refuses = (name, say, change) => test(name, async () => {
  const r = await site(change, dir => run(dir, 'build-flagship.mjs'));
  assert.equal(r.status, 1, r.out.slice(0, 400));
  assert.match(r.out, say);
});

describe('what is published', {concurrency: true}, () => {
  test('a page for each integration on offer, and none for one held back', () => {
    const made = readdirSync(join(root, 'public/integrations'), {withFileTypes: true}).filter(d => d.isDirectory()).map(d => d.name);
    assert.deepEqual(made.sort(), [...manifest.integrations.map(e => e.slug), 'quickbooks'].sort());
    const maps = read('public/sitemap.xml') + read('public/llms.txt');
    for (const e of manifest.integrations) assert.equal(maps.split(`https://pill.dev/integrations/${e.slug}/`).length, 3, e.slug);
    for (const s of manifest.held.filter(s => s !== 'quickbooks')) assert.ok(!maps.includes(`/integrations/${s}/`), s);
  });
  test('analytics on the integration pages, never on the three QuickBooks ones', () => {
    for (const p of ['', 'github/', 'xero/']) assert.ok(read(`public/integrations/${p}index.html`).includes('/assets/analytics.js'), p);
    for (const p of ['', 'reconnect/', 'disconnect/']) assert.ok(!read(`public/integrations/quickbooks/${p}index.html`).includes('analytics.js'), p);
  });
  test('the words follow how a tool signs in and where it runs', () => {
    const page = s => read(`public/integrations/${s}/index.html`).replace(/<[^>]+>/g, '');
    assert.match(page('aws'), /Browser device code, API key or token/);
    assert.match(page('coingecko'), /No account sign-in is required/);
    assert.match(page('apple-notes'), /macOS only/);
    assert.match(page('shopify'), /Linux only/);
    assert.match(page('ffmpeg'), /Audio &amp; Video Converter \(FFmpeg\) integration: Pill/);
    assert.match(page('dia'), /with none of your sign-ins, use Web Browser\./);
    assert.ok(!/Windows/.test(manifest.integrations.map(e => e.platforms).join()));
  });
});

describe('what the build refuses', {concurrency: 4}, () => {
  refuses('a plugin id in the words', /dev\.pill\./, s => s.json(DATA + 'manifest.json', o => { o.integrations[0].about = 'See dev.pill.github.'; }));
  refuses('a field of the plugin manifest', /blocked_subcommands/, s => s.json(DATA + 'copy.json', o => { o.prompts.github[0] = 'List blocked_subcommands'; }));
  refuses('the name a program has inside Pill', /"Baku", which is internal/, s => s.json(DATA + 'manifest.json', o => { o.integrations.find(e => e.slug === 'blender').about = 'Runs through Baku.'; }));
  refuses('a word changed on a QuickBooks page', /integrations\/quickbooks: not as Intuit reviewed it/, s => s.edit('src/landing/pages/integrations/quickbooks/index.html', t => t.replace('Which invoices are overdue?', 'Which invoices are late?')));
  refuses('a word changed in its part of the privacy policy', /privacy\/#quickbooks: not as Intuit reviewed it/, s => s.edit('src/landing/pages/privacy.html', t => t.replace('sign-in broker</h2>', 'broker</h2>')));
  refuses('two pages with one title', /the same title as/, s => s.json(DATA + 'manifest.json', o => { o.integrations.find(e => e.slug === 'gitlab').name = 'GitHub'; }));
  refuses('a page nothing makes any more', /public\/integrations\/gone\/index\.html: nothing makes it/, s => { mkdirSync(join(s.dir, 'public/integrations/gone')); writeFileSync(join(s.dir, 'public/integrations/gone/index.html'), 'x'); });
  refuses('a page for one the hub holds back', /which the hub holds back/, s => s.json(DATA + 'manifest.json', o => { o.held.push(o.integrations[0].slug); }));
});

describe('the sync', {concurrency: 4}, () => {
  const checks = (name, say, change) => test(name, async () => {
    const r = await site(change, dir => run(dir, 'sync-integrations.mjs', '--check'));
    if (say) { assert.equal(r.status, 1); assert.match(r.out, say); } else assert.equal(r.status, 0, r.out);
  });
  checks('the three files agree', null, () => {});
  checks('a field that is not public', /field install is not allowed/, s => s.json(DATA + 'manifest.json', o => { o.integrations[0].install = {}; }));
  checks('no copy for one held back', /quickbooks: no prompts/, s => s.json(DATA + 'copy.json', o => { delete o.prompts.quickbooks; }));
  checks('one prompt used twice', /has the same prompt as/, s => s.json(DATA + 'copy.json', o => { o.prompts.github[0] = o.prompts.gitlab[0]; }));

  /** A clone of pill-tech/pill as far as the sync reads it: the hub's list, and two integrations. */
  const pill = (svg, held = '"beta"') => {
    const dir = mkdtempSync(join(tmpdir(), 'pill-src-')), put = (f, t) => { mkdirSync(dirname(join(dir, f)), {recursive: true}); writeFileSync(join(dir, f), t); };
    const m = id => JSON.stringify({id: `dev.pill.${id}`, name: 'Wrapper', display_name: id, summary: `${id} things.`, about: 'About it.', category: 'projects_tasks', runtime: {mode: 'cli', execution_locality: 'any_node', os_support: ['windows', 'macos'], capability_tiers: ['read_only'], blocked_subcommands: [['x']]}, auth: {providers: [{flow: 'device_code'}, {flow: 'api_key_guided'}]}, permissions: {network: ['api.example.com']}});
    put('pill/crates/hub/src/integrations.rs', `pub const HIDDEN_BUILT_IN_INTEGRATIONS: &[&str] = &[\n    ${held},\n];\n`);
    for (const id of ['alpha', 'beta']) { put(`pill/plugins/integrations/${id}/pill-plugin.json`, m(id)); put(`pill/plugins/integrations/${id}/icon.svg`, svg); }
    const git = (...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a], {stdio: 'ignore'});
    git('init', '-q'); git('add', '.'); git('commit', '-qm', 'x');
    return dir;
  };
  const synced = async (svg, held) => {
    const src = pill(svg, held);
    try {
      return await site(s => s.json(DATA + 'copy.json', o => { o.prompts = {alpha: ['a', 'b', 'c'], beta: ['d', 'e', 'f']}; o.toolAliases = {}; o.aboutFallbacks = {}; o.onlineTools = []; o.signInWaysFor = {}; o.whereDataGoesFor = {}; o.attributions = {genericSlugs: [], overrides: {}}; }), async dir => {
        const r = await run(dir, 'sync-integrations.mjs', src, 'HEAD'), f = join(dir, DATA + 'manifest.json');
        return {...r, text: readFileSync(f, 'utf8'), icons: existsSync(join(dir, DATA + 'icons.json')) ? readFileSync(join(dir, DATA + 'icons.json'), 'utf8') : ''};
      });
    } finally { rmSync(src, {recursive: true, force: true}); }
  };
  test('takes the public facts alone, and leaves out what the hub holds back', async () => {
    const r = await synced('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#fff"><path d="M1 1h2"/></svg>');
    assert.equal(r.status, 0, r.out);
    const o = JSON.parse(r.text);
    assert.deepEqual(o.held, ['beta']);
    assert.deepEqual(o.integrations, [{slug: 'alpha', name: 'alpha', category: 'projects_tasks', summary: 'alpha things', about: 'About it.', mode: 'cli', runs_on: 'any_machine', platforms: ['macos'], levels: ['read_only'], sign_in: ['device_code', 'api_key_guided'], online: 'yes'}]);
    assert.ok(!/Wrapper|blocked|example\.com|dev\.pill/.test(r.text));
    assert.deepEqual(JSON.parse(r.icons), {alpha: '<g fill="none" stroke="#fff"><path d="M1 1h2"/></g>'});
  });
  for (const [what, svg] of [['a script', '<script>1</script><path d="M1 1"/>'], ['a handler', '<path d="M1 1" onload="x()"/>'], ['an address', '<path d="M1 1" fill="url(https://example.com/x)"/>'], ['an image', '<image href="https://example.com/x.png"/>']])
    test(`an icon with ${what} stops it`, async () => {
      const r = await synced(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">${svg}</svg>`);
      assert.equal(r.status, 1);
      assert.match(r.out, /icon\.svg/);
    });
});
