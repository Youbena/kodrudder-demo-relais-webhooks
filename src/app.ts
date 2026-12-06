// T-09, T-10 : routes de webhooks. Corps brut (Buffer) limité à 1 Mo. Ordre de la table de décision du dossier :
// 413, signature, fraîcheur, identifiant, déduplication, écriture. Réponse 2xx seulement après le COMMIT (RM-04) ;
// aucune retransmission dans le chemin de la requête (D-08).
import Fastify, { type FastifyInstance } from "fastify";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { ingest, keptHeaders, type Provider } from "./ingest.js";
import { verifyGithub } from "./signature/github.js";
import { verifyStripe } from "./signature/stripe.js";

export interface AppDeps { config: Config; db: Db; now?: () => number }

export function buildApp(deps: AppDeps): FastifyInstance {
  const app = Fastify({ logger: false });
  const now = deps.now ?? (() => Date.now());

  app.register(async webhooks => {
    // Corps brut pour tout type de contenu : la signature porte sur les octets reçus (RM-02).
    webhooks.removeAllContentTypeParsers();
    webhooks.addContentTypeParser("*", { parseAs: "buffer", bodyLimit: deps.config.bodyLimit }, (_req, body, done) => done(null, body));

    const receive = async (provider: Provider, body: Buffer, externalId: string, headers: Record<string, string | string[] | undefined>) => {
      try {
        const r = await ingest(deps.db, { provider, externalId, headers: keptHeaders(headers), body }, deps.config.destinations.map(d => d.name));
        return { code: 200, payload: r.duplicate ? { ok: true, duplicate: true } : { ok: true, eventId: r.eventId } };
      } catch {
        // RM-04 : échec d'écriture, 500 pour que le fournisseur réessaie.
        return { code: 500, payload: { error: "write_failed" } };
      }
    };

    webhooks.post("/webhooks/stripe", async (req, reply) => {
      const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const sig = verifyStripe(req.headers["stripe-signature"] as string | undefined, body, deps.config.stripeSecret, Math.floor(now() / 1000));
      if (!sig.ok) return reply.code(400).send({ error: sig.reason });
      // EC-04 : corps non JSON ou sans `id` : 400.
      let id: unknown;
      try { id = (JSON.parse(body.toString("utf8")) as { id?: unknown }).id; } catch { return reply.code(400).send({ error: "invalid_json" }); }
      if (typeof id !== "string" || !id) return reply.code(400).send({ error: "missing_event_id" });
      const r = await receive("stripe", body, id, req.headers);
      return reply.code(r.code).send(r.payload);
    });

    webhooks.post("/webhooks/github", async (req, reply) => {
      const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      // Les événements « ping » envoyés à la création du webhook ne portent rien d'utile : on les accepte même sans
      // signature, pour que la configuration côté GitHub passe au vert du premier coup.
      const isPing = req.headers["x-github-event"] === "ping";
      const sig = verifyGithub(req.headers["x-hub-signature-256"] as string | undefined, body, deps.config.githubSecret);
      if (!sig.ok && !(isPing && sig.reason === "missing_header")) return reply.code(401).send({ error: sig.reason });
      const id = req.headers["x-github-delivery"];
      if (typeof id !== "string" || !id.trim()) return reply.code(400).send({ error: "missing_event_id" });
      const r = await receive("github", body, id.trim(), req.headers);
      return reply.code(r.code).send(r.payload);
    });
  });

  return app;
}
