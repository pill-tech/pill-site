// Browser end-to-end test for the growth dashboard (headless Chromium via Puppeteer).
// Run on a Linux sandbox, never on the a local workstation:
//   python3 -I -B ops/growth-dashboard/e2e/serve_fixture.py --mode seeded --port 8601 &
//   python3 -I -B ops/growth-dashboard/e2e/serve_fixture.py --mode empty --port 8602 &
//   npm i --no-save puppeteer && node ops/growth-dashboard/e2e/browser_e2e.mjs
// Env: SEEDED (http://127.0.0.1:8601), EMPTY (http://127.0.0.1:8602),
// OUT (<os tmpdir>/pill-growth-e2e, so nothing lands in the repo).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import puppeteer from "puppeteer";

const SEEDED = process.env.SEEDED || "http://127.0.0.1:8601";
const EMPTY = process.env.EMPTY || "http://127.0.0.1:8602";
const OUT = path.resolve(process.env.OUT || path.join(os.tmpdir(), "pill-growth-e2e"));
const VIEWPORTS = [[1440, 900], [834, 1194], [390, 844]];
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
      check(`${name}: 8 KPIs and 2 charts`, m.kpis === 8 && m.charts === 2, m);
      check(`${name}: window ends on the last full day`, m.meta.includes("Through 2026-12-08"), m.meta);
      check(`${name}: empty state ${label === "empty" ? "shown" : "hidden"}`, m.empty === (label === "empty"), m.empty);
      await page.screenshot({ path: path.join(OUT, `${label}-${theme}-${vp[0]}.png`), fullPage: true });
      clean(name, log);
      await page.close();
    }
  }
}

// --- interactions on the seeded store ------------------------------------------------------
{
  const { page, log } = await open(SEEDED, "light", [1440, 900]);
  for (const days of ["7", "30", "90", "all"]) {
    await overview(page, days);
    const s = await page.evaluate(() => ({
      title: document.getElementById("title").textContent,
      checked: document.querySelector('#period [aria-checked="true"]').dataset.days,
      deltas: document.querySelectorAll(".kpi-delta").length,
      url: location.search,
    }));
    check(`period ${days}: selected and loaded`, s.checked === days && s.url.includes("days=" + days), s);
    check(`period ${days}: deltas ${days === "all" ? "hidden" : "shown"}`, days === "all" ? s.deltas === 0 : s.deltas === 8, s.deltas);
  }
  await overview(page, "30");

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

  await page.click('[data-mode="rate_on_or_after"]');
  const ret = await page.evaluate(() => ({
    cap: document.getElementById("ret-caption").textContent,
    on: document.querySelector('[data-mode="rate_on_or_after"]').getAttribute("aria-checked"),
  }));
  check("retention toggle: on or after day N", ret.on === "true" && ret.cap.startsWith("Active on any day from day N on"), ret);
  await page.click('[data-mode="rate"]');
  check("retention toggle: back to exact day", (await page.evaluate(() => document.getElementById("ret-caption").textContent)).startsWith("Active exactly N days"));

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
    (await page.evaluate(() => document.getElementById("notice").textContent)) === "Synced. Skipped: bing.",
    await page.evaluate(() => document.getElementById("notice").textContent));
  const foot = await page.evaluate(() => document.getElementById("foot").innerText);
  check("footer names skipped and failed sources", foot.includes("skipped: bing") && foot.includes("failed: gsc"), foot);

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
  check("drawer: preview rendered", d0.frameText.includes("pill.dev growth update"));

  const h1 = htmlReqs();
  await page.click("#r-title", { clickCount: 3 });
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
  check("copy Markdown: confirmation shown", (await page.evaluate(() => document.getElementById("r-status").textContent)) === "Markdown copied.");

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
