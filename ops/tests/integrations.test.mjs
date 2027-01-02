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
/** A copy of the site (no film, no workers but the one file the build reads, no .git), changed by `change`, given to `then`. */
async function site(change, then) {
  const dir = mkdtempSync(join(tmpdir(), 'pill-int-'));
  try {
    for (const part of ['src', 'public', 'ops', 'workers/site-analytics/wrangler.toml']) cpSync(join(root, part), join(dir, part), {recursive: true});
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
  test('the directory and llms.txt say how many connect each way, and link to one of each that does', () => {
    const of = mode => manifest.integrations.filter(e => e.mode === mode), [cli, local, hosted] = ['cli', 'stdio_mcp', 'remote_mcp'].map(m => of(m).length);
    const hub = read('public/integrations/index.html'), answer = hub.match(/<section\b[^>]*\bid="mcp"[\s\S]*?<\/section>/)[0], text = answer.replace(/<[^>]+>/g, ''), says = text.replaceAll('&nbsp;', ' ');
    // It is read after the way through the list, and before the list.
    const order = ['class="ig-rail"', 'id="mcp"', 'class="ig-lists"'].map(s => hub.indexOf(s));
    assert.ok(order.every((at, i) => at > (order[i - 1] ?? 0)), order.join());
    // A number stays on the line of what it counts.
    assert.ok(hub.includes(`<dt>Connections</dt><dd>${cli}\u00a0CLI, ${local}\u00a0local\u00a0MCP, ${hosted}\u00a0hosted\u00a0MCP</dd>`));
    // A part is said beside the whole, so a reader who skims never takes it for the total.
    assert.ok(hub.includes(`<dt>No sign-in</dt><dd>${manifest.integrations.filter(e => e.sign_in.every(f => f === 'none')).length}\u00a0of\u00a0${manifest.integrations.length}</dd>`));
    for (const w of [`${manifest.integrations.length}&nbsp;built-in`, `${local}&nbsp;local`, `${hosted}&nbsp;hosted`]) assert.ok(text.includes(w), w);
    for (const w of [`${manifest.integrations.length} built-in integrations, ${local + hosted} use the Model Context Protocol (MCP) and ${cli} are command-line (CLI) tools`, `${local} local MCP servers`, `The ${hosted} hosted MCP integrations`]) assert.ok(says.includes(w), w);
    assert.ok(read('public/llms.txt').includes(`${cli} command-line (CLI) tools, ${local} local Model Context Protocol (MCP) servers and ${hosted} hosted MCP integrations`));
    const linked = [...answer.matchAll(/href="\/integrations\/([^"]+)\/"/g)].map(m => m[1]);
    assert.deepEqual(linked.map(s => manifest.integrations.find(e => e.slug === s)?.mode), ['cli', 'stdio_mcp', 'remote_mcp', 'remote_mcp', 'remote_mcp'], linked.join());
  });
  test('analytics on the integration pages, never on the three QuickBooks ones', () => {
    for (const p of ['', 'github/', 'xero/']) assert.ok(read(`public/integrations/${p}index.html`).includes('/assets/analytics.js'), p);
    for (const p of ['', 'reconnect/', 'disconnect/']) assert.ok(!read(`public/integrations/quickbooks/${p}index.html`).includes('analytics.js'), p);
  });
  test('a page says what its own setup asks for, before a reader goes looking for a key', () => {
    const steps = s => (read(`public/integrations/${s}/index.html`).match(/<ol class="doc-steps">[\s\S]*?<\/ol>/) || [''])[0].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
    // Where the browser always ends on an address of this machine, which nothing answers.
    const BROKEN = ['can look broken: that is expected', 'Copy its full address and paste it into Pill’s sign-in sheet'];
    for (const [s, ...want] of [
      ['wp-cli', 'application password', 'over SSH'], ['inbody', 'country code', 'phone number', 'password'], ['nextcloud-files', 'app password', 'username'], ['nextcloud-talk', 'app password', 'username'],
      ['contabo', 'Client ID', 'API user', 'API password'], ['splunk', 'Install the Splunk MCP Server app', 'MCP server URL'],
      ['flighty', 'Mac with Flighty signed in', 'iPhone'], ['telegram', 'QR code', 'phone number', 'session string', 'API ID', 'API hash'],
      ['emails', 'For Google, enter your address and the client ID and client secret', 'For Microsoft, enter your address and your own app’s client ID', 'client secret only if', 'Gmail, Outlook, iCloud or Fastmail with an app password', 'For another server, enter your email address, its incoming and outgoing mail servers and your mailbox password'],
      ['gcp', 'Copy the code the page shows, paste it into Pill', 'Finish sign-in'], ['firebase', 'Copy the code the page shows, paste it into Pill', 'Finish sign-in'], ['stripe-link', 'payments, insights or both', 'phrase'],
      ['shopify', 'Linux machine', 'myshopify.com', 'Approve read access'], ['aws', 'IAM Identity Center', 'access key'], ['cloudflare', 'Cloudflare account', 'API token'], ['gitlab', 'through your browser', 'personal access token'],
      ['slack', 'your own private app', 'For Read-only, use a fresh app or revoke the old one in Slack before switching from Standard', 'Client ID'],
      ['google-workspace', 'your own OAuth client', 'use Google’s agent setup to create a Desktop client', 'an Internal Desktop client marked for an AI-powered agent', 'For Read-only, use a fresh client or remove its previous access first'],
      ['elevenlabs', 'select your region', 'Read-only to inspect your account or Standard to generate audio', 'Each generation and retry uses workspace credits', 'authorize Pill', 'paste its full address back into Pill'],
      ['dia', 'Dia and Node.js 20.10 or later', 'Settings › Integrations › Your Browser.', 'Choose Connect, or Add browser if you’ve already connected one. Pick Dia as the browser and allow Automation when macOS asks.'],
      ['your-browser', 'Choose Connect, or Add browser if you’ve already connected one. Choose your browser.', 'Pair the extension for a supported Chromium browser', 'choose Dia on Mac and allow local control'],
      ['bamboohr', 'BambooHR admin to turn on AI Connectors', 'redirect address', 'mcp scope', 'company subdomain', 'Client ID and Client secret', ...BROKEN],
      ['google-analytics', 'Google Analytics Data API and Admin API', 'Personal Mode', 'open Audience and choose Internal. Then create a Desktop OAuth client', 'client ID and client secret', ...BROKEN],
      ['jira', 'Jira Cloud', 'Jira Data Center does not work', 'sign in with your Atlassian account', 'your Hub’s https:// address', 'Add domain'],
      ['confluence', 'Confluence Cloud', 'Confluence Data Center does not work', 'sign in with your Atlassian account', 'your Hub’s https:// address', 'Add domain'],
      ['microsoft-365', 'Personal, or Work or school', 'the Entra app registered by Softeria', 'your own app’s client ID', 'public client flows', 'tenant ID or domain', 'the code Pill shows', 'an admin’s approval'],
      ['calendly', 'sign in to Calendly', 'does not load, copy its full address'], ['canva', 'sign in to Canva', ...BROKEN, 'Canva Pro'],
      ['miro', 'Enterprise plan', 'turn MCP on', 'one AI connection per person', 'pick the team', 'does not load, copy its full address'],
      ['zoom', 'User-managed General App', 'Use Public Client OAuth', 'the address Pill shows in two places: PKCE OAuth Redirect URL and OAuth allow list', 'only the ones Pill lists for the level', 'Public client ID', ...BROKEN],
      ['todoist', 'For Standard, pick Full access'], ['stripe', 'each live account or sandbox', 'set what agents may do', 'every 14 days'],
      ['linear', 'the teams Pill may reach'], ['sentry', 'For Read-only, leave only Inspect Issues'],
      ['google-search-console', 'Google Search Console API', 'Personal Mode', 'open Audience and choose Internal. Then create a Desktop OAuth client', 'client ID and client secret', ...BROKEN],
    ]) for (const w of want) assert.ok(steps(s).includes(w), `${s}: no "${w}" in ${steps(s)}`);
    for (const e of manifest.integrations) {
      const signsIn = e.sign_in[0] !== 'none', name = e.name.replaceAll('&', '&amp;');
      assert.ok(steps(e.slug).toLowerCase().includes(signsIn ? 'choose connect' : `choose add ${name.toLowerCase()}`), `${e.slug} does not name the button: ${steps(e.slug)}`);
    }
  });
  test('what has to be known before a choice comes before it', () => {
    const steps = s => read(`public/integrations/${s}/index.html`).match(/<ol class="doc-steps">[\s\S]*?<\/ol>/)[0].replace(/<[^>]+>/g, '');
    for (const [s, ...order] of [
      ['google-analytics', 'Personal Mode', 'choose Internal', 'create a Desktop OAuth client', 'client secret into Pill'],
      ['google-search-console', 'Personal Mode', 'choose Internal', 'create a Desktop OAuth client', 'client secret into Pill'],
      ['miro', 'connecting Pill ends any other', 'Choose Connect'],
      ['microsoft-365', 'registered by Softeria', 'Enter the code'],
      ['jira', 'Jira Cloud', 'Choose Connect'], ['confluence', 'Confluence Cloud', 'Choose Connect'],
    ]) {
      const at = order.map(w => steps(s).indexOf(w));
      assert.ok(at.every((n, i) => n > (at[i - 1] ?? -1)), `${s}: ${order.join(' > ')} at ${at}`);
    }
  });
  test('what a tool needs of the reader is said before the install, on the pages that ask for it alone', () => {
    const {setup} = JSON.parse(read('src/landing/data/integrations-copy.json')), wants = manifest.integrations.map(e => e.slug).filter(s => setup[s]?.needs);
    assert.deepEqual(wants.sort(), ['bamboohr', 'confluence', 'google-analytics', 'google-search-console', 'jira', 'zoom']);
    for (const {slug: s} of manifest.integrations) {
      const head = read(`public/integrations/${s}/index.html`).match(/<header class="doc-h">[\s\S]*?<\/header>/)[0], at = head.indexOf('<dl class="ig-needs">');
      if (!wants.includes(s)) { assert.equal(at, -1, s); continue; }
      assert.ok(at > head.indexOf('class="ig-pill"') && at < head.indexOf('class="button signal"'), s);
      assert.deepEqual([...head.matchAll(/<dd>([^<]+)<\/dd>/g)].slice(0, setup[s].needs.length).map(m => m[1]), setup[s].needs, s);
      // One line each on a phone.
      for (const n of setup[s].needs) assert.ok(n.length <= 42, `${s}: ${n}`);
    }
  });
  test('Miro is not said to hold several teams at once', () => {
    const page = read('public/integrations/miro/index.html').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    assert.match(page, /Accounts One team per Miro account/);
    assert.ok(!/Multiple accounts|Add more than one/.test(page));
  });
  test('the marks around a name in a step are for the build, and never reach a page', () => {
    for (const {slug: s} of manifest.integrations) assert.ok(!read(`public/integrations/${s}/index.html`).includes('**'), s);
    assert.ok(read('public/integrations/zoom/index.html').includes('<b>PKCE OAuth Redirect URL</b> and <b>OAuth allow list</b>'));
  });
  test('a word that two tools go by says which it means first, in the index the search reads', () => {
    const {searchFirst, searchTerms} = JSON.parse(read('src/landing/data/integrations-copy.json')), rows = JSON.parse(read('public/assets/integrations.json'));
    assert.deepEqual(rows.filter(r => r.f).map(r => [r.s, r.f]), Object.entries(searchFirst));
    for (const [s, w] of Object.entries(searchFirst)) {
      assert.ok(searchTerms[s].includes(w), `${s} is not found by ${w}`);
      assert.ok(Object.entries(searchTerms).some(([other, t]) => other !== s && t.includes(w)), `nothing else is found by ${w}`);
    }
  });
  test('the App Store has the iPhone and iPad app, Google Play, GetApps, V-Appstore and F-Droid the Android one, and the phone app needs a computer', () => {
    const home = read('public/index.html'), llms = read('public/llms.txt'), faq = home.match(/data-track="faq:phones"[\s\S]*?<\/details>/)[0], plain = t => t.replace(/<[^>]+>/g, '');
    assert.ok(faq.includes('<a id="faq-ios" href="/dl/ios">App Store</a>') && faq.includes('href="https://fdroid.pill.dev/"') && faq.includes('href="#download"'));
    const told = JSON.parse(home.match(/<script type="application\/ld\+json">\n([\s\S]*?)\n<\/script>/)[1])['@graph'].find(n => n['@type'] === 'FAQPage').mainEntity.find(q => q.name === 'Is there a phone app?').acceptedAnswer.text;
    for (const says of [plain(faq), told, llms.match(/^- The iPhone and iPad app .*$/m)[0]]) {
      for (const w of [/fdroid\.pill\.dev/, /F-Droid or as an APK/, /iPhone and iPad/, /App Store/, /Google Play/, /Xiaomi GetApps/, /vivo V-Appstore/, /companion/, /Mac or Linux computer/]) assert.match(says, w);
      // Only stores that have the app, and no word on where in the world they sell it.
      assert.ok(!/coming soon|on their way|\b1\.0|in review|HONOR|Huawei|AppGallery|everywhere|worldwide|every country/i.test(says), says);
    }
    // The steps that pair a phone say where its app comes from, before they need it.
    const steps = read('public/support/index.html').match(/<ol class="doc-steps">([\s\S]*?)<\/ol>/)[1].split('</li>');
    assert.ok(steps[1].includes('<a id="support-ios" href="/dl/ios">App Store</a>') && steps[1].includes('href="https://fdroid.pill.dev/"') && steps[4].includes('Scan QR code'));
    assert.ok(llms.includes('- [iPhone and iPad app](https://pill.dev/dl/ios)') && llms.includes('- [Android app (Google Play)](https://pill.dev/dl/android)') && llms.includes('- [Android app (F-Droid and APK)](https://fdroid.pill.dev/)'));
  });
  test('the name of a download button gives no version, which a patch release would leave behind', () => {
    const names = [...read('public/index.html').matchAll(/<a [^>]*href="\/dl\/[^>]*aria-label="([^"]*)"/g)].map(m => m[1]);
    const packages = ['Intel / AMD 64-bit', 'ARM64'].flatMap(cpu => ['Ubuntu / Debian (.deb)', 'Fedora / RHEL (.rpm)', 'AppImage'].map(file => `${file}, ${cpu}`));
    assert.deepEqual([...new Set(names)], ['Download Pill for macOS', ...packages, 'Download on the App Store: Pill for iPhone and iPad', 'Get it on Google Play: Pill for Android']);
    for (const n of names) assert.doesNotMatch(n, /\d+\.\d/);
  });
  test('Slack and Google Workspace say what a sign-in alone does not do before the install, then what is allowed and where it goes', () => {
    const {setup} = JSON.parse(read('src/landing/data/integrations-copy.json')), html = s => read(`public/integrations/${s}/index.html`);
    const says = s => s.replace(/<[^>]+>/g, ''), after = 'bypassing Pill’s servers; what agents read goes to your AI provider.';
    for (const [s, title, needs, then, description] of [
      ['slack', 'Slack integration: Pill',
        'Slack in Pill needs a private workspace app from Pill’s manifest, not a normal sign-in (setup&nbsp;steps).',
        `For Read-only, use a fresh private Slack app or revoke the old one first. Choose Standard to post after you approve each message. Your Hub connects straight to Slack’s MCP server, ${after}`,
        'Use a private Slack app from Pill’s manifest. For Read-only, use a new app or revoke prior access in Slack. Standard requires approval for each post.'],
      ['google-workspace', 'Google Workspace integration: Pill',
        'In Pill, you need a Google Cloud Desktop OAuth client for AI agents, not a normal sign-in (setup&nbsp;steps).',
        `Start Read-only to search Gmail and Drive. With Standard, review outgoing email drafts in Inbox. Your Hub connects straight to Google’s MCP servers, ${after}`,
        'Connect Google Workspace to Pill with your Google Cloud Desktop OAuth client for AI agents. Start Read-only or confirm sends; direct to Google’s MCP servers.'],
    ]) {
      const page = html(s), head = page.match(/<header class="doc-h">[\s\S]*?<\/header>/)[0], box = head.indexOf('<div class="ig-box"');
      const paras = [...head.matchAll(/<p class="ig-pill"([^>]*)>([\s\S]*?)<\/p>/g)];
      assert.equal(paras.length, 3, s);
      assert.match(says(paras[0][2]), /^Pill is an AI workspace you run on your computer/, s);
      assert.deepEqual(paras.slice(1).map(m => says(m[2])), [needs, then], s);
      // What Pill is, what the tool needs, the install, what it may do and where that goes, the facts: in that order.
      const order = [paras[0].index, paras[1].index, box, head.indexOf('class="button signal"'), paras[2].index, head.indexOf('<dl class="facts">')];
      assert.ok(order.every((at, i) => at > (order[i - 1] ?? -1)), `${s}: ${order}`);
      // The answer is as large as the line on Pill above it, never a footnote to it.
      assert.equal(paras[1][1], '', s);
      assert.ok(!/font-size/.test(paras[2][1]), s);
      // The same room over the button and under it, and no word broken at its hyphen.
      assert.equal(head.match(/<div class="ig-box" style="padding-top:([^"]+)">/)?.[1], paras[2][1].match(/^ style="margin-top:([^"]+)"$/)?.[1], s);
      for (const m of paras.slice(1)) assert.ok(!/\w-\w/.test(m[2].replace(/<span style="white-space:nowrap">[^<]+<\/span>/g, '').replace(/<[^>]+>/g, '')), `${s}: a word can break at its hyphen`);
      // Outgoing email waits in Inbox as a draft. A Slack post is approved in the conversation, and Google decides when its own prompts
      // come: neither of those is promised to be in Inbox.
      const DRAFTS = 'review outgoing email drafts in Inbox';
      assert.ok(!/Inbox/.test((needs + then + description).replace(DRAFTS, '')) && !/Inbox/.test(head.replace(DRAFTS, '')), s);
      // Its one link stays on one line, and goes to the heading of the steps, the one the HowTo names too.
      assert.deepEqual([...head.matchAll(/<a href="(#[^"]+)">([^<]+)<\/a>/g)].map(m => m.slice(1)), [['#setup', 'setup&nbsp;steps']], s);
      assert.equal(page.split(' id="setup"').length, 2, s);
      assert.match(page, /<h2 id="setup">Open [^\n]+<\/h2>\n\s*<ol class="doc-steps">/, s);
      assert.ok(page.includes(`"@id": "https://pill.dev/integrations/${s}/#setup"`), s);
      assert.ok(page.includes(`<title>${title}</title>`), s);
      for (const by of ['name="description"', 'property="og:description"', 'name="twitter:description"']) assert.ok(page.includes(`<meta ${by} content="${description}">`), `${s}: ${by}`);
      assert.ok(page.includes(`"description": "${description}"`) && description.length <= 158, s);
    }
    // No other page has a lead. The anchor a lead links to is on the pages with a workflow too, once, and on no other.
    assert.deepEqual(manifest.integrations.map(e => e.slug).filter(s => setup[s]?.lead).sort(), ['google-workspace', 'slack']);
    for (const {slug: s} of manifest.integrations) if (!setup[s]?.lead) {
      assert.equal(html(s).split(' id="setup"').length, setup[s]?.workflow ? 2 : 1, s);
      assert.ok(html(s).includes('<div class="ig-box">') && html(s).split('class="ig-pill"').length === 2, s);
    }
  });
  // The release review: one job told on four pages, each with its own part of it and the way to the next.
  const REVIEW = {
    github: ['GitHub integration: Pill', 'Release review: inspect merged PRs and checks', 'linear', 'Inspect merged GitHub PRs and CI checks read-only in Pill, match Linear issues, update a Notion checklist and check Cloudflare DNS before release.'],
    linear: ['Linear integration: Pill', 'Release review: match merged PRs to issues', 'notion', 'Match merged GitHub PRs to Linear issues read-only in Pill before changing status, then check Notion and Cloudflare DNS ahead of release.'],
    notion: ['Notion integration: Pill', 'Release review: update a launch checklist', 'cloudflare', 'Check a shared Notion launch checklist against merged GitHub PRs and Linear issues in Pill. Review proposed edits before you update the page.'],
    cloudflare: ['Cloudflare integration: Pill', 'Release review: check DNS before release', 'github', 'Check Cloudflare DNS, TLS and Pages domains read-only in Pill after reviewing GitHub PRs, Linear issues and a Notion checklist. Preview fixes before release.'],
  };
  const four = Object.keys(REVIEW).sort(), section = html => (html.match(/\n\n    <h2 id="release-review">[\s\S]*?<\/dl>/) || [''])[0];
  test('GitHub, Linear, Notion and Cloudflare each tell their part of a release review, and link to the next', () => {
    const copy = JSON.parse(read('src/landing/data/integrations-copy.json')), html = s => read(`public/integrations/${s}/index.html`), said = t => t.replace(/<[^>]+>/g, '').replaceAll('&nbsp;', ' ').replaceAll('&amp;', '&');
    assert.deepEqual(manifest.integrations.map(e => e.slug).filter(s => copy.setup[s]?.workflow).sort(), four);
    for (const {slug: s} of manifest.integrations) assert.equal(html(s).split('id="release-review"').length, four.includes(s) ? 2 : 1, s);
    for (const [s, [title, heading, next, description]] of Object.entries(REVIEW)) {
      const page = html(s), part = section(page), rows = [...part.matchAll(/<dt>([^<]+)<\/dt><dd>([\s\S]*?)<\/dd>/g)].map(m => m.slice(1));
      // After the prompts and before what Pill can reach, never above the install.
      assert.ok(page.includes(`</li>\n    </ul>${part}\n\n    <h2>What <span class="nm" translate="no">Pill</span> can reach</h2>`), s);
      assert.ok(part.includes(`<h2 id="release-review">${heading}</h2>\n    <p>`), s);
      assert.deepEqual(rows.map(r => said(r[0])), ['Account & auth', 'Input', 'Read-only output', 'Writes & approval', 'Companion tools', 'Next step'], s);
      // The answer is one a search can quote whole: forty to sixty words, that say what Pill does first.
      const answer = said(part.match(/<p>([\s\S]*?)<\/p>/)[1]), words = answer.split(/\s+/).length;
      assert.match(answer, /^In one Pill project, agents can /, s);
      assert.ok(words >= 40 && words <= 60, `${s}: ${words} words`);
      // What changes something needs Standard, and what a level holds back is asked for in Inbox. Standard itself waits for no yes, so
      // the wait is one the reader is told to ask for, and never a thing Pill is said to do.
      // A new profile starts at the highest level there is, so Read-only is a choice the reader makes, and never what happens by itself.
      assert.ok(said(rows[0][1]).endsWith('Choose Read-only for this review before you connect. Check the project grant too.'), s);
      assert.match(said(rows[2][1]), /^With Read-only selected, the agent /, s);
      assert.doesNotMatch(said(part), /starts read-only|by default/i, s);
      for (const w of [/Standard access/, /For more access, an agent at Read-only asks in your Inbox\. Tell it to show the proposed changes and wait for your confirmation\.$/]) assert.match(said(rows[3][1]), w, s);
      assert.doesNotMatch(said(part) + description, /\bAdmin\b|for (?:your )?approval|\broutes?\b|\bedge\b|\bStep \d/, s);
      // An access level is on one line, wherever it is said.
      assert.doesNotMatch(part.replace(/<dt>[^<]+<\/dt>/g, '').replaceAll('<span style="white-space:nowrap">Read-only</span>', '').replaceAll('<span style="white-space:nowrap">read-only</span>', ''), /read-only/i, s);
      // Every link is written out as one, and goes to a place that is there: the steps on this page, or another integration's guide.
      assert.ok(!/\]\(|[\[\]]/.test(part), `${s}: a link is left as it was written`);
      const links = [...part.matchAll(/<a href="([^"]+)">/g)].map(m => m[1]);
      assert.equal(part.split('<a ').length - 1, links.length, s);
      for (const to of links) {
        const [, slug, id] = to.match(/^(?:\/integrations\/([a-z0-9-]+)\/)?(?:#([\w-]+))?$/) || assert.fail(`${s}: links to ${to}`);
        assert.ok(slug ? slug !== s && [...four, 'slack'].includes(slug) && (!id || id === 'release-review') : id === 'setup', `${s}: links to ${to}`);
        if (id) assert.equal(html(slug ?? s).split(` id="${id}"`).length, 2, `${s}: nothing is at ${to}`);
      }
      assert.deepEqual(links.filter(l => l[0] === '#'), ['#setup'], s);
      assert.ok(rows[0][1].includes('<a href="#setup">setup&nbsp;steps</a>'), s);
      assert.ok(rows[5][1].includes(`href="/integrations/${next}/#release-review"`) && links.includes('/integrations/slack/'), s);
      // The heading of the steps is the place the HowTo names, once.
      assert.match(page, /<h2 id="setup">Open [^\n]+<\/h2>\n\s*<ol class="doc-steps">/, s);
      const graph = JSON.parse(page.match(/<script type="application\/ld\+json">\n([\s\S]*?)\n<\/script>/)[1])['@graph'], id = `https://pill.dev/integrations/${s}/#setup`;
      assert.equal(graph.find(n => n['@type'] === 'HowTo')['@id'], id, s);
      assert.equal(graph[0].mainEntity['@id'], id, s);
      // Its title is the one it had, and its description is its own everywhere it is given.
      assert.ok(page.includes(`<title>${title}</title>`), s);
      for (const by of ['name="description"', 'property="og:description"', 'name="twitter:description"']) assert.ok(page.includes(`<meta ${by} content="${description}">`), `${s}: ${by}`);
      assert.ok(graph[0].description === description && description.length <= 158, s);
      // The three prompts and the six neighbours stay.
      assert.deepEqual([...page.match(/<ul class="doc-asks">([\s\S]*?)<\/ul>/)[1].matchAll(/<li>([^<]+)<\/li>/g)].map(m => said(m[1])), copy.prompts[s].map(p => p.replace(/([A-Za-z0-9])'(?=[a-z])/g, '$1’')), s);
      assert.equal(page.match(/<h2>Related integrations<\/h2>\s*<ul class="ig-list">([\s\S]*?)<\/ul>/)[1].split('<li>').length, 7, s);
    }
  });
  test('without the release review, those four pages are what they were, and no other page is any different', () => site(
    ({json}) => json(DATA + 'copy.json', o => { for (const s of four) { delete o.setup[s].workflow; delete o.detailTemplates.description[s]; } }),
    async dir => {
      const r = await run(dir, 'build-flagship.mjs');
      assert.equal(r.status, 0, r.out);
      const files = readdirSync(join(root, 'public'), {recursive: true, withFileTypes: true}).filter(f => f.isFile()).map(f => join(f.parentPath, f.name).slice(join(root, 'public').length + 1));
      // The sitemap gives a page that changed the day it is built, so it is read for its addresses alone.
      const undated = f => f === 'sitemap.xml' ? b => b.toString().replace(/<lastmod>[^<]+/g, '') : b => b.toString('latin1');
      const differ = files.filter(f => undated(f)(readFileSync(join(dir, 'public', f))) !== undated(f)(readFileSync(join(root, 'public', f)))).sort();
      assert.deepEqual(differ, four.map(s => `integrations/${s}/index.html`));
      for (const s of four) {
        const f = `public/integrations/${s}/index.html`, was = readFileSync(join(dir, f), 'utf8'), old = was.match(/<meta name="description" content="([^"]+)">/)[1];
        assert.equal(read(f).replace(section(read(f)), '').replace('<h2 id="setup">', '<h2>').replaceAll(REVIEW[s][3], old), was, s);
      }
    }));
  test('a link in a workflow goes to this page or to another integration, and any other address is never made one', () => site(
    ({json}) => json(DATA + 'copy.json', o => { o.setup.github.workflow.lead = '[a](https://example.com/) [b](javascript:alert(1)) [c](//example.com/) [d](/support/) [e](/integrations/slack/?x=1) <i>f</i> [g](/integrations/slack/#setup)'; }),
    async dir => {
      const r = await run(dir, 'build-flagship.mjs');
      assert.equal(r.status, 0, r.out);
      const lead = section(readFileSync(join(dir, 'public/integrations/github/index.html'), 'utf8')).match(/<p>([\s\S]*?)<\/p>/)[1];
      assert.deepEqual([...lead.matchAll(/<a href="([^"]+)">/g)].map(m => m[1]), ['/integrations/slack/#setup']);
      assert.ok(lead.includes('&lt;i&gt;f&lt;/i&gt;'));
    }));
  test('Google Analytics and Search Console sign in with the reader’s own Google client, never a key file, and only read', () => {
    for (const s of ['google-analytics', 'google-search-console']) {
      const page = read(`public/integrations/${s}/index.html`).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      assert.ok(!/service account|key file/i.test(page), s);
      assert.match(page, /Sign-in OAuth 2\.0, with your own app/, s);
      assert.match(page, /Access levels Read-only Accounts/, s);
    }
  });
  test('Jira and Confluence sign in with Atlassian in the browser, never with a token, and name whose servers they reach', () => {
    for (const s of ['jira', 'confluence']) {
      const page = read(`public/integrations/${s}/index.html`).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      assert.ok(!/API token/i.test(page), s);
      assert.match(page, /Sign-in OAuth 2\.0 Runs on Atlassian’s servers Access levels Read-only, Standard /, s);
      assert.match(page, /Shared with Atlassian, and your AI provider/, s);
    }
  });
  test('where a service grants more than Read-only uses, the page says who holds the level', () => {
    const page = s => read(`public/integrations/${s}/index.html`).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    for (const s of ['posthog', 'calendly', 'canva', 'miro', 'microsoft-365', 'zoom', 'stripe', 'datadog', 'supabase']) {
      assert.match(page(s), /Access levels Read-only, Standard /, s);
      assert.match(page(s), /Signing in You [^.]+\..*(?:[aA]t Read-only, |at that level, |refuses a Read-only sign-in).* Access Read-only or Standard, set for each project/, s);
    }
  });
  test('the wall of marks leaves as few gaps in its last row as any width near it would', () => {
    const cols = +read('src/landing/css/integrations.css').match(/\.ig-wall\{[^}]*repeat\((\d+),/)[1], gaps = n => (n - manifest.count % n) % n;
    const near = Array.from({length: 9}, (_, i) => 18 + i), least = Math.min(...near.map(gaps));
    assert.ok(near.includes(cols) && gaps(cols) === least, `${manifest.count} marks, ${cols} to a row, leave ${gaps(cols)} gaps; ${near.filter(n => gaps(n) === least).join(' or ')} to a row leave ${least}`);
  });
  test('the app manifest gives the same count as the pages', () => {
    assert.match(JSON.parse(read('public/manifest.webmanifest')).description, new RegExp(`\\b${manifest.count} built-in integrations`));
  });
  test('a page taken down while the hub holds its integration back sends its readers to the directory, for now', () => {
    const rules = read('public/_redirects').split('\n').filter(l => l.startsWith('/integrations/')).map(l => l.split(' '));
    // Both forms of the address, and never a 301: a browser keeps one, and would pass over the page once it is back.
    assert.deepEqual(rules, ['/integrations/microsoft-sentinel', '/integrations/microsoft-sentinel/'].map(from => [from, '/integrations/', '302']));
    for (const [from] of rules) assert.ok(manifest.held.includes(from.split('/')[2]), `${from} is offered again: take its redirect out`);
  });
  test('one the hub holds back has its steps ready, so it can be published the day it is offered', () => {
    const {setup} = JSON.parse(read('src/landing/data/integrations-copy.json'));
    for (const s of manifest.held.filter(s => s !== 'quickbooks')) assert.ok(setup[s]?.steps?.length, s);
  });
  test('the HowTo is the steps on the page, word for word', () => {
    for (const e of manifest.integrations) {
      const html = read(`public/integrations/${e.slug}/index.html`), plain = t => t.replace(/<[^>]+>/g, '').replaceAll('&amp;', '&').replaceAll('&quot;', '"').trim();
      const shown = [...html.match(/<ol class="doc-steps">([\s\S]*?)<\/ol>/)[1].matchAll(/<li>([\s\S]*?)<\/li>/g)].map(m => plain(m[1]));
      const told = JSON.parse(html.match(/<script type="application\/ld\+json">\n([\s\S]*?)\n<\/script>/)[1])['@graph'].find(n => n['@type'] === 'HowTo').step.map(s => s.text);
      assert.deepEqual(told, shown, e.slug);
    }
  });
  test('a sign-in gives no project anything, so every guide says to grant one, and never in a sixth step', () => {
    const {grantStep} = JSON.parse(read('src/landing/data/integrations-copy.json'));
    for (const e of manifest.integrations) {
      const html = read(`public/integrations/${e.slug}/index.html`), steps = JSON.parse(html.match(/<script type="application\/ld\+json">\n([\s\S]*?)\n<\/script>/)[1])['@graph'].find(n => n['@type'] === 'HowTo').step.map(s => s.text);
      assert.ok(steps.length <= 5, `${e.slug}: ${steps.length} steps`);
      if (e.sign_in[0] === 'none') assert.match(steps.at(-1), /pick the projects that can use it\.$/, e.slug);
      else assert.ok(steps.at(-1).endsWith(grantStep) && steps.join(' ').split(grantStep).length === 2, `${e.slug}: ${steps.at(-1)}`);
      assert.ok(html.includes('<h2>Try this in a project Discussion</h2>') && !html.includes('Then ask'), e.slug);
    }
  });
  test('Dia is a browser chosen under Your Browser, and its guide says what reaches the sites and what debug mode opens', () => {
    const html = read('public/integrations/dia/index.html'), page = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    assert.ok(!/Integrations › Dia/.test(html));
    assert.match(page, /Settings › Integrations › Your Browser and choose the Dia profile, then disconnect it/);
    for (const w of [/Shared with Sites agents open, and your AI provider/, /your existing signed-in profile/, /Read-only can inspect open pages/, /Standard may restart Dia in debug mode, which can expose signed-in profiles to other programs on this Mac/]) assert.match(page, w);
    assert.ok(!/No account|stay untouched/.test(page));
    // Your Browser offers both ways in, so what it says of signing in is true of each: on the page, and in the index the search reads.
    const both = read('public/integrations/your-browser/index.html').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '), fact = 'Browser extension or macOS Automation for Dia';
    assert.ok(both.includes(`Sign-in ${fact} Runs on`));
    assert.match(both, /Signing in Pair the extension in a supported Chromium browser\. For Dia on a Mac, allow Automation instead\. Standard access may restart Dia in debug mode, which can expose signed-in profiles to other programs on that Mac\./);
    assert.ok(JSON.parse(read('public/assets/integrations.json')).find(r => r.s === 'your-browser').k.endsWith(fact));
  });
  test('ElevenLabs signs in through the browser to the server it hosts, and offers what that server does', () => {
    const page = read('public/integrations/elevenlabs/index.html').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    assert.match(page, /Sign-in OAuth 2\.0 Runs on ElevenLabs’ hosted MCP server Access levels Read-only, Standard Accounts/);
    assert.match(page, /What it does Generate speech and sound effects, dub recordings and transcribe audio\./);
    assert.ok(!/API key|cloning|Admin/i.test(page));
  });
  test('what a plugin says of itself is set aside only where the page has better words, for one that is there', () => {
    const {aboutOverrides} = JSON.parse(read('src/landing/data/integrations-copy.json'));
    for (const [s, says] of Object.entries(aboutOverrides)) {
      assert.ok(manifest.integrations.some(e => e.slug === s), s);
      assert.ok(read(`public/integrations/${s}/index.html`).replace(/<[^>]+>/g, '').includes(says), s);
    }
    assert.ok(!/whole workspace/.test(read('public/integrations/notion/index.html')));
  });
  test('the example of a project’s rules never grants a payment, or everything', () => {
    const html = read('public/index.html'), js = read('public/assets/site.js'), rules = [html.match(/<ol class="kinds">[\s\S]*?<\/ol>/)[0], js.match(/const autonomy=\[[\s\S]*?\n\]\n/)[0]];
    assert.ok(/id="dial-say">Example project rules: <b[ >]/.test(html));
    // One on the page as it is written, and one for each of the six projects.
    assert.deepEqual(rules.map(r => r.split('Pay only if the card policy allows it.').length - 1), [1, 6]);
    for (const t of [html, js, read('public/llms.txt'), ...['use-cases/local-first-ai-workspace', 'compare/desktop-agents', 'compare/self-hosted-ai-workspaces'].map(p => read(`public/${p}/index.html`))]) assert.doesNotMatch(t, /then paid|Everything runs on its own|autonomy dial|The dial sets/);
  });
  test('a fact about Pill itself reads the same wherever it is given', () => {
    const plain = f => (f.endsWith('.html') ? read(f).replace(/<[^>]+>/g, '').replaceAll('&lt;', '<').replaceAll('&gt;', '>') : read(f)).replaceAll('`', ''), pages = ['use-cases/local-first-ai-workspace', 'compare/desktop-agents', 'compare/self-hosted-ai-workspaces'].map(p => `public/${p}/index.html`);
    for (const f of [...pages, 'public/llms.txt']) {
      for (const w of ['at launch and about hourly, retrying every five minutes after a failed check', 'pill-desktop/<version>', 'without an account or device ID', 'the relay can read']) assert.ok(plain(f).includes(w), `${f}: ${w}`);
      assert.doesNotMatch(plain(f), /once a day/, f);
    }
    // Registering a plugin is not using it: it waits for a yes, and then for a project's grant.
    for (const f of ['public/index.html', 'public/integrations/index.html', 'public/llms.txt']) assert.ok(plain(f).includes('Approve it on its integration page, then choose which projects can use it.'), f);
    for (const f of ['public/index.html', 'public/integrations/index.html', 'public/llms.txt', 'public/assets/integrations.js']) assert.doesNotMatch(plain(f), /Pill builds the plugin|added to your integrations/, f);
    // The build for F-Droid has no push at all, so no setting is offered as the way to it.
    assert.match(plain('public/support/index.html'), /No notificationsThe FOSS Android build for F-Droid and non-Google stores has no push notifications\./);
    // A person tells Pill in a Discussion. Agents keep the Playbook and the wiki.
    for (const f of ['public/index.html', 'public/llms.txt']) assert.doesNotMatch(plain(f), /[Kk]eep your rules|Write it once as a Playbook|You pay only for the AI|asks you once|in no other project|nothing from one is mixed/, f);
    assert.ok(read('public/llms.txt').includes('New connections are unavailable on standard Pill hubs.'));
  });
  test('the last button is the one the app has, and no sign-in is promised to be gone at once', () => {
    const leaving = s => read(`public/integrations/${s}/index.html`).match(/<h2>(?:Disconnect|Remove it) any time<\/h2>\s*<p>([\s\S]*?)<\/p>/)[1].replace(/<[^>]+>/g, '');
    for (const s of ['ffmpeg', 'eur-lex', 'kubectl', 'appdrop']) assert.match(leaving(s), /choose Remove\./, s);
    for (const s of ['docker', 'coingecko', 'tailscale', 'burp-suite', 'github', 'stripe', 'apple-notes']) assert.match(leaving(s), /choose Disconnect\./, s);
    assert.match(leaving('agent-browser'), /Remove, or Disconnect if it has a profile/);
    assert.match(leaving('wp-cli'), /Disconnect for a site you signed in to, or Remove for a folder/);
    // One browser is left from its own profile. The last button on the page is for all of them, Dia too.
    assert.match(leaving('your-browser'), /choose the profile you want to remove\. Choose Revoke pairing for an extension or Remove for Dia\. Disconnect Your Browser disconnects every browser listed there and stops active work\. The extension stays installed and Dia’s Automation permission stays on until you remove them separately\.$/);
    for (const e of manifest.integrations) if (e.sign_in[0] !== 'none' && !['local_permission', 'extension_pair'].includes(e.sign_in[0]) && e.slug !== 'wp-cli') assert.match(leaving(e.slug), /offline, or the removal cannot be confirmed, Pill tells you/, e.slug);
  });
  test('a hosted service does its work on its own servers, and what is uploaded or shared is said', () => {
    const page = s => read(`public/integrations/${s}/index.html`).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    for (const e of manifest.integrations.filter(e => e.mode === 'remote_mcp')) {
      assert.match(page(e.slug), e.slug === 'splunk' ? /Runs on Your own Splunk/ : /Runs on .+?(?:’s|’) (?:servers|hosted MCP server)/, e.slug);
      assert.match(page(e.slug), /Where it is processed/, e.slug);
    }
    for (const e of manifest.integrations) assert.match(page(e.slug), /Shared with .{1,70}AI provider/, e.slug);
    assert.match(page('appdrop'), /straight to appdrop\.app/);
    assert.match(page('appdrop'), /Anyone with the install link/);
    assert.ok(!/Files and results stay on your Hub/.test(page('appdrop')));
  });
  test('the words follow how a tool signs in and where it runs', () => {
    const page = s => read(`public/integrations/${s}/index.html`).replace(/<[^>]+>/g, '');
    assert.match(page('aws'), /IAM Identity Center, or an access key/);
    assert.match(page('coingecko'), /Nothing to sign in to in Pill/);
    assert.match(page('apple-notes'), /macOS only/);
    assert.match(page('shopify'), /Linux only/);
    assert.match(page('ffmpeg'), /Audio &amp; Video Converter \(FFmpeg\) integration: Pill/);
    assert.match(page('dia'), /with none of your sign-ins, use Web Browser\./);
    assert.ok(!/Windows/.test(manifest.integrations.map(e => e.platforms).join()));
  });
});

describe('what the build refuses', {concurrency: 4}, () => {
  // A store's badge and the Worker's address for it (DL_IOS_URL, DL_ANDROID_URL) are only ever live together.
  const WRANGLER = 'workers/site-analytics/wrangler.toml', NOT_ITS_BADGE = /stores are not Apple's and Google's own badges/;
  refuses('a badge for a store the Worker has no address for', NOT_ITS_BADGE, s => s.edit(WRANGLER, t => t.replace('\nDL_IOS_URL =', '\n# DL_IOS_URL =')));
  // The badges are Apple's and Google's own files, unaltered, with nothing of ours beside, under or over them.
  for (const f of ['01-hero.html', '11-download.html']) {
    const page = change => s => s.edit(`src/landing/pages/home/${f}`, t => { const n = change(t); assert.notEqual(n, t); return n; });
    refuses(`Google Play before the App Store (${f})`, NOT_ITS_BADGE, page(t => t.replace(/(<a class="dl-store"[^>]*href="\/dl\/ios".*?<\/a>)(\s*)(<a class="dl-store"[^>]*href="\/dl\/android".*?<\/a>)/, '$3$2$1')));
    refuses(`a mark of ours in a badge's link (${f})`, NOT_ITS_BADGE, page(t => t.replace(/(<a class="dl-store"[^>]*href="\/dl\/ios"[^>]*>)/, '$1<svg aria-hidden="true"><use href="#apple"/></svg>')));
    refuses(`a pill in a badge's place (${f})`, NOT_ITS_BADGE, page(t => t.replace(/(<a class="dl-store"[^>]*href="\/dl\/android"[^>]*>)<img[^>]*>/, '$1Google Play')));
  }
  for (const [name, change] of [['app-store', t => t.replace('fill: #fff', 'fill: #ff4019')], ['google-play', t => t.replace('#4285f4', '#121311')]])
    refuses(`a badge that was changed (${name})`, /is not the .+ badge as it was supplied/, s => s.edit(`src/landing/static/assets/badge-${name}.svg`, t => { const n = change(t); assert.notEqual(n, t); return n; }));
  for (const [what, rule] of [['recoloured', '.dl-store img{filter:invert(1)}'], ['framed', '.dl-store{border:1px solid}'], ['moved when pointed at', '.dl-store:hover{transform:translateY(-2px)}'], ['drawn on', '.dl-store:before{content:""}'], ['faded', '.dl-stores{opacity:.8}']])
    refuses(`a badge ${what} by the stylesheet`, /changes a store's badge/, s => s.edit('src/landing/css/site.css', t => t + rule + '\n'));
  refuses('a badge anywhere but in the downloads', /terms\/index\.html: has the Google Play badge 1 times, not 0/, s => s.edit('src/landing/pages/terms.html', t => t.replace('</h1>', '</h1><p><img src="/assets/badge-google-play.svg" alt=""></p>')));
  refuses('a form that emails the link', /the emailed link is back/, s => s.edit('src/landing/pages/home/11-download.html', t => t.replace('<p class="dl-help">', '<form action="/a/send-link" method="post"></form><p class="dl-help">')));
  // Nothing sends the download any more, so no words say so: not on the page, in its structured data or in llms.txt, which take the answer from one source.
  const FAQ = 'src/landing/pages/home/10-faq.html', SENDS = t => { const n = t.replace('download Pill on your Mac or Linux computer</a> first', 'send the download to your computer</a> first'); assert.notEqual(n, t); return n; };
  refuses('"send the download to your computer" on the page', /index\.html: offers to send the download/, s => s.edit(FAQ, SENDS));
  refuses('"send the download to your computer" in llms.txt', /llms\.txt: offers to send the download/, s => s.edit(FAQ, SENDS));
  refuses('an answer about the phone app that leaves other devices without a way', /and how from another device/, s => s.edit(FAQ, t => t.replace(' If you are on another device now, open pill.dev on that computer.', '')));
  for (const f of ['01-hero.html', '11-download.html']) {
    refuses(`badges without what the app needs first (${f})`, /badges are not followed by "Set up Pill on Mac or Linux first/, s => s.edit(`src/landing/pages/home/${f}`, t => t.replace(/\s*<p class="dl-pair">.*?<\/p>/, '')));
    refuses(`the same line over the badges (${f})`, /badges are not followed by "Set up Pill on Mac or Linux first/, s => s.edit(`src/landing/pages/home/${f}`, t => t.replace(/(\s*<div class="dl-stores">[\s\S]*?<\/div>)(\s*<p class="dl-pair">.*?<\/p>)/, '$2$1')));
  }
  refuses('a download hidden at some width', /hides a download/, s => s.edit('src/landing/css/site.css', t => t + '@media(max-width:599px){.hero .dl-row{display:none}}\n'));
  // The footer has the other stores with the Android app, on every page and by name alone.
  const FOOTER = 'src/landing/partials/footer.html';
  refuses('a footer without F-Droid', /404\.html: no F-Droid link in the footer/, s => s.edit(FOOTER, t => t.replace(/<a [^>]*data-outbound="footer:fdroid">F-Droid<\/a>/, '')));
  refuses('a footer that sends GetApps elsewhere', /index\.html: no Xiaomi GetApps link in the footer/, s => s.edit(FOOTER, t => t.replace('https://global.app.mi.com/details?id=dev.pill.app', 'https://global.app.mi.com/')));
  refuses('a mark on a store in the footer', /a store in the footer carries a mark/, s => s.edit(FOOTER, t => t.replace('>F-Droid</a>', '>F-Droid</a><svg aria-hidden="true"></svg>')));
  refuses('a notice that calls the App Store a trademark, not a service mark', /404\.html: the footer does not carry the notice/, s => s.edit(FOOTER, t => t.replace('App Store is a service mark of', 'App Store is a trademark of')));
  refuses('a footer without the notice on the two trademarks', /404\.html: the footer does not carry the notice/, s => s.edit(FOOTER, t => t.replace(/\s*<p class="ft-marks">.*?<\/p>/, '')));
  // The app's id in that address is public; an id like it, or the same one in the words, is still refused.
  refuses('an id that only starts like the app', /"dev\.pill\.", which is internal/, s => s.edit('src/landing/pages/terms.html', t => t.replace('</h1>', '</h1><p><a href="https://global.app.mi.com/details?id=dev.pill.apple">x</a></p>')));
  refuses('the app id in the words', /"dev\.pill\.", which is internal/, s => s.edit('src/landing/pages/terms.html', t => t.replace('</h1>', '</h1><p>dev.pill.app</p>')));
  refuses('a plugin id in the words', /dev\.pill\./, s => s.json(DATA + 'manifest.json', o => { o.integrations[0].about = 'See dev.pill.github.'; }));
  refuses('a field of the plugin manifest', /blocked_subcommands/, s => s.json(DATA + 'copy.json', o => { o.prompts.github[0] = 'List blocked_subcommands'; }));
  refuses('the name a program has inside Pill', /"Baku", which is internal/, s => s.json(DATA + 'manifest.json', o => { o.integrations.find(e => e.slug === 'blender').about = 'Runs through Baku.'; }));
  refuses('a way to connect that the counts leave out', /mode counts \(\d+ \+ \d+ \+ \d+\) do not sum to \d+/, s => s.json(DATA + 'manifest.json', o => { o.integrations[0].mode = 'other'; }));
  refuses('a word changed on a QuickBooks page', /integrations\/quickbooks: not as Intuit reviewed it/, s => s.edit('src/landing/pages/integrations/quickbooks/index.html', t => t.replace('Which invoices are overdue?', 'Which invoices are late?')));
  refuses('a word changed in its part of the privacy policy', /privacy\/#quickbooks: not as Intuit reviewed it/, s => s.edit('src/landing/pages/privacy.html', t => t.replace('sign-in broker</h2>', 'broker</h2>')));
  refuses('two pages with one title', /the same title as/, s => s.json(DATA + 'manifest.json', o => { o.integrations.find(e => e.slug === 'gitlab').name = 'GitHub'; }));
  refuses('a rounded count beside the real one', /gives a rounded count of integrations/, s => s.edit('src/landing/pages/home/10-faq.html', t => t.replace('{{count}} integrations', '220+ integrations')));
  refuses('a promise that a sign-in is gone at once', /that a sign-in is gone at once/, s => s.json(DATA + 'copy.json', o => { o.disconnectCopy.signed_in += ' It is gone straight away.'; }));
  // The files follow the stable release, so the home page names no version: not in its words, in the name of a button, in the footer or in the data.
  const HOME = 'src/landing/pages/home/';
  for (const [where, change] of [
    ['the download strip', s => s.edit(HOME + '11-download.html', t => t.replace('<span>Free</span>', '<span>Pill 1.0.1</span><span>Free</span>'))],
    ['the name of a button', s => s.edit(HOME + '01-hero.html', t => t.replace('aria-label="Download Pill for macOS"', 'aria-label="Download Pill 1.0 for macOS"'))],
    ['the footer', s => s.edit('src/landing/partials/footer.html', t => t.replace('Download Pill</a>', 'Download Pill 1.0</a>'))],
    ['the structured data', s => s.edit('ops/build-flagship.mjs', t => t.replace("operatingSystem: 'macOS, Linux',", "operatingSystem: 'macOS, Linux', softwareVersion: '1.0.1',"))],
  ]) refuses(`a version in ${where} of the home page`, /index\.html: says (?:Pill 1\.0|"softwareVersion")[^,]*, which the next release makes untrue/, change);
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
  checks('a sign-in with no steps of its own', /github: signs in, and integrations-copy\.json has no setup steps/, s => s.json(DATA + 'copy.json', o => { delete o.setup.github; }));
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
      return await site(s => s.json(DATA + 'copy.json', o => { o.prompts = {alpha: ['a', 'b', 'c'], beta: ['d', 'e', 'f']}; o.toolAliases = {}; o.aboutFallbacks = {}; o.aboutOverrides = {}; o.onlineTools = []; o.hosts = {}; o.setup = {alpha: {steps: ['Choose Connect.']}, beta: {steps: ['Choose Connect.']}}; o.searchTerms = {}; o.factsFor = {}; o.whereDataGoesFor = {}; o.disconnectFor = {}; o.attributions = {genericSlugs: [], overrides: {}}; }), async dir => {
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
    assert.deepEqual(o.integrations, [{slug: 'alpha', name: 'alpha', category: 'projects_tasks', summary: 'alpha things', about: 'About it.', mode: 'cli', runs_on: 'any_machine', platforms: ['macos'], levels: ['read_only'], sign_in: ['device_code', 'api_key_guided'], online: 'yes', leaves: 'disconnect'}]);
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
