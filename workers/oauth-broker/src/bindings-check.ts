// Compile-time only (never imported, so never bundled): the real Cloudflare binding fits
// the narrow interface `worker.ts` and its tests are written against. `npm run typecheck`
// fails if they drift apart.

import type { RateLimit as Limiter } from "./worker.ts";

export const limiterFits = (binding: RateLimit): Limiter => binding;
