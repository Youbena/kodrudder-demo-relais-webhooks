### Résumé du produit

- Relais de webhooks pour une seule équipe. Il reçoit les événements Stripe et GitHub, vérifie la signature HMAC et écarte les doublons.
- Il enregistre l'événement dans PostgreSQL, puis le retransmet à chaque destination interne avec nouvelles tentatives et backoff exponentiel.
- Une API HTTP et une CLI d'administration permettent de consulter le journal et de rejouer un événement, par destination.

### Utilisateurs et résultat attendu

| ID | Utilisateur | Résultat attendu |
|---|---|---|
| U-01 | Développeur de l'équipe | Ne perd aucun événement quand un service interne est indisponible. |
| U-02 | Personne d'astreinte | Retrouve un événement et le rejoue en une commande CLI. |
| U-03 | Fournisseur (Stripe, GitHub) | Reçoit un 2xx rapide après l'enregistrement de l'événement. |

### Briques de stack choisies (H)

- Base : PostgreSQL (la stack l'impose ; SQLite écarté).
- Accès : `pg` et migrations SQL numérotées, sans ORM.
- Tests : Vitest, plus une base PostgreSQL de test.
- CLI : script Node.js appelant l'API d'administration.

### Décisions tranchées

| ID | Question | Décision retenue | Source |
|---|---|---|---|
| D-01 | Une ou plusieurs équipes ? | Une seule équipe : configuration unique, secrets et destinations définis au déploiement. | Utilisateur |
| D-02 | Où déclarer fournisseurs, secrets et destinations ? | Dans un fichier de configuration ou des variables d'environnement, modifiés puis redéployés. | Utilisateur |
| D-03 | Comportement avec plusieurs destinations ? | Chaque destination est indépendante : ses propres tentatives, son propre statut, rejeu possible par destination. | Utilisateur |
| D-04 | Hébergement et stockage ? | Un seul serveur ou conteneur, une base SQLite ou PostgreSQL, tentatives gérées dans le processus. | Utilisateur |
| D-05 | Durée de conservation ? | Conservation courte (par exemple 30 jours) avec purge automatique, pour limiter les données personnelles stockées. | Utilisateur |
| D-06 | Quelle base entre SQLite et PostgreSQL ? | PostgreSQL, seul choix compatible avec la stack imposée. | H |
| D-07 | Clé de déduplication ? | Unique sur (fournisseur, identifiant d'événement) : `event.id` pour Stripe, `X-GitHub-Delivery` pour GitHub. | H |
| D-08 | Quand répondre au fournisseur ? | 2xx après vérification et écriture en base, avant toute retransmission. GitHub enregistre un échec après 10 secondes et ne renvoie pas l'événement seul ([source](https://docs.github.com/en/webhooks/using-webhooks/handling-failed-webhook-deliveries)). | Fait |
| D-09 | Que faire d'une requête GitHub sans signature ? | La rejeter (401). L'en-tête est absent si aucun secret n'est configuré ([source](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries)). | Fait |
| D-10 | Comment signer les retransmissions ? | Le relais signe chaque tentative avec son propre HMAC et un horodatage frais. Les en-têtes fournisseur transmis gardent leur horodatage d'origine et expirent aux retries ([source](https://anyhook.net/blog/webhook-signature-verification-guide)). | H |
| D-11 | Tolérance d'horodatage Stripe ? | 300 secondes, valeur par défaut des bibliothèques Stripe, jamais 0 ([source](https://appliedaitutorials.com/2026/08/05/verify-stripe-webhooks/)). | Fait |
| D-12 | Politique de retry ? | 6 tentatives, délai de base 10 s, facteur 2, jitter ; état en base, reprise au démarrage du processus. | H |

### Périmètre MVP

- **MVP-01** : réception `POST /webhooks/stripe` et `/webhooks/github`, corps brut, vérification HMAC.
- **MVP-02** : déduplication et enregistrement de l'événement et de ses en-têtes.
- **MVP-03** : une ligne de livraison par destination, avec retries et backoff dans le processus.
- **MVP-04** : API de lecture du journal (filtres fournisseur, statut, date) et rejeu par destination.
- **MVP-05** : CLI `list`, `show`, `replay`.
- **MVP-06** : purge automatique à 30 jours.
- **MVP-07** : authentification de l'API d'administration par jeton statique en variable d'environnement (H).

### Hors périmètre

| ID | Exclu | Preuve qui justifierait l'ajout |
|---|---|---|
| X-01 | Interface graphique | L'équipe dépasse l'usage CLI plus de 2 fois par semaine (H). |
| X-02 | Multi-équipe, secrets en base | Une seconde équipe demande le service. |
| X-03 | Autres fournisseurs que Stripe et GitHub | Besoin confirmé d'un troisième fournisseur. |
| X-04 | File externe (Redis, broker) | Perte d'événements constatée au redémarrage. |
| X-05 | Transformation ou filtrage de payload | Demande écrite d'une destination. |

### Mesures de succès

| ID | Mesure | Cible (H) |
|---|---|---|
| S-01 | Événements valides enregistrés avant réponse 2xx | 100 % |
| S-02 | Doublons transmis deux fois à une même destination | 0 |
| S-03 | Temps de réponse au fournisseur (p95) | moins de 1 s |
| S-04 | Livraison réussie après indisponibilité d'une destination de moins de 1 h | 100 % des événements |
| S-05 | Événements de plus de 30 jours restant en base | 0 |
