#!/bin/zsh -f
# Copy the site and its server scripts to the live location and reload the server.
set -e
src=${0:A:h:h}
dst=$HOME/.local/share/pill-site
mkdir -p $dst
rsync -a --delete $src/public/ $dst/public/
cp $src/ops/Caddyfile $src/ops/run-server.sh $src/ops/run-tunnel.sh $dst/
chmod +x $dst/run-server.sh $dst/run-tunnel.sh
PILL_SITE_ROOT=$dst/public /opt/homebrew/bin/caddy validate --config $dst/Caddyfile --adapter caddyfile >/dev/null
launchctl kickstart -k gui/$(id -u)/com.pill.pill-site-http 2>/dev/null || true
echo "deployed to $dst"
