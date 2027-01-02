// Browser test of /integrations/ and the pages under it, served from public/ with the policy of its _headers.
//   act    the directory's search, categories and marks, with and without script, by keyboard and on a phone; one integration's page
//   bar    the shared bar at the widths where its links and its buttons come closest: a tap on each lands on it
//   sweep  every page at six widths: its title on two lines (three on a phone), nothing wider than the window, no error
//   look   sixteen pages, light and dark, at three widths: axe-core, and a picture of each in OUT
// Run in a disposable sandbox or CI VM (it downloads a browser), not on a workstation:
//   npm i --no-save --prefix /tmp/e2e playwright@1.66.1 axe-core@4.14.1 && /tmp/e2e/node_modules/.bin/playwright install chromium
//   NODE_MODULES=/tmp/e2e/node_modules OUT=/tmp/integrations node ops/tests/e2e/integrations.mjs [act] [bar] [sweep] [look]
// The parts share nothing, so they can run side by side, each in a process of its own.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {existsSync, mkdirSync, readFileSync, readdirSync, statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, extname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..'), pub = join(root, 'public');
const require = createRequire(join(resolve(process.env.NODE_MODULES || join(root, 'node_modules')), 'x.js'));
const {chromium} = require('playwright'), AXE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const OUT = resolve(process.env.OUT || join(tmpdir(), 'pill-integrations'));
mkdirSync(OUT, {recursive: true});
const parts = process.argv.slice(2).length ? process.argv.slice(2) : ['act', 'bar', 'sweep', 'look'];
// What each integration's page and the search say you could ask, by its name in the address.
const PROMPTS = Object.fromEntries(JSON.parse(readFileSync(join(pub, 'assets/integrations.json'), 'utf8')).map(e => [e.s, e.p]));
const COUNT = JSON.parse(readFileSync(join(root, 'src/landing/data/integrations-manifest.json'), 'utf8')).count;

const TYPES = {'.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json'};
const CSP = /^\s*Content-Security-Policy:\s*(.*)$/m.exec(readFileSync(join(pub, '_headers'), 'utf8'))[1];
const server = createServer((q, r) => {
  let p = join(pub, decodeURIComponent(new URL(q.url, 'http://x').pathname)), code = 200;
  if (p.startsWith(pub) && existsSync(p) && statSync(p).isDirectory()) p = join(p, 'index.html');
  if (!p.startsWith(pub) || !existsSync(p)) { p = join(pub, '404.html'); code = 404; }
  r.writeHead(code, {'content-type': TYPES[extname(p)] || 'application/octet-stream', 'content-security-policy': CSP});
  r.end(readFileSync(p));
});
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
const SITE = `http://127.0.0.1:${server.address().port}`, HUB = SITE + '/integrations/';
const browser = await chromium.launch();
const failures = [];
let passed = 0;
const fail = say => { failures.push(say); console.log('FAIL ' + say); };
// Twelve checks have a page open at once, and the rest wait their turn. With all of them open, the pages whose requests are answered by a test
// loaded last: after 25 of the 30 seconds a page is given, on four cores shared with the sweep, and not in time on a slower machine.
let free = 12;
const waiting = [];
const check = async (name, options, run) => {
  if (free) free--; else await new Promise(go => waiting.push(go));
  const context = await browser.newContext({viewport: {width: 1440, height: 900}, reducedMotion: 'reduce', ...options}), page = await context.newPage();
  page.on('pageerror', e => fail(`${name}: ${e}`));
  try { await run(page); passed++; } catch (e) { fail(`${name}: ${String(e.message).split('\n').slice(0, 5).join(' / ')}`); }
  await context.close();
  const next = waiting.shift(); if (next) next(); else free++;
};
const shot = (page, name, more) => page.screenshot({path: join(OUT, name + '.png'), ...more});

async function act() {
  const found = page => page.$$eval('.ig-found .ig b', all => all.map(e => e.textContent));
  const groups = page => page.locator('.ig-cat:visible').count();
  // The prompts are asked for as the search is first used. A check waits for them to have come, or failed to, and never for a time:
  // a busy machine is slower than any that would be picked.
  const settled = page => { const mine = r => r.url().includes('/integrations.json'); return Promise.race([page.waitForEvent('requestfinished', mine), page.waitForEvent('requestfailed', mine)]).then(() => page.waitForTimeout(100)); };
  const asked = new WeakSet();
  const search = async (page, q) => {
    const first = !asked.has(page) && settled(page);
    asked.add(page);
    await page.fill('#ig-q', q);
    await first;
    await page.waitForFunction(() => { const says = document.querySelector('#ig-n').textContent; return says && says !== 'Searching…'; });
  };
  // Every result in the window has its mark drawn: one that is not has no size.
  const blank = page => page.$$eval('.ig-found .ig use', all => all.filter(u => { const r = u.closest('.ig').getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0 && !u.getBoundingClientRect().width; }).length);
  const drawn = async page => { for (let i = 0; i < 40 && await blank(page); i++) await page.waitForTimeout(100); assert.equal(await blank(page), 0, 'a result has no mark'); };
  await Promise.all([
    check('the marks stay drawn while a search is typed', {}, async p => {
      await p.goto(HUB, {waitUntil: 'networkidle'});
      await search(p, 'invoic');
      await drawn(p);
      // From here the same results only narrow: none may lose its mark, even for a frame.
      for (const c of 'es') {
        await p.keyboard.type(c);
        assert.equal(await p.evaluate(() => new Promise(ok => requestAnimationFrame(() => ok([...document.querySelectorAll('.ig-found .ig use')].slice(0, 5).filter(u => !u.getBoundingClientRect().width).length)))), 0, `a mark went at "${c}"`);
      }
    }),
    check('without script: every integration is a link, a category goes to its place, and nothing is offered that does nothing', {javaScriptEnabled: false}, async p => {
      await p.goto(HUB);
      assert.equal(await p.locator('.ig-cat .ig').count(), COUNT);
      assert.equal(await p.locator('.ig-find').isVisible(), false);
      assert.equal(await p.locator('.ig-cats a[href="#all"]').isVisible(), false);
      await p.click('.ig-cats a[href="#security-privacy"]');
      assert.ok(p.url().endsWith('#security-privacy'));
      const top = (await p.locator('#security-privacy').boundingBox()).y;
      assert.ok(top >= 0 && top < 300, `the category is at ${top}`);
      // The answer is part of the page as it is sent.
      assert.ok(await p.locator('#mcp').isVisible());
      await p.click('#mcp a[href="/integrations/slack/"]');
      assert.ok(p.url().endsWith('/integrations/slack/'));
    }),
    check('a name comes first, by either of its names', {}, async p => {
      await p.goto(HUB);
      for (const [q, want] of [['outlook', /^Microsoft 365$/], ['gmail', /^(?:Email|Google Workspace)$/], ['kubectl', /^Kubernetes$/], ['terraform', /^OpenTofu$/], ['whatsapp', /^WhatsApp$/], ['obsidian', /^Local Notes$/], ['git', /^Git/], ['github', /^GitHub$/], ['ffmpeg', /^Audio & Video Converter$/], ['notion', /^Notion$/], ['aws', /^AWS$/], ['stripe', /^Stripe$/], ['ga4', /^Google Analytics$/], ['webmaster tools', /^Google Search Console$/], ['hris', /^BambooHR$/], ['jira', /^Jira$/], ['confluence', /^Confluence$/], ['atlassian', /^(?:Confluence|Jira|Trello)$/], ['office 365', /^Microsoft 365$/], ['sharepoint', /^Microsoft 365$/], ['whiteboard', /^Miro$/], ['video calls', /^Zoom$/], ['appointment booking', /^Calendly$/], ['graphic design', /^Canva$/]]) {
        await search(p, q);
        const names = await found(p);
        assert.match(names[0] || '', want, `${q}: ${names.slice(0, 4)}`);
      }
    }),
    check('Outlook is Microsoft 365 first, then the mailbox alone; without the prompts, Microsoft 365', {}, async p => {
      let up = true;
      await p.route('**/integrations.json*', r => up ? r.continue() : r.abort());
      await p.goto(HUB);
      for (const q of ['outlook', 'Outlook', 'outl']) { await search(p, q); assert.deepEqual((await found(p)).slice(0, 2), ['Microsoft 365', 'Email'], q); }
      await search(p, 'gmail');
      assert.equal((await found(p))[0], 'Email');
      up = false;
      asked.delete(p);
      await p.goto(HUB);
      await search(p, 'outlook');
      await p.waitForSelector('.ig-part:not([hidden])');
      assert.deepEqual(await found(p), ['Microsoft 365']);
    }),
    check('a job finds the tools for it, in view, each with the prompt that answers it', {}, async p => {
      await p.goto(HUB);
      await search(p, 'overdue invoices');
      const names = await found(p);
      assert.ok(names.length > 0 && names.length < 40, names.join());
      assert.ok(await p.locator('.ig-ask').count() > 0);
      assert.equal(await groups(p), 0);
      const y = (await p.locator('.ig-found .ig').first().boundingBox()).y;
      assert.ok(y > 90 && y < 500, `the first result is at ${y}`);
      // The mark that speaks is the best answer.
      assert.equal(await p.getAttribute('.ig-found .ig', 'href'), `/integrations/${await p.getAttribute('.ig-wall .lit', 'data-s')}/`);
      await shot(p, 'search');
    }),
    check('nothing found says so and has a way back; one the hub holds back is not found', {}, async p => {
      await p.goto(HUB);
      await search(p, 'zzqx');
      assert.match(await p.textContent('#ig-n'), /Nothing built in for “zzqx”/);
      await shot(p, 'nothing');
      await p.click('.ig-none .ig-clear');
      assert.equal(await groups(p), 8);
      for (const [q, held] of [['netlify', 'Netlify'], ['microsoft sentinel', 'Microsoft Sentinel']]) {
        await search(p, q);
        assert.ok(!(await found(p)).includes(held), held);
      }
    }),
    check('a category shows itself alone, narrows a search, and is in the address', {}, async p => {
      await p.goto(HUB);
      await p.click('.ig-cats a[data-c="software-cloud"]');
      assert.equal(await groups(p), 1);
      assert.ok(p.url().endsWith('#software-cloud'));
      assert.equal(await p.getAttribute('.ig-cats a[data-c="software-cloud"]', 'aria-current'), 'true');
      await shot(p, 'category');
      await search(p, 'logs');
      assert.match(await p.textContent('#ig-n'), /in Software & cloud/);
      await p.fill('#ig-q', '');
      await p.click('.ig-cats a[data-c=""]');
      assert.equal(await groups(p), 8);
      assert.ok(!p.url().includes('#'));
    }),
    check('Enter goes to the first result, and again opens it', {}, async p => {
      await p.goto(HUB);
      await search(p, 'linear');
      await p.press('#ig-q', 'Enter');
      await p.keyboard.press('Enter');
      await p.waitForURL('**/integrations/linear/');
    }),
    check('?q= searches on arrival', {}, async p => {
      await p.goto(HUB + '?q=calendar');
      await p.waitForSelector('.ig-found .ig');
      assert.ok((await found(p)).some(n => /Calendar/.test(n)));
    }),
    check('a mark under the pointer says what to ask', {}, async p => {
      await p.goto(HUB);
      const came = settled(p);
      await p.hover('.ig-wall a[data-s="figma"]');
      await came;
      await p.hover('.ig-wall a[data-s="stripe"]');
      assert.equal(await p.textContent('.ig-say b'), 'Stripe');
      assert.equal(await p.textContent('.ig-say p'), PROMPTS.stripe[0]);
    }),
    ...[[1101, 900], [1280, 900], [1301, 900], [1440, 900], [1920, 1080], [1101, 700], [1280, 633], [1280, 720], [1366, 650], [1366, 768], [1440, 789], [1536, 730], [1600, 860], [1920, 945]].map(([width, height]) => check(`at ${width}x${height} going from mark to mark moves nothing, and the marks are 20 by 12`, {viewport: {width, height}}, async p => {
      await p.goto(HUB);
      const came = settled(p);
      await p.hover('.ig-wall a[data-s="figma"]');
      await came;
      const heights = await p.$$eval('.ig-wall a', all => [...new Set(all.map(a => { a.dispatchEvent(new PointerEvent('pointerover', {bubbles: true, pointerType: 'mouse'})); return document.querySelector('.ig-say').offsetHeight; }))]);
      assert.equal(heights.length, 1, `the panel is ${heights} tall`);
      const [cols, rows] = await p.$$eval('.ig-wall a', all => ['x', 'y'].map(k => new Set(all.map(a => Math.round(a.offsetParent ? (k === 'x' ? a.offsetLeft : a.offsetTop) : -1))).size));
      assert.deepEqual([cols, rows, cols * rows], [20, Math.ceil(COUNT / 20), COUNT]);
    })),
    check('without the prompts, names still answer, nothing is said to be missing, and a second try finds it', {}, async p => {
      let up = false;
      await p.route('**/integrations.json*', r => up ? r.continue() : r.abort());
      await p.goto(HUB);
      await search(p, 'slack');
      assert.equal((await found(p))[0], 'Slack');
      // A word only Email's other names have, which come with the prompts.
      await search(p, 'hotmail');
      assert.match(await p.textContent('#ig-n'), /No name or summary has “hotmail”/);
      assert.ok(await p.locator('.ig-part').isVisible());
      assert.equal(await p.locator('.ig-none p').isVisible(), false);
      await shot(p, 'part');
      up = true;
      await p.click('.ig-again');
      await p.waitForSelector('.ig-found .ig');
      assert.equal((await found(p))[0], 'Email');
    }),
    check('without the prompts, a search that finds something still says it is partial, and a second try completes it', {viewport: {width: 390, height: 844}}, async p => {
      let up = false;
      await p.route('**/integrations.json*', r => up ? r.continue() : r.abort());
      await p.goto(HUB);
      await search(p, 'Gmail');
      await p.waitForSelector('.ig-part:not([hidden])');
      assert.deepEqual(await found(p), ['Google Workspace']);
      assert.equal(await p.locator('.ig-none').isVisible(), false);
      assert.match(await p.textContent('.ig-part p'), /may be more/);
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0);
      await drawn(p);
      await shot(p, 'part-found');
      // The category and what was typed are kept through a try that fails and one that works.
      await p.click('.ig-cats a[data-c="everyday-personal"]');
      await p.click('.ig-again');
      await p.waitForSelector('.ig-part:not([hidden])');
      assert.deepEqual(await found(p), ['Google Workspace']);
      up = true;
      await p.click('.ig-again');
      await p.waitForFunction(() => document.querySelectorAll('.ig-found .ig').length > 1);
      assert.equal((await found(p))[0], 'Email');
      assert.ok((await found(p)).includes('Google Workspace'));
      assert.equal(await p.locator('.ig-part').isVisible(), false);
      assert.equal(await p.inputValue('#ig-q'), 'Gmail');
      assert.equal(await p.getAttribute('.ig-cats [aria-current]', 'data-c'), 'everyday-personal');
    }),
    check('nothing in one category offers the rest, and keeps what was typed', {}, async p => {
      await p.goto(HUB);
      await p.click('.ig-cats a[data-c="projects-tasks"]');
      await search(p, 'stripe');
      assert.match(await p.textContent('#ig-n'), /Nothing in Projects & tasks for “stripe”/);
      assert.match(await p.textContent('.ig-none p'), /\d+ integrations? in other categories\./);
      await shot(p, 'scoped');
      await p.click('.ig-wide');
      assert.equal(await p.inputValue('#ig-q'), 'stripe');
      assert.equal((await found(p))[0], 'Stripe');
      assert.equal(await p.getAttribute('.ig-cats a[data-c=""]', 'aria-current'), 'true');
      assert.ok(!p.url().includes('#'));
    }),
    check('a link to a category, a reload and Back all agree with what is listed', {}, async p => {
      const now = async () => [new URL(p.url()).hash.slice(1), await p.getAttribute('.ig-cats [aria-current]', 'data-c'), await groups(p)];
      await p.goto(HUB + '#security-privacy');
      assert.deepEqual(await now(), ['security-privacy', 'security-privacy', 1]);
      await p.reload();
      assert.deepEqual(await now(), ['security-privacy', 'security-privacy', 1]);
      await p.evaluate(() => { location.hash = 'files-documents'; });
      await p.waitForTimeout(100);
      assert.deepEqual(await now(), ['files-documents', 'files-documents', 1]);
      await p.goBack();
      await p.waitForTimeout(100);
      assert.deepEqual(await now(), ['security-privacy', 'security-privacy', 1]);
      await p.goto(HUB + 'xero/');
      await p.click('.ig-crumb a:last-of-type');
      await p.waitForURL('**/#business-finance');
      assert.deepEqual(await now(), ['business-finance', 'business-finance', 1]);
    }),
    check('on a phone Tab brings each category whole into the row, which fades where it goes on', {viewport: {width: 390, height: 844}}, async p => {
      await p.goto(HUB);
      const row = () => p.$eval('.ig-cats', e => [...e.classList].filter(c => c === 'past' || c === 'end').join());
      assert.equal(await row(), '');
      await p.focus('#ig-q');
      for (let i = 0; i < 9; i++) {
        await p.keyboard.press('Tab');
        await p.waitForTimeout(60);
        const b = await p.evaluate(() => { const r = document.activeElement.getBoundingClientRect(); return [document.activeElement.textContent, r.left, r.right]; });
        assert.ok(b[1] >= 0 && b[2] <= 390, `${b[0]} is at ${b[1]} to ${b[2]}`);
      }
      await p.waitForFunction(() => document.querySelector('.ig-cats').classList.contains('end'));
      assert.equal(await row(), 'past,end');
    }),
    ...[[390, 'software-cloud'], [834, 'web-media-design']].map(([width, c]) => check(`at ${width} one press chooses a category that is half out of sight`, {viewport: {width, height: 844}}, async p => {
      await p.goto(HUB);
      const b = await p.locator(`.ig-cats a[data-c="${c}"]`).boundingBox();
      assert.ok(b.x < width && b.x + b.width > width, `${c} is at ${b.x} to ${b.x + b.width}`);
      await p.mouse.move(b.x + 24, b.y + b.height / 2);
      await p.mouse.down();
      await p.waitForTimeout(120);
      await p.mouse.up();
      assert.equal(await p.getAttribute('.ig-cats [aria-current]', 'data-c'), c);
      assert.equal(await groups(p), 1);
    })),
    // As it loads, with nothing scrolled: the way to Pill, the search and the first of the categories are all in the window.
    ...[[1440, 900], [1440, 789], [1366, 768], [1280, 720], [1101, 720], [1536, 864], [1600, 860], [1920, 945], [834, 1194], [820, 1180], [390, 844]].map(([width, height]) => check(`at ${width}x${height} the search and "All" are on the first screen, and the answer comes after them`, {viewport: {width, height}}, async p => {
      await p.goto(HUB);
      await p.evaluate(() => document.fonts.ready);
      assert.equal(await p.evaluate(() => scrollY), 0);
      const box = async q => { const b = await p.locator(q).boundingBox(); return {...b, end: b.y + b.height}; };
      for (const q of ['.ig-top .button', '#ig-q', '.ig-cats a[data-c=""]']) { const b = await box(q); assert.ok(b.y >= 0 && b.end <= height, `${q} is at ${b.y} to ${b.end}`); }
      const rail = await box('.ig-rail'), answer = await box('#mcp'), list = await box('.ig-lists');
      // Beside the rail on a wide screen, under it on the others; over the list on all.
      assert.ok(width > 1100 ? answer.x > rail.x + rail.width : answer.y >= rail.end, `the answer is at ${answer.x}, ${answer.y}`);
      assert.ok(answer.end < list.y, `the list starts at ${list.y}, the answer ends at ${answer.end}`);
    })),
    // What a browser's own bars leave of the smallest laptops: the whole search is there still.
    ...[[1280, 633], [1366, 650], [1440, 700], [1536, 730], [1101, 700]].map(([width, height]) => check(`at ${width}x${height} the whole search is on the first screen`, {viewport: {width, height}}, async p => {
      await p.goto(HUB);
      await p.evaluate(() => document.fonts.ready);
      const b = await p.locator('#ig-q').boundingBox();
      assert.ok(b.height >= 54 && b.y + b.height <= height, `it ends at ${b.y + b.height}`);
    })),
    check('the answer about them all stands while the whole list does, and makes way for a search or a category', {}, async p => {
      const shown = () => p.locator('#mcp').isVisible();
      await p.goto(HUB);
      assert.ok(await shown());
      await search(p, 'invoice');
      assert.equal(await shown(), false, 'under a search');
      await p.click('.ig-x');
      assert.ok(await shown(), 'after the search is cleared');
      assert.equal(await p.evaluate(() => document.activeElement.id), 'ig-q');
      // Spaces ask for nothing.
      await p.fill('#ig-q', '   ');
      assert.ok(await shown(), 'with only spaces typed');
      await p.fill('#ig-q', '');
      await p.click('.ig-cats a[data-c="software-cloud"]');
      assert.equal(await shown(), false, 'in a category');
      await search(p, 'logs');
      await p.fill('#ig-q', '');
      assert.equal(await shown(), false, 'in a category after its search is cleared');
      await p.click('.ig-cats a[data-c=""]');
      assert.ok(await shown(), 'under All');
      await p.goto(HUB + '?q=calendar');
      assert.equal(await shown(), false, 'on arrival with a search');
      await p.goto(HUB + '#security-privacy');
      assert.equal(await shown(), false, 'on arrival in a category');
      await p.click('.ig-cat:visible .ig');
      await p.waitForURL('**/integrations/*/');
      await p.goBack();
      await p.waitForFunction(() => document.querySelector('.ig-cats [aria-current]')?.dataset.c === 'security-privacy');
      assert.equal(await shown(), false, 'after Back to a category');
      await p.goto(HUB);
      await p.evaluate(() => { location.hash = 'files-documents'; });
      await p.waitForSelector('#mcp', {state: 'hidden'});
      await p.goBack();
      await p.waitForSelector('#mcp', {state: 'visible'});
      assert.equal(await groups(p), 8);
    }),
    ...[[1440, 900], [834, 1194], [390, 844]].map(([width, height]) => check(`at ${width} a link to the answer shows it whole, clear of the bar and the rail, also from a category`, {viewport: {width, height}}, async p => {
      const clear = async from => {
        await p.waitForTimeout(150);
        const [top, end, over] = await p.evaluate(() => { const a = document.querySelector('#mcp').getBoundingClientRect(), under = q => document.querySelector(q).getBoundingClientRect().bottom; return [a.top, a.bottom, Math.max(under('.top'), innerWidth > 1100 ? 0 : under('.ig-rail'))]; });
        assert.ok(top >= over && end <= height, `${from}: it is at ${top} to ${end}, under ${over}`);
      };
      await p.goto(HUB + '#mcp');
      await clear('on arrival');
      await p.click('.ig-cats a[data-c="business-finance"]');
      await p.evaluate(() => { location.hash = 'mcp'; });
      await p.waitForSelector('#mcp', {state: 'visible'});
      await clear('from a category');
      assert.equal(await p.getAttribute('.ig-cats [aria-current]', 'data-c'), '');
    })),
    check('a keyboard goes from the categories to the links of the answer, then to the list', {}, async p => {
      await p.goto(HUB);
      await p.focus('.ig-cats li:last-child a');
      const seen = [];
      for (let i = 0; i < 6; i++) { await p.keyboard.press('Tab'); seen.push(await p.evaluate(() => { const a = document.activeElement; return `${a.closest('#mcp') ? 'answer' : a.closest('.ig-lists') ? 'list' : 'other'} ${a.pathname}`; })); }
      assert.deepEqual(seen, [...['github', 'freecad', 'slack', 'linear', 'notion'].map(s => `answer /integrations/${s}/`), `list ${await p.locator('.ig-cat .ig').first().getAttribute('href')}`]);
    }),
    check('what was typed can be cleared from the field', {viewport: {width: 390, height: 844}}, async p => {
      await p.goto(HUB);
      assert.equal(await p.locator('.ig-x').isVisible(), false);
      await search(p, 'stripe');
      await p.click('.ig-x');
      assert.equal(await p.inputValue('#ig-q'), '');
      assert.equal(await p.evaluate(() => document.activeElement.id), 'ig-q');
      assert.equal(await p.locator('.ig-x').isVisible(), false);
      assert.equal(await groups(p), 8);
    }),
    // The margin, a heading's edge, the edge past a mark and the edge of what is said of a name: the directory and the page of one integration share them.
    ...[[1920, 1080], [1440, 900], [1280, 720], [834, 1194], [390, 844]].map(([width, height]) => check(`at ${width}x${height} the directory and a page stand on the same edges`, {viewport: {width, height}}, async p => {
      const lefts = all => p.evaluate(all => all.map(q => { const e = [...document.querySelectorAll(q)].find(e => e.getClientRects().length); return e ? Math.round(e.getBoundingClientRect().left) : `${q} is not there`; }), all), one = (l, say) => { assert.equal(new Set(l).size, 1, `${say}: ${l}`); return l[0]; };
      const wide = width > 1100, row = width > 699;
      await p.goto(HUB);
      const hub = [one(await lefts(['.ig-top .lede', '.ig-top .button', '.ig-top .facts dt', '#ig-q', '#own-title']), 'the margin'),
        one(await lefts(['.ig-mcp h2', '.ig-cat h2', '.ig-cat h3', '.ig-cat .ig-ic', ...(wide ? ['.ig-wall a', '.ig-say .ig-ic', '.plug'] : [])]), 'the headings'),
        one(await lefts(['.ig-cat .ig b', ...(wide ? ['.ig-say b'] : []), ...(row ? [] : ['.ig-cat .ig-t span'])]), 'the names'),
        ...(row ? await lefts(['.ig-cat .ig-t span']) : [])];
      await p.goto(HUB + 'github/');
      const page = [one(await lefts(['.ig-crumb a', '.ig-ic.big', '.doc-h .lede', '.ig-pill', '.ig-box .button', '.ig-box .facts dt']), 'the margin of a page'),
        one(await lefts(['.doc-b h2', '.doc-steps li', '.doc-asks', '.doc-qa dt', '.doc-b .ig-ic']), 'the headings of a page'),
        one(await lefts(['.doc-steps li span', '.doc-b .ig b', ...(row ? ['.doc-asks li'] : ['.doc-b .ig-t span'])]), 'the lines of a page'),
        ...(row ? [one(await lefts(['.doc-qa dd', '.doc-b .ig-t span']), 'the answers of a page')] : [])];
      // Between 900 and 1100 the page has two columns where the directory has one.
      assert.ok(page.every((x, i) => Math.abs(x - hub[i]) <= 1), `the directory: ${hub}; a page: ${page}`);
    })),
    // The column's own width decides, not the window's: 660 and 680 are one column of page and two of answers, 1240 is the narrowest window where the two-column page has both.
    // One page for every width: resizing one takes far less than loading another.
    check('a question and its answer start on one line, or stand one over the other with room between two, at every width', {}, async p => {
      for (const s of ['github', 'slack', 'apple-notes']) {
        await p.goto(`${HUB}${s}/`);
        await p.evaluate(() => document.fonts.ready);
        for (const width of [390, 640, 660, 680, 699, 834, 1100, 1240, 1280, 1440, 1920]) {
          await p.setViewportSize({width, height: 900});
          const at = `${s} at ${width}`, lists = await p.$$eval('.ig-doc .doc-qa', (all, width) => innerWidth === width && all.map(l => {
            const line = e => { const r = document.createRange(); r.selectNodeContents(e); return r.getClientRects()[0].top; }, box = e => e.getBoundingClientRect();
            return {column: box(l).width, rows: [...l.querySelectorAll('dt')].map(t => { const d = t.nextElementSibling, over = t.previousElementSibling; return {beside: box(d).left >= box(t).right - 1, off: line(d) - line(t), under: box(d).top - box(t).bottom, room: over ? Math.min(box(t).top, box(d).top) - box(over).bottom : null}; })};
          }), width);
          assert.ok(lists.length >= 2, at);
          for (const {column, rows} of lists) for (const r of rows) {
            assert.equal(r.beside, column >= 580, `${at}: a column of ${column}`);
            if (r.beside) assert.ok(Math.abs(r.off) <= 1, `${at}: an answer starts ${r.off}px from its question`);
            else assert.ok(r.under >= 2 && r.under <= 4, `${at}: an answer is ${r.under}px under its question`);
            if (r.room !== null) assert.ok(r.room >= 19, `${at}: ${r.room}px between two`);
          }
        }
      }
    }),
    check('the names of a row stand on one line', {}, async p => {
      await p.goto(HUB);
      const off = await p.$$eval('.ig-cat .ig-list', all => all.flatMap(l => { const tops = [...l.querySelectorAll('.ig')].map(a => [Math.round(a.getBoundingClientRect().top), Math.round(a.querySelector('b').getBoundingClientRect().top)]); return tops.filter(([row, name]) => tops.some(([r, n]) => r === row && n !== name)); }));
      assert.equal(off.length, 0);
    }),
    ...[[1440, 900], [1366, 768], [1280, 720], [390, 844]].map(([width, height]) => check(`at ${width}x${height} what a tool needs is read before the install, and both are on the first screen`, {viewport: {width, height}}, async p => {
      for (const s of ['bamboohr', 'confluence', 'google-analytics', 'google-search-console', 'jira', 'zoom']) {
        await p.goto(`${HUB}${s}/`);
        await p.evaluate(() => document.fonts.ready);
        const [needs, install] = await Promise.all(['.ig-needs', '.ig-box .button'].map(async q => { const b = await p.locator(q).boundingBox(); return [b.y, b.y + b.height]; }));
        assert.ok(needs[1] < install[0] && install[1] <= height, `${s}: ${needs} then ${install}`);
        assert.ok(await p.$$eval('.ig-needs dd', all => all.every(e => e.offsetHeight < 34)), `${s}: a need takes two lines`);
      }
    })),
    check('one platform is said ahead of the install, and Pill before both', {viewport: {width: 390, height: 844}}, async p => {
      for (const [s, says] of [['shopify', 'Works on Linux only'], ['apple-notes', 'Works on macOS only'], ['uber', 'Works on macOS only'], ['github', null]]) {
        await p.goto(`${HUB}${s}/`);
        const y = async q => (await p.locator(q).boundingBox())?.y ?? NaN, install = await y('.ig-box .button');
        assert.ok(await y('.ig-pill') < install, `${s}: Pill is not introduced first`);
        assert.ok(install < 780, `${s}: the install is at ${install}`);
        assert.equal(await p.locator('.ig-only').count(), says ? 1 : 0);
        if (says) { assert.equal(await p.textContent('.ig-only'), says); assert.ok(await y('.ig-only') < install); }
      }
    }),
    check('on a phone the search stays in reach', {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true}, async p => {
      await p.goto(HUB);
      await p.evaluate(() => scrollTo(0, 5000));
      await p.waitForTimeout(200);
      const y = (await p.locator('#ig-q').boundingBox()).y;
      assert.ok(y > 60 && y < 160, `the search is at ${y}`);
      await shot(p, 'phone-list');
      await search(p, 'invoice');
      await shot(p, 'phone-search');
      // From the first screen too, a search brings its results up to the bar.
      await p.goto(HUB);
      await p.tap('#ig-q');
      await p.keyboard.type('invoice');
      await p.waitForFunction(() => document.querySelector('#ig-q').getBoundingClientRect().top < 100);
      assert.ok((await p.locator('.ig-found .ig').first().boundingBox()).y < 420);
    }),
    check('the marks take no focus: the list under them is what a keyboard walks', {}, async p => {
      await p.goto(HUB);
      for (let i = 0; i < 24; i++) {
        await p.keyboard.press('Tab');
        assert.equal(await p.evaluate(() => !!document.activeElement.closest('.ig-map')), false);
      }
    }),
    check('the facts and the way to Pill stay while the text of a page moves', {}, async p => {
      await p.goto(HUB + 'github/');
      await p.evaluate(() => scrollTo(0, 900));
      await p.waitForTimeout(200);
      const y = (await p.locator('.ig-box .facts').boundingBox()).y;
      assert.ok(y > 60 && y < 600, `the facts are at ${y}`);
      await p.click('.ig-box .button');
      await p.waitForURL('**/#download');
    }),
    check('"Integrations" in the bar is the section at home, and the directory elsewhere', {}, async p => {
      await p.goto(HUB + 'slack/');
      await p.click('.top nav a:has-text("Integrations")');
      await p.waitForURL('**/integrations/');
      await p.goto(SITE + '/');
      assert.equal(await p.getAttribute('.top nav a:has-text("Integrations")', 'href'), '#integrations');
      assert.equal(await p.textContent('#integrations a[href="/integrations/"]'), 'Browse every integration');
      assert.equal(await p.textContent('#integrations-title'), `${COUNT} built-in integrations`);
    }),
  ]);
}

async function bar() {
  for (const width of [760, 761, 768, 800, 820, 834, 900, 930, 931, 1024]) for (const path of ['/', '/integrations/', '/privacy/'])
    await check(`the bar of ${path} at ${width}`, {viewport: {width, height: 1024}, hasTouch: true}, async p => {
      await p.goto(SITE + path);
      const phone = width <= 760, github = '.top .github', privacy = '#nav a:last-child';
      assert.equal(await p.locator('#menu').isVisible(), phone);
      if (phone) { await p.tap('#menu'); assert.ok(await p.locator(privacy).isVisible()); await p.tap('#menu'); }
      // What a finger at the middle of each would press.
      const under = q => p.evaluate(q => { const e = document.querySelector(q), r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); }, q);
      const all = [github, ...(phone ? [] : ['#nav a:nth-child(1)', '#nav a:nth-child(2)', '#nav a:nth-child(3)', privacy, '.top .get'])];
      for (const q of all) assert.ok(await under(q), `${q} is under something else`);
      const boxes = await p.$$eval('.top .brand, #nav a, .top .tools > *', all => all.filter(e => e.offsetWidth).map(e => { const r = e.getBoundingClientRect(); return [e.textContent.trim() || e.id || e.className, r.left, r.right]; }).sort((a, b) => a[1] - b[1]));
      boxes.slice(1).forEach((b, i) => assert.ok(b[1] >= boxes[i][2] - .5, `${boxes[i][0]} ends at ${boxes[i][2]}, ${b[0]} starts at ${b[1]}`));
      if (path === '/integrations/') await shot(p, `bar-${width}`, {clip: {x: 0, y: 0, width, height: 110}});
    });
}

async function sweep() {
  const pages = ['', ...readdirSync(join(pub, 'integrations'), {withFileTypes: true}).filter(d => d.isDirectory()).map(d => d.name + '/')];
  await Promise.all([[1920, 1080], [1440, 900], [1120, 800], [768, 1024], [390, 844], [320, 640]].map(async ([width, height]) => {
    const queue = [...pages];
    await Promise.all([0, 1].map(async () => {
      const context = await browser.newContext({viewport: {width, height}, reducedMotion: 'reduce'}), page = await context.newPage();
      let at = '';
      page.on('console', m => m.type() === 'error' && fail(`${at}: ${m.text()}`));
      page.on('pageerror', e => fail(`${at}: ${e}`));
      for (let s; (s = queue.shift()) !== undefined;) {
        at = `/integrations/${s} at ${width}`;
        await page.goto(HUB + s, {waitUntil: 'load'});
        const got = await page.evaluate(async () => {
          await document.fonts.ready;
          const h = document.querySelector('h1'), words = document.createRange(), D = document.documentElement, box = h.getBoundingClientRect(), facts = document.querySelector('.ig-box');
          words.selectNodeContents(h);
          return {lines: Math.round(box.height / parseFloat(getComputedStyle(h).lineHeight)), over: D.scrollWidth - D.clientWidth, spill: words.getBoundingClientRect().right - box.right, facts: facts?.getBoundingClientRect().height ?? 0};
        });
        // The QuickBooks pages' own titles are Intuit's to review: only that nothing is cut is asked of them.
        const hand = s.startsWith('quickbooks');
        if (!hand && got.lines > (width < 400 ? 3 : 2)) fail(`${at}: its title takes ${got.lines} lines`);
        if (got.over > 0) fail(`${at}: ${got.over}px wider than the window`);
        if (got.spill > 2) fail(`${at}: its title leaves its column by ${Math.round(got.spill)}px`);
        if (width > 899 && got.facts > height - 130) fail(`${at}: the facts are ${Math.round(got.facts)}px tall, more than the window shows`);
        passed++;
      }
      await context.close();
    }));
  }));
}

async function look() {
  const queue = [];
  // One of each way to run and sign in, the directory, and the page they are all shaped after.
  for (const s of ['', 'quickbooks/', 'github/', 'stripe/', 'apple-notes/', 'coingecko/', 'agent-browser/', 'shopify/', 'slack/', 'browser-use-cloud/', 'bamboohr/', 'google-search-console/', 'jira/', 'microsoft-365/', 'miro/', 'zoom/'])
    for (const [w, width, height] of [['desktop', 1440, 900], ['tablet', 834, 1194], ['phone', 390, 844]])
      for (const colorScheme of ['light', 'dark']) queue.push({s, w, width, height, colorScheme});
  await Promise.all(Array.from({length: 6}, async () => {
    for (let j; (j = queue.shift());) {
      const name = `${j.s.slice(0, -1) || 'directory'}-${j.w}-${j.colorScheme}`;
      const context = await browser.newContext({viewport: {width: j.width, height: j.height}, colorScheme: j.colorScheme, reducedMotion: 'reduce', bypassCSP: true}), page = await context.newPage();
      await page.goto(HUB + j.s, {waitUntil: 'networkidle'});
      await shot(page, name);
      if (['', 'github/', 'agent-browser/', 'bamboohr/', 'google-search-console/'].includes(j.s)) await page.screenshot({path: join(OUT, name + '-full.jpg'), fullPage: true, type: 'jpeg', quality: 60});
      await page.evaluate(AXE);
      const {violations} = await page.evaluate(() => axe.run(document, {resultTypes: ['violations']}));
      for (const v of violations) fail(`${name}: axe ${v.id} (${v.impact}) at ${v.nodes.slice(0, 3).map(n => n.target.join(' ')).join(', ')}`);
      passed++;
      await context.close();
    }
  }));
}

const PARTS = {act, bar, sweep, look};
for (const p of parts) { if (!PARTS[p]) { console.error(`no part ${p}: act, bar, sweep, look`); process.exit(2); } await PARTS[p](); }
await browser.close();
server.close();
console.log(`integrations (${parts.join(', ')}): ${passed} passed, ${failures.length} failed; pictures in ${OUT}`);
process.exit(failures.length ? 1 : 0);
