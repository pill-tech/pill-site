// Compile-time only (never imported, so never bundled): the real Cloudflare
// bindings fit the narrow interfaces `worker.ts` and its tests are written
// against. `npm run typecheck` fails if they drift apart.

import type { Analytics, Bucket, Context, EdgeCache } from "./worker.ts";

export const bucketFits = (binding: R2Bucket): Bucket => binding;
export const analyticsFits = (binding: AnalyticsEngineDataset): Analytics => binding;
export const cacheFits = (cache: Cache): EdgeCache => cache;
export const contextFits = (ctx: ExecutionContext): Context => ctx;
