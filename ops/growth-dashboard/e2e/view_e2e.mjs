// The Growth View (view/growth.html) in Pill's own runtime: its linter, then every place of the page drawn at
// the widths a View is seen at, in Dark and Light, each figure held to the dataset's, and each tile, tab, key and
// choice tried. Run it in a disposable sandbox or CI VM (it downloads Chromium), after a change to the View or
// before publishing one. PILL is a checkout of pill-tech/pill, with `solid-js` and `@pill/sync` (its
// pill/client/sync/src) in pill/client/app/node_modules:
//   python3 -I -B ops/growth-dashboard/e2e/serve_fixture.py --mode seeded --view-data /tmp/view.json
//   npm i --no-save puppeteer@26.0.0 esbuild@0.25.0
//   PILL=../pill DATA=/tmp/view.json node ops/growth-dashboard/e2e/view_e2e.mjs
// And once more on `--mode launch`: days with no history, the X account read once, a store still to report;
// and on `--mode gap`: a store that reaches the last day, but was not read on one in the middle; and on
// `--mode rollover`: New Year's Day, where the update checker's monthly count starts over; `--mode catchup` and
// `--mode across`: installs counted across months too, beside the month that leads and then in its place; `--mode closing`
// and `--mode unclosed`: a month whose last day is still to be read, so that the one before it leads.
// DATA is {overview, report?}: what `views.py growth_overview` prints, and a report action's answer. Env:
// HTML (the page to draw, view/growth.html by default), OUT (<os tmpdir>/pill-growth-view) for pictures, JOBS (4)
// browsers at once, RUNTIME a runtime.js built before (with its frame.html beside it) in place of PILL.
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(process.env.PILL || "../pill", "pill/client/app");
const HTML = fs.readFileSync(process.env.HTML || path.join(HERE, "../view/growth.html"), "utf8");
const DATA = JSON.parse(fs.readFileSync(process.env.DATA, "utf8"));
const OUT = path.resolve(process.env.OUT || path.join(os.tmpdir(), "pill-growth-view"));
const WIDTHS = [960, 700, 390, 340], MODES = ["dark", "light"], TABS = ["overview", "downloads", "acquisition", "fleet", "social"];
const PREFS = "growth_view_prefs_v1";
fs.mkdirSync(OUT, { recursive: true });

let passed = 0, failed = 0;
function check(name, ok, detail) {
  if (ok) { passed++; console.log("ok   " + name); }
  else { failed++; console.log("FAIL " + name + (detail !== undefined ? "  " + JSON.stringify(detail).slice(0, 900) : "")); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The app's runtime as it is, and a page that stands in for the app around it.
async function build() {
  const { default: esbuild } = await import("esbuild");
  return (await esbuild.build({
    entryPoints: [path.join(APP, "src/sidebar-pages/index.ts")], bundle: true, write: false, format: "esm", target: "esnext",
    plugins: [{ name: "raw", setup(b) {
      b.onResolve({ filter: /\?raw$/ }, (a) => ({ path: path.join(a.resolveDir, a.path.slice(0, -4)), namespace: "raw" }));
      b.onLoad({ filter: /.*/, namespace: "raw" }, (a) => ({ contents: fs.readFileSync(a.path, "utf8"), loader: "text" }));
    } }],
  })).outputFiles[0].text;
}
const RUNTIME = process.env.RUNTIME && path.resolve(process.env.RUNTIME);
const runtime = RUNTIME ? fs.readFileSync(RUNTIME, "utf8") : await build();
const FRAME = fs.readFileSync(RUNTIME ? path.join(path.dirname(RUNTIME), "frame.html") : path.join(APP, "public/sandbox/frame.html"));
const face = (family, file, weight) => `@font-face{font-family:"${family}";src:url(data:font/woff2;base64,${fs.readFileSync(path.join(HERE, "../static/fonts", file)).toString("base64")}) format("woff2");font-weight:${weight}}`;
const FONTS = face("Instrument Sans", "InstrumentSans-latin.woff2", "400 700") + face("JetBrains Mono", "JetBrainsMono-latin.woff2", "100 800");
const HOST = `<!doctype html><meta charset="utf-8"><style>body{margin:0}#stage{height:844px}iframe{display:block;border:0;width:100%;height:100%}</style><div id="stage"></div>
<script type="module">
import { mountPage, lintPage, kitNeeded, kitCss } from "/runtime.js";
window.lint = lintPage;
window.kit = kitNeeded;
window.start = (o) => {
  const said = window.said = { ready: false, faults: [], runs: [] };
  const dataset = { name: "growth_overview", state: "fresh", ...o.envelope, data: o.overview };
  const host = { actions: {
    cached: () => dataset, subscribe: () => () => {},
    run: (name, args) => { said.runs.push(name);
      const plan = name === "growth_investor_report" && (window.plans || []).shift();
      if (plan) return new Promise((done, fail) => setTimeout(() => (plan.fail ? fail(new Error("machine away")) : done({ state: "ran", data: plan.data || { ...o.report, from: args.from, to: args.to,
        md: JSON.stringify(args), json_text: JSON.stringify({ json: args }), csv_rows: [["asked", JSON.stringify(args)]] } })), plan.ms || 0));
      return name === "growth_investor_report" ? { state: "ran", data: o.report }
        : name === "growth_sync" ? { state: "ran", data: { status: 200, sync: { sources_ok: 3, sources: [{ name: "wae", status: "ok" }, { name: "bing", status: "skipped" }] }, bundle: o.overview } }
        : { state: "fresh", dataset: name, bytes: 1, ms: 1 }; },
  }, toast: () => null, clipboard: { write: (text) => { (said.copied ||= []).push(text); return true; } } };
  window.mount = mountPage({ parent: document.getElementById("stage"), html: o.html, kitCss, fontCss: o.fonts, host, theme: o.theme, memberStore: false, pageAuth: false, localStorage: o.prefs,
    onReady: () => { said.ready = true; }, onFault: (f) => said.faults.push(f) }, { doc: document, win: window });
};
</script>`;
const server = http.createServer((req, res) => {
  const send = (type, body) => { res.writeHead(200, { "content-type": type }); res.end(body); };
  if (req.url === "/runtime.js") return send("text/javascript", runtime);
  if (req.url === "/sandbox/frame.html") return send("text/html", FRAME);
  return send("text/html", HOST);
}).listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));

async function open(browser, width, mode, { overview = DATA.overview, prefs = {}, envelope = {} } = {}) {
  const page = await browser.newPage();
  const phone = width < 600;
  await page.setViewport({ width, height: 844, deviceScaleFactor: 2 });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(() => window.start);
  await page.evaluate((o) => window.start(o), { html: HTML, fonts: FONTS, overview, report: DATA.report, envelope, prefs: { [PREFS]: JSON.stringify(prefs) },
    theme: { mode, frame: phone ? "phone" : "desk", pointer: phone ? "coarse" : "fine", safeB: 0, kb: 0 } });
  await page.waitForFunction(() => window.said.ready || window.said.faults.length, { timeout: 15000 });
  const frame = page.frames().find((f) => f.url().includes("/sandbox/frame.html"));
  await frame.evaluate(() => document.fonts.ready.then(() => undefined));
  return { page, frame };
}

// The whole page in one picture: the frame made as tall as what it holds.
async function shoot(page, frame, name) {
  const h = await frame.evaluate(() => { document.getElementById("gr-canvas").getAnimations({ subtree: true }).forEach((a) => a.finish()); return document.documentElement.scrollHeight; });
  await page.evaluate((px) => { document.getElementById("stage").style.height = px + "px"; }, h);
  await sleep(200);
  await page.screenshot({ path: path.join(OUT, name + ".png"), fullPage: true });
  await page.evaluate(() => { document.getElementById("stage").style.height = "844px"; });
}
const press = (frame, sel) => frame.evaluate((s) => document.querySelector(s).click(), sel);
const pick = (frame, id, value) => frame.evaluate((i, v) => { const n = document.getElementById(i); n.value = v; n.dispatchEvent(new Event("change")); }, id, value);
const said = (page) => page.evaluate(() => ({ ...window.said, ...window.mount.diagnostics() }));

// --- What the page says ------------------------------------------------------------------------
const look = (frame) => frame.evaluate(() => {
  const text = (n) => (n ? n.textContent.replaceAll("\u00a0", " ").trim() : null), drawn = (n) => [...n.childNodes].filter((c) => !(c.classList && c.classList.contains("u-sr"))).map((c) => c.textContent).join("").trim(), $ = (id) => document.getElementById(id), box = (n) => n.getBoundingClientRect();
  const parts = (n) => (n ? [...n.querySelectorAll(".gr-parts > span")].map((s) => text(s).replace(/^· /, "").trim()).join(" · ") : null);
  const bars = (id) => [...document.querySelectorAll(`#${id} > li`)].map((li) => (li.querySelector(".gr-bar-lbl") ? [...li.querySelector(".gr-bar-lbl").childNodes].filter((c) => c.nodeType === 3).map((c) => c.data).join("") + " " + text(li.querySelector(".gr-bar-val")) : text(li))).join("|");
  const rows = (id) => [...document.querySelectorAll(`#${id} tbody tr`)].map((tr) => [...tr.children].map(text).join("|"));
  const tiles = {}, tops = { "gr-heads": {}, "gr-pulse": {} };
  document.querySelectorAll(".gr-pick-me").forEach((b) => {
    tiles[b.dataset.metric] = { label: text(b.querySelector(".gr-lbl")), drawn: drawn(b.querySelector(".gr-lbl")), val: text(b.querySelector(".gr-val")), delta: text(b.querySelector(".gr-delta")), sub: parts(b.querySelector(".gr-sub")), on: b.getAttribute("aria-pressed") === "true",
      spark: b.querySelector(".gr-spark") ? b.querySelectorAll(".gr-spark svg path").length : null };
    const at = Math.round(box(b).top); (tops[b.parentNode.id][at] ||= []).push(Math.round(box(b).right));
  });
  const chart = (s) => ({ shown: !$("gr-chart-" + s).hidden, stat: parts($("gr-total-" + s)), said: text($("gr-chart-" + s)), readout: [...$("gr-chart-" + s).querySelectorAll(".u-chart-readout > :not([hidden])")].map(text).join(" "),
    lines: $("gr-chart-" + s).querySelectorAll("svg path").length, solid: $("gr-chart-" + s).querySelectorAll("svg path:not([stroke-dasharray])").length, dashed: $("gr-chart-" + s).querySelectorAll("svg path[stroke-dasharray]").length, ticks: [...$("gr-chart-" + s).querySelectorAll("svg text[text-anchor=end]")].map(text), top: $("gr-chart-" + s).hidden ? null : Math.round(box($("gr-chart-" + s)).top) });
  const facts = (id) => [...document.querySelectorAll(`#${id} > div`)].map((d) => [...d.children].map((n) => parts(n) || text(n)).join("|"));
  return {
    tiles, tileRows: Object.fromEntries(Object.entries(tops).map(([id, r]) => [id, Object.values(r).map((x) => x.length)])), tileGap: Object.entries(tops).flatMap(([id, r]) => Object.values(r).map((x) => Math.round(box($(id)).right) - Math.max(...x))),
    metric: $("gr-metric").value, compare: $("gr-compare").value, picks: ["gr-metric", "gr-compare"].map((id) => text($(id).selectedOptions[0])), a: chart("a"), b: chart("b"),
    fresh: text($("gr-fresh")), range: parts($("gr-range")), tab: document.querySelector("#gr-tabs [aria-selected=true]").dataset.tab,
    panels: [...document.querySelectorAll("[role=tabpanel]")].filter((p) => !p.hidden).map((p) => p.id.slice(5)), snapshot: !$("gr-snapshot").hidden, unsynced: !$("gr-unsynced").hidden,
    funnel: bars("gr-funnel"), snap: bars("gr-snap-funnel"), mix: [...document.querySelectorAll("#gr-mix .gr-mix-i")].map(text), share: document.querySelectorAll("#gr-mix .gr-share > span").length,
    confirmed: [...document.querySelectorAll("#gr-confirmed-now .gr-mix-i")].map(text), confirmedBy: text(document.getElementById("gr-confirmed-by")), installsTitle: document.querySelector('[data-metric="installs"]').title, months: rows("gr-months"), monthsHead: text(document.querySelector("#gr-months th")), apart: [...document.querySelectorAll("#gr-months tbody tr")].map((tr) => tr.hasAttribute("data-apart")), monthInk: [...document.querySelectorAll("#gr-months tbody tr")].map((tr) => getComputedStyle(tr.children[1]).color), hubs: rows("gr-fleet"), relay: facts("gr-relay-facts"), bars: ["gr-confirmed-now", "gr-relay-ever"].map((id) => document.querySelectorAll(`#${id} .gr-share`).length).join(), ever: [...document.querySelectorAll("#gr-relay-ever .gr-mix-i")].map(text),
    split: ["gr-confirmed-now", "gr-relay-ever"].map((id) => [...document.querySelectorAll(`#${id} .gr-share > span`)].map((n) => parseFloat(n.style.flexGrow))), units: [...document.querySelectorAll("#gr-snap-funnel .gr-bar-unit")].map(text).join("|"), steps: text($("gr-funnel")) + text($("gr-snap-funnel")), mixLists: [bars("gr-mix-desktop"), bars("gr-mix-mobile")], mixApart: $("gr-mix-apart").hidden ? "" : parts($("gr-mix-apart")),
    app: parts($("gr-app-total")), stores: rows("gr-stores"), storeInk: [...document.querySelectorAll("#gr-stores tr")].filter((tr) => tr.querySelector(".gr-fill")).map((tr) => [tr.hasAttribute("data-apart"), getComputedStyle(tr.querySelector(".gr-fill")).backgroundColor]),
    clicks: facts("gr-clicks"), clicksTotal: parts($("gr-clicks-total")),
    dl: parts($("gr-dl-total")), os: bars("gr-by-os"), arch: bars("gr-by-arch"), format: bars("gr-by-format"), tarball: parts($("gr-tarball")), github: [parts($("gr-gh-files-total")), bars("gr-gh-files")],
    ink: ["gr-by-os", "gr-gh-files"].map((id) => { const f = document.querySelector(`#${id} .gr-fill`); return f && getComputedStyle(f).backgroundColor; }),
    x: { facts: facts("gr-x-facts"), synced: text($("gr-x-synced")), engagements: text($("gr-x-engagements")), kinds: bars("gr-x-kinds"), promoted: $("gr-x-promoted-wrap").hidden ? "" : parts($("gr-x-promoted")), foot: text($("gr-foot-run").lastElementChild),
      share: [...document.querySelectorAll("#gr-x-kinds .gr-fill")].map((f) => parseFloat(f.style.width)) },
    engines: rows("gr-engines"), page: document.querySelector(".gr-shell").textContent,
    heads: Object.fromEntries([...document.querySelectorAll(".gr-tbl")].map((t) => [t.id, [...t.querySelectorAll("th")].map(text).join("|")])),
  };
});

// How the open place is laid out: it fits, nothing is cut, figures of a row stand level.
const layout = (frame) => frame.evaluate(() => {
  const text = (n) => n.textContent.trim(), box = (n) => n.getBoundingClientRect(), shown = (n) => n.getClientRects().length > 0;
  const level = (sel, inner) => { const by = {}; document.querySelectorAll(sel).forEach((n) => { const v = n.querySelector(inner); if (shown(n) && v) (by[Math.round(box(n).top)] ||= []).push(Math.round(box(v).top)); }); return Object.values(by).every((t) => Math.max(...t) - Math.min(...t) <= 1); };
  const heads = [...document.querySelectorAll(".gr-card")].filter(shown).map((c) => Math.round(box(c.querySelector("h2")).left - box(c).left));
  return {
    over: document.documentElement.scrollWidth - innerWidth, height: document.documentElement.scrollHeight,
    cut: [...document.querySelectorAll(".gr-shell *")].filter((n) => shown(n) && n.clientWidth > 0 && n.scrollWidth > n.clientWidth + 1 && ["hidden", "clip"].includes(getComputedStyle(n).overflowX) && text(n) && !n.matches(".u-sr, .gr-actions span, .gr-tabs span")).map((n) => (n.id || n.className) + ": " + text(n).slice(0, 60)),
    // Words over each other's: a cell's text past its table, a stat past its card.
    // A card's or a tile's own padding is not theirs either.
    spill: [...document.querySelectorAll(".gr-card :is(td, th, .gr-stat, dd, .gr-val, .gr-bar-val, .gr-bar-conv), .gr-pick-me :is(.gr-lbl, .gr-val, .gr-delta, .gr-sub)")].filter((n) => shown(n) && !n.matches(".u-sr") && !n.closest(".gr-scroll")).filter((n) => {
      const r = document.createRange(), host = n.closest(".gr-card, .gr-pick-me"), c = box(host), pad = parseFloat(getComputedStyle(host).paddingRight);
      r.selectNodeContents(n);
      const w = r.getBoundingClientRect();
      return w.width && (w.right > c.right - Math.min(pad, 8) + 1 || w.left < c.left - 10);
    }).concat([...document.querySelectorAll(".gr-mix-i .gr-val")].filter(shown).filter((n) => {   // nor a figure past its own column
      const r = document.createRange();
      r.selectNodeContents(n);
      return r.getBoundingClientRect().width > box(n.closest(".gr-mix-i")).width + 1;
    })).map((n) => text(n).slice(0, 40)),
    level: level(".gr-head", ".gr-val") && level(".gr-head", ".gr-sub") && level(".gr-beat", ".gr-val") && level(".gr-fact", "dd"), inset: new Set(heads).size <= 1,
    tracks: [...document.querySelectorAll(".gr-bars")].filter(shown).every((ol) => { const t = [...ol.querySelectorAll(".gr-track")].map((n) => box(n)); return !t.length || (Math.max(...t.map((b) => b.left)) - Math.min(...t.map((b) => b.left)) <= 1 && Math.max(...t.map((b) => b.right)) - Math.min(...t.map((b) => b.right)) <= 1); }),
    tabs: (() => { const s = box(document.getElementById("gr-tabs")); return [...document.querySelectorAll("#gr-tabs button")].every((b) => box(b).left >= s.left - 1 && box(b).right <= s.right + 1); })(),
    // The names where a chart's lines end, one on another.
    clash: [...document.querySelectorAll(".gr-chart svg")].filter(shown).flatMap((s) => { const n = [...s.querySelectorAll(".u-chart-label")].filter((t) => box(t).width > 1).sort((a, b) => box(a).top - box(b).top); return n.filter((t, i) => i && +t.getAttribute("y") - +n[i - 1].getAttribute("y") < 11).map(text); }),
    // A tile's name and a column's head never take a second line, nor lose their end.
    named: [...document.querySelectorAll(".gr-lbl, .gr-tbl th")].filter(shown).filter((n) => box(n).height > 34 || n.scrollWidth > n.clientWidth + 1).map(text),
    // Beside a table or facts, a split's names stand on the line of theirs.
    beside: [["gr-confirmed-now", "#gr-months th"], ["gr-relay-ever", "#gr-relay-facts dt"]].map(([id, other]) => { const a = document.querySelector(`#${id} .gr-lbl`), b = document.querySelector(other), mid = (n) => box(n).top + box(n).height / 2; return a && b && shown(a) && box(b).left > box(a.closest(".gr-mix")).right ? Math.round(Math.abs(mid(a) - mid(b))) : 0; }),
    // Words past their cell's own ground, or against the line under it.
    tight: [...document.querySelectorAll(".gr-heat td, #gr-months td")].filter(shown).filter((n) => { const r = document.createRange(), c = box(n); r.selectNodeContents(n); const w = r.getBoundingClientRect(); return w.left < c.left - 0.5 || w.right > c.right + 0.5 || w.top < c.top + 3 || w.bottom > c.bottom - 3; }).map(text),
    // Active, inactive and the card under them: how far each ink is from the next, as WCAG counts it.
    inks: (() => { const g = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
      const lum = (n) => { g.fillStyle = getComputedStyle(n).backgroundColor; g.fillRect(0, 0, 1, 1); const [r, v, b] = [...g.getImageData(0, 0, 1, 1).data].map((c) => (c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * v + 0.0722 * b; };
      const off = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      return [...document.querySelectorAll('.gr-mix[data-n="3"]')].filter(shown).filter((m) => m.querySelectorAll(".gr-share > span").length === 2).flatMap((m) => { const [a, b] = [...m.querySelectorAll(".gr-share > span")].map(lum), c = lum(m.closest(".gr-card")); return [off(a, b), off(b, c)].map((x) => Math.round(x * 10) / 10); }); })(),
    tap: Math.min(...[...document.querySelectorAll(".gr-top button")].filter(shown).map((b) => Math.round(box(b).height))),
  };
});

// --- What the dataset says, in the View's words --------------------------------------------------
const num = (n) => new Intl.NumberFormat("en-US").format(n), known = (n) => (n === null || n === undefined ? "—" : num(n));
const one = (n) => (Number.isInteger(n) ? num(n) : n.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
const pct = (r) => (r === null || r === undefined ? "—" : (r * 100).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + "%");
const OS = { macos: "macOS", linux: "Linux", windows: "Windows" }, SHORT = { google_play: "Play", xiaomi: "GetApps", vivo: "vivo", honor: "HONOR", huawei: "Huawei" };
const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const day = (d) => `${+d.slice(8)} ${MONTHS[+d.slice(5, 7) - 1]}`, eve = (d) => new Date(Date.parse(d) - 864e5).toISOString().slice(0, 10);
const uae = (iso) => { const u = new Date(Date.parse(iso) + 4 * 36e5).toISOString(); return `${day(u.slice(0, 10))} ${u.slice(11, 16)} UAE`; };
const sign = (n) => (n > 0 ? "+" : n < 0 ? "−" : "") + num(Math.abs(n)), words = (...w) => w.filter(Boolean).join(" · ");
const kpi = (o, key) => o.kpis.find((k) => k.key === key), moved = (n, from, start, w) => (n === null ? "" : `${sign(n)} ${from === eve(start) ? w : "since " + day(from)}`);
const short = (s) => SHORT[s.store] || s.label, between = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const reach = (a) => a.stores.filter((s) => s.in_total && s.last_day).map((s) => `${short(s)} to ${day(s.last_day)}`).join(" · ") || "Awaiting sync";
// The window's full days, those every counted store was read on, and those one was: from each store's own series.
function cover(o, data = DATA.overview) {
  const last = o.live ? o.through_day : o.window.end, span = Math.max(between(o.window.start, last) + 1, 0);
  const read = (store) => new Set((data.app_series[`app_downloads_${store}`] || []).map((p) => p[0]).filter((d) => d >= o.window.start && d <= last));
  const counted = o.metrics.app_downloads.stores.filter((s) => s.in_total).map((s) => read(s.store));
  return { span, whole: counted.length ? [...counted[0]].filter((d) => counted.every((s) => s.has(d))).length : 0, of: (store) => read(store).size };
}
// The word beside a sum of the stores: none when each was read on every day of it.
function lack(o, data) {
  const a = o.metrics.app_downloads, c = cover(o, data);
  return a.total === null || a.whole ? "" : o.live && c.span && c.whole === c.span ? "to " + day(o.through_day) : "Partial";
}
const daysOf = (data, o, key) => ({ ...data.series[o.scope], ...data.app_series }[key] || []).filter((p) => p[0] >= o.window.start && p[0] <= o.window.end && p[1] !== null);

function told(o, data) {
  const dl = o.metrics.downloads, f = o.metrics.fleet, a = o.metrics.app_downloads, w = o.metrics.website, x = o.metrics.discovery.x, today = o.days === "today", total = num(dl.unique_downloads);
  const brew = dl.homebrew_downloads ? num(dl.homebrew_downloads) + " via Homebrew" : "", list = (key, by) => dl[key].map((r) => `${(by === "os" && OS[r.os]) || r[by] || "unknown"} ${num(r.downloads)}`).join("|") || "None in this window";
  const read = a.stores.filter((s) => s.count !== null), inn = read.filter((s) => s.in_total), out = read.filter((s) => !s.in_total), c = cover(o, data), part = lack(o, data) === "Partial" && c.span > 0;
  const sum = (s) => `${short(s)} ${known(s.count)}` + (part && c.of(s.store) < c.span ? ` (${c.of(s.store)}/${c.span} d)` : ""), BASIS = { app_store: "PT days", google_play: "PT days", fdroid: "UTC days" };
  const k = kpi(o, "x_followers"), at = o.x_live.captured_at ? uae(o.x_live.captured_at) : null, xw = today ? "today" : "in window";
  const xSub = !k.day ? "" : today && k.day !== o.today ? "Not synced today" : words(moved(k.gained, k.gained_from, o.window.start, xw), k.gained_live ? moved(k.gained_live, k.live_from, o.today, "today") : "") || "Counting since " + day(k.day);
  const kinds = [["Likes", x.likes], ["Replies", x.replies], ["Reposts", x.reposts], ["Bookmarks", x.bookmarks]].filter((r) => r[1] !== null);
  const late = (s) => between(s.last_day, o.through_day), basis = (s) => (c.span ? `${c.of(s.store)}/${c.span} ` : "") + (BASIS[s.store] || "days");
  const store = (s) => (s.last_day || s.count !== null ? `${s.label}${{ ios: "iOS", android: "Android" }[s.platform]} · ${basis(s)} · ${s.in_total ? "first-time" : "may include updates · not in total"}||${known(s.count)}|${known(s.redownloads)}|${known(s.updates)}|${s.last_day ? day(s.last_day) : "—"}${s.last_day && late(s) > 0 ? late(s) + "d behind" : ""}` : `${s.label}|Awaiting sync`);
  const got = (s) => s.last_day || s.count !== null;
  return { total, dl: words("Daily unique sum " + total, brew), dlSub: words(today ? "" : "Daily unique sum", brew), os: list("by_os", "os"), arch: list("by_arch", "arch"), format: list("by_format", "format"),
    tarball: `Tarballs · macOS ${num(f.tarball_macos)} · Linux ${num(f.tarball_linux)}`, github: [`${num(dl.github_release_downloads)} · not in total`, list("github_release_by_os", "os")],
    app: { val: known(a.total), lack: lack(o, data), words: words(lack(o, data) === "Partial" ? "Partial" : "", c.span ? `${c.whole}/${c.span} days complete` : ""),
      sub: words(a.total === null ? reach(a) : "", ...(a.total === null ? [] : part ? a.stores.filter((s) => s.in_total) : inn).map(sum), ...out.map((s) => `${short(s)} ${num(s.count)} not in total`)), head: words("First-time " + known(a.total), a.total === null ? reach(a) : words(lack(o, data) === "Partial" ? "Partial" : "", c.span ? `${c.whole}/${c.span} days complete` : "")), stores: [...a.stores.filter(got), ...a.stores.filter((s) => !got(s))].map(store) },
    mix: [`Desktop daily unique${total}`, `Mobile first-time${known(a.total)}`], whole: a.whole && o.metrics.combined_downloads.total > 0, mixMobile: inn.map((s) => `${s.label} ${num(s.count)}`).join("|") || reach(a), mixApart: out.length ? words(...out.map((s) => `${s.label} ${num(s.count)}`), "not in total") : "",
    clicks: w.store_clicks.map((s) => `${s.store} ${s.via}|${num(s.clicks)}`), clicksTotal: `${num(w.store_clicks.reduce((n, s) => n + s.clicks, 0))} clicks · not in total`,
    intent: `${num(w.install_command_copies)} ${w.install_command_copies === 1 ? "copy" : "copies"} · ${num(w.download_clicks)} desktop /dl · ${pct(w.download_conversion)} conv`,
    x: { val: known(k.current), sub: xSub, synced: at ? "Synced " + at : "Not synced yet", foot: "X (@pilldotdev) " + (at || "not synced yet"), engagements: "Total " + known(x.engagements), kinds: kinds.map((r) => `${r[0]} ${num(r[1])}`).join("|") || "No snapshot in this window",
      promoted: x.promoted_impressions > 0 ? num(x.promoted_impressions) + " · not in Content" : "", share: kinds.filter((r) => r[1]).map((r) => (100 * r[1]) / (x.engagements || Math.max(...kinds.map((i) => i[1])))),
      facts: [`Followers|${known(k.current)}|${xSub}`, `Posts|${known(o.x_live.posts_total)}|${moved(x.posts_total_gained, x.posts_total_from, o.window.start, xw)}`,
        `Impressions|${known(x.impressions)}|Content${x.content_days < o.window.days ? ` · ${x.content_days} of ${o.window.days} days` : ""}`, `Profile visits|${known(x.profile_visits)}|${x.new_follows === null ? "" : num(x.new_follows) + " new follows"}`],
      net: (today ? "Today " : "Net ") + (k.gained === null ? "—" : sign(k.gained)) } };
}
const sameX = (v, t) => v.tiles.x_followers.val === t.val && v.tiles.x_followers.sub === t.sub && v.x.synced === t.synced && v.x.facts.join() === t.facts.join() && v.x.engagements === t.engagements && v.x.kinds === t.kinds && v.x.promoted === t.promoted &&
  v.x.share.length === t.share.length && v.x.share.every((s, i) => Math.abs(s - t.share[i]) < 0.1) && v.x.foot === t.foot;
const sameApp = (v, t) => v.tiles.app_downloads.val === t.app.val && v.tiles.app_downloads.sub === t.app.sub && v.app === t.app.head && v.stores.join() === t.app.stores.join() && v.mixLists[1] === t.mixMobile && v.mixApart === t.mixApart && v.mix[1].startsWith(t.mix[1]) &&
  (t.whole ? v.share > 0 && v.mix.every((m) => m.endsWith("%")) : !v.share && !/%/.test(v.mix.join()) && v.mix[1] === t.mix[1] + t.app.lack) && (t.app.lack !== "Partial" || v.tiles.app_downloads.delta === "Partial") && !/complete to/.test(v.page);
const sameDesktop = (v, t) => v.tiles.downloads.val === t.total && v.tiles.downloads.sub === t.dlSub && v.dl === t.dl && v.mix[0].startsWith(t.mix[0]) && v.funnel.includes(`Desktop downloads ${t.total}|`) && v.snap.includes(`Desktop downloads ${t.total}|`) &&
  v.os === t.os && v.mixLists[0] === t.os && v.arch === t.arch && v.format === t.format && v.tarball.startsWith(t.tarball);
const REQUESTS = /\bFetches\b|Confirmed downloads|Up to |, up to/;             // how a count of requests was once named
const LABELS = "Visitors|Desktop downloads|Mobile app downloads|Confirmed installs|GitHub stars|X followers|Remote hubs|Hub D30 retention|Website intent to download";
const DRAWN = "Visitors|Desktop downloads|Mobile downloads|Confirmed installs|GitHub stars|X followers|Remote hubs|D30 retention|Website intent";
const month = DATA.overview.scopes.public["30"], live30 = DATA.overview.live.public["30"], now = DATA.overview.live.public.today, T = told(month);
const BY_ADDRESS = "By IP address · Changed IP counts again · Shared IP counts once";
// Confirmed installs, a calendar month at a time: the month that leads, the one beside it, and the table. And the
// count across months, which takes the month's place once it has reached it.
const inMonth = (m, brief) => `in ${MONTHS[+m.period.slice(5) - 1]}${m.complete ? (brief ? "" : " " + m.period.slice(0, 4)) : " so far"}`;
const count = (m, what = "") => (m && m.total !== null ? `${num(m.total)}${what} ${inMonth(m, true)}` : "");
const unitsOf = (o) => `clicks + views|visitor-days|copies + clicks|daily uniques|${installs(o).unit}|monthly`;
const rest = (m, key) => (m[key] === null ? "" : `${num(m[key])} ${key}${key === "active" && m.active_day !== m.period_end ? " on " + day(m.active_day) : ""}`);
function installs(o, data = DATA.overview) {
  const f = o.metrics.fleet, now = f.confirmed, back = f.prior_month && f.lead === f.prior_month.period, other = back ? now : f.prior_month, r = o.metrics.relay.confirmed_all_time;
  const ever = f.cumulative, top = ever && ever.leads, since = ever && `since ${day(ever.since_day)}${ever.since_day.slice(0, 4) === o.today.slice(0, 4) ? "" : " " + ever.since_day.slice(0, 4)}`;
  const all = () => `${num(ever.total)} confirmed ${since}`;
  const before = data.fleet_months[o.scope].filter((m) => m.period < now.period).filter((m, i, all) => !i || !all[i - 1].complete || m.period_end >= o.window.start);
  const lead = [now, ...before].find((m) => m.period === f.lead);
  // What is no month of the window stands under them: the count across months until it leads, then the month before it began.
  const base = top ? f.baseline : null, row = (m, tag) => `${MONTHS[+m.period.slice(5) - 1]} ${m.period.slice(0, 4)}${tag}|${known(m.total)}|${known(m.active)}${m.active_day && m.active_day !== m.period_end ? day(m.active_day) : ""}|${known(m.inactive)}|${m.avg_daily === null ? "—" : one(m.avg_daily)}`;
  return { lead: top ? { total: ever.total, active: ever.active_7d, inactive: ever.inactive_7d } : lead, label: o.days === "today" ? "Active hubs" : "Confirmed installs", val: known(o.days === "today" ? kpi(o, "fleet_mau").dau_avg : top ? ever.total : lead.total), delta: o.days === "today" ? null : top ? since : inMonth(lead),
    title: ever ? BY_ADDRESS : "", by: ever ? BY_ADDRESS : "Resets monthly",
    sub: o.days === "today" && !o.synced_today ? words("Not synced today", top ? all() : count(lead, " confirmed")) : top ? (o.days !== "today" ? words(`${num(ever.active_7d)} active in 7d`, `${num(ever.inactive_7d)} inactive`, count(now)) : words(all(), ever.inactive_1d ? `${num(ever.inactive_1d)} inactive` : "", count(now)))
      : o.days !== "today" ? words(rest(lead, "active"), rest(lead, "inactive"), count(other)) : words(count(now, " confirmed"), now.active_day === o.window.end && now.inactive ? rest(now, "inactive") : "", count(f.prior_month)),
    now: top ? [`Confirmed${num(ever.total)}since ${day(ever.since_day)} ${ever.since_day.slice(0, 4)}`, `Active${num(ever.active_7d)}last 7 days`, `Inactive${num(ever.inactive_7d)}over 7 days ago`] : [`Confirmed${known(lead.total)}${inMonth(lead)}`, `Active${known(lead.active)}${lead.active_day ? "on " + day(lead.active_day) : ""}`, `Inactive${known(lead.inactive)}${lead.active_day ? "earlier in " + MONTHS[+lead.period.slice(5) - 1] : ""}`],
    months: [...[now, ...before].filter((m) => !base || m.period !== base.period).map((m) => row(m, m.complete ? "" : " so far")), ...(base ? [row(base, " baseline")] : ever && !top ? [`${since.replace("since", "Since")}|${num(ever.total)}|${num(ever.active_7d)}in 7d|${num(ever.inactive_7d)}|—`] : [])],
    apart: base || (ever && !top) ? 1 : 0, head: ever && !top ? "Period" : "Month",
    unit: top ? since : inMonth(lead, true), hubs: `Channel|Daily|Weekly|${inMonth(now).slice(3)}|Avg/d`, ever: [`All-time${known(r.total)}${r.since ? `since ${day(r.since)} ${r.since.slice(0, 4)}` : ""}`, `Active${known(r.active_7d)}last 7 days`, `Inactive${known(r.inactive_7d)}over 7 days ago`] };
}
const sameInstalls = (v, t) => v.tiles.installs.label === t.label && v.tiles.installs.val === t.val && (t.delta === null || v.tiles.installs.delta === t.delta) && v.tiles.installs.sub === t.sub &&
  v.installsTitle === t.title && v.confirmedBy === t.by && v.confirmed.join() === t.now.join() && v.months.join() === t.months.join() && v.monthsHead.startsWith(t.head) && v.apart.every((on, i) => on === (i >= v.apart.length - t.apart)) && new Set(v.monthInk).size === 1 + t.apart && v.ever.join() === t.ever.join() && v.heads["gr-fleet"] === t.hubs && v.funnel.includes(`Confirmed installs ${known(t.lead.total)}|`) && v.snap.includes(`Confirmed installs ${known(t.lead.total)}|`);
// What the page's chart says of a metric over a window: its figure, held to the dataset's own days.
function stat(o, key, data = DATA.overview) {
  const own = daysOf(data, o, key), sum = own.length ? own.reduce((n, p) => n + p[1], 0) : ["x_impressions", "app_downloads"].includes(key) ? null : 0;
  return key === "installs" ? "Daily average " + one(kpi(o, "fleet_mau").dau_avg) : key === "x_followers" ? told(o).x.net : key === "retention" ? `Day 30 ${pct(o.metrics.relay.retention.all.d30.rate)}` : (key === "hubs" ? "Hub-days " : "Total ") + known(sum);
}

// --- One width, one mode ---------------------------------------------------------------------------
async function whole(browser, mode, width) {
  const name = `${mode} ${width}`, { page, frame } = await open(browser, width, mode);
  const v = await look(frame);
  check(`${name}: opens on Overview, 30 full days, desktop downloads in the chart`, v.tab === "overview" && v.panels.join() === "overview" && v.metric === "downloads" && v.tiles.downloads.on && Object.values(v.tiles).filter((t) => t.on).length === 1, [v.tab, v.panels, v.metric]);
  check(`${name}: nine figures, by their names, stars and X right under the headlines`, Object.values(v.tiles).map((t) => t.label).join("|") === LABELS && Object.values(v.tiles).map((t) => t.drawn).join("|") === DRAWN, Object.values(v.tiles).map((t) => [t.label, t.drawn]));
  check(`${name}: six counts of six things, no share of one another`, v.units === unitsOf(month) && !/[%×]/.test(v.steps) && !v.page.includes("vs step before"), [v.units, v.steps]);
  check(`${name}: desktop downloads are the same unique downloads everywhere`, sameDesktop(v, T) && v.a.stat.startsWith("Total " + T.total), [v.tiles.downloads, v.dl, v.funnel, v.mix, v.os, v.a.stat, T]);
  check(`${name}: mobile app downloads are the stores' own, everywhere`, sameApp(v, T), [v.tiles.app_downloads, v.app, v.stores, v.mixLists[1], v.mixApart, T.app]);
  check(`${name}: what is in no total is a tone back`, v.storeInk.length && new Set(v.storeInk.map(String)).size === new Set(v.storeInk.map((s) => s[0])).size && (!v.ink[0] || !v.ink[1] || v.ink[0] !== v.ink[1]), [v.storeInk, v.ink]);
  check(`${name}: GitHub's files and store clicks stand apart`, v.github.join() === T.github.join() && v.clicks.join() === T.clicks.join() && v.clicksTotal === T.clicksTotal && v.tiles.intent.sub === T.intent, [v.github, v.clicks, v.clicksTotal, v.tiles.intent.sub, T.intent]);
  check(`${name}: X is the dataset's in the tile, the card and the footer`, sameX(v, T.x), [v.tiles.x_followers, v.x, T.x]);
  check(`${name}: no count of requests, no figure never read as 0`, !REQUESTS.test(v.page) && !/undefined|NaN|null/.test(v.page), v.page.match(/.{30}(undefined|NaN|null).{10}/));
  check(`${name}: the other headlines`, v.tiles.visitors.val === num(kpi(month, "visitor_days").current) && v.tiles.installs.val === known(kpi(month, "fleet_mau").current) &&
    v.tiles.hubs.val === known(kpi(month, "remote_mau").current) && v.tiles.retention.val === pct(kpi(month, "hub_d30").current) && v.tiles.stars.val === known(kpi(month, "stars").current), v.tiles);
  const I = installs(month), R = month.metrics.relay.confirmed_all_time;
  check(`${name}: confirmed installs are one figure everywhere, active and inactive add up to it`, sameInstalls(v, I) && (I.lead.active === null || I.lead.active + I.lead.inactive === I.lead.total) && (R.total === null || R.active_7d + R.inactive_7d === R.total) &&
    v.split.join("/") === [[I.lead.active, I.lead.inactive], [R.active_7d, R.inactive_7d]].map((s) => s.filter((n) => n > 0).join()).join("/"), [v.tiles.installs, v.confirmed, v.months, v.ever, v.split, I]);
  const p = month.previous_window, since = month.counting_from || month.since;
  check(`${name}: what a change is against is said once`, v.range.endsWith(p.comparable ? `vs ${day(p.start)}–${day(p.end)}` : `counting since ${day(since)} ${since.slice(0, 4)}`) && !/not comparable|vs prior/.test(Object.values(v.tiles).map((t) => t.delta).join()), v.range);
  // A sync of the very day this runs on is named by its time alone.
  const synced = DATA.overview.archive_status.synced.wae.at, uaeDay = (t) => new Date(+new Date(t) + 4 * 36e5).toISOString().slice(0, 10), brief = uae(synced).slice(uaeDay(synced) === uaeDay(Date.now()) ? -9 : 0);
  check(`${name}: UAE time`, v.fresh === "Synced " + brief, [v.fresh, brief]);
  const ai = month.search_ai, eng = v.engines.join(" / ");
  check(`${name}: Google's AI Overview is a part of Google's figures`, eng.includes(`of which AI Overview|${ai ? `${num(ai.clicks)}|${num(ai.impressions)}|${pct(ai.ctr)}` : "—|—|—"}|`), eng);
  if (width === 960) check(`${name}: the controls keep to one row, whatever the date`, new Set(await frame.evaluate(() => ["gr-period", "gr-mode", "gr-scope"].map((id) => Math.round(document.getElementById(id).getBoundingClientRect().top)))).size === 1, v.fresh);
  check(`${name}: tiles fill their rows`, v.tileRows["gr-heads"].join() === (width > 900 ? "4" : "2,2") && v.tileRows["gr-pulse"].join() === (width > 652 ? "5" : "2,2,1") && v.tileGap.every((d) => Math.abs(d) <= 1), [v.tileRows, v.tileGap]);

  for (const tab of TABS) {
    await press(frame, `[data-tab="${tab}"]`);
    await sleep(210);
    const l = await layout(frame), at = await look(frame);
    check(`${name} ${tab}: opens alone`, at.tab === tab && at.panels.join() === tab, at.panels);
    check(`${name} ${tab}: fits, nothing cut or spilled`, l.over <= 0 && !l.cut.length && !l.spill.length && !l.clash.length && l.tabs, l);
    check(`${name} ${tab}: figures level, bars and headings on one line`, l.level && l.inset && l.tracks, l);
    check(`${name} ${tab}: every name on one line, whole`, !l.named.length, l.named);
    if (tab === "fleet") {
      const cols = await frame.evaluate(() => [...document.querySelectorAll("#gr-months th")].filter((n) => n.getClientRects().length).map((n) => n.textContent).join());
      check(`${name} fleet: every column of the months is seen, the average where there is room`, cols === I.head + ",Confirmed,Active,Inactive" + (width > 360 ? ",Avg/d" : ""), cols);
      check(`${name} fleet: active and inactive told apart, from each other and from the card`, l.inks.every((x) => x >= 3), l.inks);
      check(`${name} fleet: every figure inside its cell, clear of the lines`, !l.tight.length, l.tight);
      check(`${name} fleet: a split and what stands beside it start level`, l.beside.every((d) => d <= 1), l.beside);
    }
    if (width === 960) check(`${name} ${tab}: within two screens`, l.height <= 1700, l.height);
    if (width < 600) check(`${name} ${tab}: controls a finger wide`, l.tap >= 44, l.tap);
    await shoot(page, frame, `view-${tab}-${mode}-${width}`);
  }
  await press(frame, '[data-tab="overview"]');

  // Every tile draws its own metric, and says so.
  const series = await frame.evaluate(async () => {
    const out = {};
    for (const b of document.querySelectorAll(".gr-pick-me")) {
      b.click();
      await new Promise((r) => setTimeout(r, 0));
      out[b.dataset.metric] = { on: [...document.querySelectorAll('.gr-pick-me[aria-pressed="true"]')].map((n) => n.dataset.metric).join(), metric: document.getElementById("gr-metric").value,
        stat: [...document.querySelectorAll("#gr-total-a .gr-parts > span")].map((s) => s.textContent.replace(/^ · /, "")).join(" · "), saved: JSON.parse(localStorage.getItem("growth_view_prefs_v1")).metric };
    }
    return out;
  });
  check(`${name}: each tile opens its metric in the chart, and it is kept`, Object.entries(series).every(([k, s]) => s.on === k && s.metric === k && s.saved === k && s.stat.startsWith(stat(month, k))), Object.entries(series).map(([k, s]) => [k, s, stat(month, k)]).filter(([k, s, w]) => !(s.on === k && s.metric === k && s.stat.startsWith(w))));
  if (width < 600) {
    await press(frame, '[data-metric="downloads"]');
    await sleep(900);                                  // its own scroll, over before the next
    await frame.evaluate(() => scrollTo(0, 0));
    await sleep(100);
    await press(frame, '[data-metric="visitors"]');
    await sleep(900);
    const seen = await frame.evaluate(() => { const r = document.getElementById("gr-canvas").getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom), innerHeight]; });
    check(`${name}: a tile brings its chart into view`, seen[0] >= -1 && seen[1] <= seen[2] + 1, seen);
    // The one already drawn, tapped again from the top: no new chart, but there it is.
    await frame.evaluate(() => { scrollTo(0, 0); window.__svg = document.querySelector("#gr-chart-a svg"); });
    await sleep(100);
    await press(frame, '[data-metric="visitors"]');
    await sleep(900);
    const again = await frame.evaluate(() => { const r = document.getElementById("gr-canvas").getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom), innerHeight, scrollY, document.querySelector("#gr-chart-a svg") === window.__svg]; });
    check(`${name}: so does the tile already chosen, drawing nothing again`, again[0] >= -1 && again[1] <= again[2] + 1 && again[3] > 0 && again[4], again);
    const tabs = await Promise.all(["Downloads & Apps", "Fleet & Retention", "Social & Search"].map((n) => frame.$(`aria/${n}[role="tab"]`)));
    check(`${name}: the tabs keep their whole names for a screen reader`, tabs.every(Boolean), tabs.map(Boolean));
  }

  // Two metrics side by side, their charts level; followers' net change, impressions' sum.
  await pick(frame, "gr-metric", "x_impressions");
  await pick(frame, "gr-compare", "x_followers");
  const c = await look(frame), read = daysOf(DATA.overview, month, "x_followers");
  check(`${name}: two charts, X's sum and net change`, c.b.shown && c.a.stat.startsWith(stat(month, "x_impressions")) && c.b.stat === T.x.net && (width < 760 || c.a.top === c.b.top) && (read.length ? c.b.lines + c.b.readout.length > 0 : c.b.said === "No snapshot in this window") && (await layout(frame)).over <= 0, [c.a, c.b]);
  await pick(frame, "gr-metric", "app_downloads");
  await pick(frame, "gr-compare", "downloads");
  await shoot(page, frame, `view-two-${mode}-${width}`);
  const a2 = await look(frame);
  check(`${name}: the names at the lines' ends stand clear of one another`, !(await layout(frame)).clash.length, (await layout(frame)).clash);
  check(`${name}: the chart says how many days are whole`, a2.a.stat.startsWith(words("Total " + T.app.val, month.metrics.app_downloads.whole ? "" : T.app.words)), [a2.a.stat, T.app.words]);
  check(`${name}: a day a store was not read on is dashed, on an axis from 0`, a2.a.ticks[0] === "0" && (month.metrics.app_downloads.whole || a2.a.dashed > 0 || daysOf(DATA.overview, month, "app_downloads").length < 3), a2.a);
  await pick(frame, "gr-compare", p.comparable ? "prior" : "none");
  const pr = await look(frame);
  check(`${name}: so do three of them`, !(await layout(frame)).clash.length, (await layout(frame)).clash);
  check(`${name}: the days before are one more line, or not offered`, p.comparable ? pr.compare === "prior" && pr.a.dashed === (month.metrics.app_downloads.whole ? 1 : 2) && pr.a.solid === a2.a.solid && !pr.b.shown : pr.compare !== "prior" && !pr.b.shown, [pr.compare, pr.a]);
  await pick(frame, "gr-metric", "downloads");

  // Today: yesterday beside it, and unknown is no 0.
  await press(frame, '#gr-period [data-days="today"]');
  const t = await look(frame), tn = told(now), y = kpi(now, "downloads").previous;
  check(`${name}: neither picker is ever empty`, [v, a2, pr, t].every((s) => s.picks.every(Boolean)) && pr.picks[1] === (p.comparable ? `vs prior ${p.days}d` : "Compare"), [v, a2, pr, t].map((s) => s.picks));
  const hubs = kpi(now, "fleet_mau");
  check(`${name}: Today leads with today's hubs, the month's under them`, sameInstalls(t, installs(now)) && t.tiles.installs.delta === (hubs.dau_avg_previous === null ? "" : `yesterday ${one(hubs.dau_avg_previous)}`), [t.tiles.installs, installs(now)]);
  // Before its first sync nothing under the chart is shown, and the downloads are unknown.
  const desktop = now.synced_today ? sameDesktop(t, tn) : t.tiles.downloads.val === "—" && t.tiles.downloads.sub === "Not synced today" && !t.snapshot;
  check(`${name}: Today has yesterday beside it`, desktop && t.tiles.downloads.delta === (y === null ? "" : `yesterday ${num(y)}`) && t.a.stat === `Today ${now.synced_today ? tn.total : "—"}` && t.range.endsWith("vs yesterday"), [t.tiles.downloads, t.a.stat, t.range]);
  check(`${name}: Today's stores and X, unknown is no 0`, sameApp(t, tn) && sameX(t, tn.x) && (now.metrics.app_downloads.total !== null || t.tiles.app_downloads.val === "—"), [t.tiles.app_downloads, tn.app, t.x, tn.x]);
  check(`${name}: Today fits`, (await layout(frame)).over <= 0 && !(await layout(frame)).cut.length, await layout(frame));
  await shoot(page, frame, `view-today-${mode}-${width}`);
  await press(frame, '#gr-period [data-days="30"]');
  await press(frame, '#gr-mode [data-live="1"]');
  const lv = await look(frame);
  check(`${name}: Live runs through today`, sameDesktop(lv, told(live30)) && sameApp(lv, told(live30)) && new RegExp(`${day(now.today)}( \\d{4})? UTC`).test(lv.range) && sameInstalls(lv, installs(live30)) && (live30.previous_window.comparable ? lv.range.includes(`${live30.previous_window.days} full days vs`) : true), [lv.range, lv.tiles.downloads]);
  await shoot(page, frame, `view-live-${mode}-${width}`);
  await press(frame, '[data-tab="fleet"]');
  const lf = await layout(frame);
  check(`${name}: Live's months fit, level`, lf.over <= 0 && !lf.cut.length && !lf.spill.length && lf.level, lf);
  await shoot(page, frame, `view-live-fleet-${mode}-${width}`);
  await press(frame, '[data-tab="overview"]');
  await press(frame, '#gr-mode [data-live="0"]');

  if (DATA.report) {
    await press(frame, "#gr-toggle-report");
    await frame.waitForFunction(() => !document.getElementById("gr-r-md").hidden, { timeout: 5000 });
    const r = await frame.evaluate(() => [document.getElementById("gr-r-md").textContent, document.getElementById("gr-toggle-report").getAttribute("aria-expanded"), document.documentElement.scrollWidth - innerWidth]);
    check(`${name}: the investor report gives the same figure`, r[0].includes(`| Unique downloads | ${T.total} |`) && r[0].includes(`**Downloads**: ${T.total} (unique downloads, `) && !REQUESTS.test(r[0]) && r[1] === "true" && r[2] <= 0, r[0].slice(0, 700));
    await shoot(page, frame, `view-report-${mode}-${width}`);
    await press(frame, "#gr-report-close");
    check(`${name}: the report closes`, await frame.evaluate(() => document.getElementById("gr-report-panel").hidden && document.activeElement.id === "gr-toggle-report"));
  }
  const s = await said(page);
  check(`${name}: no error, no needless reload`, !s.faults.length && !s.errors.length && s.runs.join() === (DATA.report ? "growth_investor_report" : ""), s);
  await page.close();
}

// --- What is the same at every width ------------------------------------------------------------------
const each = (o, change) => { for (const set of [o.scopes, o.live]) for (const scope of Object.values(set)) for (const w of Object.values(scope)) change(w); return o; };
const CASES = {
  async lint(browser) {
    const { page } = await open(browser, 960, "dark");
    const found = await page.evaluate((h) => [window.lint(h), window.kit(h)], HTML);
    check("Pill's linter: 0 findings", found[0].length === 0, found[0]);
    check("the page needs no more than kit 2", found[1] === 2, found[1]);
    await page.close();
  },
  async keys(browser) {
    const { page, frame } = await open(browser, 960, "dark");
    const tab = () => frame.evaluate(() => [document.querySelector("#gr-tabs [aria-selected=true]").dataset.tab, document.activeElement.id]);
    await frame.focus("#gr-t-overview");
    const seen = [];
    for (const k of ["2", "5", "3", "ArrowRight", "ArrowRight", "ArrowRight", "ArrowLeft", "Home", "End"]) { await page.keyboard.press(k); seen.push((await tab())[0]); }
    check("keys: 1 to 5 open a place, arrows walk them", seen.join() === "downloads,social,acquisition,fleet,social,overview,social,overview,social", seen);
    check("keys: the open tab has the focus", (await tab())[1] === "gr-t-social", await tab());
    await page.keyboard.press("r");
    await sleep(100);
    check("keys: r reads the dataset again", (await said(page)).runs.join() === "growth_overview", (await said(page)).runs);
    await press(frame, "#gr-toggle-report");
    await frame.focus("#gr-r-title");
    await page.keyboard.type("2r");
    check("keys: typed words are words", (await tab())[0] === "social" && (await frame.evaluate(() => document.getElementById("gr-r-title").value)).includes("2r") && (await said(page)).runs.filter((r) => r === "growth_overview").length === 1, await tab());
    await page.keyboard.down("Control"); await page.keyboard.press("1"); await page.keyboard.up("Control");
    check("keys: with Ctrl held they are the browser's", (await tab())[0] === "social");
    // A tile by the keyboard alone.
    await press(frame, '[data-tab="overview"]');
    await frame.focus('[data-metric="visitors"]');
    await page.keyboard.press("Enter");
    check("keys: Enter on a tile draws it", (await look(frame)).metric === "visitors");
    await page.close();
  },
  async kept(browser) {
    const { page, frame } = await open(browser, 960, "light", { prefs: { days: "90", live: true, scope: "all", tab: "fleet", retMode: "rate_on_or_after", metric: "hubs", compare: "stars" } });
    const v = await look(frame), b = await frame.evaluate(() => ["#gr-period", "#gr-mode", "#gr-scope", "#gr-ret-mode"].map((s) => document.querySelector(s + ' [aria-pressed="true"]').textContent));
    check("choices are kept: period, days, scope, place, rule, chart", b.join() === "90d,Live,All,On or after day N" && v.tab === "fleet" && v.metric === "hubs" && v.compare === "stars" && v.b.shown, [b, v.tab, v.metric, v.compare]);
    await press(frame, '[data-tab="overview"]');
    await sleep(250);
    const drawn = await frame.evaluate(() => ["a", "b"].map((s) => { const n = document.querySelector(`#gr-chart-${s} :is(svg, canvas)`); return n ? Math.round(n.getBoundingClientRect().width) : null; }));
    check("a chart first drawn unseen takes its width when seen", drawn.every((w) => w === null || w > 300), drawn);
    // The metric it is set against, chosen itself: the two change places.
    await press(frame, '[data-metric="stars"]');
    const s = await look(frame);
    check("two metrics change places", s.metric === "stars" && s.compare === "hubs", [s.metric, s.compare]);
    await page.close();
    const odd = await open(browser, 960, "dark", { prefs: { days: "nope", tab: 7, metric: "constructor", compare: "", section: "all", seriesA: "pageviews" } });
    await pick(odd.frame, "gr-compare", "no such choice");
    const o = await look(odd.frame), f = await said(odd.page);
    check("a choice nobody could make is the default", o.tab === "overview" && o.metric === "downloads" && o.picks[1] === "Compare" && !f.errors.length, [o.tab, o.metric, o.picks, f]);
    await odd.page.close();
  },
  async sync(browser) {
    const { page, frame } = await open(browser, 960, "dark");
    await press(frame, "#gr-sync");
    await frame.waitForFunction(() => !document.getElementById("gr-banner").hidden, { timeout: 5000 });
    const b = await frame.evaluate(() => [document.getElementById("gr-banner-text").textContent, document.getElementById("gr-sync-label").textContent, document.getElementById("gr-sync").disabled]);
    check("sync says what it read", b[0] === "Synced · 3 ok · skipped: bing" && b[1] === "Sync" && !b[2] && (await said(page)).runs.join() === "growth_sync,growth_overview", b);
    await page.close();
  },
  async states(browser) {
    for (const [state, want] of [["stale", /^Stale · /], ["failed", /^Refresh failed · /], ["refreshing", /^Refreshing$/]]) {
      const { page, frame } = await open(browser, 960, "dark", { envelope: { state } });
      const v = await look(frame);
      check(`a ${state} dataset says so, its figures still there`, want.test(v.fresh) && v.tiles.downloads.val === T.total, v.fresh);
      await page.close();
    }
    const none = await open(browser, 390, "dark", { overview: null });
    check("no dataset yet: says so and asks for it", (await none.frame.evaluate(() => !document.getElementById("gr-empty").hidden && document.querySelectorAll("[role=tabpanel]:not([hidden])").length === 0)) && (await said(none.page)).runs.join() === "growth_overview" && !(await said(none.page)).errors.length, await said(none.page));
    await none.page.close();
    // The morning after, before the first sync.
    const early = each(structuredClone(DATA.overview), (o) => { if (o.days === "today") { o.synced_today = false; for (const k of o.kpis) if (["visitor_days", "pageviews", "intent", "downloads"].includes(k.key)) k.current = null; } });
    const e = await open(browser, 390, "light", { overview: early, prefs: { days: "today" } });
    const v = await look(e.frame);
    check("today before its first sync: dashes, and only what is known", v.fresh === "Not synced today" && v.tiles.downloads.val === "—" && v.tiles.visitors.sub === "Not synced today" && !v.snapshot, [v.fresh, v.tiles.downloads, v.snapshot]);
    await press(e.frame, '[data-tab="fleet"]');
    const u = await look(e.frame);
    check("today before its first sync: the other places say so", u.unsynced && !u.panels.length, u.panels);
    await e.page.close();
  },
  // A month not read, or read in part, and a relay never read: dashes, in the place of no other figure.
  async unknown(browser) {
    const shown = async (what, change, test) => {
      for (const [width, mode] of [[960, "light"], [390, "dark"]]) {
        const { page, frame } = await open(browser, width, mode, { overview: each(structuredClone(DATA.overview), change) });
        await press(frame, '[data-tab="fleet"]');
        const v = await look(frame), l = await layout(frame);
        check(`${what} ${width}`, test(v) && !/undefined|NaN|null/.test(v.page) && l.over <= 0 && !l.cut.length && !l.spill.length, [v.hubs, v.confirmed, v.bars, v.ever, v.relay, v.tiles.hubs, l]);
        await page.close();
      }
    };
    await shown("another month's count is not put under this month's name", (o) => { const f = o.metrics.fleet; for (const c of Object.keys(f.mau)) f.mau[c].period = "2020-01"; f.mau_total = null; },
      (v) => v.hubs.length > 0 && v.hubs.every((r) => { const [name, daily, , of] = r.split("|"), f = month.metrics.fleet; return of === "—" && daily === known(name === "Total" ? f.dau_total : f.dau[name] ? f.dau[name].installs : null); }));
    await shown("active without a total: the figure, and no bar it would fill", (o) => {
      const f = o.metrics.fleet, m = f.confirmed; Object.assign(m, { total: null, active: 3, inactive: null }); Object.assign(f, { prior_month: null, cumulative: null, lead: m.period }); kpi(o, "fleet_mau").current = null; },
      (v) => v.confirmed.map((t) => t.replace(/^(Confirmed|Active|Inactive)(—|3).*/, "$1$2")).join() === "Confirmed—,Active3,Inactive—" && v.bars.startsWith("0,"));
    await shown("a relay never read: no 0 beside what is unknown", (o) => {
      const r = o.metrics.relay, none = (x, keys) => { for (const k of keys) x[k] = null; };
      none(r, ["hubs_dau", "hubs_wau", "hubs_mau", "hubs_dau_avg", "new_hubs", "tunnels_opened", "pair_redirects", "pair_to_tunnel", "devices_per_hub"]); none(r.confirmed_all_time, Object.keys(r.confirmed_all_time));
      none(kpi(o, "remote_mau"), ["current", "compared", "previous", "delta_pct", "devices_per_hub"]); },
      (v) => v.relay.length === 8 && v.relay.every((t) => t.endsWith("|—")) && v.ever.every((t) => t.includes("—")) && v.bars.endsWith(",0") && v.tiles.hubs.val === "—");
  },
  // A dataset from before a figure this page shows: still drawn, and read again as the View opens.
  async older(browser) {
    for (const [what, change, whole] of [["unique downloads", (o) => { delete o.metrics.downloads.unique_downloads; }],
      ["the App Store's clicks", (o) => { delete o.metrics.website.store_clicks; }],
      ["the X account", (o) => { delete o.metrics.discovery.x; delete o.x_live; o.kpis = o.kpis.filter((k) => k.key !== "x_followers"); }],
      ["the app stores", (o) => { delete o.app_kpi; delete o.metrics.app_downloads; delete o.metrics.combined_downloads; }, (d) => { delete d.app_series; for (const s of Object.values(d.series)) delete s.app_downloads; }],
      ["confirmed installs", (o) => { for (const k of ["confirmed", "prior_month", "lead", "cumulative"]) delete o.metrics.fleet[k]; delete o.metrics.relay.confirmed_all_time; }, (d) => { delete d.fleet_months; }],
      ["the tiles' own days", () => {}, (d) => { for (const s of Object.values(d.series)) for (const k of ["visitors", "intent", "installs"]) delete s[k]; }]]) {
      const data = each(structuredClone(DATA.overview), change);
      if (whole) whole(data);
      const { page, frame } = await open(browser, 960, "dark", { overview: data });
      await page.waitForFunction(() => window.said.runs.length > 0, { timeout: 5000 }).catch(() => {});
      const s = await said(page), v = await look(frame);
      check(`a dataset from before ${what} is drawn, and refreshed on opening`, s.runs.join() === "growth_overview" && !s.faults.length && !s.errors.length && Object.keys(v.tiles).length === 9 && !/undefined|NaN/.test(v.page), [s, v.page.match(/.{30}(undefined|NaN).{10}/)]);
      await page.close();
    }
  },
  // Nobody has read the X account or an app store yet: dashes, never 0, and every row still full.
  async unread(browser) {
    const none = each(structuredClone(DATA.overview), (o) => {
      for (const part of [o.metrics.discovery.x, o.x_live, kpi(o, "x_followers")]) for (const k of Object.keys(part)) if (!["key", "label", "kind", "handle"].includes(k)) part[k] = k === "content_days" ? 0 : null;
      const a = o.metrics.app_downloads;
      Object.assign(a, { total: null, last_day: null, through: null, whole: false, configured_stores: [] });
      for (const s of a.stores) Object.assign(s, { figure: null, count: null, in_total: false, redownloads: null, updates: null, uninstalls: null, days: 0, last_day: null });
      o.metrics.combined_downloads = { desktop: o.metrics.downloads.unique_downloads, mobile: null, total: null };
      Object.assign(o.app_kpi, { current: null, compared: null, previous: null, delta_pct: null, through: null, whole: false });
    });
    for (const s of Object.values(none.series)) s.x_followers = s.x_impressions = s.app_downloads = [];
    for (const k of Object.keys(none.app_series)) none.app_series[k] = [];
    const t = told(none.scopes.public["30"], none);
    for (const width of WIDTHS) {
      const { page, frame } = await open(browser, width, width === 700 ? "light" : "dark", { overview: none });
      const v = await look(frame);
      check(`nothing read, ${width}: X is dashes, never 0`, sameX(v, t.x) && v.tiles.x_followers.val === "—" && v.x.facts.every((f) => f.includes("|—|")) && v.x.engagements === "Total —" && !v.x.promoted, v.x);
      check(`nothing read, ${width}: mobile is a dash awaiting its first sync, clicks still apart`, v.tiles.app_downloads.val === "—" && v.tiles.app_downloads.sub === "Awaiting sync" && v.stores.length === 7 && v.stores.every((r) => r.endsWith("|Awaiting sync")) && v.mix[1] === "Mobile first-time—" && !/%/.test(v.mix.join()) && v.clicksTotal === T.clicksTotal, [v.tiles.app_downloads, v.stores, v.mix]);
      await press(frame, '[data-metric="app_downloads"]');
      await pick(frame, "gr-compare", "x_followers");
      const c = await look(frame);
      check(`nothing read, ${width}: the charts say so`, c.a.stat === "Total —" && c.a.said === "No store figures in this window · Awaiting sync" && c.b.stat === "Net —" && c.b.said === "No snapshot in this window", [c.a, c.b]);
      check(`nothing read, ${width}: fits`, (await layout(frame)).over <= 0 && !(await layout(frame)).cut.length, await layout(frame));
      if (width === 960 || width === 390) await shoot(page, frame, `view-unread-${width}`);
      await press(frame, '[data-tab="downloads"]');
      if (width === 960 || width === 390) await shoot(page, frame, `view-unread-downloads-${width}`);
      await page.close();
    }
  },
  // The stores' days, as they may be missing: in the middle, at the end, or not at all.
  async stores(browser) {
    if (month.window.days < 5) return;                  // two days have no middle
    const P = month.window, last = P.end, shift = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
    const span = (a, b) => Array.from({ length: Math.max(between(a, b) + 1, 0) }, (_, i) => shift(a, i));
    // Every window as report.app_downloads would answer, were these the days the two stores were read on.
    const read = (value, skip = []) => {
      const data = structuredClone(DATA.overview), from = shift(data.scopes.public.all.window.start, -400);
      const days = Object.fromEntries(["app_store", "google_play"].map((s) => [s, span(from, last).filter((d) => !skip.includes(`${s} ${d}`))]));
      each(data, (o) => {
        const a = o.metrics.app_downloads, W = span(o.window.start, o.window.end), got = (s) => W.filter((d) => days[s].includes(d));
        for (const s of a.stores) Object.assign(s, days[s.store] ? { figure: "first_downloads", in_total: true, count: got(s.store).length ? got(s.store).length * value : null, days: got(s.store).length, last_day: days[s.store].at(-1) } : { figure: null, in_total: false, count: null, days: 0, last_day: null, redownloads: null, updates: null });
        const two = a.stores.filter((s) => s.in_total), sums = two.map((s) => s.count).filter((n) => n !== null);
        Object.assign(a, { total: sums.length ? sums.reduce((n, m) => n + m, 0) : null, whole: W.length > 0 && two.every((s) => s.days === W.length), through: two.map((s) => s.last_day).sort()[0], last_day: two.map((s) => s.last_day).sort().at(-1) });
        o.metrics.combined_downloads = { desktop: o.metrics.downloads.unique_downloads, mobile: a.total, total: o.metrics.downloads.unique_downloads + (a.total || 0) };
        Object.assign(o.app_kpi, { current: a.total, compared: a.total, previous: a.whole ? a.total : null, delta_pct: a.whole ? 0 : null, through: a.through, whole: a.whole });
      });
      for (const s of Object.keys(data.app_series)) data.app_series[s] = (days[s.slice(14)] || []).map((d) => [d, value]);
      for (const s of Object.values(data.series)) s.app_downloads = span(from, last).map((d) => [d, ["app_store", "google_play"].filter((k) => days[k].includes(d)).length * value]).filter(([d]) => days.app_store.includes(d) || days.google_play.includes(d));
      return data;
    };
    const mid = shift(P.start, Math.floor(P.days / 2)), tail = [last];
    const shown = async (data, prefs, width = 960) => {
      const { page, frame } = await open(browser, width, "dark", { overview: data, prefs: { metric: "app_downloads", compare: "none", ...prefs } }), v = await look(frame);
      return { page, frame, v };
    };
    const gap = read(3, [`google_play ${mid}`]), late = read(3, tail.map((d) => `google_play ${d}`)), all = read(3), zero = read(0);

    const g = await shown(gap), gt = told(gap.scopes.public["30"], gap);
    check("a gap in the middle: Partial, though both stores reach the last day", gap.scopes.public["30"].metrics.app_downloads.through === last && g.v.tiles.app_downloads.delta === "Partial" && g.v.tiles.app_downloads.sub.includes(`Play ${3 * (P.days - 1)} (${P.days - 1}/${P.days} d)`) &&
      g.v.app.endsWith(`Partial · ${P.days - 1}/${P.days} days complete`) && sameApp(g.v, gt) && !/behind/.test(g.v.stores.join()), [g.v.tiles.app_downloads, g.v.app, g.v.mix, g.v.stores]);
    if (P.days > 4) {
      check("a gap in the middle: its day is dashed, the solid line broken there", g.v.a.dashed === 1 && g.v.a.solid === 2, g.v.a);
      check("a gap in the middle: only what ends the line is named there", !/Partial/.test(g.v.a.said.replace(/^.*partial/, "")) && !(await layout(g.frame)).clash.length, [g.v.a.said, (await layout(g.frame)).clash]);
      await g.frame.focus("#gr-chart-a .u-chart-plot");
      await g.page.keyboard.press("Home");
      for (let i = 0; i < Math.floor(P.days / 2); i++) await g.page.keyboard.press("ArrowRight");
      check("a gap in the middle: the chart calls that day partial", (await look(g.frame)).a.readout === `${day(mid)} Mobile app downloads 3 partial`, (await look(g.frame)).a.readout);
    }
    await shoot(g.page, g.frame, "view-store-gap-960");
    await g.page.close();

    const l = await shown(late, {}, 340);
    check("a store a day late: Partial, how far behind in the row that always shows", l.v.tiles.app_downloads.delta === "Partial" && sameApp(l.v, told(late.scopes.public["30"], late)) && l.v.stores[1].endsWith("1d behind") && l.v.a.dashed <= 1, [l.v.stores, l.v.a]);
    await press(l.frame, '[data-tab="downloads"]');
    const row = await l.frame.evaluate(() => [...document.querySelectorAll("#gr-stores tbody tr")].map((tr) => [...tr.cells].filter((c) => c.getClientRects().length).map((c) => c.textContent).join("|")));
    check("a store a day late, 340: coverage, lag and Awaiting sync are all on screen", row[1].includes(`${P.days - 1}/${P.days} PT days`) && row[1].endsWith("1d behind") && row.slice(2).every((r) => r.endsWith("|Awaiting sync")), row);
    await l.page.close();

    // The store that is late had nobody: the two names end at one height, against the plot's top.
    const flat = read(3, [`google_play ${last}`]);
    for (const s of [flat]) for (const v of Object.values(s.series)) v.app_downloads = v.app_downloads.map(([d, n]) => [d, d === last ? 6 : n]);
    for (const [prefs, width] of [[{}, 960], [{ compare: "prior" }, 960], [{ compare: "prior" }, 340], [{ compare: "downloads" }, 700]]) {
      const f = await shown(flat, prefs, width), c = (await layout(f.frame)).clash;
      check(`names at one height, ${width} ${prefs.compare || "alone"}: none on another`, !c.length && f.v.a.said.includes("Partial"), [c, f.v.a.said]);
      await f.page.close();
    }

    // Nobody was read on the first day: that is no 0, though the axis has one there.
    const bare = await shown(read(3, [`app_store ${P.start}`, `google_play ${P.start}`, `google_play ${last}`]));
    await bare.frame.focus("#gr-chart-a .u-chart-plot");
    await bare.page.keyboard.press("Home");
    check("a first day nobody was read on: not reported, never 0", (await look(bare.frame)).a.readout === `${day(P.start)} Not reported` && bare.v.a.ticks[0] === "0", (await look(bare.frame)).a);
    await bare.page.close();

    const w = await shown(all);
    check("every store read on every day: a change, a share, no word of a part", sameApp(w.v, told(all.scopes.public["30"], all)) && w.v.tiles.app_downloads.delta === "0.0%" && w.v.share > 0 && !/Partial/.test(w.v.page) && !w.v.a.dashed && w.v.app.endsWith(`${P.days}/${P.days} days complete`), [w.v.tiles.app_downloads, w.v.mix, w.v.app]);
    await press(w.frame, '#gr-mode [data-live="1"]');
    const wl = await look(w.frame);
    check("every full day read, Live: no Partial, no share of a day the stores have yet to give", wl.tiles.app_downloads.delta === "to " + day(last) && !wl.share && !/%/.test(wl.mix.join()) && !wl.page.includes("Partial"), [wl.tiles.app_downloads, wl.mix]);
    await press(w.frame, '#gr-period [data-days="all"]');
    const long = await w.frame.evaluate(() => [document.querySelectorAll("#gr-chart-a svg").length, [...document.querySelectorAll("#gr-chart-a svg circle")].filter((c) => getComputedStyle(c).display !== "none").length].join());
    check("a long period is drawn as a short one is, no dot in the axis's corner", long === "1,0", long);
    check("every full day read, All: the same", (await look(w.frame)).tiles.app_downloads.delta === "to " + day(last), (await look(w.frame)).tiles.app_downloads);
    await w.page.close();

    const ga = await shown(gap, { days: "all" }), gl = await shown(gap, { live: true });
    check("a gap in the middle, All and Live: Partial there too", [ga, gl].every((s) => s.v.tiles.app_downloads.delta === "Partial" && !s.v.share) && sameApp(ga.v, told(gap.scopes.public.all, gap)) && sameApp(gl.v, told(gap.live.public["30"], gap)), [ga.v.tiles.app_downloads, gl.v.tiles.app_downloads]);
    await ga.page.close(); await gl.page.close();

    const z = await shown(zero);
    check("read, and nobody downloaded: a whole 0, never a dash", z.v.tiles.app_downloads.val === "0" && z.v.tiles.app_downloads.delta !== "Partial" && z.v.a.said === "None in this window" && !/Partial|Awaiting sync · /.test(z.v.app) && z.v.app === `First-time 0 · ${P.days}/${P.days} days complete`, [z.v.tiles.app_downloads, z.v.a, z.v.app]);
    await z.page.close();

    // Google's bulk report may hold updates: named so in the picker, the readout and the table, until it is first-time.
    const bulk = each(read(3), (o) => Object.assign(o.metrics.app_downloads.stores[1], { figure: "unsplit_downloads", in_total: false }));
    const b = await shown(bulk, { metric: "app_downloads_google_play" });
    check("a count that is in no total says so wherever it is named", b.v.picks[0] === "Google Play (not in total)" && b.v.a.readout.includes("Google Play (not in total) 3") && b.v.stores.some((r) => r.startsWith("Google Play") && r.includes("may include updates · not in total")) && b.v.tiles.app_downloads.sub.endsWith("Play " + num(3 * P.days) + " not in total"), [b.v.picks, b.v.a.readout, b.v.tiles.app_downloads.sub]);
    // A store chosen stays chosen in a period it has nothing for, and the chart says how far it reaches.
    await press(b.frame, '#gr-period [data-days="today"]');
    const kept = await look(b.frame);
    check("a store chosen stays chosen where it has nothing yet", kept.metric === "app_downloads_google_play", kept.metric);
    await b.page.close();
    const far = read(3, span(shift(last, -9), last).map((d) => `google_play ${d}`)), e = await shown(far, { days: "7", metric: "app_downloads_google_play" });
    check("a store with nothing in the period: still chosen, and says how far it reported", e.v.metric === "app_downloads_google_play" && e.v.a.said === `No Google Play figures in this window · Reported to ${day(shift(last, -10))}`, [e.v.metric, e.v.a.said]);
    await e.page.close();
  },
  // A report answers what the form says, or it is not exported.
  async report(browser) {
    const { page, frame } = await open(browser, 390, "dark");
    const now = () => frame.evaluate(() => { const $ = (id) => document.getElementById(id), md = $("gr-r-md"); return { said: [...$("gr-r-status").querySelectorAll(".gr-parts > span")].map((s) => s.textContent.replace(/^ · /, "")).join(" · ") || $("gr-r-status").textContent, off: ["gr-r-copy-md", "gr-r-csv", "gr-r-copy-json"].map((id) => $(id).disabled).join(), build: $("gr-r-build").disabled,
      md: md.hidden ? null : md.textContent, stale: md.hasAttribute("data-stale"), empty: !$("gr-r-empty").hidden }; });
    const plan = (...p) => page.evaluate((x) => { window.plans = x; }, p), OFF = "true,true,true", ON = "false,false,false";
    const type = (id, value) => frame.evaluate((i, v) => { const n = document.getElementById(i); n.value = v; n.dispatchEvent(new Event("input", { bubbles: true })); }, id, value);
    await plan({ ms: 60 });
    await press(frame, "#gr-toggle-report");
    const b = await now();
    check("report: nothing to export while it is built", b.off === OFF && b.build && b.said === "Building…", b);
    await sleep(200);
    const r = await now();
    check("report: ready", r.off === ON && !r.stale && r.said.startsWith("Ready · "), r);

    await type("gr-r-note", "new draft");
    const e = await now();
    check("report: an edit ends it at once: no export, and it says what to do", e.off === OFF && e.stale && e.said === "Changed · Generate" && !e.build, e);
    await frame.evaluate(() => { for (const id of ["gr-r-copy-md", "gr-r-csv", "gr-r-copy-json"]) { const n = document.getElementById(id); n.disabled = false; n.click(); n.disabled = true; } });
    await sleep(50);
    check("report: not even a click that gets through copies the old draft", !(await said(page)).copied, (await said(page)).copied);
    await shoot(page, frame, "view-report-changed-390");
    await press(frame, "#gr-report-close");
    await press(frame, "#gr-toggle-report");
    check("report: closed and opened again, it is still the old draft", (await now()).off === OFF && (await now()).said === "Changed · Generate", await now());
    await type("gr-r-note", "");
    check("report: with the words put back it is ready again", (await now()).off === ON && !(await now()).stale, await now());

    await type("gr-r-note", "new draft");
    await plan({ ms: 20 });
    await press(frame, "#gr-r-build");
    await sleep(150);
    await press(frame, "#gr-r-copy-md");
    await sleep(50);
    const copied = (await said(page)).copied || [];
    check("report: generated again, what is copied is the new draft", copied.length === 1 && JSON.parse(copied[0]).note === "new draft", copied);

    // 90d then 30d, the first answer last.
    await plan({ ms: 300 }, { ms: 20 });
    await press(frame, '#gr-presets [data-preset="90"]');
    await press(frame, '#gr-presets [data-preset="30"]');
    await sleep(120);
    const first = await now(), from = await frame.evaluate(() => document.getElementById("gr-r-from").value);
    await sleep(350);
    const after = await now();
    check("report: the last period asked for wins, however late the other answers", first.off === ON && JSON.parse(first.md).from === from && after.md === first.md && after.off === ON, [from, first, after]);

    // Edited while it is built: that answer is not for these inputs.
    await plan({ ms: 80 });
    await press(frame, "#gr-r-build");
    await type("gr-r-title", "Another title");
    const mid = await now();
    await sleep(200);
    const end = await now();
    check("report: an answer to inputs since changed is not shown as ready", mid.off === OFF && !mid.build && end.off === OFF && end.said === "Changed · Generate" && end.md === after.md, [mid, end]);

    await plan({ fail: true, ms: 10 });
    await press(frame, "#gr-r-build");
    await sleep(100);
    const bad = await now();
    check("report: one that failed leaves nothing to export and no old draft", bad.off === OFF && bad.md === null && bad.empty && bad.said === "Report failed · machine away" && !bad.build, bad);
    await plan({ ms: 10, data: { ok: false, error: "No store yet" } });
    await press(frame, "#gr-r-build");
    await sleep(100);
    check("report: nor does one the machine refused, which says why", (await now()).off === OFF && (await now()).said === "No store yet", await now());
    await type("gr-r-to", "2020-01-01");
    await press(frame, "#gr-r-build");
    check("report: dates that cannot be are said, and not asked for", (await now()).said === "To is before From" && (await now()).off === OFF, await now());
    check("report: no error", !(await said(page)).faults.length && !(await said(page)).errors.length, await said(page));
    await page.close();
  },
  // Every name the two pickers can hold, drawn whole beside its chevron; one over the other where they must.
  async pickers(browser) {
    for (const width of [340, 390, 700]) {
      const { page, frame } = await open(browser, width, "light");
      const cut = await frame.evaluate(async () => {
        const [a, b] = ["gr-metric", "gr-compare"].map((id) => document.getElementById(id)), pen = document.createElement("canvas").getContext("2d"), out = [];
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
        // The pickers come before the chart they are over, for the keyboard as for the eye.
        set(a, "downloads"); set(b, "none");
        const order = [...document.querySelectorAll("#gr-canvas :is(select, [tabindex='0'])")].map((n) => n.id || "plot").join();
        set(b, "visitors");
        return { out, order, two: [...document.querySelectorAll("#gr-canvas :is(select, [tabindex='0'])")].map((n) => n.id || "plot").join() };
      });
      check(`pickers ${width}: every choice is drawn whole, neither over the other`, !cut.out.length, cut.out);
      check(`pickers ${width}: the keyboard goes as the eye does`, /^gr-metric,gr-compare(,plot)?$/.test(cut.order) && /^gr-metric(,plot)?,gr-compare(,plot)?$/.test(cut.two), [cut.order, cut.two]);
      await page.close();
    }
  },
  // Figures as long as they may one day be, and in between the widths above.
  async long(browser) {
    const big = each(structuredClone(DATA.overview), (o) => {
      for (const k of o.kpis) if (k.kind === "int") { k.current = k.current === null ? null : 1234567; k.delta_pct = 12345.6; k.dau_avg = 98765.4; k.gained = 123456; k.gained_live = 12345; }
      o.metrics.downloads.unique_downloads = 1234567; o.metrics.downloads.homebrew_downloads = kpi(o, "downloads").homebrew = 123456;
      for (const s of o.metrics.app_downloads.stores) if (s.count !== null) Object.assign(s, { count: 1234567, redownloads: 123456, updates: 2345678 });
      Object.assign(o.metrics.app_downloads, { total: 2469134 }); Object.assign(o.app_kpi, { current: 2469134 }); o.metrics.combined_downloads = { desktop: 1234567, mobile: 2469134, total: 3703701 };
      for (const s of o.funnel) s.value = 1234567;
      if (o.metrics.fleet.cumulative) Object.assign(o.metrics.fleet.cumulative, { total: 1234567, active_1d: 123456, inactive_1d: 1111111, active_7d: 234567, inactive_7d: 1000000 });
      for (const m of [o.metrics.fleet.confirmed, o.metrics.fleet.prior_month, o.metrics.fleet.baseline]) if (m) Object.assign(m, { total: 1234567, active: 234567, inactive: 1000000, avg_daily: 98765.4 });
      Object.assign(o.metrics.relay.confirmed_all_time, { total: 1234567, active_7d: 234567, inactive_7d: 1000000 });
      const w = o.metrics.website, name = "a-rather-long-name-nobody-would-think-of.example.com";
      for (const r of [...w.inbound_campaigns, ...w.inbound_links]) Object.assign(r, { clicks: 123456, pageviews: 234567, downloads: 34567, email_links: 4567 });
      for (const [list, key] of [[w.inbound_campaigns, "path"], [w.inbound_links, "slug"], [w.top_referrers, "referrer_host"], [w.top_utm_sources, "utm_source"], [w.top_ctas, "target"], [o.metrics.fleet.version_adoption, "version"], [o.metrics.discovery.search.gsc.top_queries, "query"]]) if (list[0]) list[0][key] = name;
      o.metrics.downloads.homebrew = [{ cask: "pill", installs_30d: 12345, installs_90d: 123456, installs_365d: 1234567 }];
    });
    for (const list of Object.values(big.fleet_months)) for (const m of list) Object.assign(m, { total: 1234567, active: 234567, inactive: 1000000, avg_daily: 98765.4 });
    for (const width of [1100, 900, 830, 760, 640, 560, 390, 375, 360, 340]) {
      const { page, frame } = await open(browser, width, "dark", { overview: big });
      for (const tab of TABS) {
        await press(frame, `[data-tab="${tab}"]`);
        await sleep(30);
        const l = await layout(frame);
        check(`long figures ${width} ${tab}: fits, nothing cut or spilled`, l.over <= 0 && !l.cut.length && !l.spill.length, l);
        if ((width === 340 || width === 830) && tab !== "fleet") await shoot(page, frame, `view-long-${tab}-${width}`);
      }
      await page.close();
    }
  },
};

const work = [...Object.values(CASES), ...MODES.flatMap((m) => WIDTHS.map((w) => (b) => whole(b, m, w)))].reverse();
await Promise.all(Array.from({ length: +process.env.JOBS || 4 }, async () => {
  const browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  for (let job; (job = work.pop());) await job(browser).catch((e) => check("ran to its end", false, String(e && e.stack || e)));
  await browser.close();
}));
server.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
