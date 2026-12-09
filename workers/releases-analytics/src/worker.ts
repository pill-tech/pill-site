// The Worker itself (`index.ts` is only its entry point): the
// releases-pill-dev R2 bucket, served byte for byte with its own HTTP
// metadata, through the edge cache, with ranges and conditional requests;
// and one Analytics Engine data point per channel check, What's New check,
// install script fetch and download.
//
// Nothing here logs. The client's address only ever leaves `hash.ts` as a
// rotating keyed hash.

import { classify, countryOf, objectKey, parseUserAgent, type Classified, type Kind } from "./classify.ts";
import { periodHashes } from "./hash.ts";
import { evaluatePreconditions, fallbackCacheControl, ifRangeMatches, parseRange } from "./http.ts";

// The parts of the bindings this Worker uses, written out so the tests can
// stand in for them (`bindings-check.ts` proves the real ones fit).

export interface StoredObject {
  size: number;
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
    options?: { range?: { offset: number; length?: number }; onlyIf?: Headers },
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
}

export interface Env {
  RELEASES_BUCKET: Bucket;
  RELEASES_ANALYTICS?: Analytics;
  RELEASES_SALT?: string;
}

/** The Cache API stores up to 512 MiB per object. */
export const MAX_CACHED_BYTES = 512 * 1024 * 1024;

interface Served {
  response: Response;
  /** The whole object's size, 0 when no body went out. */
  size: number;
  /** The first byte of a 206, else null. */
  rangeStart: number | null;
}

export async function handle(request: Request, env: Env, ctx: Context, cache: EdgeCache | null, now: () => Date = () => new Date()): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return plain(405, "Method Not Allowed", { allow: "GET, HEAD" });
  }
  const url = new URL(request.url);
  const key = objectKey(url.pathname);
  if (key === null) return plain(404, "Not Found");

  const bucket = env.RELEASES_BUCKET;
  let served: Served;
  if (request.method === "HEAD") {
    served = await serveHead(bucket, key, request);
  } else {
    const range = request.headers.get("range");
    served =
      range !== null && /^\s*bytes\s*=/i.test(range)
        ? await serveRange(bucket, key, request, range, cache, url, ctx)
        : await serveWhole(bucket, key, request, cache, url, ctx);
  }

  if (request.method === "GET") {
    const info = classify(key);
    if (info.kind !== null && counts(info.kind, served)) {
      ctx.waitUntil(record(env, request, info, info.kind, served, now()).catch(() => undefined));
    }
  }
  return served.response;
}

/**
 * Whether a GET counts: a download only for a 200 or for a 206 from byte 0
 * (so a resumable or parallel downloader's later chunks are not counted
 * again); a check or install script for a 200 or a 304 (a hub told its copy
 * is current is still a live hub).
 */
function counts(kind: Kind, served: Served): boolean {
  const status = served.response.status;
  if (status === 200 || (status === 206 && served.rangeStart === 0)) return true;
  return status === 304 && kind !== "artifact_download";
}

async function record(env: Env, request: Request, info: Classified, kind: Kind, served: Served, at: Date): Promise<void> {
  const analytics = env.RELEASES_ANALYTICS;
  if (!analytics) return;
  const cf = (request as unknown as { cf?: { country?: unknown } }).cf;
  const hashes = await periodHashes(env.RELEASES_SALT, request.headers.get("cf-connecting-ip"), at);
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
      parseUserAgent(request.headers.get("user-agent")),
      countryOf(cf?.country),
      hashes.day,
      hashes.week,
      hashes.month,
      info.artifactName,
    ],
    doubles: [served.size, served.response.status],
  });
}

function hasBody(object: StoredObject | StoredObjectBody): object is StoredObjectBody {
  return "body" in object && object.body !== undefined && object.body !== null;
}

/** The object's stored HTTP metadata, plus validators and a default Cache-Control. */
function objectHeaders(object: StoredObject, key: string): Headers {
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  if (!headers.has("cache-control")) headers.set("cache-control", fallbackCacheControl(key));
  headers.set("etag", object.httpEtag);
  headers.set("last-modified", object.uploaded.toUTCString());
  headers.set("accept-ranges", "bytes");
  return headers;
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
  return new Response(`${text}\n`, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", ...extra },
  });
}

/** A 304 carries the validators and cache lifetime; a 412 nothing. */
function preconditionFailed(status: 304 | 412, headers: Headers): Served {
  if (status === 412) return { response: plain(412, "Precondition Failed"), size: 0, rangeStart: null };
  const out = new Headers();
  for (const name of ["etag", "last-modified", "cache-control", "expires"]) {
    const value = headers.get(name);
    if (value !== null) out.set(name, value);
  }
  return { response: new Response(null, { status: 304, headers: out }), size: 0, rangeStart: null };
}

const notFound = (): Served => ({ response: plain(404, "Not Found"), size: 0, rangeStart: null });

async function serveHead(bucket: Bucket, key: string, request: Request): Promise<Served> {
  const object = await bucket.head(key);
  if (object === null) return notFound();
  const headers = objectHeaders(object, key);
  const pre = evaluatePreconditions(request.headers, object.httpEtag, object.uploaded);
  if (pre !== null) return preconditionFailed(pre, headers);
  headers.set("content-length", String(object.size));
  return { response: bodyResponse(null, 200, headers), size: 0, rangeStart: null };
}

/** The edge cache key: the path alone, so a query string cannot force an R2 read. */
function cacheKey(url: URL): Request {
  return new Request(`${url.origin}${url.pathname}`, { method: "GET" });
}

function cacheable(object: StoredObject, headers: Headers): boolean {
  const control = (headers.get("cache-control") ?? "").toLowerCase();
  return (
    object.size <= MAX_CACHED_BYTES &&
    !headers.has("content-encoding") &&
    !/(?:^|[\s,])(?:no-store|private|no-cache)(?:$|[\s,=])/.test(control)
  );
}

async function serveWhole(bucket: Bucket, key: string, request: Request, cache: EdgeCache | null, url: URL, ctx: Context): Promise<Served> {
  const edgeKey = cacheKey(url);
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
      return { response: hit, size: Number.isFinite(size) ? size : 0, rangeStart: null };
    }
    if (hit !== undefined) await hit.body?.cancel().catch(() => undefined);
  }

  const object = await bucket.get(key, { onlyIf: request.headers });
  if (object === null) return notFound();
  const headers = objectHeaders(object, key);
  if (!hasBody(object)) {
    // R2 found a precondition false. Which one decides 304 or 412.
    const pre =
      evaluatePreconditions(request.headers, object.httpEtag, object.uploaded) ??
      (request.headers.has("if-none-match") || request.headers.has("if-modified-since") ? 304 : 412);
    return preconditionFailed(pre, headers);
  }
  headers.set("content-length", String(object.size));
  const response = bodyResponse(object.body, 200, headers);
  if (cache !== null && cacheable(object, headers)) {
    ctx.waitUntil(cache.put(edgeKey, response.clone()).catch(() => undefined));
  }
  return { response, size: object.size, rangeStart: null };
}

async function serveRange(
  bucket: Bucket,
  key: string,
  request: Request,
  rangeHeader: string,
  cache: EdgeCache | null,
  url: URL,
  ctx: Context,
): Promise<Served> {
  const meta = await bucket.head(key);
  if (meta === null) return notFound();
  const headers = objectHeaders(meta, key);
  const pre = evaluatePreconditions(request.headers, meta.httpEtag, meta.uploaded);
  if (pre !== null) return preconditionFailed(pre, headers);

  // A range of a representation the client no longer holds: send it whole.
  const ifRange = request.headers.get("if-range");
  if (ifRange !== null && !ifRangeMatches(ifRange, meta.httpEtag, meta.uploaded)) {
    return serveWhole(bucket, key, request, cache, url, ctx);
  }
  const range = parseRange(rangeHeader, meta.size);
  if (range === "ignore") return serveWhole(bucket, key, request, cache, url, ctx);
  if (range === "unsatisfiable") {
    return {
      response: plain(416, "Range Not Satisfiable", { "content-range": `bytes */${meta.size}` }),
      size: 0,
      rangeStart: null,
    };
  }

  const length = range.end - range.start + 1;
  const object = await bucket.get(key, { range: { offset: range.start, length } });
  if (object === null || !hasBody(object)) return notFound();
  headers.set("content-range", `bytes ${range.start}-${range.end}/${meta.size}`);
  headers.set("content-length", String(length));
  return { response: bodyResponse(object.body, 206, headers), size: meta.size, rangeStart: range.start };
}
