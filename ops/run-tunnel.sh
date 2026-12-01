#!/bin/zsh -f
# launchd com.pill.pill-site-tunnel: named Cloudflare tunnel "pill-site" (account main),
# https://pill.dev + https://www.pill.dev -> Caddy on 127.0.0.1:18850.
creds=$HOME/.cloudflared/pill-site-tunnel.json
tid=$(/usr/bin/python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))["TunnelID"])' "$creds") || exit 1
exec /opt/homebrew/bin/cloudflared tunnel --no-autoupdate --metrics 127.0.0.1:0 run --credentials-file "$creds" \
  --url http://127.0.0.1:18850 "$tid"
