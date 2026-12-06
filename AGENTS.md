# AGENTS.md : Relais de webhooks Stripe et GitHub avec rejeu

> Généré par Kodrudder à partir du dossier « Relais de webhooks Stripe et GitHub avec rejeu ». Ce fichier est un index : le détail est dans `docs/kodrudder/`.

## But
Relais de webhooks pour une seule équipe. Il reçoit les événements Stripe et GitHub, vérifie la signature HMAC, écarte les doublons et enregistre chaque événement dans PostgreSQL avant de répondre 2xx.

## Pile technique
- **Runtime** : Node.js 22, TypeScript
- **HTTP** : Fastify, avec un parseur de corps brut (`Buffer`) pour `/webhooks/*`
- **Base** : PostgreSQL 16 (H)
- **Accès** : `pg` (Pool), SQL écrit à la main
- **Migrations** : Fichiers SQL numérotés (`migrations/001_init.sql`), appliqués au démarrage par un script maison
- **Tests** : Vitest, `vi.useFakeTimers`, base PostgreSQL de test (conteneur)
- **CLI** : Script Node.js (`ea`), appelle l'API d'administration avec `fetch`
- **Planification** : Boucle `setTimeout` dans le processus, interrogeant `deliveries` sur `next_attempt_at`

## Commandes
- `npx tsc --noEmit`
- `npx vitest run`
- `npm run migrate`
- `npx vitest run test/signature-stripe.test.ts`
- `npx vitest run test/webhooks.test.ts`
- `npx vitest run test/dispatcher.test.ts`
- `npm start`
- `npx vitest run test/e2e.test.ts`

## Conventions
- Tout identifiant du dossier (RM-xx, CA-xx, T-xx, EC-xx, D-xx) se cite tel quel dans les messages de commit et les noms de tests.
- Une information marquée (H) est une hypothèse : ne pas la traiter comme un fait, la rendre configurable ou demander confirmation.

## Règles à ne pas enfreindre
- **RM-01** : Stripe : signer `timestamp.corps_brut` avec HMAC-SHA256 et comparer à une signature `v1` de l'en-tête `Stripe-Signature`. _(Tolérance 300 s, jamais 0 (D-11).)_
- **RM-02** : GitHub : HMAC-SHA256 du corps brut comparé à `X-Hub-Signature-256` (préfixe `sha256=`). _(Aucune.)_
- **RM-03** : Clé de déduplication unique sur (fournisseur, identifiant). Identifiant : `event.id` (Stripe), `X-GitHub-Delivery` (GitHub). _(Aucune.)_
- **RM-04** : Réponse 2xx uniquement après écriture de l'événement et de ses livraisons dans une même transaction. _(Aucune.)_
- **RM-06** : Retry : 6 tentatives au total, délai de base 10 s, facteur 2, jitter de ±20 % (D-12). _(Délais nominaux avant tentatives 2 à 6 : 10, 20, 40, 80, 160 s.)_
- **RM-09** : Rejeu manuel : une livraison `DELIVERED`, `FAILED` ou `PENDING` peut être rejouée. _(Sans option : toutes les destinations de l'événement.)_
- **RM-10** : Droits : l'API d'administration exige `Authorization: Bearer <jeton>`. Les routes `/webhooks/*` n'utilisent pas ce jeton. _(Aucune.)_
- **RM-12** : Le journal ne renvoie jamais les secrets. Les en-têtes de signature ne sont pas stockés. _(Aucune.)_

Liste complète (12 règles) : `docs/kodrudder/02-regles-et-criteres.md`.

## Corrections de la relecture (elles prévalent sur le texte des sections)
- **EC-01** : Réécrire D-04 : « Un seul serveur ou conteneur, PostgreSQL, tentatives gérées dans le processus. »
- **EC-02** : Ajouter à RM-09 : « Rejeu d'une `PENDING` : compteur remis à 0, `next_attempt_at = now()`, une seule tentative exécutée. » Compléter CA-31 en conséquence.
- **EC-03** : Ajouter une ligne 0 à la table de décision : « corps > 1 Mo : 413, rien n'est écrit, avant la vérification de signature ». Reformuler CA-14 : « corps de 2 Mo, signature quelconque : 413 ».
- **EC-04** : Ajouter à RM-03 : « Corps Stripe non JSON ou sans `id` : 400. » Ajouter un CA Stripe sans `id`.
- **EC-05** : Remplacer par « 400 (Stripe) ou 401 (GitHub) », conformément à la table ligne 1.
- **EC-06** : Préciser dans RM-07 : « signature = HMAC-SHA256(secret_destination, `X-Relay-Timestamp` + "." + corps brut), en hexadécimal ».
- **EC-07** : Préciser dans le composant dispatcher : « incrémenter `attempt_count` et poser `next_attempt_at` dans la même transaction, avant l'appel HTTP ».

## Ordre de travail
1. Lire `docs/kodrudder/00-a-lire-dabord.md` : ce qui est décidé, ce qui reste une hypothèse (H), les corrections de la relecture.
2. Suivre le plan (`docs/kodrudder/06-plan-de-developpement.md`) jalon par jalon : J1 (T-01 → T-05), J2 (T-06 → T-10), J3 (T-11 → T-15), J4 (T-16 → T-19), J5 (T-20 → T-22), J6 (T-23 → T-25). Ne pas sauter de jalon.
3. Une tâche T-xx à la fois, dépendances d'abord (`docs/kodrudder/tasks.json`). Avant de coder : relire les critères CA-xx et les règles RM-xx de la tâche.
4. Une tâche est finie quand sa « preuve de fin » passe (tests, services externes simulés). Sans preuve, elle n'est pas finie.

## Où trouver quoi
| Sujet | Fichier |
|---|---|
| À lire d'abord | `docs/kodrudder/00-a-lire-dabord.md` |
| Cadrage | `docs/kodrudder/01-cadrage.md` |
| Règles métier et critères d'acceptation | `docs/kodrudder/02-regles-et-criteres.md` |
| Parcours et écrans | `docs/kodrudder/03-parcours-et-ecrans.md` |
| Architecture et données | `docs/kodrudder/04-architecture-et-donnees.md` |
| API, intégrations et sécurité | `docs/kodrudder/05-api-et-securite.md` |
| Plan de développement | `docs/kodrudder/06-plan-de-developpement.md` |
| Relecture indépendante | `docs/kodrudder/07-relecture.md` |
| Tâches structurées (dépendances, critères, preuve de fin) | `docs/kodrudder/tasks.json` |
| Schéma SQL exécutable | `docs/kodrudder/schema.sql` |
| Contrat d'API (OpenAPI 3.1) | `docs/kodrudder/openapi.yaml` |
| Critères d'acceptation en Gherkin | `docs/kodrudder/acceptance.feature` |
| Journal des décisions (fait, hypothèse, choix de l'utilisateur) | `docs/kodrudder/decisions.md` |
| Sources consultées | `docs/kodrudder/sources.md` |

## Si le code s'écarte du dossier
Ne pas diverger en silence. Si une règle, un critère ou le schéma ne peut pas être respecté tel qu'écrit : s'arrêter, expliquer l'écart et proposer la modification de la section concernée. Avec le serveur MCP Kodrudder connecté : `report_drift` pour signaler, `update_section` pour proposer la nouvelle version.
