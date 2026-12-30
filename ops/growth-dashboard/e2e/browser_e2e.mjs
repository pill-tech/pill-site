// Browser end-to-end test for the growth dashboard (headless Chromium via Puppeteer).
// Run in a disposable sandbox or CI VM (it downloads Chromium), not on a workstation:
//   python3 -I -B ops/growth-dashboard/e2e/serve_fixture.py --mode seeded --port 8601 &
//   python3 -I -B ops/growth-dashboard/e2e/serve_fixture.py --mode empty --port 8602 &
//   python3 -I -B ops/growth-dashboard/e2e/serve_fixture.py --mode unsynced --port 8603 &
//   npm i --no-save puppeteer@26.0.0 && node ops/growth-dashboard/e2e/browser_e2e.mjs
// (pinned: an unpinned install once changed click semantics under the drawer test)
// Env: SEEDED (http://127.0.0.1:8601), EMPTY (http://127.0.0.1:8602),
// UNSYNCED (http://127.0.0.1:8603),
// OUT (<os tmpdir>/pill-growth-e2e, so nothing lands in the repo).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import puppeteer from "puppeteer";

const SEEDED = process.env.SEEDED || "http://127.0.0.1:8601";
const EMPTY = process.env.EMPTY || "http://127.0.0.1:8602";
const UNSYNCED = process.env.UNSYNCED || "http://127.0.0.1:8603";
const OUT = path.resolve(process.env.OUT || path.join(os.tmpdir(), "pill-growth-e2e"));
// 1024 and 920 are the narrow two-column band, where cards and the pill.link facts are tightest.
// 1280 is a laptop, where the header takes its second line.
const VIEWPORTS = [[1440, 900], [1280, 800], [1024, 900], [920, 900], [834, 1194], [390, 844]];
fs.mkdirSync(OUT, { recursive: true });

let passed = 0, failed = 0;
function check(name, ok, detail) {
  if (ok) { passed++; console.log("ok   " + name); }
  else { failed++; console.log("FAIL " + name + (detail !== undefined ? "  " + JSON.stringify(detail).slice(0, 400) : "")); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
const ctx = browser.defaultBrowserContext();
for (const base of [SEEDED, EMPTY]) {
  await ctx.overridePermissions(base, ["clipboard-read", "clipboard-write", "clipboard-sanitized-write"]);
}
const bcdp = await browser.target().createCDPSession();
const DL = path.join(OUT, "downloads");
fs.mkdirSync(DL, { recursive: true });
await bcdp.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: DL, eventsEnabled: true });

async function open(base, theme, [width, height], query = "") {
  const page = await browser.newPage();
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

// Layout and spacing measurements, in CSS pixels, taken at the top of the page.
async function layout(page) {
  return page.evaluate(() => {
    const px = (v) => parseFloat(v) || 0;
    const cs = (n) => getComputedStyle(n);
    const box = (n) => n.getBoundingClientRect();
    const shown = (n) => n.getClientRects().length > 0;
    const r1 = (v) => Math.round(v * 10) / 10;
    const spread = (a) => (a.length ? r1(Math.max(...a) - Math.min(...a)) : 0);
    const textBox = (n) => { const r = document.createRange(); r.selectNodeContents(n); return r.getBoundingClientRect(); };
    const main = document.getElementById("main");
    const bar = document.querySelector(".bar");
    const barIn = document.querySelector(".bar-in");
    const wrapRight = box(barIn).right - px(cs(barIn).paddingRight);

    const pairs = [...document.querySelectorAll(".grid2")].map((g) => {
      const cards = [...g.children].filter((c) => c.classList.contains("card"));
      const [a, b] = cards.map(box);
      const [ha, hb] = cards.map((c) => box(c.querySelector(".card-h")).height);
      return {
        cards: cards.map((c) => c.id || c.getAttribute("aria-labelledby")).join("+"),
        sameRow: Math.abs(a.top - b.top) < 1, dh: r1(Math.abs(a.height - b.height)), dHead: r1(Math.abs(ha - hb)),
      };
    });

    // The visible block right before a heading, stepping out of wrappers it opens.
    // Columns of a .split side by side are never "before" each other; once the split
    // stacks to one column, the column above is.
    function before(n) {
      const card = n.closest(".card");
      for (let cur = n; cur && cur !== card; cur = cur.parentElement) {
        if (cur.parentElement && cur.parentElement.classList.contains("split")) {
          const top = box(cur).top;
          const above = [...cur.parentElement.children].filter((c) => c !== cur && shown(c) && box(c).bottom <= top + 0.5);
          if (above.length) return above.reduce((a, b) => (box(b).bottom > box(a).bottom ? b : a));
          continue;
        }
        let p = cur.previousElementSibling;
        while (p && !shown(p)) p = p.previousElementSibling;
        if (p) return p;
      }
      return null;
    }
    const h3 = [...document.querySelectorAll(".card h3")].filter(shown).map((h) => {
      const p = before(h);
      return { text: h.textContent.slice(0, 32), lead: !!p && p.classList.contains("card-h"),
        gap: p ? r1(box(h).top - box(p).bottom) : null, marginTop: px(cs(h).marginTop) };
    });

    // Per visual KPI row: value and detail tops, and the space under the lowest content
    // minus the tile's bottom padding (0 means no empty trailing track).
    const kpiRows = {};
    document.querySelectorAll(".kpi").forEach((k) => {
      const key = Math.round(box(k).top);
      const r = (kpiRows[key] = kpiRows[key] || { v: [], s: [], kids: [], bottom: box(k).bottom, pad: px(cs(k).paddingBottom) });
      r.v.push(box(k.querySelector(".kpi-value")).top);
      const sub = k.querySelector(".kpi-sub");
      if (sub) r.s.push(box(sub).top);
      [...k.children].filter(shown).forEach((c) => r.kids.push(box(c).bottom));
    });
    // How far each row of tiles is from filling the strip's width.
    const strip = box(document.getElementById("kpis"));
    const kpiFill = Object.values([...document.querySelectorAll(".kpi")].reduce((rows, k) => {
      const key = Math.round(box(k).top);
      (rows[key] = rows[key] || []).push(box(k).right);
      return rows;
    }, {})).map((right) => r1(strip.right - Math.max(...right)));
    const kpi = Object.values(kpiRows).map((r) => ({ value: spread(r.v), sub: spread(r.s), padOff: r1(r.bottom - Math.max(...r.kids) - r.pad) }));

    const bars = [...document.querySelectorAll("ol.bars")].filter(shown).map((ol) => {
      const dimLbl = ol.querySelector("li.dim .lbl");
      const tracks = [...ol.querySelectorAll("li:not(.dim) .track")].map(box);
      const vals = [...ol.querySelectorAll("li:not(.dim) .val")];
      const gaps = vals.filter((v) => v.querySelector("small")).map((v) => {
        const t = v.firstChild.nodeType === 3 ? v.firstChild : v.firstElementChild;
        const r = document.createRange(); r.selectNodeContents(t);
        return r1(box(v.querySelector("small")).left - r.getBoundingClientRect().right);
      });
      // The empty note is clipped when its text is wider than its box (old 30% column),
      // or when it scrolls inside a block box.
      const dim = dimLbl ? { clip: r1(textBox(dimLbl).width - box(dimLbl).width),
        scroll: dimLbl.clientWidth > 0 && dimLbl.scrollWidth > dimLbl.clientWidth } : null;
      return { id: ol.id, rows: tracks.length, dim,
        trackL: spread(tracks.map((t) => t.left)), trackR: spread(tracks.map((t) => t.right)),
        valR: spread(vals.map((v) => textBox(v).right)), minValGap: gaps.length ? Math.min(...gaps) : null };
    });

    const charts = [...document.querySelectorAll(".chart")].map((c) => {
      const ticks = [...c.querySelectorAll('text.tick[text-anchor="end"]')].map(box);
      return ticks.length ? r1(Math.min(...ticks.map((t) => t.left)) - box(c).left) : null;
    });

    // Vertical centers of header items that share a row, per row.
    const centerSpread = (sel) => {
      const rows = [];
      [...document.querySelectorAll(sel)].filter(shown).map(box).sort((a, b) => a.top - b.top).forEach((b) => {
        const row = rows.find((r) => b.top < r.bottom - 1);
        if (row) { row.c.push(b.top + b.height / 2); row.bottom = Math.max(row.bottom, b.bottom); }
        else rows.push({ bottom: b.bottom, c: [b.top + b.height / 2] });
      });
      return rows.map((r) => spread(r.c));
    };

    const tallHeads = [...document.querySelectorAll(".tbl th")].filter(shown).filter((h) => box(h).height > 36)
      .map((h) => h.closest("table").id + ":" + h.textContent);
    const heatTh = document.querySelector("#retention thead th");
    const facts = [...document.querySelectorAll("#relay-facts > div")].map(box);
    const factCols = new Set(facts.map((f) => Math.round(f.left))).size;
    const xFacts = [...document.querySelectorAll("#x-facts > div")].map((d) => [...d.children].map((n) => Math.round(box(n).top)));
    const factRows = {};
    document.querySelectorAll("#relay-facts > div").forEach((d) => {
      const key = Math.round(box(d).top);
      (factRows[key] = factRows[key] || []).push(box(d.querySelector("dd")).top);
    });

    return {
      mainPad: [px(cs(main).paddingTop), px(cs(main).paddingBottom)],
      barPad: [px(cs(barIn).paddingTop), px(cs(barIn).paddingBottom)],
      h1Gap: r1(box(document.getElementById("title")).top - box(bar).bottom),
      wrapRight: r1(wrapRight),
      barCenters: centerSpread(".brand > *").concat(centerSpread(".tools > *")),
      // Rows of the header's controls: how many controls each holds and how much of the page's width it takes.
      toolRows: (() => {
        const rows = [];
        [...document.querySelectorAll(".brand, .tools > *")].filter(shown).map((n) => [n, box(n)]).sort((a, b) => a[1].top - b[1].top).forEach(([n, b]) => {
          const mid = b.top + b.height / 2, row = rows.find((r) => mid > r.top && mid < r.bottom);
          if (row) { row.n++; row.w += b.width; row.bottom = Math.max(row.bottom, b.bottom); }
          else rows.push({ top: b.top, bottom: b.bottom, n: 1, w: b.width, brand: n.className === "brand" });
        });
        return rows.map((r) => ({ n: r.n, brand: r.brand, share: r1(r.w / (wrapRight - box(barIn).left - px(cs(barIn).paddingLeft))) }));
      })(),
      brand: [...document.querySelectorAll(".brand > *")].filter(shown).map((n) => ({ cls: n.className, right: r1(box(n).right) })),
      pairs, h3,
      kpi, kpiFill,
      bars, charts,
      heatInset: heatTh ? r1(textBox(heatTh).left - box(document.getElementById("ret-h")).left) : null,
      tallHeads, factCols, factCount: facts.length, factDd: Object.values(factRows).map(spread), xFacts,
    };
  });
}

function checkLayout(name, [width], L, label, opts = {}) {
  check(`${name}: main keeps its vertical padding`, L.mainPad[0] >= 18 && L.mainPad[1] >= 40 && L.h1Gap >= 18, { mainPad: L.mainPad, h1Gap: L.h1Gap });
  check(`${name}: header bar keeps its vertical padding`, L.barPad[0] >= 10 && L.barPad[1] >= 10, L.barPad);
  check(`${name}: brand stays inside the page padding`,
    L.brand.every((b) => b.right <= L.wrapRight + 0.5 && b.right <= width - 14), { wrapRight: L.wrapRight, brand: L.brand });
  check(`${name}: header items share a vertical center per row`, L.barCenters.every((s) => s <= 1), L.barCenters);
  check(`${name}: no header control is left alone on a line`, L.toolRows.every((r) => r.brand || r.n > 1 || r.share > 0.8), L.toolRows);
  check(`${name}: header takes ${width > 1400 ? "one line" : width > 600 ? "two lines" : "at most four lines"}`, L.toolRows.length <= (width > 1400 ? 1 : width > 600 ? 2 : 4), L.toolRows);
  if (width > 900) check(`${name}: paired cards sit side by side`, L.pairs.every((p) => p.sameRow), L.pairs);
  const rows = L.pairs.filter((p) => p.sameRow);
  check(`${name}: paired cards share height and header height`, rows.every((p) => p.dh <= 1 && p.dHead <= 1), rows);
  const lead = L.h3.filter((h) => h.lead), rest = L.h3.filter((h) => !h.lead);
  check(`${name}: lead subheadings sit evenly under the card header`, lead.length > 0 && lead.every((h) => h.gap >= 10 && h.gap <= 18) && Math.max(...lead.map((h) => h.gap)) - Math.min(...lead.map((h) => h.gap)) <= 1, lead);
  check(`${name}: later subheadings keep >=16px above them`, rest.length > 0 && rest.every((h) => h.gap >= 16), rest);
  check(`${name}: every row of KPI tiles is full`, L.kpiFill.length === (width > 760 ? 3 : 5) && L.kpiFill.every((d) => d <= 2), L.kpiFill);
  check(`${name}: KPI values in a row share one baseline`, L.kpi.every((r) => r.value <= 2), L.kpi);
  check(`${name}: KPI details in a row share one line`, L.kpi.every((r) => r.sub <= 1), L.kpi);
  // "All" must leave no empty trailing track; with a change line, a row whose tiles all lack
  // a detail keeps at most the 4px row gap.
  check(`${name}: KPI tiles keep their bottom padding`,
    L.kpi.every((r) => (opts.all ? Math.abs(r.padOff) <= 1 : r.padOff >= -1 && r.padOff <= 5)), L.kpi);
  const dims = L.bars.filter((b) => b.dim !== null);
  if (label === "empty") check(`${name}: empty bar lists show their note`, dims.length > 0, L.bars);
  check(`${name}: empty bar-list note is not clipped`, dims.every((b) => b.dim.clip <= 0.5 && !b.dim.scroll), dims);
  if (label === "seeded") check(`${name}: bar lists compare several rows`,
    ["by-os", "by-format", "intensity"].every((id) => ((L.bars.find((b) => b.id === id) || {}).rows || 0) >= 2), L.bars);
  check(`${name}: bar tracks and values line up in each list`, L.bars.every((b) => b.trackL <= 1 && b.trackR <= 1 && b.valR <= 1), L.bars);
  check(`${name}: share and count are spaced apart`, L.bars.every((b) => b.minValGap === null || b.minValGap >= 4), L.bars);
  check(`${name}: chart y ticks start at the card text edge`, L.charts.every((c) => c !== null && c >= -1 && c <= 6), L.charts);
  check(`${name}: retention table lines up with its heading`, L.heatInset !== null && Math.abs(L.heatInset) <= 1, L.heatInset);
  check(`${name}: table headings stay on one line`, L.tallHeads.length === 0, L.tallHeads);
  check(`${name}: pill.link facts fill whole rows`, L.factCols === (width <= 600 ? 2 : 4) && L.factCount % L.factCols === 0, { cols: L.factCols, n: L.factCount });
  const xRow = (i) => L.xFacts.filter((f) => f[0] === L.xFacts[i][0]);
  check(`${name}: X facts fill whole rows, their lines level`, L.xFacts.length === 4 && xRow(0).length === (width <= 600 ? 2 : 4) &&
    L.xFacts.every((f, i) => xRow(i).every((g) => g.join() === f.join())), L.xFacts);
  check(`${name}: pill.link values in a row share one line`, L.factDd.length > 0 && L.factDd.every((s) => s <= 1), L.factDd);
}

function clean(name, log) {
  check(`${name}: 0 console errors`, log.console.length === 0, log.console);
  check(`${name}: 0 page errors`, log.pageerrors.length === 0, log.pageerrors);
  check(`${name}: 0 failed requests`, log.failed.length === 0, log.failed);
  check(`${name}: 0 external requests`, log.external.length === 0, log.external);
}

// --- every theme x viewport, seeded and empty -------------------------------------------
for (const [label, base] of [["seeded", SEEDED], ["empty", EMPTY]]) {
  for (const theme of ["dark", "light"]) {
    for (const vp of VIEWPORTS) {
      const name = `${label} ${theme} ${vp[0]}x${vp[1]}`;
      const { page, log } = await open(base, theme, vp);
      const m = await page.evaluate(() => ({
        theme: document.documentElement.getAttribute("data-theme"),
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        bodyOverflow: document.body.scrollWidth - window.innerWidth,
        empty: !document.getElementById("empty").hidden,
        kpis: document.querySelectorAll(".kpi").length,
        charts: document.querySelectorAll(".chart svg").length,
        title: document.getElementById("title").textContent,
        meta: document.getElementById("window-meta").textContent,
      }));
      check(`${name}: theme follows the system`, m.theme === theme, m.theme);
      check(`${name}: no horizontal overflow`, m.overflow <= 0 && m.bodyOverflow <= 0, m);
      check(`${name}: 9 KPIs and 2 charts`, m.kpis === 9 && m.charts === 2, m);
      check(`${name}: window ends on the last full day`, m.meta.startsWith("Through 8 Dec 2026 UTC"), m.meta);
      check(`${name}: empty state ${label === "empty" ? "shown" : "hidden"}`, m.empty === (label === "empty"), m.empty);
      const L = await layout(page);
      console.log("measure " + name + " " + JSON.stringify(L));
      checkLayout(name, vp, L, label);
      await page.screenshot({ path: path.join(OUT, `${label}-${theme}-${vp[0]}.png`), fullPage: true });
      clean(name, log);
      await page.close();
    }
  }
}

// --- Today and Live at the narrow sizes -------------------------------------------------------
for (const vp of [[1024, 900], [920, 900], [834, 1194], [390, 844]]) {
  for (const q of ["?days=today", "?days=30&live=1"]) {
    const name = `seeded dark ${q} ${vp[0]}x${vp[1]}`;
    const { page, log } = await open(SEEDED, "dark", vp, q);
    const o = await page.evaluate(() => [document.documentElement.scrollWidth - innerWidth, document.querySelectorAll(".kpi-delta").length, document.getElementById("live-state").textContent]);
    check(`${name}: live, fits, one reference line per KPI`, o[0] <= 0 && o[1] === 9 && o[2].startsWith("Live · synced "), o);
    checkLayout(name, vp, await layout(page), q.includes("today") ? "today" : "seeded");
    await page.screenshot({ path: path.join(OUT, `${q.includes("today") ? "today" : "live"}-dark-${vp[0]}.png`), fullPage: true });
    clean(name, log);
    await page.close();
  }
}

// --- A day no sync has reached is unknown, never 0 --------------------------------------------
{
  const { page, log } = await open(UNSYNCED, "dark", [1440, 900], "?days=today");
  const read = () => page.evaluate(() => ({
    kpis: Array.from(document.querySelectorAll(".kpi")).map((k) => ["value", "delta", "sub"].map((c) => (k.querySelector(".kpi-" + c) || {}).textContent || "")),
    chip: document.getElementById("live-state").textContent, total: document.querySelector("#trend-a [data-total]").textContent,
    shown: Array.from(document.querySelectorAll("main > section")).filter((s) => s.getClientRects().length).map((s) => s.getAttribute("aria-label") || s.getAttribute("aria-labelledby")),
    part: (document.querySelector("#trend-a .line.part") || { getAttribute: () => "" }).getAttribute("points").split(" ").length,
    tip: (document.querySelector("#trend-a .tip") || {}).textContent,
  }));
  const u = await read();
  check("not synced today: unknown, not 0", [0, 1, 2, 3].every((i) => u.kpis[i][0] === "—" && u.kpis[i][2] === "Not synced today") && u.kpis[4][2] === "Not synced today" && u.kpis[5][0] === "28" && u.kpis[5][2] === "Not synced today" && u.kpis[6].join("|") === "1,264|Yesterday —|Not synced today" && u.total === "Today —", u);
  check("not synced today: says so and when it last was", u.chip === "Not synced today · last 9 Dec 03:16 UTC", u.chip);
  check("not synced today: only headlines and charts", u.shown.join() === "Headlines,Daily trends", u.shown);
  check("not synced today: yesterday's part is dashed, today has no point", u.part === 2, u.part);
  await page.evaluate(() => document.querySelector("#trend-a svg").focus());
  check("not synced today: the chart says so", (await read()).tip === "10 Dec not synced—", (await read()).tip);
  await page.screenshot({ path: path.join(OUT, "unsynced-dark-1440.png"), fullPage: true });
  await overview(page, "7");
  check("other periods: every section is back", (await read()).shown.length > 6, (await read()).shown);
  clean("unsynced", log);
  await page.close();
}

// --- "All": no change line, so each KPI tile uses three rows ---------------------------------
for (const vp of [[1440, 900], [1024, 900], [390, 844]]) {
  const name = `seeded all dark ${vp[0]}x${vp[1]}`;
  const { page, log } = await open(SEEDED, "dark", vp, "?days=all");
  const a = await page.evaluate(() => ({ title: document.getElementById("title").textContent, deltas: document.querySelectorAll(".kpi-delta").length }));
  check(`${name}: All loaded without change lines`, a.title === "All time" && a.deltas === 0, a);
  const L = await layout(page);
  console.log("measure " + name + " " + JSON.stringify(L));
  checkLayout(name, vp, L, "seeded", { all: true });
  clean(name, log);
  await page.close();
}

// --- interactions on the seeded store ------------------------------------------------------
{
  const { page, log } = await open(SEEDED, "light", [1440, 900]);
  for (const days of ["today", "7", "30", "90", "all"]) {
    await overview(page, days);
    const s = await page.evaluate(() => ({
      title: document.getElementById("title").textContent,
      checked: document.querySelector('#period [aria-checked="true"]').dataset.days,
      deltas: document.querySelectorAll(".kpi-delta").length,
      url: location.search,
    }));
    check(`period ${days}: selected and loaded`, s.checked === days && s.url.includes("days=" + days), s);
    check(`period ${days}: deltas ${days === "all" ? "hidden" : "shown"}`, days === "all" ? s.deltas === 0 : s.deltas === 9, s.deltas);
    if (days === "all") checkLayout("period all light 1440x900", [1440, 900], await layout(page), "seeded", { all: true });
  }
  await overview(page, "30");

  // Stars synced today: in the headline and the table, named apart, never in the change.
  const stars = () => page.evaluate(() => {
    const k = Array.from(document.querySelectorAll(".kpi")).find((x) => x.querySelector(".kpi-label").textContent === "GitHub stars");
    const cells = (r) => Array.from(r.children).map((c) => c.textContent);
    return {
      value: k.querySelector(".kpi-value").textContent, delta: k.querySelector(".kpi-delta b").textContent,
      sub: k.querySelector(".kpi-sub").textContent,
      row: cells(document.querySelector("#repos tbody tr")), rate: document.getElementById("star-rate").textContent,
      total: document.querySelector("#trend-b [data-total]").textContent,
    };
  });
  await page.click('#trend-b [data-series="stars"]');
  const st = await stars();
  check("stars: headline is the count synced today", st.value === "28" && st.sub === "+1 in window · +3 today", st);
  check("stars: the change compares full days only", st.delta === "+150.0%", st);
  check("stars: table shows the count synced today", st.row.slice(1, 3).join() === "28,15" && st.rate === "0.03 stars/d · +3 today", st);
  check("stars: chart holds full days only", st.total === "Total 1", st);
  await page.click('#trend-b [data-series="downloads"]');

  // The X account: the headline as last read, the window's own figures beside it, promotion apart.
  const xs = () => page.evaluate(() => {
    const text = (id) => document.getElementById(id).textContent, k = [...document.querySelectorAll(".kpi")].find((n) => n.querySelector(".kpi-label").textContent === "X followers");
    return { kpi: ["value", "delta", "sub"].map((c) => k.querySelector(".kpi-" + c).textContent).join("|"), synced: text("x-synced"),
      facts: [...document.querySelectorAll("#x-facts > div")].map((d) => [...d.children].map((n) => n.textContent).join("|")),
      kinds: [...document.querySelectorAll("#x-kinds li")].map((li) => li.querySelector(".lbl").textContent + " " + (li.querySelector(".val") || { textContent: "" }).textContent).join("|"),
      share: [...document.querySelectorAll("#x-kinds .track")].map((t) => Math.round(100 * t.querySelector(".fg").getBoundingClientRect().width / t.getBoundingClientRect().width)),
      engagements: text("x-engagements"), promoted: document.getElementById("x-promoted-wrap").hidden ? "" : text("x-promoted"), foot: text("foot"),
      a: document.querySelector("#trend-a [data-total]").textContent, b: document.querySelector("#trend-b [data-total]").textContent,
      name: document.querySelector("#trend-b .chart svg").getAttribute("aria-label"), lines: ["a", "b"].map((t) => document.querySelectorAll(`#trend-${t} .line:not(.part)`).length), part: ["a", "b"].map((t) => document.querySelectorAll(`#trend-${t} .part`).length) };
  });
  const chart = async (a, b) => { await page.click(`#trend-a [data-series="${a}"]`); await page.click(`#trend-b [data-series="${b}"]`); await page.evaluate(() => scrollTo(0, 0)); };
  await chart("x_impressions", "x_followers");
  const x1 = await xs();
  check("x: headline as last read, change on full days", x1.kpi === "1,264|+20.0% vs prior 30d|+210 in window · +5 today" && x1.synced === "Last synced 9 Dec 06:05 UTC", x1);
  check("x: the card gives the window's figures and the days read", x1.facts.join(" / ") === "Followers|1,264|+210 in window · +5 today / Posts|79|+30 in window / Impressions|12,360|Content · 29 of 30 days / Profile visits|174|203 new follows", x1.facts);
  check("x: engagements by kind, promoted impressions apart", x1.engagements === "Total 580" && x1.kinds === "Likes 232|Replies 87|Reposts 58|Bookmarks 116" && x1.promoted === "33,000 · not in Content" && x1.share.join() === "40,15,10,20", x1);
  check("x: charts sum impressions, give followers' net change, and break at the day nobody read", x1.a === "Total 12,360" && x1.b === "Net +210" && x1.name.includes(", last 1,259, peak 1,259") && x1.lines.join() === "2,2" && x1.part.join() === "0,0", x1);
  check("x: the footer says when it was read, and no sync is blamed", x1.foot.includes("X (@pilldotdev) 9 Dec 06:05 UTC") && !/skipped:[^·]*\bx\b/.test(x1.foot), x1.foot);
  await (await page.$('section[aria-labelledby="x-h"]')).screenshot({ path: path.join(OUT, "x-card.png") });
  await (await page.$("#trend-b")).screenshot({ path: path.join(OUT, "x-followers-chart.png") });
  await chart("pageviews", "downloads");

  // Live: today counted in every section, and the change on full days only.
  const look = () => page.evaluate(() => {
    const kpis = {};
    document.querySelectorAll(".kpi").forEach((k) => {
      const t = (c) => (k.querySelector(c) || {}).textContent || "";
      kpis[t(".kpi-label")] = [t(".kpi-value"), t(".kpi-delta"), t(".kpi-sub")];
    });
    const chip = document.getElementById("live-state"), off = document.querySelector('#mode [data-live="0"]');
    return {
      kpis, title: document.getElementById("title").textContent, meta: document.getElementById("window-meta").textContent,
      chip: chip.textContent, marked: chip.hasAttribute("data-live"), url: location.search, off: off.disabled,
      on: document.querySelector('#mode [aria-checked="true"]').dataset.live,
      total: document.querySelector("#trend-a [data-total]").textContent,
      part: document.querySelectorAll("#trend-a .line.part, #trend-a .dot.part").length,
      hubs: document.querySelector("#relay-facts dt").textContent, ret: document.getElementById("ret-caption").textContent,
      search: document.getElementById("search-through").textContent,
      engines: Array.from(document.querySelectorAll("#engines tbody tr")).map((r) => Array.from(r.children).map((c) => c.textContent).join("|")),
      over: document.documentElement.scrollWidth - innerWidth,
    };
  });
  const press = async (sel, want) => {
    await Promise.all([page.waitForResponse((r) => r.url().includes(want) && r.status() === 200), page.click(sel)]);
    await page.waitForFunction(() => document.getElementById("main").getAttribute("aria-busy") === "false");
    return look();
  };
  const done = await look();
  check("complete: no live marks", done.chip === "Complete · synced 9 Dec 03:16 UTC" && !done.marked && done.part === 0 && done.on === "0" && !done.off && done.hubs === "Last full day" && done.meta === "Through 8 Dec 2026 UTC · 30 full days vs 10 Oct–8 Nov", done);
  const live = await press('#mode [data-live="1"]', "live=1");
  check("live: ends today and says when it was synced", live.meta === "Through 9 Dec 2026 UTC · 29 full days vs 12 Oct–9 Nov" && live.chip === "Live · synced 9 Dec 03:16 UTC" && live.marked && live.url.includes("live=1"), live);
  check("live: today is in the figures, not in the change", live.kpis.Pageviews.join("|") === "180|+50.0% vs prior 29d|" && live.kpis["GitHub stars"].join("|") === "28|+150.0% vs prior 29d|+4 in window", live.kpis);
  check("live: the chart marks today as partial", live.part === 2 && live.total === "Total 180", live);
  await chart("x_impressions", "x_followers");
  const x2 = await xs();
  await chart("pageviews", "downloads");
  check("live: X counts today, its impressions so far dashed, its followers whole", x2.kpi === "1,264|+19.2% vs prior 29d|+208 in window" && x2.a === "Total 12,124" && x2.b === "Net +208" && x2.part.join() === "2,0", x2);
  check("live: sections name what they hold", live.hubs === "Today" && live.ret.includes("Rates through 8 Dec 2026") && live.search === "Google to 2 Dec · Bing no data", live);
  await page.screenshot({ path: path.join(OUT, "live-30-light-1440.png"), fullPage: true });
  check("search: an engine with no data is unknown, not 0", live.engines[0].startsWith("Google|12|") && live.engines[1] === "Bing|—|—|—|—", live.engines);
  const now = await press('[data-days="today"]', "days=today");
  check("search: today is not reported yet, so unknown", now.engines[0] === "Google|—|—|—|—", now.engines);
  check("today: figures, yesterday for reference, no change", now.title === "Today" && now.kpis.Pageviews.join("|") === "30|Yesterday 0|" && now.kpis["GitHub stars"].join("|") === "28|Yesterday 25|+3 today" && !Object.values(now.kpis).some((k) => k[1].includes("%") && !k[1].startsWith("Yesterday")), now.kpis);
  check("today: always live, seven days in the chart", now.on === "1" && now.off && now.part === 2 && now.total === "Today 30" && now.over <= 0, now);
  checkLayout("today light 1440x900", [1440, 900], await layout(page), "today");
  await page.screenshot({ path: path.join(OUT, "today-light-1440.png"), fullPage: true });
  const back = await press('[data-days="30"]', "days=30");
  check("leaving today keeps the chosen mode", back.on === "1" && !back.off && back.marked, back);
  await press('#mode [data-live="0"]', "days=30");

  const mainText = () => page.evaluate(() => document.getElementById("main").innerText.toLowerCase());
  check("public scope: no redpill anywhere in the page body", !(await mainText()).includes("redpill"));
  check("public scope: pill.link caption shown", await page.evaluate(() => !document.getElementById("relay-note").hidden));
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("scope=all") && r.status() === 200),
    page.click('[data-scope="all"]'),
  ]);
  await page.waitForFunction(() => document.getElementById("main").getAttribute("aria-busy") === "false");
  check("all scope: redpill rows appear in active installs",
    await page.evaluate(() => document.getElementById("fleet").innerText.toLowerCase().includes("redpill")));
  check("all scope: pill.link caption hidden", await page.evaluate(() => document.getElementById("relay-note").hidden));
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("scope=public") && r.status() === 200),
    page.click('[data-scope="public"]'),
  ]);
  await page.waitForFunction(() => document.getElementById("main").getAttribute("aria-busy") === "false");

  const rateNow = () => page.evaluate(() => document.querySelector("#retention tr.all .cell").textContent);
  const exact = await rateNow();
  await page.click('[data-mode="rate_on_or_after"]');
  const ret = await page.evaluate(() => ({
    rate: document.querySelector("#retention tr.all .cell").textContent,
    on: document.querySelector('[data-mode="rate_on_or_after"]').getAttribute("aria-checked"),
  }));
  check("retention toggle: on or after day N", ret.on === "true" && ret.rate !== exact, { exact, ret });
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
    referrer: document.getElementById("referrers").innerText,
    queries: document.getElementById("queries").innerText,
  }));
  check("XSS: no alert ran, no script element injected", x.alerts === 0 && x.scripts === 0, x);
  check("XSS: referrer payload shown as text", x.referrer.includes('<script>alert("xss")</script>'), x.referrer);
  check("XSS: search query payload shown as text", x.queries.includes("<script>alert(1)</script>"), x.queries);

  // Inbound links: one row per short link, named by its slug, credited by its utm_source.
  const inb = await page.evaluate(() => {
    const t = document.getElementById("inbound");
    const box = (n) => n.getBoundingClientRect();
    const rows = [...t.querySelectorAll("tbody tr")].map((r) => [...r.cells].map((c) => c.textContent));
    const card = t.closest(".card");
    return { head: [...t.querySelectorAll("thead th")].map((h) => h.textContent), rows,
      inside: box(t).left >= box(card).left - 0.5 && box(t).right <= box(card).right + 0.5,
      edge: Math.round(box(t).left - box(document.getElementById("utm")).left) };
  });
  check("inbound: table has its header", inb.head.join("|") === "Link|Clicks|Pageviews|Downloads|Email links", inb.head);
  check("inbound: /x, /via and /nl rows, no phantom /newsletter row",
    inb.rows.length === 3 && inb.rows[0].join("|") === "/x|1,234|2,048|87|5" && inb.rows[1].join("|") === "/via|42|30|3|0" &&
      inb.rows[2].join("|") === "/nl|9|12|0|0", inb.rows);
  check("inbound: table sits inside its card, aligned with the UTM table", inb.inside && Math.abs(inb.edge) <= 1, inb);

  // Inbound campaigns: one row per link and campaign, with its channel.
  const camp = await page.evaluate(() => {
    const t = document.getElementById("inbound-campaigns");
    const box = (n) => n.getBoundingClientRect();
    const card = t.closest(".card");
    return { head: [...t.querySelectorAll("thead th")].map((h) => h.textContent),
      rows: [...t.querySelectorAll("tbody tr")].map((r) => [...r.cells].map((c) => c.textContent)),
      inside: box(t).left >= box(card).left - 0.5 && box(t).right <= box(card).right + 0.5,
      edge: Math.round(box(t).left - box(document.getElementById("inbound")).left) };
  });
  check("inbound campaigns: table has its header", camp.head.join("|") === "Link|Channel|Clicks|Pageviews|Downloads|Email links", camp.head);
  check("inbound campaigns: /x, /via/acme and /nl rows",
    camp.rows.length === 3 && camp.rows[0].join("|") === "/x|X|1,234|2,048|87|5" && camp.rows[1].join("|") === "/via/acme|Partner|42|30|3|0" &&
      camp.rows[2].join("|") === "/nl|newsletter|9|12|0|0", camp.rows);
  check("inbound campaigns: inside its card, aligned with the inbound table", camp.inside && Math.abs(camp.edge) <= 1, camp);

  // Funnel actions: every pair with what happened; one pair with every defined action, zeros included.
  const actions = () => page.evaluate(() => {
    const t = document.getElementById("funnel-actions"), card = t.closest(".card"), box = (n) => n.getBoundingClientRect();
    return { head: [...t.querySelectorAll("thead th")].map((h) => h.textContent),
      rows: [...t.querySelectorAll("tbody tr")].map((r) => [...r.cells].map((c) => c.textContent).join("|")),
      totals: Object.fromEntries([...document.querySelectorAll("#fa-totals > div")].map((d) => [d.firstChild.textContent, d.lastChild.textContent])),
      note: document.getElementById("fa-note").hidden ? "" : document.getElementById("fa-note").textContent,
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

  // Counts that once read wrong: a download is a person, GitHub beside it, tunnels per pair.
  const counts = () => page.evaluate(() => {
    const facts = (id) => Object.fromEntries([...document.querySelectorAll(`#${id} > div`)].map((d) => [d.querySelector("dt").textContent, d.querySelector("dd").textContent]));
    const list = (id) => [...document.querySelectorAll(`#${id} li`)].map((li) => li.querySelector(".lbl").textContent + " " + li.querySelector(".val").textContent);
    const text = (n) => n.textContent.replaceAll("\u00a0", " ");
    const kpi = [...document.querySelectorAll(".kpi")].find((k) => k.querySelector(".kpi-label").textContent === "Unique downloads");
    const step = [...document.querySelectorAll("#funnel li")].find((li) => li.querySelector("b").textContent === "Downloads");
    return {
      kpi: [kpi.querySelector(".kpi-value").textContent, text(kpi.querySelector(".kpi-sub"))],
      tab: document.querySelector('#trend-b [data-series="downloads"]').textContent, chart: document.querySelector("#trend-b [data-total]").textContent,
      chartName: document.querySelector("#trend-b .chart svg").getAttribute("aria-label"),
      funnel: [step.querySelector(".stage span").textContent, step.querySelector(".n").textContent],
      card: [document.getElementById("dl-h").textContent, text(document.getElementById("dl-total"))],
      tarball: document.getElementById("tarball").textContent, format: list("by-format"),
      relay: facts("relay-facts"), os: list("by-os"), gh: list("gh-files"), page: document.getElementById("main").innerText,
      stores: [...document.querySelectorAll("#store-clicks .group-h")].map((g) => [...g.children].map((n) => n.textContent).join("|")),
      intent: text([...document.querySelectorAll(".kpi")].find((k) => k.querySelector(".kpi-label").textContent === "Download intent (website)").querySelector(".kpi-sub")),
      ghTotal: document.getElementById("gh-files-total").textContent, links: document.getElementById("inbound-campaigns").innerText + document.getElementById("fa-campaign").innerText,
    };
  });
  const c1 = await counts();
  check("downloads: people, not requests; GitHub and manifests left out", c1.kpi.join("|") === "1,276|Daily unique sum · 6 via Homebrew", c1.kpi);
  check("downloads: chart, funnel and card give the headline's figure", c1.tab === "Unique downloads" && c1.chart === "Total 1,276" && c1.chartName.startsWith("Unique downloads, 9 Nov to 8 Dec, total 1,276,") &&
    c1.funnel.join("|") === "Unique downloads|1,276" && c1.card.join("|") === "Unique downloads|Total 1,276 · 6 via Homebrew", c1);
  check("downloads: split by system and format, no bar above the total", c1.os.join("|") === "Linux 1,234|macOS 36|Windows 9" && c1.format.join("|") === "tar.gz 1,234|dmg 36|zip 9" &&
    c1.tarball === "Tarballs · macOS 0 · Linux 1,234 · ratio 0", c1);
  check("downloads: no count of requests anywhere on the page", !/Fetches|Confirmed|Up to|4,996|4,936|5,206/.test(c1.page) && !c1.page.includes("1,279"), c1.page.match(/.{20}(Fetches|Confirmed|Up to|4,996|4,936|5,206|1,279).{20}/));
  check("downloads: App Store clicks stand apart, in no download figure", c1.stores.join() === ["App Store clicks /dl/ios|57", "F-Droid clicks footer|13", "Xiaomi GetApps clicks footer|2"].map((l) => l + " · not in total").join() && c1.intent.includes(" 12 desktop /dl · "), [c1.stores, c1.intent]);
  check("downloads: GitHub's files stand apart with their own sum", c1.ghTotal === "17 · not in total" && c1.gh.join("|") === "macOS 11|Linux 6", c1);
  check("relay: no tunnels per pair in Public", c1.relay["Tunnels per pair"] === "—" && !("Pair to tunnel" in c1.relay), c1.relay);
  check("inbound: a scanner's probe is no campaign", !c1.links.includes(".env"), c1.links);
  await (await page.$('article[aria-labelledby="dl-h"]')).screenshot({ path: path.join(OUT, "downloads-card.png") });
  await press('#scope [data-scope="all"]', "scope=all");
  const c2 = await counts();
  check("relay: tunnels per pair is a multiple, not a rate", c2.relay["Tunnels per pair"] === "78.9×", c2.relay);
  await (await page.$('article[aria-labelledby="relay-h"]')).screenshot({ path: path.join(OUT, "relay-card.png") });
  await press('#scope [data-scope="public"]', "scope=public");

  // Sync now (stub runner on the fixture server)
  // The result must still be on screen after the reload the sync triggers.
  await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/api/sync")),
    page.waitForResponse((r) => r.url().includes("/api/overview") && r.status() === 200),
    page.click("#sync"),
  ]);
  await page.waitForFunction(() => document.getElementById("main").getAttribute("aria-busy") === "false" && document.getElementById("sync").textContent === "Sync now");
  await sleep(300);
  check("sync: result names the skipped source and survives the reload",
    (await page.evaluate(() => document.getElementById("notice").textContent)) === "Synced · skipped: bing",
    await page.evaluate(() => document.getElementById("notice").textContent));
  const foot = await page.evaluate(() => document.getElementById("foot").innerText);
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
    archive: document.getElementById("archive").textContent,
    values: Array.from(document.querySelectorAll(".kpi-value")).map((n) => n.textContent),
  }));
  check("empty: banner names both ways to fill the store", e.banner.includes("growth.py snapshot") && e.banner.includes("sync-from-r2"), e.banner);
  check("empty: KPIs show zeros or dashes", e.values.every((v) => v === "0" || v === "—"), e.values);
  await page.click("#open-report");
  await page.waitForFunction(() => document.getElementById("r-frame").srcdoc.length > 1000);
  check("empty: investor preview renders", true);
  clean("empty interactions", log);
  await page.close();
}

await browser.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
