# Journal des décisions

Chaque décision est un fait sourcé, une hypothèse à vérifier (H) ou un choix de l'utilisateur.

| ID | Question | Décision | Nature | Source |
|---|---|---|---|---|
| D-01 | Une ou plusieurs équipes ? | Une seule équipe : configuration unique, secrets et destinations définis au déploiement. | Choix de l'utilisateur | — |
| D-02 | Où déclarer fournisseurs, secrets et destinations ? | Dans un fichier de configuration ou des variables d'environnement, modifiés puis redéployés. | Choix de l'utilisateur | — |
| D-03 | Comportement avec plusieurs destinations ? | Chaque destination est indépendante : ses propres tentatives, son propre statut, rejeu possible par destination. | Choix de l'utilisateur | — |
| D-04 | Hébergement et stockage ? | Un seul serveur ou conteneur, une base SQLite ou PostgreSQL, tentatives gérées dans le processus. | Choix de l'utilisateur | — |
| D-05 | Durée de conservation ? | Conservation courte (par exemple 30 jours) avec purge automatique, pour limiter les données personnelles stockées. | Choix de l'utilisateur | — |
| D-06 | Quelle base entre SQLite et PostgreSQL ? | PostgreSQL, seul choix compatible avec la stack imposée. | Hypothèse (H) | — |
| D-07 | Clé de déduplication ? | Unique sur (fournisseur, identifiant d'événement) : `event.id` pour Stripe, `X-GitHub-Delivery` pour GitHub. | Hypothèse (H) | — |
| D-08 | Quand répondre au fournisseur ? | 2xx après vérification et écriture en base, avant toute retransmission. GitHub enregistre un échec après 10 secondes et ne renvoie pas l'événement seul ([source](https://docs.github.com/en/webhooks/using-webhooks/handling-failed-webhook-deliveries)). | Fait | <https://docs.github.com/en/webhooks/using-webhooks/handling-failed-webhook-deliveries> |
| D-09 | Que faire d'une requête GitHub sans signature ? | La rejeter (401). L'en-tête est absent si aucun secret n'est configuré ([source](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries)). | Fait | <https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries> |
| D-10 | Comment signer les retransmissions ? | Le relais signe chaque tentative avec son propre HMAC et un horodatage frais. Les en-têtes fournisseur transmis gardent leur horodatage d'origine et expirent aux retries ([source](https://anyhook.net/blog/webhook-signature-verification-guide)). | Hypothèse (H) | <https://anyhook.net/blog/webhook-signature-verification-guide> |
| D-11 | Tolérance d'horodatage Stripe ? | 300 secondes, valeur par défaut des bibliothèques Stripe, jamais 0 ([source](https://appliedaitutorials.com/2026/08/05/verify-stripe-webhooks/)). | Fait | <https://appliedaitutorials.com/2026/08/05/verify-stripe-webhooks/> |
| D-12 | Politique de retry ? | 6 tentatives, délai de base 10 s, facteur 2, jitter ; état en base, reprise au démarrage du processus. | Hypothèse (H) | — |
| U-01 | Ce relais sera-t-il utilisé par une seule équipe, avec ses propres clés secrètes, ou doit-il servir plusieurs équipes ou clients ayant chacun leurs fournisseurs, secrets et destinations ? | Une seule équipe : une configuration unique, secrets et destinations définis au déploiement | Choix de l'utilisateur | — |
| U-02 | Où le service sera-t-il hébergé et quelle base de données utiliser pour le journal et la file de nouvelles tentatives ? | Un seul serveur ou conteneur, avec une base SQLite ou PostgreSQL et les tentatives gérées dans le processus | Choix de l'utilisateur | — |
