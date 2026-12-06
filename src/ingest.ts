// T-08 / RM-03, RM-04, RM-05 : une seule transaction insère l'événement puis une livraison PENDING par destination.
// Déduplication par la contrainte unique (provider, external_id) et ON CONFLICT DO NOTHING : jamais SELECT puis INSERT,
// qui casserait CA-11 sous concurrence. Un doublon ne crée aucune livraison.
import type { Db } from "./db.js";

export type Provider = "stripe" | "github";
export interface Incoming { provider: Provider; externalId: string; headers: Record<string, string>; body: Buffer }
export type IngestResult = { duplicate: true } | { duplicate: false; eventId: string; deliveries: number };

/** RM-12 : en-têtes conservés. Les en-têtes de signature ne sont jamais stockés. */
const KEPT_HEADERS = ["content-type", "user-agent", "x-github-event", "x-github-delivery", "x-github-hook-id"];
export function keptHeaders(all: Record<string, string | string[] | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of KEPT_HEADERS) { const v = all[k]; if (typeof v === "string") out[k] = v; }
  return out;
}

export async function ingest(db: Db, input: Incoming, destinations: string[]): Promise<IngestResult> {
  return db.tx(async q => {
    const ins = await q.query<{ id: string }>(
      `INSERT INTO events (provider, external_id, headers, body) VALUES ($1, $2, $3::jsonb, $4)
       ON CONFLICT (provider, external_id) DO NOTHING RETURNING id`,
      [input.provider, input.externalId, JSON.stringify(input.headers), input.body],
    );
    const row = ins.rows[0];
    if (!row) return { duplicate: true };
    for (const name of destinations) {
      await q.query("INSERT INTO deliveries (event_id, destination, next_attempt_at) VALUES ($1, $2, now())", [row.id, name]);
    }
    return { duplicate: false, eventId: String(row.id), deliveries: destinations.length };
  });
}
