### Besoins fonctionnels

| ID | Besoin | Source |
|---|---|---|
| BE-01 | Recevoir les événements Stripe sur `POST /webhooks/stripe` et GitHub sur `POST /webhooks/github`, en lisant le corps brut. | MVP-01 |
| BE-02 | Vérifier la signature HMAC de chaque requête selon les règles de son fournisseur. | MVP-01, D-09, D-11 |
| BE-03 | Ignorer un événement déjà reçu (même fournisseur, même identifiant) sans le retransmettre. | MVP-02, D-07 |
| BE-04 | Enregistrer l'événement (corps brut, en-têtes utiles, identifiant) avant de répondre 2xx. | MVP-02, D-08 |
| BE-05 | Créer une livraison par destination configurée, avec son propre statut. | MVP-03, D-03 |
| BE-06 | Retransmettre chaque livraison avec nouvelles tentatives et backoff exponentiel. | MVP-03, D-12 |
| BE-07 | Reprendre au démarrage les livraisons non terminées. | D-12, X-04 |
| BE-08 | Consulter le journal des événements et des livraisons, avec filtres fournisseur, statut et date. | MVP-04 |
| BE-09 | Rejouer un événement à la main, pour une ou toutes ses destinations. | MVP-04, MVP-05 |
| BE-10 | Piloter `list`, `show` et `replay` depuis la CLI. | MVP-05 |
| BE-11 | Protéger l'API d'administration par un jeton statique. | MVP-07 |
| BE-12 | Purger automatiquement les événements de plus de 30 jours. | MVP-06, D-05 |

### Statuts

Une seule liste de statuts. `PENDING` et `DELIVERED` (ou `FAILED`) s'appliquent aux livraisons. `RECEIVED` s'applique à l'événement.

| Statut | Porté par | Sens |
|---|---|---|
| `RECEIVED` | Événement | Signature valide, enregistré. |
| `PENDING` | Livraison | Créée ou en attente d'une prochaine tentative. |
| `DELIVERED` | Livraison | Destination a répondu 2xx. |
| `FAILED` | Livraison | Toutes les tentatives sont épuisées. |

Statut agrégé d'un événement dans le journal (calculé, non stocké) : `DELIVERED` si toutes ses livraisons le sont, `FAILED` si au moins une l'est et aucune n'est `PENDING`, sinon `PENDING`. Un rejeu remet la livraison en `PENDING` avec un compteur de tentatives remis à 0.

### Règles métier

| ID | Règle | Valeur par défaut | Cas limites |
|---|---|---|---|
| RM-01 | Stripe : signer `timestamp.corps_brut` avec HMAC-SHA256 et comparer à une signature `v1` de l'en-tête `Stripe-Signature`. | Tolérance 300 s, jamais 0 (D-11). | En-tête absent ou mal formé : 400. Plusieurs `v1` : une seule doit correspondre. Horodatage hors tolérance : 400. Comparaison en temps constant. |
| RM-02 | GitHub : HMAC-SHA256 du corps brut comparé à `X-Hub-Signature-256` (préfixe `sha256=`). | Aucune. | En-tête absent : 401 (D-09). Signature fausse : 401. Corps re-sérialisé avant calcul : interdit, le calcul porte sur les octets reçus. |
| RM-03 | Clé de déduplication unique sur (fournisseur, identifiant). Identifiant : `event.id` (Stripe), `X-GitHub-Delivery` (GitHub). | Aucune. | Doublon : répondre 200 sans créer de livraison. Identifiant absent : 400. Deux requêtes identiques simultanées : une seule insère (contrainte unique, `ON CONFLICT DO NOTHING`), l'autre reçoit 200. Le contrôle de signature précède la déduplication : un doublon à signature invalide reste rejeté. |
| RM-04 | Réponse 2xx uniquement après écriture de l'événement et de ses livraisons dans une même transaction. | Aucune. | Échec d'écriture : 500, pour que le fournisseur réessaie. La retransmission ne se fait jamais avant la réponse (D-08). Corps au-delà de la limite (1 Mo, H) : 413. |
| RM-05 | Chaque destination est indépendante : tentatives, statut et rejeu propres (D-03). | Aucune. | Une destination en `FAILED` ne bloque pas les autres. Aucune destination configurée : l'événement est enregistré, sans livraison, statut agrégé `DELIVERED`. |
| RM-06 | Retry : 6 tentatives au total, délai de base 10 s, facteur 2, jitter de ±20 % (D-12). | Délais nominaux avant tentatives 2 à 6 : 10, 20, 40, 80, 160 s. | Tentative réussie sur 2xx. Les 3xx, 4xx et 5xx, les erreurs réseau et le délai dépassé (10 s, H) comptent comme échecs. Après la 6e tentative échouée : `FAILED`. |
| RM-07 | Chaque tentative est signée par le relais avec son propre HMAC (clé par destination) et un horodatage frais (D-10). | En-têtes `X-Relay-Timestamp` et `X-Relay-Signature` (H). | Les en-têtes fournisseur ne sont pas réutilisés pour l'authentification. Destination sans secret configuré : tentative envoyée sans signature, avertissement au démarrage. |
| RM-08 | Reprise au démarrage : toute livraison `PENDING` dont l'échéance est passée est retentée. | Aucune. | Arrêt en pleine tentative : la tentative est comptée et reprise. Deux processus en parallèle : hors périmètre, un seul processus par déploiement. |
| RM-09 | Rejeu manuel : une livraison `DELIVERED`, `FAILED` ou `PENDING` peut être rejouée. | Sans option : toutes les destinations de l'événement. | Livraison `PENDING` déjà due : le rejeu ne crée pas de seconde tentative parallèle. Destination retirée de la configuration : 409. Événement inconnu : 404. Le rejeu conserve le corps brut d'origine. |
| RM-10 | Droits : l'API d'administration exige `Authorization: Bearer <jeton>`. Les routes `/webhooks/*` n'utilisent pas ce jeton. | Aucune. | Jeton absent ou faux : 401. Jeton non configuré au démarrage : le processus refuse de démarrer. Comparaison en temps constant. |
| RM-11 | Purge quotidienne des événements créés il y a plus de 30 jours, livraisons associées comprises. | 30 jours. | Un événement reste tant qu'il a une livraison `PENDING`. Purge d'un identifiant déjà vu : un doublon tardif (plus de 30 jours) serait retraité, cas accepté. |
| RM-12 | Le journal ne renvoie jamais les secrets. Les en-têtes de signature ne sont pas stockés. | Aucune. | Le corps brut est stocké tel que reçu. |

### Table de décision : réception d'une requête de webhook

Règle la plus complexe, car elle combine signature, fraîcheur, identifiant et déduplication. Les conditions sont évaluées de haut en bas, la première ligne vraie s'applique.

| # | Signature valide | Horodatage frais (Stripe) | Identifiant présent | Déjà enregistré | Écriture réussie | Réponse | Effet |
|---|---|---|---|---|---|---|---|
| 1 | non | n/a | n/a | n/a | n/a | 401 (GitHub), 400 (Stripe) | Rien n'est écrit. |
| 2 | oui | non | n/a | n/a | n/a | 400 | Rien n'est écrit. |
| 3 | oui | oui | non | n/a | n/a | 400 | Rien n'est écrit. |
| 4 | oui | oui | oui | oui | n/a | 200 | Aucune livraison créée. |
| 5 | oui | oui | oui | non | non | 500 | Transaction annulée. |
| 6 | oui | oui | oui | non | oui | 200 | Événement `RECEIVED`, une livraison `PENDING` par destination. |

### Critères d'acceptation

| ID | Étant donné | Quand | Alors | BE | RM |
|---|---|---|---|---|---|
| CA-01 | Un événement Stripe signé correctement, horodatage à 10 s | `POST /webhooks/stripe` | Réponse 200, événement présent en base. | BE-01, BE-02, BE-04 | RM-01, RM-04 |
| CA-02 | Un événement Stripe dont la signature est modifiée d'un caractère | `POST /webhooks/stripe` | Réponse 400, aucune ligne créée. | BE-02 | RM-01 |
| CA-03 | Un événement Stripe signé avec un horodatage vieux de 301 s | `POST /webhooks/stripe` | Réponse 400, aucune ligne créée. | BE-02 | RM-01 |
| CA-04 | Un en-tête `Stripe-Signature` contenant deux `v1`, dont un valide | `POST /webhooks/stripe` | Réponse 200. | BE-02 | RM-01 |
| CA-05 | Une requête GitHub sans `X-Hub-Signature-256` | `POST /webhooks/github` | Réponse 401, aucune ligne créée. | BE-02 | RM-02 |
| CA-06 | Une requête GitHub dont le corps est signé puis envoyé avec des espaces différents | `POST /webhooks/github` | Réponse 401 : la signature porte sur les octets reçus. | BE-02 | RM-02 |
| CA-07 | Une requête GitHub valide, `X-GitHub-Delivery` renseigné | `POST /webhooks/github` | Réponse 200, événement identifié par cet en-tête. | BE-01, BE-04 | RM-02, RM-03 |
| CA-08 | Une requête valide sans identifiant d'événement | `POST /webhooks/github` | Réponse 400, aucune ligne créée. | BE-03 | RM-03 |
| CA-09 | Un événement déjà enregistré | Même requête rejouée par le fournisseur | Réponse 200, une seule ligne d'événement, aucune livraison supplémentaire. | BE-03 | RM-03 |
| CA-10 | Un doublon dont la signature est invalide | `POST` du doublon | Réponse 400 ou 401 : la signature est vérifiée avant la déduplication. | BE-02, BE-03 | RM-03, table |
| CA-11 | Deux requêtes identiques envoyées en parallèle | Les deux `POST` | Deux réponses 200, une seule ligne d'événement. | BE-03 | RM-03 |
| CA-12 | Une base indisponible en écriture | `POST` valide | Réponse 500, aucune livraison tentée. | BE-04 | RM-04 |
| CA-13 | Une destination qui bloque 30 s | `POST` valide | La réponse au fournisseur part avant toute tentative vers cette destination. | BE-04 | RM-04 |
| CA-14 | Un corps de 2 Mo | `POST` valide en signature | Réponse 413. | BE-01 | RM-04 |
| CA-15 | Deux destinations configurées | `POST` valide | Deux livraisons `PENDING`, une par destination. | BE-05 | RM-05 |
| CA-16 | Deux destinations, l'une répond toujours 500 | Épuisement des tentatives | Une livraison `DELIVERED`, l'autre `FAILED`, indépendantes. | BE-05, BE-06 | RM-05, RM-06 |
| CA-17 | Aucune destination configurée | `POST` valide | Événement enregistré, aucune livraison, statut agrégé `DELIVERED`. | BE-04, BE-05 | RM-05 |
| CA-18 | Une destination qui répond 500 puis 200 | Première tentative échouée, horloge simulée avancée | Deuxième tentative après environ 10 s (±20 %), livraison `DELIVERED`. | BE-06 | RM-06 |
| CA-19 | Une destination qui répond toujours 500 | Six tentatives échouées | Les écarts nominaux sont 10, 20, 40, 80, 160 s, puis la livraison passe à `FAILED`, sans 7e tentative. | BE-06 | RM-06 |
| CA-20 | Une destination qui répond 404 | Une tentative | La tentative est comptée comme un échec et retentée. | BE-06 | RM-06 |
| CA-21 | Une destination qui ne répond pas dans 10 s | Une tentative | La tentative est interrompue et comptée comme un échec. | BE-06 | RM-06 |
| CA-22 | Une destination avec secret | Une tentative | La requête porte `X-Relay-Timestamp` frais et `X-Relay-Signature` valide pour ce corps. | BE-06 | RM-07 |
| CA-23 | Une livraison en 2e tentative, 60 s après la première | Retry | `X-Relay-Timestamp` de la 2e tentative diffère de celui de la 1re. | BE-06 | RM-07 |
| CA-24 | Des livraisons `PENDING` à échéance passée, processus arrêté puis relancé | Démarrage | Les livraisons sont retentées sans nouvel appel du fournisseur. | BE-07 | RM-08 |
| CA-25 | Un journal de 3 événements dont 2 Stripe | `GET /admin/events?provider=stripe` | 2 événements. | BE-08 | RM-12 |
| CA-26 | Un événement avec une livraison `FAILED` | `GET /admin/events?status=FAILED` | L'événement apparaît avec son détail par livraison. | BE-08 | RM-05 |
| CA-27 | Des événements sur plusieurs jours | `GET /admin/events?from=…&to=…` | Seuls ceux de la plage sont renvoyés. | BE-08 | RM-12 |
| CA-28 | Une réponse du journal | `GET /admin/events/:id` | Aucun secret ni en-tête de signature dans la réponse. | BE-08 | RM-12 |
| CA-29 | Un événement avec deux livraisons `FAILED` | `POST /admin/events/:id/replay` | Les deux passent à `PENDING`, compteur à 0, puis sont retentées avec le corps d'origine. | BE-09 | RM-09 |
| CA-30 | Un événement avec deux livraisons | `POST /admin/events/:id/replay?destination=A` | Seule la livraison A est rejouée. | BE-09 | RM-09 |
| CA-31 | Une livraison `PENDING` déjà due | Rejeu manuel | Une seule tentative est exécutée, sans tentative parallèle. | BE-09 | RM-09 |
| CA-32 | Une destination retirée de la configuration | Rejeu de cette destination | Réponse 409. | BE-09 | RM-09 |
| CA-33 | Un identifiant d'événement inconnu | Rejeu | Réponse 404. | BE-09 | RM-09 |
| CA-34 | L'API en marche | `ea list`, `ea show <id>`, `ea replay <id>` | Chaque commande appelle l'API et affiche le résultat, code de sortie 0. | BE-10 | RM-10 |
| CA-35 | Un identifiant inconnu | `ea replay <id>` | Message d'erreur et code de sortie différent de 0. | BE-10 | RM-09 |
| CA-36 | Un jeton absent ou faux | Appel de `/admin/*` | Réponse 401. | BE-11 | RM-10 |
| CA-37 | Un jeton valide | Appel de `/admin/*` | Réponse 2xx. | BE-11 | RM-10 |
| CA-38 | Un jeton d'administration | `POST /webhooks/stripe` avec ce jeton mais sans signature valide | Réponse 400 : le jeton n'ouvre pas les routes de webhooks. | BE-11 | RM-10 |
| CA-39 | Jeton d'administration non configuré | Démarrage du processus | Le processus s'arrête avec une erreur explicite. | BE-11 | RM-10 |
| CA-40 | Un événement vieux de 31 jours, tous ses statuts terminaux | Passage de la purge | Événement et livraisons supprimés. | BE-12 | RM-11 |
| CA-41 | Un événement vieux de 29 jours | Passage de la purge | Événement conservé. | BE-12 | RM-11 |
| CA-42 | Un événement vieux de 31 jours avec une livraison `PENDING` | Passage de la purge | Événement conservé. | BE-12 | RM-11 |

Le statut agrégé d'un événement est couvert par CA-16, CA-17 et CA-26. Les tests de délai utilisent une horloge simulée (Vitest, `vi.useFakeTimers`), jamais d'attente réelle. Les tests de concurrence (CA-11) et de reprise (CA-24) s'exécutent contre la base PostgreSQL de test.
