# Security policy

## Reporting a vulnerability

Email **security@pill.dev** with what you found, how to reproduce it and what an attacker
could do with it. Please do not open a public issue or pull request for a vulnerability, and
give us a reasonable time to fix it before you disclose it.

We aim to acknowledge a report within 3 working days and to keep you updated until it is
fixed. We will credit you in the fix unless you ask us not to.

## Scope

This repository holds the public site and the Workers in front of it:

- **`pill.dev`** and `www.pill.dev`: the static site in `public/` (built from `src/landing/`
  by `ops/build-flagship.mjs`), its security headers in `public/_headers`, and the deploy
  tooling in `ops/`.
- **`workers/site-analytics`**: the first-party analytics Worker on `pill.dev/a/*`,
  `pill.dev/dl/*`, `pill.dev/install.sh`, `pill.dev/install.ps1` and the inbound short links,
  including the download-link email (`/a/send-link`) and its rate limits.
- **`workers/releases-analytics`**: the `releases.pill.dev` Worker that serves release
  artifacts byte for byte from R2.
- **`workers/oauth-broker`**: `oauth.pill.dev`, the stateless OAuth broker that adds Pill's Intuit
  client secret to QuickBooks Online sign-ins.
- `ops/growth` and `ops/growth-dashboard`: the self-hosted growth collector and its
  Tailnet-only dashboard.

The Pill app, hub and relay live in their own repositories; report issues in them to the
same address.

## Invariants we treat as security bugs

Breaking any of these is in scope, even without a working exploit:

- **Zero telemetry beyond first-party aggregates.** No cookies, no `localStorage`, no
  fingerprinting, no third-party scripts, fonts or requests on any page. No raw IP address
  or full user agent is stored. `site-analytics` counts visitors by a keyed HMAC of the address.
  Rate limiting uses the client's IPv4 address or IPv6 `/64` as is, only as the key of a
  Cloudflare limiter, which counts it for a minute at the edge.
  Wrangler never sends usage metrics: every `wrangler.toml` sets `send_metrics = false`,
  and CI also sets `WRANGLER_SEND_METRICS=false`.
- **CSP.** Exactly one `Content-Security-Policy` for every path, with `script-src 'self'`
  (no inline scripts), `object-src 'none'`, `base-uri 'none'`, `frame-ancestors 'none'` and
  `form-action 'self'`. `node ops/build-flagship.mjs --check` and `ops/tests/csp.test.mjs`
  enforce it.
- **What is deployed is what is committed.** A production deploy uploads `public/` exactly
  as committed on `main`; no ignored, untracked or hidden local file reaches the site.
- **The OAuth broker keeps nothing and sends codes only to the browser's own device.**
  `oauth.pill.dev` has no storage binding and no logs, never returns its client secret, and sends
  the secret only to `intuit.com` over HTTPS. It redirects a sign-in only to loopback
  (`127.0.0.1`, `localhost`, `[::1]`; `workers/oauth-broker/src/return-url.ts`), never to a hosted
  name, `*.ts.net` and `*.pill.link` included: whoever receives a code can trade it. A Hub on
  another machine signs in by the person pasting the address their browser ended on.
  Its limits (60 a minute for the GETs, 20 for the POSTs that use the secret) are per IPv4
  address or IPv6 `/64` and per Cloudflare location, not global; a limiter that fails refuses.
- **Release integrity.** `releases.pill.dev` serves stored objects unchanged (bytes and
  metadata); it never rewrites, mixes versions of, or caches a manifest past its re-sign.
- **No secrets in the repository.** Account IDs, tokens and credentials come from the
  environment or a local credential store, never from tracked files
  (`scripts/verify-oss-hygiene.sh`).

Out of scope: reports that need a compromised device or Cloudflare account, missing headers
on third-party services, rate limits on static pages, and automated scanner output without
a demonstrated impact.
