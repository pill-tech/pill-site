// POST /a/send-link: email the download link to the address a phone visitor typed, via
// Resend. The address is used for that one send and for a keyed, truncated HMAC the
// limiters key on; it is never written to Analytics Engine, logged or answered.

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

export const TEXT = [
  "Here's your link to Pill for Mac or Linux:",
  "",
  DOWNLOAD_URL,
  "",
  "Pill is free and open source, and works with your existing Claude, ChatGPT or Gemini account.",
  "",
  "If you didn't request this link, you can ignore this email.",
  "",
].join("\n");

// The link as it is written in HTML (its "&" escaped).
const HTML_URL = DOWNLOAD_URL.replaceAll("&", "&amp;");

// Flat, inline-styled, no images, no tracking pixel, no external resources.
export const HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><title>${SUBJECT}</title></head>
<body style="margin:0;padding:0;background:#ffffff;color:#111111;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="padding:32px 24px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:480px;">
<tr><td style="font-size:20px;font-weight:600;line-height:1.3;padding-bottom:12px;">Pill for Mac or Linux</td></tr>
<tr><td style="font-size:15px;line-height:1.5;padding-bottom:24px;">Free and open source. Works with your existing Claude, ChatGPT or Gemini account.</td></tr>
<tr><td style="padding-bottom:24px;"><a href="${HTML_URL}" style="display:inline-block;background:#111111;color:#ffffff;text-decoration:none;font-size:15px;font-weight:600;padding:12px 20px;border-radius:999px;">Download Pill</a></td></tr>
<tr><td style="font-size:13px;line-height:1.5;color:#555555;padding-bottom:16px;">Or open this link on your computer:<br><a href="${HTML_URL}" style="color:#111111;">${HTML_URL}</a></td></tr>
<tr><td style="font-size:12px;line-height:1.5;color:#777777;">If you didn't request this link, you can ignore this email.</td></tr>
</table>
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
      body: JSON.stringify({ from: fromAddress(env), to: [email], subject: SUBJECT, text: TEXT, html: HTML }),
      signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
    });
    await response.body?.cancel().catch(() => {});
    return response.ok;
  } catch {
    return false;
  }
}
