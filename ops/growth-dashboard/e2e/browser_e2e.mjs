// Browser end-to-end test for the growth dashboard (headless Chromium via Puppeteer).
// Run in a disposable sandbox or CI VM (it downloads Chromium), not on a workstation:
//   python3 -I -B ops/growth-dashboard/e2e/serve_fixture.py --mode seeded --port 8601 &
//   python3 -I -B ops/growth-dashboard/e2e/serve_fixture.py --mode empty --port 8602 &
//   python3 -I -B ops/growth-dashboard/e2e/serve_fixture.py --mode unsynced --port 8603 &
//   python3 -I -B ops/growth-dashboard/e2e/serve_fixture.py --mode gap --port 8604 &
//   python3 -I -B ops/growth-dashboard/e2e/serve_fixture.py --mode rollover --port 8605 &
//   python3 -I -B ops/growth-dashboard/e2e/serve_fixture.py --mode catchup --port 8606 &
//   python3 -I -B ops/growth-dashboard/e2e/serve_fixture.py --mode across --port 8607 &
//   python3 -I -B ops/growth-dashboard/e2e/serve_fixture.py --mode presync --port 8608 &
//   python3 -I -B ops/growth-dashboard/e2e/serve_fixture.py --mode halfread --port 8609 &
//   python3 -I -B ops/growth-dashboard/e2e/serve_fixture.py --mode closing --port 8610 &
//   python3 -I -B ops/growth-dashboard/e2e/serve_fixture.py --mode unclosed --port 8611 &
//   npm i --no-save puppeteer@26.0.0 && node ops/growth-dashboard/e2e/browser_e2e.mjs
// (pinned: an unpinned install once changed click semantics under the drawer test)
// Env: SEEDED (http://127.0.0.1:8601), EMPTY (http://127.0.0.1:8602),
// UNSYNCED (http://127.0.0.1:8603), GAP (http://127.0.0.1:8604), ROLLOVER (http://127.0.0.1:8605),
// CATCHUP (http://127.0.0.1:8606), ACROSS (http://127.0.0.1:8607), PRESYNC (http://127.0.0.1:8608),
// HALFREAD (http://127.0.0.1:8609), CLOSING (http://127.0.0.1:8610), UNCLOSED (http://127.0.0.1:8611),
// OUT (<os tmpdir>/pill-growth-e2e, so nothing lands in the repo), JOBS (4) browsers at once.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import puppeteer from "puppeteer";

const SEEDED = process.env.SEEDED || "http://127.0.0.1:8601";
const EMPTY = process.env.EMPTY || "http://127.0.0.1:8602";
const UNSYNCED = process.env.UNSYNCED || "http://127.0.0.1:8603";
const GAP = process.env.GAP || "http://127.0.0.1:8604";
const ROLLOVER = process.env.ROLLOVER || "http://127.0.0.1:8605";
const CATCHUP = process.env.CATCHUP || "http://127.0.0.1:8606";
const ACROSS = process.env.ACROSS || "http://127.0.0.1:8607";
const PRESYNC = process.env.PRESYNC || "http://127.0.0.1:8608";
const HALFREAD = process.env.HALFREAD || "http://127.0.0.1:8609";
const CLOSING = process.env.CLOSING || "http://127.0.0.1:8610";
const UNCLOSED = process.env.UNCLOSED || "http://127.0.0.1:8611";
const OUT = path.resolve(process.env.OUT || path.join(os.tmpdir(), "pill-growth-e2e"));
// 1024 and 920 are the narrow two-column band, where cards are tightest. 1280 is a laptop, where the
// header takes its second line.
const VIEWPORTS = [[1440, 900], [1280, 800], [1024, 900], [920, 900], [834, 1194], [700, 900], [390, 844], [340, 844]];
const TABS = ["overview", "downloads", "acquisition", "fleet", "social"];
fs.mkdirSync(OUT, { recursive: true });

let passed = 0, failed = 0;
function check(name, ok, detail) {
  if (ok) { passed++; console.log("ok   " + name); }
  else { failed++; console.log("FAIL " + name + (detail !== undefined ? "  " + JSON.stringify(detail).slice(0, 400) : "")); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const launch = () => puppeteer.launch({ headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
const browser = await launch();
const ctx = browser.defaultBrowserContext();
for (const base of [SEEDED, EMPTY]) {
  await ctx.overridePermissions(base, ["clipboard-read", "clipboard-write", "clipboard-sanitized-write"]);
}
const bcdp = await browser.target().createCDPSession();
const DL = path.join(OUT, "downloads");
fs.mkdirSync(DL, { recursive: true });
await bcdp.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: DL, eventsEnabled: true });

async function open(base, theme, [width, height], query = "", from = browser) {
  const page = await from.newPage();
  const log = { console: [], pageerrors: [], failed: [], external: [], requests: [] };
  page.on("console", (m) => { if (m.type() === "error") log.console.push(m.text()); });
  page.on("pageerror", (e) => log.pageerrors.push(String(e)));
  page.on("requestfailed", (r) => {
    const why = r.failure() && r.failure().errorText;
    if (why === "net::ERR_ABORTED" && /download=1/.test(r.url())) return; // a download hands off
    log.failed.push(r.url() + " " + why);
  });
  page.on("response", (r) => { if (r.status() >= 400) log.failed.push(r.url() + " " + r.status()); });
  page.on("request", (r) => {
    const u = r.url();
    log.requests.push(u);
    if (!u.startsWith(base) && !u.startsWith("data:") && !u.startsWith("about:")) log.external.push(u);
  });
  await page.evaluateOnNewDocument(() => {
    try { localStorage.clear(); } catch (e) { /* none */ }
    window.__alerts = 0;
    window.alert = () => { window.__alerts++; };
  });
  await page.setViewport({ width, height, deviceScaleFactor: 1, isMobile: width < 500, hasTouch: width < 1000 });
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: theme }]);
  await page.goto(base + "/" + query, { waitUntil: "networkidle0" });
  await page.waitForFunction(() => document.getElementById("main").getAttribute("aria-busy") === "false");
  return { page, log };
}

async function overview(page, days) {
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/overview?days=" + days) && r.status() === 200),
    page.click(`[data-days="${days}"]`),
  ]);
  await page.waitForFunction(() => document.getElementById("main").getAttribute("aria-busy") === "false");
}

// Layout and spacing measurements, in CSS pixels, of the place that is open.
async function layout(page) {
  return page.evaluate(() => {
    const px = (v) => parseFloat(v) || 0, cs = (n) => getComputedStyle(n), box = (n) => n.getBoundingClientRect(), shown = (n) => n.getClientRects().length > 0;
    const r1 = (v) => Math.round(v * 10) / 10, spread = (a) => (a.length ? r1(Math.max(...a) - Math.min(...a)) : 0), text = (n) => n.textContent.trim();
    // Where a node's words are drawn, those for screen readers alone left out.
    const textBox = (n) => { const r = document.createRange(), sr = n.querySelector(":scope > .sr"); r.selectNodeContents(n); if (sr) r.setStartAfter(sr); return r.getBoundingClientRect(); };
    const all = (sel) => [...document.querySelectorAll(sel)].filter(shown);
    const main = document.getElementById("main"), barIn = document.querySelector(".bar-in");
    const wrapLeft = box(barIn).left + px(cs(barIn).paddingLeft), wrapRight = box(barIn).right - px(cs(barIn).paddingRight);
    // Things that stand in one row, by their tops.
    const rowsOf = (ns) => Object.values(ns.reduce((by, n) => { (by[Math.round(box(n).top)] ||= []).push(n); return by; }, {}));
    // Header items share a row when their middles fall inside it.
    const toolRows = [];
    all(".brand, .fresh, .tools > *").map((n) => [n, box(n)]).sort((a, b) => a[1].top - b[1].top).forEach(([n, b]) => {
      const mid = b.top + b.height / 2, row = toolRows.find((r) => mid > r.top && mid < r.bottom);
      if (row) { row.n++; row.w += b.width; row.mids.push(mid); row.bottom = Math.max(row.bottom, b.bottom); }
      else toolRows.push({ top: b.top, bottom: b.bottom, n: 1, w: b.width, mids: [mid] });
    });
    const tiles = (id, kids) => rowsOf(all(`#${id} > button`)).map((row) => ({ n: row.length, gap: r1(box(document.getElementById(id)).right - Math.max(...row.map((n) => box(n).right))),
      ...Object.fromEntries(kids.map((k) => [k, spread(row.map((n) => box(n.querySelector(".k-" + k)).top))])) }));
    return {
      mainPad: [px(cs(main).paddingTop), px(cs(main).paddingBottom)], barPad: [px(cs(barIn).paddingTop), px(cs(barIn).paddingBottom)],
      inside: all(".brand, .fresh, .tools > *").every((n) => box(n).left >= wrapLeft - 1 && box(n).right <= wrapRight + 1),
      toolRows: toolRows.map((r) => ({ n: r.n, share: r1(r.w / (wrapRight - wrapLeft)), mids: spread(r.mids) })),
      heads: tiles("heads", ["lbl", "fig", "sub"]), pulse: tiles("pulse", ["lbl", "fig", "sub"]),
      pairs: all(".grid2").map((g) => { const [a, b] = [...g.children].map(box); return { sameRow: Math.abs(a.top - b.top) < 1, dh: r1(Math.abs(a.height - b.height)) }; }),
      insets: spread(all(".card h2").map((h) => box(h).left - box(h.closest(".card")).left)),
      bars: all("ol.bars, ol.funnel").map((ol) => {
        const t = [...ol.querySelectorAll(".track")].map(box);
        return { id: ol.id, l: spread(t.map((b) => b.left)), r: spread(t.map((b) => b.right)), val: spread([...ol.querySelectorAll(".val, .n")].map((v) => textBox(v).right)) };
      }),
      charts: all(".chart svg").map((c) => { const t = [...c.querySelectorAll('text.tick[text-anchor="end"]')].map(box); return t.length ? r1(Math.min(...t.map((b) => b.left)) - box(c.closest(".chart")).left) : null; }),
      facts: all(".facts").map((f) => ({ id: f.id, cols: new Set([...f.children].map((d) => Math.round(box(d).left))).size, n: f.children.length,
        level: rowsOf([...f.children]).every((row) => spread(row.map((d) => box(d.querySelector("dd")).top)) <= 1) })),
      heat: all("#retention thead th").slice(0, 1).map((h) => r1(textBox(h).left - box(document.getElementById("ret-h")).left)),
      tallHeads: all(".tbl th").filter((h) => box(h).height > 36).map((h) => h.closest("table").id + ":" + text(h)).concat(all(".k-lbl").filter((h) => box(h).height > 24).map(text)),
      // Text past its box, or past its card.
      cut: all("main *, .bar *").filter((n) => n.clientWidth > 0 && n.scrollWidth > n.clientWidth + 1 && cs(n).overflowX === "hidden" && text(n) && !n.matches(".sr, .sr *, .tabs button > span")).map((n) => n.className + ": " + text(n).slice(0, 40)),
      spill: all(".card :is(td, th, .stat, dd, .k-val, .val, .n, .conv), .pick-me :is(.k-lbl, .k-val, .k-delta, .k-sub)").filter((n) => !n.matches(".sr, .sr *") && !n.closest(".scroll-x"))
        .filter((n) => { const w = textBox(n), host = n.closest(".card, .pick-me"); return w.width && w.right > box(host).right - Math.min(px(cs(host).paddingRight), 8) + 1; }).map((n) => text(n).slice(0, 40)),
      tabs: all("#tabs button").every((b) => box(b).right <= box(document.getElementById("tabs")).right + 1),
      over: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth,
    };
  });
}

function checkLayout(name, [width], L, tab) {
  check(`${name}: main and the header keep their padding`, L.mainPad[0] >= 12 && L.mainPad[1] >= 40 && L.barPad.every((p) => p >= 10), [L.mainPad, L.barPad]);
  check(`${name}: header stays inside the page, its items level, none left alone`, L.inside && L.toolRows.every((r) => r.mids <= 1.5 && (r.n > 1 || r.share > 0.3)), [L.inside, L.toolRows]);
  check(`${name}: header takes ${width > 1320 ? "one line" : width > 600 ? "two lines" : "at most four lines"}`, L.toolRows.length <= (width > 1320 ? 1 : width > 600 ? 2 : 4), L.toolRows);
  check(`${name}: fits, no text cut or spilled`, L.over <= 0 && !L.cut.length && !L.spill.length && L.tabs, [L.over, L.cut, L.spill, L.tabs]);
  if (width > 900) check(`${name}: paired cards side by side, as tall as each other`, L.pairs.every((p) => p.sameRow && p.dh <= 1), L.pairs);
  check(`${name}: headings start on one line`, L.insets <= 1, L.insets);
  check(`${name}: bars and values line up in each list`, L.bars.every((b) => b.l <= 1 && b.r <= 1 && b.val <= 1), L.bars);
  check(`${name}: figures in a row of facts are level`, L.facts.every((f) => f.level), L.facts);
  check(`${name}: table headings and tiles' names stay on one line`, !L.tallHeads.length, L.tallHeads);
  if (tab === "overview") {
    check(`${name}: tiles fill their rows, their lines level`, L.heads.map((r) => r.n).join() === (width > 900 ? "4" : "2,2") && L.pulse.map((r) => r.n).join() === (width > 600 ? "5" : "2,2,1") &&
      L.heads.concat(L.pulse).every((r) => Math.abs(r.gap) <= 2 && r.lbl <= 1 && r.fig <= 1 && r.sub <= 1), [L.heads, L.pulse]);
    check(`${name}: chart ticks start at the card's text edge`, L.charts.every((c) => c !== null && c >= -1 && c <= 6), L.charts);
  }
  if (tab === "fleet") check(`${name}: retention lines up with its heading, pill.link's facts fill whole rows`, L.heat.every((d) => Math.abs(d) <= 1) && L.facts.every((f) => f.n % f.cols === 0 && f.cols === (width <= 600 ? 2 : 4)), [L.heat, L.facts]);
}

function clean(name, log) {
  check(`${name}: 0 console errors`, log.console.length === 0, log.console);
  check(`${name}: 0 page errors`, log.pageerrors.length === 0, log.pageerrors);
  check(`${name}: 0 failed requests`, log.failed.length === 0, log.failed);
  check(`${name}: 0 external requests`, log.external.length === 0, log.external);
}

// --- every theme x viewport, seeded and empty, every place; Today, Live and All at the narrow sizes ---
async function sizes([label, base, theme, vp, query], from) {
  const name = `${label} ${theme} ${vp[0]}${query ? " " + query : ""}`, period = new URLSearchParams(query).get("days") || "30";
  const { page, log } = await open(base, theme, vp, query, from);
  const m = await page.evaluate(() => ({
    theme: document.documentElement.getAttribute("data-theme"), empty: !document.getElementById("empty").hidden, range: document.getElementById("range").textContent,
    tiles: document.querySelectorAll(".pick-me").length, on: document.querySelectorAll('.pick-me[aria-pressed="true"]').length, fresh: document.getElementById("fresh").textContent,
  }));
  check(`${name}: theme follows the system`, m.theme === theme, m.theme);
  check(`${name}: nine figures, one of them drawn`, m.tiles === 9 && m.on === 1, m);
  check(`${name}: the days counted`, m.range.includes(period === "today" ? "9 Dec UTC" : query.includes("live") ? "–9 Dec UTC" : "–8 Dec UTC"), m.range);
  check(`${name}: empty state ${label === "empty" ? "shown" : "hidden"}`, m.empty === (label === "empty"), m.empty);
  check(`${name}: how fresh it is`, m.fresh === (label === "empty" ? "No store" : "Synced 9 Dec 07:16 UAE"), m.fresh);
  for (const tab of TABS) {
    await page.click(`[data-tab="${tab}"]`);
    const open = await page.evaluate(() => [...document.querySelectorAll("[role=tabpanel]")].filter((p) => !p.hidden).map((p) => p.id).join());
    check(`${name} ${tab}: opens alone`, open === "p-" + tab, open);
    checkLayout(`${name} ${tab}`, vp, await layout(page), tab);
    await page.screenshot({ path: path.join(OUT, `${label}-${query ? query.replace(/\W+/g, "") + "-" : ""}${tab}-${theme}-${vp[0]}.png`), fullPage: true });
  }
  clean(name, log);
  await page.close();
}
{
  const jobs = [["seeded", SEEDED], ["empty", EMPTY]].flatMap(([l, b]) => ["dark", "light"].flatMap((t) => VIEWPORTS.map((vp) => [l, b, t, vp, ""])))
    .concat([[1024, 900], [700, 900], [390, 844], [340, 844]].flatMap((vp) => ["?days=today", "?days=30&live=1", "?days=all"].map((q) => ["seeded", SEEDED, "dark", vp, q])));
  await Promise.all(Array.from({ length: +process.env.JOBS || 4 }, async () => {
    const own = await launch();
    for (let job; (job = jobs.shift());) await sizes(job, own).catch((e) => check(`${job[0]} ${job[2]} ${job[3][0]} ${job[4]} ran to its end`, false, String(e)));
    await own.close();
  }));
}

// Each tile as its figure, what stands beside it and what stands under it.
const tiles = (page) => page.evaluate(() => Object.fromEntries([...document.querySelectorAll(".pick-me")].map((k) => [k.dataset.metric,
  [k.querySelector(".k-val").textContent, k.querySelector(".k-delta").textContent.trim(), [...k.querySelectorAll(".k-sub .parts > span")].map((s) => s.textContent.replace(/^ · /, "")).join(" · ")].join("|")])));

// --- A day no sync has reached is unknown, never 0 --------------------------------------------
{
  const { page, log } = await open(UNSYNCED, "dark", [1440, 900], "?days=today&metric=pageviews");
  const read = () => page.evaluate(() => ({
    fresh: document.getElementById("fresh").textContent, title: document.getElementById("fresh").title, total: document.getElementById("total-a").textContent,
    snapshot: !document.getElementById("snapshot").hidden, unsynced: !document.getElementById("unsynced").hidden, panels: [...document.querySelectorAll("[role=tabpanel]")].filter((p) => !p.hidden).length,
    part: (document.querySelector("#chart-a .line.part") || { getAttribute: () => "" }).getAttribute("points").split(" ").length, tip: (document.querySelector("#chart-a .tip") || {}).textContent,
  }));
  const u = await read(), k = await tiles(page);
  check("not synced today: unknown, not 0", ["visitors", "downloads", "intent"].every((i) => k[i] === "—||Not synced today") && k.installs === "—||Not synced today · 12 confirmed in Dec so far" && k.stars === "28||Not synced today" &&
    k.x_followers === "1,264||Not synced today" && k.app_downloads.startsWith("—|") && u.total === "Today —", [k, u.total]);
  check("not synced today: says so and when it last was", u.fresh === "Not synced today" && u.title.startsWith("Last sync 9 Dec 07:16 UAE"), u);
  check("not synced today: only headlines and the chart", !u.snapshot && u.panels === 1, u);
  check("not synced today: yesterday's part is dashed, today has no point", u.part === 2, u.part);
  await page.evaluate(() => document.querySelector("#chart-a svg").focus());
  check("not synced today: the chart says so", (await read()).tip === "10 Dec not synced—", (await read()).tip);
  await page.screenshot({ path: path.join(OUT, "unsynced-dark-1440.png"), fullPage: true });
  await page.click('[data-tab="fleet"]');
  check("not synced today: the other places say so", (await read()).unsynced && (await read()).panels === 0, await read());
  await overview(page, "7");
  check("other periods: every place is back", (await read()).panels === 1 && !(await read()).unsynced, await read());
  clean("unsynced", log);
  await page.close();
}

// --- interactions on the seeded store ------------------------------------------------------
{
  const { page, log } = await open(SEEDED, "light", [1440, 900]);
  const go = (tab) => page.click(`[data-tab="${tab}"]`);
  // A node's words, its dotted parts put back on one line.
  const txt = (id) => page.evaluate((i) => { const n = document.getElementById(i), p = [...n.querySelectorAll(".parts > span")]; return p.length ? p.map((s) => s.textContent.replace(/^ · /, "")).join(" · ") : n.textContent; }, id);
  const press = async (sel, want) => {
    await Promise.all([page.waitForResponse((r) => r.url().includes(want) && r.status() === 200), page.click(sel)]);
    await page.waitForFunction(() => document.getElementById("main").getAttribute("aria-busy") === "false");
  };
  const chart = async (metric, compare) => { await page.select("#metric", metric); await page.select("#compare", compare); };
  const facts = (id) => page.evaluate((i) => [...document.querySelectorAll(`#${i} > div`)].map((d) => [...d.children].map((n) => { const p = [...n.querySelectorAll(".parts > span")]; return p.length ? p.map((s) => s.textContent.replace(/^ · /, "")).join(" · ") : n.textContent; }).join("|")), id);
  const rows = (id) => page.evaluate((i) => [...document.querySelectorAll(`#${i} tbody tr`)].map((r) => [...r.cells].map((c) => c.textContent).join("|")), id);
  const list = (id) => page.evaluate((i) => [...document.querySelectorAll(`#${i} li`)].map((li) => li.querySelector(".lbl, b").textContent + " " + (li.querySelector(".val, .n") || { textContent: "" }).textContent).join("|"), id);

  for (const days of ["today", "7", "30", "90", "all"]) {
    await overview(page, days);
    const s = await page.evaluate(() => ({ checked: document.querySelector('#period [aria-checked="true"]').dataset.days, url: location.search, range: document.getElementById("range").textContent }));
    check(`period ${days}: selected and loaded`, s.checked === days && s.url.includes("days=" + days), s);
    check(`period ${days}: what a change is against is said once`, days === "all" ? s.range.endsWith("days") : days === "today" ? s.range.endsWith("vs yesterday") : (days === "90" ? /not comparable$/ : /vs \d+/).test(s.range), s.range);
  }
  await overview(page, "30");

  // Each tile draws its own days in the chart, and the address keeps which.
  const drawn = {};
  for (const m of Object.keys(await tiles(page))) {
    await page.click(`[data-metric="${m}"]`);
    drawn[m] = await page.evaluate(() => [document.querySelectorAll('.pick-me[aria-pressed="true"]').length, document.getElementById("metric").value, new URLSearchParams(location.search).get("metric") || "downloads", document.querySelector("#chart-a svg").getAttribute("aria-label")]);
  }
  check("tiles: each opens its metric in the chart", Object.entries(drawn).every(([m, d]) => d[0] === 1 && d[1] === m && d[2] === m), drawn);
  check("tiles: the chart gives the tile's figure", drawn.visitors[3].includes("total 60,") && drawn.downloads[3].includes("total 1,276,") && drawn.app_downloads[3].includes("total 162,") && drawn.intent[3].includes("total 23,"), drawn);
  await page.keyboard.press("2");
  check("keys: 2 opens Downloads & Apps, and the address keeps it", (await page.evaluate(() => location.search)).includes("tab=downloads"));
  await page.focus("#t-downloads");
  await page.keyboard.press("ArrowRight");
  check("keys: arrows walk the tabs", await page.evaluate(() => document.activeElement.id === "t-acquisition" && !document.getElementById("p-acquisition").hidden));
  await go("overview");

  // The days before, set under the window's own; two metrics side by side, read together.
  await chart("downloads", "prior");
  const pr = await page.evaluate(() => [document.querySelectorAll("#chart-a .line.prior").length, document.querySelector("#chart-a .name").textContent, document.getElementById("compare").selectedOptions[0].textContent]);
  check("compare: the days before are a line of their own", pr.join() === "1,prior 30d,vs prior 30d", pr);
  const tip = (s) => page.evaluate((i) => document.querySelector(`#chart-${i} .tip`).textContent, s);
  await page.evaluate(() => document.querySelector("#chart-a svg").focus());
  check("compare: a day is read beside the one before it", (await tip("a")) === "8 Dec08 Nov0", await tip("a"));
  await chart("visitors", "app_downloads");
  await page.evaluate(() => document.querySelector("#chart-a svg").focus());
  await page.keyboard.press("Home");
  const tops = await page.evaluate(() => ["a", "b"].map((s) => Math.round(document.getElementById("chart-" + s).getBoundingClientRect().top)));
  check("compare: two charts, level, read at one day", tops[0] === tops[1] && (await tip("a")) === "9 Nov0" && (await tip("b")) === "9 Nov5", [tops, await tip("a"), await tip("b")]);
  check("mobile: days a store has yet to report are dashed", (await page.evaluate(() => document.querySelectorAll("#chart-b .line.part, #chart-b .dot.part").length)) === 2);

  // Stars synced today: in the headline and the table, named apart.
  await chart("stars", "none");
  check("stars: the count synced today, what it gained in its own words", (await tiles(page)).stars === "28||+1 in window · +3 today" && (await txt("total-a")).startsWith("Total 1"), [(await tiles(page)).stars, await txt("total-a")]);
  await go("social");
  check("stars: table shows the count synced today", (await rows("repos"))[0].startsWith("pill|28|15|") && (await txt("star-rate")) === "0.03 stars/d · +3 today", [await rows("repos"), await txt("star-rate")]);

  // The X account: as last read, the window's own figures beside it, promotion apart.
  const x1 = { kpi: (await tiles(page)).x_followers, facts: (await facts("x-facts")).join(" / "), synced: await txt("x-synced"), kinds: await list("x-kinds"), engagements: await txt("x-engagements"), promoted: await txt("x-promoted"), foot: await txt("foot"),
    share: await page.evaluate(() => [...document.querySelectorAll("#x-kinds .fg")].map((f) => Math.round(parseFloat(f.style.width))).join()) };
  check("x: headline as last read, change on full days", x1.kpi === "1,264||+210 in window · +5 today" && x1.synced === "Synced 9 Dec 10:05 UAE", x1);
  check("x: the card gives the window's figures and the days read", x1.facts === "Followers|1,264|+210 in window · +5 today / Posts|79|+30 in window / Impressions|12,360|Content · 29 of 30 days / Profile visits|174|203 new follows", x1.facts);
  check("x: engagements by kind, promoted impressions apart", x1.engagements === "Total 580" && x1.kinds === "Likes 232|Replies 87|Reposts 58|Bookmarks 116" && x1.promoted === "33,000 · not in Content" && x1.share === "40,15,10,20", x1);
  check("x: the footer says when it was read, and no sync is blamed", x1.foot.includes("X (@pilldotdev) 9 Dec 10:05 UAE") && !/skipped:[^·]*\bx\b/.test(x1.foot), x1.foot);
  await (await page.$('section[aria-labelledby="x-h"]')).screenshot({ path: path.join(OUT, "x-card.png") });
  await go("overview");
  await chart("x_impressions", "x_followers");
  const xc = await page.evaluate(() => ({ name: document.querySelector("#chart-b svg").getAttribute("aria-label"), lines: ["a", "b"].map((t) => document.querySelectorAll(`#chart-${t} .line:not(.part)`).length).join(), part: document.querySelectorAll("#canvas .part").length }));
  check("x: charts sum impressions, give followers' net change, and break at the day nobody read", (await txt("total-a")).startsWith("Total 12,360") && (await txt("total-b")) === "Net +210" && xc.name.includes(", last 1,259, peak 1,259") && xc.lines === "2,2" && !xc.part, xc);
  await page.screenshot({ path: path.join(OUT, "two-charts-light-1440.png") });

  // Live: today counted in every section, and the change on full days only.
  await chart("pageviews", "prior");
  await press('#mode [data-live="1"]', "live=1");
  const lk = await tiles(page), range = await txt("range");
  check("live: ends today, and says which days a change compares", range === "10 Nov–9 Dec UTC · 29 full days vs 12 Oct–9 Nov" && (await page.evaluate(() => location.search)).includes("live=1"), range);
  check("live: today is in the figures, not in the change", lk.visitors === "72|+50.0%|Daily unique sum · 180 pageviews" && lk.stars === "28||+4 in window" && (await txt("total-a")).startsWith("Total 180"), [lk, await txt("total-a")]);
  check("live: the chart marks today as partial", (await page.evaluate(() => document.querySelectorAll("#chart-a .line.part, #chart-a .dot.part").length)) === 2);
  await chart("x_impressions", "x_followers");
  check("live: X counts today, its impressions so far dashed, its followers whole", (await txt("total-a")).startsWith("Total 12,124") && (await txt("total-b")) === "Net +208" && (await page.evaluate(() => ["a", "b"].map((s) => document.querySelectorAll(`#chart-${s} .part`).length).join())) === "2,0");
  check("live: sections name what they hold", (await facts("relay-facts"))[0].startsWith("Today|") && (await txt("ret-caption")).includes("Rates through 8 Dec 2026") && (await txt("search-through")) === "Google to 2 Dec · Bing no data", [await facts("relay-facts"), await txt("ret-caption"), await txt("search-through")]);
  check("search: an engine with no data is unknown, not 0; AI Overview is a part of Google's", (await rows("engines")).join(" / ") === "Google|12|40|30.0%|9 / of which AI Overview|2|16|12.5%| / Bing|—|—|—|—", await rows("engines"));
  await press('[data-days="today"]', "days=today");
  check("search: today is not reported yet, so unknown", (await rows("engines"))[0] === "Google|—|—|—|—", await rows("engines"));
  const tk = await tiles(page), mode = () => page.evaluate(() => [document.querySelector('#mode [aria-checked="true"]').dataset.live, document.querySelector('#mode [data-live="0"]').disabled].join());
  check("today: leads with today's hubs, the month's under them", tk.installs === "4|yesterday 0|12 confirmed in Dec so far · 8 inactive · 10 in Nov" && (await page.evaluate(() => document.querySelector('[data-metric="installs"] .k-lbl').textContent)) === "Active hubs", tk.installs);
  check("today: figures, yesterday for reference, no change", tk.visitors === "12|yesterday 0|30 pageviews" && tk.stars === "28||+3 today" && !Object.values(tk).some((k) => k.split("|")[1].includes("%")), tk);
  check("today: always live", (await mode()) === "1,true", await mode());
  await press('[data-days="30"]', "days=30");
  check("leaving today keeps the chosen mode", (await mode()) === "1,false", await mode());
  await press('#mode [data-live="0"]', "days=30");
  await chart("downloads", "prior");

  const mainText = () => page.evaluate(() => document.getElementById("main").textContent.toLowerCase());
  check("public scope: no redpill in any figure", !(await mainText()).includes("redpill"));
  check("public scope: pill.link caption shown", await page.evaluate(() => !document.getElementById("relay-note").hidden));
  await press('#scope [data-scope="all"]', "scope=all");
  check("all scope: redpill rows appear in active hubs", (await rows("fleet")).some((r) => r.includes("redpill")));
  check("all scope: pill.link caption hidden", await page.evaluate(() => document.getElementById("relay-note").hidden));
  await press('#scope [data-scope="public"]', "scope=public");

  await go("fleet");
  const rateNow = () => page.evaluate(() => document.querySelector("#retention tr.all .cell").textContent);
  const exact = await rateNow();
  await page.click('[data-mode="rate_on_or_after"]');
  check("retention toggle: on or after day N", (await rateNow()) !== exact && (await page.evaluate(() => document.querySelector('[data-mode="rate_on_or_after"]').getAttribute("aria-checked"))) === "true");
  await page.click('[data-mode="rate"]');
  check("retention toggle: back to exact day", (await rateNow()) === exact);

  const t0 = await page.evaluate(() => document.documentElement.getAttribute("data-theme"));
  await page.click("#theme");
  const t1 = await page.evaluate(() => ({ t: document.documentElement.getAttribute("data-theme"), saved: localStorage.getItem("pill-growth-theme") }));
  check("theme toggle flips and is saved", t0 === "light" && t1.t === "dark" && t1.saved === "dark", t1);
  await page.click("#theme");

  const x = await page.evaluate(() => ({
    alerts: window.__alerts,
    scripts: document.querySelectorAll("main script, dialog script").length,
    referrer: document.getElementById("referrers").textContent,
    queries: document.getElementById("queries").textContent,
  }));
  check("XSS: no alert ran, no script element injected", x.alerts === 0 && x.scripts === 0, x);
  check("XSS: referrer payload shown as text", x.referrer.includes('<script>alert("xss")</script>'), x.referrer);
  check("XSS: search query payload shown as text", x.queries.includes("<script>alert(1)</script>"), x.queries);

  await go("acquisition");
  // Inbound links: one row per short link, named by its slug, credited by its utm_source.
  const inb = await page.evaluate(() => {
    const t = document.getElementById("inbound");
    const box = (n) => n.getBoundingClientRect();
    const rows = [...t.querySelectorAll("tbody tr")].map((r) => [...r.cells].map((c) => c.textContent));
    const card = t.closest(".card");
    return { head: [...t.querySelectorAll("thead th")].map((h) => h.textContent), rows,
      inside: box(t).left >= box(card).left - 0.5 && box(t).right <= box(card).right + 0.5 };
  });
  check("inbound: table has its header", inb.head.join("|") === "Inbound Links|Clicks|Views|/dl|Emails", inb.head);
  check("inbound: /x, /via and /nl rows, no phantom /newsletter row",
    inb.rows.length === 3 && inb.rows[0].join("|") === "/x|1,234|2,048|87|5" && inb.rows[1].join("|") === "/via|42|30|3|0" &&
      inb.rows[2].join("|") === "/nl|9|12|0|0", inb.rows);
  check("inbound: table sits inside its card", inb.inside, inb);

  // Inbound campaigns: one row per link and campaign, with its channel.
  const camp = await page.evaluate(() => {
    const t = document.getElementById("inbound-campaigns");
    const box = (n) => n.getBoundingClientRect();
    const card = t.closest(".card");
    return { head: [...t.querySelectorAll("thead th")].map((h) => h.textContent),
      rows: [...t.querySelectorAll("tbody tr")].map((r) => [...r.cells].map((c) => c.textContent)),
      inside: box(t).left >= box(card).left - 0.5 && box(t).right <= box(card).right + 0.5 };
  });
  check("inbound campaigns: table has its header", camp.head.join("|") === "Inbound Campaigns|Channel|Clicks|Views|/dl|Emails", camp.head);
  check("inbound campaigns: /x, /via/acme and /nl rows",
    camp.rows.length === 3 && camp.rows[0].join("|") === "/x|X|1,234|2,048|87|5" && camp.rows[1].join("|") === "/via/acme|Partner|42|30|3|0" &&
      camp.rows[2].join("|") === "/nl|newsletter|9|12|0|0", camp.rows);
  check("inbound campaigns: inside its card", camp.inside, camp);

  // Funnel actions: every pair with what happened; one pair with every defined action, zeros included.
  const actions = () => page.evaluate(() => {
    const t = document.getElementById("funnel-actions"), card = t.closest(".card"), box = (n) => n.getBoundingClientRect();
    return { head: [...t.querySelectorAll("thead th")].map((h) => h.textContent),
      rows: [...t.querySelectorAll("tbody tr")].map((r) => [...r.cells].map((c) => c.textContent).join("|")),
      totals: Object.fromEntries([...document.querySelectorAll("#fa-totals > div")].map((d) => [d.firstChild.textContent, d.lastChild.textContent])),
      note: document.getElementById("fa-note").hidden ? "" : [...document.querySelectorAll("#fa-note .parts > span")].map((n) => n.textContent.replace(/^ · /, "")).join(" · "),
      inside: box(t.closest(".scroll-x")).left >= box(card).left && box(t.closest(".scroll-x")).right <= box(card).right + 0.5 };
  });
  let fa = await actions();
  check("funnel actions: header", fa.head.join("|") === "Source|Campaign|Action|Placement|Count", fa.head);
  check("funnel actions: all campaigns lists only what happened, short link and hand-made UTM alike",
    ["via|acme|Email submitted|Hero|7", "via|acme|Email failed|Hero|2", "via|acme|Discord|Support|4", "via|acme|App Store click|Server|57", "ph|product-hunt|Link copied|Download|6"].every((r) => fa.rows.includes(r)) &&
      !fa.rows.some((r) => /\|0$/.test(r)), fa.rows);
  check("funnel actions: inside its card", fa.inside, fa);
  await page.select("#fa-campaign", JSON.stringify(["via", "acme"]));
  fa = await actions();
  const defined = await page.evaluate(() => fetch("/api/overview").then((r) => r.json()).then((o) => o.metrics.website.funnel_actions.actions.length));
  check("funnel actions: one campaign shows every defined action, zeros included",
    defined > 40 && fa.rows.length === defined && fa.rows.every((r) => r.startsWith("via|acme|")) && fa.rows.includes("via|acme|Film opened|Hero|0") && fa.rows.includes("via|acme|Email submitted|Hero|7"), fa.rows);
  check("funnel actions: its totals", fa.totals["Short-link visits"] === "42" && fa.totals["Home views"] === "30" && fa.totals["Download requests"] === "3" && fa.totals["Emails accepted"] === "0", fa.totals);
  await page.select("#fa-page", "/support/");
  fa = await actions();
  check("funnel actions: the page filter narrows the table, not the totals",
    fa.rows.includes("via|acme|Discord|Support|4") && fa.rows.includes("via|acme|Email submitted|Hero|0") && fa.totals["Home views"] === "30" && fa.note.includes("Page filter: table only"), fa);
  await page.select("#fa-page", "");
  await page.select("#fa-os", "mac");
  fa = await actions();
  check("funnel actions: the OS filter narrows both", fa.rows.includes("via|acme|Discord|Support|4") && fa.rows.includes("via|acme|Email submitted|Hero|0") && fa.totals["Home views"] === "0", fa);
  // via/acme has 42 short-link visits, none of them on macOS: the note speaks of the filters, never of how the link was made.
  check("funnel actions: no visits under a filter says only that", fa.totals["Short-link visits"] === "0" && fa.note === "0 short-link visits for these filters", fa);
  await page.select("#fa-os", "");
  await page.select("#fa-campaign", JSON.stringify(["ph", "product-hunt"]));
  fa = await actions();
  check("funnel actions: a pair with no visits says the same", fa.totals["Short-link visits"] === "0" && fa.totals["Home views"] === "16" && fa.note === "0 short-link visits for these filters", fa);
  await page.select("#fa-campaign", "");
  // The bar is sticky: out of the picture's way for a moment.
  await page.evaluate(() => { document.querySelector(".bar").style.position = "static"; });
  await (await page.$('section[aria-labelledby="actions-h"]')).screenshot({ path: path.join(OUT, "funnel-actions.png") });
  await page.evaluate(() => { document.querySelector(".bar").style.position = ""; });

  // Counts that once read wrong: a download is a person, GitHub beside it, tunnels per pair. And the
  // mobile app's downloads are the stores' own, never the clicks that led there.
  await go("downloads");
  const k1 = await tiles(page);
  check("downloads: people, not requests; GitHub and manifests left out", k1.downloads.startsWith("1,276|") && k1.downloads.endsWith("|Daily unique sum · 6 via Homebrew"), k1.downloads);
  check("downloads: tile, card, funnel, mix and chart give one figure", (await txt("dl-total")) === "Daily unique sum 1,276 · 6 via Homebrew" && (await list("funnel")).includes("Desktop downloads 1,276|") && (await list("snap-funnel")).includes("Desktop downloads 1,276|") &&
    (await txt("mix")) === "Desktop daily unique1,276Mobile first-time162Partial" && (await txt("total-a")).startsWith("Total 1,276 · Peak 1,246 on 3 Dec"), [await txt("dl-total"), await list("funnel"), await txt("mix"), await txt("total-a")]);
  check("downloads: split by system and format, no bar above the total", (await list("by-os")) === "Linux 1,234|macOS 36|Windows 9" && (await list("by-format")) === "tar.gz 1,234|dmg 36|zip 9" && (await txt("tarball")) === "Tarballs · macOS 0 · Linux 1,234 · ratio 0", [await list("by-os"), await txt("tarball")]);
  const whole = await page.evaluate(() => document.getElementById("main").textContent);
  check("downloads: no count of requests anywhere on the page", !/Fetches|Confirmed downloads|Up to|4,996|4,936|5,206|1,279/.test(whole), whole.match(/.{20}(Fetches|Confirmed downloads|Up to|4,996|4,936|5,206|1,279).{20}/));
  check("downloads: GitHub's files stand apart with their own sum", (await txt("gh-files-total")) === "17 · not in total" && (await list("gh-files")) === "macOS 11|Linux 6", await list("gh-files"));
  check("mobile: the stores' own first-time downloads, F-Droid beside them", k1.app_downloads === "162|Partial|App Store 106 · Play 56 (28/30 d) · F-Droid 154 not in total" && (await txt("app-total")) === "First-time 162 · Partial · 28/30 days complete" &&
    (await txt("mix-apart")) === "F-Droid 154 · not in total" && (await list("mix-mobile")) === "App Store 106|Google Play 56", [k1.app_downloads, await txt("app-total"), await list("mix-mobile")]);
  const st = await rows("stores");
  check("mobile: a row for each store, one nobody read is a dash", st.length === 7 && st[0] === "App StoreiOS · 30/30 PT days · first-time||106|30|160|8 Dec" && st[1] === "Google PlayAndroid · 28/30 PT days · first-time||56|—|112|6 Dec2d behind" &&
    st[2] === "F-DroidAndroid · 14/30 UTC days · may include updates · not in total||154|—|—|8 Dec" && st.slice(3).every((r) => r.endsWith("|Awaiting sync")), st);
  check("funnel: six counts of six things, no share of one another", (await page.evaluate(() => [...document.querySelectorAll("#snap-funnel .unit")].map((n) => n.textContent).join("|"))) === "clicks + views|visitor-days|copies + clicks|daily uniques|in Dec so far|monthly" && !/[%×]/.test((await txt("funnel")) + (await txt("snap-funnel"))), [await txt("funnel"), await txt("snap-funnel")]);
  check("confirmed installs: the month's, active and inactive, the month before beside it", k1.installs === "12|in Dec so far|6 active on 2 Dec · 6 inactive · 10 in Nov", k1.installs);
  check("mobile: store clicks stand apart, in no download figure", (await facts("clicks")).join() === "App Store /dl/ios|57,F-Droid footer|13,Xiaomi GetApps footer|2" && (await txt("clicks-total")) === "72 clicks · not in total" && k1.intent.includes("12 desktop /dl · "), [await facts("clicks"), k1.intent]);
  await page.screenshot({ path: path.join(OUT, "downloads-light-1440.png"), fullPage: true });
  check("relay: no tunnels per pair in Public", (await facts("relay-facts"))[6] === "Tunnels per pair|—", await facts("relay-facts"));
  check("inbound: a scanner's probe is no campaign", !(await rows("inbound-campaigns")).concat(await txt("fa-campaign")).join().includes(".env"));
  await press('#scope [data-scope="all"]', "scope=all");
  check("relay: tunnels per pair is a multiple, not a rate", (await facts("relay-facts"))[6] === "Tunnels per pair|78.9×", await facts("relay-facts"));
  await press('#scope [data-scope="public"]', "scope=public");

  // Sync now (stub runner on the fixture server)
  // The result must still be on screen after the reload the sync triggers.
  await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/api/sync")),
    page.waitForResponse((r) => r.url().includes("/api/overview") && r.status() === 200),
    page.click("#sync"),
  ]);
  await page.waitForFunction(() => document.getElementById("main").getAttribute("aria-busy") === "false" && document.getElementById("sync").textContent === "Sync");
  await sleep(300);
  check("sync: result names the skipped source and survives the reload",
    (await page.evaluate(() => document.getElementById("notice").textContent)) === "Synced · skipped: bing",
    await page.evaluate(() => document.getElementById("notice").textContent));
  const foot = await txt("foot");
  check("footer names skipped and failed sources", foot.includes("3 ok") && foot.includes("skipped: bing") && foot.includes("failed: gsc"), foot);

  // Investor report drawer
  const htmlReqs = () => log.requests.filter((u) => u.includes("/api/investor-report") && u.includes("format=html")).length;
  const mdReqs = () => log.requests.filter((u) => u.includes("/api/investor-report") && u.includes("format=md")).length;
  const before = htmlReqs();
  await page.click("#open-report");
  await page.waitForFunction(() => document.getElementById("r-frame").srcdoc.length > 1000 && document.getElementById("r-json").getAttribute("aria-disabled") === "false");
  await sleep(300);
  const d0 = await page.evaluate(() => ({
    open: document.getElementById("report").open,
    from: document.getElementById("r-from").value, to: document.getElementById("r-to").value,
    max: document.getElementById("r-to").max,
    frameText: document.getElementById("r-frame").contentDocument.body.innerText,
  }));
  check("drawer: opens with the last 30 full days", d0.open && d0.from === "2026-11-09" && d0.to === "2026-12-08" && d0.max === "2026-12-09", d0);
  check("drawer: preview is one request", htmlReqs() - before === 1, htmlReqs() - before);
  check("drawer: preview has no redpill", !d0.frameText.toLowerCase().includes("redpill"));
  check("drawer: the report gives the dashboard's unique downloads", /Unique downloads\s+1,276\s/.test(d0.frameText) && !/4,996|5,206|1,279/.test(d0.frameText), d0.frameText.slice(0, 600));
  check("drawer: preview rendered", d0.frameText.includes("pill.dev growth update"));

  const h1 = htmlReqs();
  await page.click("#r-title");
  // Select the whole value so typing replaces it (`clickCount` is gone in current Puppeteer).
  await page.$eval("#r-title", (n) => n.select());
  await page.type("#r-title", "Q4 update");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.getElementById("r-frame").contentDocument && document.getElementById("r-frame").contentDocument.title.startsWith("Q4 update"));
  await sleep(500);
  check("drawer: Enter in the title keeps it open", await page.evaluate(() => document.getElementById("report").open));
  check("drawer: one preview request per change", htmlReqs() - h1 === 1, htmlReqs() - h1);

  // From the first letter typed until its own preview is drawn, nothing of the old draft can leave.
  const exports_ = () => page.evaluate(() => { const $ = (id) => document.getElementById(id); return { off: $("r-print").disabled && $("r-copy").disabled && ["r-json", "r-csv"].every((i) => $(i).getAttribute("aria-disabled") === "true" && !$(i).hasAttribute("href")),
    on: !$("r-print").disabled && !$("r-copy").disabled && ["r-json", "r-csv"].every((i) => $(i).hasAttribute("href")), stale: $("r-frame").parentNode.hasAttribute("data-stale"), said: $("r-status").textContent }; });
  await page.waitForFunction(() => document.getElementById("r-copy").disabled === false);
  const edited = await page.evaluate(() => { const n = document.getElementById("r-note"); n.value = "new draft"; n.dispatchEvent(new Event("input", { bubbles: true })); return document.getElementById("r-copy").disabled; });
  const e0 = await exports_();
  check("drawer: an edit ends every export at once", edited && e0.off && e0.stale && e0.said === "Changed · Updating…", e0);
  await page.waitForFunction(() => document.getElementById("r-copy").disabled === false);
  const e1 = await exports_(), hrefs = await page.evaluate(() => ["r-json", "r-csv"].map((i) => new URL(document.getElementById(i).href).searchParams.get("note")).join());
  check("drawer: its own preview brings them back, for the new words", e1.on && !e1.stale && hrefs === "new draft,new draft" && (await page.evaluate(() => document.getElementById("r-frame").contentDocument.body.innerText)).includes("new draft"), [e1, hrefs]);
  // The first of two answers comes last: the one the dates ask for stays.
  await page.evaluate(() => {
    const ask = window.fetch;
    let held = 0;
    window.fetch = (url, o) => (String(url).includes("format=html") && !held++ ? new Promise((r) => setTimeout(r, 500)).then(() => ask(url, o)) : ask(url, o));
    document.querySelector('[data-preset="90"]').click();
    document.querySelector('[data-preset="30"]').click();
  });
  await sleep(900);
  const won = await page.evaluate(() => [document.getElementById("r-from").value, document.getElementById("r-frame").contentDocument.body.innerText.includes("2026-11-09") || document.getElementById("r-frame").contentDocument.body.innerText.includes("9 Nov")]);
  check("drawer: of two periods asked for quickly, the last one is drawn", won[0] === "2026-11-09" && won[1] && (await exports_()).on, won);
  await page.evaluate(() => { const n = document.getElementById("r-note"); n.value = ""; n.dispatchEvent(new Event("input", { bubbles: true })); });

  await page.waitForFunction(() => document.getElementById("r-copy").disabled === false);
  await sleep(300); // Markdown prefetch
  const m0 = mdReqs();
  await page.bringToFront();
  await page.click("#r-copy");
  await page.waitForFunction(() => document.getElementById("r-status").textContent.length > 0);
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  check("copy Markdown: clipboard holds the report", clip.startsWith("# Q4 update"), clip.slice(0, 60));
  check("copy Markdown: served from the prefetch (no request in the click)", mdReqs() - m0 === 0, mdReqs() - m0);
  check("copy Markdown: confirmation shown", (await page.evaluate(() => document.getElementById("r-status").textContent)) === "Markdown copied");

  await page.evaluate(() => {
    const w = document.getElementById("r-frame").contentWindow;
    window.__printed = 0;
    w.print = () => { window.__printed++; };
  });
  await page.click("#r-print");
  check("print: calls the preview frame's print", (await page.evaluate(() => window.__printed)) === 1);

  for (const id of ["r-json", "r-csv"]) {
    const href = await page.evaluate((i) => document.getElementById(i).getAttribute("href"), id);
    const head = await page.evaluate(async (h) => {
      const r = await fetch(h);
      const t = await r.text();
      return { status: r.status, cd: r.headers.get("content-disposition"), type: r.headers.get("content-type"), redpill: t.toLowerCase().includes("redpill") };
    }, href);
    const ext = id === "r-json" ? "json" : "csv";
    check(`download ${ext}: attachment with the period in its name`,
      head.status === 200 && head.cd === `attachment; filename="pill-growth-2026-11-09-to-2026-12-08.${ext}"` && !head.redpill, head);
    await page.click("#" + id);
  }
  const want = ["pill-growth-2026-11-09-to-2026-12-08.json", "pill-growth-2026-11-09-to-2026-12-08.csv"];
  for (let i = 0; i < 40 && !want.every((f) => fs.existsSync(path.join(DL, f))); i++) await sleep(250);
  check("downloads: JSON and CSV files saved", want.every((f) => fs.existsSync(path.join(DL, f))), fs.readdirSync(DL));

  await page.click('[data-preset="mtd"]');
  await sleep(200);
  check("preset: month to date ends on the last full day", await page.evaluate(() => document.getElementById("r-from").value === "2026-12-01" && document.getElementById("r-to").value === "2026-12-08"));

  await page.screenshot({ path: path.join(OUT, "drawer-light-1440.png") });
  await page.click("#close-report");
  check("drawer: Close button closes it", !(await page.evaluate(() => document.getElementById("report").open)));
  await page.click("#open-report");
  await page.keyboard.press("Escape");
  check("drawer: Escape closes it", !(await page.evaluate(() => document.getElementById("report").open)));
  clean("interactions", log);
  await page.close();
}

// --- New Year's Day: the update checker's hash is new, and December still leads ------------------------
for (const [theme, width] of [["dark", 1440], ["light", 1440], ["dark", 960], ["light", 960], ["dark", 390], ["light", 390], ["dark", 340]]) {
  const { page, log } = await open(ROLLOVER, theme, [width, 900], "?days=30&live=1&metric=installs");
  const split = (id) => page.evaluate((i) => [...document.querySelectorAll(`#${i} > div:not(.share)`)].map((n) => [...n.children].map((c) => c.textContent.trim()).join("|")).join(), id);
  const rows = (id) => page.evaluate((i) => [...document.querySelectorAll(`#${i} tbody tr`)].map((tr) => [...tr.children].map((c) => c.textContent.trim()).join("|")).join(), id);
  const name = `rollover ${theme} ${width}`, shot = (what) => page.screenshot({ path: path.join(OUT, `rollover-${what}-${theme}-${width}.png`), fullPage: true });
  const live = (await tiles(page)).installs;
  check(`${name}: December leads, January beside it`, live === "32|in Dec 2026|5 active · 27 inactive · 3 in Jan so far", live);
  check(`${name}: the funnel has the same figure`, (await page.evaluate(() => [...document.querySelectorAll("#snap-funnel li")].map((n) => n.querySelector(".stage").textContent + " " + n.querySelector(".n").textContent + " " + n.querySelector(".unit").textContent))).includes("Confirmed installs 32 in Dec"));
  checkLayout(`${name} overview`, [width], await layout(page), "overview");
  await shot("overview");
  await page.click('[data-tab="fleet"]');
  check(`${name}: both months in the table, no average without a full day`, (await rows("months")) === "Jan 2027 so far|3|3|0|—,Dec 2026|32|5|27|7.7", await rows("months"));
  // Three hubs in the month, fifteen in the week it starts in: the column says which month.
  check(`${name}: the hubs of a month not a day old are under its name`, (await page.evaluate(() => [...document.querySelectorAll("#fleet th")].map((n) => n.textContent).join("|"))) === "Channel|Daily|Weekly|Jan so far|Avg/d" && (await rows("fleet")) === "stable|3|15|3|7.7", await rows("fleet"));
  check(`${name}: active and inactive, and the day that tells them apart`, (await split("confirmed-now")) === "Confirmed|32|in Dec 2026,Active|5|on 31 Dec,Inactive|27|earlier in Dec", await split("confirmed-now"));
  check(`${name}: remote hubs of all time do not start over`, (await split("relay-ever")) === "All-time|14|since 25 Dec 2026,Active|9|last 7 days,Inactive|5|over 7 days ago", await split("relay-ever"));
  checkLayout(`${name} fleet`, [width], await layout(page), "fleet");
  await shot("fleet");
  await page.click('[data-tab="overview"]');
  await overview(page, "today");
  const today = (await tiles(page)).installs;
  check(`${name}: Today leads with today's hubs, both months under them`, today === "3|yesterday 5|3 confirmed in Jan so far · 32 in Dec", today);
  await shot("today");
  clean(name, log);
  await page.close();
}

// --- installs counted across months: beside December until it has reached it, then in its place -------
const BY_ADDRESS = "By IP address · Changed IP counts again · Shared IP counts once";
for (const [base, name0, want] of [
  [CATCHUP, "catching up", { tile: "32|in Dec 2026|5 active · 27 inactive · 6 in Jan so far", funnel: "Confirmed installs 32 in Dec", split: "Confirmed|32|in Dec 2026,Active|5|on 31 Dec,Inactive|27|earlier in Dec",
    rows: "Jan 2027 so far|6|3|3|2.8,Dec 2026|32|5|27|7.7,Since 4 Jan|3|3in 7d|0|—", head: "Period", apart: "Since 4 Jan", today: "3|yesterday 3|6 confirmed in Jan so far · 3 inactive · 32 in Dec" }],
  [ACROSS, "across months", { tile: "41|since 4 Jan|21 active in 7d · 20 inactive · 25 in Feb so far", funnel: "Confirmed installs 41 since 4 Jan", split: "Confirmed|41|since 4 Jan 2027,Active|21|last 7 days,Inactive|20|over 7 days ago",
    rows: "Feb 2027 so far|25|18|7|17.3,Jan 2027|33|15|18|9.4,Dec 2026 baseline|32|5|27|7.7", head: "Month", apart: "Dec 2026 baseline", today: "18|yesterday 20|41 confirmed since 4 Jan · 23 inactive · 25 in Feb so far" }]]) {
  for (const [theme, width] of [["dark", 1440], ["light", 1440], ["dark", 1024], ["dark", 390], ["light", 390], ["dark", 340]]) {
    const { page, log } = await open(base, theme, [width, 900], "?days=30&live=1&metric=installs");
    const name = `${name0} ${theme} ${width}`, shot = (what) => page.screenshot({ path: path.join(OUT, `${name0.replace(" ", "-")}-${what}-${theme}-${width}.png`), fullPage: true });
    const lines = (sel) => page.evaluate((s) => [...document.querySelectorAll(s)].map((n) => [...n.children].map((c) => c.textContent.trim()).join("|")).join(), sel);
    const tile = (await tiles(page)).installs;
    check(`${name}: what leads, and the other count beside it`, tile === want.tile, tile);
    check(`${name}: the funnel has the same figure`, (await page.evaluate(() => [...document.querySelectorAll("#snap-funnel li")].map((n) => n.querySelector(".stage").textContent + " " + n.querySelector(".n").textContent + " " + n.querySelector(".unit").textContent))).includes(want.funnel));
    checkLayout(`${name} overview`, [width], await layout(page), "overview");
    await shot("overview");
    await page.click('[data-tab="fleet"]');
    const split = await lines("#confirmed-now > div:not(.share)"), rows = await lines("#months tbody tr");
    check(`${name}: active and inactive, and the days that tell them apart`, split === want.split, split);
    check(`${name}: the months, and under them what is no month of the window, a tone back`, rows === want.rows, rows);
    const apart = await page.evaluate(() => ({ head: document.querySelector("#months th").textContent, dim: [...document.querySelectorAll("#months tr.dim")].map((tr) => tr.firstChild.textContent).join(),
      ink: [...document.querySelectorAll("#months tbody tr")].map((tr) => getComputedStyle(tr.children[1]).color) }));
    check(`${name}: that row alone is set apart, under a head that fits every row`, apart.head === want.head && apart.dim === want.apart && new Set(apart.ink).size === 2 && apart.ink.at(-1) !== apart.ink[0], apart);
    const said = await page.evaluate(() => [document.getElementById("confirmed-by").textContent, document.querySelector('[data-metric="installs"]').title]);
    check(`${name}: says it counts addresses, where it is shown and on the tile`, said.every((s) => s === BY_ADDRESS), said);
    checkLayout(`${name} fleet`, [width], await layout(page), "fleet");
    await shot("fleet");
    await page.click('[data-tab="overview"]');
    await overview(page, "today");
    const today = (await tiles(page)).installs;
    check(`${name}: Today leads with today's hubs`, today === want.today, today);
    await shot("today");
    clean(name, log);
    await page.close();
  }
}

// --- what was not read is a dash, in the place of no other figure ------------------------------------
for (const [base, name0, want] of [
  // Before the year's first sync: January's column has nothing of December's, which still leads, its last day not read in full.
  [PRESYNC, "before the first sync", { tile: /^32\|in Dec so far\|5 active · 27 inactive$/, hubs: "Channel|Daily|Weekly|Jan so far|Avg/d,stable|5|15|—|8.2", split: "Confirmed|32|in Dec so far,Active|5|on 31 Dec,Inactive|27|earlier in Dec", bars: "1,1", remote: /^14\|/, relay: /^Today\|—,Weekly\|9,Monthly\|14,Daily average\|2\.3,New hubs\|14,Tunnels\|0,/ }],
  // The hubs of each day without the month's: how many are inactive is not known, nor is anything of the relay.
  [HALFREAD, "half read", { tile: /^—\|in Dec so far\|5 active$/, hubs: "Channel|Daily|Weekly|Dec so far|Avg/d,stable|5|14|—|8.2", split: "Confirmed|—|in Dec so far,Active|5|on 31 Dec,Inactive|—|earlier in Dec", bars: "0,0", remote: /^—\|/, relay: /^(\w[\w ]*\|—,?){8}$/ }]]) {
  for (const [theme, width] of [["light", 1440], ["dark", 390]]) {
    const { page, log } = await open(base, theme, [width, 900], "?days=30&live=1&metric=installs");
    const name = `${name0} ${theme} ${width}`;
    const lines = (sel) => page.evaluate((s) => [...document.querySelectorAll(s)].map((n) => [...n.children].map((c) => c.textContent.trim()).join("|")).join(), sel);
    const t = await tiles(page);
    check(`${name}: the headline is what is known`, want.tile.test(t.installs) && want.remote.test(t.hubs), [t.installs, t.hubs]);
    checkLayout(`${name} overview`, [width], await layout(page), "overview");
    await page.click('[data-tab="fleet"]');
    const hubs = await lines("#fleet tr"), split = await lines("#confirmed-now > div:not(.share)"), relay = await lines("#relay-facts > div");
    const bars = await page.evaluate(() => ["confirmed-now", "relay-ever"].map((id) => document.querySelectorAll(`#${id} .share`).length).join());
    check(`${name}: a month's column holds that month alone`, hubs === want.hubs, hubs);
    check(`${name}: a bar only where the whole and both parts are known`, split === want.split && bars === want.bars, [split, bars]);
    check(`${name}: the relay's counts are all known, or none is`, want.relay.test(relay), relay);
    checkLayout(`${name} fleet`, [width], await layout(page), "fleet");
    await page.screenshot({ path: path.join(OUT, `${name0.replaceAll(" ", "-")}-fleet-${theme}-${width}.png`), fullPage: true });
    clean(name, log);
    await page.close();
  }
}

// --- January's last day, and the day after it, neither synced: January is not over, so December leads ----
for (const [base, name0, live] of [
  [CLOSING, "closing", { rows: "Jan 2027 so far|31|1330 Jan|18|9,Dec 2026|32|5|27|7.7,Since 4 Jan|28|18in 7d|10|—", hubs: "Channel|Daily|Weekly|Jan so far|Avg/d,stable|13|15|31|9.2" }],
  [UNCLOSED, "unclosed", { rows: "Feb 2027 so far|—|—|—|—,Jan 2027 so far|31|1330 Jan|18|9,Dec 2026|32|5|27|7.7,Since 4 Jan|28|17in 7d|11|—", hubs: "Channel|Daily|Weekly|Feb so far|Avg/d,stable|13|15|—|9.4" }]]) {
  const full = { rows: "Jan 2027 so far|31|15|16|9,Dec 2026|32|5|27|7.7,Since 4 Jan|28|19in 7d|9|—", hubs: "Channel|Daily|Weekly|Jan so far|Avg/d,stable|15|15|31|8.9" };
  for (const [theme, width] of [["light", 1440], ["dark", 960], ["light", 960], ["dark", 390]]) {
    for (const [query, want] of [["?days=30&metric=installs", full], ["?days=30&live=1&metric=installs", live]]) {
      const { page, log } = await open(base, theme, [width, 900], query);
      const mode = want === full ? "complete" : "live", name = `${name0} ${theme} ${width} ${mode}`, shot = (what) => page.screenshot({ path: path.join(OUT, `${name0}-${what}-${mode}-${theme}-${width}.png`), fullPage: true });
      const lines = (sel) => page.evaluate((s) => [...document.querySelectorAll(s)].map((n) => [...n.children].map((c) => c.textContent.trim()).join("|")).join(), sel);
      const tile = (await tiles(page)).installs;
      check(`${name}: December leads, January so far beside it`, tile === "32|in Dec 2026|5 active · 27 inactive · 31 in Jan so far", tile);
      check(`${name}: the funnel has the same figure`, (await page.evaluate(() => [...document.querySelectorAll("#snap-funnel li")].map((n) => n.querySelector(".stage").textContent + " " + n.querySelector(".n").textContent + " " + n.querySelector(".unit").textContent))).includes("Confirmed installs 32 in Dec"));
      checkLayout(`${name} overview`, [width], await layout(page), "overview");
      await shot("overview");
      await page.click('[data-tab="fleet"]');
      const split = await lines("#confirmed-now > div:not(.share)"), rows = await lines("#months tbody tr"), hubs = await lines("#fleet tr");
      check(`${name}: December's active and inactive`, split === "Confirmed|32|in Dec 2026,Active|5|on 31 Dec,Inactive|27|earlier in Dec", split);
      check(`${name}: the months, on to the one that is over`, rows === want.rows, rows);
      check(`${name}: the hubs under the month they are of`, hubs === want.hubs, hubs);
      checkLayout(`${name} fleet`, [width], await layout(page), "fleet");
      await shot("fleet");
      if (want === live) {
        await page.click('[data-tab="overview"]');
        await overview(page, "today");
        const today = (await tiles(page)).installs;
        check(`${name}: Today is not synced, and December's count is under it`, today === "—||Not synced today · 32 confirmed in Dec", today);
      }
      clean(name, log);
      await page.close();
    }
  }
}

// --- the places: no tab is cut for the days counted, be they of two years, at any width around where they part ---
for (const [base, name0] of [[ROLLOVER, "rollover"], [CLOSING, "closing"]]) {
  const { page, log } = await open(base, "dark", [1440, 900], "?days=30&live=1");
  // The longest the days can get: a year's, set against the year before.
  const LONGEST = ["28 Dec 2026–28 Nov 2027 UTC", "364 full days vs 30 Dec 2025–28 Nov 2026"];
  for (const days of ["30", "7", "90", "365", "all", "longest"]) {
    if (days === "longest") await page.evaluate((t) => document.querySelectorAll("#range .parts > span").forEach((n, i) => { n.lastChild.textContent = t[i]; }), LONGEST);
    else if (days !== "30") await overview(page, days);
    for (const width of [901, 920, 960, 1024, 1100, 1101, 1180, 1440]) {
      await page.setViewport({ width, height: 900, deviceScaleFactor: 1, hasTouch: width < 1000 });
      const s = await page.evaluate(() => {
        const box = (id) => document.getElementById(id).getBoundingClientRect(), t = box("tabs"), r = box("range"), host = document.querySelector(".places").getBoundingClientRect(), strip = document.getElementById("tabs");
        return { cut: strip.scrollWidth - strip.clientWidth, whole: [...strip.children].every((b) => b.getBoundingClientRect().right <= Math.min(t.right, host.right) + 1), apart: r.top >= t.bottom - 1 || r.left >= t.right + 23,
          inside: r.right <= host.right + 1, lines: new Set([...document.querySelectorAll("#range .parts > span")].map((n) => Math.round(n.getBoundingClientRect().top))).size, text: document.getElementById("range").textContent };
      });
      check(`places ${name0} ${days} ${width}: every tab whole, the days clear of them`, s.cut <= 0 && s.whole && s.apart && s.inside && s.lines <= (days === "longest" && width > 1100 && width < 1109 ? 2 : 1), s);
    }
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
  }
  clean(`places ${name0}`, log);
  await page.close();
}

// --- a store that reaches the last day but was not read on one in the middle -----------------------
for (const width of [1440, 390]) {
  const { page, log } = await open(GAP, "dark", [width, 844], "?metric=app_downloads&compare=none");
  const got = async () => ({ tile: (await tiles(page)).app_downloads, total: await page.evaluate(() => document.getElementById("app-total").textContent), mix: await page.evaluate(() => document.getElementById("mix").textContent), share: await page.evaluate(() => document.querySelectorAll("#mix .share").length),
    lines: await page.evaluate(() => [document.querySelectorAll("#chart-a .line:not(.part)").length, document.querySelectorAll("#chart-a .line.part").length, document.querySelectorAll("#chart-a .dot.part").length].join()) });
  const s = await got();
  check(`gap ${width}: Partial, with the days read of the store that lacks one`, s.tile === "164|Partial|App Store 106 · Play 58 (29/30 d) · F-Droid 154 not in total" && s.total === "First-time 164 · Partial · 29/30 days complete" && !s.share && !/%/.test(s.mix), s);
  check(`gap ${width}: the day is dashed and hollow, the solid line broken there`, s.lines === "2,1,1", s.lines);
  await page.evaluate(() => document.querySelector("#chart-a svg").focus());
  for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowLeft");
  check(`gap ${width}: the chart calls that day partial`, (await page.evaluate(() => document.querySelector("#chart-a .tip").textContent)) === "3 Dec partial5", await page.evaluate(() => document.querySelector("#chart-a .tip").textContent));
  await page.screenshot({ path: path.join(OUT, `gap-dark-${width}.png`), fullPage: true });
  await page.evaluate(() => scrollTo(0, 0));
  // The tile already chosen still brings its chart into view, drawing nothing again.
  await page.evaluate(() => { window.__svg = document.querySelector("#chart-a svg"); document.querySelector('[data-metric="app_downloads"]').click(); });
  await sleep(900);
  const seen = await page.evaluate(() => { const r = document.getElementById("canvas").getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom), innerHeight, document.querySelector("#chart-a svg") === window.__svg]; });
  check(`gap ${width}: the tile already chosen brings its chart into view`, seen[0] >= -1 && seen[1] <= seen[2] + 1 && seen[3], seen);
  await overview(page, "today");
  await page.select("#metric", "app_downloads_google_play");
  check(`gap ${width}: a store chosen stays chosen in every period`, (await page.evaluate(() => document.getElementById("metric").value)) === "app_downloads_google_play");
  await overview(page, "7");
  check(`gap ${width}: and after the next one`, (await page.evaluate(() => document.getElementById("metric").value)) === "app_downloads_google_play");
  clean(`gap ${width}`, log);
  await page.close();
}

// --- the pickers: every choice drawn whole beside its chevron, one over the other where they must -----
for (const width of [340, 390, 700]) {
  const { page, log } = await open(SEEDED, "light", [width, 844]);
  const cut = await page.evaluate(() => {
    const [a, b] = ["metric", "compare"].map((id) => document.getElementById(id)), pen = document.createElement("canvas").getContext("2d"), out = [];
    const need = (s) => { const c = getComputedStyle(s); pen.font = `${c.fontWeight} ${c.fontSize} ${c.fontFamily}`; return pen.measureText(s.selectedOptions[0].textContent).width + parseFloat(c.paddingLeft) + parseFloat(c.paddingRight); };
    const set = (s, v) => { s.value = v; s.dispatchEvent(new Event("change")); };
    for (const m of [...a.options].map((o) => o.value)) {
      set(a, m);
      for (const c of ["prior", "none", "app_downloads", "app_downloads_fdroid", "downloads"]) {
        if (![...b.options].some((o) => o.value === c)) continue;
        set(b, c);
        const [p, q] = [a, b].map((s) => s.getBoundingClientRect());
        if (need(a) > p.width + 1 || need(b) > q.width + 1 || p.right > q.left && p.bottom > q.top && q.right > p.left && q.bottom > p.top || Math.max(p.right, q.right) > innerWidth) out.push([m, c, need(a), p.width, need(b), q.width]);
      }
    }
    return out;
  });
  check(`pickers ${width}: every choice is drawn whole, neither over the other`, !cut.length, cut);
  if (width < 600) check(`tabs ${width}: whole names for a screen reader`, (await Promise.all(["Downloads & Apps", "Fleet & Retention", "Social & Search"].map((n) => page.$(`aria/${n}[role="tab"]`)))).every(Boolean));
  clean(`pickers ${width}`, log);
  await page.close();
}

// --- drawer on a phone, dark ------------------------------------------------------------------
{
  const { page, log } = await open(SEEDED, "dark", [390, 844]);
  await page.click("#open-report");
  await page.waitForFunction(() => document.getElementById("r-frame").srcdoc.length > 1000);
  const o = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    dialogW: document.getElementById("report").getBoundingClientRect().width,
  }));
  check("phone drawer: full width, no overflow", o.overflow <= 0 && o.dialogW <= 390, o);
  await page.screenshot({ path: path.join(OUT, "drawer-dark-390.png") });
  clean("phone drawer", log);
  await page.close();
}

// --- empty store: the drawer still works -------------------------------------------------------
{
  const { page, log } = await open(EMPTY, "dark", [1440, 900]);
  const e = await page.evaluate(() => ({
    banner: document.getElementById("empty").innerText,
    values: Array.from(document.querySelectorAll(".pick-me .k-val")).map((n) => n.textContent),
  }));
  check("empty: banner names both ways to fill the store", e.banner.includes("growth.py snapshot") && e.banner.includes("sync-from-r2"), e.banner);
  check("empty: KPIs show zeros or dashes", e.values.length === 9 && e.values.every((v) => v === "0" || v === "—"), e.values);
  await page.click("#open-report");
  await page.waitForFunction(() => document.getElementById("r-frame").srcdoc.length > 1000);
  check("empty: investor preview renders", true);
  clean("empty interactions", log);
  await page.close();
}

await browser.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
