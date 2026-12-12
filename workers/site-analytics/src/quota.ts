// EmailQuota: the daily caps on POST /a/send-link, in one SQLite-backed Durable Object
// (wrangler.toml binds it as EMAIL_QUOTA; the Worker always talks to idFromName("global")).
//
// EMAIL_LIMITER (3 a minute) stops bursts; this stops the slow drip a per-minute limiter
// lets through: at most 90 emails a UTC day in all, 10 per client, 3 per recipient. Only
// keyed HMACs (24 hex, src/email.ts) are stored, never an address or an IP, and every row
// is deleted on the first request of the next UTC day, so no key outlives its day.
//
// Written without `cloudflare:workers` so node --test can load it: a Durable Object
// class needs only a constructor(state, env) and fetch().

export const GLOBAL_DAILY_CAP = 90;
export const IP_DAILY_CAP = 10;
export const RCPT_DAILY_CAP = 3;

/** "ok", or the cap that refused: "global" → 503, "ip" / "rcpt" → 429. */
export type QuotaVerdict = "ok" | "global" | "ip" | "rcpt";

export interface QuotaRequest {
  /** The UTC day, YYYY-MM-DD. */
  day: string;
  /** clientKey(): 24 hex. */
  ipKey: string;
  /** recipientKey(): 24 hex. */
  rcptKey: string;
}

/** As much of Durable Object SQLite (ctx.storage.sql) as this uses. */
export interface Sql {
  exec(query: string, ...bindings: unknown[]): { toArray(): Record<string, unknown>[] };
}
export interface QuotaState {
  storage: { sql: Sql; transactionSync?<T>(fn: () => T): T };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const KEY = /^[0-9a-f]{24}$/;

/** The body as a QuotaRequest, or undefined when it is not one. */
export function asQuotaRequest(v: unknown): QuotaRequest | undefined {
  if (typeof v !== "object" || v === null) return undefined;
  const { day, ipKey, rcptKey } = v as Record<string, unknown>;
  if (typeof day !== "string" || !DAY.test(day)) return undefined;
  if (typeof ipKey !== "string" || !KEY.test(ipKey)) return undefined;
  if (typeof rcptKey !== "string" || !KEY.test(rcptKey)) return undefined;
  return { day, ipKey, rcptKey };
}

export function createSchema(sql: Sql): void {
  sql.exec("CREATE TABLE IF NOT EXISTS counts (day TEXT NOT NULL, bucket TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, bucket))");
}

/**
 * One check-and-increment, synchronous so nothing interleaves in the object: earlier
 * days are pruned, then the three caps are read, and only when all three pass are all
 * three counters raised. A refused request (an IP or recipient over its cap) never
 * spends the global allowance.
 */
export function checkAndCount(sql: Sql, { day, ipKey, rcptKey }: QuotaRequest): QuotaVerdict {
  sql.exec("DELETE FROM counts WHERE day < ?", day);
  const count = (bucket: string): number =>
    Number(sql.exec("SELECT n FROM counts WHERE day = ? AND bucket = ?", day, bucket).toArray()[0]?.n ?? 0);
  const buckets = { global: "global", ip: `ip:${ipKey}`, rcpt: `rcpt:${rcptKey}` };
  if (count(buckets.global) >= GLOBAL_DAILY_CAP) return "global";
  if (count(buckets.ip) >= IP_DAILY_CAP) return "ip";
  if (count(buckets.rcpt) >= RCPT_DAILY_CAP) return "rcpt";
  for (const bucket of Object.values(buckets)) {
    sql.exec("INSERT INTO counts (day, bucket, n) VALUES (?, ?, 1) ON CONFLICT (day, bucket) DO UPDATE SET n = n + 1", day, bucket);
  }
  return "ok";
}

const answer = (body: Record<string, unknown>, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export class EmailQuota {
  readonly #state: QuotaState;

  constructor(state: QuotaState, _env: unknown) {
    this.#state = state;
    createSchema(state.storage.sql);
  }

  /** POST a QuotaRequest → 200 { verdict }; anything else 400 / 405. */
  async fetch(request: Request): Promise<Response> {
    if (request.method !== "POST") return answer({ error: "method" }, 405);
    let req: QuotaRequest | undefined;
    try {
      req = asQuotaRequest(await request.json());
    } catch {
      req = undefined;
    }
    if (!req) return answer({ error: "bad request" }, 400);
    const valid = req;
    const { storage } = this.#state;
    const run = () => checkAndCount(storage.sql, valid);
    const verdict = storage.transactionSync ? storage.transactionSync(run) : run();
    return answer({ verdict });
  }
}

/** The DurableObjectNamespace binding, as far as the Worker uses it. */
export interface QuotaNamespace {
  idFromName(name: string): unknown;
  get(id: never): { fetch(input: string, init: RequestInit): Promise<Response> };
}

/**
 * Asks the global EmailQuota. Any failure (no binding, a throw, a non-200, an answer
 * that is no verdict) is undefined, and the caller refuses: the caps fail closed.
 */
export async function askQuota(ns: QuotaNamespace | undefined, req: QuotaRequest): Promise<QuotaVerdict | undefined> {
  if (!ns) return undefined;
  try {
    const stub = ns.get(ns.idFromName("global") as never);
    const response = await stub.fetch("https://email-quota/check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(req),
    });
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => {});
      return undefined;
    }
    const { verdict } = (await response.json()) as { verdict?: unknown };
    return verdict === "ok" || verdict === "global" || verdict === "ip" || verdict === "rcpt" ? verdict : undefined;
  } catch {
    return undefined;
  }
}
