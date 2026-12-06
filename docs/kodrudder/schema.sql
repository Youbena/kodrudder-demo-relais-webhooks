-- Schéma de « Relais de webhooks Stripe et GitHub avec rejeu »
-- Extrait par Kodrudder des blocs SQL du dossier. Les corrections de la relecture (EC-xx) qui touchent
-- le schéma sont décrites dans le plan de développement : appliquez-les dans vos migrations.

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
