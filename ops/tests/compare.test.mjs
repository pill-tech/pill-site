// The pages under /compare/ as they ship: found by crawlers, linked from Support, counted by name, and in step with the integrations.
// Standard library only. Run: node --test ops/tests/compare.test.mjs

import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = f => readFileSync(join(root, f), 'utf8');
const plain = h => h.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

const MEMORY = 'Architecture and shared memory', MODELS = 'AI models and subscriptions', TOOLS = 'Built-in integrations and MCP', ACCESS = 'Approvals, autonomy and project isolation', DATA = 'License, platforms, storage and telemetry';
// Each comparison: its title, what it sets Pill beside (as the answer names them, and as its rows do), the makers' own hosts, its
// install buttons, the pages it leads to, and what it may say of each tool: [part, row, words], each as wide as its source.
const COMPARED = [
  {
    key: 'compare/desktop-agents', crumb: 'Compare desktop AI agents',
    names: ['Claude Desktop', 'Claude Code', 'Cursor', 'Goose'], rows: ['Claude Desktop and Code', 'Cursor (Grok Build)', 'Goose'],
    hosts: {Claude: ['code.claude.com', 'support.claude.com'], Cursor: ['forum.cursor.com', 'docs.grok.com'], Goose: ['goose-docs.ai']},
    buttons: ['cta:compare-install', 'cta:compare-install-end'],
    leads: ['/#download', '/integrations/', '/privacy/', '/use-cases/local-first-ai-workspace/'],
    said: [
      [DATA, 'Goose', 'GOOSE_TELEMETRY_ENABLED=false'],
      [DATA, 'Claude Desktop and Code', 'Automatic redacted error reports depend on your plan, version and connection.'],
      // It is the Cloud Agents' conversations that are kept, not all of them.
      [DATA, 'Cursor (Grok Build)', 'Cloud Agents run in isolated VMs. Grok Build keeps their encrypted conversations indefinitely by default. You can delete them.'],
      [ACCESS, 'Goose', 'The Goose server runs tools with your OS account’s permissions, without an OS sandbox.'],
    ],
  },
  {
    key: 'compare/self-hosted-ai-workspaces', crumb: 'Compare self-hosted AI workspaces',
    names: ['OpenClaw', 'AnythingLLM', 'LibreChat'], rows: ['OpenClaw', 'AnythingLLM', 'LibreChat'],
    hosts: {OpenClaw: ['docs.openclaw.ai'], AnythingLLM: ['docs.anythingllm.com'], LibreChat: ['www.librechat.ai']},
    buttons: ['cta:compare-workspaces-install', 'cta:compare-workspaces-install-end'],
    leads: ['/#download', '/integrations/', '/privacy/', '/use-cases/local-first-ai-workspace/', '/compare/desktop-agents/'],
    said: [
      // An agent has its own sign-in, but not a wall around it: a shared account can stand in.
      [MEMORY, 'OpenClaw', 'Multi-agent routing gives each agent its own workspace, auth profiles and SQLite sessions by default. If an agent’s OAuth credentials are missing or fail, it can fall back to a shared account for that profile.'],
      // The file switches it on. The facts themselves are each user's own, in the database.
      [MEMORY, 'LibreChat', 'Admins enable Memory in librechat.yaml. LibreChat stores each user’s saved facts as key/value pairs in MongoDB.'],
      [MODELS, 'OpenClaw', 'to Bedrock and Vertex AI with cloud credentials'],
      [MODELS, 'LibreChat', 'using API keys or cloud credentials.'],
      [TOOLS, 'OpenClaw', 'You can install more skills and plugins from ClawHub.'],
      // A server that runs as a local command is only ever set up in the file.
      [TOOLS, 'LibreChat', 'Configure MCP servers in librechat.yaml for local stdio or remote SSE, WebSocket and Streamable HTTP. The UI can also add remote servers.'],
      [ACCESS, 'OpenClaw', 'OpenClaw stores approval policies in SQLite by default'],
      [ACCESS, 'OpenClaw', 'is off by default, so host tools run directly. Its security model is one trust boundary per Gateway; untrusted users need separate Gateways.'],
      // One role for each user, wherever they work. Membership is what differs between workspaces.
      [ACCESS, 'AnythingLLM', 'In Docker multi-user mode, each user has one built-in or custom role. Workspace membership limits access unless the role grants access to all workspaces.'],
      [ACCESS, 'AnythingLLM', 'In scheduled runs, skill approval requests pass automatically.'],
      [ACCESS, 'LibreChat', 'The optional Code Interpreter runs code in a separate sandbox service (Apache-2.0). Agents can also run commands in a sandbox on a connected computer.'],
      // Three ways to get AnythingLLM, each under terms of its own.
      [DATA, 'AnythingLLM', 'The self-hosted Docker project uses the MIT License. Desktop for macOS, Windows and Linux has separate terms. The Android app uses GPLv3 or later.'],
      // What each sends by default, with the way to turn it off and what that way leaves on.
      [DATA, 'OpenClaw', 'OpenClaw sends daily update checks, installation counts and update outcomes to telemetry.openclaw.ai by default. Cloudflare adds approximate location to update checks. Those records are kept for three months.'],
      [DATA, 'OpenClaw', 'openclaw telemetry off or DO_NOT_TRACK=1 stops counts and feature statistics. Update checks, location and update outcomes continue.'],
      [DATA, 'OpenClaw', 'set update.checkOnStart to false or use OPENCLAW_NO_AUTO_UPDATE=1. ClawHub reporting has a separate switch.'],
      [DATA, 'AnythingLLM', 'AnythingLLM sends usage events to PostHog by default. A random, persistent ID links events such as chats sent and documents added. Turn telemetry off in Privacy settings or set DISABLE_TELEMETRY="true" on the server.'],
      [DATA, 'AnythingLLM', 'When online, model downloads, context window data from GitHub and external providers can still generate requests.'],
      [DATA, 'LibreChat', 'Langfuse exports full content by default when enabled. Set langfuse.privacy.mode to metricsOnly to redact it.'],
      [DATA, 'LibreChat', 'Docker Compose sets MEILI_NO_ANALYTICS=true. For Artifacts, self-host both Sandpack bundlers to avoid usage telemetry from the default CodeSandbox CDN.'],
    ],
  },
];
const partsOf = main => [...main.matchAll(/<h2(?: id="best-fit")?>([^<]+(?:<[^>]+>[^<]*)*?)<\/h2>\s*<dl class="doc-qa"[^>]*>([\s\S]*?)<\/dl>/g)]
  .map(([, heading, rows]) => [plain(heading), [...rows.matchAll(/<dt>([\s\S]*?)<\/dt><dd>([\s\S]*?)<\/dd>/g)].map(r => [plain(r[1]), plain(r[2])])]);
const mainOf = html => html.match(/<main[\s\S]*<\/main>/)[0];

for (const {key: KEY, crumb, names, rows, hosts, buttons, leads, said} of COMPARED) {
  const PATH = `/${KEY}/`, URL_ = `https://pill.dev${PATH}`;
  const page = read(`public${PATH}index.html`), source = read(`src/landing/pages${PATH}index.html`), main = mainOf(page), parts = partsOf(main);
  const one = re => { const all = [...page.matchAll(re)]; assert.equal(all.length, 1, String(re)); return all[0][1]; };

  test(`${KEY}: one title, description and canonical address, each short enough to be shown whole`, () => {
    const title = one(/<title>([^<]+)<\/title>/g), description = one(/<meta name="description" content="([^"]+)">/g);
    assert.ok(title.length <= 60, `${title.length}`);
    assert.ok(description.length <= 158, `${description.length}`);
    assert.equal(one(/<link rel="canonical" href="([^"]+)">/g), URL_);
    assert.equal(one(/<meta property="og:url" content="([^"]+)">/g), URL_);
    assert.ok(!page.includes('name="robots"'));
  });

  test(`${KEY}: JSON-LD names the page and the way to it from Home`, () => {
    const graph = JSON.parse(one(/<script type="application\/ld\+json">\n([\s\S]*?)\n<\/script>/g))['@graph'];
    assert.deepEqual(graph.map(n => n['@type']), ['WebPage', 'BreadcrumbList']);
    assert.equal(graph[0].url, URL_);
    // /compare/ has no page of its own, so the trail does not name one.
    assert.deepEqual(graph[1].itemListElement.map(i => [i.position, i.name, i.item]), [[1, 'Home', 'https://pill.dev/'], [2, crumb, URL_]]);
  });

  test(`${KEY}: two folders down, every address still starts at the root and is served`, () => {
    const local = [...page.matchAll(/\b(?:href|src)="([^"]+)"/g)].map(m => m[1]).filter(u => !/^(?:https?:|mailto:|#)/.test(u));
    const sent = read('public/_redirects').split('\n').map(l => l.trim().split(/\s+/)[0]); // /press-kit
    assert.ok(local.length > 10);
    for (const u of local) {
      assert.match(u, /^\/(?!\/)/, u);
      const f = u.replace(/[?#].*$/, '');
      assert.ok(sent.includes(f) || existsSync(join(root, 'public', f.endsWith('/') ? f + 'index.html' : f)), u);
    }
    for (const u of leads) assert.ok(main.includes(`href="${u}"`), u);
    // What it shares with the other pages is written with {{p}}, never a path of its own.
    assert.ok(!/(?:href|src)="(?:\/|\.)/.test(source));
  });

  test(`${KEY}: its counts are the integrations’ own, so a sync moves them`, () => {
    const list = JSON.parse(read('src/landing/data/integrations-manifest.json')).integrations, of = m => list.filter(e => e.mode === m).length;
    const n = {count: list.length, cli: of('cli'), localMcp: of('stdio_mcp'), hostedMcp: of('remote_mcp'), open: list.filter(e => e.sign_in.every(s => s === 'none')).length};
    const text = plain(main);
    // How many need no sign-in is said of the whole catalog, in a sentence of its own: few of them are hosted.
    for (const w of [`${n.count} built in`, `${n.count} built-in, opt-in integrations: ${n.cli} open-source CLI tools, ${n.localMcp} local Model Context Protocol (MCP) servers and ${n.hostedMcp} hosted MCP integrations.`, `Across the catalog, ${n.open} need no sign-in.`, `${n.count} opt-in integrations and zero app telemetry`, `All ${n.count} built-in CLI and MCP connections`])
      assert.ok(text.includes(w), w);
    assert.equal(text.split('need no sign-in').length, 2);
    assert.ok(!page.includes('{{'));
    for (const k of Object.keys(n)) assert.ok(source.includes(`{{${k}}}`), k);
    assert.ok(!/\b\d+ (?:built[- ]in|opt-in|CLI|local M|hosted MCP|open-source CLI|need no)/.test(source), 'a count is typed in by hand');
  });

  test(`${KEY}: the question is answered first, in 40 to 60 words, and names every tool`, () => {
    const [, heading, answer] = main.match(/<article class="doc-b">\s*<section class="doc-note" aria-labelledby="direct-answer">\s*<h2 id="direct-answer">([\s\S]*?)<\/h2>\s*<p>([\s\S]*?)<\/p>\s*<\/section>/);
    assert.match(plain(heading), /^How does Pill compare to .+\?$/);
    const words = plain(answer).split(' ').length;
    assert.ok(words >= 40 && words <= 60, `${words} words`);
    for (const name of ['Pill', ...names]) for (const said of [heading, answer]) assert.ok(plain(said).includes(name), name);
  });

  test(`${KEY}: under the answer, one link leads to the choice and one date says when this was checked`, () => {
    const [, between] = main.match(/<\/section>([\s\S]*?)<h2>Architecture and shared memory<\/h2>/);
    assert.equal(plain(between.replace(/<span/, ' <span')), 'See when each tool fits best Checked 26 December 2026');
    assert.deepEqual([...main.matchAll(/href="#([^"]+)"/g)].map(m => m[1]), ['best-fit']);
    assert.equal(page.split('id="best-fit"').length, 2);
    assert.ok(main.includes('<h2 id="best-fit">When each tool fits best</h2>'));
  });

  test(`${KEY}: each part says something of every tool, in the same order`, () => {
    const tools = ['Pill', ...rows], compared = parts.slice(0, -1), last = parts.at(-1);
    assert.deepEqual(compared.map(([heading]) => heading), [MEMORY, MODELS, TOOLS, ACCESS, DATA]);
    for (const [heading, said] of compared) {
      assert.deepEqual(said.map(r => r[0]), tools, heading);
      for (const [name, words] of said) assert.ok(words.length > 40, `${heading}: ${name}`);
    }
    assert.equal(last[0], 'When each tool fits best');
    assert.deepEqual(last[1].map(r => r[0]), tools.map(t => `Choose ${t}`));
    // The site's tables never wrap a cell, which prose this long would need.
    assert.ok(!main.includes('<table'));
  });

  test(`${KEY}: what it says of each tool is no wider than its source`, () => {
    const row = (heading, name) => parts.find(p => p[0] === heading)[1].find(r => r[0] === name)[1];
    // The relay is end-to-end encrypted between a screen and the Hub. A download link is not, as the privacy policy says too.
    assert.ok(row(DATA, 'Pill').includes('Traffic between your phone or browser and your Hub is end-to-end encrypted. Temporary file download links use HTTPS and the relay can read those files in transit.'));
    assert.match(main, /<dd>MIT License\.(?:(?!<\/dd>)[\s\S])*<a href="\/privacy\/">privacy policy<\/a>\.<\/p><\/dd>/);
    assert.ok(plain(read('public/privacy/index.html')).includes('file download links are not end-to-end encrypted'));
    for (const [heading, name, words] of said) assert.ok(row(heading, name).includes(words), `${name}: ${words}`);
    // Claims that did not hold when they were checked, and praise nobody measured.
    assert.ok(!/encrypted pill\.link relay|GOOSE_DISABLE_TELEMETRY|over 70|fast switching|lightweight|roles per workspace|no built-in phone-home|no OS VM sandbox/i.test(plain(main)));
  });

  test(`${KEY}: each tool it is compared with has its own maker’s pages as sources, each linked once`, () => {
    const away = [...main.matchAll(/<a href="(https:[^"]+)">/g)].map(m => new URL(m[1])).filter(u => !u.hostname.endsWith('pill.dev'));
    for (const [tool, own] of Object.entries(hosts)) assert.ok(away.filter(u => own.includes(u.hostname)).length >= 4, tool);
    assert.deepEqual(away.filter(u => !Object.values(hosts).flat().includes(u.hostname)).map(String), []);
    assert.equal(new Set(away.map(String)).size, away.length);
  });

  test(`${KEY}: both install buttons go to the download, under names the growth report counts as an install`, () => {
    const found = [...main.matchAll(/<a\b[^>]*\bhref="\/#download"[^>]*>/g)].map(m => m[0].match(/data-track="([^"]+)"/)?.[1]);
    assert.deepEqual(found, buttons);
    // One of them is in Signal; the last stands on a line of its own, ahead of what else there is to read.
    assert.equal(main.split('class="button signal"').length, 2);
    const [, last] = main.match(/<p class="actions"[^>]*><a [^>]*data-track="([^"]+)"[^>]*>(?:(?!<\/a>).)*<\/a><\/p>\s*<dl class="doc-qa"[^>]*>(?:(?!<h2)[\s\S])*<\/article>/);
    assert.equal(last, buttons[1]);
    const globs = [...read('ops/growth/aeo.py').matchAll(/target GLOB '(cta:\*-install[^']*)'/g)].map(m => new RegExp('^' + m[1].replaceAll('*', '.*') + '$'));
    assert.equal(globs.length, 2);
    for (const b of buttons) assert.ok(globs.some(g => g.test(b)), b);
    assert.equal(page.split('/assets/analytics.js?v=').length, 2);
  });

  test(`${KEY}: it offers nothing of Pill’s that is not there yet`, () => {
    const text = plain(main);
    assert.ok(text.includes('Runs on macOS and Linux (Windows isn’t supported yet)') && main.includes('href="https://fdroid.pill.dev/"'));
    assert.ok(!/App Store|Google Play|coming soon|\bPill \d/i.test(text));
  });
}

test('Pill’s own row reads the same in every comparison', () => {
  const [first, ...others] = COMPARED.map(({key}) => partsOf(mainOf(read(`public/${key}/index.html`))).map(([heading, said]) => [heading, said[0]]));
  assert.equal(first.length, 6);
  for (const other of others) assert.deepEqual(other, first);
});

test('Support, the sitemap and llms.txt each link to every comparison once', () => {
  const support = read('public/support/index.html'), data = [...support.match(/<h2>Your data<\/h2>([\s\S]*?)<\/article>/)[1].matchAll(/<p>([\s\S]*?)<\/p>/g)].map(m => m[1]);
  // Each stands after what the Hub stores, in a paragraph of its own, and is not counted as a link away.
  assert.equal(data.length, 1 + COMPARED.length);
  assert.ok(data[0].includes('href="/use-cases/local-first-ai-workspace/"'));
  COMPARED.forEach(({key, crumb}, i) => {
    assert.equal(support.split(`href="/${key}/"`).length, 2, key);
    assert.ok(data[1 + i].includes(`<a href="/${key}/">${crumb}</a>`) && !data[1 + i].includes('data-outbound'), key);
    assert.equal(read('public/sitemap.xml').split(`<loc>https://pill.dev/${key}/</loc>`).length, 2, key);
    assert.equal(read('public/llms.txt').split(`](https://pill.dev/${key}/)`).length, 2, key);
  });
});
