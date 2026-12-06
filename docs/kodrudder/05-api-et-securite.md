### API d'administration

Toutes les routes `/admin/*` exigent `Authorization: Bearer <jeton>` (RM-10). Jeton absent ou faux : 401 (CA-36). Les réponses sont en JSON, au format d'erreur `{ "error": "<code>", "message": "<texte>" }`. Un jeton valide donne un 2xx (CA-37).

| Méthode | Chemin | Rôle autorisé | Entrée | Sortie | Erreurs | RM | CA |
|---|---|---|---|---|---|---|---|
| GET | `/admin/events` | Administration (jeton) | Query : `provider` (`stripe` ou `github`), `status` (`PENDING`, `DELIVERED`, `FAILED`), `from`, `to` (dates ISO 8601), `limit` (H : 50 par défaut, 200 max) | 200 : `{ items: [{ id, provider, external_id, received_at, status }] }`, `status` étant le statut agrégé | 400 filtre invalide, 401 | RM-05, RM-12 | CA-25 à CA-27, CA-36, CA-37 |
| GET | `/admin/events/:id` | Administration (jeton) | Chemin : `id` | 200 : événement + `deliveries: [{ destination, status, attempt_count, next_attempt_at, last_status_code, last_error }]` ; aucun secret, aucun en-tête de signature | 401, 404 | RM-05, RM-12 | CA-17, CA-26, CA-28 |
| POST | `/admin/events/:id/replay` | Administration (jeton) | Chemin : `id`. Query facultative : `destination` | 200 : `{ replayed: [{ destination, status: "PENDING" }] }` | 401, 404 événement inconnu, 409 destination retirée de la configuration | RM-09 | CA-29 à CA-33 |
| POST | `/webhooks/stripe` | Fournisseur (signature `Stripe-Signature`, pas de jeton) | Corps brut, `Stripe-Signature`. Limite 1 Mo | 200 sans corps utile | 400 signature, horodatage ou identifiant invalide, 413, 500 | RM-01, RM-03, RM-04 | CA-01 à CA-04, CA-08 à CA-14, CA-38 |
| POST | `/webhooks/github` | Fournisseur (signature `X-Hub-Signature-256`, pas de jeton) | Corps brut, `X-Hub-Signature-256`, `X-GitHub-Delivery`. Limite 1 Mo | 200 sans corps utile | 401 signature absente ou fausse, 400 identifiant absent, 413, 500 | RM-02, RM-03, RM-04 | CA-05 à CA-07, CA-09 à CA-14 |

Règles propres à l'API :

- Les routes `/webhooks/*` n'acceptent pas le jeton d'administration : un jeton sans signature valide donne 400 (CA-38).
- L'ordre de contrôle suit la table de décision : signature, fraîcheur, identifiant, déduplication, puis écriture.
- `replay` remet les livraisons visées en `PENDING`, compteur à 0, `next_attempt_at = now()`. Le corps brut d'origine est conservé (RM-09).
- Une livraison `PENDING` déjà due n'ouvre pas de seconde tentative : le dispatcher la prend une seule fois via `FOR UPDATE SKIP LOCKED` (CA-31).
- La CLI `ea` n'ajoute aucune route : `list`, `show` et `replay` appellent les trois routes d'administration ci-dessus (CA-34, CA-35).

### Intégrations externes

| Service | Usage | Point de défaillance | Comportement de repli |
|---|---|---|---|
| Stripe (émetteur) | Envoie les événements sur `/webhooks/stripe` | Relais injoignable, ou réponse 500 du relais | Stripe réessaie de son côté (RM-04). Les doublons sont absorbés par la clé `(provider, external_id)` (RM-03). |
| GitHub (émetteur) | Envoie les événements sur `/webhooks/github` | Relais injoignable, ou réponse 5xx | GitHub n'effectue pas de renvoi automatique (H, à vérifier dans sa documentation). Rejeu manuel depuis l'en-tête `X-GitHub-Delivery` du journal du fournisseur, hors relais. |
| Destinations internes (une ou plusieurs) | Reçoivent la retransmission, signée par le relais (RM-07) | Erreur réseau, délai de 10 s dépassé, réponse non 2xx | 6 tentatives, backoff 10 à 160 s avec jitter ±20 % (RM-06), puis `FAILED`. Rejeu manuel (RM-09). Destinations indépendantes (RM-05). |
| PostgreSQL | Stockage des événements et livraisons | Base indisponible en écriture | Réponse 500 au fournisseur, aucune livraison tentée (CA-12). Au redémarrage, reprise des `PENDING` (RM-08). |

### Sécurité et données personnelles

1. **Signatures entrantes.** Le HMAC est calculé sur les octets reçus, jamais sur un corps re-sérialisé. Comparaison en temps constant (`crypto.timingSafeEqual`) sur les deux fournisseurs (RM-01, RM-02). Tolérance Stripe de 300 s, jamais 0.
2. **Jeton d'administration.** Jeton statique en variable d'environnement, comparé en temps constant. Le processus refuse de démarrer sans jeton (RM-10, CA-39). Il ne figure ni dans les journaux ni dans les réponses.
3. **Secrets.** Secrets des fournisseurs et des destinations lus à la configuration seulement, jamais en base ni dans l'API (RM-12). Les en-têtes de signature entrants ne sont pas stockés. Les journaux applicatifs ne contiennent ni corps ni secret.
4. **Signature sortante.** Chaque tentative porte `X-Relay-Timestamp` frais et `X-Relay-Signature` calculé avec le secret de la destination, ce qui limite le rejeu par un tiers (RM-07, CA-22, CA-23). Destination sans secret : avertissement au démarrage.
5. **Données personnelles.** Les corps Stripe et GitHub peuvent contenir des données personnelles (email, nom, adresse), stockées telles que reçues (RM-12). Conservation limitée à 30 jours par la purge (RM-11). Base et sauvegardes chiffrées au repos, TLS en transit (H, à assurer par l'hébergeur). Accès à l'API réservé à l'équipe.
6. **Surface d'attaque.** Limite de corps à 1 Mo (413). `/admin/*` exposé sur un réseau interne ou derrière un proxy en liste d'adresses autorisées (H). Requêtes SQL toujours paramétrées via `pg`, aucune concaténation de chaînes issues de la requête.
