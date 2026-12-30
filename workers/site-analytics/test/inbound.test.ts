// Inbound short links: src/inbound.ts on its own, wrangler.toml's routes under
// Cloudflare's matching rules, then GET /x, /github, /via and /go end to end, and what a
// link-preview fetcher gets instead of the redirect. The campaigns that land on /zh/ and /zh-tw/
// are read against those pages as they are built (public/).

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

import { CAMPAIGN_DESTINATIONS, INBOUND_LINKS, isUnfurler, LOCALIZED_LINKS, resolveInbound } from "../src/inbound.ts";
import type { DataPoint } from "../src/schema.ts";
import { type Ctx, type Env, handle, type RateLimit } from "../src/worker.ts";
import { UA } from "./fixtures.ts";

const NOW = new Date("2026-12-12T09:00:00Z");
const SALT = "test-salt-0123456789-abcdefghijklmnop";
const q = (s = "") => new URLSearchParams(s);

// ---- resolveInbound ----

test("the registry: x, github, via and go, frozen, slug equal to utm_source", () => {
  assert.deepEqual(Object.keys(INBOUND_LINKS).sort(), ["github", "go", "via", "x"]);
  assert.deepEqual(INBOUND_LINKS.via, { slug: "via", label: "Partner", utmSource: "via", utmMedium: "partner", destination: "https://pill.dev/" });
  assert.deepEqual(INBOUND_LINKS.go, { slug: "go", label: "Campaign", utmSource: "go", utmMedium: "campaign", destination: "https://pill.dev/" });
  assert.deepEqual(INBOUND_LINKS.x, { slug: "x", label: "X", utmSource: "x", utmMedium: "social", destination: "https://pill.dev/" });
  assert.deepEqual(INBOUND_LINKS.github, {
    slug: "github",
    label: "GitHub",
    utmSource: "github",
    utmMedium: "repo",
    destination: "https://pill.dev/",
  });
  assert.ok(Object.isFrozen(INBOUND_LINKS));
  assert.ok(Object.isFrozen(INBOUND_LINKS.x));
  for (const [slug, link] of Object.entries(INBOUND_LINKS)) {
    assert.equal(link.slug, slug);
    assert.equal(link.utmSource, slug);
    assert.match(link.destination, /^https:\/\//);
  }
});

test("known slugs, with and without a trailing slash", () => {
  for (const path of ["/x", "/x/"]) {
    const r = resolveInbound(path, q());
    assert.equal(r?.link.slug, "x", path);
    assert.equal(r?.campaign, "");
    assert.equal(r?.path, "/x");
    assert.equal(r?.location, "https://pill.dev/?utm_source=x&utm_medium=social");
  }
  const gh = resolveInbound("/github/", q());
  assert.equal(gh?.location, "https://pill.dev/?utm_source=github&utm_medium=repo");
  assert.equal(gh?.path, "/github");
});

test("/via/<partner> and /go/<campaign>: bare, trailing slash, path or query campaign", () => {
  for (const path of ["/via", "/via/"]) {
    const r = resolveInbound(path, q());
    assert.equal(r?.link.slug, "via", path);
    assert.equal(r?.campaign, "");
    assert.equal(r?.path, "/via");
    assert.equal(r?.location, "https://pill.dev/?utm_source=via&utm_medium=partner");
  }
  for (const path of ["/go", "/go/"]) {
    assert.equal(resolveInbound(path, q())?.location, "https://pill.dev/?utm_source=go&utm_medium=campaign", path);
  }
  for (const path of ["/via/acme", "/via/Acme/", "/via/acme?utm_campaign=other"]) {
    const [p, search] = path.split("?");
    const r = resolveInbound(p ?? "", q(search));
    assert.equal(r?.campaign, "acme", path);
    assert.equal(r?.path, "/via/acme", path);
    assert.equal(r?.location, "https://pill.dev/?utm_source=via&utm_medium=partner&utm_campaign=acme", path);
  }
  const launch = resolveInbound("/go/launch-2026", q());
  assert.equal(launch?.path, "/go/launch-2026");
  assert.equal(launch?.location, "https://pill.dev/?utm_source=go&utm_medium=campaign&utm_campaign=launch-2026");
  assert.equal(resolveInbound("/go", q("utm_campaign=Berlin Talk"))?.campaign, "berlin_talk");
  // Only utm_campaign comes through: a partner link cannot claim another source.
  assert.equal(resolveInbound("/via/acme", q("utm_source=x&utm_medium=cpc"))?.location,
    "https://pill.dev/?utm_source=via&utm_medium=partner&utm_campaign=acme");
});

test("a campaign from the path, or from ?utm_campaign=; the path wins", () => {
  const a = resolveInbound("/x/Launch", q());
  assert.equal(a?.campaign, "launch");
  assert.equal(a?.path, "/x/launch");
  assert.equal(a?.location, "https://pill.dev/?utm_source=x&utm_medium=social&utm_campaign=launch");
  assert.equal(resolveInbound("/x/launch/", q())?.campaign, "launch");
  assert.equal(resolveInbound("/x/v1.0_beta-2", q())?.campaign, "v1.0_beta-2");
  const b = resolveInbound("/github", q("utm_campaign=Readme Badge"));
  assert.equal(b?.campaign, "readme_badge");
  assert.equal(b?.path, "/github");
  assert.equal(b?.location, "https://pill.dev/?utm_source=github&utm_medium=repo&utm_campaign=readme_badge");
  assert.equal(resolveInbound("/x/launch", q("utm_campaign=other"))?.campaign, "launch");
  // Only utm_campaign is forwarded: a link cannot rewrite its own source or medium.
  assert.equal(resolveInbound("/x", q("utm_source=evil&utm_medium=cpc"))?.location, "https://pill.dev/?utm_source=x&utm_medium=social");
});

test("unknown slugs, deeper paths and bad campaigns resolve to nothing", () => {
  for (const path of [
    "/",
    "",
    "/xml",
    "/xx",
    "/hn",
    "/x/a/b",
    "/x//",
    "//x",
    "/x/%20",
    "/x/has space",
    "/x/" + "a".repeat(49),
    "/x/a%2Fb",
    "/__proto__",
    "/constructor",
    "/toString",
    "/github/launch/more",
    // /via and /go follow the same rules.
    "/vias",
    "/viaduct",
    "/goals",
    "/google1234.html",
    "/via/acme/more",
    "/go/a/b",
    "/via//",
    "/via/.env",
    "/go/wp-login.php",
    "/via/_acme",
    "/go/-launch",
    "/go/launch.",
    "/via/a..b",
    "/go/has space",
    "/via/" + "a".repeat(49),
    "/VIA",
    "/Go/launch",
    // Scanner probes: dotfiles, dot-dot, a trailing dot and file extensions.
    "/github/.env",
    "/x/.git",
    "/github/.well-known",
    "/x/a..b",
    "/x/launch.",
    "/x/_launch",
    "/x/-launch",
    "/github/config.php",
    "/github/backup.sql",
    "/x/docker-compose.yml",
    "/x/app.YAML",
    "/github/package.json",
    "/x/sitemap.xml",
    "/x/db.bak",
    "/x/php.ini",
    "/x/nginx.conf",
    "/x/app.config",
    "/x/error.log",
    "/x/robots.txt",
    "/x/site.zip",
    "/x/site.tar",
    "/x/site.tar.gz",
    "/x/install.sh",
    "/x/test.cgi",
    "/x/default.asp",
    "/x/default.aspx",
    "/x/index.jsp",
    "/x/x.env",
    // Routes match the path case-sensitively, so these never reach the Worker anyway.
    "/X",
    "/GitHub",
    "/X/launch",
  ]) {
    assert.equal(resolveInbound(path, q()), undefined, path);
  }
  assert.equal(resolveInbound("/x/" + "a".repeat(48), q())?.campaign, "a".repeat(48));
  // Campaigns that look like versions or weeks still resolve.
  for (const campaign of ["launch", "v1.0_beta-2", "week1", "1.2.3", "a.b-c_d", "envoy", "php-meetup", "json-feed"]) {
    assert.equal(resolveInbound(`/x/${campaign}`, q())?.campaign, campaign, campaign);
  }
});

// ---- campaigns that land on a Chinese page ----

const ZH = "https://pill.dev/zh/";
const ZH_TW = "https://pill.dev/zh-tw/";
// Written out here too, so an entry added, dropped or pointed elsewhere by accident fails.
const LOCALIZED: readonly (readonly [path: string, page: string, medium: string, hash?: string])[] = [
  ["/x/zh-cn-launch", ZH, "social"],
  ["/x/zh-cn-demo", ZH, "social"],
  ["/x/zh-cn-breakdown", ZH, "social"],
  ["/x/zh-cn-contrast", ZH, "social"],
  ["/x/zh-cn-workflow", ZH, "social"],
  ["/github/zh-readme", ZH, "repo"],
  ["/go/zh-cn-handoff", ZH, "campaign", "#download"],
  ["/x/zh-tw-launch", ZH_TW, "social"],
  ["/x/zh-tw-demo", ZH_TW, "social"],
  ["/x/zh-tw-breakdown", ZH_TW, "social"],
  ["/x/zh-tw-contrast", ZH_TW, "social"],
  ["/x/zh-tw-workflow", ZH_TW, "social"],
  ["/github/zh-tw-readme", ZH_TW, "repo"],
  ["/go/zh-tw-handoff", ZH_TW, "campaign", "#download"],
];
const parts = (path: string) => path.slice(1).split("/") as [slug: string, campaign: string];
const landsOn = ([path, page, medium, hash = ""]: (typeof LOCALIZED)[number]) => {
  const [slug, campaign] = parts(path);
  return `${page}?utm_source=${slug}&utm_medium=${medium}&utm_campaign=${campaign}${hash}`;
};

test("the localized links: a closed, frozen list, each a valid lowercase campaign of a real channel, to /zh/ or /zh-tw/ alone", () => {
  assert.ok(Object.isFrozen(LOCALIZED_LINKS));
  assert.deepEqual(Object.entries(LOCALIZED_LINKS), LOCALIZED.map(([path, page, , hash = ""]) => [path.slice(1), page + hash]));
  for (const [key, destination] of Object.entries(LOCALIZED_LINKS)) {
    const [slug, campaign] = key.split("/") as [string, string];
    assert.ok(Object.hasOwn(INBOUND_LINKS, slug), key);
    assert.match(campaign, /^[a-z0-9][a-z0-9-]{0,47}$/, key);
    // The page is Pages' own: with a Worker route in front of it, a preview would run this Worker again.
    assert.equal(routed(destination), false, destination);
    // A link to one script never lands on the other.
    assert.equal(destination.startsWith(ZH_TW), campaign.startsWith("zh-tw-"), key);
  }
});

test("a localized link resolves to its page, on a copy: the channel's own entry never changes", () => {
  const before = structuredClone(INBOUND_LINKS);
  for (const entry of LOCALIZED) {
    const [path, page, , hash = ""] = entry;
    const [slug, campaign] = parts(path);
    // As every campaign is: one trailing slash, any case, and the path over ?utm_campaign=.
    for (const [given, search] of [[path], [`${path}/`], [`/${slug}/${campaign.toUpperCase()}`], [path, "utm_campaign=other&utm_source=evil"]]) {
      const r = resolveInbound(given ?? "", q(search));
      assert.equal(r?.location, landsOn(entry), given);
      assert.equal(r?.path, path, given);
      assert.equal(r?.campaign, campaign, given);
      assert.deepEqual(r?.link, { ...INBOUND_LINKS[slug], destination: page + hash }, given);
      assert.notEqual(r?.link, INBOUND_LINKS[slug], given);
    }
  }
  assert.deepEqual(INBOUND_LINKS, before);
  // The next request of the same channel is not touched by the last.
  assert.equal(resolveInbound("/x/launch", q())?.link, INBOUND_LINKS.x);
});

test("anything not on the list keeps its channel's destination, and nothing in a request picks an address", () => {
  for (const [path, search] of [
    ["/x"],
    ["/x/launch"],
    ["/x/zh"],
    ["/x/zh-cn"],
    ["/x/zh-cn-launch2"],
    ["/x/zh-cn-handoff"], // a real campaign, of another channel
    ["/x/zh-readme"],
    ["/x/zh-hk-launch"],
    ["/github/zh-cn-launch"],
    ["/github/zh-cn-readme"],
    ["/via/zh-cn-launch"],
    ["/go/zh-readme"],
    ["/go/constructor"],
    // Named in the query alone: that is a label, not a link we made.
    ["/x", "utm_campaign=zh-cn-launch"],
    ["/x/", "utm_campaign=zh-tw-launch"],
    ["/go", "utm_campaign=zh-cn-handoff"],
    ["/x/launch", "destination=https://pill.dev/zh/&utm_campaign=zh-cn-launch"],
  ]) {
    const r = resolveInbound(path ?? "", q(search));
    assert.equal(r?.link.destination, "https://pill.dev/", `${path}?${search ?? ""}`);
    assert.match(r?.location ?? "", /^https:\/\/pill\.dev\/\?utm_source=/, `${path}?${search ?? ""}`);
    assert.equal(r?.link, INBOUND_LINKS[path?.split("/")[1] ?? ""], path);
  }
  for (const path of [
    "/x/zh-cn-launch/more",
    "/x//zh-cn-launch",
    "/x/zh-cn-launch//",
    "/x/zh-cn%2Dlaunch",
    "/x/zh-cn-launch.",
    "/x/zh-cn-launch.php",
    "/x/zh-cn-launch" + "a".repeat(40),
    "/X/zh-cn-launch",
    "/zh/zh-cn-launch",
  ]) {
    assert.equal(resolveInbound(path, q()), undefined, path);
  }
  // The pages themselves are no short links.
  for (const path of ["/zh/", "/zh-tw/", "/zh"]) {
    assert.equal(resolveInbound(path, q()), undefined, path);
    assert.equal(routed(`https://pill.dev${path}`), false, path);
  }
});

test("a person on a localized link: 302 to the page, one inbound row under the channel and campaign", async () => {
  const h = harness();
  for (const entry of LOCALIZED) assertRedirect(await h.run(get(entry[0], { Referer: "https://t.co/abc123" })), landsOn(entry));
  assert.deepEqual(h.points.map((p) => p.blobs.slice(0, 7)), LOCALIZED.map(([path, , medium]) => {
    const [slug, campaign] = parts(path);
    return ["inbound", path, slug, "t.co", slug, medium, campaign];
  }));
  assert.equal(h.passed.length, 0);
});

test("HEAD, bots and prefetches on a localized link: the same 302, not counted", async () => {
  const h = harness();
  for (const entry of LOCALIZED) {
    assertRedirect(await h.run(get(entry[0], {}, "HEAD")), landsOn(entry));
    assertRedirect(await h.run(get(entry[0], { "User-Agent": UA.googlebot })), landsOn(entry));
    assertRedirect(await h.run(get(entry[0], { "Sec-Purpose": "prefetch" })), landsOn(entry));
  }
  assert.equal(h.points.length, 0);
});

test("a preview of a localized link is that page's own card, never the English one", async () => {
  // What Pages serves: the two pages as they are built, and the English home page.
  const page = (f: string) => readFileSync(new URL(`../../../public/${f}`, import.meta.url), "utf8");
  const built: Record<string, string> = { "/": page("index.html"), "/zh/": page("zh/index.html"), "/zh-tw/": page("zh-tw/index.html") };
  const h = harness({}, async (request) => {
    const html = built[new URL(request.url).pathname];
    if (!html) return notFound();
    return new Response(html, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "X-Robots-Tag": "noindex" } });
  });
  for (const ua of [UNFURLERS.Twitterbot, UNFURLERS.TelegramBot, UNFURLERS.Discordbot, UNFURLERS.iMessage]) {
    for (const [path, page_] of LOCALIZED) {
      const r = await h.run(get(path, { "User-Agent": ua ?? "" }));
      assert.equal(r.status, 200, path);
      assert.equal(r.headers.get("x-robots-tag"), null, path);
      assert.equal(new URL(h.passed.at(-1)?.url ?? "").pathname, new URL(page_).pathname, path);
      const html = await r.text();
      const [lang, locale] = page_ === ZH ? ["zh-CN", "zh_CN"] : ["zh-TW", "zh_TW"];
      for (const tag of [`<html lang="${lang}">`, `<link rel="canonical" href="${page_}">`, `<meta property="og:url" content="${page_}">`, `<meta property="og:locale" content="${locale}">`]) {
        assert.ok(html.includes(tag), `${path}: ${tag}`);
      }
    }
  }
  const english = await h.run(get("/x/launch", { "User-Agent": "Twitterbot/1.0" }));
  assert.ok((await english.text()).includes('<html lang="en">'));
  assert.equal(h.passed.at(-1)?.url, "https://pill.dev/");
  assert.equal(h.points.length, 0);
});

test("a localized page that is not up yet: a preview gets the 302 to it, as any failed preview does", async () => {
  const h = harness();
  for (const entry of LOCALIZED) assertRedirect(await h.run(get(entry[0], { "User-Agent": "Twitterbot/1.0" })), landsOn(entry));
  assert.equal(h.points.length, 0);
});

// ---- wrangler.toml routes, as Cloudflare matches them ----

const PATTERNS = [...readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8").matchAll(/^\s*\{\s*pattern\s*=\s*"([^"]+)"/gm)].map(
  (m) => m[1] ?? "",
);

/**
 * Cloudflare's Workers route matching: the scheme is ignored; the pattern is matched
 * against host + path + query, case-sensitively, and `*` matches any run of characters
 * (a leading `*` on the host, a trailing `*` on the path). Without a wildcard the whole
 * URL must equal the pattern, so "pill.dev/x" misses "/x?utm_campaign=a".
 */
function routeMatches(pattern: string, url: string): boolean {
  const u = new URL(url);
  const subject = `${u.hostname}${u.pathname}${u.search}`;
  const escape = (part: string) => part.replace(/[.+?^$()|[\]{}\\/]/g, "\\$&");
  const re = new RegExp("^" + pattern.split("*").map(escape).join(".*") + "$");
  return re.test(subject);
}
const routed = (url: string, patterns = PATTERNS) => patterns.some((p) => routeMatches(p, url));

test("wrangler.toml: one wildcard route per inbound slug, no exact or /* inbound routes", () => {
  assert.deepEqual(PATTERNS, [
    "pill.dev/a/*",
    "pill.dev/dl/*",
    "pill.dev/install.sh",
    "pill.dev/install.ps1",
    "pill.dev/x*",
    "pill.dev/github*",
    "pill.dev/via*",
    "pill.dev/go*",
  ]);
  for (const slug of Object.keys(INBOUND_LINKS)) assert.ok(PATTERNS.includes(`pill.dev/${slug}*`), slug);
});

test("the routes catch every inbound URL, query strings included", () => {
  for (const path of [
    "/x",
    "/x/",
    "/x?utm_campaign=a",
    "/x/?fbclid=1",
    "/x/launch",
    "/x/launch?utm_campaign=b",
    "/github",
    "/github?fbclid=1",
    "/github/readme",
    "/via",
    "/via/acme",
    "/via/acme?utm_campaign=x",
    "/go",
    "/go/",
    "/go/launch?fbclid=1",
  ]) {
    assert.ok(routed(`https://pill.dev${path}`), path);
  }
  // The exact routes they replace missed tagged links: the reason for the wildcards.
  const exact = ["pill.dev/x", "pill.dev/x/*", "pill.dev/github", "pill.dev/github/*"];
  assert.equal(routed("https://pill.dev/x?utm_campaign=launch", exact), false);
  assert.equal(routed("https://pill.dev/github?fbclid=1", exact), false);
  // The wildcard also catches other paths sharing the prefix (handled by passing through).
  for (const path of ["/xml", "/xyz", "/github-stars"]) assert.ok(routed(`https://pill.dev${path}`), path);
  // Pages paths the Worker must never sit in front of, and case: /X is not caught.
  for (const path of ["/", "/privacy/", "/terms/", "/support/", "/assets/site.css", "/sitemap.xml", "/llms.txt", "/X", "/GitHub", "/Via", "/GO"]) {
    assert.equal(routed(`https://pill.dev${path}`), false, path);
  }
  assert.ok(routed("https://pill.dev/a/send-link"));
  for (const path of ["/install.sh", "/install.ps1"]) {
    assert.ok(routed(`https://pill.dev${path}`), path);
    assert.equal(routed(`https://pill.dev${path}?x=1`), false, path);
  }
});

test("no inbound slug is a prefix of a real Pages path (the wildcard would sit in front of it)", () => {
  const top = readdirSync(new URL("../../../public/", import.meta.url));
  assert.ok(top.includes("index.html") && top.includes("privacy"), "public/ was read");
  // Only the inbound wildcards: /install.sh and /install.ps1 are the Worker's own exact routes on purpose.
  const inboundRoutes = Object.keys(INBOUND_LINKS).map((slug) => `pill.dev/${slug}*`);
  for (const name of top) {
    for (const slug of Object.keys(INBOUND_LINKS)) assert.ok(!name.startsWith(slug), `${name} starts with /${slug}`);
    assert.equal(routed(`https://pill.dev/${name}`, inboundRoutes), false, name);
    assert.equal(routed(`https://pill.dev/${name}/`, inboundRoutes), false, `${name}/`);
  }
});

// ---- GET /x, /github, /via, /go ----

const notFound = async () =>
  new Response("<!doctype html><title>Not found</title>", { status: 404, headers: { "Content-Type": "text/html", "X-Served-By": "pages" } });

function harness(extra: Partial<Env> = {}, upstream: (request: Request) => Promise<Response> = notFound) {
  const points: DataPoint[] = [];
  const pending: Promise<unknown>[] = [];
  const passed: Request[] = [];
  const env: Env = { SITE_ANALYTICS: { writeDataPoint: (p) => void points.push(p) }, ANALYTICS_SALT: SALT, ...extra };
  const ctx: Ctx = { waitUntil: (p) => void pending.push(p) };
  const pages = async (request: Request) => {
    passed.push(request);
    return upstream(request);
  };
  const run = async (request: Request) => {
    const response = await handle(request, env, ctx, NOW, undefined, pages);
    await Promise.all(pending);
    return response;
  };
  return { points, run, passed };
}

const get = (path: string, headers: Record<string, string> = {}, method = "GET"): Request => {
  const r = new Request(`https://pill.dev${path}`, {
    method,
    headers: { "User-Agent": UA.iphone, "CF-Connecting-IP": "198.51.100.23", ...headers },
  });
  Object.defineProperty(r, "cf", { value: { country: "AE" } });
  return r;
};

function assertRedirect(r: Response, location: string) {
  assert.equal(r.status, 302);
  assert.equal(r.headers.get("location"), location);
  assert.equal(r.headers.get("cache-control"), "no-store");
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  assert.equal(r.headers.get("strict-transport-security"), "max-age=31536000; includeSubDomains");
  assert.equal(r.headers.get("x-robots-tag"), "noindex, nofollow");
  assert.equal(r.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
  assert.equal(r.headers.get("set-cookie"), null);
}

test("GET /x: 302 with utm_*, one inbound row with the locked columns", async () => {
  const h = harness();
  const r = await h.run(get("/x", { Referer: "https://t.co/abc123" }));
  assertRedirect(r, "https://pill.dev/?utm_source=x&utm_medium=social");
  assert.equal(h.points.length, 1);
  const p = h.points[0];
  assert.deepEqual(p?.indexes, ["inbound"]);
  assert.deepEqual(p?.blobs.slice(0, 11), ["inbound", "/x", "x", "t.co", "x", "social", "", "AE", "ios", "unknown", "unknown"]);
  assert.match(p?.blobs[11] ?? "", /^[0-9a-f]{16}$/);
  assert.deepEqual(p?.doubles, [1, 0]);
  const all = JSON.stringify(p);
  assert.ok(!all.includes("198.51.100.23"));
  assert.ok(!all.includes("iPhone"));
});

test("GET /github/launch and /x/?utm_campaign=: canonical slug and path in the row", async () => {
  const h = harness();
  assertRedirect(await h.run(get("/github/launch", { Referer: "https://github.com/pill-tech/pill" })),
    "https://pill.dev/?utm_source=github&utm_medium=repo&utm_campaign=launch");
  assertRedirect(await h.run(get("/x/?utm_campaign=Week1")), "https://pill.dev/?utm_source=x&utm_medium=social&utm_campaign=week1");
  assert.deepEqual(h.points.map((p) => p.blobs.slice(0, 7)), [
    ["inbound", "/github/launch", "github", "github.com", "github", "repo", "launch"],
    ["inbound", "/x", "x", "", "x", "social", "week1"],
  ]);
});

test("a pill.dev Referer is no referrer host", async () => {
  const h = harness();
  await h.run(get("/x", { Referer: "https://pill.dev/privacy/" }));
  assert.equal(h.points[0]?.blobs[3], "");
});

test("other paths the routes catch pass through to Pages untouched and write nothing", async () => {
  const h = harness();
  const paths = ["/xml", "/xyz?a=1", "/x/a/b", "/github-stars", "/github/a/b", "/x/bad%20campaign", "/github/.env", "/x/wp-config.php"];
  for (const path of paths) {
    const request = get(path);
    const r = await h.run(request);
    assert.equal(r.status, 404, path);
    assert.equal(r.headers.get("x-served-by"), "pages", path);
    assert.match(await r.text(), /<title>Not found/);
    assert.equal(h.passed.at(-1), request, path);
  }
  assert.equal(h.passed.length, paths.length);
  // POST to a non-link path is Pages' business too, not a Worker 405.
  assert.equal((await h.run(get("/xml", {}, "POST"))).headers.get("x-served-by"), "pages");
  assert.equal(h.points.length, 0);
});

test("HEAD redirects without counting; other methods are 405", async () => {
  const h = harness();
  assertRedirect(await h.run(get("/x", {}, "HEAD")), "https://pill.dev/?utm_source=x&utm_medium=social");
  for (const method of ["POST", "PUT", "DELETE"]) {
    const r = await h.run(get("/x", {}, method));
    assert.equal(r.status, 405, method);
    assert.equal(r.headers.get("allow"), "GET, HEAD");
  }
  assert.equal(h.points.length, 0);
});

test("bots and prefetches get the redirect but are not counted", async () => {
  const h = harness();
  for (const ua of [UA.googlebot, UA.bingbot, UA.curl, UA.headless, "", "Mozilla/5.0 (compatible; GPTBot/1.2)", "Mozilla/5.0 (compatible; Bytespider)", "zgrab/0.x", "Mozilla/5.0 (Windows NT 10.0) Safelinks/1.0"]) {
    assertRedirect(await h.run(get("/x", { "User-Agent": ua })), "https://pill.dev/?utm_source=x&utm_medium=social");
  }
  const prefetches: Record<string, string>[] = [{ "Sec-Purpose": "prefetch" }, { Purpose: "prefetch" }, { "X-Moz": "prefetch" }];
  for (const headers of prefetches) {
    assertRedirect(await h.run(get("/github", headers)), "https://pill.dev/?utm_source=github&utm_medium=repo");
  }
  assert.equal(h.points.length, 0);
});

test("a non-navigation load (an <img>, a fetch()) gets the redirect but is not counted", async () => {
  const h = harness();
  for (const mode of ["no-cors", "cors", "same-origin"]) {
    assertRedirect(await h.run(get("/x", { "Sec-Fetch-Mode": mode })), "https://pill.dev/?utm_source=x&utm_medium=social");
  }
  assert.equal(h.points.length, 0);
  // A navigation counts, and so does a request without Fetch Metadata (older browsers).
  await h.run(get("/x", { "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Dest": "document" }));
  await h.run(get("/x"));
  assert.equal(h.points.length, 2);
});

test("ANALYTICS_LIMITER applies: over it, still 302, nothing written", async () => {
  let n = 0;
  const limiter: RateLimit = { limit: async () => ({ success: ++n <= 1 }) };
  const h = harness({ ANALYTICS_LIMITER: limiter });
  for (let i = 0; i < 3; i++) assertRedirect(await h.run(get("/x")), "https://pill.dev/?utm_source=x&utm_medium=social");
  assert.equal(h.points.length, 1);
});

test("no dataset binding: still 302", async () => {
  const pending: Promise<unknown>[] = [];
  const r = await handle(get("/x"), {}, { waitUntil: (p) => void pending.push(p) }, NOW);
  assert.equal(r.status, 302);
  assert.equal(pending.length, 0);
});

test("/via/<partner> and /go/<campaign>: 302 with utm_*, one inbound row each", async () => {
  const h = harness();
  assertRedirect(await h.run(get("/via/acme", { Referer: "https://acme.example/blog" })),
    "https://pill.dev/?utm_source=via&utm_medium=partner&utm_campaign=acme");
  assertRedirect(await h.run(get("/go/launch/")), "https://pill.dev/?utm_source=go&utm_medium=campaign&utm_campaign=launch");
  assertRedirect(await h.run(get("/via")), "https://pill.dev/?utm_source=via&utm_medium=partner");
  assert.deepEqual(h.points.map((p) => p.blobs.slice(0, 7)), [
    ["inbound", "/via/acme", "via", "acme.example", "via", "partner", "acme"],
    ["inbound", "/go/launch", "go", "", "go", "campaign", "launch"],
    ["inbound", "/via", "via", "", "via", "partner", ""],
  ]);
  // Bad slugs and lookalike paths are Pages' business, never counted.
  for (const path of ["/via/.env", "/go/wp-login.php", "/via/a/b", "/viaduct", "/goals"]) {
    assert.equal((await h.run(get(path))).headers.get("x-served-by"), "pages", path);
  }
  assert.equal(h.points.length, 3);
});

// ---- link-preview fetchers ----

const UNFURLERS: Record<string, string> = {
  Twitterbot: "Twitterbot/1.0",
  facebookexternalhit: "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
  Facebot: "Facebot",
  LinkedInBot: "LinkedInBot/1.0 (compatible; Mozilla/5.0; Apache-HttpClient +http://www.linkedin.com)",
  Slackbot: "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)",
  Discordbot: "Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)",
  WhatsApp: "WhatsApp/2.23.20.0 A",
  TelegramBot: "TelegramBot (like TwitterBot)",
  Applebot: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15 (Applebot/0.1; +http://www.apple.com/go/applebot)",
  iMessage: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_1) AppleWebKit/601.2.4 (KHTML, like Gecko) Version/9.0.1 Safari/601.2.4 facebookexternalhit/1.1 Facebot Twitterbot/1.0",
  iMessageLinkPreview: "iMessageLinkPreview/1.0",
  vkShare: "Mozilla/5.0 (compatible; vkShare; +http://vk.com/dev/Share)",
  Pinterest: "Pinterest/0.2 (+https://www.pinterest.com/bot.html)",
  Pinterestbot: "Mozilla/5.0 (compatible; Pinterestbot/1.0; +http://www.pinterest.com/bot.html)",
  Embedly: "Mozilla/5.0 (compatible; Embedly/0.2; +http://support.embed.ly/)",
  Iframely: "Iframely/1.3.1 (+https://iframely.com/docs/about)",
  Bluesky: "Mozilla/5.0 (compatible; Bluesky Cardyb/1.1; +mailto:support@bsky.app)",
  MetaInspector: "MetaInspector/5.0 (+https://github.com/jaimeiniesta/metainspector)",
  SkypeUriPreview: "Mozilla/5.0 (Windows NT 6.1; WOW64) SkypeUriPreview Preview/0.5",
  Mastodon: "http.rb/5.1.1 (Mastodon/4.3.2; +https://mastodon.social/)",
  redditbot: "Mozilla/5.0 (compatible; redditbot/1.0; +http://www.reddit.com/feedback)",
  BingPreview: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 BingPreview/1.0b",
  "meta-externalagent": "meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)",
};

test("isUnfurler: the major link-preview fetchers, case aside; not people, search engines or scripts", () => {
  for (const [name, ua] of Object.entries(UNFURLERS)) {
    assert.ok(isUnfurler(ua), name);
    assert.ok(isUnfurler(ua.toUpperCase()), `${name} upper`);
    assert.ok(isUnfurler(get("/x", { "User-Agent": ua })), `${name} request`);
  }
  assert.ok(!isUnfurler(get("/x")), "a person's request");
  for (const ua of [
    UA.iphone,
    UA.macSafari,
    UA.android,
    UA.googlebot,
    UA.bingbot,
    UA.curl,
    UA.wget,
    UA.python,
    UA.headless,
    "",
    "Mozilla/5.0 (compatible; GPTBot/1.2; +https://openai.com/gptbot)",
    // People in in-app browsers are not their app's preview fetcher.
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [Pinterest/iOS]",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/450.0]",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [LinkedInApp]",
  ]) {
    assert.ok(!isUnfurler(ua), ua);
  }
});

const LANDING = `<!doctype html><html><head>
<link rel="canonical" href="https://pill.dev/">
<meta property="og:title" content="Pill">
<meta property="og:description" content="Pill gives every project its own hive mind.">
<meta property="og:image" content="https://pill.dev/assets/og.png">
<meta name="twitter:card" content="summary_large_image">
</head><body>Pill</body></html>`;

const landing = async (request: Request) => {
  if (new URL(request.url).pathname !== "/") return notFound();
  return new Response(request.method === "HEAD" ? null : LANDING, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "X-Robots-Tag": "noindex",
      "Set-Cookie": "a=b",
      "Content-Security-Policy": "default-src 'self'",
      "X-Served-By": "pages",
    },
  });
};

test("an unfurler on any inbound link gets the landing page: 200 HTML, og:* intact, no X-Robots-Tag, not counted", async () => {
  const h = harness({}, landing);
  const paths = ["/x", "/x/launch", "/github/", "/via/acme", "/go/launch?utm_campaign=other", "/go"];
  for (const [name, ua] of Object.entries(UNFURLERS)) {
    for (const path of paths) {
      const r = await h.run(get(path, { "User-Agent": ua }));
      const label = `${name} ${path}`;
      assert.equal(r.status, 200, label);
      assert.equal(r.headers.get("content-type"), "text/html; charset=utf-8", label);
      assert.equal(r.headers.get("x-robots-tag"), null, label);
      assert.equal(r.headers.get("location"), null, label);
      assert.equal(r.headers.get("set-cookie"), null, label);
      assert.equal(r.headers.get("cache-control"), "public, max-age=300", label);
      assert.equal(r.headers.get("vary"), "User-Agent", label);
      assert.equal(r.headers.get("x-content-type-options"), "nosniff", label);
      assert.equal(r.headers.get("strict-transport-security"), "max-age=31536000; includeSubDomains", label);
      assert.equal(r.headers.get("referrer-policy"), "strict-origin-when-cross-origin", label);
      assert.equal(r.headers.get("content-security-policy"), "default-src 'self'", label);
      const body = await r.text();
      assert.equal(body, LANDING, label);
      for (const tag of ['og:image" content="https://pill.dev/assets/og.png"', 'og:title"', 'og:description"', 'twitter:card"',
        '<link rel="canonical" href="https://pill.dev/">']) {
        assert.ok(body.includes(tag), `${label}: ${tag}`);
      }
    }
  }
  // Every fetch upstream was Pages' "/" on the same origin: no redirect chain, no loop.
  assert.equal(h.passed.length, Object.keys(UNFURLERS).length * paths.length);
  for (const request of h.passed) {
    assert.equal(request.url, "https://pill.dev/");
    assert.equal(request.method, "GET");
    assert.equal(request.redirect, "manual");
  }
  assert.equal(h.points.length, 0);
});

test("an unfurler's HEAD gets the landing page's headers, no body; non-inbound paths still pass through", async () => {
  const h = harness({}, landing);
  const r = await h.run(get("/via/acme", { "User-Agent": "Twitterbot/1.0" }, "HEAD"));
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("content-type"), "text/html; charset=utf-8");
  assert.equal(r.headers.get("x-robots-tag"), null);
  assert.equal(await r.text(), "");
  assert.equal(h.passed[0]?.method, "HEAD");
  // A path that is no inbound link is Pages' as before, whoever asks.
  const other = await h.run(get("/xml", { "User-Agent": "Twitterbot/1.0" }));
  assert.equal(other.status, 404);
  assert.equal(h.passed.at(-1)?.url, "https://pill.dev/xml");
  // POST is still a 405, not a page.
  assert.equal((await h.run(get("/go", { "User-Agent": "Twitterbot/1.0" }, "POST"))).status, 405);
  assert.equal(h.points.length, 0);
});

test("an unfurler falls back to the 302, still uncounted, when Pages throws or is not 200 HTML", async () => {
  const failures: Record<string, (request: Request) => Promise<Response>> = {
    throws: async () => {
      throw new TypeError("network connection lost");
    },
    "500": async () => new Response("oops", { status: 500, headers: { "Content-Type": "text/html" } }),
    "404": notFound,
    "301": async () => new Response(null, { status: 301, headers: { Location: "https://pill.dev/index.html" } }),
    "200 not HTML": async () => new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } }),
  };
  for (const [name, upstream] of Object.entries(failures)) {
    const h = harness({}, upstream);
    for (const ua of ["Twitterbot/1.0", UNFURLERS.Slackbot ?? "", UNFURLERS.Discordbot ?? ""]) {
      assertRedirect(await h.run(get("/via/acme", { "User-Agent": ua })), "https://pill.dev/?utm_source=via&utm_medium=partner&utm_campaign=acme");
      assertRedirect(await h.run(get("/x")), "https://pill.dev/?utm_source=x&utm_medium=social");
    }
    // Only the people (the iPhone UA) were counted.
    assert.equal(h.points.length, 3, name);
    assert.ok(h.points.every((p) => p.blobs[1] === "/x"), name);
  }
});

test("people, curl and search engines still get the 302 with X-Robots-Tag, and only people count", async () => {
  const h = harness({}, landing);
  for (const ua of [UA.iphone, UA.macSafari, UA.android]) {
    assertRedirect(await h.run(get("/go/launch", { "User-Agent": ua })), "https://pill.dev/?utm_source=go&utm_medium=campaign&utm_campaign=launch");
  }
  for (const ua of [UA.curl, UA.googlebot, UA.bingbot, "Mozilla/5.0 (compatible; GPTBot/1.2)"]) {
    assertRedirect(await h.run(get("/go/launch", { "User-Agent": ua })), "https://pill.dev/?utm_source=go&utm_medium=campaign&utm_campaign=launch");
  }
  assert.equal(h.passed.length, 0);
  assert.equal(h.points.length, 3);
});

// ---- campaigns with a page of their own ----

const X = "utm_source=x&utm_medium=social&utm_campaign=", GO = "utm_source=go&utm_medium=campaign&utm_campaign=";
const SANDBOX_LINKS: Readonly<Record<string, string>> = {
  "/x/sandboxes": `https://pill.dev/sandboxes/?${X}sandboxes`,
  "/x/sandbox-bench": `https://pill.dev/sandboxes/?${X}sandbox-bench#benchmarks`,
  "/x/sandbox-cost": `https://pill.dev/sandboxes/?${X}sandbox-cost#cost-explorer`,
  "/x/sandbox-api": `https://pill.dev/sandboxes/?${X}sandbox-api#plugin-api`,
  "/x/sandbox-failover": `https://pill.dev/sandboxes/?${X}sandbox-failover#in-action`,
  "/go/sandboxes-hn": `https://pill.dev/sandboxes/?${GO}sandboxes-hn`,
  "/go/sandboxes-reddit": `https://pill.dev/sandboxes/?${GO}sandboxes-reddit`,
  "/go/sandboxes-yt": `https://pill.dev/sandboxes/?${GO}sandboxes-yt`,
  "/go/sandboxes-discord": `https://pill.dev/sandboxes/?${GO}sandboxes-discord`,
};

test("CAMPAIGN_DESTINATIONS: the nine sandbox links, each well formed and on a page with no Worker route", () => {
  assert.ok(Object.isFrozen(CAMPAIGN_DESTINATIONS));
  assert.deepEqual(Object.keys(CAMPAIGN_DESTINATIONS).map((k) => `/${k}`).sort(), Object.keys(SANDBOX_LINKS).sort());
  for (const [key, destination] of Object.entries(CAMPAIGN_DESTINATIONS)) {
    const [slug = "", campaign = ""] = key.split("/");
    assert.ok(Object.hasOwn(INBOUND_LINKS, slug), key);
    // Reachable: the campaign is one resolveInbound lets through, and reads the same once cleaned.
    assert.equal(resolveInbound(`/${key}`, q())?.campaign, campaign, key);
    const url = new URL(destination);
    assert.equal(url.origin, "https://pill.dev", key);
    assert.equal(url.search, "", key);
    assert.equal(routed(url.origin + url.pathname), false, `${key}: an unfurler's fetch would run the Worker again`);
  }
});

test("every destination is a page of the site, and its #anchor a part of it", () => {
  for (const [key, destination] of Object.entries(CAMPAIGN_DESTINATIONS)) {
    const url = new URL(destination);
    const html = readFileSync(new URL(`../../../public${url.pathname}index.html`, import.meta.url), "utf8");
    assert.ok(html.includes(`<link rel="canonical" href="${url.origin}${url.pathname}">`), key);
    if (url.hash) assert.equal(html.split(` id="${url.hash.slice(1)}"`).length, 2, `${key}: ${url.hash}`);
  }
});

test("the sandbox links: 302 to their part of /sandboxes/, utm_* before the #anchor, one inbound row each", async () => {
  const h = harness();
  for (const [path, location] of Object.entries(SANDBOX_LINKS)) {
    assertRedirect(await h.run(get(path)), location);
    assertRedirect(await h.run(get(`${path}/`)), location);
    assertRedirect(await h.run(get(path, {}, "HEAD")), location);
    const url = new URL(location);
    assert.equal(url.searchParams.get("utm_campaign"), path.split("/")[2], path);
    assert.ok(!url.hash.includes("utm_"), path);
  }
  // A click with and without the slash each, and none for the HEAD.
  assert.deepEqual(h.points.map((p) => p.blobs.slice(0, 7)), Object.keys(SANDBOX_LINKS).flatMap((path) => {
    const [, slug = "", campaign = ""] = path.split("/");
    const row = ["inbound", path, slug, "", slug, slug === "x" ? "social" : "campaign", campaign];
    return [row, row];
  }));
});

test("case and stray tags change nothing; every other link still lands on the home page", () => {
  assert.equal(resolveInbound("/x/Sandbox-Bench", q("utm_source=evil&utm_campaign=other&fbclid=1"))?.location, SANDBOX_LINKS["/x/sandbox-bench"]);
  for (const [path, search, location] of [
    ["/x", "", "https://pill.dev/?utm_source=x&utm_medium=social"],
    ["/x", "utm_campaign=sandboxes", `https://pill.dev/?${X}sandboxes`],
    ["/x/launch", "", `https://pill.dev/?${X}launch`],
    ["/x/sandboxes-hn", "", `https://pill.dev/?${X}sandboxes-hn`],
    ["/x/sandboxes2", "", `https://pill.dev/?${X}sandboxes2`],
    ["/go/sandboxes", "", `https://pill.dev/?${GO}sandboxes`],
    ["/github/sandboxes", "", "https://pill.dev/?utm_source=github&utm_medium=repo&utm_campaign=sandboxes"],
    ["/via/sandboxes", "", "https://pill.dev/?utm_source=via&utm_medium=partner&utm_campaign=sandboxes"],
  ] as const) {
    const r = resolveInbound(path, q(search));
    assert.equal(r?.location, location, path);
    assert.equal(r?.page, "https://pill.dev/", path);
  }
});

test("an unfurler on a sandbox link gets /sandboxes/ and its own card, not counted; the redirect when that page fails", async () => {
  const CARD = '<!doctype html><link rel="canonical" href="https://pill.dev/sandboxes/"><meta property="og:image" content="https://pill.dev/sandboxes/og.png">';
  const asked: string[] = [];
  const h = harness({}, async (request) => {
    asked.push(request.url);
    return new Response(request.method === "HEAD" ? null : CARD, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "X-Robots-Tag": "noindex" } });
  });
  for (const ua of Object.values(UNFURLERS)) for (const path of Object.keys(SANDBOX_LINKS)) {
    const r = await h.run(get(path, { "User-Agent": ua }));
    assert.equal(r.status, 200, path);
    assert.equal(r.headers.get("location"), null, path);
    assert.equal(r.headers.get("x-robots-tag"), null, path);
    assert.equal(r.headers.get("vary"), "User-Agent", path);
    assert.equal(await r.text(), CARD, path);
  }
  // The page as it is: no tags, and no part of it.
  assert.deepEqual([...new Set(asked)], ["https://pill.dev/sandboxes/"]);
  assert.equal(h.points.length, 0);
  // Not there yet (the Worker is live before the page), or failing: the redirect.
  for (const upstream of [notFound, async () => { throw new Error("down"); }]) {
    const f = harness({}, upstream);
    assertRedirect(await f.run(get("/x/sandbox-cost", { "User-Agent": UNFURLERS.Twitterbot ?? "" })), SANDBOX_LINKS["/x/sandbox-cost"] ?? "");
    assert.equal(f.points.length, 0);
  }
});

test("the built page's card is the one an unfurler is shown", () => {
  const html = readFileSync(new URL("../../../public/sandboxes/index.html", import.meta.url), "utf8");
  for (const tag of ['<meta property="og:url" content="https://pill.dev/sandboxes/">', '<meta property="og:image" content="https://pill.dev/sandboxes/og.png">', '<meta name="twitter:image" content="https://pill.dev/sandboxes/og.png">']) assert.ok(html.includes(tag), tag);
});
