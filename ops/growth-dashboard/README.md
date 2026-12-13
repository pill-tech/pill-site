# ops/growth-dashboard: private founder growth dashboard

A Tailnet-only web dashboard over the `ops/growth` store, served on loopback or behind a
Tailscale HTTPS name of your choice (for example `https://analytics.example.tail`), with a one-click investor report export. Standard library only (Python 3.9+), no build
step, no CDN, no cookies, no client telemetry. Every number comes from `ops/growth`
(`report.metrics`, `investor.build` / `investor.render`); this folder adds no metric math
beyond the period windows and period-over-period deltas.

```
python3 -I -B ops/growth-dashboard/server.py                       # http://127.0.0.1:8499
python3 -I -B ops/growth-dashboard/server.py --db ~/growth.sqlite3 --no-r2
```

| Flag | Env | Default |
|---|---|---|
| `--host` | `PILL_GROWTH_DASHBOARD_HOST` | `127.0.0.1`. Only loopback or a Tailscale address (`100.64.0.0/10`, `fd7a:115c:a1e0::/48`); `0.0.0.0`, `::` and anything else are refused. |
| `--port` | `PILL_GROWTH_DASHBOARD_PORT` | `8499` |
| `--db` | `PILL_GROWTH_DB` | `~/.local/state/pill-growth/growth.sqlite3` |
| `--no-r2` | | Sync now skips the R2 archive upload |
| `--allow-host HOST` (repeatable) | `PILL_GROWTH_DASHBOARD_HOSTS` (comma list) | none. `127.0.0.1`, `localhost`, `::1` (on `--port`) and a non-loopback `--host` are always allowed; any other name, such as `analytics.example.tail`, must be listed here or every request gets 421 |

`-B` keeps Python from writing `__pycache__` into the repo.

## Environment

The dashboard reads the store; **Sync now** and the daily snapshot run `growth.py snapshot`,
which needs the source tokens. Full details: `ops/growth/README.md`.

| Variable | macOS (LaunchAgent) | Linux (systemd `~/.config/pill-growth/env`, chmod 600) |
|---|---|---|
| `PILL_GROWTH_DB` | set in the plist | set in the unit |
| `PILL_GROWTH_DASHBOARD_HOSTS` (dashboard only) | set in the plist | `--allow-host` in the unit, or here |
| `PILL_GROWTH_CF_ACCOUNT` | plist placeholder | required |
| `PILL_GROWTH_CF_TOKEN` (Account Analytics: Read) | optional: `cf --profile main` OAuth is used when unset (needs `~/.local/bin` on `PATH`) | required |
| `R2_GROWTH_ENDPOINT`, `R2_GROWTH_ACCESS_KEY_ID`, `R2_GROWTH_SECRET_ACCESS_KEY` | optional: Keychain items of service `pill-growth-r2` | required for the R2 archive |
| `R2_GROWTH_BUCKET` | optional (`pill-growth-archive`) | optional |
| `GITHUB_TOKEN` (push access for Traffic) | optional: `gh auth token` | required |
| `GSC_*`, `BING_WEBMASTER_API_KEY`, `PILL_GROWTH_STORE_EXPORT` | optional | optional |

The dashboard only checks whether R2 credentials exist (env names set, or the Keychain
items present, looked up without `-w`); it never reads a secret value.

## What it shows

- Header: R2 archive state (`Backed up to R2 · N days archived`, or `Local store · N days`),
  period (`7d`, `30d`, `90d`, `12m`, `All`), scope (`Public` or `All incl. Redpill`),
  Sync now, theme, and Investor report.
- Every window ends on the last complete UTC day the store holds: at most yesterday,
  and never the day the latest successful WAE snapshot started on (that snapshot saw
  only part of it). Before the daily 03:15 UTC snapshot, or after a failed WAE pull,
  windows end a day or more earlier, so a half-collected day never drags the changes
  down. Manual investor-report
  dates may still include today.
- Eight headline figures with the change against the period of equal length just before
  (rates in percentage points; no change on `All`): visitor-days, pageviews, install
  copies and `/dl` clicks, new downloads, monthly active installs, GitHub stars, monthly
  remote hubs, hub D30 retention. Monthly active installs come from calendar-month
  buckets, so they show their month and the change shown is for average daily active
  installs.
- Daily trends (pageviews or remote hubs; new downloads or new stars), the
  Discovery-to-Remote funnel, website scroll depth, referrers, CTAs, UTM sources and
  inbound short links (`pill.dev/x`, `/github`: clicks, then the pageviews, downloads
  and emailed download links attributed to them; links emailed also show under the
  intent KPI when there are any),
  downloads by OS / architecture / format, active installs by channel, version adoption
  (`hub (version unknown)` for hubs that send no version), pill.link usage and
  heartbeat intensity, the D1-D365 cohort retention heatmap (exact day N, or on or after
  day N), GitHub repositories and referrers, and search.
- With no store yet, an empty-state panel names the two ways to fill it
  (`growth.py snapshot`, `growth.py sync-from-r2`); the layout stays and shows zeros.

## Endpoints

| | |
|---|---|
| `GET /`, `GET /static/*` | The dashboard. Only files that exist under `static/` are served, by exact path; `..`, `%`-encoded, `//` and backslash paths get 400. |
| `GET /healthz` | `{ok, db_exists, db_days, earliest_day, latest_day, last_run_at, last_run_ok, r2_last_sync, r2_configured}` |
| `GET /api/overview?days=7\|30\|90\|365\|all&scope=public\|all` | KPIs with deltas, the funnel, `report.metrics()` for the period, archive status. Default `30`, `public`; anything else is 400. |
| `POST /api/sync` | Runs `growth.py snapshot --json` (plus the R2 archive unless `--no-r2`). Needs `X-Pill-Growth: 1`; one at a time (409 while one runs, or while another `growth.py` holds the store's lock). |
| `GET` / `POST /api/investor-report` | `from`, `to` (YYYY-MM-DD, at most 366 days), `format=html\|md\|json\|csv`, `title`, `note`, `download=1`, `embed=1`. Always `scope=public`; `scope=all` is 400. A refused export is 422; a store error is 500. |

## Security model

- **Tailnet only.** The server binds `127.0.0.1` (or the machine's tailnet IP, never
  `0.0.0.0`) and is reached through a Tailscale HTTPS proxy (`tailscale serve`, or any
  reverse proxy on the tailnet). It answers only loopback and the `Host` names you list in
  `--allow-host` / `PILL_GROWTH_DASHBOARD_HOSTS` (421 otherwise), so a web page that rebinds a DNS name to
  `127.0.0.1` cannot read it.
- **Read-only store.** Every read (`/healthz`, `/api/overview`, `/api/investor-report`)
  opens a fresh in-memory copy with `db.open_memory_copy` (a `mode=ro` source connection
  that is closed at once). No connection to the SQLite file is held between requests, so
  an R2 restore (`sync-from-r2` renames a new file in) is never undone by a closing
  read-write connection, and GET never changes the database file. (SQLite may leave
  empty `-wal` / `-shm` files beside a WAL store after a read-only open; they never hold
  a frame, and a restore removes them.) Only `POST /api/sync` writes, through
  `growth.py snapshot` and its exclusive `<db>.lock`.
- **CSRF.** `POST /api/sync` needs `X-Pill-Growth: 1`, which a cross-site form cannot send
  and a cross-site `fetch` cannot send without a CORS preflight this server never answers.
  `Sec-Fetch-Site`, when present, must be `same-origin` or `none`, and `Origin`, when
  present, must equal the request's `Host`. `POST /api/investor-report` gets the same
  Origin and Sec-Fetch-Site checks.
- **Headers on every response.** `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
  `Referrer-Policy: no-referrer`, `Cross-Origin-Opener-Policy` and
  `Cross-Origin-Resource-Policy: same-origin`, and
  `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'
  'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'`.
  Only the report preview (`format=html&embed=1`) may be framed, by this origin
  (`SAMEORIGIN`, `frame-ancestors 'self'`). `/api/*` and `/healthz` are `no-store`.
- **No leaks.** Responses are scrubbed of hash-like hex strings, IP addresses and loaded
  secrets (the token env names in `ops/growth/cli.py`). Run errors never leave
  `/api/overview` (only source names and states do); sync errors are redacted and never
  carry stack traces. Investor exports pass ops/growth's fail-closed `assert_clean`: a hash-like
  string, a secret, or the internal channel's name anywhere in the output refuses the
  export with 422.
- **The page.** No inline script (the theme is set by `static/theme.js` before first paint),
  no external URL, fonts self-hosted (Instrument Sans, JetBrains Mono, OFL). Every string
  from the API is set with `textContent`; nothing from the server is parsed as HTML.

## Running it

### Locally

```
python3 -I -B ops/growth-dashboard/server.py                              # http://127.0.0.1:8499
# Behind a tailnet HTTPS name (any proxy that forwards to 127.0.0.1:8499):
PILL_GROWTH_DASHBOARD_HOSTS=analytics.example.tail python3 -I -B ops/growth-dashboard/server.py
```

### Linux (systemd, user services)

```
mkdir -p ~/.config/systemd/user ~/.config/pill-growth ~/.local/state/pill-growth
cp ops/growth-dashboard/pill-growth-*.service ops/growth-dashboard/pill-growth-snapshot.timer \
   ~/.config/systemd/user/
# Edit pill-growth-dashboard.service: REPO (/path/to/pill-site), --host <tailscale-ip>
# (the 100.64.0.10 in the template is a placeholder) and --allow-host <your tailnet name>.
# Tokens and R2 credentials as KEY=value lines in ~/.config/pill-growth/env (chmod 600).
systemctl --user daemon-reload
systemctl --user enable --now pill-growth-dashboard pill-growth-snapshot.timer
loginctl enable-linger "$USER"
```

The units' sandboxing (`ProtectSystem`, `PrivateTmp`...) needs unprivileged user
namespaces; on Ubuntu 24.04+ AppArmor may refuse them for user units. If a unit fails
with `218/CAPABILITIES` or an AppArmor userns denial, see the note in the unit file.

Then point your tailnet HTTPS name (for example `analytics.example.tail`) at
`<tailscale-ip>:8499` with `tailscale serve` or your reverse proxy, and list the same name
in `--allow-host`.

The snapshot timer runs daily at 03:15 UTC (`Persistent=true` catches up after downtime).
Run the collector on one machine per R2 bucket (see `ops/growth/README.md`).

### macOS (LaunchAgents)

`com.pill.growth-dashboard.plist` and `com.pill.growth-snapshot.plist` are templates:
replace `/Users/YOU`, `/path/to/pill-site`, `<cf-account-id>` and (dashboard only)
`analytics.example.tail` in `PILL_GROWTH_DASHBOARD_HOSTS`, then

```
mkdir -p ~/.local/state/pill-growth && chmod 700 ~/.local/state/pill-growth   # log folder first
cp ops/growth-dashboard/com.pill.growth-*.plist ~/Library/LaunchAgents/
launchctl bootstrap gui/$UID ~/Library/LaunchAgents/com.pill.growth-dashboard.plist
launchctl bootstrap gui/$UID ~/Library/LaunchAgents/com.pill.growth-snapshot.plist
```

Both put `~/.local/bin` on `PATH` for the `cf` and `gh` token helpers; add your node or
nvm `bin` folder if `cf` is installed there. launchd schedules in local time: the snapshot
template's 07:15 is 03:15 UTC on a UTC+4 machine; adjust it for yours. R2 credentials come from the
`pill-growth-r2` Keychain items.

## Investor reports

Open **Investor report**, pick a range (Last 30 days, Last 90 days and Month to date end
on that same last complete day; Previous quarter; or any dates up to today), and edit the
title and founder note. The preview is the exact HTML export, fetched once. **Print /
Save PDF** prints it (A4), **Copy Markdown** copies the Markdown (fetched with the
preview, so the copy happens inside the click, as Safari and iPadOS require), and the JSON and CSV buttons download `pill-growth-<from>-to-<to>.<ext>`.
Exports are always public scope: internal Redpill builds are left out of downloads and
active installs, and nothing hash-like or secret is ever exported. The same report from
the command line:

```
python3 -I -B ops/growth/growth.py investor-report --from 2026-10-01 --to 2026-12-31 --format html --out q4.html
```

## Tests

```
python3 -I -B -m unittest discover -s ops/growth-dashboard -p 'test_*.py' -v
```

Offline: temporary SQLite stores, a stub sync runner, a real server on `127.0.0.1:0`.

Browser end-to-end (in a disposable sandbox or CI VM): `e2e/serve_fixture.py` serves a
seeded or empty temporary store with a fixed clock and a stub sync, and
`e2e/browser_e2e.mjs` drives headless Chromium through Puppeteer (installed on the
sandbox with `npm i --no-save puppeteer@26.0.0`; nothing is added to the repo). It checks Dark
and Light at 1440, 834 and 390 px for console errors, failed or external requests and
overflow, then the controls, XSS rendering, scope exclusion and the investor drawer.
See the header of `e2e/browser_e2e.mjs` for the commands.
