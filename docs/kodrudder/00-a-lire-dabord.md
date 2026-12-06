### Le produit

Relais de webhooks pour une seule équipe. Il reçoit les événements Stripe et GitHub, vérifie la signature HMAC, écarte les doublons et enregistre chaque événement dans PostgreSQL avant de répondre 2xx.

Il retransmet ensuite l'événement à chaque destination interne, avec nouvelles tentatives et backoff exponentiel. Une API d'administration et une CLI (`list`, `show`, `replay`) permettent de consulter le journal et de rejouer par destination.

### Ce qui est décidé

- Une seule équipe : secrets, fournisseurs et destinations sont définis au déploiement (D-01, D-02).
- Stack : Node.js 22, TypeScript strict, Fastify, PostgreSQL via `pg`, SQL à la main, sans ORM ; tests Vitest.
- Réponse 2xx au fournisseur après vérification et écriture en base, avant toute retransmission (D-08).
- Chaque destination est indépendante : tentatives, statut et rejeu propres (D-03). 6 tentatives, base 10 s, facteur 2, jitter (D-12).
- Déduplication sur (fournisseur, identifiant d'événement) ; purge automatique à 30 jours (D-07, D-05).

### Ce qui reste une hypothèse à vérifier avant de coder

- D-10 : les destinations internes acceptent la signature `X-Relay-*`. Si elles vérifient déjà les signatures Stripe ou GitHub, la livraison échoue.
- GitHub ne renvoie pas un événement de lui-même après un échec. Une panne de base de plus de 10 s perd alors l'événement : à tester.
- Un seul processus avec `FOR UPDATE SKIP LOCKED` : un déploiement à deux instances crée des tentatives parallèles.

### Corrections de la relecture

Ces points prévalent sur le texte des sections.

- **EC-01** : D-04 se lit « Un seul serveur ou conteneur, PostgreSQL, tentatives gérées dans le processus ».
- **EC-02** : rejeu d'une livraison `PENDING` : compteur remis à 0, `next_attempt_at = now()`, une seule tentative exécutée (RM-09, CA-31).
- **EC-03** : corps supérieur à 1 Mo : 413 avant la vérification de signature, rien n'est écrit. CA-14 : corps de 2 Mo, signature quelconque, 413.
- **EC-04** : corps Stripe non JSON ou sans `id` : 400 (RM-03). Ajouter un CA Stripe correspondant.
- **EC-05** : CA-10 attend 400 (Stripe) ou 401 (GitHub), pas « 400 ou 401 ».
- **EC-06** : `X-Relay-Signature` = HMAC-SHA256(secret_destination, `X-Relay-Timestamp` + "." + corps brut), en hexadécimal (RM-07).
- **EC-07** : le dispatcher incrémente `attempt_count` et pose `next_attempt_at` dans la même transaction, avant l'appel HTTP.
- **EC-08** : ajouter `--limit` à `ea list`, ou retirer `limit` de l'API.
- **EC-09** : S-02 s'entend dans la fenêtre de 30 jours.

### Comment utiliser ce dossier

1. **Préparer le dépôt.** Placer le dossier dans le dépôt (par exemple `docs/dossier/`) et créer à la racine un `CLAUDE.md` (ou `AGENTS.md`) qui renvoie à ce dossier, rappelle les commandes de référence (`npm ci`, `npx vitest run`, `npx tsc --noEmit`) et signale que les corrections EC-xx prévalent sur les sections.
2. **Planifier avant d'écrire.** Pour chaque jalon, demander à Claude Code un plan à partir des tâches T-xx, des règles RM-xx et des critères CA-xx concernés. Valider ce plan avant toute modification de fichier.
3. **Exécuter tâche par tâche.** Une tâche T-xx à la fois, dans l'ordre du plan (T-01 d'abord). Une tâche est terminée quand sa preuve de fin passe : ne pas enchaîner sur la suivante sans cela.
