# Relais de webhooks Stripe et GitHub : démonstration Kodrudder

Ce dépôt montre [Kodrudder](https://kodrudder.com) sur un vrai projet, de bout en bout.

1. **Écrire.** Le dossier du projet a été écrit par Kodrudder à partir d'une seule phrase : 12 règles métier (RM-xx), 42 critères d'acceptation testables (CA-xx), un schéma SQL, une API et un plan de 25 tâches (T-xx) en 6 jalons, relu par un relecteur indépendant (EC-xx). Il est lisible en entier, sans compte : [Relais de webhooks Stripe et GitHub](https://kodrudder.com/galerie/relais-webhooks).
2. **Coder.** Le code suit le plan, jalon par jalon. Chaque test porte le nom du critère qu'il prouve (`CA-09 : un doublon ne crée ni événement ni livraison`).
3. **Vérifier.** L'application GitHub Kodrudder compare chaque pull request au dossier. Elle publie un commentaire (tâches avancées, critères couverts, écarts) et une vérification « Kodrudder ». Avec l'analyse détaillée, une règle que le code contredit devient un écart bloquant.
4. **Suivre.** À chaque fusion dans `main`, l'avancement constaté dans le code est reporté dans le dossier.

Les pull requests de ce dépôt sont réelles, y compris celles que Kodrudder bloque : la [PR n° 2](https://github.com/Youbena/kodrudder-demo-relais-webhooks/pull/2) accepte un « ping » GitHub sans signature, ce qui contredit la règle RM-02. La vérification échoue, et le commentaire cite la règle et la ligne de code.

## Le relais

Il reçoit les événements Stripe (`POST /webhooks/stripe`) et GitHub (`POST /webhooks/github`), vérifie leur signature HMAC sur les octets reçus, écarte les doublons par une contrainte unique, enregistre chaque événement dans PostgreSQL avant de répondre, puis le retransmet à vos destinations internes avec 6 tentatives et un backoff exponentiel.

| Jalon | Contenu | État |
|---|---|---|
| J1 | Socle, configuration, migrations (T-01 à T-05) | Fait |
| J2 | Réception, signatures, déduplication (T-06 à T-10) | Fait |
| J3 | Retransmission, retry, reprise (T-11 à T-15) | Fait ([PR n° 1](https://github.com/Youbena/kodrudder-demo-relais-webhooks/pull/1), vérification verte) |
| J4 à J6 | Administration et rejeu, CLI et purge, assemblage | À venir |

## Lancer

Node.js 22 et PostgreSQL 16.

```bash
npm ci
export DATABASE_URL=postgres://localhost/relais
export ADMIN_TOKEN=$(openssl rand -hex 32)
export STRIPE_WEBHOOK_SECRET=whsec_…
export GITHUB_WEBHOOK_SECRET=…
export DESTINATIONS='[{"name":"crm","url":"https://crm.interne/hooks","secret":"…"}]'
npm run migrate
npm start
```

Sans `ADMIN_TOKEN`, le relais refuse de démarrer (RM-10).

## Tester

```bash
npx tsc --noEmit
npx vitest run
```

Les tests tournent sur un vrai moteur PostgreSQL embarqué ([PGlite](https://pglite.dev)), sans Docker. C'est un écart assumé avec le dossier, qui prévoit une base de test dans un conteneur.

## Licence

MIT. Démonstration publiée par SMARTENA, éditeur de Kodrudder.
