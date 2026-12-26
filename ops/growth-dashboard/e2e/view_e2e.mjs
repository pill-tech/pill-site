// The Growth View (view/growth.html) in Pill's own runtime: its linter, then the page drawn at the widths
// a View is seen at, in Dark and Light, with every download figure on it held to the dataset's. Run it in
// a disposable sandbox or CI VM (it downloads Chromium), after a change to the View or before publishing
// one. PILL is a checkout of pill-tech/pill:
//   python3 -I -B ops/growth-dashboard/e2e/serve_fixture.py --mode seeded --view-data /tmp/view.json
//   npm i --no-save puppeteer@26.0.0 esbuild@0.25.0
//   PILL=../pill DATA=/tmp/view.json node ops/growth-dashboard/e2e/view_e2e.mjs
// DATA is {overview, report?}: what `views.py growth_overview` prints, and a report action's answer. Env:
// HTML (the page to draw, view/growth.html by default), OUT (<os tmpdir>/pill-growth-view) for pictures.
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import esbuild from "esbuild";
import puppeteer from "puppeteer";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(process.env.PILL || "../pill", "pill/client/app");
const HTML = fs.readFileSync(process.env.HTML || path.join(HERE, "../view/growth.html"), "utf8");
const DATA = JSON.parse(fs.readFileSync(process.env.DATA, "utf8"));
const OUT = path.resolve(process.env.OUT || path.join(os.tmpdir(), "pill-growth-view"));
const WIDTHS = [960, 700, 390, 340];
fs.mkdirSync(OUT, { recursive: true });

let passed = 0, failed = 0;
function check(name, ok, detail) {
  if (ok) { passed++; console.log("ok   " + name); }
  else { failed++; console.log("FAIL " + name + (detail !== undefined ? "  " + JSON.stringify(detail).slice(0, 600) : "")); }
}

// The app's runtime as it is, and a page that stands in for the app around it.
const runtime = (await esbuild.build({
  entryPoints: [path.join(APP, "src/sidebar-pages/index.ts")], bundle: true, write: false, format: "esm", target: "esnext",
  plugins: [{ name: "raw", setup(b) {
    b.onResolve({ filter: /\?raw$/ }, (a) => ({ path: path.join(a.resolveDir, a.path.slice(0, -4)), namespace: "raw" }));
    b.onLoad({ filter: /.*/, namespace: "raw" }, (a) => ({ contents: fs.readFileSync(a.path, "utf8"), loader: "text" }));
  } }],
})).outputFiles[0].text;
const face = (family, file, weight) => `@font-face{font-family:"${family}";src:url(data:font/woff2;base64,${fs.readFileSync(path.join(HERE, "../static/fonts", file)).toString("base64")}) format("woff2");font-weight:${weight}}`;
const FONTS = face("Instrument Sans", "InstrumentSans-latin.woff2", "400 700") + face("JetBrains Mono", "JetBrainsMono-latin.woff2", "100 800");
const HOST = `<!doctype html><meta charset="utf-8"><style>body{margin:0}#stage{height:800px}iframe{display:block;border:0;width:100%;height:100%}</style><div id="stage"></div>
<script type="module">
import { mountPage, lintPage, kitCss } from "/runtime.js";
window.lint = lintPage;
window.start = (o) => {
  const said = window.said = { ready: false, faults: [], runs: [] };
  const dataset = { name: "growth_overview", state: "fresh", data: o.overview };
  const host = { actions: {
    cached: () => dataset, subscribe: () => () => {},
    run: (name) => { said.runs.push(name); return name === "growth_investor_report" ? { state: "ran", data: o.report } : { state: "fresh", dataset: name, bytes: 1, ms: 1 }; },
  }, toast: () => null, clipboard: { write: () => true } };
  window.mount = mountPage({ parent: document.getElementById("stage"), html: o.html, kitCss, fontCss: o.fonts, host, theme: o.theme, memberStore: false, pageAuth: false,
    onReady: () => { said.ready = true; }, onFault: (f) => said.faults.push(f) }, { doc: document, win: window });
};
</script>`;
const server = http.createServer((req, res) => {
  const send = (type, body) => { res.writeHead(200, { "content-type": type }); res.end(body); };
  if (req.url === "/runtime.js") return send("text/javascript", runtime);
  if (req.url === "/sandbox/frame.html") return send("text/html", fs.readFileSync(path.join(APP, "public/sandbox/frame.html")));
  return send("text/html", HOST);
}).listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));
const browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });

async function open(width, mode, overview = DATA.overview) {
  const page = await browser.newPage();
  const phone = width < 600;
  await page.setViewport({ width, height: 844, deviceScaleFactor: 2 });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(() => window.start);
  await page.evaluate((o) => window.start(o), { html: HTML, fonts: FONTS, overview, report: DATA.report,
    theme: { mode, frame: phone ? "phone" : "desk", pointer: phone ? "coarse" : "fine", safeB: 0, kb: 0 } });
  await page.waitForFunction(() => window.said.ready || window.said.faults.length, { timeout: 15000 });
  const frame = page.frames().find((f) => f.url().includes("/sandbox/frame.html"));
  await frame.evaluate(() => document.fonts.ready.then(() => undefined));
  return { page, frame };
}

// The whole page in one picture: the frame made as tall as what it holds.
async function shoot(page, frame, name) {
  await page.evaluate(() => { document.getElementById("stage").style.height = "800px"; });
  const h = await frame.evaluate(() => document.documentElement.scrollHeight);
  await page.evaluate((px) => { document.getElementById("stage").style.height = px + "px"; }, h);
  await new Promise((r) => setTimeout(r, 200));
  await page.screenshot({ path: path.join(OUT, name + ".png"), fullPage: true });
}

// Every place the View gives a download figure.
const look = (frame) => frame.evaluate(() => {
  const text = (n) => (n ? n.textContent.replaceAll("\u00a0", " ").trim() : null), $ = (id) => document.getElementById(id);
  const kpi = [...document.querySelectorAll(".gr-kpi")].find((k) => text(k.querySelector(".gr-kpi-lbl")) === "Unique downloads");
  const step = [...document.querySelectorAll("#gr-funnel li")].find((li) => text(li.querySelector("b")) === "Downloads");
  const bars = (id) => [...document.querySelectorAll(`#${id} .gr-bar-row`)].map((li) => text(li.querySelector("b")) + " " + text(li.querySelector(".gr-bar-val"))).join("|");
  const cut = [kpi, $("gr-trend-b"), document.querySelector("article[aria-labelledby=gr-dl-h]")].flatMap((n) => (n ? [...n.querySelectorAll("*")] : []))
    .concat([...document.querySelectorAll(".gr-kpi-lbl, .gr-kpi-sub")]).filter((n) => n.clientWidth > 0 && n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).overflowX === "hidden" && text(n)).map((n) => n.className + ": " + text(n));
  return {
    kpi: kpi && ["val", "delta", "sub"].map((c) => text(kpi.querySelector(".gr-kpi-" + c)) || ""),
    tab: text(document.querySelector('#gr-seg-b [data-series="downloads"]')), chart: text($("gr-total-b")), readout: text(document.querySelector("#gr-chart-b .u-chart-readout")),
    funnel: step && [text(step.querySelector(".gr-bar-lbl > span")), text(step.querySelector(".gr-bar-val"))],
    card: [text($("gr-dl-h")), text($("gr-dl-total"))], os: bars("gr-by-os"), arch: bars("gr-by-arch"), format: bars("gr-by-format"), tarball: text($("gr-tarball")),
    github: [text($("gr-gh-files-total")), bars("gr-gh-files")], ink: ["gr-by-os", "gr-gh-files"].map((id) => { const f = document.querySelector(`#${id} .gr-fill`); return f && getComputedStyle(f).backgroundColor; }), labels: [...document.querySelectorAll(".gr-kpi-lbl")].map(text), page: document.body.innerText,
    over: document.documentElement.scrollWidth - innerWidth, cut,
  };
});
const press = (frame, sel) => frame.evaluate((s) => document.querySelector(s).click(), sel);

// What the dataset says of one window, in the View's words.
const num = (n) => new Intl.NumberFormat("en-US").format(n);
const OS = { macos: "macOS", linux: "Linux", windows: "Windows" };
function told(o) {
  const dl = o.metrics.downloads, f = o.metrics.fleet, total = num(dl.unique_downloads);
  const brew = dl.homebrew_downloads ? num(dl.homebrew_downloads) + " via Homebrew" : "";
  const words = (...w) => w.filter(Boolean).join(" · "), list = (key, by) => dl[key].map((x) => `${(by === "os" && OS[x.os]) || x[by] || "unknown"} ${num(x.downloads)}`).join("|");
  return { total, brew, sub: words("Daily unique sum", brew), card: words("Total " + total, brew), os: list("by_os", "os"), arch: list("by_arch", "arch"), format: list("by_format", "format"),
    tarball: `Tarballs · macOS ${num(f.tarball_macos)} · Linux ${num(f.tarball_linux)}`, github: `${num(dl.github_release_downloads)} · not in total|${list("github_release_by_os", "os")}` };
}
const REQUESTS = /\bFetches\b|Confirmed|Up to |, up to/;             // how a count of requests was once named
const month = told(DATA.overview.scopes.public["30"]), now = DATA.overview.live.public.today, today = told(now);
for (const mode of ["dark", "light"]) {
  for (const width of WIDTHS) {
    const name = `${mode} ${width}`;
    const { page, frame } = await open(width, mode);
    if (mode === "dark" && width === WIDTHS[0]) {
      const found = await page.evaluate((h) => window.lint(h), HTML);
      check("Pill's linter: 0 findings", found.length === 0, found);
    }
    const v = await look(frame);
    check(`${name}: the headline is unique downloads`, v.kpi && v.kpi[0] === month.total && v.kpi[2] === month.sub, v.kpi);
    check(`${name}: chart, funnel and card give the same figure`, v.tab === "Unique downloads" && v.chart === `Total ${month.total}` && /Unique downloads/.test(v.readout) &&
      v.funnel.join("|") === `Unique downloads|${month.total}` && v.card.join("|") === `Unique downloads|${month.card}`, v);
    check(`${name}: the splits are the dataset's`, v.os === month.os && v.arch === month.arch && v.format === month.format && v.tarball.startsWith(month.tarball), v);
    check(`${name}: GitHub's files stay apart, a tone back`, v.github.join("|") === month.github && (!v.ink[0] || !v.ink[1] || v.ink[0] !== v.ink[1]), [v.github, v.ink]);
    check(`${name}: no count of requests`, !REQUESTS.test(v.page), v.page.match(REQUESTS));
    check(`${name}: the other KPIs as they were`, v.labels.join("|") === "Visitor-days|Pageviews|Download intent (website)|Unique downloads|Monthly active installs|GitHub stars|Remote hubs, monthly|Hub D30 retention", v.labels);
    check(`${name}: the page fits, and no KPI or download text is cut`, v.over <= 0 && v.cut.length === 0, [v.over, v.cut]);
    await shoot(page, frame, `view-${mode}-${width}`);

    await press(frame, '#gr-period [data-days="today"]');
    const t = await look(frame), y = now.kpis.find((k) => k.key === "downloads").previous;
    check(`${name}: Today has yesterday beside it`, t.kpi.join("|") === [today.total, `Yesterday ${y === null ? "—" : num(y)}`, today.brew].join("|") && t.chart === `Today ${today.total}` &&
      t.card[1] === today.card && t.os === today.os && t.over <= 0, t);
    await shoot(page, frame, `view-today-${mode}-${width}`);
    await press(frame, '#gr-period [data-days="30"]');

    if (DATA.report) {
      await press(frame, "#gr-toggle-report");
      await frame.waitForFunction(() => !document.getElementById("gr-r-md").hidden, { timeout: 5000 });
      const md = await frame.evaluate(() => document.getElementById("gr-r-md").textContent);
      check(`${name}: the investor report gives the same figure`, md.includes(`| Unique downloads | ${month.total} |`) && md.includes(`**Downloads**: ${month.total} (unique downloads, `) && !REQUESTS.test(md), md.slice(0, 900));
    }
    const said = await page.evaluate(() => ({ ...window.said, ...window.mount.diagnostics() }));
    check(`${name}: no error, no needless reload`, !said.faults.length && !said.errors.length && said.runs.join() === (DATA.report ? "growth_investor_report" : ""), said);
    await page.close();
  }
}

// A dataset from before unique downloads counted requests: read again as the View opens.
{
  const old = structuredClone(DATA.overview);
  for (const set of [old.scopes, old.live]) for (const scope of Object.values(set)) for (const o of Object.values(scope)) delete o.metrics.downloads.unique_downloads;
  const { page } = await open(960, "dark", old);
  await page.waitForFunction(() => window.said.runs.length > 0, { timeout: 5000 }).catch(() => {});
  const runs = await page.evaluate(() => window.said.runs);
  check("a dataset from before is refreshed on opening", runs.join() === "growth_overview", runs);
}

await browser.close();
server.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
