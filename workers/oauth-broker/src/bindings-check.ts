// Compile-time only (never imported, so never bundled): the only Cloudflare bindings this
// Worker has, its two rate limiters, fit the narrow interface `worker.ts` and its tests are
// written against. `npm run typecheck` fails if they drift apart.

imported, so never bundled): the only Cloudflare bindings this
// Worker has, its two rate limiters, fit the narrow interface `worker.ts` and its tests are written against. `npm run typecheck`
// fails if they drift apart.

import type { Env } from "./worker.ts";

export const limitersFit = (OAUTH_LIMITER: RateLimit, OAUTH_TOKEN_LIMITER: RateLimit): Env => ({ OAUTH_LIMITER, OAUTH_TOKEN_LIMITER });
