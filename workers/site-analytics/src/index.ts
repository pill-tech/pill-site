// pill.dev's first-party, cookieless analytics, on three Worker routes in front of
// the static Cloudflare Pages site (which stays static: no _worker.js, no Functions).
//
//   POST /a/e             one event from /assets/analytics.js → 204
//   GET  /dl/<target>     count a download, 302 to it (src/targets.ts)
//   GET  /install.sh      the Pages file, byte for byte; a 200 GET is counted
//
// Every row goes to Workers Analytics Engine (pill_site_analytics, src/schema.ts).
// No cookies, no raw IPs, no full user agents, no request logs (wrangler.toml).
// Only the default export lives here: workerd reads each named export as an entrypoint.

import { type Ctx, type Env, handle } from "./worker.ts";

export default {
  fetch: (request: Request, env: Env, ctx: Ctx): Promise<Response> => handle(request, env, ctx),
};
