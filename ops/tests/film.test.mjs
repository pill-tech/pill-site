// The hero film: the markup film.js relies on, and ops/build-flagship.mjs's guards around it: Cloudflare Pages'
// 25 MiB per-file limit, the poster being a file that exists, and public/_redirects only pointing at files that are served.
// Standard library only. Run: node --test ops/tests/film.test.mjs

import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {cpSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const home = readFileSync(join(root, 'public', 'index.html'), 'utf8');
const hero = readFileSync(join(root, 'src', 'landing', 'pages', 'home', '01-hero.html'), 'utf8');
const js = readFileSync(join(root, 'src', 'landing', 'js', 'film.js'), 'utf8');
const css = readFileSync(join(root, 'src', 'landing', 'css', 'film.css'), 'utf8');

/** A copy of the site (no workers but the one file the build reads, no .git), changed by `edit(dir)`, checked with --check. */
function check(edit) {
  const dir = mkdtempSync(join(tmpdir(), 'pill-film-'));
  try {
    for (const part of ['src', 'public', 'ops', 'workers/site-analytics/wrangler.toml']) cpSync(join(root, part), join(dir, part), {recursive: true});
    edit(dir);
    const run = spawnSync(process.execPath, [join(dir, 'ops', 'build-flagship.mjs'), '--check'], {encoding: 'utf8'});
    return {status: run.status, out: run.stdout + run.stderr};
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
}

test('the film is one permanent <video>, fetched only when opened, with the versioned files', () => {
  const dialog = home.match(/<dialog class="film" id="film"[\s\S]*?<\/dialog>/)[0];
  assert.doesNotMatch(dialog, /<template/);
  const video = dialog.match(/<video\b[^>]*>/)[0];
  for (const a of ['id="film-video"', 'src="/assets/you-say-yes-v2.mp4"', 'data-poster="/assets/you-say-yes-v2.jpg"', 'width="1920"', 'height="1080"',
    ' controls', ' playsinline', ' webkit-playsinline', 'preload="none"']) assert.ok(video.includes(a), `<video> lacks ${a}`);
  // No poster up front: a visit that never opens the film fetches none of it. film.js sets it from data-poster on intent.
  assert.doesNotMatch(video, /(?<!data-)poster=/);
  assert.match(dialog, /<track kind="subtitles" src="\/assets\/you-say-yes\.vtt" srclang="en" label="English">/);
  assert.match(home, /<a class="try" href="\/assets\/you-say-yes-v2\.mp4" data-film data-track="cta:film-open" aria-haspopup="dialog">/);
  assert.doesNotMatch(home, /you-say-yes\.mp4|you-say-yes-poster/);
});

test('the recovery line is hidden by default, with a live status, a hidden retry and the file itself', () => {
  const help = hero.match(/<div class="film-help" data-film-fallback hidden>([\s\S]*?)<\/div>/);
  assert.ok(help, 'no hidden [data-film-fallback]');
  assert.match(help[1], /<p data-film-status role="status" aria-live="polite"><\/p>/);
  assert.match(help[1], /<button class="film-retry" type="button" data-film-retry hidden>Try again<\/button>/);
  assert.match(help[1], /<a class="link" href="\/assets\/you-say-yes-v2\.mp4" data-film-direct data-track="cta:film-direct">Open video directly<\/a>/);
});

test('film.js keeps the player: no clone, no emptied src, load() only on retry or after an error', () => {
  assert.doesNotMatch(js, /cloneNode|<template|removeAttribute\('src'\)|video\.src\s*=/);
  const loads = [...js.matchAll(/video\.load\(\)/g)].length;
  assert.equal(loads, 2);
  // Retry: keeps the place, keeps the focus in the room (on the player), then loads again and plays.
  assert.match(js, /retry\.addEventListener\('click',\(\)=>\{if\(video\.currentTime>0\)at=video\.currentTime;attempt\+\+;video\.focus\(\{preventScroll:true\}\);quiet\(\);video\.load\(\);start\(\)\}\)/);
  assert.match(js, /if\(video\.error\)video\.load\(\);/);
  // The room opens and the film is asked to play in the click itself, and a room that will not open leaves the link alone.
  assert.match(js, /try\{room\.showModal\(\)\}catch\(err\)\{return false\}/);
  assert.match(js, /if\(open\(\)\)e\.preventDefault\(\);/);
  assert.match(js, /NotAllowedError/);
  assert.match(js, /Tap Play on the video to start\./);
  // The poster comes from data-poster, on intent or at the latest on the press.
  assert.match(js, /const warm=\(\)=>\{if\(warmed\)return;warmed=true;const p=video\.dataset\.poster;if\(p\)video\.poster=p\};/);
  assert.match(js, /if\(room\.open\)return true;\s*warm\(\);/);
  // A close timer from an earlier session never closes a new one.
  assert.match(js, /setTimeout\(\(\)=>\{if\(leaving\)room\.close\(\)\},250\)/);
});

test('leaving for the download: this machine\'s file takes the focus, or the heading where there is none', () => {
  assert.match(hero, /<a class="film-go" href="#download" data-film-go data-track="cta:film-end-download" hidden>/);
  assert.match(hero, /<a class="link" href="#download" data-film-go data-track="cta:film-bar-download">/);
  assert.match(js, /const mine=\$\('\.os\.dose',to\),next=mine&&mine\.offsetParent!==null\?mine:\$\('h2',to\);/);
  assert.match(home, /<h2 id="get" tabindex="-1">Download/);
});

test('the film tells analytics.js that it played and that it ended, once per opening each', () => {
  assert.match(js, /if\(!room\.open\|\|told\[what\]\)return;told\[what\]=true/);
  assert.match(js, /detail:\{event:'demo',target:'film:'\+what\}/);
  assert.match(js, /go=null;told=\{\};quiet\(\);/);
});

test('film.css never transforms, fades or filters the <video> or anything around it', () => {
  // Every rule (inside @media too) whose subject is .film, .film-in, .film-frame or video. The room's ::backdrop
  // and the captions' ::cue are not layers of the picture, so they may.
  const box = /(?:\.film|\.film-in|\.film-frame)(?![\w-])|(?:^|[\s>+~(])video(?![\w-])/;
  const checked = [];
  for (const [, sel, body] of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    for (const one of sel.split(',').map(x => x.trim()).filter(Boolean)) {
      if (one.startsWith('@') || one.includes('::')) continue;
      const subject = one.split(/\s*[\s>+~]\s*(?![^(]*\))/).pop();
      if (!box.test(' ' + subject.replace(/:has\([^)]*\)/g, ''))) continue;
      checked.push(one);
      assert.doesNotMatch(body, /(?:^|[;{\s])(?:transform|opacity|filter|will-change)\s*:/, `${one} { ${body} }`);
    }
  }
  for (const want of ['.film', '.film[open]', '.film-in', '.film-frame', '.film video']) assert.ok(checked.includes(want), `not checked: ${want}`);
});

test('build-flagship --check passes on the shipped site', () => {
  const {status, out} = check(() => {});
  assert.equal(status, 0, out);
});

test('a file of 25 MiB fails the build: Cloudflare Pages would refuse it', () => {
  const {status, out} = check(dir => {
    const f = join(dir, 'public', 'assets', 'huge.mp4');
    writeFileSync(f, '');
    truncateSync(f, 25 * 1024 * 1024);
  });
  assert.notEqual(status, 0);
  assert.match(out, /public\/assets\/huge\.mp4: 25\.0 MiB, at or over Cloudflare Pages' 25 MiB per-file limit/);
});

test('_redirects: a target that does not exist, a source still served, or a broken rule fails the build', () => {
  for (const [rules, want] of [
    ['/assets/you-say-yes.mp4 /assets/missing.mp4 301\n', /_redirects: line 1: \/assets\/missing\.mp4 does not exist/],
    ['/assets/you-say-yes.vtt /assets/you-say-yes-v2.mp4 301\n', /_redirects: line 1: \/assets\/you-say-yes\.vtt still exists: delete the retired file/],
    ['/assets/you-say-yes.mp4\n', /_redirects: line 1 is not "from to \[code\]"/],
    ['/assets/you-say-yes.mp4 /assets/you-say-yes-v2.mp4 418\n', /_redirects: line 1 is not "from to \[code\]"/],
  ]) {
    const {status, out} = check(dir => writeFileSync(join(dir, 'public', '_redirects'), rules));
    assert.notEqual(status, 0, rules);
    assert.match(out, want);
  }
});

test('_redirects: the retired film and poster go to the current ones; 303 and a target with ? or # pass', () => {
  const shipped = readFileSync(join(root, 'public', '_redirects'), 'utf8');
  assert.match(shipped, /^\/assets\/you-say-yes\.mp4 \/assets\/you-say-yes-v2\.mp4 301$/m);
  assert.match(shipped, /^\/assets\/you-say-yes-poster\.webp \/assets\/you-say-yes-v2\.jpg 301$/m);
  const {status, out} = check(dir => writeFileSync(join(dir, 'public', '_redirects'),
    shipped + '/old-a /assets/you-say-yes-v2.mp4?t=1 303\n/old-b /assets/you-say-yes-v2.jpg#x 302\n'));
  assert.equal(status, 0, out);
});

test('a data-poster that does not exist fails the build', () => {
  const {status, out} = check(dir => {
    const f = join(dir, 'src', 'landing', 'pages', 'home', '01-hero.html');
    writeFileSync(f, readFileSync(f, 'utf8').replace('data-poster="/assets/you-say-yes-v2.jpg"', 'data-poster="/assets/gone.jpg"'));
  });
  assert.notEqual(status, 0);
  assert.match(out, /index\.html: \/assets\/gone\.jpg does not exist/);
});
