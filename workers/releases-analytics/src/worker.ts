// The Worker itself (`index.ts` is only its entry point): the
// releases-pill-dev R2 bucket, served byte for byte with its own HTTP
// metadata, through the edge cache, with ranges and conditional requests;
// and one Analytics Engine data point per channel check, What's New check,
// install script fetch and download.
//
// Nothing here logs. The client's address only ever leaves `hash.ts` as a
// keyed hash: three that rotate, and for a Hub's update checks alone one that
// does not.

import { classify, countable, countryOf, inHubCohort, objectKey, recordUserAgent, type Classified, type Kind } from "./classify.ts";
import { cohortHash, periodHashes } from "./hash.ts";
import { evaluatePreconditions, fallbackCacheControl, ifRangeMatches, parseRange, withSecurityHeaders } from "./http.ts";

// The parts of the bindings this Worker uses, written out so the tests can
// stand in for them (`bindings-check.ts` proves the real ones fit).

export interface StoredObject {
  size: number;
  /** The bare ETag, for `onlyIf.etagMatches`. */
  etag: string;
  httpEtag: string;
  uploaded: Date;
  writeHttpMetadata(headers: Headers): void;
}

export interface StoredObjectBody extends StoredObject {
  body: ReadableStream;
}

export interface Bucket {
  head(key: string): Promise<StoredObject | null>;
  get(
    key: string,
    options?: { range?: { offset: number; length?: number }; onlyIf?: { etagMatches: string } },
  ): Promise<StoredObject | StoredObjectBody | null>;
}

export interface DataPoint {
  indexes: string[];
  blobs: string[];
  doubles: number[];
}

export interface Analytics {
  writeDataPoint(point: DataPoint): void;
}

export interface EdgeCache {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
}

export interface Context {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException?(): void;
}

export interface Env {
  RELEASES_BUCKET: Bucket;
  RELEASES_ANALYTICS?: Analytics;
  /** Keys the daily, weekly and monthly address hashes. */
  RELEASES_SALT?: string;
  /** Keys the Hub cohort hash, and nothing else: never the value of `RELEASES_SALT`. */
  RELEASES_COHORT_SALT?: string;
}

/** The Cache API stores up to 512 MiB per object. */
export const MAX_CACHED_BYTES = 512 * 1024 * 1024;

/** A 206 from byte 0 counts as a download only when at least this long (or the whole object). */
export const MIN_COUNTED_RANGE = 64 * 1024;

interface Served {
  response: Response;
  /** The whole object's size, 0 when no body went out. */
  size: number;
  /** The first byte of a 206, else null. */
  rangeStart: number | null;
  /** How many bytes a 206 carries, else null. */
  rangeLength: number | null;
}

export async function handle(request: Request, env: Env, ctx: Context, cache: EdgeCache | null, now: () => Date = () => new Date()): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return plain(405, "Method Not Allowed", { allow: "GET, HEAD" });
  }
  const url = new URL(request.url);
  const key = objectKey(url.pathname);
  if (key === null) return plain(404, "Not Found");

  const target: Target = { bucket: env.RELEASES_BUCKET, key, info: classify(key), origin: url.origin };
  let served: Served;
  if (request.method === "HEAD") {
    served = await serveHead(target, request);
  } else {
    const range = request.headers.get("range");
    served =
      range !== null && /^\s*bytes\s*=/i.test(range)
        ? await serveRange(target, request, range, cache, ctx)
        : await serveWhole(target, request, cache, ctx);
  }

  if (request.method === "GET") {
    const info = target.info;
    // Bots, scanners, prefetches, Pill's own CI and dev builds: served the same, never counted.
    if (info.kind !== null && counts(info.kind, served) && countable(request.headers, cfOf(request))) {
      ctx.waitUntil(record(env, request, info, info.kind, served, now()).catch(() => undefined));
    }
  }
  return served.response;
}

/** Cloudflare's `request.cf`, as far as this Worker reads it. */
interface Cf {
  country?: unknown;
  botManagement?: { verifiedBot?: unknown };
}
const cfOf = (request: Request): Cf | undefined => (request as unknown as { cf?: Cf }).cf;

/** What a request reads: the bucket, the key and what the key is. */
interface Target {
  bucket: Bucket;
  key: string;
  info: Classified;
  origin: string;
}

/**
 * Whether a GET counts: a download only for a 200 or for a 206 from byte 0
 * at least 64 KiB long (or the whole object), so neither a resumable or
 * parallel downloader's later chunks nor a 1-byte probe count again; a check
 * or install script for a 200 or a 304 (a hub told its copy is current is
 * still a live hub).
 */
function counts(kind: Kind, served: Served): boolean {
  const status = served.response.status;
  if (status === 200) return true;
  if (status === 206) {
    return served.rangeStart === 0 && (served.rangeLength ?? 0) >= Math.min(served.size, MIN_COUNTED_RANGE);
  }
  return status === 304 && kind !== "artifact_download";
}

async function record(env: Env, request: Request, info: Classified, kind: Kind, served: Served, at: Date): Promise<void> {
  const analytics = env.RELEASES_ANALYTICS;
  if (!analytics) return;
  const cf = cfOf(request);
  const ip = request.headers.get("cf-connecting-ip");
  const userAgent = request.headers.get("user-agent");
  const hashes = await periodHashes(env.RELEASES_SALT, ip, at);
  const cohort = inHubCohort(kind, userAgent) ? await cohortHash(env.RELEASES_COHORT_SALT, ip) : "";
  // The column layout is a contract with the growth collector's SQL: never
  // reorder, only append.
  analytics.writeDataPoint({
    indexes: [kind],
    blobs: [
      kind,
      info.channel,
      info.version,
      info.os,
      info.arch,
      info.format,
      recordUserAgent(info, userAgent),
      countryOf(cf?.country),
      hashes.day,
      hashes.week,
      hashes.month,
      info.artifactName,
      cohort,
    ],
    doubles: [served.size, served.response.status],
  });
}

function hasBody(object: StoredObject | StoredObjectBody): object is StoredObjectBody {
  return "body" in object && object.body !== undefined && object.body !== null;
}

/**
 * The object's stored HTTP metadata, plus validators, a default
 * Cache-Control and the security headers (which win over stored metadata).
 */
function objectHeaders(object: StoredObject, info: Classified): Headers {
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  if (!headers.has("cache-control")) headers.set("cache-control", fallbackCacheControl(info.kind));
  headers.set("etag", object.httpEtag);
  headers.set("last-modified", object.uploaded.toUTCString());
  headers.set("accept-ranges", "bytes");
  return withSecurityHeaders(headers);
}

/**
 * A body as stored. With a Content-Encoding the bytes are already encoded:
 * `encodeBody: "manual"` stops the runtime encoding them a second time.
 */
function bodyResponse(body: ReadableStream | null, status: number, headers: Headers): Response {
  const init: ResponseInit & { encodeBody?: "manual" } = { status, headers };
  if (headers.has("content-encoding")) init.encodeBody = "manual";
  return new Response(body, init);
}

function plain(status: number, text: string, extra: Record<string, string> = {}): Response {
  const headers = new Headers({ "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", ...extra });
  return new Response(`${text}\n`, { status, headers: withSecurityHeaders(headers) });
}

/** A 304 carries the validators, cache lifetime and security headers; a 412 is `plain`. */
function preconditionFailed(status: 304 | 412, headers: Headers): Served {
  if (status === 412) return { response: plain(412, "Precondition Failed"), size: 0, rangeStart: null, rangeLength: null };
  const out = new Headers();
  for (const name of ["etag", "last-modified", "cache-control", "expires"]) {
    const value = headers.get(name);
    if (value !== null) out.set(name, value);
  }
  return { response: new Response(null, { status: 304, headers: withSecurityHeaders(out) }), size: 0, rangeStart: null, rangeLength: null };
}

const notFound = (): Served => ({ response: plain(404, "Not Found"), size: 0, rangeStart: null, rangeLength: null });

async function serveHead({ bucket, key, info }: Target, request: Request): Promise<Served> {
  const object = await bucket.head(key);
  if (object === null) return notFound();
  const headers = objectHeaders(object, info);
  const pre = evaluatePreconditions(request.headers, object.httpEtag, object.uploaded);
  if (pre !== null) return preconditionFailed(pre, headers);
  headers.set("content-length", String(object.size));
  return { response: bodyResponse(null, 200, headers), size: 0, rangeStart: null, rangeLength: null };
}

/**
 * The edge cache key: the decoded key, re-encoded segment by segment, so
 * neither a query string nor another spelling of the same path (`%2D`,
 * `%76`) can force another R2 read.
 */
function cacheKey({ origin, key }: Target): Request {
  return new Request(`${origin}/${key.split("/").map(encodeURIComponent).join("/")}`, { method: "GET" });
}

/**
 * Only release binaries go in the edge cache: they never change once
 * published. Manifests, signatures, checksums and channel files are
 * rewritten in place (re-signs, publishes) and must always be read fresh,
 * so a `.json` and its `.sig` are never served from two different moments.
 */
function edgeCacheable({ info }: Target): boolean {
  return info.kind === "artifact_download";
}

function cacheable(object: StoredObject, headers: Headers): boolean {
  const control = (headers.get("cache-control") ?? "").toLowerCase();
  return (
    object.size <= MAX_CACHED_BYTES &&
    !headers.has("content-encoding") &&
    !/(?:^|[\s,])(?:no-store|private|no-cache)(?:$|[\s,=])/.test(control)
  );
}

async function serveWhole(target: Target, request: Request, edge: EdgeCache | null, ctx: Context): Promise<Served> {
  const { bucket, key, info } = target;
  const cache = edgeCacheable(target) ? edge : null;
  const edgeKey = cacheKey(target);
  if (cache !== null) {
    const hit = await cache.match(edgeKey).catch(() => undefined);
    if (hit !== undefined && hit.status === 200) {
      const etag = hit.headers.get("etag");
      const modified = hit.headers.get("last-modified");
      const pre = evaluatePreconditions(request.headers, etag, modified === null ? null : new Date(modified));
      const size = Number(hit.headers.get("content-length") ?? "0");
      if (pre !== null) {
        await hit.body?.cancel().catch(() => undefined);
        return preconditionFailed(pre, hit.headers);
      }
      // Re-headed, not passed through: an entry cached before a security
      // header was added or changed still goes out with today's values.
      // No encodeBody needed: cacheable() never stores a content-encoding.
      const response = new Response(hit.body, { status: 200, headers: withSecurityHeaders(new Headers(hit.headers)) });
      return { response, size: Number.isFinite(size) ? size : 0, rangeStart: null, rangeLength: null };
    }
    if (hit !== undefined) await hit.body?.cancel().catch(() => undefined);
  }

  // Preconditions are checked here, not by R2: R2's own header parser throws
  // on a malformed If-None-Match and misreads a malformed date.
  const object = await bucket.get(key);
  if (object === null) return notFound();
  const headers = objectHeaders(object, info);
  if (!hasBody(object)) return notFound();
  const pre = evaluatePreconditions(request.headers, object.httpEtag, object.uploaded);
  if (pre !== null) {
    await object.body.cancel().catch(() => undefined);
    return preconditionFailed(pre, headers);
  }
  headers.set("content-length", String(object.size));
  const response = bodyResponse(object.body, 200, headers);
  if (cache !== null && cacheable(object, headers)) {
    ctx.waitUntil(cache.put(edgeKey, response.clone()).catch(() => undefined));
  }
  return { response, size: object.size, rangeStart: null, rangeLength: null };
}

/** Tries at a range before giving up on an object that keeps changing under it. */
const RANGE_ATTEMPTS = 2;

async function serveRange(target: Target, request: Request, rangeHeader: string, cache: EdgeCache | null, ctx: Context): Promise<Served> {
  const { bucket, key, info } = target;
  for (let attempt = 0; attempt < RANGE_ATTEMPTS; attempt++) {
    const meta = await bucket.head(key);
    if (meta === null) return notFound();
    const headers = objectHeaders(meta, info);
    const pre = evaluatePreconditions(request.headers, meta.httpEtag, meta.uploaded);
    if (pre !== null) return preconditionFailed(pre, headers);

    // A range of a representation the client no longer holds: send it whole.
    const ifRange = request.headers.get("if-range");
    if (ifRange !== null && !ifRangeMatches(ifRange, meta.httpEtag, meta.uploaded)) {
      return serveWhole(target, request, cache, ctx);
    }
    const range = parseRange(rangeHeader, meta.size);
    if (range === "ignore") return serveWhole(target, request, cache, ctx);
    if (range === "unsatisfiable") {
      return {
        response: plain(416, "Range Not Satisfiable", { "content-range": `bytes */${meta.size}` }),
        size: 0,
        rangeStart: null,
        rangeLength: null,
      };
    }

    // Pinned to the ETag just read: an object replaced in between gives no
    // body rather than bytes from another version under these headers.
    const length = range.end - range.start + 1;
    const object = await bucket.get(key, { range: { offset: range.start, length }, onlyIf: { etagMatches: meta.etag } });
    if (object === null) return notFound();
    if (!hasBody(object)) continue;
    headers.set("content-range", `bytes ${range.start}-${range.end}/${meta.size}`);
    headers.set("content-length", String(length));
    return { response: bodyResponse(object.body, 206, headers), size: meta.size, rangeStart: range.start, rangeLength: length };
  }
  return { response: plain(412, "Precondition Failed"), size: 0, rangeStart: null, rangeLength: null };
}
