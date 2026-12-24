// POST /a/send-link: email the download link to the address a phone visitor typed, via
// Resend. The address is used for that one send and for a keyed, truncated HMAC the
// limiters key on; it is never written to Analytics Engine, logged or answered.

import { BANNER_PNG_BASE64 } from "./email-banner.ts";

export const MAX_EMAIL_BODY = 1024;
// Tagged so a visit from the email is attributed to it (the page strips utm_* from the bar).
export const DOWNLOAD_URL = "https://pill.dev/?utm_source=email&utm_medium=send_link#download";
export const DEFAULT_FROM = "Pill <noreply@pill.dev>";
/** Pinned: the API key is only ever sent here. */
export const RESEND_API_URL = "https://api.resend.com/emails";
export const RESEND_TIMEOUT_MS = 8000;
export const SUBJECT = "Your Pill download link";
/** Resend refuses requests without a User-Agent (403, error 1010). */
export const USER_AGENT = "pill-site-analytics/0.1 (+https://pill.dev)";

export interface EmailEnv {
  /** Secret (wrangler secret put RESEND_API_KEY). Unset: /a/send-link answers 503. */
  RESEND_API_KEY?: string;
  /** The From header, e.g. "Pill <noreply@pill.dev>" (a domain verified in Resend). */
  RESEND_FROM?: string;
}

/** Where the link came from on the page: the WAE row's target. */
export type LinkSource = "hero" | "download" | "unknown";
export const cleanSource = (v: unknown): LinkSource => (v === "hero" || v === "download" ? v : "unknown");

// Dot-atom local part (RFC 5322, ASCII only), LDH domain labels, an alphabetic or
// punycode TLD of 2+ characters. No quoted local parts, IP literals or comments.
const LOCAL = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/;
const LABEL = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;
const TLD = /^(?:[A-Za-z]{2,63}|xn--[A-Za-z0-9-]{1,59})$/;

/**
 * The address, trimmed, or undefined when it is not one we send to: empty, over 254
 * characters, a local part over 64, any control character (CR/LF anywhere, even at the
 * ends), inner whitespace, non-ASCII, or not local@domain.tld.
 */
export function validEmail(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  if (/[\x00-\x1f\x7f]/.test(v)) return undefined;
  const email = v.trim();
  if (!email || email.length > 254 || /\s/.test(email)) return undefined;
  const at = email.lastIndexOf("@");
  if (at < 1 || email.indexOf("@") !== at) return undefined;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  if (local.length > 64 || !LOCAL.test(local)) return undefined;
  if (domain.length > 253) return undefined;
  const labels = domain.split(".");
  if (labels.length < 2 || !labels.every((l) => LABEL.test(l))) return undefined;
  if (!TLD.test(labels[labels.length - 1] ?? "")) return undefined;
  return email;
}

const encoder = new TextEncoder();

/**
 * The address as one mailbox: lowercased, a "+tag" dropped from the local part (all
 * domains), and for gmail.com / googlemail.com the dots dropped and the domain folded to
 * gmail.com. So alice+1@gmail.com, a.lice+work@googlemail.com and ALICE@gmail.com are one
 * recipient for the limits. Only for keys: mail still goes to the address as typed.
 */
export function normalizeEmail(email: string): string {
  const lower = email.trim().toLowerCase();
  const at = lower.lastIndexOf("@");
  if (at < 1) return lower;
  let local = lower.slice(0, at);
  let domain = lower.slice(at + 1);
  const plus = local.indexOf("+");
  if (plus > 0) local = local.slice(0, plus);
  if (domain === "gmail.com" || domain === "googlemail.com") {
    local = local.replaceAll(".", "") || local;
    domain = "gmail.com";
  }
  return `${local}@${domain}`;
}

/** The first `chars` hex characters of HMAC-SHA256(salt, message). */
export async function hmacHex(salt: string, message: string, chars = 24): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(salt), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
  let hex = "";
  for (const byte of mac) hex += byte.toString(16).padStart(2, "0");
  return hex.slice(0, chars);
}

/** 24 hex characters of HMAC-SHA256(salt, "send-link-rcpt|" + normalized address): the per-recipient key. */
export const recipientKey = (email: string, salt: string): Promise<string> => hmacHex(salt, `send-link-rcpt|${normalizeEmail(email)}`);

/** 24 hex characters of HMAC-SHA256(salt, "send-link-ip|" + IPv4 address or IPv6 /64): the per-client key. */
export const clientKey = (address: string, salt: string): Promise<string> => hmacHex(salt, `send-link-ip|${address}`);

/**
 * Resend's Idempotency-Key: one send per exact address per UTC minute, however often it
 * is retried. Keyed on the address as typed, not the normalized recipient key: Resend
 * answers 409 when one key comes back with a different body, and Alice@gmail.com and
 * alice@gmail.com are different "to" values. The normalized key is for the limits only.
 */
export const idempotencyKey = async (email: string, salt: string, now: Date): Promise<string> =>
  `send-link-${await hmacHex(salt, `send-link-idem|${email}`)}-${Math.floor(now.getTime() / 60_000)}`;

/** RESEND_FROM with CR/LF removed, or the default when that leaves nothing. */
export function fromAddress(env: EmailEnv): string {
  const from = (env.RESEND_FROM ?? "").replace(/[\r\n]+/g, "").trim();
  return from || DEFAULT_FROM;
}

/** The footer of every email: the company, its registry code and its address. */
const COMPANY = "Pill Technologies OÜ, registry code 17658519";
const ADDRESS = "Ahtri tn 12, 15551 Tallinn, Estonia";

export const TEXT = [
  "Here's your link to Pill for Mac or Linux:",
  "",
  DOWNLOAD_URL,
  "",
  "In each project, your agents share one memory and work in parallel.",
  "",
  "Pill is free and open source, and works with your existing Claude, ChatGPT or Gemini account.",
  "",
  "If you didn't request this link, you can ignore this email.",
  "",
  COMPANY,
  ADDRESS,
  "",
].join("\n");

/**
 * The banner travels in the message (a CID part), so opening the email asks no server for
 * anything. Its ground is baked in: a client that recolours the email for dark mode leaves
 * pictures alone, and the lockup's light letters would vanish on a ground it had flipped.
 */
export const BANNER = {
  filename: "pill.png",
  content: BANNER_PNG_BASE64,
  content_type: "image/png",
  content_id: "pill-banner",
} as const;

// The link as it is written in HTML (its "&" escaped).
const HTML_URL = DOWNLOAD_URL.replaceAll("&", "&amp;");

const FONT = "'Instrument Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";

// Tables and inline styles, no tracking pixel, no external resources. The inline colours are
// light mode; <style> turns them dark where a client says so (Apple Mail, Outlook's apps).
// Each <style> stands alone because Gmail drops a whole block over one rule it can't read.
// Mail apps link the address to a map: .company keeps that link looking like the text.
// templates/announcement.html shares this shell: change both.
export const HTML = `<!doctype html>
<html lang="en" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no">
<meta name="x-apple-disable-message-reformatting">
<title>${SUBJECT}</title>
<style>
@media (max-width:600px){
.page,.mat{background-color:#F4F4F1!important}
.mat{padding:0!important}
.card,.banner{border-radius:0!important}
.body{padding:32px 22px!important}
.foot{padding:0 22px 40px!important}
.title{font-size:28px!important}
}
</style>
<style>
@media (prefers-color-scheme:dark){
.page,.mat,.panel{background-color:#1D1E1B!important}
.card{background-color:#121311!important}
.strong{color:#F4F4F1!important}
.quiet{color:#9FA197!important}
}
@media (prefers-color-scheme:dark) and (max-width:600px){
.page,.mat{background-color:#121311!important}
}
</style>
<style>
[data-ogsb] .mat,[data-ogsb] .panel{background-color:#1D1E1B!important}
[data-ogsb] .card{background-color:#121311!important}
[data-ogsc] .strong{color:#F4F4F1!important}
[data-ogsc] .quiet{color:#9FA197!important}
</style>
<style>
.company a{color:inherit!important;text-decoration:none!important}
</style>
<style>
:root{color-scheme:light dark;supported-color-schemes:light dark}
a[x-apple-data-detectors]{color:inherit!important;text-decoration:none!important}
</style>
<!--[if mso]><style>td,h1,p,a{font-family:Arial,sans-serif!important}</style><![endif]-->
</head>
<body class="page" style="margin:0;padding:0;background-color:#E7E7E2;">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">Open it on your Mac or Linux computer.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td class="mat" align="center" bgcolor="#E7E7E2" style="padding:40px 16px;background-color:#E7E7E2;">
<!--[if mso]><table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;font-family:${FONT};text-align:left;">
<tr><td class="card" bgcolor="#F4F4F1" style="background-color:#F4F4F1;border-radius:12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td class="banner" bgcolor="#121311" style="background-color:#121311;border-radius:12px 12px 0 0;"><img class="banner" src="cid:${BANNER.content_id}" width="560" alt="Pill" style="display:block;width:100%;height:auto;border:0;border-radius:12px 12px 0 0;color:#F4F4F1;font-size:24px;font-weight:600;line-height:96px;text-indent:32px;"></td></tr>
<tr><td class="body" style="padding:40px 32px;">
<h1 class="title strong" style="margin:0;color:#121311;font-size:32px;font-weight:600;line-height:1.15;letter-spacing:-0.02em;">Pill for Mac or Linux</h1>
<p class="strong" style="max-width:440px;margin:16px 0 0;color:#121311;font-size:19px;line-height:1.5;">In each project, your agents share one memory and work in parallel.</p>
<p class="quiet" style="max-width:440px;margin:8px 0 0;color:#5A5C54;font-size:16px;line-height:1.55;">Free and open source. Works with your existing Claude, ChatGPT or Gemini account.</p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="padding:32px 0 40px;">
<!--[if mso]><v:roundrect href="${HTML_URL}" arcsize="50%" stroke="f" fillcolor="#FF4019" style="width:176px;height:48px;v-text-anchor:middle;"><w:anchorlock/><center style="color:#121311;font-family:Arial,sans-serif;font-size:16px;font-weight:600;">Download Pill</center></v:roundrect><![endif]-->
<!--[if !mso]><!--><a href="${HTML_URL}" style="display:inline-block;padding:14px 28px;border-radius:999px;background-color:#FF4019;color:#121311;font-size:16px;font-weight:600;line-height:20px;text-decoration:none;">Download Pill</a><!--<![endif]-->
</td></tr></table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td class="panel strong" bgcolor="#E7E7E2" style="padding:16px 20px;background-color:#E7E7E2;border-radius:12px;color:#121311;font-size:15px;line-height:1.5;">On your computer, open this email or go to <a class="strong" href="${HTML_URL}" style="color:#121311;font-weight:600;text-decoration:underline;">pill.dev</a>.</td></tr></table>
</td></tr>
</table>
</td></tr>
<tr><td class="foot quiet" style="padding:24px 32px 0;color:#5A5C54;font-size:13px;line-height:1.55;">
<p style="margin:0;">If you didn't request this link, you can ignore this email.</p>
<p class="company" style="margin:8px 0 0;">${COMPANY}<br>${ADDRESS}</p>
</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
</body>
</html>
`;

export type Fetch = (input: string, init: RequestInit) => Promise<Response>;

/**
 * Sends the link through Resend. True on a 2xx; false on any other status, a timeout
 * or a network error. Resend's answer body is never read into a response or a log.
 */
export async function deliver(
  env: EmailEnv,
  email: string,
  idempotency: string,
  fetchImpl: Fetch = (i, init) => fetch(i, init),
): Promise<boolean> {
  const key = env.RESEND_API_KEY?.trim();
  if (!key) return false;
  try {
    const response = await fetchImpl(RESEND_API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        "User-Agent": USER_AGENT,
        "Idempotency-Key": idempotency,
      },
      body: JSON.stringify({ from: fromAddress(env), to: [email], subject: SUBJECT, text: TEXT, html: HTML, attachments: [BANNER] }),
      signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
    });
    await response.body?.cancel().catch(() => {});
    return response.ok;
  } catch {
    return false;
  }
}
