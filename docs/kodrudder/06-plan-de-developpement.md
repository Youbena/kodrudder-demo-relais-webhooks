### Choix techniques et conventions

| Brique | Choix | Statut |
|---|---|---|
| Runtime et langage | Node.js 22, TypeScript strict | Fait (brief) |
| HTTP | Fastify, corps brut `Buffer` sur `/webhooks/*` | Fait (brief) |
| Base et accès | PostgreSQL 16 (H), `pg` Pool, SQL à la main, sans ORM | Fait (brief) |
| Migrations | `migrations/001_init.sql`, runner maison, table `schema_migrations` | Fait (brief) |
| Tests | Vitest, `vi.useFakeTimers`, base PostgreSQL de test dans un conteneur (`TEST_DATABASE_URL`) | Fait (brief) |
| Lancement des scripts TS | `tsx` en développement, `tsc` pour le build (H) | Brique choisie (H) |
| CLI | `fetch` natif de Node 22, parseur d'arguments `node:util` `parseArgs` (H) | Brique choisie (H) |

Arborescence cible (H) :

```
src/config.ts  src/db.ts  src/migrate.ts  src/app.ts  src/main.ts
src/signature/{stripe,github}.ts  src/ingest.ts  src/dispatcher.ts
src/admin/routes.ts  src/purge.ts  src/cli/ea.ts
migrations/001_init.sql  test/**
```

Commandes de référence :

| Usage | Commande |
|---|---|
| Installer | `npm ci` |
| Migrer | `npm run migrate` |
| Tests | `npx vitest run` |
| Un fichier | `npx vitest run test/ingest.test.ts` |
| Types | `npx tsc --noEmit` |
| Lancer | `npm start` |

### Jalon 1 : socle, configuration et base

| ID | Objectif | Modules ou fichiers | Dépend de | CA couverts | Preuve de fin | Piège à éviter |
|---|---|---|---|---|---|---|
| T-01 | Initialiser le projet : `package.json`, `tsconfig.json` strict, `vitest.config.ts`, scripts npm | racine | aucune | n/a | `npx tsc --noEmit` et `npx vitest run` passent sur un test vide | Ne pas ajouter d'ORM ni de query builder |
| T-02 | Charger la configuration : fournisseurs et secrets, destinations (nom, URL, secret facultatif), jeton admin. Refuser de démarrer sans jeton. Avertir pour une destination sans secret | `src/config.ts`, `test/config.test.ts` | T-01 | CA-39 | Test : jeton absent lève une erreur explicite ; destination sans secret déclenche un avertissement | Ne jamais journaliser une valeur de secret |
| T-03 | Écrire `migrations/001_init.sql` avec le SQL de référence de la section Architecture, à l'identique | `migrations/001_init.sql` | T-01 | n/a | Test d'intégration : INSERT d'un `status` interdit, d'un `attempt_count = 7`, d'un `PENDING` sans `next_attempt_at` est refusé | Ne pas affaiblir les contraintes `CHECK` pour faciliter un test |
| T-04 | Runner de migrations : applique les fichiers numérotés une seule fois, journal dans `schema_migrations`, idempotent | `src/migrate.ts`, `src/db.ts`, `test/migrate.test.ts` | T-03 | n/a | `npm run migrate` deux fois de suite : la seconde n'applique rien | Une migration par transaction, sinon un échec laisse un schéma à moitié appliqué |
| T-05 | Fixtures de test : base de test réinitialisée entre tests, horloge simulée disponible, helpers de signature Stripe et GitHub | `test/helpers/{db,sign}.ts` | T-04 | n/a | Deux tests successifs partent d'une base vide | Le helper de signature calcule sur les octets, jamais sur un objet re-sérialisé |

### Jalon 2 : réception, signature et déduplication

| ID | Objectif | Modules ou fichiers | Dépend de | CA couverts | Preuve de fin | Piège à éviter |
|---|---|---|---|---|---|---|
| T-06 | Vérification Stripe : parse de l'en-tête (`t`, plusieurs `v1`), tolérance 300 s, HMAC-SHA256 de `t.corps_brut`, `timingSafeEqual` | `src/signature/stripe.ts`, `test/signature-stripe.test.ts` | T-01 | CA-01 à CA-04 | `npx vitest run test/signature-stripe.test.ts` : valide, un caractère modifié, 301 s, deux `v1`, en-tête absent ou mal formé | `timingSafeEqual` lève une erreur si les longueurs diffèrent : tester la longueur avant, sans fuite |
| T-07 | Vérification GitHub : préfixe `sha256=`, HMAC du corps brut, comparaison en temps constant | `src/signature/github.ts`, `test/signature-github.test.ts` | T-01 | CA-05, CA-06 | Tests : en-tête absent, signature fausse, espaces différents dans le corps | Ne pas parser puis re-sérialiser le JSON avant le calcul |
| T-08 | Ingestion transactionnelle : insérer l'événement (`ON CONFLICT (provider, external_id) DO NOTHING`), puis une livraison `PENDING` par destination avec `next_attempt_at = now()`. Doublon : aucune livraison | `src/ingest.ts`, `test/ingest.test.ts` | T-04, T-02 | CA-09, CA-11, CA-15, CA-17 | Test sur base réelle : deux appels parallèles donnent une ligne d'événement ; sans destination, aucune livraison | Ne pas faire SELECT puis INSERT : la course casse CA-11 |
| T-09 | Routes de webhooks : parseur `Buffer` limité à 1 Mo. Ordre de la table de décision : 413, signature, fraîcheur, identifiant, déduplication, écriture. Stripe : `id` lu dans le JSON du corps. GitHub : `X-GitHub-Delivery`. Corrige EC-03, EC-04 | `src/app.ts`, `test/webhooks.test.ts` | T-06, T-07, T-08 | CA-01 à CA-12, CA-14, CA-38 | `npx vitest run test/webhooks.test.ts` : un test par ligne de la table, dont 413 sur 2 Mo avec signature quelconque (corrige EC-03), corps Stripe non JSON ou sans `id` en 400 (corrige EC-04), signature invalide sur doublon en 400/401 (corrige EC-05) | Rejeter 413 avant tout calcul de signature ; ne pas répondre 2xx avant le COMMIT |
| T-10 | Panne d'écriture : toute erreur de transaction renvoie 500 sans livraison tentée | `src/app.ts`, `test/webhooks-failure.test.ts` | T-09 | CA-12, CA-13 | Test : `pool.query` forcé en erreur donne 500 ; destination bloquée 30 s, la réponse part avant toute tentative | Aucun appel au dispatcher dans le chemin de la requête |

### Jalon 3 : retransmission, retry et reprise

| ID | Objectif | Modules ou fichiers | Dépend de | CA couverts | Preuve de fin | Piège à éviter |
|---|---|---|---|---|---|---|
| T-11 | Calcul du délai : base 10 s, facteur 2, jitter ±20 %, fonction pure avec source d'aléa injectable | `src/dispatcher.ts` (`nextDelay`), `test/backoff.test.ts` | T-01 | CA-18, CA-19 | Test : délais nominaux 10, 20, 40, 80, 160 s ; bornes du jitter respectées | Appliquer le jitter au délai nominal, jamais cumulé d'une tentative à l'autre |
| T-12 | Signature sortante : `X-Relay-Timestamp` frais, `X-Relay-Signature` = HMAC-SHA256(secret_destination, `timestamp + "." + corps brut`) en hexadécimal. Corrige EC-06 | `src/dispatcher.ts` (`signOutgoing`), `test/outgoing-signature.test.ts` | T-01 | CA-22, CA-23 | Test : le HMAC recalculé côté test égale l'en-tête ; deux tentatives, deux horodatages distincts ; sans secret, aucun en-tête de signature | Ne pas recopier les en-têtes fournisseur d'origine (RM-07) |
| T-13 | Dispatcher : sélectionner les livraisons dues (`FOR UPDATE SKIP LOCKED`). Dans la même transaction et avant l'appel HTTP, incrémenter `attempt_count` et poser `next_attempt_at` (corrige EC-07). Envoyer avec timeout 10 s. 2xx : `DELIVERED`. Autre résultat : échec, `last_status_code` et `last_error` renseignés | `src/dispatcher.ts`, `test/dispatcher.test.ts` | T-08, T-11, T-12 | CA-16, CA-18, CA-20, CA-21 | `npx vitest run test/dispatcher.test.ts` avec `vi.useFakeTimers` : 500 puis 200 donne `DELIVERED` après environ 10 s ; 404 compté en échec ; destination muette interrompue à 10 s | Ne pas tenir la transaction ouverte pendant l'appel HTTP : verrou long |
| T-14 | Épuisement : après la 6e tentative échouée, statut `FAILED`, aucune 7e tentative. Destinations indépendantes | `src/dispatcher.ts`, `test/dispatcher-exhaust.test.ts` | T-13 | CA-16, CA-19 | Test : écarts 10, 20, 40, 80, 160 s puis `FAILED` ; avec deux destinations, l'une `DELIVERED`, l'autre `FAILED` | `deliveries_failed_chk` exige `attempt_count = 6` : ne passer à `FAILED` qu'à ce seuil |
| T-15 | Boucle de planification : `setTimeout` interrogeant les échéances, démarrée par `main.ts`. Au démarrage, reprise des `PENDING` échus sans nouvel appel du fournisseur | `src/dispatcher.ts` (`start`, `stop`), `src/main.ts`, `test/recovery.test.ts` | T-13, T-14 | CA-24 | Test sur base réelle : livraisons `PENDING` échues, nouvelle instance du dispatcher, tentatives exécutées. Arrêt en pleine tentative : la tentative reste comptée | Une seule boucle par processus ; toujours arrêter le timer en fin de test |

### Jalon 4 : API d'administration et rejeu

| ID | Objectif | Modules ou fichiers | Dépend de | CA couverts | Preuve de fin | Piège à éviter |
|---|---|---|---|---|---|---|
| T-16 | Garde d'authentification : hook Fastify sur `/admin/*`, `Authorization: Bearer`, comparaison en temps constant | `src/admin/routes.ts`, `test/admin-auth.test.ts` | T-09 | CA-36, CA-37, CA-38 | Test : jeton absent ou faux 401, valide 2xx ; jeton admin sur `/webhooks/stripe` sans signature valide : 400 | Ne pas appliquer le hook aux routes `/webhooks/*` |
| T-17 | `GET /admin/events` : filtres `provider`, `status` agrégé, `from`, `to`, `limit` (50 par défaut, 200 max, H). Statut agrégé calculé par `GROUP BY`, non stocké | `src/admin/routes.ts`, `test/admin-list.test.ts` | T-16, T-08 | CA-25 à CA-27 | Test : 3 événements dont 2 Stripe donnent 2 résultats ; `status=FAILED` ne renvoie que les événements en échec ; plage de dates respectée | Requêtes paramétrées uniquement ; valeur de filtre invalide : 400 |
| T-18 | `GET /admin/events/:id` : événement et tableau de livraisons, sans secret ni en-tête de signature. Inconnu : 404 | `src/admin/routes.ts`, `test/admin-show.test.ts` | T-16 | CA-17, CA-26, CA-28 | Test : le JSON ne contient ni secret ni `signature` ; événement sans livraison : tableau vide, statut `DELIVERED` | Le champ `headers` stocké ne doit jamais contenir `Stripe-Signature` ni `X-Hub-Signature-256` : filtrer à l'ingestion (RM-12) |
| T-19 | `POST /admin/events/:id/replay` : `UPDATE` vers `PENDING`, compteur à 0, `next_attempt_at = now()`. Option `destination`. Destination absente de la config : 409. Événement inconnu : 404. Livraison `PENDING` déjà due : compteur remis à 0, une seule tentative exécutée (corrige EC-02) | `src/admin/routes.ts`, `test/admin-replay.test.ts` | T-16, T-13 | CA-29 à CA-33 | Test : deux `FAILED` rejouées avec le corps d'origine ; rejeu ciblé sur A ; rejeu d'une `PENDING` due : exactement une requête sortante | Un `UPDATE` unique et atomique : pas de lecture puis écriture qui ouvre une tentative parallèle |

### Jalon 5 : CLI et purge

| ID | Objectif | Modules ou fichiers | Dépend de | CA couverts | Preuve de fin | Piège à éviter |
|---|---|---|---|---|---|---|
| T-20 | CLI `ea list` : options `--provider`, `--status`, `--from`, `--to`, `--limit` (corrige EC-08), `--json`. Tableau lisible sur 80 colonnes, le mot du statut toujours affiché | `src/cli/ea.ts`, `test/cli-list.test.ts` | T-17 | CA-34 | Test : serveur Fastify réel, sortie contient les lignes attendues, code 0 ; liste vide : « aucun événement », code 0 | La CLI passe uniquement par l'API, jamais par `pg` |
| T-21 | CLI `ea show <id>` et `ea replay <id> [--destination X]` : une ligne par livraison remise en `PENDING` | `src/cli/ea.ts`, `test/cli-show-replay.test.ts` | T-18, T-19 | CA-34, CA-35 | Test : identifiant inconnu donne un message et un code différent de 0 ; 409, 401 : message avec cause et code non nul | Lire le jeton et l'URL de l'API dans l'environnement ; aucun argument secret en ligne de commande |
| T-22 | Purge : suppression des événements de plus de 30 jours sans livraison `PENDING` (requête de la section Architecture), exécution quotidienne par minuteur | `src/purge.ts`, `test/purge.test.ts` | T-04 | CA-40 à CA-42 | Test sur base réelle : 31 jours supprimé avec ses livraisons (cascade) ; 29 jours conservé ; 31 jours avec une `PENDING` conservé | Calculer l'âge sur `received_at` en base (`now()`), pas sur l'horloge Node |

### Jalon 6 : assemblage et vérification de bout en bout

| ID | Objectif | Modules ou fichiers | Dépend de | CA couverts | Preuve de fin | Piège à éviter |
|---|---|---|---|---|---|---|
| T-23 | Assembler `main.ts` : config, migrations, Fastify, dispatcher, purge. Arrêt propre sur SIGTERM (timers arrêtés, pool fermé) | `src/main.ts` | T-15, T-21, T-22 | CA-24, CA-39 | `npm start` démarre ; sans jeton le processus quitte avec une erreur | Appliquer les migrations avant d'écouter, jamais en parallèle |
| T-24 | Test de bout en bout : un événement Stripe signé, deux destinations simulées, une défaillante, rejeu CLI jusqu'à `DELIVERED` | `test/e2e.test.ts` | T-23 | CA-01, CA-16, CA-29, CA-34 | `npx vitest run test/e2e.test.ts` passe | Horloge simulée pour les délais, jamais d'attente réelle |
| T-25 | README d'installation : variables d'environnement, lancement, limites connues (un seul processus, doublon au-delà de 30 jours) | `README.md` | T-23 | n/a | Un lecteur lance la base, migre, démarre et exécute `ea list` en suivant le texte | Documenter honnêtement les hypothèses (H) non vérifiées |

### Écarts de la relecture appliqués

| Écart | Où il est appliqué |
|---|---|
| EC-02 | T-19 : rejeu d'une `PENDING`, compteur à 0, une seule tentative |
| EC-03 | T-09 : 413 avant la signature, CA-14 reformulé |
| EC-04 | T-09 : corps Stripe non JSON ou sans `id` en 400, avec un test dédié |
| EC-05 | T-09 : 400 (Stripe) ou 401 (GitHub) sur doublon à signature invalide |
| EC-06 | T-12 : format `timestamp + "." + corps brut`, hexadécimal |
| EC-07 | T-13 : incrément du compteur avant l'appel HTTP, même transaction |
| EC-08 | T-20 : option `--limit` ajoutée à `ea list` |
| EC-01, EC-09 | Reformulations de cadrage (D-04, S-02) : sans effet sur le code |

### Couverture des critères d'acceptation

| CA | Tâche(s) | CA | Tâche(s) |
|---|---|---|---|
| CA-01 | T-06, T-09, T-24 | CA-22 | T-12 |
| CA-02 | T-06, T-09 | CA-23 | T-12 |
| CA-03 | T-06, T-09 | CA-24 | T-15, T-23 |
| CA-04 | T-06, T-09 | CA-25 | T-17 |
| CA-05 | T-07, T-09 | CA-26 | T-17, T-18 |
| CA-06 | T-07, T-09 | CA-27 | T-17 |
| CA-07 | T-09 | CA-28 | T-18 |
| CA-08 | T-09 | CA-29 | T-19, T-24 |
| CA-09 | T-08, T-09 | CA-30 | T-19 |
| CA-10 | T-09 | CA-31 | T-19 |
| CA-11 | T-08, T-09 | CA-32 | T-19 |
| CA-12 | T-09, T-10 | CA-33 | T-19 |
| CA-13 | T-10 | CA-34 | T-20, T-21, T-24 |
| CA-14 | T-09 | CA-35 | T-21 |
| CA-15 | T-08 | CA-36 | T-16 |
| CA-16 | T-13, T-14, T-24 | CA-37 | T-16 |
| CA-17 | T-08, T-18 | CA-38 | T-09, T-16 |
| CA-18 | T-11, T-13 | CA-39 | T-02, T-23 |
| CA-19 | T-11, T-14 | CA-40 | T-22 |
| CA-20 | T-13 | CA-41 | T-22 |
| CA-21 | T-13 | CA-42 | T-22 |
