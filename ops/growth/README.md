# ops/growth: pill.dev growth collector

A daily snapshot collector and the founder / investor growth reports for pill.dev.
Standard library only (Python 3.9+, no pip packages), outbound API calls only (no
webhooks, no inbound server), and a local SQLite history that is archived to a private
Cloudflare R2 bucket so nothing is lost when Cloudflare Analytics Engine (90 days) or
GitHub Traffic (14 days) forget their data.

```
python3 -I ops/growth/growth.py check-config
python3 -I ops/growth/growth.py snapshot                  # all sources, then the R2 archive
python3 -I ops/growth/growth.py report --days 30
python3 -I ops/growth/growth.py investor-report --from 2026-10-01 --to 2026-12-31 \
        --title "Q4 2026 update" --format html --out q4.html
```

## Commands

| Command | What it does |
|---|---|
| `snapshot [--repos o/r,...] [--casks c,...] [--sources all\|github,homebrew,search,gsc,bing,stores,wae,wae_cohorts] [--wae-days N] [--dry-run] [--no-r2] [--json]` | Pulls every source into the store, one at a time. An unconfigured source is recorded as `skipped`; the run exits 1 only when a configured source (or the R2 upload) fails. `--dry-run` works on an in-memory copy: nothing is written to disk or R2. `--wae-days` (1..90, default 3) re-rolls up that many UTC days of WAE; use 90 once to backfill. |
| `report [--days 7\|30\|90] [--format md\|json] [--scope all\|public] [--no-wae]` | The founder funnel. With WAE configured it first re-rolls up the window from live WAE into an in-memory copy (and adds the live median engaged time), so the store on disk is never changed. |
| `investor-report --from YYYY-MM-DD --to YYYY-MM-DD [--title] [--note] [--format html\|md\|json\|csv] [--scope public\|all] [--out PATH]` | A shareable report from stored data, compared with the period of equal length just before. |
| `check-config [--json]` | Which sources are ready, pending or optional. Never prints a secret. |
| `sync-to-r2 [--since-days N]` | Uploads today's bundle, the SQLite backup and the manifest. |
| `sync-from-r2` | Downloads `v1/sqlite/growth-latest.sqlite3.gz`, checks its SHA-256 and integrity, and swaps it in atomically (the old file is kept as `*.pre-restore-<time>`). |
| `rebuild-from-r2` | Rebuilds the store from scratch by replaying every daily bundle, oldest first. |

Every command takes `--db PATH` (default `$PILL_GROWTH_DB`, else
`~/.local/state/pill-growth/growth.sqlite3`; the folder is created `0700`, WAL mode).

## Configuration (environment)

| Source | Settings | Notes |
|---|---|---|
| GitHub | `GITHUB_TOKEN` / `GH_TOKEN` / `PILL_GROWTH_GITHUB_TOKEN`, else `gh auth token` | Traffic needs push access to the repos. `PILL_GROWTH_REPOS` (default `pill-tech/pill,pill-tech/pill-link`). |
| Homebrew | `PILL_GROWTH_CASKS` (default `pill`) | Public API. A 404 (not published yet) or a cask whose homepage is not pill.dev is skipped. |
| Search Console | `GSC_ACCESS_TOKEN`, or `GSC_CLIENT_ID` + `GSC_CLIENT_SECRET` + `GSC_REFRESH_TOKEN`; `GSC_SITE_URL` (default `sc-domain:pill.dev`) | Re-reads the last 10 days each run (Google finalizes late). |
| Bing Webmaster | `BING_WEBMASTER_API_KEY`; `BING_SITE_URL` (default `https://pill.dev/`) | The key travels in the URL; it is redacted from every error. |
| App Store / Google Play | `PILL_GROWTH_STORE_EXPORT` = JSON file `{"rows": [{"day", "store": "app_store"\|"google_play", "metric", "value"}]}` | Pending the mobile launch: the live APIs need ES256/RS256 JWT signing the standard library lacks. |
| Cloudflare WAE | `PILL_GROWTH_CF_ACCOUNT` (or `CLOUDFLARE_ACCOUNT_ID`) and `PILL_GROWTH_CF_TOKEN` / `CLOUDFLARE_API_TOKEN` (Account Analytics: Read), else the OAuth token of `cf --profile ${PILL_GROWTH_CF_PROFILE:-main}` | Same token hygiene as `ops/pages-deploy.py`. |
| R2 archive | `R2_GROWTH_ENDPOINT` (`https://<account>.r2.cloudflarestorage.com`), `R2_GROWTH_ACCESS_KEY_ID`, `R2_GROWTH_SECRET_ACCESS_KEY`, `R2_GROWTH_BUCKET` (default `pill-growth-archive`), else Keychain items of service `pill-growth-r2` (accounts `endpoint`, `access_key_id`, `secret_access_key`) | Use an R2 API token scoped to that one bucket, Object Read & Write. |

Every token is stripped of surrounding whitespace and refused if it holds inner
whitespace, control or non-ASCII characters; tokens never appear in output or errors.

## Running it daily

Run `snapshot` once a day, after 00:30 UTC so the previous UTC day is complete, e.g. a
pill.dev routine or a launchd/cron job on the a local workstation:

```
30 1 * * *  cd ~/pill-site && python3 -I ops/growth/growth.py snapshot --json >> ~/.local/state/pill-growth/snapshot.log 2>&1
```

Missing a day loses nothing within 14 days (GitHub) or 90 days (WAE): the next run
re-reads GitHub's 14-day traffic window, and `--wae-days 90` backfills WAE.

## Where the numbers come from

Cloudflare Workers Analytics Engine datasets (layouts locked with the writers; S4 reads
these columns byte for byte):

| Dataset | index1 | blobs | doubles |
|---|---|---|---|
| `pill_site_analytics` | event | 1 event, 2 path, 3 target, 4 referrer_host, 5 utm_source, 6 utm_medium, 7 utm_campaign, 8 country, 9 os, 10 theme, 11 viewport_bucket, 12 session_hash | 1 value (scroll depth for `scroll`), 2 engaged_ms |
| `pill_releases_analytics` | kind | 1 kind, 2 channel, 3 version, 4 os, 5 arch, 6 format, 7 ua_version, 8 country, 9 day_hash, 10 week_hash, 11 month_hash, 12 artifact_name | 1 bytes, 2 status_code |
| `pill_relay_analytics` | event | 1 event, 2 hub_cohort_hash, 3 intensity_bucket, 4 country | 1 duration_ms, 2 active_clients, 3 frames_bucket, 4 bytes_bucket |

Counts are weighted by `SUM(_sample_interval)`; distinct counts use `COUNT(DISTINCT
blobN)`. Every SQL string is built from constants, an allowlisted dataset name,
validated `YYYY-MM-DD` days and bounded integers.

Active installs: distinct `day_hash` / `week_hash` / `month_hash` over `channel_check`
and `whats_new_check` (DAU / WAU / MAU per channel). Hub retention: a hub's cohort is
its first active day (`hub_online`, `hub_heartbeat`, `tunnel_open`); it counts at DN
when active exactly N days later. Daily `(day, hub_cohort_hash)` pairs are kept in
`relay_active_days`, so D90/D180/D365 work long after WAE has dropped the raw rows.

## SQLite store

`runs`, `gh_repo_daily`, `gh_traffic_daily`, `gh_referrers_daily`, `gh_paths_daily`
(referrers and paths are GitHub's 14-day totals as seen that day),
`gh_release_assets_daily` (`daily_delta`: 0 on first sight, the new count when an asset
was replaced), `gh_stargazers` (salted login hash only), `search_daily` (query `*` is the
engine's daily total), `homebrew_daily`, `store_daily`, `wae_site_daily`,
`wae_site_totals_daily` (event `*` = all events), `wae_site_scroll_daily`,
`wae_releases_daily`, `wae_releases_fleet_periods`, `wae_relay_daily`, `relay_cohorts`,
`relay_active_days`. Every table is keyed by its natural key, so re-runs are idempotent.

## R2 archive layout

```
v1/snapshots/YYYY/MM/YYYY-MM-DD.json.gz   rows dated in the run's window (first archive: all)
v1/sqlite/growth-latest.sqlite3.gz        consistent backup (sqlite3 backup API)
v1/sqlite/growth-YYYY-MM.sqlite3.gz       monthly checkpoint
v1/manifest.json                          SHA-256 and size of every object
```

A day's bundle is rewritten only by later runs on that same UTC day. Restores check the
SHA-256 from the manifest (or the object's `x-amz-meta-sha256`) before touching the
local file. The star-hash salt never leaves the local database.

## Scopes and investor exports

`--scope public` (the investor default) leaves the internal dogfood channel out of
downloads, the active fleet and version adoption. Investor exports hold aggregates only;
before any is written it is checked and refused if it holds a hash-like string, a loaded
secret, or (public) the internal channel's name. The HTML is self-contained (no network
fetches, fonts or images), prints to PDF on A4, and uses the pill.dev palette with the
Signal red only on the brand mark.

## For the dashboard (ops/growth-dashboard)

```python
sys.path.insert(0, "<repo>/ops")
from growth import db, report, investor, r2
conn = db.open_memory_copy(db.default_path())   # read-only view of the store
m = report.metrics(conn, start, end, scope="public")
html = investor.render(investor.build(conn, start, end), "html")
```

## Tests

```
python3 -I -m unittest discover -s ops/growth -p 'test_*.py' -v
```

Offline: fake HTTP transports, temporary SQLite files, AWS's published SigV4 vectors.
