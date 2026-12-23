// oauth.pill.dev: Pill's stateless OAuth broker. Intuit gives QuickBooks Online access
// only to confidential clients (a client secret and an HTTPS redirect URI), and a secret
// cannot ship in open-source software people run themselves. This Worker holds it.
//
//   GET  /health             is it up
//   GET  /intuit/client      the public half: client ID, redirect URI, scopes
//   GET  /intuit/callback    Intuit's browser redirect, 302 to the Hub that asked
//   POST /intuit/token       code -> tokens
//   POST /intuit/refresh     refresh token -> tokens
//   POST /intuit/revoke      end a grant
//
// Nothing is stored or logged, and no QuickBooks accounting API is ever called: the Hub
// calls those itself (src/worker.ts).
// workerd reads each named export as an entrypoint: only the default handler lives here.

import { type Env, handle } from "./worker.ts";

export default {
  fetch: (request: Request, env: Env): Promise<Response> => handle(request, env),
};
