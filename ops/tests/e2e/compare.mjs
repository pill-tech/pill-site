// Browser test of the pages under /compare/, and of /support/ and /terms/, which stand on the same grid, read from public/ as if at
// https://pill.dev, with the policy of its _headers. No request leaves the machine.
//   look   each page at nine sizes, light and dark: axe-core, nothing wider than the window, no error, the install in the first
//          window, a title of two lines or fewer, every heading, name and sentence on its own rail and level with what stands beside it, the
//          heading of a part still seen halfway down it, and every name in code inside its column, the longest among them, and every command
//          on one line; a picture of each in OUT. A phone's first window holds the install, the whole answer and the link under it, and
//          Pill's facts follow them; the link under the answer is in a desktop's first window too
//   read   every reading page at six desktop widths, a tablet's and a phone's: as it is scrolled, each name in a list passes the heading that has
//          stopped beside it without a word of either touching, no name or heading breaks at its hyphen, and a link to a part, followed from above it,
//          from within it or from the page's end, lands it under the bar with its heading level with its words
//   act    each install button lands on the download and counts once, by its own name; the link under the answer lands on the choice, clear
//          of the bar, with all of it in view where it is short; a question counts as it opens, once and by its own name, and not as it
//          closes; Support leads to each page
// Run in a disposable sandbox or CI VM (it downloads a browser), not on a workstation:
//   npm i --no-save --prefix /tmp/e2e playwright@1.66.1 axe-core@4.14.1 && /tmp/e2e/node_modules/.bin/playwright install chromium
//   NODE_MODULES=/tmp/e2e/node_modules OUT=/tmp/compare node ops/tests/e2e/compare.mjs [look] [read] [act]
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {existsSync, mkdirSync, readFileSync, statSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, extname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..'), pub = join(root, 'public');
const require = createRequire(join(resolve(process.env.NODE_MODULES || join(root, 'node_modules')), 'x.js'));
const {chromium} = require('playwright'), AXE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const OUT = resolve(process.env.OUT || join(tmpdir(), 'pill-compare'));
mkdirSync(OUT, {recursive: true});
const parts = process.argv.slice(2).length ? process.argv.slice(2) : ['look', 'read', 'act'];
const SUPPORT = '/support/', TERMS = '/terms/';
// Each comparison: the name its pictures take, its title, its install buttons (beside the text, then at its end), the longest names in code it gives,
// and each setting whose value stands after it in code of its own, so the two part at the word between them and neither breaks. `whole`: a file name
// that never breaks at its hyphen; `least`, how many names in code it gives, where that is not over twenty; `unlinked`, that Support does not lead to
// it yet; `first`, that its choices all fit the window the link under the answer lands in; `early`, that its second install stands under the choice, ahead of the questions; `questions`, how many it answers at its end, and `opens`, the name each is counted by.
const COMPARED = [
  {path: '/compare/desktop-agents/', name: 'compare', h1: 'Compare desktop AI agents', buttons: ['cta:compare-install', 'cta:compare-install-end'], longest: ['DISABLE_ERROR_REPORTING=1', 'GOOSE_TELEMETRY_ENABLED=false']},
  {path: '/compare/self-hosted-ai-workspaces/', name: 'compare-workspaces', h1: 'Compare self-hosted AI workspaces', buttons: ['cta:compare-workspaces-install', 'cta:compare-workspaces-install-end'], longest: ['anythingllm_mcp_servers.json', 'OPENCLAW_NO_AUTO_UPDATE=1', 'AGENT_AUTO_APPROVED_SKILLS', 'update.checkOnStart', 'langfuse.privacy.mode'], pairs: [['update.checkOnStart', 'false'], ['langfuse.privacy.mode', 'metricsOnly']]},
  {path: '/compare/agent-workflows/', name: 'compare-workflows', h1: 'Compare AI agent workflows', buttons: ['cta:compare-workflows-install', 'cta:compare-workflows-install-end'], longest: ['orders-export.csv', '@persist'], whole: ['orders-export.csv'], least: 12, unlinked: true, first: true, early: true, questions: 4, opens: ['faq:workflows-devin', 'faq:workflows-crewai', 'faq:workflows-approval', 'faq:workflows-pricing']},
  {path: '/compare/open-source-agent-workspaces/', name: 'compare-oss-workspaces', h1: 'Compare AI agent workspaces', buttons: ['cta:compare-oss-workspaces-install', 'cta:compare-oss-workspaces-install-end'], longest: ['N8N_WERK_TELEMETRY=0', 'TELEMETRY_DISABLED=1', 'pill-desktop/<version>'], least: 9, unlinked: true, first: true, early: true, questions: 4, opens: ['faq:oss-workspaces-claude-cli', 'faq:oss-workspaces-sandboxing', 'faq:oss-workspaces-telemetry', 'faq:oss-workspaces-pricing']},
  {path: '/compare/multi-agent-coding-workspaces/', name: 'compare-multi-agent', h1: 'Compare multi-agent coding workspaces', buttons: ['cta:compare-multi-agent-install', 'cta:compare-multi-agent-install-end'], longest: ['ORCA_TELEMETRY_DISABLED=1', 'SUBSTATE_ANALYTICS=0', 'substate update --auto off', 'pill-desktop/<version>'], unlinked: true, first: true, early: true, questions: 4, opens: ['faq:multi-agent-sandbox', 'faq:multi-agent-telemetry', 'faq:multi-agent-cli-support', 'faq:multi-agent-pricing']},
];

const TYPES = {'.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json'};
const CSP = /^\s*Content-Security-Policy:\s*(.*)$/m.exec(readFileSync(join(pub, '_headers'), 'utf8'))[1];
const SITE = 'https://pill.dev';
const browser = await chromium.launch();
const failures = [], measured = [];
let passed = 0;
const one = async (name, options, run) => {
  const context = await browser.newContext({reducedMotion: 'reduce', ...options}), page = await context.newPage(), events = [], errors = [];
  await context.route('**/*', r => {
    const url = new URL(r.request().url());
    if (url.origin !== SITE) { errors.push(`asks for ${url.href}`); return r.abort(); }
    if (url.pathname === '/a/e') { events.push(JSON.parse(r.request().postData() || '{}')); return r.fulfill({status: 204}); }
    let file = join(pub, decodeURIComponent(url.pathname));
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file)) return r.fulfill({status: 404, body: 'not found'});
    return r.fulfill({status: 200, headers: {'content-type': TYPES[extname(file)] || 'application/octet-stream', 'content-security-policy': CSP}, body: readFileSync(file)});
  });
  // analytics.js counts nothing for a browser that says it is automated. Without a beacon it falls back to fetch, whose body can be read here.
  await context.addInitScript(() => { Object.defineProperty(Navigator.prototype, 'webdriver', {get: () => false}); Navigator.prototype.sendBeacon = () => false; });
  page.on('console', m => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', e => errors.push(String(e)));
  try { await run(page, events); assert.deepEqual(errors, []); passed++; } catch (e) { failures.push(name); console.log(`FAIL ${name}: ${String(e.message).split('\n').slice(0, 6).join(' / ')}`); }
  await context.close();
};

// The checks run a few at a time: each has a context of its own.
const waiting = [], check = (...job) => { waiting.push(job); };
const all = (width = 4) => Promise.all(Array.from({length: width}, async () => { for (let j; (j = waiting.shift());) await one(...j); }));

const SIZES = [['wide', 1920, 1080], ['desktop', 1440, 900], ['mid-laptop', 1366, 768], ['laptop', 1280, 720], ['small-laptop', 1024, 768], ['ipad', 834, 1194], ['tablet', 820, 1180], ['phone', 390, 844], ['small-phone', 320, 640]];
async function look() {
  for (const {path, name: page, longest, pairs = [], whole = [], least = 21, questions = 0} of [...COMPARED, {path: SUPPORT, name: 'support'}, {path: TERMS, name: 'terms'}]) for (const [size, width, height] of SIZES) for (const colorScheme of ['light', 'dark']) {
    const name = `${page}-${size}-${colorScheme}`;
    await check(name, {viewport: {width, height}, colorScheme}, async p => {
      const answer = await p.goto(SITE + path, {waitUntil: 'networkidle'});
      assert.equal(answer.status(), 200);
      await p.evaluate(() => document.fonts.ready);
      const got = await p.evaluate(() => {
        const D = document.documentElement, box = q => document.querySelector(q)?.getBoundingClientRect(), h = document.querySelector('h1'), words = document.createRange(), a = box('.doc-h .button');
        words.selectNodeContents(h);
        return {
          over: D.scrollWidth - D.clientWidth, title: Math.round(box('h1').height / parseFloat(getComputedStyle(h).lineHeight)), spill: Math.round(words.getBoundingClientRect().right - box('h1').right),
          button: a && {top: Math.round(a.top), bottom: Math.round(a.bottom), left: Math.round(a.left), width: Math.round(a.width), height: Math.round(a.height), line: getComputedStyle(document.querySelector('.doc-h .button')).textDecorationLine},
          answer: Math.round((box('.doc-note') || box('.doc-b')).top),
          // Where everything starts: the headings, the names and the words each on one left edge, and how far the words are from the second column of
          // the home page's sections (half the page, and half of its gap).
          rails: (() => {
            const b = box('.doc'), left = q => [...new Set([...document.querySelectorAll(q)].filter(e => e.getClientRects().length).map(e => Math.round(e.getBoundingClientRect().left)))];
            return {heads: left('.doc-b>section>:is(h2,h3)'), names: left('.doc-b dt'), words: left('.doc-jump,.doc-b>section>p,.doc-b dd,.doc-b>section>:is(ol,.faq-list),.doc-h .lede'), page: Math.round(b.left), half: Math.round(b.left + b.width / 2 + parseFloat(getComputedStyle(document.querySelector('.doc-b')).columnGap)),
              past: [...document.querySelectorAll('.doc-b *')].filter(e => e.getBoundingClientRect().right > b.right + 1).map(e => e.tagName)};
          })(),
          // How far the first line of each heading stands from the first line beside it, or a button's label: a mark of no size, put before the words, stands on
          // their baseline. A button centres what is in it, so there the label is held in a block of its own while it is read.
          level: (() => {
            const on = e => { const m = document.createElement('i'); m.style.cssText = 'display:inline-block;width:0;height:0'; e.prepend(m); const y = m.getBoundingClientRect().bottom; m.remove(); return y; };
            const label = b => { const s = document.createElement('span'); s.append(...b.childNodes); b.append(s); const y = on(s); b.append(...s.childNodes); s.remove(); return y; };
            return [...document.querySelectorAll('.doc-b>section>:is(h2,h3)')].flatMap(h => {
              const n = h.nextElementSibling, by = n.matches('dl') ? [n.querySelector('dt'), n.querySelector('dd')] : n.matches('ol') ? [n.querySelector('li')] : n.matches('p:not(.actions)') ? [n] : n.matches('.actions') ? [n.querySelector('.button')] : [];
              return by.filter(e => e.getBoundingClientRect().left > h.getBoundingClientRect().left + 1 && e.getBoundingClientRect().top < h.getBoundingClientRect().bottom).map(e => Math.abs(on(h) - (e.matches('.button') ? label(e) : on(e))));
            });
          })(),
          jump: (a => a && {top: Math.round(a.top), height: Math.round(a.height)})(box('.doc-b a[href="#best-fit"]')),
          // The date beside it ends where the answer's card does, unless it has gone to a line of its own.
          date: (d => d && {beside: d.top < box('.doc-b a[href="#best-fit"]').bottom - 9, short: Math.round(box('.doc-note').right - d.right)})(box('.doc-b a[href="#best-fit"] + span')),
          // Where each part of the first screen ends, or begins, and the height of each link down the page, in the keyboard's order: one in a closed answer is not in it.
          at: (([card, jump, date, facts]) => card && facts && {card: Math.round(card.bottom), jump: Math.round(jump.bottom), date: Math.round(date.bottom), facts: Math.round(facts.top)})(['.doc-note', '.doc-b a[href="#best-fit"]', '.doc-b a[href="#best-fit"] + span', '.facts'].map(box)),
          // Each part is as wide as the column it stands in: the rules over them end where the answer's card does.
          short: [...document.querySelectorAll('.facts,.doc-b>section,.doc-b>section>dl')].map(e => Math.round(box('.doc-note')?.right - e.getBoundingClientRect().right)),
          links: [...document.querySelectorAll('.doc a,.doc summary')].filter(a => a.matches('summary') || !a.closest('details:not([open])')).map(a => Math.round(a.getClientRects()[0].top)),
          // A long name in code breaks inside its column: no line of it, its padding included, passes the column's edge.
          code: [...document.querySelectorAll('.doc-b code')].map(c => ({text: c.textContent, lines: new Set([...c.getClientRects()].map(l => Math.round(l.top))).size, past: Math.round(Math.max(...[...c.getClientRects()].map(l => l.right)) - c.closest('dd,p,li').getBoundingClientRect().right)})),
          styled: [...document.styleSheets].every(s => s.cssRules.length), background: getComputedStyle(document.body).backgroundColor,
        };
      });
      await p.screenshot({path: join(OUT, name + '.png')});
      await p.screenshot({path: join(OUT, name + '-full.png'), fullPage: true});
      // Halfway down a part with a list of names, its heading has stopped under the bar.
      if (width >= 1000) {
        got.stuck = await p.evaluate(() => {
          document.documentElement.style.scrollBehavior = 'auto';
          const h = document.querySelector('.doc-b h2:has(+.doc-qa)'), d = h.nextElementSibling.getBoundingClientRect();
          scrollTo(0, scrollY + d.top + d.height / 2 - innerHeight / 2);
          const r = h.getBoundingClientRect();
          const clear = Math.round(r.top - document.querySelector('.top').getBoundingClientRect().bottom), bottom = Math.round(r.bottom), met = [];
          // Read from top to bottom, no heading runs into another, and none leaves its own part.
          const parts = [...document.querySelectorAll('.doc-b>section')].map(s => [s, s.querySelector(':scope>:is(h2,h3)')]), high = document.documentElement.scrollHeight;
          for (let y = 0; y < high; y += innerHeight / 3) {
            scrollTo(0, y);
            const at = parts.map(([s, h]) => [s.getBoundingClientRect(), h.getBoundingClientRect(), h.textContent]);
            at.forEach(([s, h, words], i) => { if (h.top < s.top || h.bottom > s.bottom + 1 || at.some(([, o], n) => n > i && o.top < h.bottom && o.bottom > h.top)) met.push(`${words} at ${Math.round(y)}`); });
          }
          return {clear, bottom, met};
        });
        await p.evaluate(() => { const d = document.querySelector('.doc-b h2+.doc-qa').getBoundingClientRect(); scrollTo(0, scrollY + d.top + d.height / 2 - innerHeight / 2); });
        await p.screenshot({path: join(OUT, name + '-stuck.png')});
      }
      measured.push({name, ...got});
      assert.ok(got.styled, 'a stylesheet is missing');
      assert.ok(got.over <= 0, `${got.over}px wider than the window`);
      assert.ok(got.spill <= 2, `the title leaves its column by ${got.spill}px`);
      assert.ok(got.title <= 2, `the title takes ${got.title} lines`);
      const {heads, names, words, page: edge, half, past} = got.rails;
      assert.deepEqual([heads.length, names.length, words.length], [1, 1, 1], `more than one left edge: headings ${heads}, names ${names}, words ${words}`);
      assert.equal(heads[0], edge, 'the headings are off the page\'s edge');
      assert.deepEqual(past, [], 'something passes the page\'s right edge');
      if (width >= 1000) assert.ok(edge < names[0] && names[0] < words[0] && Math.abs(words[0] - half) <= 1, `the words start at ${words[0]}, the home page\'s second column at ${half}`);
      else assert.equal(names[0], edge, 'the names are off the page\'s edge');
      if (width < 600) assert.equal(words[0], edge, 'the words are off the page\'s edge');
      assert.ok(got.level.every(d => d <= 1), `a heading stands ${got.level.map(d => d.toFixed(1))}px off the line beside it`);
      if (width >= 1000) assert.ok(got.stuck.clear >= 0 && got.stuck.bottom < height, `halfway down its part the heading is ${got.stuck.clear}px under the bar and ends at ${got.stuck.bottom}`);
      if (width >= 1000) assert.deepEqual(got.stuck.met, [], 'a heading runs into another, or out of its part');
      if (longest) {
        assert.ok(got.button.top > 0 && got.button.bottom <= height, `the install is at ${got.button.top} to ${got.button.bottom}, in a window of ${height}`);
        assert.ok(got.button.height >= 48 && got.button.width < width - 40, `the install is ${got.button.width} by ${got.button.height}`);
        assert.equal(got.button.line, 'none');
        assert.ok(got.jump.height >= 40, `the link to the choice is ${got.jump.height}px high`);
        if (width === 1440) assert.ok(got.jump.top + got.jump.height <= height, `the link to the choice ends at ${got.jump.top + got.jump.height}, in a window of ${height}`);
        assert.ok(!got.date.beside || Math.abs(got.date.short) <= 1, `the date ends ${got.date.short}px short of the card`);
        assert.ok(got.code.length >= least, `${got.code.length} names in code`);
        assert.deepEqual(longest.filter(l => !got.code.some(c => c.text === l)), [], 'a long name in code is not on the page');
        for (const [key, value] of pairs) {
          const at = got.code.findIndex(c => c.text === key);
          assert.equal(got.code[at + 1]?.text, value, `${key} is not followed by ${value}`);
          if (width >= 390) assert.deepEqual([got.code[at].lines, got.code[at + 1].lines], [1, 1], `${key} or ${value} breaks across lines`);
        }
        assert.deepEqual(got.code.filter(c => (/ /.test(c.text) || whole.includes(c.text)) && c.lines > 1), [], 'a command or a file name breaks across lines');
        assert.deepEqual(got.code.filter(c => c.past > 0), [], 'a name in code leaves its column');
        if (width < 600) {
          assert.deepEqual(got.short.filter(n => Math.abs(n) > 1), [], 'a part ends short of the column');
          assert.ok(got.at.facts >= got.at.jump, `the facts are at ${got.at.facts}, above the end of the link at ${got.at.jump}`);
          assert.deepEqual(got.links.filter((top, i) => i && top < got.links[i - 1]), [], 'the keyboard goes back up the page');
          // Fonts are in by now (document.fonts.ready), so this is the window as it is read.
          if (height >= 844) for (const part of ['card', 'jump', 'date']) assert.ok(got.at[part] <= height, `the ${part} ends at ${got.at[part]}, in a window of ${height}`);
        }
      }
    });
    // axe-core is a script of its own, which the page's policy would refuse.
    await check(`${name}: axe`, {viewport: {width, height}, colorScheme, bypassCSP: true}, async p => {
      await p.goto(SITE + path, {waitUntil: 'networkidle'});
      await p.evaluate(AXE);
      const {violations} = await p.evaluate(() => axe.run(document, {resultTypes: ['violations']}));
      assert.deepEqual(violations.map(v => `${v.id} (${v.impact}) at ${v.nodes.slice(0, 3).map(n => n.target.join(' ')).join(', ')}`), []);
    });
    // Each answer opened, by the keyboard, closes the one before it, fits the window, and leaves nothing for axe to find.
    if (questions) await check(`${name}: questions`, {viewport: {width, height}, colorScheme, bypassCSP: true}, async p => {
      await p.goto(SITE + path, {waitUntil: 'networkidle'});
      await p.evaluate(AXE);
      const all = p.locator('.doc-b details.qa');
      assert.equal(await all.count(), questions);
      for (let i = 0; i < questions; i++) {
        await all.nth(i).locator('summary').focus();
        await p.keyboard.press('Enter');
        await p.waitForFunction(i => [...document.querySelectorAll('.doc-b details.qa')].every((d, n) => d.open === (n === i)), i);
        const {over, summary, answer} = await p.evaluate(i => {
          const D = document.documentElement, d = document.querySelectorAll('.doc-b details.qa')[i], high = q => Math.round(d.querySelector(q).getBoundingClientRect().height);
          return {over: D.scrollWidth - D.clientWidth, summary: high('summary'), answer: high('p')};
        }, i);
        assert.ok(over <= 0, `question ${i + 1}: ${over}px wider than the window`);
        assert.ok(summary >= 44 && answer > 0, `question ${i + 1} is ${summary}px high, its answer ${answer}px`);
      }
      const {violations} = await p.evaluate(() => axe.run(document, {resultTypes: ['violations']}));
      assert.deepEqual(violations.map(v => `${v.id} (${v.impact}) at ${v.nodes.slice(0, 3).map(n => n.target.join(' ')).join(', ')}`), []);
      await all.last().scrollIntoViewIfNeeded();
      await p.screenshot({path: join(OUT, `${name}-questions.png`)});
    });
  }
}

// Every page with a heading that stays beside its part. A heading that stops in the names' way was seen only as a page was scrolled: no picture of a
// whole page shows it. So each name is brought to where the heading of its part stops, and the words of the two are compared line by line.
const READ = [...COMPARED.map(c => c.path), '/use-cases/local-first-ai-workspace/', SUPPORT, TERMS, '/privacy/'];
// The names in Terms that two headings once ran over, with a sentence between heading and list: they must be among those that were tried.
const TRIED = ['Verify AI outputs', 'Provider policies and regional restrictions', 'Direct upstream download', 'Independent publishers', 'Microsoft data collection and SmartScreen', 'Non-endorsement'];
// The parts with a name of their own, which a link can lead to, wherever on the part the name stands: a page with none would pass unread.
const LINKED = {...Object.fromEntries(COMPARED.map(c => [c.path, ['best-fit']])), [TERMS]: ['eula', 'quickbooks'], '/privacy/': ['quickbooks']};
async function read() {
  for (const path of READ) for (const width of [390, 834, 1000, 1100, 1280, 1440, 1600, 1920]) await check(`${path} read at ${width}`, {viewport: {width, height: width < 600 ? 844 : 900}}, async p => {
    await p.goto(SITE + path, {waitUntil: 'networkidle'});
    await p.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; return document.fonts.ready; });
    const {met, tried, held, broken} = await p.evaluate(() => {
      const range = document.createRange(), met = [], tried = [], text = e => e.textContent.replace(/\s+/g, ' ').trim();
      const lines = e => { range.selectNodeContents(e); return [...range.getClientRects()].filter(r => r.width > 1 && r.height > 1); };
      let held = 0;
      for (const h of document.querySelectorAll('.doc-b h2')) {
        // The privacy policy's parts are not in a <section> each: there a part is what follows its heading, as far as the next.
        const part = [], names = [], stop = parseFloat(getComputedStyle(h).top) || document.querySelector('.top').getBoundingClientRect().bottom;
        for (let n = h.nextElementSibling; n && !n.matches('h2'); n = n.nextElementSibling) part.push(...(n.matches('dl') ? n.children : [n]));
        for (const n of part) if (n.matches('dt')) names.push(n);
        for (const dt of names) for (const by of [-12, 0, 12]) {
          scrollTo(0, 0);
          scrollTo(0, dt.getBoundingClientRect().top - stop + by);
          if (h.closest('section') && Math.abs(h.getBoundingClientRect().top - stop) < 1) held++;
          const head = lines(h);
          for (const e of part) for (const l of lines(e)) for (const o of head) {
            const w = Math.min(l.right, o.right) - Math.max(l.left, o.left), v = Math.min(l.bottom, o.bottom) - Math.max(l.top, o.top);
            if (w > 1 && v > 1) met.push(`"${text(h)}" over "${text(e).slice(0, 40)}" by ${Math.round(w)} by ${Math.round(v)} at ${Math.round(scrollY)}`);
          }
          if (!by) tried.push(text(dt));
        }
      }
      // A hyphen at the end of a line that is not the last.
      const broken = [...document.querySelectorAll('h1,.doc-b :is(h2,h3,dt)')].filter(e => {
        const walk = document.createTreeWalker(e, NodeFilter.SHOW_TEXT), top = (n, i) => { range.setStart(n, i); range.setEnd(n, i + 1); return range.getBoundingClientRect().top; };
        for (let n; (n = walk.nextNode());) for (const m of n.data.matchAll(/\w-(?=\w)/g)) if (top(n, m.index + 2) > top(n, m.index) + 4) return true;
        return false;
      }).map(text);
      return {met: [...new Set(met)], tried, held, broken};
    });
    assert.deepEqual(met, [], 'a heading runs over the words that pass it');
    assert.deepEqual(broken, [], 'a name or a heading breaks at its hyphen');
    assert.ok(tried.length, 'no list of names was tried');
    if (path === TERMS) assert.deepEqual(TRIED.filter(t => !tried.includes(t)), [], 'not every name was tried');
    if (width >= 1000 && path !== '/privacy/') assert.ok(held, 'no heading had stopped where its names pass it');
    // A link to a part, from the top, from the last of that part (where a heading that stays has gone down with it) and from the end: each way its
    // hairline has just gone under the bar, and its heading is on the line of the first name or sentence beside it.
    const ids = await p.evaluate(() => [...document.querySelectorAll('.doc-b :is(section,h2)[id]:not(#direct-answer)')].map(e => e.id));
    assert.deepEqual(ids, LINKED[path] || [], 'the parts that can be linked to');
    for (const id of ids) for (const from of ['the top', 'its last lines', 'the end']) {
      const {bar, part, top, off} = await p.evaluate(async ([id, from]) => {
        const on = e => { const m = document.createElement('i'); m.style.cssText = 'display:inline-block;width:0;height:0'; e.prepend(m); const y = m.getBoundingClientRect().bottom; m.remove(); return y; };
        const t = document.getElementById(id), h = t.matches('h2') ? t : t.querySelector('h2'), n = h.nextElementSibling, by = n.querySelector('dt') || n, frames = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        history.replaceState(null, '', location.pathname);
        scrollTo(0, from === 'the top' ? 0 : from === 'the end' ? document.documentElement.scrollHeight : scrollY + (t.matches('h2') ? n : t).getBoundingClientRect().bottom - 200);
        await frames(); location.hash = id; await frames();
        const a = by.getBoundingClientRect(), b = h.getBoundingClientRect();
        return {bar: document.querySelector('.top').getBoundingClientRect().bottom, part: h.closest('section')?.getBoundingClientRect().top, top: b.top, off: a.left > b.left + 1 && a.top < b.bottom ? Math.abs(on(h) - on(by)) : 0};
      }, [id, from]);
      assert.ok(top >= bar && top < bar + 80, `#${id} from ${from}: its heading lands at ${top}, the bar ends at ${bar}`);
      assert.ok(off <= 1, `#${id} from ${from}: its heading lands ${off.toFixed(1)}px off the line beside it`);
      if (part !== undefined) assert.ok(part < bar && part > bar - 3, `#${id} from ${from}: its hairline lands at ${part}, the bar ends at ${bar}`);
    }
  });
}

const PLACES = ['.doc-h .button', '.doc-b a[data-track]'];
const BUTTONS = COMPARED.flatMap(({path, buttons}) => buttons.map((target, i) => [path, target, PLACES[i]]));
const PHONES = {
  iphone: {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1'},
  android: {viewport: {width: 412, height: 915}, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36'},
};
async function act() {
  for (const [size, width, height] of SIZES.filter(([size]) => ['desktop', 'phone'].includes(size))) for (const [path, target, q] of BUTTONS)
    await check(`${target} on a ${size}`, {viewport: {width, height}}, async (p, events) => {
      await p.goto(SITE + path, {waitUntil: 'networkidle'});
      assert.deepEqual(events.filter(e => e.event === 'pageview').map(e => e.path), [path]);
      // Held on the page first, so the count is read before the page is left.
      await p.evaluate(() => document.addEventListener('click', e => e.preventDefault(), {once: true}));
      await p.click(q);
      await p.waitForTimeout(300);
      assert.deepEqual(events.filter(e => e.event === 'click').map(e => [e.target, e.path]), [[target, path]]);
      await p.click(q);
      await p.waitForURL(SITE + '/#download');
      await p.waitForFunction(() => { const r = document.querySelector('#download').getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0; });
      // What it offers there is what the page says it runs on: macOS, and Linux with its six packages.
      assert.ok(await p.locator('#download .os[data-os=mac]').isVisible());
      await p.click('#linux-packages > summary');
      assert.equal(await p.locator('#linux-packages .pkg-file:visible').count(), 6);
    });
  // A phone lands on the same downloads as every other device, with neither file filled: Pill runs on neither (src/landing/js/dl.js).
  for (const [device, set] of Object.entries(PHONES)) for (const [path, target, q] of BUTTONS)
    await check(`${target} on ${device}`, set, async (p, events) => {
      await p.goto(SITE + path, {waitUntil: 'networkidle'});
      await p.tap(q);
      await p.waitForURL(SITE + '/#download');
      await p.waitForFunction(() => { const r = document.querySelector('#download .os[data-os=mac]').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; });
      for (const q of ['.os[data-os=mac]', '#linux-packages > summary', '.dl-store[href^="/dl/ios"]', '.dl-store[href^="/dl/android"]']) assert.ok(await p.locator(`#download ${q}`).isVisible(), q);
      assert.equal(await p.locator('#download .os.dose').count(), 0, 'a download is filled in on a phone');
      assert.deepEqual(events.filter(e => e.event === 'click').map(e => [e.target, e.path]), [[target, path]]);
      await p.screenshot({path: join(OUT, `${target.replace(':', '-')}-${device}.png`)});
    });
  for (const {path, name, first, early} of COMPARED) for (const [size, width, height] of SIZES.filter(([size]) => ['desktop', 'laptop', 'tablet', 'phone'].includes(size)))
    await check(`${name}: the link under the answer on a ${size}`, {viewport: {width, height}}, async (p, events) => {
      await p.goto(SITE + path, {waitUntil: 'networkidle'});
      await p.focus('.doc-b a[href="#best-fit"]');
      await p.keyboard.press('Enter');
      await p.waitForURL(SITE + path + '#best-fit');
      await p.waitForFunction(() => { const r = document.querySelector('#best-fit>h2').getBoundingClientRect(); return r.top > 0 && r.top < innerHeight / 2; });
      const [bar, top] = await p.evaluate(() => [document.querySelector('.top').getBoundingClientRect().bottom, document.querySelector('#best-fit>h2').getBoundingClientRect().top]);
      assert.ok(top >= bar, `the heading is at ${top}, under a bar that ends at ${bar}`);
      if (first) {
        const end = await p.evaluate(() => Math.round(document.querySelector('#best-fit>dl>dd:last-child').getBoundingClientRect().bottom));
        assert.ok(end <= height, `the last choice ends at ${end}, in a window of ${height}`);
        if (early) {
          const button = await p.evaluate(() => { const r = document.querySelector('.doc-b a[data-track]').getBoundingClientRect(); return {top: Math.round(r.top), bottom: Math.round(r.bottom)}; });
          assert.ok(button.top > end && button.bottom <= height, `the install is at ${button.top} to ${button.bottom}, under a choice that ends at ${end}, in a window of ${height}`);
          // The keyboard comes to it next: no choice has a link of its own.
          await p.keyboard.press('Tab');
          assert.ok(await p.evaluate(() => document.activeElement.matches('.doc-b a[data-track]')), 'Tab does not lead from the choice to the install');
        }
      }
      await p.screenshot({path: join(OUT, `${name}-${size}-best-fit.png`)});
    });
  for (const {path, name, opens} of COMPARED.filter(c => c.opens)) for (const [size, width, height] of SIZES.filter(([size]) => ['desktop', 'phone'].includes(size)))
    await check(`${name}: each question counted as it opens on a ${size}`, {viewport: {width, height}}, async (p, events) => {
      await p.goto(SITE + path, {waitUntil: 'networkidle'});
      const all = p.locator('.doc-b details.qa > summary');
      // Down the list, each closing the one before it, then the last closed by hand.
      for (let i = 0; i < opens.length; i++) await all.nth(i).click();
      await all.last().click();
      await p.waitForFunction(() => !document.querySelector('.doc-b details.qa[open]'));
      await p.waitForTimeout(300);
      assert.deepEqual(events.filter(e => e.event === 'click').map(e => [e.target, e.path]), opens.map(o => [o, path]));
    });
  for (const {path, h1} of COMPARED.filter(c => !c.unlinked)) await check(`Support leads to ${path}`, {viewport: {width: 1440, height: 900}}, async p => {
    await p.goto(SITE + SUPPORT, {waitUntil: 'networkidle'});
    await p.click(`.doc-b a[href="${path}"]`);
    await p.waitForURL('**' + path);
    assert.equal(await p.textContent('h1'), h1);
  });
}

const PARTS = {look, read, act};
for (const p of parts) { if (!PARTS[p]) { console.error(`no part ${p}: look, read, act`); process.exit(2); } await PARTS[p](); await all(); }
await browser.close();
writeFileSync(join(OUT, 'measured.json'), JSON.stringify(measured, null, 1) + '\n');
console.log(`compare (${parts.join(', ')}): ${passed} passed, ${failures.length} failed; pictures in ${OUT}`);
process.exit(failures.length ? 1 : 0);
