// POST /a/send-link: email the download link to the address a phone visitor typed, via
// Resend. The address is used for that one send and for a salted, truncated hash the
// rate limiter keys on; it is never written to Analytics Engine, logged or answered.

import { httpsUrl } from "./targets.ts";

export const MAX_EMAIL_BODY = 1024;
export const DOWNLOAD_URL = "https://pill.dev/#download";
export const DEFAULT_FROM = "Pill <noreply@pill.dev>";
export const DEFAULT_RESEND_API_URL = "https://api.resend.com/emails";
export const RESEND_TIMEOUT_MS = 8000;
export const SUBJECT = "Your Pill download link";

export interface EmailEnv {
  /** Secret (wrangler secret put RESEND_API_KEY). Unset: /a/send-link answers 503. */
  RESEND_API_KEY?: string;
  /** The From header, e.g. "Pill <noreply@pill.dev>" (a domain verified in Resend). */
  RESEND_FROM?: string;
  /** Resend's endpoint, https only; for tests. Unset or invalid: api.resend.com. */
  RESEND_API_URL?: string;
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

/** 24 hex characters of SHA-256(salt + lowercased address): the per-recipient limiter key. */
export async function recipientKey(email: string, salt: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(salt + email.toLowerCase())));
  let hex = "";
  for (const byte of digest) hex += byte.toString(16).padStart(2, "0");
  return hex.slice(0, 24);
}

/** RESEND_FROM with CR/LF removed, or the default when that leaves nothing. */
export function fromAddress(env: EmailEnv): string {
  const from = (env.RESEND_FROM ?? "").replace(/[\r\n]+/g, "").trim();
  return from || DEFAULT_FROM;
}

export const TEXT = [
  "Here's your link to Pill 1.0 for Mac or Linux:",
  "",
  DOWNLOAD_URL,
  "",
  "Pill is free and open source, and works with your existing Claude, ChatGPT or Gemini account.",
  "",
  "If you didn't request this link, you can ignore this email.",
  "",
].join("\n");

// Flat, inline-styled, no images, no tracking pixel, no external resources.
export const HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><title>${SUBJECT}</title></head>
<body style="margin:0;padding:0;background:#ffffff;color:#111111;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="padding:32px 24px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:480px;">
<tr><td style="font-size:20px;font-weight:600;line-height:1.3;padding-bottom:12px;">Pill 1.0 for Mac or Linux</td></tr>
<tr><td style="font-size:15px;line-height:1.5;padding-bottom:24px;">Free and open source. Works with your existing Claude, ChatGPT or Gemini account.</td></tr>
<tr><td style="padding-bottom:24px;"><a href="${DOWNLOAD_URL}" style="display:inline-block;background:#111111;color:#ffffff;text-decoration:none;font-size:15px;font-weight:600;padding:12px 20px;border-radius:999px;">Download Pill</a></td></tr>
<tr><td style="font-size:13px;line-height:1.5;color:#555555;padding-bottom:16px;">Or open this link on your computer:<br><a href="${DOWNLOAD_URL}" style="color:#111111;">${DOWNLOAD_URL}</a></td></tr>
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
export async function deliver(env: EmailEnv, email: string, fetchImpl: Fetch = (i, init) => fetch(i, init)): Promise<boolean> {
  const key = env.RESEND_API_KEY?.trim();
  if (!key) return false;
  const url = httpsUrl(env.RESEND_API_URL) ?? DEFAULT_RESEND_API_URL;
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: fromAddress(env), to: [email], subject: SUBJECT, text: TEXT, html: HTML }),
      signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
    });
    await response.body?.cancel().catch(() => {});
    return response.ok;
  } catch {
    return false;
  }
}
