// releases.pill.dev entry point. workerd takes only handlers from the main
// module, so this file exports nothing but the default handler; the Worker
// itself is `worker.ts`.

import { handle, type Context, type EdgeCache, type Env } from "./worker.ts";

export default {
  fetch(request: Request, env: Env, ctx: Context): Promise<Response> {
    // Anything unexpected falls through to the bucket's own custom domain,
    // the serving path before this Worker, rather than a 500.
    ctx.passThroughOnException?.();
    const cache = (globalThis as unknown as { caches: { default: EdgeCache } }).caches.default;
    return handle(request, env, ctx, cache);
  },
};
