// Compile-time only (never imported, so never bundled): the real R2 binding fits the narrow,
// read-only interface src/releases.ts and the tests are written against.

import type { ReleasesBucket } from "./releases.ts";

export const bucketFits = (binding: R2Bucket): ReleasesBucket => binding;
