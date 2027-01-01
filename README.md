# pill.dev website

The public site for pill.dev and Pill Technologies OÜ (registry code 17658519), hosted on Cloudflare Pages.

- `public/` is the site (static HTML/CSS/JS). `public/assets/pill-dev-*.svg` and `pill-dev-mascot@*.png` are
  brand files kept at their public addresses; the pages inline their SVGs from `src/landing/brand/` instead.
- `src/landing/` is the site source: one
  home-page section per file in `pages/home/`, plus `pages/privacy.html`, `pages/support.html`, `pages/terms.html`,
  `pages/404.html`, the QuickBooks pages in `pages/integrations/quickbooks/` (a page inside a folder is that folder's
  `index.html`), the header and footer in `partials/`, `css/`, `js/`, `brand/` (inlined SVGs) and
  `static/` (favicons, icons, manifest, font, `og.png`, copied as they are; the manifest's `{{count}}` is filled in).
  `node ops/build-flagship.mjs` builds all of it into `public/`: every page, `public/assets/site.css`,
  `public/assets/site.js` and the static files (Node 18+, no dependencies); commit the output with the
  source. Every local address is root-relative (`/assets/...`), so `404.html` works on any path.
  `node ops/build-flagship.mjs --check` exits non-zero when any of that output is out of date, a page
  has an inline script, a relative or missing local address, or the analytics tag is not exactly once
  on the home, privacy, support, terms and integration pages and absent from `404.html` and the QuickBooks pages, which
  open around an OAuth sign-in. It also checks `public/_headers`:
  exactly one `Content-Security-Policy` line, under `/*`, no `! Content-Security-Policy` line on any
  path, no directive named twice (browsers enforce the first), and `object-src 'none'`,
  `base-uri 'none'`, `frame-ancestors 'none'` and `form-action 'self'`. It reads the file the way
  Cloudflare Pages does (each line trimmed; a line starting with `/` or `scheme://` opens a rule, any
  other line is a header of the rule above), and fails where the file reads differently from that:
  an indented path, an unindented header, a header before any path, a line over 2,000 characters
  with its indentation (Cloudflare drops it), more than 100 rules (Cloudflare drops the rest), or a
  character outside printable ASCII on any line that is not a comment.
- `/integrations/` and the page of each integration under it are made by `ops/integrations-pages.mjs`, which the build calls, from
  two templates (`pages/integrations/index.html` and `_detail.html`) and three files in `src/landing/data/`:
  - `integrations-manifest.json` and `integrations-icons.json` are written by
    `node ops/sync-integrations.mjs <pill checkout> [rev]` from the plugin manifests of `pill-tech/pill` at one commit. It names each
    field that may be public and copies no manifest; an icon is drawn again from the shapes it may hold. What the hub holds back
    (`HIDDEN_BUILT_IN_INTEGRATIONS`) is listed under `held` and gets no page. Never edit either file by hand. Re-sync after
    an integration is added, changed, offered or held back there; `--check <pill checkout>` says whether it is time.
  - `integrations-copy.json` is written by hand: labels, steps, where data goes, and three prompts for every integration, the
    held ones too (`grantStep` ends the steps of each one with a sign-in; `aboutOverrides` stands in for a manifest's `about`
    until upstream agrees; `setup.<slug>.go` names the place in Settings of one the app shows under another, as Dia is), so
    that one the hub starts to offer is published by the next sync and build. `node ops/sync-integrations.mjs --check`
    (no checkout needed) holds the three files to each other.

  The three QuickBooks pages and the QuickBooks part of `privacy.html` are written by hand and reviewed by Intuit: the build pins their words
  (`REVIEWED` in `ops/build-flagship.mjs`) and fails on any change. It also fails if anything it writes names a plugin id, a manifest
  field or a path on a machine, if two pages share a title or a description, or if a page is left that nothing makes.
- `/zh/` (Simplified Chinese) and `/zh-tw/` (Traditional) are one template, `src/landing/pages/zh/`, filled by `ops/locale-pages.mjs` from
  `src/landing/locales/zh-cn.json` and `zh-tw.json`, which hold every word. They load `css/zh.css` and `js/zh.js` alone, so a change to them never
  touches the English home page or its assets, and a change to that page's CSS never touches them. The first step is the device's own: the
  file for a Mac or a Linux computer; on a phone or a tablet its store, then a link to open on a computer. The App Store and Google Play are Apple's and
  Google's own badges, the same files as on the home page, and the build holds both pages to the same rules for them. The other Android stores go by
  their names, and the trademark notice in the footer stays in English. Short links land there through `LOCALIZED_LINKS` in `workers/site-analytics/src/inbound.ts`: deploy
  Pages first, then the Worker.

  Each page has two screens of the real app and two details of it, in both themes, and a share card. They are files in
  `src/landing/static/assets/`, at exactly these sizes, and the build stops if one is missing or the wrong size:

  | File | Pixels |
  | --- | --- |
  | `zh/s01-desktop-dark.webp`, `zh/s01-desktop-light.webp` | 2880 by 1800 |
  | `zh/s04-mobile-dark.webp`, `zh/s04-mobile-light.webp` | 780 by 1688 |
  | `zh-tw/s02-desktop-dark.webp`, `zh-tw/s02-desktop-light.webp` | 2880 by 1800 |
  | `zh-tw/s04-mobile-dark.webp`, `zh-tw/s04-mobile-light.webp` | 780 by 1688 |
  | `zh/s01-diff-*.webp`, `zh-tw/s02-diff-*.webp` (the review and its Diff) | 888 by 800 |
  | `zh/s01-diff-narrow-*.webp`, `zh-tw/s02-diff-narrow-*.webp` (the Diff alone, for a phone) | 668 by 324 |
  | `zh/s03-ask-*.webp`, `zh-tw/s03-ask-*.webp` (the request in the inbox) | 888 by 800 |
  | `zh/og.png`, `zh-tw/og.png` (the share card) | 1200 by 630 |

  To replace one, export it at that size and build (`cwebp -lossless -z 9 -metadata icc capture.png -o s01-desktop-dark.webp`), or take the capture kit's own WebP where it has one, then check that its
  words in the locale file (`desktopAlt`, `mobileAlt`, `diffAlt`, `askAlt`, `cardAlt`) still say what it shows. `-metadata icc` keeps the capture's
  colour profile: a Mac's screen is Display P3, and without its profile a browser draws the brand's red and the Diff's colours dull. A half-size copy named `s01-desktop-dark-1x.webp`
  (1440 by 900; 390 by 844 for the phone) is optional and is offered to small screens.

  A detail is one uncut piece of a 2880 by 1800 capture, kept without loss, never parts of it put together. Cut both themes of both pages again
  whenever the captures change (`cwebp -lossless -z 9 -metadata icc -crop x y width height capture.png -o out.webp`):

  | Detail | Capture | `-crop` |
  | --- | --- | --- |
  | `diff` | S-01, S-02 | `1792 344 888 800` |
  | `diff-narrow` | S-01, S-02 | `1814 750 668 324` |
  | `ask` | S-03 | `1452 104 888 800` |

  `sitemap.xml`, `llms.txt` and `ops/lastmod.json` name both pages, so merging them to `main` and deploying announces them. To hold them back,
  take their two lines out of `src/landing/llms.md` and set `STAGED` to `true` in `ops/locale-pages.mjs`.
- `/sandboxes/`, the sandbox field report, is made by `ops/sandboxes-page.mjs`, which the build calls, from
  `pages/sandboxes/index.html` (its words) and `pages/sandboxes/data/benchmarks.json` (every measured run, capability and
  price). The page names a value as `[BENCH:name]` or `[PRICE:name]`; medians, slowest runs and costs are worked out from the raw runs
  and the published rates. A name with no value, or a token left in anything that ships, fails the build. So new measurements are a
  change to the JSON alone, which is also served as it is at `/sandboxes/benchmarks.json`:
  - put each provider's runs under `plugins.results` (or say why there are none in `unmeasured`), and change `plugins.measured` and `plugins.origin` with
    them. Each has the size it `asked` for, the `size` it gave, where that was `read` from and the `terms` of the account. Every label counts the runs of its own figure; one with fewer wakes than cold starts says why in `wake_note`.
    What a reader needs beside the times goes in `plugins.caveat` and `plugins.notes`, and the tests hold those words to the trials. Set `plugins.uniform`
    to `true` when every sandbox was the same size. The list stays A to Z and says it is no ranking until `plugins.ranked` is `true` as well,
    which is a decision of its own and needs one size for all;
  - time them all on one day: the page gives one date for the nine.

  Its two films are in `src/landing/static/assets/sandboxes/`: for each `id` under `films`, the landscape cut (`id.mp4`), the upright one that a phone
  gets (`id-tall.mp4`) and a picture of each (`.webp`). They are the files of `pill-tech/marketing`, `campaigns/exp-10-sandboxes`
  (`anim2-failover-v2/final` and `anim1-race-v2/final`), and the tests hold them to their SHA-256. A picture is its film's first frame, so a press starts without a
  jump. The words beside a film describe what it shows, so change both together. `clock_s` is where the film's own clock stops. Pages keeps `/assets/` for an
  hour: give a new cut a new name. The share card (`src/landing/static/sandboxes/og.png`) is the campaign's Graphic A, `graphics/a-hero` in the same
  folder; its alternative text is in `ops/build-flagship.mjs`.

  Set `published` on the page in `ops/build-flagship.mjs` with the release that takes it live.

  Its stylesheet and script are files of their own, so a change to them moves no other page. The short links to it are
  `CAMPAIGN_DESTINATIONS` in `workers/site-analytics/src/inbound.ts`: deploy the site before the Worker, or they lead to a page that is not there yet.
- `ops/og/card.html` is the source of the share card (`src/landing/static/assets/og.png`, 1200 by 630).
  It is drawn once in a browser: serve the repository root, open `/ops/og/card.html` in a window
  1200 by 630 at a pixel ratio of 1, capture it as a PNG over `og.png` and rebuild. Redraw it when the
  home page's first heading or the line under it changes; the card's `alt` text is `OG.alt` in
  `ops/build-flagship.mjs`.
- `ops/og/stills.html` redraws the hero's still pictures (`mind-*.webp`, `tiny-*.webp`, `core-over-*.webp`) with the
  page's own renderer, `src/landing/js/field.js`, so each still is one frame of the live field. Serve the repository
  root, open `/ops/og/stills.html` in a browser with WebGL, save each picture over the file of its name in
  `src/landing/static/assets/`, then redraw the share card and rebuild. Redraw them when `field.js` changes what the
  field looks like.
- `workers/site-analytics/` is the first-party, cookieless analytics Worker on `pill.dev/a/*`,
  `pill.dev/dl/*`, `pill.dev/install.sh` and `pill.dev/install.ps1` (Workers Analytics Engine, deployed with
  wrangler, separate from Pages). A Pill release needs no change here: `src/releases.ts` reads the stable release
  from the `releases-pill-dev` bucket, so `/dl/mac`, the six `/dl/linux-<arch>-<format>` links, `/install.sh` and
  `/install.ps1` follow a publish within 60 seconds. It takes only a manifest that a release YubiKey signed and that
  has not expired (`src/signature.ts`), and only a script whose SHA-256 that manifest gives, so writing to the bucket
  is not enough to move a download. The addresses in `src/targets.ts` and `DL_MAC_URL` in `wrangler.toml` are the
  fallback for when there is no such release. `LIVE_PINS=1 npm test` checks both against what is being served.
  `/dl/ios` and `/dl/android` add the page the link was on (`STORE_SURFACES` in `src/targets.ts`, a fixed name such as
  `pill_dev_home`) to the store's address, so App Store Connect and Play Console count installs by page. Nothing about
  the visitor goes with it.
  When the release keys change, change `PINNED_ROOT` in `src/signature.ts` and deploy the Worker with the first release
  they sign: a release of another root is refused, and every link then uses the fallback.
  `public/assets/analytics.js` is its browser side, loaded on the landing, privacy, support, terms and integration pages (not `404.html` or the QuickBooks pages); `ops/build-flagship.mjs` stamps its `?v=` into each, and
  `--check` fails if one drifts.
- `workers/oauth-broker/` is `oauth.pill.dev`, the stateless OAuth broker for QuickBooks Online (Intuit). It
  holds Pill's Intuit client secret, adds it to a Hub's token, refresh and revocation requests, and sends
  Intuit's browser callback on to the device the browser runs on, and nowhere else (`src/return-url.ts`): a Hub
  there finishes the sign-in, and for any other Hub the person pastes the address into Pill. It stores and logs nothing, as `privacy.html` says and `test/config.test.ts` holds it to; keep the three in step. Its
  `wrangler.toml` lists the secrets and the DNS record it needs. Deployed with wrangler, separate from Pages.
- `src/landing/static/assets/pill-press-kit-v1.2.zip` is the press kit: logos, mascot, app icon, product shots and a fact sheet.
  `pill.dev/press-kit`, which the footer links to, is a 302 to the current one in `public/_redirects`. A new version gets a new
  file name and its own rule in `public/_headers`.
- `src/landing/static/assets/badge-app-store.svg` and `badge-google-play.svg` are Apple's and Google's own store badges, byte for byte as
  supplied, shown in the home page's two download rows and nowhere else. `BADGES` in `ops/build-flagship.mjs` says where each comes from and
  holds its hash; `--check` fails if a file, its link or its look is changed. The notice both companies ask for is in the footer.
- `ops/quickbooks-app-logo-100x100.png` is the app logo uploaded to the Intuit Developer portal (100 by 100,
  drawn from `src/landing/static/icon-512.png`). It is not served by the site.
- `public/_headers` sets the security headers (HSTS, CSP, X-Frame-Options, ...) and the
  `/assets/*` (1 h) and `/fonts/*` (1 year, immutable) cache headers. HTML gets the Pages default
  `public, max-age=0, must-revalidate`. It also removes the `Access-Control-Allow-Origin: *` Pages adds
  by default, and marks the `*.pages.dev` alias `noindex`. The CSP allows only same-origin scripts
  (`script-src 'self'`, no inline scripts) and inline styles (`style-src 'self' 'unsafe-inline'`; kept,
  though the pages have no `style=` attributes and set their styles through the CSSOM).
- `public/install.sh` and `public/install.ps1` are `pill/scripts/install.sh` and
  `pill/scripts/install.ps1` from `pill-tech/pill`, byte for byte, never edited here.
  `node ops/sync-installers.mjs <pill checkout> <rev>` copies both at one commit and writes
  `ops/installers.json` (commit, each file's SHA-256 and size); `--check` fails if a file is not
  those bytes, has no release keys block, or (`install.sh`) is cut short, or if `_headers` stops
  serving either as `text/plain; charset=utf-8`. They are the emergency fallback: the Worker on both
  addresses serves the scripts published with the stable release (`v<version>/install.sh` and `.ps1`
  in the `releases-pill-dev` bucket) when its signed manifest gives their SHA-256, and these
  otherwise. So no release needs a re-sync. Re-sync when the release keys change: a fallback with the old
  keys refuses every new release.
- `public/oauth/client.json` is Pill's OAuth Client ID Metadata Document (CIMD) for remote MCP
  servers, kept by hand (`build-flagship.mjs` does not generate it) and served as
  `application/json; charset=utf-8` through `public/_headers`; `ops/tests/cimd.test.mjs` holds it
  to the exact document. Edit `redirect_uris` additively: never drop `http://127.0.0.1:51180/`,
  the hub's loopback callback, which it matches exactly.
- Pages serves `public/404.html` with status 404 for unknown paths. A folder URL without its trailing
  slash (`/privacy`) gets a 308 to `/privacy/`.
- Cloudflare Pages project `pill-site` (`cf` profile `main`), production branch `main`,
  `https://pill-site.pages.dev`. Custom domains `pill.dev` and `www.pill.dev`.
- DNS (`cf --profile main`, zone `pill.dev`): proxied CNAMEs `pill.dev` and `www.pill.dev` -> `pill-site.pages.dev`.
  Redirect rule (`http_request_dynamic_redirect`): `www.pill.dev/*` -> `301 https://pill.dev/*`, path and
  query kept; `/.well-known/` is exempt so Pages domain validation works.
  A second rule there sends `pill.dev/discord` (any case, with or without the slash) to `302 https://discord.gg/pilldotdev`.
  It answers before Pages and the Worker, so it is not in `public/_redirects`, drops the query and counts nothing; the
  site's own links to it are counted as `download:discord`, `support:discord` and `footer:discord`. Pages link the
  address, never the invite (`--check` fails otherwise). When the server's invite changes, change this rule with it: the
  old invite stops working at once. Check with `curl -sI https://pill.dev/discord | grep -i location`.
  Zone settings: Always Use HTTPS on, Email Obfuscation off (so the contact address shows as text),
  Browser Cache TTL "respect existing headers" (so `_headers` cache values are what browsers get).

## Deploy

The Cloudflare account is never stored in the repo. Set it once in your shell, from the
dashboard's account Overview page (32 hex characters):

```
export PILL_SITE_CF_ACCOUNT=<cf-account-id>
```

`CLOUDFLARE_ACCOUNT_ID` works too, as a fallback when `PILL_SITE_CF_ACCOUNT` is unset, but
wrangler and other Cloudflare tools read it as well, so exporting it shell-wide points them at
this account.

`ops/deploy.zsh` refuses to upload without one (`set CLOUDFLARE_ACCOUNT_ID or PILL_SITE_CF_ACCOUNT`)
and refuses anything that is not exactly 32 lowercase hex characters. Dry runs need no account.

0. `node ops/build-flagship.mjs --check` must pass (rebuild with `node ops/build-flagship.mjs` and commit
   `public/` if not). `ops/deploy.zsh` runs it itself before every deploy, preview or dry run, and stops
   if it fails.
1. Preview first: `PILL_SITE_BRANCH=preview zsh -f ops/deploy.zsh`, then check
   `taste lint public/` and
   `taste inspect https://preview.pill-site.pages.dev/ --allow few-pictures,still-page,no-footage`.
2. Production: `zsh -f ops/deploy.zsh`. It refuses unless `public/` has no uncommitted or untracked
   changes and `HEAD` is on `main` (an older `main` commit is fine, for rollback). It then uploads
   `public/` as committed at that `HEAD`, read from git, not the files on disk, so ignored or
   otherwise hidden local changes never reach pill.dev. `PILL_SITE_FORCE=1` skips both and deploys
   the working tree as it is; previews always deploy the working tree.

`PILL_SITE_DRY_RUN=1` runs the same `--check`, checks `public/` and prints the manifest (and the
account it would use, or `null`) without uploading.
The deploy waits until Pages reports the deployment live and exits non-zero if a stage fails.

Auth comes from `cf --profile main` (sign in with `cf auth create main`). If `CLOUDFLARE_API_TOKEN` is
set it is used instead, whatever the profile. Surrounding whitespace (a trailing newline) is
stripped from either token; a token with whitespace, control or non-ASCII characters inside is
refused, and no error message ever shows the token.

`ops/pages-deploy.py` is the Direct Upload client (`--account ID`, default `$CLOUDFLARE_ACCOUNT_ID`;
only `--dry-run` runs without one): standard-library Python 3.9+, same API flow as
`wrangler pages deploy`, no wrangler or npm. `--git-rev REV` deploys the folder as committed at
`REV`, byte for byte from git; before it writes anything it refuses committed symlinks,
submodules, and paths that clash or differ only in case. It refuses symlinks, dotfiles (only the
top-level `.well-known/` folder and the non-dot entries inside it are allowed) and Pages Functions
files (`_worker.js`, `_routes.json`) in `public/`. Asset keys are BLAKE2b-128, not wrangler's
BLAKE3, so a wrangler deploy would re-upload every file once.
Tests: `python3 -I ops/tests/test_deploy.py` (no network; writes no bytecode),
`node --test ops/tests/csp.test.mjs` (the `_headers` CSP checks of `--check`, each run on a temporary
copy of the site; no network), `node --test ops/tests/installers.test.mjs` (the installer
checks of `--check`, the same way), `node --test ops/tests/integrations.test.mjs` (what the
integration sync lets through and what the build refuses, the same way) and `node --test ops/tests/cimd.test.mjs` (`public/oauth/client.json`
and its `_headers` rule; no network).

Rollback: Pages dashboard (Deployments, Rollback), or check out an earlier `main` commit and deploy.

## Contributing, CI and license

- `CONTRIBUTING.md`: local checks, commit conventions and the zero-telemetry invariant.
- `SECURITY.md`: how to report a vulnerability (`security@pill.dev`).
- `.github/workflows/ci.yml` runs the build check, the deploy, CSP, Worker and growth tests and the
  commit-identity guard on every push to `main` and every pull request.
- `scripts/verify-oss-hygiene.sh` checks that no internal hostnames, paths or IDs are tracked
  (`--all-history` checks every commit too).
- MIT licensed: see `LICENSE`. The license covers the code and site source, not the pill.dev name
  or its brand assets (including the logo, wordmark, mascot, and icon files in `src/landing/brand/`,
  `src/landing/static/{favicon*,apple-touch-icon.png,icon-*.png}`, `public/assets/pill-dev-*`, the press kit,
  `ops/growth-dashboard/static/img/`, `ops/growth-dashboard/static/favicon.svg`, and `og.png`). The
  bundled fonts keep their own SIL Open Font License 1.1 (the `OFL-*.txt` files beside them).
