// The locked Workers Analytics Engine row for the pill_site_analytics dataset.
// The growth collector's SQL reads these positions byte for byte: never reorder, only append.
//
//   index1   event
//   blob1    event              blob7   utm_campaign
//   blob2    path               blob8   country
//   blob3    target             blob9   os
//   blob4    referrer_host      blob10  theme
//   blob5    utm_source         blob11  viewport_bucket
//   blob6    utm_medium         blob12  session_hash
//   double1  value              double2 engaged_ms

// Append only: "inbound" (a pill.dev/<slug> short link, src/inbound.ts) and "email_link"
// (a download link emailed by POST /a/send-link) are written by the Worker alone. "handoff" is
// how passing the link on turned out in the browser, one of HANDOFF_TARGETS. "install_ps1" is
// "install_sh" for /install.ps1, the Worker's alone too.
export const EVENTS = [
  "pageview",
  "click",
  "copy",
  "scroll",
  "engaged",
  "outbound",
  "demo",
  "download",
  "install_sh",
  "inbound",
  "email_link",
  "handoff",
  "install_ps1",
] as const;
export type Event = (typeof EVENTS)[number];

/** Every target a "handoff" may carry: a closed set, so no page text or error ever reaches a row. */
export const HANDOFF_TARGETS = [
  "hero:shared",
  "hero:copy-error",
  "hero:send-error",
  "download:shared",
  "download:copy-error",
  "download:send-error",
] as const;

export const OSES = ["mac", "linux", "windows", "ios", "android", "other"] as const;
export type Os = (typeof OSES)[number];
export const THEMES = ["dark", "light", "unknown"] as const;
export type Theme = (typeof THEMES)[number];
export const VIEWPORTS = ["phone", "tablet", "desktop", "unknown"] as const;
export type Viewport = (typeof VIEWPORTS)[number];

export const SCROLL_MILESTONES = [25, 50, 75, 100] as const;
export const MAX_ENGAGED_MS = 3_600_000;

export interface Row {
  event: Event;
  path: string;
  target: string;
  referrerHost: string;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  country: string;
  os: Os;
  theme: Theme;
  viewport: Viewport;
  sessionHash: string;
  value: number;
  engagedMs: number;
}

// The subset of Cloudflare's AnalyticsEngineDataset this Worker uses (structurally
// the same, so the real binding fits and tests need no Workers types).
export interface DataPoint {
  indexes: string[];
  blobs: string[];
  doubles: number[];
}
export interface Dataset {
  writeDataPoint(point: DataPoint): void;
}

export function toDataPoint(r: Row): DataPoint {
  return {
    indexes: [r.event],
    blobs: [
      r.event,
      r.path,
      r.target,
      r.referrerHost,
      r.utmSource,
      r.utmMedium,
      r.utmCampaign,
      r.country,
      r.os,
      r.theme,
      r.viewport,
      r.sessionHash,
    ],
    doubles: [r.value, r.engagedMs],
  };
}

export const isEvent = (v: unknown): v is Event => typeof v === "string" && (EVENTS as readonly string[]).includes(v);
const oneOf = <T extends string>(list: readonly T[], v: unknown, fallback: T): T =>
  typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : fallback;
export const asOs = (v: unknown): Os | undefined =>
  typeof v === "string" && (OSES as readonly string[]).includes(v) ? (v as Os) : undefined;
export const asTheme = (v: unknown): Theme => oneOf(THEMES, v, "unknown");
export const asViewport = (v: unknown): Viewport => oneOf(VIEWPORTS, v, "unknown");

const str = (v: unknown): string => (typeof v === "string" ? v : "");
// Control characters, and anything outside printable ASCII, never reach a blob.
const printable = (s: string): string => s.replace(/[^\x21-\x7e]+/g, "_");

/** A pathname: query and hash dropped, at most 128 characters. */
export function cleanPath(v: unknown): string {
  const s = str(v).trim();
  if (!s) return "/";
  let path: string;
  try {
    path = new URL(s, "https://pill.dev").pathname;
  } catch {
    return "/";
  }
  return printable(path).slice(0, 128);
}

/** A CTA id, data-track name, download target, copy label or host/path: lowercase, at most 96. */
export function cleanTarget(v: unknown): string {
  return str(v)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._:/@-]+/g, "_")
    .slice(0, 96);
}

/** The target an event may carry, or undefined when the event does not take it (see HANDOFF_TARGETS). */
export function eventTarget(event: Event, v: unknown): string | undefined {
  if (event !== "handoff") return cleanTarget(v);
  return typeof v === "string" && (HANDOFF_TARGETS as readonly string[]).includes(v) ? v : undefined;
}

/** utm_source, utm_medium, utm_campaign: lowercase, a small alphabet, at most 64. */
export function cleanUtm(v: unknown): string {
  return str(v)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._~+-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64);
}

/** A hostname from a host or URL: lowercase, no www., empty when it is ours or not a host. */
export function cleanReferrerHost(v: unknown, ownHosts: readonly string[]): string {
  let s = str(v).trim().toLowerCase();
  if (!s) return "";
  if (!s.includes("://")) s = `https://${s}`;
  let host: string;
  try {
    const url = new URL(s);
    if (url.protocol !== "https:" && url.protocol !== "http:") return "";
    host = url.hostname;
  } catch {
    return "";
  }
  host = host.replace(/^www\./, "").replace(/\.$/, "");
  if (!/^[a-z0-9.-]{1,253}$/.test(host) || !host.includes(".")) {
    // android-app:// and similar referrers, bare labels like "localhost", IPv6 literals.
    return "";
  }
  // A bare IPv4 address names a machine, not a site.
  if (/^[\d.]+$/.test(host)) return "";
  if (ownHosts.some((own) => host === own || host.endsWith(`.${own}`))) return "";
  return host.slice(0, 96);
}

export function cleanCountry(v: unknown): string {
  const s = str(v).toUpperCase();
  return /^[A-Z0-9]{2}$/.test(s) ? s : "XX";
}

/** The value for an event, or undefined when it has none it may carry. */
export function eventValue(event: Event, v: unknown): number | undefined {
  if (event !== "scroll") return 1;
  return typeof v === "number" && (SCROLL_MILESTONES as readonly number[]).includes(v) ? v : undefined;
}

export function clampEngaged(event: Event, v: unknown): number {
  if (event !== "engaged" || typeof v !== "number" || !Number.isFinite(v)) return 0;
  return Math.min(MAX_ENGAGED_MS, Math.max(0, Math.round(v)));
}
