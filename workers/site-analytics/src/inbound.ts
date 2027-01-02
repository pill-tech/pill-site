// Inbound short links: pill.dev/<slug> (and pill.dev/<slug>/<campaign>) count an
// "inbound" row and 302 to pill.dev with utm_* set, so the landing page's own pageview,
// download and email_link rows carry the channel too. /via/<partner> and /go/<campaign>
// are the generic ones: a partner's link and any other campaign (a talk, a newsletter).
// A link-preview fetcher (src/client.ts isUnfurler) gets the HTML of the page the link
// lands on instead, so the shared card shows that page's og:image, and is never counted.
//
// A campaign that has a page of its own lands there: CAMPAIGN_DESTINATIONS, by channel and
// campaign. Every other link lands on the home page, but for the Chinese ones (below).
//
// Adding a channel takes two lines:
//   1. an entry here, e.g.
//        hn: { slug: "hn", label: "Hacker News", utmSource: "hn", utmMedium: "social", destination: SITE },
//   2. its wildcard route in wrangler.toml:
//        { pattern = "pill.dev/hn*", zone_name = "pill.dev" },
// (reddit, youtube, linkedin, ph, newsletter... the same way). Keep the slug equal to
// utmSource so the growth report attributes the channel's pageviews to its clicks.
//
// The wildcard is what lets /hn?utm_campaign=... reach the Worker (a route pattern has no
// query string, and "pill.dev/hn" alone would miss it), but it also catches every path
// that starts with the slug (/hnews, /hn/a/b). Those pass through to Pages untouched,
// yet still run the Worker first: never pick a slug that a real page's path starts with.
// Routes match the path case-sensitively, so slugs are lowercase and /X never arrives.
//
// A campaign written for readers of Chinese lands on their page instead of the home page:
// LOCALIZED_LINKS names each one, by its exact channel and campaign. Everything else about
// the link (its row, its utm_*, its 302, its preview) is the channel's own.

import { cleanUtm } from "./schema.ts";

// Who gets the landing page instead of the redirect (src/worker.ts).
export { isUnfurler } from "./client.ts";

export interface InboundLink {
  /** The path segment, lowercase and matched exactly: pill.dev/<slug>. Also the row's target. */
  readonly slug: string;
  /** For people: the growth dashboard's label. */
  readonly label: string;
  readonly utmSource: string;
  readonly utmMedium: string;
  /** Where the link lands (https, ours). */
  readonly destination: string;
}

const SITE = "https://pill.dev/";

export const INBOUND_LINKS: Readonly<Record<string, InboundLink>> = Object.freeze({
  x: Object.freeze({ slug: "x", label: "X", utmSource: "x", utmMedium: "social", destination: SITE }),
  github: Object.freeze({ slug: "github", label: "GitHub", utmSource: "github", utmMedium: "repo", destination: SITE }),
  via: Object.freeze({ slug: "via", label: "Partner", utmSource: "via", utmMedium: "partner", destination: SITE }),
  go: Object.freeze({ slug: "go", label: "Campaign", utmSource: "go", utmMedium: "campaign", destination: SITE }),
});

/** Simplified Chinese (zh-CN) and Traditional Chinese (zh-TW): src/landing/locales/ in this repository. */
const ZH_CN = "https://pill.dev/zh/";
const ZH_TW = "https://pill.dev/zh-tw/";

/**
 * "<slug>/<campaign>" to the page it lands on, both exact and lowercase. A closed list: a
 * campaign that only looks like one of these (zh-cn-anything), or one given as
 * ?utm_campaign=, keeps its channel's destination, and nothing in a request can name an
 * address. A handoff goes to the download, since it is opened on the computer Pill will run on.
 */
export const LOCALIZED_LINKS: Readonly<Record<string, string>> = Object.freeze({
  "x/zh-cn-launch": ZH_CN,
  "x/zh-cn-demo": ZH_CN,
  "x/zh-cn-breakdown": ZH_CN,
  "x/zh-cn-contrast": ZH_CN,
  "x/zh-cn-workflow": ZH_CN,
  "github/zh-readme": ZH_CN,
  "go/zh-cn-handoff": `${ZH_CN}#download`,
  "x/zh-tw-launch": ZH_TW,
  "x/zh-tw-demo": ZH_TW,
  "x/zh-tw-breakdown": ZH_TW,
  "x/zh-tw-contrast": ZH_TW,
  "x/zh-tw-workflow": ZH_TW,
  "github/zh-tw-readme": ZH_TW,
  "go/zh-tw-handoff": `${ZH_TW}#download`,
});

const SANDBOXES = "https://pill.dev/sandboxes/";

/**
 * The campaigns that land on a page other than their channel's, keyed "<slug>/<campaign>" in
 * lowercase. A part of the page follows as its #anchor: the utm_* tags go in front of it.
 * The page's path must have no route of this Worker (wrangler.toml), or an unfurler's fetch
 * of it would run the Worker again.
 */
export const CAMPAIGN_DESTINATIONS: Readonly<Record<string, string>> = Object.freeze({
  "x/sandboxes": SANDBOXES,
  "x/sandbox-bench": `${SANDBOXES}#benchmarks`,
  "x/sandbox-cost": `${SANDBOXES}#cost-explorer`,
  "x/sandbox-api": `${SANDBOXES}#plugin-api`,
  "x/sandbox-failover": `${SANDBOXES}#in-action`,
  "go/sandboxes-hn": SANDBOXES,
  "go/sandboxes-reddit": SANDBOXES,
  "go/sandboxes-yt": SANDBOXES,
  "go/sandboxes-discord": SANDBOXES,
});

export interface ResolvedInbound {
  /** The channel's entry, or for a campaign with a page of its own a copy of it with that page as its `destination`. */
  link: InboundLink;
  /** Lowercase utm_campaign, or "" when there is none. */
  campaign: string;
  /** The canonical path counted: /<slug> or /<slug>/<campaign>. */
  path: string;
  /** The redirect: the destination with utm_source, utm_medium and utm_campaign set, before any #anchor. */
  location: string;
  /** The page it lands on, with no tags and no #anchor: what a link-preview fetcher is shown. */
  page: string;
}

// A path campaign: letters, digits, `.`, `_` and `-`, starting with a letter or digit,
// never `..` and never ending in `.`.
const CAMPAIGN = /^[a-z0-9][a-z0-9._-]{0,47}$/i;
// What a scanner probes for (/github/.env, /x/wp-config.php, /github/backup.sql), never a
// campaign: these fall through to Pages' 404 and are not counted.
const PROBE_EXTENSION = /\.(?:env|php|git|ya?ml|json|xml|sql|bak|ini|conf|config|log|txt|zip|tar|gz|sh|cgi|aspx?|jsp)$/i;

/** A path segment that may be a campaign: `launch`, `v1.0_beta-2`, `week1`; never `.env` or `dump.sql`. */
export function validCampaign(segment: string): boolean {
  return CAMPAIGN.test(segment) && !segment.includes("..") && !segment.endsWith(".") && !PROBE_EXTENSION.test(segment);
}

/**
 * /<slug>, /<slug>/, /<slug>/<campaign> and /<slug>/<campaign>/ resolve; anything deeper,
 * an unknown slug or a malformed campaign (see validCampaign) is undefined (404). A path campaign wins over
 * ?utm_campaign=.
 */
export function resolveInbound(pathname: string, searchParams: URLSearchParams): ResolvedInbound | undefined {
  const parts = pathname.split("/");
  // "/x" → ["", "x"]; "/x/" → ["", "x", ""]; "/x/launch/" → ["", "x", "launch", ""].
  if (parts[0] !== "") return undefined;
  if (parts.length > 2 && parts[parts.length - 1] === "") parts.pop(); // one trailing slash
  if (parts.length < 2 || parts.length > 3) return undefined;
  const slug = parts[1] ?? "";
  if (!Object.hasOwn(INBOUND_LINKS, slug)) return undefined;
  const channel = INBOUND_LINKS[slug];
  if (!channel) return undefined;
  let link = channel;
  let campaign = "";
  if (parts.length === 3) {
    const segment = parts[2] ?? "";
    if (!validCampaign(segment)) return undefined;
    campaign = cleanUtm(segment);
    // The entry is frozen and shared by every request, so the page goes on a copy. Both the
    // redirect (below) and a preview (src/worker.ts landingPage) read it from there.
    const key = `${channel.slug}/${campaign}`;
    const landing = Object.hasOwn(LOCALIZED_LINKS, key) ? LOCALIZED_LINKS[key] : Object.hasOwn(CAMPAIGN_DESTINATIONS, key) ? CAMPAIGN_DESTINATIONS[key] : undefined;
    if (landing) link = { ...channel, destination: landing };
  } else {
    campaign = cleanUtm(searchParams.get("utm_campaign"));
  }
  const url = new URL(link.destination);
  const page = url.origin + url.pathname;
  url.searchParams.set("utm_source", link.utmSource);
  url.searchParams.set("utm_medium", link.utmMedium);
  if (campaign) url.searchParams.set("utm_campaign", campaign);
  const path = parts.length === 3 && campaign ? `/${link.slug}/${campaign}` : `/${link.slug}`;
  return { link, campaign, path, location: url.href, page };
}
