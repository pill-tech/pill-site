// templates/announcement.{html,txt}: the slots, what the email loads and links to, and fill().

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { HTML } from "../src/email.ts";
import { fill, slots } from "../templates/fill.ts";

const read = (name: string): string => readFileSync(new URL(`../templates/${name}`, import.meta.url), "utf8");
const html = read("announcement.html");
const text = read("announcement.txt");
const sample = JSON.parse(read("announcement.sample.json")) as Record<string, string>;
const UNSUBSCRIBE = "{{{RESEND_UNSUBSCRIBE_URL}}}";

test("the slots: the text has every slot of the HTML but the preheader, the sample fills them all", () => {
  assert.deepEqual(slots(html), Object.keys(sample).sort());
  assert.deepEqual(slots(text), slots(html).filter((s) => s !== "PREHEADER"));
  for (const s of [html, text]) {
    assert.equal(s.split(UNSUBSCRIBE).length, 2);
    assert.equal(s.match(/\{\{/g)?.length, s.match(/\{\{\{[A-Z0-9_]+\}\}\}/g)?.length, "a malformed slot");
    assert.ok(s.includes("Pill Technologies OÜ, registry code 17658519"));
    assert.ok(s.includes("Ahtri tn 12, 15551 Tallinn, Estonia"));
  }
});

test("the HTML: one static first-party picture, no tracking, the download email's shell", () => {
  assert.ok(!/<script|<link|<iframe|url\(|@import|@font-face|srcset|background=/i.test(html));
  assert.deepEqual([...html.matchAll(/src="([^"]*)"/g)].map((m) => m[1]), ["https://pill.dev/assets/email-banner.png"]);
  assert.equal(html.match(/<img/g)?.length, 1);
  const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(hrefs, ["{{{CTA_URL}}}", "{{{CTA_URL}}}", UNSUBSCRIBE]);
  // The same <style> blocks, less the panel only the download email has.
  const styles = (s: string): string[] =>
    [...s.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => (m[1] ?? "").replace(/,(?:\[data-ogsb\] )?\.panel/g, ""));
  assert.equal(styles(html).length, 6);
  assert.match(html, /<p class="company" [^>]*>Pill Technologies OÜ/);
  assert.deepEqual(styles(html), styles(HTML));
});

test("fill: escapes the HTML, leaves Resend's slot, refuses a missing or unsafe value", () => {
  const values = { ...sample, HEADLINE: 'Faster <b> & "calmer"' };
  const filled = fill(html, values, true);
  assert.ok(filled.includes("Faster &lt;b&gt; &amp; &quot;calmer&quot;</h1>"));
  assert.ok(filled.includes("utm_source=email&amp;utm_medium=announcement"));
  assert.deepEqual(filled.match(/\{\{\{\w+\}\}\}/g), [UNSUBSCRIBE]);
  const plain = fill(text, values, false);
  assert.ok(plain.startsWith('Faster <b> & "calmer"\n'));
  assert.ok(plain.includes(`\n${sample.CTA_URL}\n`));
  assert.throws(() => fill(html, { ...sample, INTRO: " " }, true), /INTRO has no value/);
  assert.throws(() => fill(html, { ...sample, INTRO: "a\nb" }, true), /INTRO must be one line/);
  assert.throws(() => fill(html, { ...sample, CTA_URL: "javascript:alert(1)" }, true), /CTA_URL must be an https URL/);
});
