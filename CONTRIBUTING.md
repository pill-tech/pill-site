# Contributing

Thanks for helping with pill.dev. This repository is the public site, its three Cloudflare
Workers and a small self-hosted growth kit. Keep changes small and focused, with tests.

## Requirements

- Node.js 22.18 or newer (the Workers run their TypeScript tests with
  `--experimental-strip-types`; the site build needs Node 18+ and no dependencies).
- Python 3.9 or newer, standard library only.
- `zsh` and `git` (for the deploy tests).

## Local checks

Run what your change touches; CI (`.github/workflows/ci.yml`) runs all of it.

```
# Site: public/ must match src/landing/ (rebuild with `node ops/build-flagship.mjs`)
node ops/build-flagship.mjs --check
python3 -I ops/tests/test_deploy.py
node --test ops/tests/csp.test.mjs
node --test ops/tests/installers.test.mjs
node --test ops/tests/cimd.test.mjs
node --test ops/tests/sandboxes.test.mjs
node --test ops/tests/film.test.mjs
node ops/sync-integrations.mjs --check
node --test ops/tests/integrations.test.mjs
node --test ops/tests/use-cases.test.mjs
node --test ops/tests/compare.test.mjs
node --test ops/tests/architecture.test.mjs
node --test ops/tests/zh.test.mjs

# Workers (each folder on its own)
cd workers/site-analytics && npm ci && npm run typecheck && npm test && npx wrangler deploy --dry-run
cd workers/releases-analytics && npm ci && npm run typecheck && npm test && npx wrangler deploy --dry-run
cd workers/oauth-broker && npm ci && npm run typecheck && npm test && npx wrangler deploy --dry-run

# Growth kit
python3 -I -B -m unittest discover -s ops/growth -p 'test_*.py'
python3 -I -B -m unittest discover -s ops/growth-dashboard -p 'test_*.py'

# Repository guards
scripts/test-commit-identity.sh
scripts/test-verify-oss-hygiene.sh
scripts/verify-oss-hygiene.sh
```

Seven browser suites are run by hand in a disposable sandbox or CI VM, because they download a
browser: `ops/tests/e2e/onboarding.mjs` (the hero, the download field, the film's way
out and the footer, per device) after a change to any of those,
`ops/tests/e2e/integrations.mjs` (the directory's search and every integration's page) after a
change to those, `ops/tests/e2e/use-cases.mjs` (the `/use-cases/` pages and `/support/` links)
and `ops/tests/e2e/compare.mjs` (the `/compare/` pages, `/support/`, `/terms/`, and how every page
on that grid reads as it is scrolled) after a change to
those, `ops/tests/e2e/architecture.mjs` (the `/architecture/` essay) after a change to that page,
`ops/tests/e2e/zh.mjs` (`/zh/` and `/zh-tw/`, per device) after a change to those,
`ops/growth-dashboard/e2e/browser_e2e.mjs` after a change to the dashboard, and
`ops/growth-dashboard/e2e/view_e2e.mjs` after a change to the Growth View (it needs a checkout
of `pill-tech/pill`). Each file's first lines say how. None reaches the live site or sends an
email.

Set `WRANGLER_SEND_METRICS=false` when you run wrangler. The dry-run deploys need no
Cloudflare login. Never deploy from a pull request; deploys are done by maintainers from
`main` (see `README.md`).

`public/` is generated: edit `src/landing/`, run `node ops/build-flagship.mjs` and commit both.

## Commits

- [Conventional Commits](https://www.conventionalcommits.org/): `type(scope): summary`, for
  example `fix(site): ...`, `feat(site-analytics): ...`, `chore(ci): ...`. Use the
  imperative mood and explain the why in the body when it is not obvious.
- One logical change per commit; keep `public/` in the same commit as the source change that
  produced it.
- On `main`, every commit's author and committer email must be the maintainer's GitHub
  noreply address (`scripts/check-commit-identity.sh`, run in CI). External contributions
  land through a maintainer, so open a pull request as usual.

## Zero-telemetry invariant

pill.dev measures itself with first-party, cookieless, aggregate counts only. A change must
not add cookies, `localStorage`, fingerprinting, third-party scripts, fonts, images or
requests, or store a raw IP address or full user agent. New analytics events go through
`workers/site-analytics`. The CSP in `public/_headers`
stays strict (`script-src 'self'`, no inline scripts); `--check` fails otherwise.

## Security

Report vulnerabilities privately: see `SECURITY.md`.
