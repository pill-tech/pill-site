// pill.dev's first-party, cookieless analytics, on a few Worker routes in front of
// the static Cloudflare Pages site (which stays static: no _worker.js, no Functions).
//
//   POST /a/e             one event from /assets/analytics.js → 204
//   POST /a/send-link     email the download link via Resend (src/email.ts)
//   GET  /dl/<target>     count a download, 302 to it (src/targets.ts)
//   GET  /install.sh, /install.ps1   the stable release's script, by its signed SHA-256
//                         (src/releases.ts), else the Pages file, byte for byte; a 200 GET is counted
//   GET  /x, /github      inbound short links, counted, 302 with utm_* (src/inbound.ts)
//   anything else         on the /x* and /github* routes: passed through to Pages
//
// Every row goes to Workers Analytics Engine (pill_site_analytics, src/schema.ts).
// No cookies, no raw IPs, no full user agents, no request logs (wrangler.toml).
// workerd reads each named export as an entrypoint: besides the default handler, only
// the EmailQuota Durable Object class (src/quota.ts) lives here.

import { type Ctx, type Env, handle } from "./worker.ts";

export { EmailQuota } from "./quota.ts";

export default {
  fetch: (request: Request, env: Env, ctx: Ctx): Promise<Response> => handle(request, env, ctx),
};
