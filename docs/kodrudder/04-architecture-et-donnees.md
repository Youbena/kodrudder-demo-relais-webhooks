### Stack retenue

| Couche | Choix | Raison | Alternative écartée |
|---|---|---|---|
| Runtime | Node.js 22, TypeScript | Imposé. | n/a |
| HTTP | Fastify, avec un parseur de corps brut (`Buffer`) pour `/webhooks/*` | Imposé. Le calcul HMAC exige les octets reçus (RM-02). | Parseur JSON par défaut : re-sérialise le corps, signature fausse. |
| Base | PostgreSQL 16 (H) | Imposé. Contrainte unique et transactions pour RM-03 et RM-04. | SQLite (D-06). |
| Accès | `pg` (Pool), SQL écrit à la main | Imposé, sans ORM. | Query builder : dépendance inutile pour 3 tables. |
| Migrations | Fichiers SQL numérotés (`migrations/001_init.sql`), appliqués au démarrage par un script maison | Imposé. Journal dans `schema_migrations`. | Outil tiers : inutile à cette échelle. |
| Tests | Vitest, `vi.useFakeTimers`, base PostgreSQL de test (conteneur) | Imposé pour Vitest. La base réelle couvre CA-11 et CA-24. | Mock de `pg` : ne prouve pas la contrainte unique. |
| CLI | Script Node.js (`ea`), appelle l'API d'administration avec `fetch` | Aucune base partagée, un seul chemin d'accès aux données. | CLI branchée directement sur la base. |
| Planification | Boucle `setTimeout` dans le processus, interrogeant `deliveries` sur `next_attempt_at` | D-04, D-12, un seul processus (RM-08). | File externe (X-04). |

### Composants

- **webhook-routes** : `POST /webhooks/stripe` et `/webhooks/github`, corps brut, limite 1 Mo.
- **signature** : vérifications HMAC Stripe (RM-01) et GitHub (RM-02), comparaison en temps constant.
- **ingest** : transaction unique insérant l'événement puis une livraison `PENDING` par destination, `ON CONFLICT DO NOTHING` (RM-03, RM-04).
- **dispatcher** : sélectionne les livraisons dues (`FOR UPDATE SKIP LOCKED`), envoie, signe avec `X-Relay-Timestamp` et `X-Relay-Signature` (RM-07), applique le backoff (RM-06), reprend au démarrage (RM-08).
- **admin-routes** : journal, détail, rejeu par destination, protégés par jeton Bearer (RM-10).
- **purge** : tâche quotidienne (RM-11).
- **config** : fournisseurs, secrets, destinations, jeton, lus au démarrage (D-02).
- **cli** : commandes `list`, `show`, `replay`.

### Modèle de données

Destinations et secrets viennent de la configuration (D-02), pas de la base : `deliveries.destination` stocke le nom de la destination, sans clé étrangère.

```sql
-- migrations/001_init.sql
CREATE TABLE events (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  provider      TEXT        NOT NULL,
  external_id   TEXT        NOT NULL,
  headers       JSONB       NOT NULL DEFAULT '{}'::jsonb,
  body          BYTEA       NOT NULL,
  status        TEXT        NOT NULL DEFAULT 'RECEIVED',
  received_at   TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- RM-03 : identifiant d'événement obligatoire, fournisseur connu
  CONSTRAINT events_provider_chk CHECK (provider IN ('stripe', 'github')),
  CONSTRAINT events_external_id_chk CHECK (length(external_id) > 0),
  -- RM-03 : clé de déduplication unique ; garantit un seul insert sous concurrence (CA-11)
  CONSTRAINT events_dedup_uq UNIQUE (provider, external_id),
  -- Statuts de la section des règles : l'événement ne porte que RECEIVED
  CONSTRAINT events_status_chk CHECK (status = 'RECEIVED'),
  -- RM-04 : limite de corps 1 Mo
  CONSTRAINT events_body_size_chk CHECK (octet_length(body) <= 1048576)
);

-- RM-11 : purge par date de réception
CREATE INDEX events_received_at_idx ON events (received_at);

CREATE TABLE deliveries (
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id         BIGINT      NOT NULL REFERENCES events (id) ON DELETE CASCADE, -- RM-11 : purge des livraisons avec l'événement
  destination      TEXT        NOT NULL,
  status           TEXT        NOT NULL DEFAULT 'PENDING',
  attempt_count    INTEGER     NOT NULL DEFAULT 0,
  next_attempt_at  TIMESTAMPTZ,
  last_status_code INTEGER,
  last_error       TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- RM-05 : une livraison par destination et par événement, statut propre
  CONSTRAINT deliveries_event_dest_uq UNIQUE (event_id, destination),
  -- Statuts de la section des règles : PENDING, DELIVERED, FAILED
  CONSTRAINT deliveries_status_chk CHECK (status IN ('PENDING', 'DELIVERED', 'FAILED')),
  -- RM-06 : 6 tentatives au total, jamais de 7e
  CONSTRAINT deliveries_attempts_chk CHECK (attempt_count BETWEEN 0 AND 6),
  -- RM-08 : une livraison PENDING a toujours une échéance, sinon la reprise la perdrait
  CONSTRAINT deliveries_pending_due_chk CHECK (status <> 'PENDING' OR next_attempt_at IS NOT NULL),
  -- RM-06 : FAILED n'existe qu'après épuisement des 6 tentatives
  CONSTRAINT deliveries_failed_chk CHECK (status <> 'FAILED' OR attempt_count = 6)
);

-- RM-08 : le dispatcher et la reprise au démarrage ne lisent que les livraisons PENDING
CREATE INDEX deliveries_due_idx ON deliveries (next_attempt_at) WHERE status = 'PENDING';
-- BE-08 : filtre du journal par statut, détail par événement
CREATE INDEX deliveries_status_idx ON deliveries (status);
CREATE INDEX deliveries_event_idx ON deliveries (event_id);
```

Cas à garder en code, non exprimables en contrainte :

- **Rejeu (RM-09)** : `UPDATE deliveries SET status = 'PENDING', attempt_count = 0, next_attempt_at = now()`. Les contraintes `deliveries_pending_due_chk` et `deliveries_failed_chk` l'acceptent.
- **Purge (RM-11)** : `DELETE FROM events WHERE received_at < now() - interval '30 days' AND NOT EXISTS (SELECT 1 FROM deliveries d WHERE d.event_id = events.id AND d.status = 'PENDING')`.
- **Statut agrégé** : calculé à la lecture par `GROUP BY`, jamais stocké.
- **Index implicites** : `events_dedup_uq` et `deliveries_event_dest_uq` créent leurs propres index.
