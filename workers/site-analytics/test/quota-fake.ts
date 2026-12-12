// An in-memory EmailQuota for the tests: the real class over node:sqlite, behind a fake
// Durable Object namespace that records what the Worker asked.

import { DatabaseSync, type SQLInputValue } from "node:sqlite";

import { EmailQuota, type QuotaNamespace, type QuotaRequest, type QuotaState, type Sql } from "../src/quota.ts";

export function memoryState(): { state: QuotaState; db: DatabaseSync; transactions: () => number; alarms: number[] } {
  const db = new DatabaseSync(":memory:");
  let transactions = 0;
  const alarms: number[] = [];
  const setAlarm = async (t: number): Promise<void> => void alarms.push(t);
  const sql: Sql = {
    exec: (query, ...bindings) => {
      const rows = db.prepare(query).all(...(bindings as SQLInputValue[]));
      return { toArray: () => rows as Record<string, unknown>[] };
    },
  };
  const transactionSync = <T>(fn: () => T): T => {
    transactions++;
    db.exec("BEGIN");
    try {
      const out = fn();
      db.exec("COMMIT");
      return out;
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  };
  return { state: { storage: { sql, transactionSync, setAlarm } }, db, transactions: () => transactions, alarms };
}

export type QuotaFailure = "throw" | "status" | "garbage";

export function quotaNamespace(failure?: QuotaFailure) {
  const { state, db } = memoryState();
  const object = new EmailQuota(state, {});
  const names: string[] = [];
  const asked: QuotaRequest[] = [];
  const bodies: string[] = [];
  const ns: QuotaNamespace = {
    idFromName: (name) => {
      names.push(name);
      return `id:${name}`;
    },
    get: () => ({
      fetch: async (input, init) => {
        if (failure === "throw") throw new Error("Durable Object reset");
        if (failure === "status") return new Response("overloaded", { status: 500 });
        if (failure === "garbage") return new Response('{"verdict":"maybe"}', { status: 200 });
        bodies.push(String(init.body));
        asked.push(JSON.parse(String(init.body)) as QuotaRequest);
        return object.fetch(new Request(input, init));
      },
    }),
  };
  const count = (day: string, bucket: string): number =>
    Number((db.prepare("SELECT n FROM counts WHERE day = ? AND bucket = ?").get(day, bucket) as { n?: number } | undefined)?.n ?? 0);
  return { ns, names, asked, bodies, count, db };
}
