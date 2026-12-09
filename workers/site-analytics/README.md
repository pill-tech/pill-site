# pill.dev site analytics (Cloudflare Worker + Workers Analytics Engine)

First-party, cookieless, aggregate analytics for pill.dev. A Worker on three routes in front of
the static Cloudflare Pages site (`pill-site`), which stays static: no `_worker.js`, no
`_routes.json`, no Pages Functions. It writes one row per event to the Workers Analytics Engine
dataset `pill_site_analytics`.

| Route | What |
| --- | --- |
| `POST pill.dev/a/e` | one event from `public/assets/analytics.js`; `204`, `no-store` |
| `GET pill.dev/dl/<target>` | counts a `download`, `302` to the target (`src/targets.ts`) |
| `GET pill.dev/install.sh` | the Pages file, status, headers and bytes untouched; a `200` GET counts an `install_sh` |

| File | What |
| --- | --- |
| `src/index.ts` | the entrypoint: the default handler only (workerd reads every named export as an entrypoint) |
| `src/worker.ts` | routing, same-origin check, 4 KiB body cap, validation, `/dl/*`, `/install.sh` |
| `src/schema.ts` | the locked row (column order) and the field sanitizers |
| `src/client.ts` | OS, browser family, bot filters, the daily session hash |
| `src/targets.ts` | `/dl/<target>` destinations and their env overrides |
| `../../public/assets/analytics.js` | the browser side (tested here: `test/analytics-js.test.ts`) |

## Privacy

- No cookies, no `localStorage`, no fingerprinting, no third-party scripts. First-touch referrer
  and `utm_*` live in the tab's `sessionStorage` (`pill_attr`) only.
- No raw IP and no full user agent is stored. `session_hash` is the first 16 hex characters of
  `HMAC-SHA256(ANALYTICS_SALT, "YYYY-MM-DD|ip|family:os")` (UTC day, so it rotates at midnight UTC).
  Without the secret salt, a guessed IP cannot be tested against it. With no salt set, it is `"none"`.
- Copies send a fixed label (`install_sh`, `brew`, `pill_cli`, `code_snippet`, `text`), never the copied text.
- `[observability]` and its logs are off in `wrangler.toml`: Cloudflare keeps no invocation logs
  (URLs) for this Worker. The code logs nothing.
- `download` and `install_sh` are written only by the Worker; `/a/e` refuses them from pages.

## The row (`pill_site_analytics`)

Growth S4's SQL reads these by position. Never reorder; only append.

| Column | Field | Values |
| --- | --- | --- |
| `index1` | event | `pageview`, `click`, `copy`, `scroll`, `engaged`, `outbound`, `demo`, `download`, `install_sh` |
| `blob1` | event | as `index1` |
| `blob2` | path | pathname, no query or hash, ≤ 128. For `download`: the pill.dev page the click came from (same-origin `Referer`), else `/dl/<target>` |
| `blob3` | target | CTA (`dl2:mac`), `data-track` name, demo control, copy label, outbound `host/a/b`, download target, or for `install_sh` the client family (`curl`, `wget`, `chrome`, ...); lowercase, ≤ 96 |
| `blob4` | referrer_host | external host, lowercase, no `www.`; empty when none or ours |
| `blob5` | utm_source | lowercase, ≤ 64. Landing `?ref=` or `?src=` fill it when `utm_source` is absent |
| `blob6` | utm_medium | lowercase, ≤ 64 |
| `blob7` | utm_campaign | lowercase, ≤ 64 |
| `blob8` | country | `request.cf.country`, else `XX` |
| `blob9` | os | `mac`, `linux`, `windows`, `ios`, `android`, `other` |
| `blob10` | theme | `dark`, `light`, `unknown` |
| `blob11` | viewport_bucket | `phone` (< 640 px), `tablet` (< 1024), `desktop`, `unknown` |
| `blob12` | session_hash | 16 hex, or `none` |
| `double1` | value | `1`; `25`/`50`/`75`/`100` for `scroll` |
| `double2` | engaged_ms | `0..3600000` for `engaged`, else `0` |

## What the page sends

`analytics.js` is loaded with `defer` from `/assets/` (CSP `script-src 'self'`) on `/`, `/privacy/`
and `/terms/`. It does nothing over `http:`, on `localhost` or `file://` unless
`window.__PILL_ANALYTICS_DEBUG__` is set (then it also logs each event to the console).

- `pageview` on load.
- `scroll` at 25, 50, 75 and 100 % (each once per load).
- `engaged`: each visible stretch of ≥ 1 s, sent on `visibilitychange` to hidden or `pagehide`.
- `click`: download CTAs (`#dl`, `#dl2`, `#dl3`, `a[href^="/dl/"]`, target `<id>:<mac|linux|get|…>`)
  and `[data-track]` elements.
- `demo`: `#pause`, `#reset`, `#jump`, `#g-rel`, `#g-post`, `[data-demo-track]`.
- `outbound`: off-site links (`github.com/pill-tech/pill`, `x.com/pilldotdev`, `mailto`).
- `copy`: `[data-track-copy="label"]`, `[data-copy]`, or any copy on the page, as a label.
- Clicking a same-origin `/dl/*` link appends the tab's first-touch `ref` and `utm_*`, so the
  Worker's `download` row carries the whole funnel.

Each event is one `navigator.sendBeacon('/a/e')` (`text/plain`, so no preflight), with a
`fetch(..., {keepalive: true})` fallback.

## /a/e rules

- Same origin only: `Origin` must be `https://pill.dev`, `https://pill-site.pages.dev` or a
  `https://<preview>.pill-site.pages.dev`, or the Worker's own origin (for `wrangler dev`). Without
  `Origin`, only `Sec-Fetch-Site: same-origin` passes. Otherwise `403`.
- Body ≤ 4 KiB (`413`), a JSON object with an allowed event (`400`).
- Bots get `204` and nothing is written: Bot Management score below 30 (when present), a verified
  bot, a crawler, headless or scripted user agent, or none.

`/install.sh` drops only crawlers and verified bots: `curl -fsSL https://pill.dev/install.sh | bash`
is the real install, so curl, wget and low bot scores count.

## Configuration

| Name | Kind | What |
| --- | --- | --- |
| `SITE_ANALYTICS` | Analytics Engine binding | dataset `pill_site_analytics`; optional, nothing is written without it |
| `ANALYTICS_SALT` | secret | `wrangler secret put ANALYTICS_SALT` (32+ random bytes); required in production |
| `DL_MAC_URL`, `DL_LINUX_URL`, `DL_IOS_URL`, `DL_ANDROID_URL` | vars | https overrides for `/dl/*` (a direct `.dmg`, a store page); anything else is ignored |
| `INSTALL_SH_ORIGIN` | var | where `/install.sh` is fetched; unset: the request itself, which reaches Pages |

## Develop

Node ≥ 22.18. Run installs and tests on CI or a sandbox, not on a laptop.

```sh
npm ci
npm run typecheck
npm test                                    # node --test, no network
npx wrangler deploy --dry-run --outdir dist # bundles, deploys nothing
```

## Deploying

Needs the owner's yes. Then, with `cf --profile main` credentials:

1. `npx wrangler secret put ANALYTICS_SALT` (once).
2. `npx wrangler deploy`: creates the Worker and the `pill.dev/a/*`, `pill.dev/dl/*` and
   `pill.dev/install.sh` routes. The dataset is created on first write.
3. Deploy the site (`ops/deploy.zsh`) so pages load `/assets/analytics.js`.
4. Check: `curl -sI https://pill.dev/dl/mac` → `302`; `curl -fsSL https://pill.dev/install.sh | shasum -a 256`
   matches the committed file; a page load sends `POST /a/e` → `204`.

Rollback: `npx wrangler delete` (or remove the routes). pill.dev keeps working as plain Pages:
`analytics.js` beacons then get Pages' 404 or 405, which the script ignores.
