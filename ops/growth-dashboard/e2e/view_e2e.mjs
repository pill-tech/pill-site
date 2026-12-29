// The Growth View (view/growth.html) in Pill's own runtime: its linter, then the page drawn at the widths
// a View is seen at, in Dark and Light, with every download and X figure on it held to the dataset's. Run it in
// a disposable sandbox or CI VM (it downloads Chromium), after a change to the View or before publishing
// one. PILL is a checkout of pill-tech/pill:
//   python3 -I -B ops/growth-dashboard/e2e/serve_fixture.py --mode seeded --view-data /tmp/view.json
//   npm i --no-save puppeteer@26.0.0 esbuild@0.25.0
//   PILL=../pill DATA=/tmp/view.json node ops/growth-dashboard/e2e/view_e2e.mjs
// And once more on `--mode launch`: days with no history, the X account read once.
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

// The whole page in one picture: the frame made as tall as what it holds. And, with `part`, that part alone.
async function shoot(page, frame, name, part) {
  await page.evaluate(() => { document.getElementById("stage").style.height = "800px"; });
  const h = await frame.evaluate(() => document.documentElement.scrollHeight);
  await page.evaluate((px) => { document.getElementById("stage").style.height = px + "px"; }, h);
  await new Promise((r) => setTimeout(r, 200));
  await page.screenshot({ path: path.join(OUT, name + ".png"), fullPage: true });
  if (!part) return;
  const clip = await frame.evaluate((sel) => { const b = document.querySelector(sel).getBoundingClientRect(); return { x: b.x + scrollX, y: b.y + scrollY, width: b.width, height: b.height }; }, part);
  await page.screenshot({ path: path.join(OUT, name + "-x.png"), clip });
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
    github: [text($("gr-gh-files-total")), bars("gr-gh-files")], stores: [...document.querySelectorAll("#gr-stores-apart > .gr-group-h")].map((g) => [...g.children].map(text).join("|")),
    intent: text([...document.querySelectorAll(".gr-kpi")].find((k) => text(k.querySelector(".gr-kpi-lbl")) === "Download intent (website)").querySelector(".gr-kpi-sub")), ink: ["gr-by-os", "gr-gh-files"].map((id) => { const f = document.querySelector(`#${id} .gr-fill`); return f && getComputedStyle(f).backgroundColor; }), labels: [...document.querySelectorAll(".gr-kpi-lbl")].map(text), page: document.body.innerText,
    over: document.documentElement.scrollWidth - innerWidth, cut,
  };
});

// Every place it gives the X account's, and how the KPI tiles fill their rows.
const lookX = (frame) => frame.evaluate(() => {
  const text = (n) => (n ? n.textContent.trim() : null), $ = (id) => document.getElementById(id), box = (n) => n.getBoundingClientRect();
  const kpi = [...document.querySelectorAll(".gr-kpi")].find((k) => text(k.querySelector(".gr-kpi-lbl")) === "X followers"), rows = {};
  document.querySelectorAll(".gr-kpi").forEach((k) => { const r = (rows[Math.round(box(k).top)] ||= { n: 0, right: 0 }); r.n++; r.right = Math.max(r.right, box(k).right); });
  const card = document.querySelector("section[aria-labelledby=gr-x-h]");
  return {
    kpi: kpi && ["val", "delta", "sub"].map((c) => text(kpi.querySelector(".gr-kpi-" + c)) || ""),
    facts: [...document.querySelectorAll("#gr-x-facts > div")].map((d) => [...d.children].map(text).join("|")), synced: text($("gr-x-synced")),
    engagements: text($("gr-x-engagements")), kinds: [...document.querySelectorAll("#gr-x-kinds > li")].map((li) => (li.querySelector("b") ? text(li.querySelector("b")) + " " + text(li.querySelector(".gr-bar-val")) : text(li))).join("|"),
    share: [...document.querySelectorAll("#gr-x-kinds .gr-fill")].map((f) => Math.round(100 * box(f).width / box(f.parentNode).width)),
    promoted: $("gr-x-promoted-wrap").hidden ? "" : text($("gr-x-promoted")), foot: text($("gr-foot-run").lastElementChild), a: text($("gr-total-a")), b: text($("gr-total-b")),
    drawn: ["a", "b"].map((s) => document.querySelectorAll(`#gr-chart-${s} svg path`).length), said: text($("gr-chart-b")),
    rows: Object.values(rows).map((r) => r.n), short: Object.values(rows).map((r) => Math.round(box($("gr-kpis")).right - r.right)),
    // Where the last tile's change starts, beside the second tile's text: alone in its row, it keeps the columns.
    column: (() => { const k = document.querySelectorAll(".gr-kpi"); return Math.round(box(k[8].querySelector(".gr-kpi-delta")).left - box(k[1].querySelector(".gr-kpi-lbl")).left); })(),
    // One chart's top beside the other's, where they are side by side.
    charts: (() => { const [a, b] = ["a", "b"].map((s) => box($("gr-chart-" + s))); return a.left === b.left ? 0 : Math.round(a.top - b.top); })(),
    // Each fact's top beside its figure's: tiles of one row have their figures on one line.
    level: [...document.querySelectorAll(".gr-fact")].filter((f) => f.offsetParent).map((f) => Math.round(box(f.querySelector("dd")).top - box(f).top)),
    cut: [...card.querySelectorAll("*")].filter((n) => n.clientWidth > 0 && n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).overflowX === "hidden" && text(n)).map((n) => n.className + ": " + text(n)),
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
    tarball: `Tarballs · macOS ${num(f.tarball_macos)} · Linux ${num(f.tarball_linux)}`, github: `${num(dl.github_release_downloads)} · not in total|${list("github_release_by_os", "os")}`,
    stores: o.metrics.website.store_clicks.map((s) => `${s.store} clicks /dl/${s.target}|${num(s.clicks)} · not in total`).join(), intent: `${num(o.metrics.website.install_command_copies)} copies · ${num(o.metrics.website.download_clicks)} desktop /dl · ` };
}
// And of the X account. A count nobody read is a dash; how it moved says from which day.
const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const known = (n) => (n === null ? "—" : num(n)), day = (d) => `${+d.slice(8)} ${MONTHS[+d.slice(5, 7) - 1]}`, eve = (d) => new Date(Date.parse(d) - 864e5).toISOString().slice(0, 10);
const uae = (iso) => { const u = new Date(Date.parse(iso) + 4 * 36e5).toISOString(); return `${day(u.slice(0, 10))} ${u.slice(11, 16)} UAE`; };
const sign = (n) => (n > 0 ? "+" : n < 0 ? "−" : "") + num(Math.abs(n));
const moved = (n, from, start, words) => (n === null ? "" : `${sign(n)} ${from === eve(start) ? words : "since " + day(from)}`);
function toldX(o) {
  const x = o.metrics.discovery.x, k = o.kpis.find((i) => i.key === "x_followers"), words = o.days === "today" ? "today" : "in window";
  const sub = !k.day ? "" : o.days === "today" && k.day !== o.today ? "Not synced today" : [moved(k.gained, k.gained_from, o.window.start, words), k.gained_live ? moved(k.gained_live, k.live_from, o.today, "today") : ""].filter(Boolean).join(" · ") || "Counting since " + day(k.day);
  const kinds = [["Likes", x.likes], ["Replies", x.replies], ["Reposts", x.reposts], ["Bookmarks", x.bookmarks]].filter((r) => r[1] !== null);
  const at = o.x_live.captured_at ? uae(o.x_live.captured_at) : null;
  return { value: known(k.current), sub, synced: at ? "Last synced " + at : "Not synced yet", foot: "X (@pilldotdev) " + (at || "not synced yet"),
    facts: [`Followers|${known(k.current)}|${sub}`, `Posts|${known(o.x_live.posts_total)}|${moved(x.posts_total_gained, x.posts_total_from, o.window.start, words)}`,
      `Impressions|${known(x.impressions)}|Content${x.content_days < o.window.days ? ` · ${x.content_days} of ${o.window.days} days` : ""}`, `Profile visits|${known(x.profile_visits)}|${x.new_follows === null ? "" : num(x.new_follows) + " new follows"}`],
    engagements: "Total " + known(x.engagements), kinds: kinds.map((r) => `${r[0]} ${num(r[1])}`).join("|") || "No snapshot in this window", promoted: x.promoted_impressions > 0 ? num(x.promoted_impressions) + " · not in Content" : "",
    share: kinds.map((r) => (r[1] ? Math.max(2, (100 * r[1]) / (x.engagements || Math.max(...kinds.map((i) => i[1])))) : 0)),
    net: (o.days === "today" ? "Today " : "Net ") + (k.gained === null ? "—" : sign(k.gained)) };
}
const sameX = (v, t) => v.kpi[0] === t.value && v.kpi[2] === t.sub && v.synced === t.synced && v.facts.join() === t.facts.join() && v.engagements === t.engagements && v.kinds === t.kinds && v.promoted === t.promoted && v.share.length === t.share.length && v.share.every((s, i) => Math.abs(s - t.share[i]) <= 1) && v.foot === t.foot;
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
    check(`${name}: chart, funnel and card give the same figure`, v.tab === "Unique downloads" && v.chart === `Total ${month.total}` && (v.readout === null ? month.total === "0" : /Unique downloads/.test(v.readout)) &&
      v.funnel.join("|") === `Unique downloads|${month.total}` && v.card.join("|") === `Unique downloads|${month.card}`, v);
    check(`${name}: the splits are the dataset's`, v.os === month.os && v.arch === month.arch && v.format === month.format && v.tarball.startsWith(month.tarball), v);
    check(`${name}: GitHub's files stay apart, a tone back`, v.github.join("|") === month.github && (!v.ink[0] || !v.ink[1] || v.ink[0] !== v.ink[1]), [v.github, v.ink]);
    check(`${name}: App Store clicks stand apart, and intent is desktop alone`, month.stores.startsWith("App Store clicks /dl/ios|") && v.stores.join() === month.stores && v.intent.startsWith(month.intent), [v.stores, v.intent, month.stores, month.intent]);
    check(`${name}: no count of requests`, !REQUESTS.test(v.page), v.page.match(REQUESTS));
    check(`${name}: the other KPIs as they were`, v.labels.join("|") === "Visitor-days|Pageviews|Download intent (website)|Unique downloads|Monthly active installs|GitHub stars|X followers|Remote hubs, monthly|Hub D30 retention", v.labels);
    check(`${name}: the page fits, and no KPI or download text is cut`, v.over <= 0 && v.cut.length === 0, [v.over, v.cut]);
    const x = await lookX(frame), mx = DATA.overview.scopes.public["30"], tx = toldX(mx);
    check(`${name}: X is the dataset's in the headline, the card and the footer`, sameX(x, tx) && x.cut.length === 0, [x, tx]);
    check(`${name}: figures in a row of facts are level`, x.level.length === 12 && new Set(x.level).size === 1, x.level);
    check(`${name}: KPI tiles fill every row`, x.rows.join() === (width > 600 ? "3,3,3" : "2,2,2,2,1") && x.short.every((d) => Math.abs(d) <= 1) && (width > 600 || Math.abs(x.column) <= 1), [x.rows, x.short, x.column]);
    await shoot(page, frame, `view-${mode}-${width}`, "section[aria-labelledby=gr-x-h]");

    await press(frame, '#gr-seg-a [data-series="x_impressions"]');
    await press(frame, '#gr-seg-b [data-series="x_followers"]');
    const c = await lookX(frame), read = DATA.overview.series.public.x_followers.filter((p) => p[0] >= mx.window.start && p[0] <= mx.window.end).pop();
    check(`${name}: X charts sum impressions and give followers' net change`, c.a === "Total " + known(mx.metrics.discovery.x.impressions) && c.b === tx.net &&
      c.charts === 0 && (read ? c.drawn[1] > 0 : c.said === "No snapshot in this window"), [c, read]);
    await shoot(page, frame, `view-x-${mode}-${width}`);
    await press(frame, '#gr-seg-a [data-series="pageviews"]');
    await press(frame, '#gr-seg-b [data-series="downloads"]');

    await press(frame, '#gr-period [data-days="today"]');
    const t = await look(frame), y = now.kpis.find((k) => k.key === "downloads").previous;
    check(`${name}: Today has yesterday beside it`, t.kpi.join("|") === [today.total, `Yesterday ${y === null ? "—" : num(y)}`, today.brew].join("|") && t.chart === `Today ${today.total}` &&
      t.card[1] === today.card && t.os === today.os && t.over <= 0, t);
    const n = await lookX(frame), yx = now.kpis.find((k) => k.key === "x_followers").previous;
    check(`${name}: Today has X's own yesterday, and unknown is no 0`, sameX(n, toldX(now)) && n.kpi[1] === `Yesterday ${known(yx)}` && n.cut.length === 0, [n, toldX(now)]);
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

// A dataset from before unique downloads (it counted requests), the App Store or the X account: still drawn, and read again as
// the View opens.
const each = (o, change) => { for (const set of [o.scopes, o.live]) for (const scope of Object.values(set)) for (const w of Object.values(scope)) change(w); return o; };
for (const [what, change] of [["unique downloads", (o) => { delete o.metrics.downloads.unique_downloads; }],
  ["the App Store's clicks", (o) => { delete o.metrics.website.store_clicks; }],
  ["the X account", (o) => { delete o.metrics.discovery.x; delete o.x_live; o.kpis = o.kpis.filter((k) => k.key !== "x_followers"); }]]) {
  const { page, frame } = await open(960, "dark", each(structuredClone(DATA.overview), change));
  await page.waitForFunction(() => window.said.runs.length > 0, { timeout: 5000 }).catch(() => {});
  const said = await page.evaluate(() => ({ ...window.said, ...window.mount.diagnostics() }));
  check(`a dataset from before ${what} is refreshed on opening`, said.runs.join() === "growth_overview" && !said.faults.length && !said.errors.length && (await look(frame)).kpi, said);
  await page.close();
}

// Between the widths above, one chart's header takes a second line before the other's.
for (const width of [920, 900, 880, 800]) {
  const { page, frame } = await open(width, "dark");
  const heads = await frame.evaluate(() => ["a", "b"].map((s) => document.getElementById("gr-total-" + s).getBoundingClientRect().top - document.getElementById("gr-seg-" + s).getBoundingClientRect().bottom > 0));
  check(`${width}: the charts are level`, (await lookX(frame)).charts === 0, heads);
  if (width === 900) await shoot(page, frame, "view-dark-900");
  await page.close();
}

// Nobody has read the X account yet: dashes, and every row still full.
{
  const none = each(structuredClone(DATA.overview), (o) => {
    for (const part of [o.metrics.discovery.x, o.x_live, o.kpis.find((k) => k.key === "x_followers")]) for (const k of Object.keys(part)) if (!["key", "label", "kind", "handle"].includes(k)) part[k] = k === "content_days" ? 0 : null;
  });
  for (const s of Object.values(none.series)) s.x_followers = s.x_impressions = [];
  for (const width of WIDTHS) {
    const { page, frame } = await open(width, "dark", none);
    const v = await lookX(frame);
    check(`no X snapshot, ${width}: dashes, never 0`, sameX(v, toldX(none.scopes.public["30"])) && v.kpi[0] === "—" && v.facts.every((f) => f.includes("|—|")) && v.engagements === "Total —" && !v.promoted && new Set(v.level).size === 1, v);
    await press(frame, '#gr-seg-b [data-series="x_followers"]');
    const c = await lookX(frame);
    check(`no X snapshot, ${width}: the chart says so`, c.b === "Net —" && c.said === "No snapshot in this window", c);
    if (width === 960 || width === 340) await shoot(page, frame, `view-x-none-${width}`, "section[aria-labelledby=gr-x-h]");
    await page.close();
  }
}

await browser.close();
server.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
