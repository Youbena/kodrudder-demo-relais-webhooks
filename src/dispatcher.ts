// Jalon 3 : retransmission vers les destinations (RM-05 à RM-08).
//  - T-11 `nextDelay` : base 10 s, facteur 2, jitter ±20 % appliqué au délai nominal (jamais cumulé).
//  - T-12 `signOutgoing` : X-Relay-Timestamp frais, X-Relay-Signature = HMAC-SHA256(secret, `${ts}.${corps}`) en hex (EC-06).
//  - T-13 `runDue` : livraisons dues verrouillées (FOR UPDATE SKIP LOCKED) ; compteur incrémenté et échéance posée dans
//    la même transaction, AVANT l'appel HTTP (EC-07) ; appel hors transaction, timeout 10 s ; 2xx = DELIVERED.
//  - T-14 : après la 6e tentative échouée, FAILED, jamais de 7e. Chaque destination est indépendante.
//  - T-15 `startDispatcher` : boucle setTimeout ; au démarrage, les livraisons PENDING échues sont reprises (RM-08).
import { createHmac } from "node:crypto";
import type { Destination } from "./config.js";
import type { Db } from "./db.js";

export const MAX_ATTEMPTS = 6;
export const BASE_DELAY_MS = 10_000;
export const ATTEMPT_TIMEOUT_MS = 10_000; // (H)

/** Délai avant la tentative suivante, après `attempt` tentatives (1 → 10 s, 2 → 20 s … 5 → 160 s), jitter ±20 %. */
export function nextDelay(attempt: number, random: () => number = Math.random): number {
  const nominal = BASE_DELAY_MS * 2 ** (attempt - 1);
  const jitter = 1 + (random() * 0.4 - 0.2);
  return Math.round(nominal * jitter);
}

export function signOutgoing(secret: string | null, body: Buffer, nowMs: number): Record<string, string> {
  if (!secret) return {}; // RM-07 : destination sans secret, aucun en-tête de signature
  const ts = String(Math.floor(nowMs / 1000));
  return { "X-Relay-Timestamp": ts, "X-Relay-Signature": createHmac("sha256", secret).update(`${ts}.`).update(body).digest("hex") };
}

export interface DispatcherDeps {
  db: Db;
  destinations: Destination[];
  fetch?: typeof fetch;
  now?: () => number;
  random?: () => number;
  batch?: number;
}

interface Claimed { id: string; destination: string; attempt_count: number; body: Buffer | Uint8Array }

/** Une passe : réserve les livraisons dues, puis les envoie hors transaction. Renvoie le nombre de tentatives faites. */
export async function runDue(deps: DispatcherDeps): Promise<number> {
  const now = deps.now ?? Date.now; const random = deps.random ?? Math.random; const send = deps.fetch ?? fetch;
  const byName = new Map(deps.destinations.map(d => [d.name, d]));

  // Réservation (EC-07) : la tentative est comptée et la prochaine échéance posée AVANT l'appel. Un arrêt pendant
  // l'appel laisse donc une tentative comptée, reprise à l'échéance (RM-08).
  const claimed = await deps.db.tx(async q => {
    // Arrêt après une 6e tentative comptée mais sans résultat : elle compte, la livraison passe à FAILED (RM-06, RM-08).
    await q.query(`UPDATE deliveries SET status = 'FAILED', next_attempt_at = NULL, last_error = coalesce(last_error, 'interrompue'), updated_at = now()
       WHERE status = 'PENDING' AND attempt_count >= ${MAX_ATTEMPTS} AND next_attempt_at <= to_timestamp($1 / 1000.0)`, [now()]);
    const due = await q.query<Claimed>(
      `SELECT d.id, d.destination, d.attempt_count, e.body FROM deliveries d JOIN events e ON e.id = d.event_id
       WHERE d.status = 'PENDING' AND d.attempt_count < ${MAX_ATTEMPTS} AND d.next_attempt_at <= to_timestamp($1 / 1000.0)
       ORDER BY d.next_attempt_at LIMIT $2 FOR UPDATE OF d SKIP LOCKED`,
      [now(), deps.batch ?? 50],
    );
    for (const d of due.rows) {
      const attempt = d.attempt_count + 1;
      const next = now() + (attempt < MAX_ATTEMPTS ? nextDelay(attempt, random) : ATTEMPT_TIMEOUT_MS * 3);
      await q.query("UPDATE deliveries SET attempt_count = $2, next_attempt_at = to_timestamp($3 / 1000.0), updated_at = now() WHERE id = $1", [d.id, attempt, next]);
      d.attempt_count = attempt;
    }
    return due.rows;
  });

  await Promise.all(claimed.map(async d => {
    const dest = byName.get(d.destination);
    const body = Buffer.from(d.body);
    let ok = false; let code: number | null = null; let error: string | null = null;
    if (!dest) error = "destination absente de la configuration";
    else {
      const ctrl = new AbortController(); const timer = setTimeout(() => ctrl.abort(), ATTEMPT_TIMEOUT_MS);
      try {
        const res = await send(dest.url, { method: "POST", body, signal: ctrl.signal, headers: { "content-type": "application/json", ...signOutgoing(dest.secret, body, now()) } });
        code = res.status; ok = res.status >= 200 && res.status < 300; // RM-06 : 3xx, 4xx, 5xx = échec
        if (!ok) error = `HTTP ${res.status}`;
      } catch (err) {
        error = ctrl.signal.aborted ? `délai de ${ATTEMPT_TIMEOUT_MS / 1000} s dépassé` : err instanceof Error ? err.message : String(err);
      } finally { clearTimeout(timer); }
    }
    if (ok) await deps.db.query("UPDATE deliveries SET status = 'DELIVERED', last_status_code = $2, last_error = NULL, updated_at = now() WHERE id = $1", [d.id, code]);
    else if (d.attempt_count >= MAX_ATTEMPTS) await deps.db.query("UPDATE deliveries SET status = 'FAILED', next_attempt_at = NULL, last_status_code = $2, last_error = $3, updated_at = now() WHERE id = $1", [d.id, code, error]);
    else await deps.db.query("UPDATE deliveries SET last_status_code = $2, last_error = $3, updated_at = now() WHERE id = $1", [d.id, code, error]);
  }));
  return claimed.length;
}

/** T-15 : boucle de planification. Une passe immédiate au démarrage reprend les livraisons PENDING échues (CA-24). */
export function startDispatcher(deps: DispatcherDeps & { intervalMs?: number; onError?: (err: unknown) => void }): { stop: () => Promise<void> } {
  let timer: NodeJS.Timeout | null = null; let running: Promise<unknown> = Promise.resolve(); let stopped = false;
  const tick = () => {
    running = runDue(deps).catch(err => deps.onError?.(err)).finally(() => { if (!stopped) timer = setTimeout(tick, deps.intervalMs ?? 1_000); });
  };
  tick();
  return { stop: async () => { stopped = true; if (timer) clearTimeout(timer); await running; } };
}
