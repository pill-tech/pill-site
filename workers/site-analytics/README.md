# pill.dev site analytics (Cloudflare Worker + Workers Analytics Engine)

First-party, cookieless, aggregate analytics for pill.dev. A Worker on a few routes in front of
the static Cloudflare Pages site (`pill-site`), which stays static: no `_worker.js`, no
`_routes.json`, no Pages Functions. It writes one row per event to the Workers Analytics Engine
dataset `pill_site_analytics`.

| Route | What |
| --- | --- |
| `POST pill.dev/a/e` | one event from `public/assets/analytics.js`; `204`, `no-store` |
| `GET pill.dev/dl/<target>` | counts a `download` (or `outbound`), `302` to the target (`src/targets.ts`) |
| `GET pill.dev/install.sh` | the Pages file, status, headers and bytes untouched (HSTS and `nosniff` set only if the origin omits them or sends different values); a `200` GET counts an `install_sh` |
| `POST pill.dev/a/send-link` | emails the download link via Resend (`src/email.ts`); `200 {"ok":true}`, counts an `email_link` |
| `GET pill.dev/x`, `pill.dev/github` (`/<slug>/<campaign>`) | inbound short links (`src/inbound.ts`): count an `inbound`, `302` to pill.dev with `utm_*` |
| anything else on `pill.dev/x*` / `pill.dev/github*` (`/xml`, `/x/a/b`) | passed through to Pages untouched (its page, or its own 404) |

Every answer the Worker writes itself (`/a/*`, `/dl/*`, the inbound `302`s, `405`s, `404`s, the
`/install.sh` `502`) carries `Cache-Control: no-store`, `X-Content-Type-Options: nosniff` and
`Strict-Transport-Security: max-age=31536000; includeSubDomains` (`NO_STORE`), the last as
defense in depth beside the zone's HSTS.

| File | What |
| --- | --- |
| `src/index.ts` | the entrypoint: the default handler only (workerd reads every named export as an entrypoint) |
| `src/worker.ts` | routing, same-origin check, 4 KiB body cap, validation, `/dl/*`, `/install.sh` |
| `src/schema.ts` | the locked row (column order) and the field sanitizers |
| `src/client.ts` | OS, browser family, bot filters, the daily session hash |
| `src/targets.ts` | `/dl/<target>` destinations, their env overrides, and which count as downloads |
| `src/email.ts` | `/a/send-link`: address validation and normalization, the message, the keyed limiter keys, the Resend call |
| `src/quota.ts` | `EmailQuota`, the SQLite Durable Object holding `/a/send-link`'s daily caps |
| `src/inbound.ts` | the inbound short-link registry (`INBOUND_LINKS`) and `resolveInbound()` |
| `../../public/assets/analytics.js` | the browser side (tested here: `test/analytics-js.test.ts`) |

## Privacy

- No cookies, no `localStorage`, no fingerprinting, no third-party scripts. The referrer and
  `utm_*` live in the tab's `sessionStorage` (`pill_attr`) only: a load tagged with `utm_source`,
  `ref` or `src` starts that record afresh (so a stale `ref`, `utm_medium` or `utm_campaign` is
  dropped), and an untagged load keeps what the tab already has.
- No raw IP and no full user agent is stored. `session_hash` is the first 16 hex characters of
  `HMAC-SHA256(ANALYTICS_SALT, "YYYY-MM-DD|address|family:os")` (UTC day, so it rotates at midnight
  UTC), where `address` is the IPv4 address or the IPv6 /64. Without the secret salt, a guessed IP
  cannot be tested against it. The salt is trimmed and must be 32+ characters; otherwise the hash
  is `"none"` (fail closed). The salt is long-lived and only the date rotates, so whoever holds it
  could recompute a known IP's values: it lives only in the Worker's secrets, and the privacy page
  says exactly that. The imported key is cached per isolate and salt.
- Copies send a fixed label (`install_sh`, `brew`, `pill_cli`, `code_snippet`, `text`), never the copied text.
- `[observability]` and its logs are off in `wrangler.toml`: Cloudflare keeps no invocation logs
  (URLs) for this Worker. The code logs nothing.
- `download`, `install_sh`, `inbound` and `email_link` are written only by the Worker; `/a/e`
  refuses them from pages.
- `/a/send-link` uses the address for the one Resend call and for the per-recipient key: 24 hex
  characters of `HMAC-SHA256(ANALYTICS_SALT, "send-link-rcpt|" + normalized address)`, where
  normalized means lowercased, a `+tag` dropped from the local part, and for `gmail.com` /
  `googlemail.com` the dots dropped and the domain folded to `gmail.com` (so aliases of one inbox
  share its limits). The client key is `HMAC-SHA256(ANALYTICS_SALT, "send-link-ip|" + IPv4 or IPv6 /64)`,
  24 hex. Without a usable salt nothing is hashed and nothing is sent (`503`); there is no
  fallback salt. Cloudflare's rate limiter keeps the recipient key for its 60-second window, and
  `EmailQuota` keeps both keys with a count until the end of that day (UTC), cleared by a
  UTC-midnight Durable Object alarm. Resend keeps its own record of the email for 30 days. The address,
  or its domain, is never written to Analytics Engine, logged, or echoed back; Resend's error
  bodies are never passed on.

## The row (`pill_site_analytics`)

The growth collector (`ops/growth/`) reads these by position. Never reorder; only append.

| Column | Field | Values |
| --- | --- | --- |
| `index1` | event | `pageview`, `click`, `copy`, `scroll`, `engaged`, `outbound`, `demo`, `download`, `install_sh`, `inbound`, `email_link` |
| `blob1` | event | as `index1` |
| `blob2` | path | pathname, no query or hash, ≤ 128. For `download`: the pill.dev page the click came from (same-origin `Referer`), else `/dl/<target>` |
| `blob3` | target | CTA (`dl2:mac`), `data-track` name, demo control, copy label, outbound `host/a/b`, `/dl/*` target, for `install_sh` the client family (`curl`, `wget`, `chrome`, ...), for `inbound` the link's slug (`x`, `github`), for `email_link` the form (`hero`, `download`, `unknown`); lowercase, ≤ 96 |
| `blob4` | referrer_host | external host, lowercase, no `www.`; empty when none, ours, or a bare IP address |
| `blob5` | utm_source | lowercase, ≤ 64. Landing `?ref=` or `?src=` fill it when `utm_source` is absent; on `/dl/*`, `?src=`, then a `?ref=` that is no hostname (`?ref=twitter`) |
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
and `/terms/`, all with the same content-hash `?v=` (stamped and checked by `ops/build-flagship.mjs`). It does nothing over `http:`, on `localhost` or `file://` unless
`window.__PILL_ANALYTICS_DEBUG__` is set (then it also logs each event to the console).

- `pageview` on load; a prerendered page waits for `prerenderingchange`.
- `scroll` at 25, 50, 75 and 100 % (each once per load).
- `engaged`: each visible stretch of ≥ 1 s, sent on `visibilitychange` to hidden or `pagehide`
  (the Worker drops an `engaged` with no time).
- `click`: download CTAs (`#dl`, `#dl2`, `#dl3`, `a[href^="/dl/"]`, target `<id>:<mac|linux|get|…>`)
  and `[data-track]` elements. A `<summary data-track>` counts when its answer opens, not when it closes.
- `demo`: `#pause`, `#reset`, `#jump`, `#g-rel`, `#g-post`, `[data-demo-track]`; and a `change` on a
  `[data-demo-change="name"]` control as `name:<value>`, once per new value (the dial: `dial:0`..`dial:5`).

Names on the landing page (`src/landing/`): `cta:header-download`, `cta:hero-download`,
`cta:footer-download`; on phones, the "Copy link" button next to each email form
(`[data-share-link="hero"|"download"]`) counts a `copy` labelled `download_link`, or, where the
phone has a share sheet and the button becomes "Share link", a `click` on
`cta:hero-share-link` / `cta:download-share-link` (a sent email is the Worker's `email_link` row);
`faq:<slug>` on each question;
`world:software|fund|studio|research|shop|home` on the hero's six projects (a choice made by hand, not the
picture's own turn-taking), and in each project's Inbox `ask:<project>:<1|2>` on an ask's answer (on the
ask, or in its opened deliverable) and `file:<project>:<1|2>` on the capsule that opens its deliverable;
`dial:<0-5>` from the dial. The two download
capsules are `/dl/mac` and `/dl/linux` (`click` `dl:mac`/`dl:linux`, then the Worker's `download`).
- `outbound`: off-site links (`github.com/pill-tech/pill`, `x.com/pilldotdev`, `mailto`).
- `copy`: `[data-track-copy="label"]`, `[data-copy]`, or any copy on the page, as a label.
- Clicking a same-origin `/dl/*` link appends the tab's stored `ref` and `utm_*`, so the
  Worker's `download` row carries the whole funnel.

## /dl/<target>

| Target | Goes to | Counted as |
| --- | --- | --- |
| `mac`, `linux` | `DL_MAC_URL` / `DL_LINUX_URL`, else the latest GitHub release | `download` |
| `releases` | the latest GitHub release | `download` |
| `github` | the repository | `outbound` |
| `ios`, `android` | `DL_IOS_URL` / `DL_ANDROID_URL`, else `https://pill.dev/#download` ("Coming soon") | `download` once the override is set, else `outbound` |

Bots, link-preview fetchers (WhatsApp, Telegram, Slack, Discord, X, LinkedIn, Apple, Mastodon,
Pleroma, Akkoma, Misskey, Bluesky's Cardyb, Iframely), HEAD requests and prefetches
(`Sec-Purpose`/`Purpose: prefetch|prerender`, `X-Moz: prefetch`) still get the `302` but
are not counted.

Each event is one `navigator.sendBeacon('/a/e')` (`text/plain`, so no preflight), with a
`fetch(..., {keepalive: true})` fallback.

## /a/send-link

The phone visitor's "Email me the download link": `POST` a JSON object
`{ email, source?, hp?, path?, ref?, utm_source?, utm_medium?, utm_campaign?, os?, theme?, viewport? }`.
Every answer is JSON, `no-store`; on failure `{ "ok": false, "error": "<a sentence the page can show>" }`.

| Check | Answer |
| --- | --- |
| not `POST` | `405`, `Allow: POST` |
| not same-site (as `/a/e`) | `403` |
| body over 1 KiB | `413` |
| not a JSON object | `400` |
| `hp` (the hidden honeypot field) not blank | `200 {"ok":true}`; nothing sent or written |
| a bot (as `/a/e`) | `403` |
| `email` not an address: empty, > 254, local part > 64, control characters (CR/LF), whitespace, non-ASCII, not `local@domain.tld` | `400` |
| no `ANALYTICS_SALT`, or one under 32 characters after trimming | `503` (nothing is hashed with a public fallback) |
| no `RESEND_API_KEY` | `503` |
| `EMAIL_LIMITER` (the fast pre-filter): > 3 a minute from one client (IPv4 / IPv6 /64), or > 3 a minute to one recipient | `429`, `Retry-After: 60`, "Too many requests. Try again in a minute." |
| `EMAIL_LIMITER` errors | `503` (fails closed: an outage is no open relay) |
| `EMAIL_QUOTA` (daily, per UTC day): ≥ 10 send attempts from this client, or ≥ 3 send attempts to this recipient (aliases folded) | `429`, `Retry-After: 3600`, "Too many sends today. Try Copy link instead." |
| `EMAIL_QUOTA`: ≥ 90 send attempts today in all | `503` |
| `EMAIL_QUOTA` missing, throwing, or answering anything but a verdict | `503` (fails closed) |
| Resend answers non-2xx, times out (8 s) or is unreachable | `502` |
| sent | `200 {"ok":true}`, and an `email_link` row: `target` = `source` (`hero`/`download`, else `unknown`), page `path`, `ref`, `utm_*`, `os`, `theme`, `viewport`; never the address |

The message (subject "Your Pill download link") is plain text plus flat HTML (`color-scheme: light`):
the `https://pill.dev/?utm_source=email&utm_medium=send_link#download` link, so the visit from the
email is attributed to it, no images, no tracking pixel, nothing external. It goes to the pinned
`https://api.resend.com/emails` with `User-Agent: pill-site-analytics/0.1 (+https://pill.dev)`
(Resend refuses requests without one) and `Idempotency-Key: send-link-<idem key>-<UTC minute>`,
where the idem key is 24 hex of `HMAC-SHA256(ANALYTICS_SALT, "send-link-idem|" + the address as typed)`,
so a retried request inside the same minute is one email. It is keyed on the exact address, not the
normalized recipient key: Resend answers `409` when one key returns with a different body, and
`Alice@gmail.com` and `alice@gmail.com` are different recipients to it.

### Daily caps (`EmailQuota`)

One SQLite-backed Durable Object, always `idFromName("global")`, bound as `EMAIL_QUOTA`. Each send
that passed `EMAIL_LIMITER` makes one call, `{ day, ipKey, rcptKey }`, which in one synchronous
transaction deletes every row of an earlier UTC day, reads the three counters in
`counts (day, bucket, n)`, and raises all three only when all three are under their caps
(90 in all, 10 per client, 3 per recipient). These count send attempts: they are raised before
Resend is called, so a failed delivery still counts. A refused request raises nothing, so a blocked
client or recipient never spends the day's global allowance. Each counted send sets the object's
alarm to the UTC midnight that ends its day (`setAlarm` replaces the earlier one); the alarm deletes
every earlier day's rows, so the keys are kept until the end of that day (UTC) even when nothing is
sent after them.

## Inbound short links (/x, /github)

`pill.dev/<slug>` counts an `inbound` row (`target` = slug, `utm_source`/`utm_medium` from the
registry, `referrer_host` from `Referer`, e.g. `t.co`) and answers `302` to
`https://pill.dev/?utm_source=<slug>&utm_medium=<medium>`, `no-store`,
`X-Robots-Tag: noindex, nofollow`. The landing page's own `pageview`, `download` and `email_link`
rows then carry `utm_source=<slug>`, so the growth report attributes them to the link.

| Link | utm_source | utm_medium |
| --- | --- | --- |
| `pill.dev/x` | `x` | `social` |
| `pill.dev/github` | `github` | `repo` |

- `/<slug>/` works too; `/<slug>/<campaign>` (one segment, `[a-z0-9._-]{1,48}`) sets
  `utm_campaign`, e.g. `pill.dev/x/launch`. Without one, a `?utm_campaign=` is passed on.
- Slugs match exactly and in lowercase, as Cloudflare's routes do: `/X` never reaches the Worker.
- Only `GET` and `HEAD` (`405` otherwise).
- Bots, link unfurlers (X's own Twitterbot fetches every shared link), prefetches and `HEAD` get
  the `302` but are not counted. `ANALYTICS_LIMITER` applies as on `/dl/*`.

### Routes: one wildcard per slug

Each slug has one route, `pill.dev/<slug>*`. A route pattern has no query string, and an exact
`pill.dev/x` misses `pill.dev/x?utm_campaign=launch` or `pill.dev/github?fbclid=...` (the URLs
people actually share); the trailing `*` catches them, along with `/x/` and `/x/launch`.

**Slug-prefix warning:** the wildcard also catches every other path that starts with the slug
(`/xml`, `/xyz`, `/x/a/b`, `/github-stars`). The Worker passes anything that is not a link
straight through to Pages (`fetch(request)`), so those still get their page or Pages' 404, but the
Worker now runs in front of them. Never pick a slug that a real page's path starts with (a slug
`p` would put the Worker in front of `/privacy/`); `test/inbound.test.ts` checks the site's own
paths stay unrouted.

Adding a channel (`hn`, `reddit`, `youtube`, `linkedin`, `ph`, `newsletter`...) is two lines:
an `INBOUND_LINKS` entry in `src/inbound.ts` (slug equal to `utmSource`) and its route
`{ pattern = "pill.dev/hn*", zone_name = "pill.dev" }` in `wrangler.toml`. Then add it to
`test/inbound.test.ts` (the registry and route tests).

## /a/e rules

- Same origin only: `Origin` must be `https://pill.dev`, `https://pill-site.pages.dev` or a
  `https://<preview>.pill-site.pages.dev`, or the Worker's own origin (for `wrangler dev`). Without
  `Origin`, only `Sec-Fetch-Site: same-origin` passes. Otherwise `403`.
- Body ≤ 4 KiB (`413`), a JSON object with an allowed event (`400`).
- Bots get `204` and nothing is written: Bot Management score below 30 (when present), a verified
  bot, a crawler, link previewer, headless or scripted user agent, or none.
- Per client (IPv4 address or IPv6 /64), `ANALYTICS_LIMITER` allows 120 `/a/e` and `/dl/*` rows a
  minute. Over it the row is dropped and the answer is unchanged (`204`, `302`): a download is
  never blocked. A failing limiter counts as allowed. `/install.sh` is not limited.

Encoding: the runtime fetches `/install.sh` from the origin as br/gzip and the Worker returns
that response as is (when the origin already sends `Strict-Transport-Security: max-age=31536000;
includeSubDomains` and `X-Content-Type-Options: nosniff`, as Pages does from `public/_headers`;
otherwise a copy with just those two set, same status, other headers and bytes); a Worker always sees `Accept-Encoding: br, gzip`, whatever the client sent.
Cloudflare's edge decodes for a client that did not ask for compression (`curl -fsSL`), so what
lands in `bash` is the file's bytes. Local `wrangler dev` only decodes for an explicit
`Accept-Encoding: identity` (a missing header means "any" there), so test locally with
`curl -H 'Accept-Encoding: identity'` or `--compressed`, and check the real thing live (Deploying, step 4).

`/install.sh` drops only crawlers, link previewers, verified bots and prefetches: `curl -fsSL https://pill.dev/install.sh | bash`
is the real install, so curl, wget and low bot scores count.

## Configuration

| Name | Kind | What |
| --- | --- | --- |
| `SITE_ANALYTICS` | Analytics Engine binding | dataset `pill_site_analytics`; optional, nothing is written without it |
| `ANALYTICS_LIMITER` | rate limiting binding | 120 rows / 60 s per client; optional, no limit without it |
| `EMAIL_LIMITER` | rate limiting binding | 3 / 60 s per client and per recipient on `/a/send-link`; optional (no limit without it), refuses when it errors |
| `EMAIL_QUOTA` | Durable Object binding | class `EmailQuota` (`src/quota.ts`, migration `v1`, `new_sqlite_classes`): the daily caps; required for `/a/send-link` (`503` without it) |
| `RESEND_API_KEY` | secret | `wrangler secret put RESEND_API_KEY` (a sending-only Resend key); unset: `/a/send-link` answers `503` |
| `RESEND_FROM` | var | the From, default `Pill <noreply@pill.dev>`; its domain must be verified in Resend. CR/LF are stripped |
| `ANALYTICS_SALT` | secret | `wrangler secret put ANALYTICS_SALT` (32+ characters after trimming, e.g. `openssl rand -hex 32`); required in production, else `session_hash` is `"none"` and `/a/send-link` answers `503` |
| `DL_MAC_URL`, `DL_LINUX_URL`, `DL_IOS_URL`, `DL_ANDROID_URL` | vars | https overrides for `/dl/*` (a direct `.dmg`, a store page); anything else is ignored |
| `INSTALL_SH_ORIGIN` | var | where `/install.sh` is fetched: an https URL with no userinfo (anything else is ignored, since the bytes go to a shell); unset: the request itself, which reaches Pages |

## Develop

Node ≥ 22.18.

```sh
npm ci
npm run typecheck
npm test                                    # node --test, no network
npx wrangler deploy --dry-run --outdir dist # bundles, deploys nothing
```

## Deploying

Maintainers only, with credentials for the Cloudflare account (`cf --profile main`):

1. `npx wrangler secret put ANALYTICS_SALT` and `npx wrangler secret put RESEND_API_KEY` (once;
   `pill.dev` verified as a Resend sending domain first).
2. `npx wrangler deploy`: creates the Worker, the `EmailQuota` Durable Object (migration `v1`)
   and the `pill.dev/a/*`, `pill.dev/dl/*`, `pill.dev/install.sh`, `pill.dev/x*` and
   `pill.dev/github*` routes. The dataset is created on first write.
3. Deploy the site (`ops/deploy.zsh`) so pages load `/assets/analytics.js`.
4. Check:
   - `curl -sI https://pill.dev/dl/mac` → `302`.
   - `curl -sI 'https://pill.dev/x?utm_campaign=t'` → `302` to
     `https://pill.dev/?utm_source=x&utm_medium=social&utm_campaign=t` (proves the wildcard route
     catches query strings); `curl -sI https://pill.dev/x` → `302` without `utm_campaign`.
   - `curl -sI 'https://pill.dev/github?fbclid=1'` → `302` to `https://pill.dev/?utm_source=github&utm_medium=repo`
     (the `github*` route catches query strings too).
   - `curl -sI https://pill.dev/xml` → Pages' own `404` page (the pass-through), not `text/plain`
     `not found`; `curl -sI https://pill.dev/privacy/` → `200`, no Worker in front.
   - `curl -fsSL https://pill.dev/install.sh | shasum -a 256` matches the committed file.
   - A page load sends `POST /a/e` → `204`.
   - A real send: on a phone, "Email me the download link" to an inbox you own → `200 {"ok":true}`,
     the email arrives, its link opens `https://pill.dev/?utm_source=email&utm_medium=send_link#download`,
     and Resend's dashboard shows the request with the `pill-site-analytics/0.1` user agent.

Rollback: `npx wrangler delete` (or remove the routes). pill.dev keeps working as plain Pages:
`analytics.js` beacons then get Pages' 404 or 405, which the script ignores.
