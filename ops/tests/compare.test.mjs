// The pages under /compare/ as they ship: found by crawlers, linked from Support, counted by name, and in step with the integrations.
// Standard library only. Run: node --test ops/tests/compare.test.mjs

import assert from 'node:assert/strict';
import {existsSync, readdirSync, readFileSync} from 'node:fs';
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
// One bug followed from the report to the release, not a grid of features: it has parts of its own, a worked example and questions, and says
// nothing of models, MCP, storage or telemetry, which the other two compare. It is read with them below, and by itself after them.
const DEFINES = 'Who defines each handoff', REPORT = 'Report the bug', VERIFY = 'Verify the fix and loop on failed tests', NOTES = 'Draft release notes from verified behavior', SIGN = 'Separate code review from release sign-off';
const WORKFLOWS = {
  key: 'compare/agent-workflows', crumb: 'Compare AI agent workflows', checked: '28 December 2026', headings: [DEFINES, REPORT, VERIFY, NOTES, SIGN], early: true,
  names: ['CrewAI', 'Devin'], rows: ['CrewAI', 'Devin'],
  hosts: {CrewAI: ['docs.crewai.com', 'github.com'], Devin: ['docs.devin.ai', 'devin.ai']},
  buttons: ['cta:compare-workflows-install', 'cta:compare-workflows-install-end'],
  leads: ['/#download', '/integrations/', '/privacy/', '/use-cases/local-first-ai-workspace/', '/compare/desktop-agents/', '/compare/self-hosted-ai-workspaces/'],
  said: [
    // Handoffs are code, but a run needs no cloud. Its steps share state as it is; @persist is what outlasts the run.
    [DEFINES, 'CrewAI', 'Workflows run locally through the CrewAI CLI or deploy to cloud or on-premises AMP (CrewAI README). Steps in a Flow share state during a run. Add @persist to save it for recovery after a restart or reuse in a later run (SQLite by default).'],
    [VERIFY, 'CrewAI', 'If the row count is wrong, the Flow sends the result back to the fixing Crew. Later steps can read the counts from Flow state.'],
    // Devin is not only a cloud VM, nor only one ticket at a time.
    [DEFINES, 'Devin', 'through Devin CLI on local files, hand context and branches to a cloud VM with CLI handoff'],
    [DEFINES, 'Devin', 'Devin Bots coordinate memory, multi-session outcomes, automations and review queues.'],
    [VERIFY, 'Devin', 'testing runs can also capture recordings.'],
    // Asked, not promised: what Devin does by itself after a failed check depends on the session and who may reach it.
    [VERIFY, 'Devin', 'If a check fails or a reviewer requests changes, ask Devin to update the branch, rerun the test and post the result on the pull request.'],
    // A person works in Discussions and Inbox. The wiki, the board and the Tasks are the agents' own, and a bug is only ever mentioned.
    [DEFINES, 'Pill', 'Each project on your self-hosted Hub has its own wiki for settled decisions, live state for current work and an agent board for coordination. With Memory on, agents can also search past conversations through Recall.'],
    [DEFINES, 'Pill', 'You work in Discussions and Inbox, and pick a model and harness for each role by what that model does best.'],
    // Rules, approvals and grants are set apart: no one dial authorizes everything.
    [DEFINES, 'Pill', 'Set project rules for decisions you want brought to Inbox. You can also set how often each role asks before acting.'],
    [REPORT, 'Pill', 'Open a Discussion in the project, mention that orders-export.csv exports 99 rows instead of 100, and leave it there. The project’s Hive files a Task. Agents share the bug report and coordinate the fix, so you can leave the handoff to them.'],
    [VERIFY, 'Pill', 'The passing result stays with the Task, the board and the pull request.'],
    [NOTES, 'Pill', 'The release notes are a Deliverable: open them, pin a note to the paragraph you want changed, edit them yourself or compare revisions.'],
    // Sign-off is a rule of the project in the example, never something Pill does to every release.
    [SIGN, 'Pill', 'In this project, releases need your sign-off. Pill sends an Ask to Inbox with the release notes and the passing 100-row check, and waits for your approval before shipping.'],
    ['When each tool fits best', 'Choose Pill', 'step back in at Inbox: Asks for the approvals you require, Notices for finished Deliverables.'],
    [SIGN, 'Devin', 'release consent stays separate from PR approval.'],
  ],
};
// Three open-source workspaces set beside two closed ones. Its parts are the grid's, each a little wider, with the questions of the workflow
// comparison. It says more of telemetry, sandboxes and prices than the others do, so what it may say of each is held closer to its source.
const OPEN_MODELS = 'AI models, subscriptions and pricing', OPEN_TOOLS = 'Built-in integrations, extensions and MCP', OPEN_ACCESS = 'Sandboxing, approvals and project isolation';
const OPEN = {
  key: 'compare/open-source-agent-workspaces', crumb: 'Compare AI agent workspaces', checked: '29 December 2026', headings: [MEMORY, OPEN_MODELS, OPEN_TOOLS, OPEN_ACCESS, DATA], early: true,
  names: ['Claude Desktop', 'Devin Desktop', 'n8n Werk', 'Pi Roam'], rows: ['Claude Desktop', 'Devin Desktop', 'n8n Werk', 'Pi Roam'],
  hosts: {'Claude Desktop': ['claude.com', 'code.claude.com', 'support.claude.com'], 'Devin Desktop': ['devin.ai', 'docs.devin.ai'], 'n8n Werk': ['github.com', 'n8n.io'], 'Pi Roam': ['pi.dev', 'earendil.com', 'docs.earendil.com', 'github.com']},
  buttons: ['cta:compare-oss-workspaces-install', 'cta:compare-oss-workspaces-install-end'],
  leads: ['/#download', '/integrations/', '/privacy/', '/use-cases/local-first-ai-workspace/', '/compare/desktop-agents/', '/compare/self-hosted-ai-workspaces/'],
  said: [
    [MEMORY, 'Pill', 'Each project has its own wiki for settled decisions, live state for current work and an agent board for coordination. With Memory on, agents can also search past conversations through Recall.'],
    // Since October 2026 a new Cowork task on a personal plan is not run on the computer it was started from.
    [MEMORY, 'Claude Desktop', 'On Pro, Max and Ultra plans, new Cowork tasks run in the cloud.'],
    [MEMORY, 'Devin Desktop', 'Through the Agent Client Protocol (ACP, also in preview)'],
    [OPEN_MODELS, 'Devin Desktop', 'The standard Free plan has a light quota and no Devin Cloud. Pro raises the quota and adds Devin Cloud, Max raises it again and adds Devin Bots, and Teams draws on one pool of shared credits. A separate “Free with ChatGPT” offer includes 30 days of Cloud credit and Devin Bots.'],
    // The license covers the source, the terms the builds.
    [OPEN_MODELS, 'n8n Werk', 'terms for the builds it distributes cover business use only, as is and with no support commitment.'],
    // Not every credential is the Hub's: these two leave their tokens on the node that hosts the profile (SECURITY.md of pill-tech/pill, v1.0.3).
    [OPEN_TOOLS, 'Pill', 'Your Hub encrypts the credentials it stores. Some integrations, such as AWS IAM Identity Center and PlanetScale, keep their browser sign-in tokens in a private file on the connected machine instead.'],
    [DATA, 'Pill', 'Your Hub holds conversations, shared memory and the credentials you save there.'],
    // Extensions are Enterprise's alone to limit.
    [OPEN_TOOLS, 'Devin Desktop', 'Teams and Enterprise admins can limit members to approved MCP servers; Enterprise admins can limit editor extensions too.'],
    // Roam's own switch, not the Pi CLI's project trust.
    [OPEN_TOOLS, 'Pi Roam', 'A project’s own .pi/mcp.json stays off until someone turns it on.'],
    // A compartment is a wall around projects, not another word for one.
    [OPEN_ACCESS, 'Pill', 'Separate projects keep separate Recall, wiki, board, roles and integration grants. A sealed compartment separates its projects from every project outside it in both directions.'],
    [OPEN_ACCESS, 'Claude Desktop', 'In the terminal and VS Code, Claude Code starts in Auto mode, where a separate classifier reviews actions; Manual mode asks you before edits and commands.'],
    [OPEN_ACCESS, 'Devin Desktop', 'An opt-in sandbox, in research preview, uses macOS Seatbelt or Linux bubblewrap. With it on, Devin refuses to start where commands can’t be isolated, which includes Windows.'],
    [OPEN_ACCESS, 'n8n Werk', 'With local sandboxing on, commands run in macOS Seatbelt or Linux bubblewrap. n8n’s terms say the sandbox reduces risk but doesn’t guarantee isolation. Full sandboxing on Windows is still planned: commands that can write there have no file or network isolation.'],
    [OPEN_ACCESS, 'Pi Roam', 'sandboxing hasn’t shipped yet: agents run with full access to the machines they work on.'],
    // The relay's words are the ones Legal cleared for 1.0.3, and those after them the other comparisons' own.
    [DATA, 'Pill', 'The optional pill.link relay is off until you turn it on, in the app or in the terminal, where pressing Start Pill during first-time setup turns it on after saying so on screen (with other options in Advanced settings). Traffic between your phone or browser and your Hub is end-to-end encrypted. Temporary file download links use HTTPS and the relay can read those files in transit.'],
    // What the test was, who it reached, and what Anthropic says of it: no more, and nothing left out in its favour or against it.
    [DATA, 'Claude Desktop', 'ran in Claude Desktop from 15 to 27 December 2026 on fewer than 10% of Free, Pro, Max and Ultra accounts.'],
    [DATA, 'Claude Desktop', 'Anthropic says it did not read chats or documents, is deleting the data and removed the code in version 20.3155.2 on the stable channel. The test never ran on Team or Enterprise plans, API accounts or Claude Code in the terminal.'],
    // Claude Code's own default, and only its own: under Pill it is already off (pill/harnesses/claude-code.json of v1.0.3).
    [DATA, 'Claude Desktop', 'Installed on its own, Claude Code sends usage metrics by default. Set DISABLE_TELEMETRY=1 to turn them off.'],
    [DATA, 'Devin Desktop', 'Paid plans can opt out, which also turns on zero data retention with its model providers; on Teams, only an admin can.'],
    [DATA, 'n8n Werk', 'on x86_64 Linux as an AppImage, with an experimental build for x64 Windows.'],
    [DATA, 'n8n Werk', 'N8N_WERK_TELEMETRY=0, DO_NOT_TRACK=1 or TELEMETRY_DISABLED=1.'],
    [DATA, 'Pi Roam', 'Pi sends no telemetry. It does contact Earendil’s servers for version checks, release manifests and model lists, and those requests include the app version, operating system, runtime and CPU architecture.'],
    [DATA, 'Pi Roam', 'By default, conversations, documents and credentials are stored on the machine that runs your Pi. Requests to a model go to the provider you choose.'],
  ],
};
// Four coding tools that run several agents at once, each a different thing: an IDE around other makers' CLIs, a team's workspace, an agent with a
// harness of its own and a daemon that only advises. Three send usage data unless told not to, so what is said of each is held to its own pages.
const MULTI_MEMORY = 'Architecture, multi-CLI workflows and shared memory', MULTI_TOOLS = 'Integrations, extensions and MCP', MULTI_ACCESS = 'Sandboxing, secrets, approvals and project isolation', MULTI_DATA = 'Telemetry, license, platforms and storage';
const MULTI = {
  key: 'compare/multi-agent-coding-workspaces', crumb: 'Compare multi-agent coding workspaces', checked: '31 December 2026', headings: [MULTI_MEMORY, OPEN_MODELS, MULTI_TOOLS, MULTI_ACCESS, MULTI_DATA], early: true,
  names: ['Orca', 'Chord', 'OpenCode', 'Substate'], rows: ['Orca', 'Chord', 'OpenCode', 'Substate'],
  hosts: {Orca: ['orca.dev', 'github.com'], Chord: ['chord.xerus.ai'], OpenCode: ['opencode.ai', 'github.com'], Substate: ['substate.dev', 'github.com']},
  buttons: ['cta:compare-multi-agent-install', 'cta:compare-multi-agent-install-end'],
  leads: ['/#download', '/integrations/', '/privacy/', '/use-cases/local-first-ai-workspace/', '/compare/desktop-agents/', '/compare/self-hosted-ai-workspaces/'],
  said: [
    [MULTI_MEMORY, 'Pill', 'Each project has its own wiki for settled decisions, live state for current work and an agent board for coordination. With Memory on, agents can also search past conversations through Recall.'],
    [MULTI_MEMORY, 'Chord', 'It works with 25 coding agent CLIs (six in native chat, including Claude Code, Codex and OpenCode; the rest in its built-in terminal).'],
    [MULTI_MEMORY, 'Substate', 'Early-alpha background daemon and agent skill, not a workspace UI'],
    [MULTI_TOOLS, 'Pill', 'Your Hub encrypts the credentials it stores. Some integrations, such as AWS IAM Identity Center and PlanetScale, keep their browser sign-in tokens in a private file on the connected machine instead.'],
    [MULTI_TOOLS, 'Orca', 'Slack, Discord, Telegram, Feishu or Lark, and iMessage connectors for Bots.'],
    [MULTI_ACCESS, 'Pill', 'A sealed compartment separates its projects from every project outside it in both directions.'],
    [MULTI_ACCESS, 'Pill', 'In an Isolated VM, the harness holds no credentials; the connected node injects them on outbound provider requests.'],
    // Not every connector: Telegram connects from the computer itself (orca.dev/docs/bots/connectors).
    [MULTI_ACCESS, 'Orca', 'Slack, GitHub, Linear and webhook bot connectors go through Orca Cloud.'],
    [MULTI_ACCESS, 'OpenCode', 'OpenCode does not sandbox the agent'],
    // The relay's words are the ones Legal cleared for 1.0.3.
    [MULTI_DATA, 'Pill', 'The optional pill.link relay is off until you turn it on, in the app or in the terminal, where pressing Start Pill during first-time setup turns it on after saying so on screen (with other options in Advanced settings). Traffic between your phone or browser and your Hub is end-to-end encrypted. Temporary file download links use HTTPS and the relay can read those files in transit.'],
    [MULTI_DATA, 'Pill', 'with companion apps for iPhone, iPad and Android on the App Store, Google Play and Pill’s F-Droid repository (the FOSS Android build has no closed-app push notifications or in-app interface updates).'],
    [MULTI_DATA, 'Orca', 'with a beta iOS and Android mobile companion over LAN, Tailscale or Orca Relay (which requires an Orca account).'],
    // Seven days is said of webhook bodies alone.
    [MULTI_DATA, 'Orca', '(which can keep recent thread messages, and webhook bodies for up to seven days)'],
    [MULTI_DATA, 'Orca', 'Turn it off in Privacy settings or set DO_NOT_TRACK=1 or ORCA_TELEMETRY_DISABLED=1.'],
    // Where its servers are, Chord's policy does not say; and a diff is synced for shared work alone.
    [MULTI_DATA, 'Chord', 'Work items, documents and comments sync to Chord’s servers, along with git state, diffs, lanes and sessions for work you share, and your agents’ plan and permission requests.'],
    [MULTI_DATA, 'Chord', 'as of 31 December 2026 its site notes the public download is not yet linked on the page.'],
    // It has phone apps too, as Pill and Orca do.
    [MULTI_DATA, 'OpenCode', 'with companion apps for iPhone, iPad and Android that steer sessions running on your computer.'],
    [MULTI_DATA, 'OpenCode', 'Pill’s default OpenCode harness configuration sets DO_NOT_TRACK=1, disables auto-updates and disables sharing.'],
    [MULTI_DATA, 'Substate', 'titles and status lines unless substate titles off is set'],
    // Its privacy page counts a computer without an account too, since after the first look at it.
    [MULTI_DATA, 'Substate', 'Without an account, the client sends at most one count a day; signed in, it reports login, start and end commands. Turn both off with SUBSTATE_ANALYTICS=0 or DO_NOT_TRACK=1'],
  ],
};
const partsOf = main => [...main.matchAll(/<h2(?: style="[^"]*")?>([^<]+(?:<[^>]+>[^<]*)*?)<\/h2>\s*<dl class="doc-qa"[^>]*>([\s\S]*?)<\/dl>/g)]
  .map(([, heading, rows]) => [plain(heading), [...rows.matchAll(/<dt>([\s\S]*?)<\/dt><dd>([\s\S]*?)<\/dd>/g)].map(r => [plain(r[1]), plain(r[2])])]);
const mainOf = html => html.match(/<main[\s\S]*<\/main>/)[0];

for (const {key: KEY, crumb, names, rows, hosts, buttons, leads, said, checked = '26 December 2026', headings = [MEMORY, MODELS, TOOLS, ACCESS, DATA], early} of [...COMPARED, WORKFLOWS, OPEN, MULTI]) {
  const grid = COMPARED.some(c => c.key === KEY);
  const PATH = `/${KEY}/`, URL_ = `https://pill.dev${PATH}`;
  const page = read(`public${PATH}index.html`), source = read(`src/landing/pages${PATH}index.html`), main = mainOf(page), all = partsOf(main);
  // What stands after the choice, a list of other pages, compares nothing.
  const parts = all.slice(0, all.findIndex(([heading]) => heading === 'When each tool fits best') + 1);
  const one = re => { const all = [...page.matchAll(re)]; assert.equal(all.length, 1, String(re)); return all[0][1]; };

  test(`${KEY}: one title, description and canonical address, each short enough to be shown whole`, () => {
    const title = one(/<title>([^<]+)<\/title>/g), description = one(/<meta name="description" content="([^"]+)">/g);
    assert.ok(title.length <= 60, `${title.length}`);
    assert.ok(description.length <= 158, `${description.length}`);
    assert.equal(one(/<link rel="canonical" href="([^"]+)">/g), URL_);
    assert.equal(one(/<meta property="og:url" content="([^"]+)">/g), URL_);
    assert.ok(!page.includes('name="robots"'));
  });

  if (grid) test(`${KEY}: JSON-LD names the page and the way to it from Home`, () => {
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

  if (grid) test(`${KEY}: its counts are the integrations’ own, so a sync moves them`, () => {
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
    const [, between] = main.match(/<\/section>([\s\S]*?)<h2>/);
    assert.equal(plain(between.replace(/<span/, ' <span')), `See when each tool fits best Checked ${checked}`);
    assert.deepEqual([...main.matchAll(/href="#([^"]+)"/g)].map(m => m[1]), ['best-fit']);
    assert.equal(page.split('id="best-fit"').length, 2);
    // On the part, not on its heading, which moves as the page is scrolled.
    assert.match(main, /<section id="best-fit">\s*<h2>When each tool fits best<\/h2>/);
  });

  test(`${KEY}: each part says something of every tool, in the same order`, () => {
    const tools = ['Pill', ...rows], compared = parts.slice(0, -1), last = parts.at(-1);
    assert.deepEqual(compared.map(([heading]) => heading), headings);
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
    if (grid) {
      assert.ok(row(DATA, 'Pill').includes('Traffic between your phone or browser and your Hub is end-to-end encrypted. Temporary file download links use HTTPS and the relay can read those files in transit.'));
      assert.match(main, /<dd>MIT License\.(?:(?!<\/dd>)[\s\S])*<a href="\/privacy\/">privacy policy<\/a>\.<\/p><\/dd>/);
      assert.ok(plain(read('public/privacy/index.html')).includes('file download links are not end-to-end encrypted'));
    }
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
    // `early`: under the choice and ahead of the questions, where a phone that came by the link to the choice still sees it.
    const [, last] = main.match(early ? /<section id="best-fit">\s*<h2>(?:(?!<h2)[\s\S])*<\/dl>(?:\s*<!--(?:(?!-->)[\s\S])*-->)?\s*<p class="actions"[^>]*><a [^>]*data-track="([^"]+)"[^>]*>(?:(?!<\/a>).)*<\/a><\/p>\s*<\/section>\s*<section>\s*<h2>Common questions<\/h2>/
      : /<p class="actions"[^>]*><a [^>]*data-track="([^"]+)"[^>]*>(?:(?!<\/a>).)*<\/a><\/p>\s*<dl class="doc-qa"[^>]*>(?:(?!<h2)[\s\S])*<\/article>/);
    assert.equal(last, buttons[1]);
    const globs = [...read('ops/growth/aeo.py').matchAll(/target GLOB '(cta:\*-install[^']*)'/g)].map(m => new RegExp('^' + m[1].replaceAll('*', '.*') + '$'));
    assert.equal(globs.length, 2);
    for (const b of buttons) assert.ok(globs.some(g => g.test(b)), b);
    assert.equal(page.split('/assets/analytics.js?v=').length, 2);
  });

  if (grid) test(`${KEY}: it offers nothing of Pill’s that is not there yet`, () => {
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

// The workflow comparison by itself.
{
  const {key, crumb, checked} = WORKFLOWS, URL_ = `https://pill.dev/${key}/`;
  const TITLE = 'Pill vs. CrewAI and Devin: AI agent workflows', DESC = 'Compare Pill, CrewAI and Devin on one bug, from report to release: where you report it, who runs the handoffs, how failed tests loop back and who signs off.';
  const page = read(`public/${key}/index.html`), source = read(`src/landing/pages/${key}/index.html`), main = mainOf(page), text = plain(main);
  const graph = JSON.parse(page.match(/<script type="application\/ld\+json">\n([\s\S]*?)\n<\/script>/)[1])['@graph'];

  test(`${key}: search results and shared links show the same title and description`, () => {
    const meta = name => { const all = [...page.matchAll(new RegExp(`<meta (?:name|property)="${name}" content="([^"]+)">`, 'g'))]; assert.equal(all.length, 1, name); return all[0][1]; };
    assert.ok(page.includes(`<title>${TITLE}</title>`));
    for (const name of ['og:title', 'twitter:title']) assert.equal(meta(name), TITLE);
    for (const name of ['description', 'og:description', 'twitter:description']) assert.equal(meta(name), DESC);
    for (const name of ['og:image', 'twitter:image']) assert.equal(meta(name), 'https://pill.dev/assets/og.png');
    assert.equal(main.match(/<h1[^>]*>([^<]+)<\/h1>/)[1], crumb);
  });

  test(`${key}: JSON-LD names the article, the way to it from Home, and the tools it compares`, () => {
    assert.deepEqual(graph.map(n => n['@type']), ['TechArticle', 'BreadcrumbList', 'FAQPage']);
    const [article, trail] = graph;
    assert.deepEqual([article.url, article.headline, article.description], [URL_, 'Compare AI agent workflows: Pill vs. CrewAI and Devin', DESC]);
    assert.deepEqual([article.isPartOf, article.publisher], [{'@id': 'https://pill.dev/#website'}, {'@id': 'https://pill.dev/#organization'}]);
    assert.deepEqual(article.about, [{'@id': 'https://pill.dev/#software'}, {'@type': 'SoftwareApplication', name: 'CrewAI', url: 'https://docs.crewai.com/'}, {'@type': 'SoftwareApplication', name: 'Devin', url: 'https://docs.devin.ai/'}]);
    // One day, in the data and on the page: checked again, both move.
    const day = new Date(article.dateModified + 'T00:00:00Z').toLocaleDateString('en-GB', {day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'});
    assert.equal(day, checked);
    assert.ok(article.datePublished <= article.dateModified);
    assert.deepEqual(trail.itemListElement.map(i => [i.position, i.name, i.item]), [[1, 'Home', 'https://pill.dev/'], [2, crumb, URL_]]);
  });

  test(`${key}: four questions, one open at a time, each counted by a name of its own, and FAQPage gives them word for word`, () => {
    const found = [...main.matchAll(/<details class="qa" name="compare-faq"[^>]*>\s*<summary data-track="([^"]+)">([\s\S]*?)<\/summary>\s*<p>([\s\S]*?)<\/p>\s*<\/details>/g)], shown = found.map(m => [plain(m[2]), plain(m[3])]);
    // Interest, not intent: no name here is one the growth report counts as an install, nor one the home page's questions use.
    assert.deepEqual(found.map(m => m[1]), ['devin', 'crewai', 'approval', 'pricing'].map(n => `faq:workflows-${n}`));
    assert.ok(!read('public/index.html').includes('faq:workflows-'));
    assert.equal(shown.length, 4);
    assert.equal(main.split('<details').length, 5);
    assert.equal(graph[2].url, URL_);
    assert.deepEqual(graph[2].mainEntity.map(q => [q.name, q.acceptedAnswer.text]), shown);
    for (const [q, a] of shown) assert.ok(q.endsWith('?') && !/[<>]|&\w+;/.test(q + a), q);
    // What happens after the tests pass is each project's to say, so that answer opens with no blanket yes or no.
    assert.ok(shown[2][1].startsWith('Your project’s release rules determine what happens after tests pass.') && shown[2][1].includes('When release sign-off is required in a project,'));
    // What an Ask holds is said of the example alone: a project's Ask may carry less.
    assert.ok(shown[2][1].includes('In the CSV example, the Ask includes the release notes and the passing check.'));
    // Prices move: the one answer that gives any says the day, and links to the maker's own list.
    assert.deepEqual(shown.filter(([, a]) => a.includes('$')).map(([, a]) => a.includes(`As of ${checked}, Devin’s pricing page lists`)), [true]);
  });

  test(`${key}: fifteen of the makers’ own pages, five for CrewAI and ten for Devin`, () => {
    const away = [...main.matchAll(/<a href="(https:[^"]+)">/g)].map(m => m[1]);
    assert.deepEqual(away.toSorted(), [
      'https://devin.ai/pricing',
      'https://docs.crewai.com/en/concepts/cli', 'https://docs.crewai.com/en/concepts/crews', 'https://docs.crewai.com/en/concepts/flows', 'https://docs.crewai.com/en/learn/human-in-the-loop',
      'https://docs.devin.ai/cli/handoff', 'https://docs.devin.ai/cli/index',
      'https://docs.devin.ai/integrations/gh', 'https://docs.devin.ai/integrations/linear', 'https://docs.devin.ai/integrations/pr-templates', 'https://docs.devin.ai/integrations/slack',
      'https://docs.devin.ai/work-with-devin/bots', 'https://docs.devin.ai/work-with-devin/cloud-setup', 'https://docs.devin.ai/work-with-devin/testing-and-recordings',
      'https://github.com/crewAIInc/crewAI',
    ]);
  });

  test(`${key}: one worked example, said to be one, and the same file and row count at every stage`, () => {
    const [, example] = main.match(/<\/dl>\s*<\/section>(?:\s*<!--[^>]*-->)?\s*<section class="doc-note"[^>]* aria-labelledby="configured-example">([\s\S]*?)<\/section>\s*<section>\s*<h2[^>]*>Report the bug</);
    assert.match(example, /<h3 id="configured-example">Configured example: /);
    assert.ok(plain(example.match(/<p>([\s\S]*?)<\/p>/)[1]).startsWith('orders-export.csv exports 99 rows instead of the expected 100. Each tool can be set up differently'));
    assert.equal(text.split(/configured example/i).length, 2);
    for (const [heading, rows] of partsOf(main).filter(([h]) => [REPORT, VERIFY, NOTES].includes(h))) for (const [name, words] of rows) assert.match(words, /\b100\b|orders-export\.csv/, `${heading}: ${name}`);
  });

  test(`${key}: its count is of the setup guides here, not of what a release ships, and it promises nothing it cannot keep`, () => {
    const count = JSON.parse(read('src/landing/data/integrations-manifest.json')).integrations.length;
    for (const w of [`${count} setup guides`, `Setup and access details for ${count} integrations`]) assert.ok(text.includes(w), w);
    assert.equal(text.split(String(count)).length, 3);
    assert.doesNotMatch(text, /\d+ (?:built[- ]in|opt-in)/);
    assert.ok(!page.includes('{{'));
    assert.ok(!/\b\d+ (?:setup guides|integrations|built[- ]in|opt-in)/.test(source), 'a count is typed in by hand');
    // The house style has no em dash.
    assert.ok(!text.includes('—'));
    assert.doesNotMatch(text, /\bWindows\b|\$500|cloud-only|ticket-only|App Store|Google Play|coming soon|\bPill v?\d|!|\b(?:best-in-class|seamless|effortless|powerful|revolutionary|game-chang\w+|unlock|supercharge)\b/i);
    // The product is Pill. In lower case it is only ever an address.
    assert.doesNotMatch(text, /\bpill\b(?!\.(?:dev|link))/);
    assert.ok(!/<(?:script|style|iframe|img|form|table)\b/.test(main));
  });

  test(`${key}: a person opens a Discussion and answers in Inbox, and never keeps the agents’ board or wiki`, () => {
    // Pill's README is the word on this: people steer in threads, agents coordinate on the board, and the wiki holds what was settled.
    const ours = [plain(main.match(/<p class="lede">([\s\S]*?)<\/p>/)[1]), plain(main.match(/<section class="doc-note" aria-labelledby="direct-answer">([\s\S]*?)<\/section>/)[1]), DESC,
      ...partsOf(main).flatMap(([, rows]) => rows.filter(([name]) => /^(?:Choose )?Pill$/.test(name)).map(([, words]) => words)),
      ...graph[2].mainEntity.map(q => q.acceptedAnswer.text).filter(a => /\bPill\b|release rules/.test(a))];
    assert.equal(ours.length, 3 + 6 + 2);
    for (const words of ours) {
      // Nobody is told to write on either, and one bug's test result is not something a wiki keeps.
      assert.doesNotMatch(words, /\b(?:record|note|add|log|file|write|post|put)\b[^.]{0,60}\b(?:on|in|to) the (?:project |agent )?(?:board|wiki)\b/i);
      assert.doesNotMatch(words, /\b(?:evidence|results?|proof)\b[^.]*\bwiki\b/i);
      // Roles follow what a model is good at. They are not a team's job titles, nor is Pill that team's tracker.
      assert.doesNotMatch(words, /\b(?:developers?|testers?|writers?|QA)\b|\b(?:writing|developer|project) roles?\b/i);
      assert.doesNotMatch(words, /\bautonomy dial\b|pay only/i);
      // Recall is searched only where Memory is on.
      assert.ok(!/\bRecall\b/.test(words) || words.includes('With Memory on, agents can also search past conversations through Recall.'), words);
    }
  });

  test(`${key}: in the sitemap, and nowhere else until 9 January 2027`, () => {
    // The pages that would link to it are being measured as they are. Then Support and llms.txt take it in, and it joins the comparisons above.
    const at = `/${key}/`, naming = readdirSync(join(root, 'public'), {recursive: true}).filter(f => /\.(?:html|txt|xml|json|webmanifest)$/.test(f) && read(join('public', f)).includes(at));
    assert.deepEqual(naming.toSorted(), [`${key}/index.html`, 'sitemap.xml']);
    assert.equal(read('public/sitemap.xml').split(`<loc>${URL_}</loc>`).length, 2);
  });
}

// The open-source comparison by itself.
{
  const {key, crumb, checked, names} = OPEN, URL_ = `https://pill.dev/${key}/`;
  const TITLE = 'Pill vs Claude Desktop, Devin Desktop, n8n Werk and Pi Roam', DESC = 'Compare open-source workspaces Pill, n8n Werk and Pi Roam with Claude Desktop and Devin Desktop: models, MCP, sandboxing, platforms and telemetry.';
  const page = read(`public/${key}/index.html`), source = read(`src/landing/pages/${key}/index.html`), main = mainOf(page), text = plain(main);
  const graph = JSON.parse(page.match(/<script type="application\/ld\+json">\n([\s\S]*?)\n<\/script>/)[1])['@graph'];

  test(`${key}: search results and shared links show the same title and description`, () => {
    const meta = name => { const all = [...page.matchAll(new RegExp(`<meta (?:name|property)="${name}" content="([^"]+)">`, 'g'))]; assert.equal(all.length, 1, name); return all[0][1]; };
    assert.ok(page.includes(`<title>${TITLE}</title>`));
    for (const name of ['og:title', 'twitter:title']) assert.equal(meta(name), TITLE);
    for (const name of ['description', 'og:description', 'twitter:description']) assert.equal(meta(name), DESC);
    assert.equal(plain(main.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)[1]), crumb);
  });

  test(`${key}: JSON-LD names the article, the way to it from Home, and the tools it compares`, () => {
    assert.deepEqual(graph.map(n => n['@type']), ['TechArticle', 'BreadcrumbList', 'FAQPage']);
    const [article, trail] = graph;
    assert.deepEqual([article.url, article.headline, article.description], [URL_, `${crumb}: ${TITLE}`, DESC]);
    assert.deepEqual(article.about[0], {'@id': 'https://pill.dev/#software'});
    assert.deepEqual(article.about.slice(1).map(a => [a['@type'], a.name]), names.map(n => ['SoftwareApplication', n]));
    const day = new Date(article.dateModified + 'T00:00:00Z').toLocaleDateString('en-GB', {day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'});
    assert.equal(day, checked);
    assert.ok(article.datePublished <= article.dateModified);
    assert.deepEqual(trail.itemListElement.map(i => [i.position, i.name, i.item]), [[1, 'Home', 'https://pill.dev/'], [2, crumb, URL_]]);
  });

  test(`${key}: four questions, one open at a time, each counted by a name of its own, and FAQPage gives them word for word`, () => {
    const found = [...main.matchAll(/<details class="qa" name="compare-faq"[^>]*>\s*<summary data-track="([^"]+)">([\s\S]*?)<\/summary>\s*<p>([\s\S]*?)<\/p>\s*<\/details>/g)], shown = found.map(m => [plain(m[2]), plain(m[3])]);
    assert.deepEqual(found.map(m => m[1]), ['claude-cli', 'sandboxing', 'telemetry', 'pricing'].map(n => `faq:oss-workspaces-${n}`));
    assert.equal(main.split('<details').length, 5);
    assert.equal(graph[2].url, URL_);
    assert.deepEqual(graph[2].mainEntity.map(q => [q.name, q.acceptedAnswer.text]), shown);
    for (const [q, a] of shown) assert.ok(q.endsWith('?') && !/[<>]|&\w+;/.test(q + a), q);
    // Two of the answers are asked of every tool, so each of them names every tool.
    for (const i of [1, 2]) for (const name of ['Pill', ...names]) assert.ok(shown[i][1].includes(name), `${shown[i][0]}: ${name}`);
    // Prices move: the one answer that gives any says the day.
    assert.deepEqual(shown.map(([, a]) => a.includes('$')), [false, false, false, true]);
    assert.ok(shown[3][1].includes(`As of ${checked}, Claude’s pricing page lists`));
  });

  test(`${key}: which are open source and which are not is said before anything else, and what is Pill’s alone is named as Pill’s`, () => {
    const header = main.match(/<header class="doc-h">([\s\S]*?)<\/header>/)[1];
    assert.equal(plain(header.match(/<p class="lede">([\s\S]*?)<\/p>/)[1]), 'Pill, n8n Werk and Pi Roam are open source. Claude Desktop and Devin Desktop are proprietary.');
    assert.doesNotMatch(plain(header.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)[1]), /open.source/i);
    // The facts are Pill's. In one column they stand after the link under the answer, so a link among them would be out of the keyboard's order.
    const facts = header.match(/<dl class="facts">([\s\S]*?)<\/dl>/)[1];
    assert.deepEqual([...facts.matchAll(/<dt>([\s\S]*?)<\/dt>/g)].map(m => plain(m[1])), ['Product', 'License', 'Platforms', 'App telemetry', 'Integrations']);
    assert.equal(plain(facts.match(/<dt>Product<\/dt><dd>([\s\S]*?)<\/dd>/)[1]), 'Pill');
    assert.doesNotMatch(facts, /<a\b/);
    // Pill is not installed on a phone, so neither button may read as if it were.
    assert.equal(main.split('>Get Pill for Mac or Linux</a>'.replace('Pill', '<span class="nm" translate="no">Pill</span>')).length, 3);
  });

  test(`${key}: what Claude Code sends when installed on its own is not said of Pill, nor of the whole of Claude Desktop`, () => {
    const [cli, , telemetry] = graph[2].mainEntity.map(q => q.acceptedAnswer.text);
    for (const w of ['Installed on its own, Claude Code sends usage metrics by default. Pill’s default Claude Code configuration already turns off usage metrics and error reports.']) assert.ok(cli.includes(w), w);
    assert.ok(!cli.includes('DISABLE_TELEMETRY'), 'it asks for a setting Pill already makes');
    for (const w of ['Claude Code installed on its own sends usage metrics unless you set DISABLE_TELEMETRY=1; that describes Claude Code, not the whole Claude Desktop app.', 'Pill has zero app telemetry, and its default Claude Code configuration already turns off usage metrics and error reports.']) assert.ok(telemetry.includes(w), w);
    // The relay is told of once, in the words Legal cleared, and not in short.
    assert.ok(!telemetry.includes('pill.link'));
    assert.doesNotMatch(text, /Credentials stay encrypted|encrypted credentials/i);
  });

  test(`${key}: its few rules of its own are in its head, and only the other late comparison has any`, () => {
    const styled = readdirSync(join(root, 'public'), {recursive: true}).filter(f => f.endsWith('.html') && read(join('public', f)).includes('<style'));
    assert.deepEqual(styled.toSorted(), [MULTI, OPEN].map(c => `${c.key}/index.html`));
    assert.ok(page.indexOf('<link rel="stylesheet"') < page.indexOf('<style>') && page.indexOf('</style>') < page.indexOf('</head>'));
  });

  test(`${key}: thirty-five of the makers’ own pages, seven for Claude, twelve for Devin, seven for Werk and nine for Roam`, () => {
    // A page of the Pi CLI is no source for Roam where Roam has its own: MCP and providers are Roam's.
    const away = [...main.matchAll(/<a href="(https:[^"]+)">/g)].map(m => m[1]).filter(u => !new URL(u).hostname.endsWith('pill.dev'));
    assert.deepEqual(away.toSorted(), [
      'https://claude.com/pricing', 'https://claude.com/product/cowork',
      'https://code.claude.com/docs/en/data-usage', 'https://code.claude.com/docs/en/security',
      'https://devin.ai/pricing',
      'https://docs.devin.ai/admin/security', 'https://docs.devin.ai/cli/reference/commands', 'https://docs.devin.ai/cli/sandbox',
      'https://docs.devin.ai/desktop/acp', 'https://docs.devin.ai/desktop/agent-command-center', 'https://docs.devin.ai/desktop/controls', 'https://docs.devin.ai/desktop/devin-desktop-faq',
      'https://docs.devin.ai/desktop/devin-local/customizations', 'https://docs.devin.ai/desktop/devin-local/overview', 'https://docs.devin.ai/desktop/devin-local/permissions', 'https://docs.devin.ai/desktop/install',
      'https://docs.earendil.com/pi/latest/roam', 'https://docs.earendil.com/pi/latest/security', 'https://docs.earendil.com/pi/latest/subscriptions',
      'https://earendil.com/posts/pi-roam/',
      'https://github.com/earendil-works/pi/blob/main/LICENSE', 'https://github.com/earendil-works/pi/blob/main/apps/roam/plugins/mcp/README.md', 'https://github.com/earendil-works/pi/blob/main/apps/roam/plugins/providers/README.md',
      'https://github.com/n8n-io/werk', 'https://github.com/n8n-io/werk/blob/main/LICENSE', 'https://github.com/n8n-io/werk/blob/main/docs/windows-plan.md',
      'https://github.com/n8n-io/werk/blob/main/packages/protocol/src/settings.ts', 'https://github.com/n8n-io/werk/blob/main/packages/sandbox/src/local-sandbox.ts',
      'https://n8n.io/legal/privacy/', 'https://n8n.io/legal/werk-terms-of-use/',
      'https://pi.dev/privacy', 'https://pi.dev/roam',
      'https://support.claude.com/en/articles/10065433-install-claude-desktop', 'https://support.claude.com/en/articles/15520349-use-claude-cowork-on-web-desktop-and-mobile', 'https://support.claude.com/en/articles/19289096-removing-a-fraud-prevention-test-from-claude',
    ].toSorted());
  });

  test(`${key}: its count is of the setup guides here, not of what a release ships, and it promises nothing it cannot keep`, () => {
    const count = JSON.parse(read('src/landing/data/integrations-manifest.json')).integrations.length;
    for (const w of [`${count} setup guides`, `Setup and access details for ${count} integrations`]) assert.ok(text.includes(w), w);
    assert.doesNotMatch(text, /\d+ (?:built[- ]in|opt-in)/);
    assert.ok(!page.includes('{{'));
    assert.ok(!/\b\d+ (?:setup guides|integrations|built[- ]in|opt-in)/.test(source), 'a count is typed in by hand');
    assert.ok(text.includes('Runs on macOS and Linux (Windows isn’t supported yet)') && main.includes('href="https://fdroid.pill.dev/"'));
    assert.ok(plain(read('public/privacy/index.html')).includes('file download links are not end-to-end encrypted'));
    // The house style has no em dash, and no maker's name carries a mark.
    assert.doesNotMatch(text, /[—™®!]/);
    assert.doesNotMatch(text, /App Store|Google Play|iPhone|iOS|coming soon|\bPill v?\d|off by default|\b(?:best-in-class|seamless|effortless|powerful|revolutionary|game-chang\w+|unlock|supercharge|spyware|spying|secretly)\b/i);
    // The product is Pill. In lower case it is only ever an address, or the name its desktop app gives itself.
    assert.doesNotMatch(text, /\bpill\b(?!\.(?:dev|link)|-desktop\/)/);
    // What was wrong in a draft of it: a project is not a compartment, nor Roam's MCP the CLI's, and Claude Code does not start in Manual mode.
    assert.doesNotMatch(text, /project is a sealed|sealed projects|project trust|start in Manual mode|shared daily and weekly/i);
    assert.ok(!/<(?:script|style|iframe|img|form|table)\b/.test(main));
  });

  test(`${key}: a person works in Discussions and Inbox, and roles follow what a model is good at`, () => {
    const ours = [plain(main.match(/<p class="lede">([\s\S]*?)<\/p>/)[1]), DESC, ...partsOf(main).flatMap(([, rows]) => rows.filter(([name]) => /^(?:Choose )?Pill$/.test(name)).map(([, words]) => words)), ...graph[2].mainEntity.map(q => q.acceptedAnswer.text)];
    assert.equal(ours.length, 2 + 6 + 4);
    for (const words of ours) {
      assert.doesNotMatch(words, /\b(?:record|note|add|log|file|write|post|put)\b[^.]{0,60}\b(?:on|in|to) the (?:project |agent )?(?:board|wiki)\b/i);
      assert.doesNotMatch(words, /\b(?:developers?|testers?|writers?|QA)\b|\b(?:writing|developer|project) roles?\b/i);
    }
  });

  test(`${key}: in the sitemap, and nowhere else until 9 January 2027`, () => {
    // As the workflow comparison: then Support and llms.txt take both in, and each leads to the other.
    const at = `/${key}/`, naming = readdirSync(join(root, 'public'), {recursive: true}).filter(f => /\.(?:html|txt|xml|json|webmanifest)$/.test(f) && read(join('public', f)).includes(at));
    assert.deepEqual(naming.toSorted(), [`${key}/index.html`, 'sitemap.xml']);
    assert.equal(read('public/sitemap.xml').split(`<loc>${URL_}</loc>`).length, 2);
  });
}

// The multi-agent comparison by itself.
{
  const SOURCES = [
    'https://chord.xerus.ai/#pricing',
    'https://chord.xerus.ai/changelog',
    'https://chord.xerus.ai/docs',
    'https://chord.xerus.ai/privacy',
    'https://chord.xerus.ai/terms',
    'https://github.com/anomalyco/opencode/blob/dev/LICENSE',
    'https://github.com/anomalyco/opencode/blob/dev/SECURITY.md',
    'https://github.com/stablyai/orca/blob/main/LICENSE',
    'https://github.com/substate-dev/substate-client',
    'https://github.com/substate-dev/substate-client/blob/main/LICENSE',
    'https://opencode.ai/docs',
    'https://opencode.ai/docs/console/go',
    'https://opencode.ai/docs/mcp-servers',
    'https://opencode.ai/docs/policies',
    'https://opencode.ai/docs/providers',
    'https://opencode.ai/legal/privacy-policy',
    'https://opencode.ai/mobile',
    'https://opencode.ai/pricing',
    'https://orca.dev/docs/agents/hooks-memory',
    'https://orca.dev/docs/agents/mcp-servers',
    'https://orca.dev/docs/agents/supported',
    'https://orca.dev/docs/bots/security',
    'https://orca.dev/docs/mobile',
    'https://orca.dev/docs/model/secrets-and-environment',
    'https://orca.dev/docs/telemetry',
    'https://orca.dev/docs/ways-to-run',
    'https://substate.dev/',
    'https://substate.dev/docs',
    'https://substate.dev/privacy',
  ];
  const {key, crumb, checked, names} = MULTI, URL_ = `https://pill.dev/${key}/`;
  const TITLE = 'Pill vs Orca, Chord, OpenCode and Substate', DESC = 'Compare Pill, Orca, Chord, OpenCode and Substate across multi-CLI workflows, shared memory, MCP, sandboxing, platforms and telemetry.';
  const page = read(`public/${key}/index.html`), source = read(`src/landing/pages/${key}/index.html`), main = mainOf(page), text = plain(main);
  const graph = JSON.parse(page.match(/<script type="application\/ld\+json">\n([\s\S]*?)\n<\/script>/)[1])['@graph'];

  test(`${key}: search results and shared links show the same title and description`, () => {
    const meta = name => { const all = [...page.matchAll(new RegExp(`<meta (?:name|property)="${name}" content="([^"]+)">`, 'g'))]; assert.equal(all.length, 1, name); return all[0][1]; };
    assert.ok(page.includes(`<title>${TITLE}</title>`));
    for (const name of ['og:title', 'twitter:title']) assert.equal(meta(name), TITLE);
    for (const name of ['description', 'og:description', 'twitter:description']) assert.equal(meta(name), DESC);
    assert.equal(plain(main.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)[1]), crumb);
  });

  test(`${key}: JSON-LD names the article, the way to it from Home, and the tools it compares`, () => {
    assert.deepEqual(graph.map(n => n['@type']), ['TechArticle', 'BreadcrumbList', 'FAQPage']);
    const [article, trail] = graph;
    assert.deepEqual([article.url, article.headline, article.description], [URL_, `${crumb}: ${TITLE}`, DESC]);
    assert.deepEqual(article.about, [{'@id': 'https://pill.dev/#software'}, ...[['Orca', 'https://orca.dev/'], ['Chord', 'https://chord.xerus.ai/'], ['OpenCode', 'https://opencode.ai/'], ['Substate', 'https://substate.dev/']].map(([name, url]) => ({'@type': 'SoftwareApplication', name, url}))]);
    const day = new Date(article.dateModified + 'T00:00:00Z').toLocaleDateString('en-GB', {day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'});
    assert.equal(day, checked);
    assert.ok(article.datePublished <= article.dateModified);
    assert.deepEqual(trail.itemListElement.map(i => [i.position, i.name, i.item]), [[1, 'Home', 'https://pill.dev/'], [2, crumb, URL_]]);
  });

  test(`${key}: four questions, one open at a time, each counted by a name of its own, and FAQPage gives them word for word`, () => {
    const found = [...main.matchAll(/<details class="qa" name="compare-faq"[^>]*>\s*<summary data-track="([^"]+)">([\s\S]*?)<\/summary>\s*<p>([\s\S]*?)<\/p>\s*<\/details>/g)], shown = found.map(m => [plain(m[2]), plain(m[3])]);
    assert.deepEqual(found.map(m => m[1]), ['sandbox', 'telemetry', 'cli-support', 'pricing'].map(n => `faq:multi-agent-${n}`));
    assert.equal(main.split('<details').length, 5);
    assert.equal(graph[2].url, URL_);
    assert.deepEqual(graph[2].mainEntity.map(q => [q.name, q.acceptedAnswer.text]), shown);
    // Each is asked of every tool, so each answer names every tool.
    for (const [q, a] of shown) { assert.ok(q.endsWith('?') && !/[<>]|&\w+;/.test(q + a), q); for (const name of ['Pill', ...names]) assert.ok(a.includes(name), `${q}: ${name}`); }
    // Prices move: the one answer that gives any says the day.
    assert.deepEqual(shown.map(([, a]) => a.includes('$')), [false, false, false, true]);
    assert.ok(shown[3][1].includes(`As of ${checked}, OpenCode’s pricing page also lists`));
  });

  test(`${key}: Recall is only ever promised with Memory on, in the page and in its FAQPage`, () => {
    // The project's Memory switch stops Recall and nothing else: the wiki, live state and agent board stay.
    const asked = 'Can these tools run Claude Code, Codex and OpenCode side by side?', words = 'Pill also shares each project’s wiki, live state and agent board across threads and, with Memory on, past conversations through Recall.';
    const [, , answer] = main.match(/<summary data-track="faq:multi-agent-cli-support">([\s\S]*?)<\/summary>\s*<p>([\s\S]*?)<\/p>/), given = graph[2].mainEntity.find(q => q.name === asked).acceptedAnswer.text;
    assert.ok(plain(answer).includes(words));
    assert.equal(given, plain(answer));
    const sharing = text.split(/(?<=[.?])\s/).filter(w => /\bRecall\b/.test(w) && !w.includes('keep separate Recall'));
    assert.equal(sharing.length, 2);
    for (const w of sharing) assert.match(w, /with memory on,/i);
  });

  test(`${key}: each row on telemetry opens with what the tool sends by default, and nowhere is one that sends said not to`, () => {
    const rows = main.split(`<h2>${MULTI_DATA}</h2>`)[1].split('<h2')[0], opens = [...rows.matchAll(/<dt>([\s\S]*?)<\/dt><dd><b>([\s\S]*?)<\/b>/g)].map(m => [plain(m[1]), plain(m[2])]);
    assert.deepEqual(opens, [['Pill', 'No telemetry or crash reporting'], ['Orca', 'Usage telemetry on by default'], ['Chord', 'Usage telemetry on by default'], ['OpenCode', 'Desktop crashes may send crash reports'], ['Substate', 'Usage counts on by default']]);
    assert.equal(rows.split('<b>').length, 6);
    // The answer names all three, so none is left out of it by naming two.
    assert.ok(text.includes('Orca and Chord run coding CLIs in git worktrees. Substate warns the agents you already run when their edits overlap. All three send usage data by default.'));
    assert.doesNotMatch(text, /local sessions send no analytics|no analytics in local/i);
  });

  test(`${key}: which are open source and which are not is said before anything else, and what is Pill’s alone is named as Pill’s`, () => {
    const header = main.match(/<header class="doc-h">([\s\S]*?)<\/header>/)[1], facts = header.match(/<dl class="facts">([\s\S]*?)<\/dl>/)[1];
    assert.equal(plain(header.match(/<p class="lede">([\s\S]*?)<\/p>/)[1]), 'Pill, Orca and OpenCode are open source. Substate’s server is closed. Chord is proprietary.');
    // In one column the facts stand after the link under the answer, so a link among them would be out of the keyboard's order.
    assert.deepEqual([...facts.matchAll(/<dt>([\s\S]*?)<\/dt>/g)].map(m => plain(m[1])), ['Product', 'License', 'Platforms', 'App telemetry', 'Integrations']);
    assert.equal(plain(facts.match(/<dt>Product<\/dt><dd>([\s\S]*?)<\/dd>/)[1]), 'Pill');
    assert.doesNotMatch(facts, /<a\b/);
    assert.equal(main.split('>Get <span class="nm" translate="no">Pill</span> for Mac or Linux</a>').length, 3);
  });

  test(`${key}: twenty-nine of the makers’ own pages, nine for Orca, five for Chord, ten for OpenCode and five for Substate`, () => {
    const away = [...main.matchAll(/<a href="(https:[^"]+)">/g)].map(m => m[1]).filter(u => !new URL(u).hostname.endsWith('pill.dev'));
    assert.deepEqual(away.toSorted(), SOURCES.toSorted());
  });

  test(`${key}: its rules of its own are in its head, after the stylesheet`, () => {
    assert.ok(page.indexOf('<link rel="stylesheet"') < page.indexOf('<style>') && page.indexOf('</style>') < page.indexOf('</head>'));
  });

  test(`${key}: its count is of the setup guides here, not of what a release ships, and it promises nothing it cannot keep`, () => {
    const count = JSON.parse(read('src/landing/data/integrations-manifest.json')).integrations.length;
    for (const w of [`${count} setup guides`, `Setup and access details for ${count} integrations`]) assert.ok(text.includes(w), w);
    assert.doesNotMatch(text, /\d+ (?:built[- ]in|opt-in)/);
    assert.ok(!page.includes('{{'));
    assert.ok(!/\b\d+ (?:setup guides|integrations|built[- ]in|opt-in)/.test(source), 'a count is typed in by hand');
    assert.ok(text.includes('Runs on macOS and Linux (Windows isn’t supported yet)') && main.includes('href="https://fdroid.pill.dev/"'));
    assert.ok(plain(read('public/privacy/index.html')).includes('file download links are not end-to-end encrypted'));
    // The relay is told of in full, once, and otherwise only named in the link to the privacy policy.
    assert.equal(text.split('pill.link').length, 3);
    // The house style has no em dash, and no maker's name carries a mark.
    assert.doesNotMatch(text, /[—™®!]/);
    assert.doesNotMatch(text, /coming soon|\bPill v?\d|off by default|\b(?:best-in-class|seamless|effortless|powerful|revolutionary|game-chang\w+|unlock|supercharge|spyware|spying|secretly)\b/i);
    // The product is Pill. In lower case it is only ever an address, or the name one of its apps gives itself.
    assert.doesNotMatch(text, /\bpill\b(?!\.(?:dev|link)|-(?:desktop|mobile)\/)/);
    // What was wrong in a draft of it: where Chord's servers are, that all of Orca's connectors use its cloud, and that Orca has no phone app.
    assert.doesNotMatch(text, /Chord’s US servers|chat connectors route|no mobile companion/i);
    assert.ok(!/<(?:script|style|iframe|img|form|table)\b/.test(main));
  });

  test(`${key}: a person works in Discussions and Inbox, and roles follow what a model is good at`, () => {
    const ours = [plain(main.match(/<p class="lede">([\s\S]*?)<\/p>/)[1]), DESC, ...partsOf(main).flatMap(([, rows]) => rows.filter(([name]) => /^(?:Choose )?Pill$/.test(name)).map(([, words]) => words)), ...graph[2].mainEntity.map(q => q.acceptedAnswer.text)];
    assert.equal(ours.length, 2 + 6 + 4);
    for (const words of ours) {
      assert.doesNotMatch(words, /\b(?:record|note|add|log|file|write|post|put)\b[^.]{0,60}\b(?:on|in|to) the (?:project |agent )?(?:board|wiki)\b/i);
      assert.doesNotMatch(words, /\b(?:developers?|testers?|writers?|QA)\b|\b(?:writing|developer|project) roles?\b/i);
    }
  });

  test(`${key}: in the sitemap, and nowhere else until 9 January 2027`, () => {
    // As the two before it: then Support and llms.txt take all three in, and each leads to the others.
    const at = `/${key}/`, naming = readdirSync(join(root, 'public'), {recursive: true}).filter(f => /\.(?:html|txt|xml|json|webmanifest)$/.test(f) && read(join('public', f)).includes(at));
    assert.deepEqual(naming.toSorted(), [`${key}/index.html`, 'sitemap.xml']);
    assert.equal(read('public/sitemap.xml').split(`<loc>${URL_}</loc>`).length, 2);
    for (const c of [WORKFLOWS, OPEN]) assert.ok(!main.includes(`/${c.key}/`), c.key);
  });
}
