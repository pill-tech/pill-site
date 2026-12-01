#!/bin/zsh -f
# launchd com.pill.pill-site-http: Caddy serving the pill.dev static site on 127.0.0.1:18850.
export PILL_SITE_ROOT=$HOME/.local/share/pill-site/public
exec /opt/homebrew/bin/caddy run --config $HOME/.local/share/pill-site/Caddyfile --adapter caddyfile
