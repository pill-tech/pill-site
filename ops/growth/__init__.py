"""pill.dev growth collector: snapshots, durable R2 archive, founder and investor reports.

Standard library only (Python 3.9+). Import it with `ops/` on sys.path:

    sys.path.insert(0, "<repo>/ops")
    from growth import db, report, investor, r2

or by file with `growth.load()` semantics (see growth.py). Modules:
    net       errors, token hygiene, HTTP transport, run context (Ctx)
    db        SQLite schema, upserts, bundles, retention
    sources   GitHub, Homebrew, Search Console, Bing; what import-x and import-stores read
    stores    App Store Connect, Google Play and F-Droid downloads
    ghassets  which GitHub Release assets are installs (os, arch, format, version)
    wae       Cloudflare Workers Analytics Engine SQL and rollups
    r2        stdlib SigV4 client and the archive / restore / rebuild flows
    report    metrics() and the founder funnel (Markdown / JSON)
    investor  investor reports (HTML / Markdown / JSON / CSV)
    aeo       Google AI and search visibility per page, against conversions (Markdown / JSON)
    cli       the growth.py subcommands
"""
__all__ = ["net", "db", "sources", "stores", "ghassets", "wae", "r2", "report", "investor",
           "aeo", "cli"]
