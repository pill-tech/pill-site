// Fills announcement.html and announcement.txt:
//   node --experimental-strip-types templates/fill.ts values.json out/
// Every slot but {{{RESEND_UNSUBSCRIBE_URL}}} (Resend's, filled per recipient) needs a value.

import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const RESEND_SLOTS: ReadonlySet<string> = new Set(["RESEND_UNSUBSCRIBE_URL"]);

const SLOT = /\{\{\{([A-Z0-9_]+)\}\}\}/g;
const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };

/** The slots of a template that need a value, sorted. */
export const slots = (template: string): string[] =>
  [...new Set([...template.matchAll(SLOT)].map((m) => m[1] ?? ""))].filter((s) => !RESEND_SLOTS.has(s)).sort();

/** The template with its slots filled; `html` escapes the values. Throws on a missing or non-https value. */
export function fill(template: string, values: Record<string, string>, html: boolean): string {
  return template.replace(SLOT, (whole, slot: string) => {
    if (RESEND_SLOTS.has(slot)) return whole;
    const value = values[slot]?.trim();
    if (!value) throw new Error(`${slot} has no value`);
    if (/[\r\n]|\{\{/.test(value)) throw new Error(`${slot} must be one line without {{`);
    if (slot.endsWith("_URL") && !/^https:\/\/\S+$/.test(value)) throw new Error(`${slot} must be an https URL`);
    return html ? value.replace(/[&<>"]/g, (c) => ESCAPES[c] ?? c) : value;
  });
}

if (process.argv[1] && realpathSync(process.argv[1]) === import.meta.filename) {
  const [valuesPath, out] = process.argv.slice(2);
  if (!valuesPath || !out) {
    console.error("usage: node --experimental-strip-types templates/fill.ts values.json out/");
    process.exit(2);
  }
  const values = JSON.parse(readFileSync(valuesPath, "utf8")) as Record<string, string>;
  const known = new Set<string>();
  const filled = ["announcement.html", "announcement.txt"].map((name) => {
    const template = readFileSync(join(import.meta.dirname, name), "utf8");
    for (const slot of slots(template)) known.add(slot);
    return [name, fill(template, values, name.endsWith(".html"))] as const;
  });
  const unknown = Object.keys(values).filter((k) => !known.has(k));
  if (unknown.length) throw new Error(`no such slot: ${unknown.join(", ")}`);
  mkdirSync(out, { recursive: true });
  for (const [name, body] of filled) writeFileSync(join(out, name), body);
}
