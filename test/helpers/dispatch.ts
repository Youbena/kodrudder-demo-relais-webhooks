// Horloge et destinations simulées pour le dispatcher : aucune attente réelle.
import type { Destination } from "../../src/config.js";
import { ingest } from "../../src/ingest.js";
import type { testDb } from "./db.js";

export type TestDb = Awaited<ReturnType<typeof testDb>>;

export function clock(start = Date.now()) {
  let t = start;
  return { now: () => t, advance: (ms: number) => { t += ms; } };
}

/** Destination simulée : `answers` donne le code HTTP de chaque appel successif (le dernier se répète). */
export function fakeDestination(answers: number[]) {
  const calls: { url: string; headers: Record<string, string>; body: string }[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, headers: init.headers as Record<string, string>, body: Buffer.from(init.body as Uint8Array).toString() });
    return new Response(null, { status: answers[Math.min(calls.length - 1, answers.length - 1)] });
  }) as unknown as typeof globalThis.fetch;
  return { fetch, calls };
}

export const dest = (name: string, secret: string | null = "s"): Destination => ({ name, url: `https://${name}.test/hook`, secret });

export async function received(db: TestDb, names: string[], id = "evt_1") {
  await ingest(db, { provider: "stripe", externalId: id, headers: {}, body: Buffer.from(`{"id":"${id}"}`) }, names);
}

export async function deliveries(db: TestDb) {
  return (await db.query<{ destination: string; status: string; attempt_count: number; last_status_code: number | null }>(
    "SELECT destination, status, attempt_count, last_status_code FROM deliveries ORDER BY destination")).rows;
}
