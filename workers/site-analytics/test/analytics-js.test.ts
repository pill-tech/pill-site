// public/assets/analytics.js, run in a vm against a small fake DOM: what it sends, and what it never touches.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import { validEmail } from "../src/email.ts";
import { cleanTarget, eventTarget, HANDOFF_TARGETS } from "../src/schema.ts";
import { resolveTarget } from "../src/targets.ts";

const CODE = readFileSync(new URL("../../../public/assets/analytics.js", import.meta.url), "utf8");
const PUBLIC = (p: string) => readFileSync(new URL(`../../../public/${p}`, import.meta.url), "utf8");

type Sent = Record<string, unknown>;

// A matcher for the selector forms analytics.js uses: tag, #id, [attr], a[href^="/x"], comma lists.
function matchOne(el: El, sel: string): boolean {
  const m = /^([a-z]*)(?:#([\w-]+))?(?:\[([\w-]+)(?:\^="([^"]*)")?\])?$/.exec(sel.trim());
  if (!m) throw new Error(`fake DOM cannot match ${sel}`);
  const [, tag, id, attr, prefix] = m;
  if (tag && el.tag !== tag) return false;
  if (id && el.id !== id) return false;
  if (attr) {
    const v = el.getAttribute(attr);
    if (v === null) return false;
    if (prefix !== undefined && !v.startsWith(prefix)) return false;
  }
  return true;
}

class El {
  nodeType = 1;
  tag: string;
  id: string;
  attrs: Record<string, string>;
  textContent: string;
  parent: El | null;
  open = false;
  value = "";
  constructor(tag: string, attrs: Record<string, string> = {}, textContent = "", parent: El | null = null) {
    this.tag = tag;
    this.id = attrs.id ?? "";
    this.attrs = attrs;
    this.textContent = textContent;
    this.parent = parent;
  }
  get parentElement() {
    return this.parent;
  }
  getAttribute(n: string) {
    return this.attrs[n] ?? null;
  }
  matches(sel: string) {
    return sel.split(",").some((s) => matchOne(this, s));
  }
  closest(sel: string): El | null {
    for (let e: El | null = this; e; e = e.parent) if (e.matches(sel)) return e;
    return null;
  }
  get href() {
    return new URL(this.attrs.href ?? "", "https://pill.dev/").href;
  }
  set href(v: string) {
    this.attrs.href = v;
  }
}

interface Opts {
  protocol?: string;
  hostname?: string;
  pathname?: string;
  search?: string;
  hash?: string;
  referrer?: string;
  platform?: string;
  userAgent?: string;
  maxTouchPoints?: number;
  dark?: boolean;
  dataTheme?: string | null;
  width?: number;
  debug?: boolean;
  beacon?: boolean;
  store?: Map<string, string>;
  visibility?: "visible" | "hidden";
  prerendering?: boolean;
  history?: boolean;
  historyState?: unknown;
  webdriver?: boolean;
}

function boot(o: Opts = {}) {
  const sent: Sent[] = [];
  const beacons: { url: string; type: string }[] = [];
  const fetches: { url: string; init: Record<string, unknown> }[] = [];
  const replaced: { state: unknown; url: string }[] = [];
  const docL: Record<string, ((e: unknown) => void)[]> = {};
  const winL: Record<string, ((e: unknown) => void)[]> = {};
  const store = o.store ?? new Map<string, string>();
  const clock = { now: 1_000_000 };
  let selection: { text: string; anchorNode: unknown } = { text: "", anchorNode: null };
  const protocol = o.protocol ?? "https:";
  const hostname = o.hostname ?? "pill.dev";
  const host = hostname;
  const origin = `${protocol}//${host}`;
  const pathname = o.pathname ?? "/";
  const search = o.search ?? "";
  const hash = o.hash ?? "";
  const documentElement = {
    getAttribute: (n: string) => (n === "data-theme" ? (o.dataTheme ?? null) : null),
    scrollHeight: 3000,
    scrollTop: 0,
  };
  const document = {
    referrer: o.referrer ?? "",
    visibilityState: o.visibility ?? "visible",
    prerendering: !!o.prerendering,
    documentElement,
    addEventListener: (t: string, f: (e: unknown) => void) => void (docL[t] ??= []).push(f),
    get cookie(): string {
      throw new Error("analytics.js read document.cookie");
    },
    set cookie(_v: string) {
      throw new Error("analytics.js wrote document.cookie");
    },
  };
  const ctx: Record<string, unknown> = {
    URL,
    URLSearchParams,
    JSON,
    setTimeout,
    console: { debug: () => {} },
    Date: { now: () => clock.now },
    Blob: class {
      text: string;
      type: string;
      constructor(parts: string[], opt: { type: string }) {
        this.text = parts.join("");
        this.type = opt.type;
      }
    },
    location: { protocol, hostname, host, origin, pathname, search, hash, href: `${origin}${pathname}${search}${hash}` },
    navigator: {
      userAgent: o.userAgent ?? "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
      platform: o.platform ?? "MacIntel",
      maxTouchPoints: o.maxTouchPoints ?? 0,
      ...(o.webdriver === undefined ? {} : { webdriver: o.webdriver }),
      sendBeacon: (url: string, blob: { text: string; type: string }) => {
        if (o.beacon === false) return false;
        beacons.push({ url, type: blob.type });
        sent.push(JSON.parse(blob.text) as Sent);
        return true;
      },
    },
    fetch: (url: string, init: Record<string, unknown>) => {
      fetches.push({ url, init });
      sent.push(JSON.parse(String(init.body)) as Sent);
      return Promise.resolve({});
    },
    sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, String(v)) },
    document,
    innerWidth: o.width ?? 1440,
    innerHeight: 1000,
    scrollY: 0,
    addEventListener: (t: string, f: (e: unknown) => void) => void (winL[t] ??= []).push(f),
    matchMedia: (q: string) => ({ matches: q.includes("dark") && !!o.dark }),
    requestAnimationFrame: (f: () => void) => f(),
    getSelection: () => ({ toString: () => selection.text, anchorNode: selection.anchorNode }),
  };
  Object.defineProperty(ctx, "localStorage", {
    get() {
      throw new Error("analytics.js touched localStorage");
    },
  });
  if (o.debug) ctx.__PILL_ANALYTICS_DEBUG__ = true;
  if (o.history) ctx.history = { state: o.historyState ?? null, replaceState: (state: unknown, _t: string, url: string) => void replaced.push({ state, url }) };
  ctx.window = ctx;
  vm.createContext(ctx);
  const run = () => vm.runInContext(CODE, ctx);
  run();
  return {
    sent,
    beacons,
    fetches,
    replaced,
    store,
    clock,
    ctx,
    document,
    documentElement,
    run,
    doc: (t: string, e: unknown = {}) => (docL[t] ?? []).forEach((f) => f(e)),
    win: (t: string, e: unknown = {}) => (winL[t] ?? []).forEach((f) => f(e)),
    click: (el: El) => (docL.click ?? []).forEach((f) => f({ target: el })),
    mousedown: (el: El, button = 0) => (docL.mousedown ?? []).forEach((f) => f({ target: el, button })),
    auxclick: (el: El, button = 1) => (docL.auxclick ?? []).forEach((f) => f({ target: el, button })),
    contextmenu: (el: El) => (docL.contextmenu ?? []).forEach((f) => f({ target: el, button: 2 })),
    // What send-link.js and film.js dispatch: a CustomEvent on the document.
    track: (detail: unknown) => (docL["pill:track"] ?? []).forEach((f) => f({ detail })),
    change: (el: El) => (docL.change ?? []).forEach((f) => f({ target: el })),
    select: (text: string, anchorNode: unknown = null) => {
      selection = { text, anchorNode };
    },
    last: () => sent[sent.length - 1],
  };
}

test("no-op on http, localhost and file:// unless debugging", () => {
  for (const o of [{ protocol: "http:", hostname: "pill.dev" }, { hostname: "localhost" }, { hostname: "127.0.0.1" }, { protocol: "file:", hostname: "" }]) {
    const b = boot(o);
    assert.equal(b.sent.length, 0, JSON.stringify(o));
    b.click(new El("a", { id: "dl", href: "#get" }, "Download"));
    assert.equal(b.sent.length, 0);
  }
  const dbg = boot({ protocol: "http:", hostname: "localhost", debug: true });
  assert.equal(dbg.sent[0]?.event, "pageview");
});

test("only pill.dev sends: Pages deploys, previews, staging and other hosts are silent unless debugging", () => {
  for (const hostname of ["pill-site.pages.dev", "abc123.pill-site.pages.dev", "staging.pill.dev", "www.pill.dev", "pill.dev.evil.example", "example.com"]) {
    const b = boot({ hostname });
    assert.equal(b.sent.length, 0, hostname);
    b.click(new El("a", { id: "dl", href: "/dl/mac" }, "Download"));
    b.win("scroll");
    assert.equal(b.sent.length, 0, hostname);
  }
  assert.equal(boot({ hostname: "abc123.pill-site.pages.dev", debug: true }).sent[0]?.event, "pageview");
  assert.equal(boot().sent[0]?.event, "pageview");
});

test("an automated browser (navigator.webdriver) sends nothing, even debugging", () => {
  for (const debug of [false, true]) {
    const b = boot({ webdriver: true, debug, search: "?utm_source=hn" });
    assert.equal(b.sent.length, 0);
    b.click(new El("a", { id: "dl", href: "/dl/mac" }, "Download"));
    assert.equal(b.sent.length, 0);
    assert.equal(b.store.size, 0);
  }
  assert.equal(boot({ webdriver: false }).sent[0]?.event, "pageview");
});

test("?pill_ignore=1 mutes the tab until ?pill_ignore=0, and leaves the address bar", () => {
  const store = new Map<string, string>();
  const muted = boot({ search: "?pill_ignore=1&utm_source=hn&a=1", hash: "#get", history: true, store });
  assert.equal(muted.sent.length, 0);
  muted.click(new El("a", { id: "dl", href: "/dl/mac" }, "Download"));
  muted.doc("copy");
  assert.equal(muted.sent.length, 0);
  assert.equal(store.get("pill_ignore"), "1");
  assert.deepEqual(muted.replaced.map((r) => r.url), ["/?a=1#get"]);
  // Later loads in the same tab stay muted, tagged or not.
  assert.equal(boot({ pathname: "/privacy/", store }).sent.length, 0);
  assert.equal(boot({ search: "?utm_source=x", store }).sent.length, 0);
  // Anything but 0 or 1 changes nothing.
  assert.equal(boot({ search: "?pill_ignore=yes", store }).sent.length, 0);
  // ?pill_ignore=0 unmutes it, and leaves the address bar too.
  const back = boot({ search: "?pill_ignore=0", history: true, store });
  assert.equal(back.sent[0]?.event, "pageview");
  assert.deepEqual(back.replaced.map((r) => r.url), ["/"]);
  assert.equal(boot({ store }).sent[0]?.event, "pageview");
  // Another tab (its own sessionStorage) was never muted.
  assert.equal(boot().sent[0]?.event, "pageview");
});

test("a sessionStorage that throws (storage blocked) still sends", () => {
  const store = new Map<string, string>();
  const b = boot({ store, search: "?pill_ignore=0" });
  assert.equal(b.sent.length, 1);
  const blocked = boot({ search: "?utm_source=hn" });
  Object.defineProperty(blocked.ctx, "sessionStorage", {
    get() {
      throw new Error("SecurityError");
    },
  });
  blocked.ctx.__pillAnalytics = 0;
  blocked.run();
  assert.equal(blocked.sent.length, 2);
  assert.equal(blocked.sent[1]?.utm_source, "hn");
});

test("pageview with attribution, theme, viewport and OS, by sendBeacon to /a/e", () => {
  const b = boot({
    pathname: "/demo/",
    search: "?utm_source=HN&utm_medium=social&utm_campaign=launch",
    referrer: "https://news.ycombinator.com/item?id=1",
    dark: true,
  });
  assert.deepEqual(b.sent, [
    {
      event: "pageview",
      path: "/demo/",
      theme: "dark",
      viewport: "desktop",
      os: "mac",
      utm_source: "HN",
      utm_medium: "social",
      utm_campaign: "launch",
      ref: "news.ycombinator.com",
    },
  ]);
  assert.deepEqual(b.beacons, [{ url: "/a/e", type: "text/plain;charset=UTF-8" }]);
  assert.deepEqual(JSON.parse(b.store.get("pill_attr") ?? ""), {
    utm_source: "HN",
    utm_medium: "social",
    utm_campaign: "launch",
    ref: "news.ycombinator.com",
  });
});

test("a tagged load starts the tab's attribution afresh; an untagged load keeps it; same-origin referrers are not stored", () => {
  const store = new Map<string, string>();
  boot({ search: "?utm_source=hn&utm_medium=social&utm_campaign=launch", referrer: "https://news.ycombinator.com/", store });
  // Untagged: the tab keeps what it has, whatever the referrer.
  const kept = boot({ pathname: "/privacy/", referrer: "https://pill.dev/", store }).sent[0];
  assert.deepEqual([kept?.utm_source, kept?.utm_medium, kept?.utm_campaign, kept?.ref], ["hn", "social", "launch", "news.ycombinator.com"]);
  // Tagged: a fresh start, so the old ref, utm_medium and utm_campaign are all gone.
  const fresh = boot({ search: "?utm_source=x", referrer: "https://pill.dev/", store }).sent[0];
  assert.equal(fresh?.utm_source, "x");
  for (const k of ["ref", "utm_medium", "utm_campaign"]) assert.equal(fresh?.[k], undefined, k);
  assert.deepEqual(JSON.parse(store.get("pill_attr") ?? ""), { utm_source: "x" });
  // And the fresh attribution persists for the next untagged load.
  assert.equal(boot({ pathname: "/terms/", store }).sent[0]?.utm_source, "x");
  // ref= and src= are tags too, and clear a stored campaign.
  const byRef = boot({ search: "?ref=readme", store }).sent[0];
  assert.deepEqual([byRef?.utm_source, byRef?.utm_campaign], ["readme", undefined]);
  assert.equal(boot({ search: "?src=card", store }).sent[0]?.utm_source, "card");
  const own = boot({ referrer: "https://pill.dev/privacy/" });
  assert.equal(own.sent[0]?.ref, undefined);
});

test("utm_* leave the address bar once kept; other params and the #part stay", () => {
  const b = boot({ search: "?a=1&utm_campaign=c&utm_source=x", hash: "#download", history: true });
  assert.equal(b.replaced.length, 1);
  assert.equal(b.replaced[0]?.url, "/?a=1#download");
  assert.equal(b.sent[0]?.utm_source, "x");
  assert.equal(b.sent[0]?.utm_campaign, "c");
  assert.equal(boot({ search: "?a=1&ref=readme", history: true }).replaced.length, 0);
  assert.equal(boot({ history: true }).replaced.length, 0);
  // Nothing else in the query: no stray "?" is left before the #part.
  const only = boot({ search: "?utm_source=x", hash: "#download", history: true });
  assert.deepEqual(only.replaced.map((r) => r.url), ["/#download"]);
  // The page's history.state is passed through as it was, the same object.
  const state = { scroll: 120 };
  const kept = boot({ search: "?utm_source=x", history: true, historyState: state });
  assert.equal(kept.replaced.length, 1);
  assert.equal(kept.replaced[0]?.state, state);
});

test("data-theme beats the media query; iPad, phones and Linux", () => {
  assert.equal(boot({ dark: true, dataTheme: "light" }).sent[0]?.theme, "light");
  assert.equal(boot({ dark: false }).sent[0]?.theme, "light");
  const ipad = boot({ platform: "MacIntel", maxTouchPoints: 5, width: 820 }).sent[0];
  assert.equal(ipad?.os, "ios");
  assert.equal(ipad?.viewport, "tablet");
  const phone = boot({ userAgent: "Mozilla/5.0 (Linux; Android 15)", platform: "Linux armv8l", width: 390 }).sent[0];
  assert.equal(phone?.os, "android");
  assert.equal(phone?.viewport, "phone");
  assert.equal(boot({ platform: "Linux x86_64" }).sent[0]?.os, "linux");
  assert.equal(boot({ platform: "Win32" }).sent[0]?.os, "windows");
});

test("ChromeOS reports linux", () => {
  assert.equal(boot({ platform: "Chrome OS" }).sent[0]?.os, "linux");
  assert.equal(boot({ platform: "", userAgent: "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0)" }).sent[0]?.os, "linux");
});

test("a prerendered page sends its pageview, and starts its clock, only once shown", () => {
  const b = boot({ prerendering: true });
  assert.equal(b.sent.length, 0);
  b.clock.now += 60_000;
  // Hidden prerender time is not engaged time.
  b.win("pagehide");
  assert.equal(b.sent.length, 0);
  b.document.prerendering = false;
  b.doc("prerenderingchange");
  assert.deepEqual(b.sent.map((s) => s.event), ["pageview"]);
  b.clock.now += 3000;
  b.win("pagehide");
  assert.deepEqual(b.sent.map((s) => [s.event, s.engaged_ms]), [["pageview", undefined], ["engaged", 3000]]);
});

test("scroll milestones fire once each", () => {
  const b = boot();
  b.ctx.scrollY = 1000;
  b.win("scroll");
  b.ctx.scrollY = 1200;
  b.win("scroll");
  b.ctx.scrollY = 2000;
  b.win("scroll");
  b.win("scroll");
  const scrolls = b.sent.filter((s) => s.event === "scroll").map((s) => s.value);
  assert.deepEqual(scrolls, [25, 50, 75, 100]);
});

test("engaged time per visible stretch of at least a second, never twice", () => {
  const b = boot();
  b.clock.now += 5000;
  b.document.visibilityState = "hidden";
  b.doc("visibilitychange");
  b.win("pagehide");
  b.document.visibilityState = "visible";
  b.doc("visibilitychange");
  b.clock.now += 500;
  b.win("pagehide");
  b.document.visibilityState = "visible";
  b.doc("visibilitychange");
  b.clock.now += 2500;
  b.win("pagehide");
  const engaged = b.sent.filter((s) => s.event === "engaged").map((s) => s.engaged_ms);
  assert.deepEqual(engaged, [5000, 2500]);
});

test("download CTAs, demo controls, data-track and outbound links", () => {
  const b = boot();
  const cases: [El, Sent | undefined][] = [
    [new El("a", { id: "dl", href: "#get" }, "Download"), { event: "click", target: "dl:get" }],
    [new El("a", { id: "dl2", href: "https://github.com/pill-tech/pill/releases/latest" }, "Download for Mac"), { event: "click", target: "dl2:mac" }],
    [new El("a", { id: "dl3", href: "https://github.com/pill-tech/pill/releases/latest" }, "Download for Linux"), { event: "click", target: "dl3:linux" }],
    [new El("button", { id: "pause" }, "Pause"), { event: "demo", target: "pause" }],
    [new El("input", { id: "g-rel" }), { event: "demo", target: "g-rel" }],
    [new El("button", { "data-demo-track": "ask-answer" }), { event: "demo", target: "ask-answer" }],
    [new El("button", { "data-track": "hero-cta" }), { event: "click", target: "hero-cta" }],
    [new El("a", { href: "https://github.com/pill-tech/pill/issues/12" }, "GitHub"), { event: "outbound", target: "github.com/pill-tech/pill" }],
    [new El("a", { href: "https://www.x.com/pilldotdev" }), { event: "outbound", target: "x.com/pilldotdev" }],
    [new El("a", { href: "https://apps.apple.com/" }), { event: "outbound", target: "apps.apple.com" }],
    [new El("a", { href: "mailto:support@pill.dev" }), { event: "outbound", target: "mailto" }],
    [new El("a", { href: "/privacy/" }), undefined],
    [new El("a", { href: "#get" }), undefined],
    [new El("div"), undefined],
  ];
  for (const [el, want] of cases) {
    const before = b.sent.length;
    b.click(el);
    if (!want) {
      assert.equal(b.sent.length, before, JSON.stringify(el.attrs));
      continue;
    }
    assert.equal(b.sent.length, before + 1, JSON.stringify(el.attrs));
    assert.equal(b.last()?.event, want.event);
    assert.equal(b.last()?.target, want.target);
  }
  // A click inside a CTA counts for the CTA.
  const dl2 = new El("a", { id: "dl2", href: "https://github.com/pill-tech/pill/releases/latest" }, "Download for Mac");
  b.click(new El("span", {}, "Mac", dl2));
  assert.equal(b.last()?.target, "dl2:mac");
});

test("/dl/* links carry the tab's attribution to the Worker", () => {
  const b = boot({ search: "?utm_source=hn&utm_campaign=launch", referrer: "https://news.ycombinator.com/" });
  const a = new El("a", { href: "/dl/mac" }, "Download for Mac");
  b.click(a);
  assert.equal(b.last()?.event, "click");
  assert.equal(b.last()?.target, "dl:mac");
  const u = new URL(a.attrs.href ?? "", "https://pill.dev/");
  assert.equal(u.pathname, "/dl/mac");
  assert.equal(u.searchParams.get("ref"), "news.ycombinator.com");
  assert.equal(u.searchParams.get("utm_source"), "hn");
  assert.equal(u.searchParams.get("utm_campaign"), "launch");
  assert.equal(u.searchParams.has("utm_medium"), false);
  // Existing params are kept, and a second click does not duplicate them.
  const keep = new El("a", { href: "/dl/linux?utm_source=readme" });
  b.click(keep);
  b.click(keep);
  const k = new URL(keep.attrs.href ?? "", "https://pill.dev/");
  assert.deepEqual(k.searchParams.getAll("utm_source"), ["readme"]);
  assert.deepEqual(k.searchParams.getAll("ref"), ["news.ycombinator.com"]);
  // Off-site links are never rewritten.
  const off = new El("a", { id: "dl2", href: "https://github.com/pill-tech/pill/releases/latest" }, "Download for Mac");
  b.click(off);
  assert.equal(off.attrs.href, "https://github.com/pill-tech/pill/releases/latest");
});

test("copies send a fixed label, never the copied text", () => {
  const b = boot();
  b.click(new El("button", { "data-track-copy": "install_sh" }));
  assert.equal(b.last()?.target, "install_sh");
  b.click(new El("button", { "data-copy": "curl -fsSL https://pill.dev/install.sh | bash" }));
  assert.equal(b.last()?.target, "install_sh");
  b.click(new El("button", { "data-copy": "brew install pill-tech/tap/pill" }));
  assert.equal(b.last()?.target, "brew");
  b.select("$ pill hub start");
  b.doc("copy");
  assert.equal(b.last()?.target, "pill_cli");
  const code = new El("code");
  b.select("const secretToken = 'hunter2'", { nodeType: 3, parentElement: new El("span", {}, "", code) });
  b.doc("copy");
  assert.equal(b.last()?.target, "code_snippet");
  b.select("my private notes hunter2");
  b.doc("copy");
  assert.equal(b.last()?.event, "copy");
  assert.equal(b.last()?.target, "text");
  assert.ok(!JSON.stringify(b.sent).includes("hunter2"));
  assert.ok(!JSON.stringify(b.sent).includes("private"));
});

test("fetch keepalive fallback when sendBeacon refuses", () => {
  const b = boot({ beacon: false });
  assert.equal(b.fetches.length, 1);
  assert.equal(b.fetches[0]?.url, "/a/e");
  assert.equal(b.fetches[0]?.init.method, "POST");
  assert.equal(b.fetches[0]?.init.keepalive, true);
  assert.equal(b.fetches[0]?.init.credentials, "omit");
});

test("loading twice sends one pageview", () => {
  const b = boot();
  b.run();
  assert.equal(b.sent.filter((s) => s.event === "pageview").length, 1);
});

test("a new-tab open of /dl/ carries attribution on press; only a completed middle-click counts", () => {
  const b = boot({ search: "?utm_source=hn&utm_campaign=launch", referrer: "https://news.ycombinator.com/" });
  const n0 = b.sent.length;
  const carried = (a: El) => {
    const u = new URL(a.attrs.href ?? "", "https://pill.dev/");
    return [u.pathname, u.searchParams.get("utm_source"), u.searchParams.get("utm_campaign"), u.searchParams.get("ref")];
  };
  // Any mouse press carries, and never sends (an aborted middle-press or a right press counts nothing).
  const mac = new El("a", { id: "hero-mac", class: "btn os dose", href: "/dl/mac", "data-os": "mac" }, "macOS");
  for (const button of [0, 1, 2]) b.mousedown(mac, button);
  assert.equal(b.sent.length, n0);
  assert.deepEqual(carried(mac), ["/dl/mac", "hn", "launch", "news.ycombinator.com"]);
  // The context menu (Menu key, Shift+F10, touch long-press: no mousedown) carries, never sends.
  const linux = new El("a", { class: "btn os", href: "/dl/linux", "data-os": "linux" }, "Linux");
  const inner = new El("span", {}, "Linux", linux);
  b.contextmenu(inner);
  assert.equal(b.sent.length, n0);
  assert.deepEqual(carried(linux), ["/dl/linux", "hn", "launch", "news.ycombinator.com"]);
  // A tracked same-origin /dl/ link carries too; a tracked non-link and off-site links are left alone.
  const tracked = new El("a", { href: "/dl/mac", "data-track": "cta:hero-download" }, "Get it");
  b.contextmenu(tracked);
  assert.equal(new URL(tracked.attrs.href ?? "", "https://pill.dev/").searchParams.get("utm_source"), "hn");
  const button = new El("button", { "data-track": "faq:open" }, "Open");
  b.contextmenu(button);
  b.mousedown(button, 1);
  assert.equal(button.attrs.href, undefined);
  const off = new El("a", { href: "https://github.com/pill-tech/pill" }, "GitHub");
  b.mousedown(off, 1);
  b.contextmenu(off);
  b.auxclick(off, 1);
  assert.equal(off.attrs.href, "https://github.com/pill-tech/pill");
  assert.equal(b.sent.length, n0);
  // A completed middle-click counts once, as the same target a left click sends.
  const fresh = new El("a", { href: "/dl/linux" }, "Linux");
  b.auxclick(fresh, 1);
  assert.equal(b.sent.length, n0 + 1);
  assert.deepEqual([b.last()?.event, b.last()?.target], ["click", "dl:linux"]);
  assert.deepEqual(carried(fresh), ["/dl/linux", "hn", "launch", "news.ycombinator.com"]);
  // A right-button auxclick (Firefox, Chrome fire one before the menu) does not count.
  b.auxclick(mac, 2);
  assert.equal(b.sent.length, n0 + 1);
  // A left click: press then click, counted exactly once and its params never duplicated.
  b.mousedown(linux, 0);
  b.click(linux);
  assert.equal(b.sent.length, n0 + 2);
  assert.deepEqual([b.last()?.event, b.last()?.target], ["click", "dl:linux"]);
  const u = new URL(linux.attrs.href ?? "", "https://pill.dev/");
  assert.deepEqual([u.searchParams.getAll("utm_source"), u.searchParams.getAll("ref")], [["hn"], ["news.ycombinator.com"]]);
});

test("small, and no cookies, localStorage, third parties or eval", () => {
  // Raised from 6.5 KiB for the funnel's named ways out and results (data-outbound, pill:track).
  assert.ok(Buffer.byteLength(CODE) <= 7424, `${Buffer.byteLength(CODE)} bytes, over 7.25 KiB`);
  const code = CODE.replace(/^\s*\/\/.*$/gm, "");
  assert.doesNotMatch(code, /cookie|localStorage|indexedDB|eval\(|new Function|https?:\/\//i);
});

test("Round 5: download capsules are /dl/mac and /dl/linux, counted as dl:<os> with attribution carried", () => {
  const b = boot({ search: "?ref=readme" });
  const mac = new El("a", { class: "btn os dose", href: "/dl/mac", "data-os": "mac" }, "macOS");
  const linux = new El("a", { class: "btn os", href: "/dl/linux", "data-os": "linux" }, "Linux");
  b.click(new El("svg", {}, "", mac));
  assert.deepEqual([b.last()?.event, b.last()?.target], ["click", "dl:mac"]);
  b.click(linux);
  assert.deepEqual([b.last()?.event, b.last()?.target], ["click", "dl:linux"]);
  assert.equal(mac.attrs.href, "/dl/mac?utm_source=readme");
  assert.equal(linux.attrs.href, "/dl/linux?utm_source=readme");
  // The Worker knows both targets: the Mac file is a download, the Linux packages are a step on the way to one.
  assert.equal(resolveTarget("mac", {})?.event, "download");
  assert.equal(resolveTarget("linux", {})?.event, "outbound");
});

test("Linux packages: opening them counts by name, once and never on closing; each file counts as itself with attribution carried", () => {
  const b = boot({ search: "?utm_source=hn&utm_campaign=launch", referrer: "https://news.ycombinator.com/" });
  const n0 = b.sent.length;
  for (const [slot, id] of [["hero", true], ["download", false]] as const) {
    const details = new El("details", { class: "pkg" });
    const summary = new El("summary", { class: "btn os", "data-os": "linux", "data-track": `cta:${slot}-linux-options` }, "Choose Linux package", details);
    // The browser opens a <details> after the click has been heard, so a press on a shut one is the opening.
    let n = b.sent.length;
    b.click(new El("svg", {}, "", summary));
    assert.equal(b.sent.length, n + 1);
    assert.deepEqual([b.last()?.event, b.last()?.target], ["click", `cta:${slot}-linux-options`]);
    details.open = true;
    n = b.sent.length;
    b.click(summary);
    b.auxclick(summary, 1);
    b.contextmenu(summary);
    assert.equal(b.sent.length, n);
    for (const cpu of ["x64", "arm64"]) for (const kind of ["deb", "rpm", "appimage"]) {
      const key = `linux-${cpu}-${kind}`, name = `${id ? `hero-${key}` : "dl"}:${key}`;
      const link = () => new El("a", { class: "pkg-file", href: `/dl/${key}`, ...(id && { id: `hero-${key}` }) }, "AppImage", details);
      const a = link(), m = link(), c = link();
      const want = `/dl/${key}?ref=news.ycombinator.com&utm_source=hn&utm_campaign=launch`;
      n = b.sent.length;
      b.contextmenu(c);
      assert.equal(b.sent.length, n, name);
      b.click(new El("svg", {}, "", a));
      b.auxclick(m, 1);
      assert.equal(b.sent.length, n + 2, name);
      assert.deepEqual(b.sent.slice(n).map((s) => [s.event, s.target]), [["click", name], ["click", name]]);
      assert.deepEqual([a, m, c].map((x) => x.attrs.href), [want, want, want]);
      assert.equal(cleanTarget(name), name);
    }
  }
  assert.ok(!b.sent.slice(n0).some((s) => s.event === "download"));
});

test("Round 5: named CTAs, share links, example switcher and FAQ opens", () => {
  const b = boot();
  const cases: [El, string, string][] = [
    [new El("a", { href: "#download", "data-dl": "", "data-track": "cta:hero-download" }, "Download for macOS"), "click", "cta:hero-download"],
    [new El("a", { href: "/#download", "data-track": "cta:header-download" }, "Download"), "click", "cta:header-download"],
    [new El("a", { href: "/#download", "data-track": "cta:footer-download" }, "Download Pill 1.0"), "click", "cta:footer-download"],
    // Share is an intent; how it turned out is a "handoff" of its own (pill:track).
    [new El("button", { "data-share-link": "hero", "data-track": "cta:hero-share-link" }), "click", "cta:hero-share-link"],
    [new El("button", { "data-share-link": "download", "data-track": "cta:download-share-link" }), "click", "cta:download-share-link"],
    [new El("a", { href: "/#projects", "data-track": "cta:nav-demo" }, "Demo"), "click", "cta:nav-demo"],
    [new El("a", { href: "/assets/you-say-yes-v2.mp4", "data-film": "", "data-track": "cta:film-open" }, "Watch the film"), "click", "cta:film-open"],
    [new El("a", { href: "#download", "data-film-go": "", "data-track": "cta:film-end-download" }, "Download Pill"), "click", "cta:film-end-download"],
    // The hero's six projects are radio tiles: the name is on the input, so one choice is one event.
    [new El("input", { id: "hv-studio", "data-demo-track": "world:studio" }), "demo", "world:studio"],
    [new El("summary", { "data-track": "faq:stay-on" }, "", new El("details")), "click", "faq:stay-on"],
  ];
  for (const [el, event, target] of cases) {
    const before = b.sent.length;
    b.click(el);
    assert.equal(b.sent.length, before + 1, JSON.stringify(el.attrs));
    assert.deepEqual([b.last()?.event, b.last()?.target], [event, target]);
  }
  // Closing an open answer is not counted.
  const open = new El("details");
  open.open = true;
  const before = b.sent.length;
  b.click(new El("summary", { "data-track": "faq:cost" }, "", open));
  assert.equal(b.sent.length, before);
});

test("Round 5: the dial sends one demo event per committed setting", () => {
  const b = boot();
  const dial = new El("input", { id: "dial-in", "data-demo-change": "dial" });
  const demos = () => b.sent.filter((s) => s.event === "demo").map((s) => s.target);
  dial.value = "3";
  b.change(dial);
  b.change(dial); // the same setting again is not a second event
  dial.value = "0";
  b.change(dial);
  dial.value = "3";
  b.change(dial);
  assert.deepEqual(demos(), ["dial:3", "dial:0", "dial:3"]);
  // A change anywhere else is ignored.
  b.change(new El("input", { id: "other" }));
  assert.equal(demos().length, 3);
});

test("a named way out counts once by its name, whichever button opens it, and never by where it goes", () => {
  const b = boot();
  for (const [href, name] of [
    ["https://github.com/pill-tech/pill", "header:github"],
    ["https://github.com/pill-tech/pill", "footer:github"],
    ["https://x.com/pilldotdev", "footer:x"],
    ["https://pill.dev/discord", "download:discord"],
    ["https://pill.dev/discord", "support:discord"],
  ] as const) {
    const a = new El("a", { href, "data-outbound": name });
    const n = b.sent.length;
    b.mousedown(a, 0);
    b.click(new El("svg", {}, "", a));
    assert.equal(b.sent.length, n + 1, name);
    assert.deepEqual([b.last()?.event, b.last()?.target], ["outbound", name]);
    // A middle-click opens a tab: one count, on the completed click only.
    b.mousedown(a, 1);
    assert.equal(b.sent.length, n + 1, name);
    b.auxclick(a, 1);
    assert.equal(b.sent.length, n + 2, name);
    assert.deepEqual([b.last()?.event, b.last()?.target], ["outbound", name]);
    b.auxclick(a, 2);
    assert.equal(b.sent.length, n + 2, name);
    assert.equal(a.attrs.href, href, "never rewritten");
    assert.equal(cleanTarget(name), name);
  }
  assert.ok(!JSON.stringify(b.sent).includes("pill.dev/discord"));
});

test("a press on Copy link sends nothing; what came of it does, by fixed names only", () => {
  const b = boot({ search: "?utm_source=go&utm_campaign=show-hn" });
  const n = b.sent.length;
  b.click(new El("button", { class: "ml-copy", "data-copy-link": "hero" }, "Copy link"));
  assert.equal(b.sent.length, n);
  const good: [string, string][] = [
    ["copy", "hero:download_link"], ["copy", "download:download_link"],
    ["click", "cta:hero-email-submit"], ["click", "cta:download-email-submit"],
    ["demo", "film:playing"], ["demo", "film:ended"],
    ...HANDOFF_TARGETS.map((t): [string, string] => ["handoff", t]),
  ];
  for (const [event, target] of good) {
    const before = b.sent.length;
    b.track({ event, target });
    assert.equal(b.sent.length, before + 1, target);
    assert.deepEqual([b.last()?.event, b.last()?.target, b.last()?.utm_campaign], [event, target, "show-hn"]);
    assert.equal(cleanTarget(target), target);
    assert.equal(eventTarget(event as "handoff", target), target);
  }
  const before = b.sent.length;
  for (const detail of [
    undefined, null, "copy", {}, { event: "copy" }, { event: "copy", target: "me@example.com" }, { event: "handoff", target: "hero:cancelled" },
    { event: "handoff", target: "hero:send-error:NetworkError" }, { event: "download", target: "mac" }, { event: "email_link", target: "hero" },
    { event: "constructor", target: "x" }, { event: "click", target: "cta:footer-email-submit" }, { event: "demo", target: "film:paused" },
  ]) b.track(detail);
  assert.equal(b.sent.length, before);
  // Muted or automated, the page's own events go nowhere either.
  const muted = boot({ search: "?pill_ignore=1" });
  muted.track({ event: "copy", target: "hero:download_link" });
  assert.equal(muted.sent.length, 0);
});

test("the page and the Worker agree on every address, so none is sent only to be refused", () => {
  const src = readFileSync(new URL("../../../src/landing/js/send-link.js", import.meta.url), "utf8");
  const code = /const valid=(e=>\{[\s\S]*?\n {2}\});/.exec(src)?.[1];
  assert.ok(code, "send-link.js has no valid()");
  const valid = vm.runInNewContext(`(${code})`) as (e: string) => boolean;
  const long = "a".repeat(64);
  const good = ["a@b.co", "first.last+tag@sub.example.museum", "o'brien@example.ie", "x@xn--p1ai.xn--p1ai", "UPPER@EXAMPLE.COM", `${long}@example.com`];
  const bad = [
    "a..b@example.com", ".a@example.com", "a.@example.com", "", "plain", "@example.com", "a@", "a@b", "a@b.c", "a@b.c0m", "a@@b.co", "a@b@c.co", "a b@example.com",
    "a@exa mple.com", "a@-example.com", "a@example-.com", "a@example..com", "a@[127.0.0.1]", '"quoted"@example.com', "\u00fc@example.com", "a@ex\u00e4mple.com",
    `a${long}@example.com`, `a@${"b".repeat(250)}.com`, `a@${"b".repeat(64)}.com`, "a@b.co\nBcc:c@d.co", "a\t@b.co",
  ];
  for (const e of good) assert.deepEqual([valid(e), validEmail(e) !== undefined], [true, true], e);
  for (const e of bad) assert.deepEqual([valid(e), validEmail(e) !== undefined], [false, false], JSON.stringify(e));
});

test("Landing pages: every tracked name is clean and known, /dl/ wired, analytics on three pages only", () => {
  const home = PUBLIC("index.html");
  const names = (attr: string) => [...home.matchAll(new RegExp(`${attr}="([^"]*)"`, "g"))].map((m) => m[1] ?? "");
  const track = names("data-track");
  const demo = names("data-demo-track");
  assert.deepEqual(track.sort(), [
    "cta:download-linux-options", "cta:download-share-link", "cta:download-support", "cta:film-bar-download", "cta:film-direct", "cta:film-end-download", "cta:film-open",
    "cta:footer-download", "cta:footer-press-kit", "cta:footer-support", "cta:header-download", "cta:hero-linux-options", "cta:hero-share-link", "cta:nav-demo",
    "faq:ai", "faq:ask", "faq:autonomy", "faq:chatbot", "faq:code", "faq:computer-use", "faq:cost", "faq:data", "faq:deliverables", "faq:files", "faq:phones", "faq:secrets", "faq:skills", "faq:stay-on", "faq:tabs", "faq:windows",
  ]);
  // Under the hero, in the order of the page: the six projects, the three ways to work, and the two other things that can be
  // said (their words are drawn by projects.js for each project, so both carry one name). Then, in the section after it, the
  // one thing left to the visitor and the way to see it again.
  // Round 7.4: the fund is the first project, the software product the second.
  const worlds = ["fund", "software", "studio", "research", "shop", "home"];
  assert.deepEqual(demo, [
    ...worlds.map((w) => `world:${w}`),
    "way:one-chat", "way:separate", "way:one-mind",
    "say:change", "say:change",
    "sorted:yes", "sorted:again",
  ]);
  assert.deepEqual(names("data-demo-change"), ["dial"]);
  // The download is the same row in the hero and in the download field. Its clicks are named by analytics.js dlName(),
  // from the link's id and its /dl/ path: hero-mac:mac and hero-linux-x64-deb:linux-x64-deb in the hero, dl:mac and dl:linux-x64-deb below.
  // Both also carry the box that sends the link to a computer, under the slot's own names: nothing in it counts a copy on the press.
  const slots = ["hero", "download"];
  assert.deepEqual(names("data-share-link"), slots);
  assert.deepEqual(names("data-copy-link"), slots);
  assert.deepEqual(names("data-send-link"), slots);
  assert.deepEqual(names("data-track-copy"), []);
  const outbound = names("data-outbound");
  assert.deepEqual(outbound, ["header:github", "hero:github-releases", "download:github-releases", "download:discord", "footer:github", "footer:discord", "footer:x", "footer:fdroid", "footer:getapps"]);
  assert.equal((home.match(/href="https:\/\/pill\.dev\/discord"/g) ?? []).length, 2);
  const support = [...PUBLIC("support/index.html").matchAll(/data-outbound="([^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual(support, ["header:github", "support:issues", "support:docs", "support:discord", "support:discord", "support:issues", "footer:github", "footer:discord", "footer:x", "footer:fdroid", "footer:getapps"]);
  const packages = ["x64", "arm64"].flatMap((cpu) => ["deb", "rpm", "appimage"].map((kind) => `linux-${cpu}-${kind}`));
  const dl = ["hero-mac:mac", "dl:mac", ...packages.flatMap((p) => [`hero-${p}:${p}`, `dl:${p}`])];
  for (const n of [...track, ...demo, ...outbound, ...[0, 1, 2, 3, 4, 5].map((v) => `dial:${v}`), ...dl]) assert.equal(cleanTarget(n), n, n);
  // Neither download is filled as written: dl.js fills this machine's once it knows it.
  assert.doesNotMatch(home, /class="[^"]*\bdose\b/);
  assert.match(home, /<a class="btn os" id="hero-mac" href="\/dl\/mac" data-os="mac"/);
  assert.match(home, /<a class="btn os" href="\/dl\/mac" data-os="mac"/);
  assert.equal((home.match(/<summary class="btn os" data-os="linux"/g) ?? []).length, 2);
  // Each Linux package twice, by its own name, and every one of them a file the Worker sends and counts as a download. The bare /dl/linux is not linked.
  for (const p of packages) {
    assert.equal((home.match(new RegExp(`id="hero-${p}" href="/dl/${p}"`, "g")) ?? []).length, 1, p);
    assert.equal((home.match(new RegExp(`<a class="pkg-file" href="/dl/${p}"`, "g")) ?? []).length, 1, p);
    assert.equal(resolveTarget(p, {})?.event, "download", p);
  }
  assert.deepEqual(
    [...home.matchAll(/href="\/dl\/([^"]*)"/g)].map((m) => m[1]).sort(),
    ["mac", ...packages, "mac", ...packages, "ios", "ios", "ios", "android", "android", "android"].sort(),
  );
  // The App Store: hero-ios:ios in the hero, dl:ios below, faq-ios:ios in the answer about the phone app.
  for (const link of ['<a class="dl-store dl-store-live" id="hero-ios" href="/dl/ios"', '<a class="dl-store dl-store-live" href="/dl/ios"', '<a id="faq-ios" href="/dl/ios"']) {
    assert.equal(home.split(link).length, 2, link);
  }
  for (const n of ["hero-ios:ios", "dl:ios", "faq-ios:ios"]) assert.equal(cleanTarget(n), n, n);
  assert.match(home, /<input[^>]*id="dial-in" data-demo-change="dial"/);
  const tag = /<script defer src="\/assets\/analytics\.js\?v=[0-9a-f]{8}"><\/script>/g;
  for (const [p, n] of [["index.html", 1], ["privacy/index.html", 1], ["terms/index.html", 1], ["404.html", 0]] as const) {
    assert.equal((PUBLIC(p).match(tag) ?? []).length, n, p);
  }
});
