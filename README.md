# pill.dev website

The public site for pill.dev and Pill Technologies OÜ (registry code 17658519), served from this Mac.

- `public/` is the site (static HTML/CSS; brand assets copied from the `pill-dev-brand` skill).
- `ops/deploy.zsh` copies `public/` and the ops scripts to `~/.local/share/pill-site/` and restarts the server.
- `com.pill.pill-site-http` runs Caddy on `127.0.0.1:18850` (`ops/Caddyfile`). `www.pill.dev` redirects to `pill.dev`.
- `com.pill.pill-site-tunnel` runs the named Cloudflare tunnel `pill-site`
  (`<cf-tunnel-id>`, account `main`, credentials `~/.cloudflared/pill-site-tunnel.json`).
- DNS (`cf --profile main`): proxied CNAMEs `pill.dev` and `www.pill.dev` -> `<tunnel id>.cfargotunnel.com`.
  Zone settings: Always Use HTTPS on, Email Obfuscation off (so the contact address shows as text).
- Logs: `~/.local/state/pill-site/`.

Edit, then `zsh -f ops/deploy.zsh`. Check with `taste lint public/` and
`taste inspect http://127.0.0.1:18850/ --allow few-pictures,still-page,no-footage`.
