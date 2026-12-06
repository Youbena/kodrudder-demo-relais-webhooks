# language: fr
Fonctionnalité: Relais de webhooks Stripe et GitHub avec rejeu

  Règle: RM-01, Stripe : signer `timestamp.corps_brut` avec HMAC-SHA256 et comparer à une signature `v1` de l'en-tête `Stripe-Signature`.

    @CA-01 @BE-01 @BE-02 @BE-04 @RM-01 @RM-04
    Scénario: CA-01, Réponse 200, événement présent en base.
      Étant donné un événement Stripe signé correctement, horodatage à 10 s
      Quand `POST /webhooks/stripe`
      Alors réponse 200, événement présent en base.

    @CA-02 @BE-02 @RM-01
    Scénario: CA-02, Réponse 400, aucune ligne créée.
      Étant donné un événement Stripe dont la signature est modifiée d'un caractère
      Quand `POST /webhooks/stripe`
      Alors réponse 400, aucune ligne créée.

    @CA-03 @BE-02 @RM-01
    Scénario: CA-03, Réponse 400, aucune ligne créée.
      Étant donné un événement Stripe signé avec un horodatage vieux de 301 s
      Quand `POST /webhooks/stripe`
      Alors réponse 400, aucune ligne créée.

    @CA-04 @BE-02 @RM-01
    Scénario: CA-04, Réponse 200.
      Étant donné un en-tête `Stripe-Signature` contenant deux `v1`, dont un valide
      Quand `POST /webhooks/stripe`
      Alors réponse 200.

  Règle: RM-02, GitHub : HMAC-SHA256 du corps brut comparé à `X-Hub-Signature-256` (préfixe `sha256=`).

    @CA-05 @BE-02 @RM-02
    Scénario: CA-05, Réponse 401, aucune ligne créée.
      Étant donné une requête GitHub sans `X-Hub-Signature-256`
      Quand `POST /webhooks/github`
      Alors réponse 401, aucune ligne créée.

    @CA-06 @BE-02 @RM-02
    Scénario: CA-06, Réponse 401 : la signature porte sur les octets reçus.
      Étant donné une requête GitHub dont le corps est signé puis envoyé avec des espaces différents
      Quand `POST /webhooks/github`
      Alors réponse 401 : la signature porte sur les octets reçus.

    @CA-07 @BE-01 @BE-04 @RM-02 @RM-03
    Scénario: CA-07, Réponse 200, événement identifié par cet en-tête.
      Étant donné une requête GitHub valide, `X-GitHub-Delivery` renseigné
      Quand `POST /webhooks/github`
      Alors réponse 200, événement identifié par cet en-tête.

  Règle: RM-03, Clé de déduplication unique sur (fournisseur, identifiant). Identifiant : `event.id` (Stripe), `X-GitHub-Delivery` (GitHub).

    @CA-08 @BE-03 @RM-03
    Scénario: CA-08, Réponse 400, aucune ligne créée.
      Étant donné une requête valide sans identifiant d'événement
      Quand `POST /webhooks/github`
      Alors réponse 400, aucune ligne créée.

    @CA-09 @BE-03 @RM-03
    Scénario: CA-09, Réponse 200, une seule ligne d'événement, aucune livraison supplémentaire.
      Étant donné un événement déjà enregistré
      Quand même requête rejouée par le fournisseur
      Alors réponse 200, une seule ligne d'événement, aucune livraison supplémentaire.

    @CA-10 @BE-02 @BE-03 @RM-03
    Scénario: CA-10, Réponse 400 ou 401 : la signature est vérifiée avant la déduplication.
      Étant donné un doublon dont la signature est invalide
      Quand `POST` du doublon
      Alors réponse 400 ou 401 : la signature est vérifiée avant la déduplication.

    @CA-11 @BE-03 @RM-03
    Scénario: CA-11, Deux réponses 200, une seule ligne d'événement.
      Étant donné deux requêtes identiques envoyées en parallèle
      Quand les deux `POST`
      Alors deux réponses 200, une seule ligne d'événement.

  Règle: RM-04, Réponse 2xx uniquement après écriture de l'événement et de ses livraisons dans une même transaction.

    @CA-12 @BE-04 @RM-04
    Scénario: CA-12, Réponse 500, aucune livraison tentée.
      Étant donné une base indisponible en écriture
      Quand `POST` valide
      Alors réponse 500, aucune livraison tentée.

    @CA-13 @BE-04 @RM-04
    Scénario: CA-13, La réponse au fournisseur part avant toute tentative vers cette destination.
      Étant donné une destination qui bloque 30 s
      Quand `POST` valide
      Alors la réponse au fournisseur part avant toute tentative vers cette destination.

    @CA-14 @BE-01 @RM-04
    Scénario: CA-14, Réponse 413.
      Étant donné un corps de 2 Mo
      Quand `POST` valide en signature
      Alors réponse 413.

  Règle: RM-05, Chaque destination est indépendante : tentatives, statut et rejeu propres (D-03).

    @CA-15 @BE-05 @RM-05
    Scénario: CA-15, Deux livraisons `PENDING`, une par destination.
      Étant donné deux destinations configurées
      Quand `POST` valide
      Alors deux livraisons `PENDING`, une par destination.

    @CA-16 @BE-05 @BE-06 @RM-05 @RM-06
    Scénario: CA-16, Une livraison `DELIVERED`, l'autre `FAILED`, indépendantes.
      Étant donné deux destinations, l'une répond toujours 500
      Quand épuisement des tentatives
      Alors une livraison `DELIVERED`, l'autre `FAILED`, indépendantes.

    @CA-17 @BE-04 @BE-05 @RM-05
    Scénario: CA-17, Événement enregistré, aucune livraison, statut agrégé `DELIVERED`.
      Étant donné aucune destination configurée
      Quand `POST` valide
      Alors événement enregistré, aucune livraison, statut agrégé `DELIVERED`.

    @CA-26 @BE-08 @RM-05
    Scénario: CA-26, L'événement apparaît avec son détail par livraison.
      Étant donné un événement avec une livraison `FAILED`
      Quand `GET /admin/events?status=FAILED`
      Alors l'événement apparaît avec son détail par livraison.

  Règle: RM-06, Retry : 6 tentatives au total, délai de base 10 s, facteur 2, jitter de ±20 % (D-12).

    @CA-18 @BE-06 @RM-06
    Scénario: CA-18, Deuxième tentative après environ 10 s (±20 %), livraison `DELIVERED`.
      Étant donné une destination qui répond 500 puis 200
      Quand première tentative échouée, horloge simulée avancée
      Alors deuxième tentative après environ 10 s (±20 %), livraison `DELIVERED`.

    @CA-19 @BE-06 @RM-06
    Scénario: CA-19, Les écarts nominaux sont 10, 20, 40, 80, 160 s, puis la livraison passe à `FAILED`, sans 7e…
      Étant donné une destination qui répond toujours 500
      Quand six tentatives échouées
      Alors les écarts nominaux sont 10, 20, 40, 80, 160 s, puis la livraison passe à `FAILED`, sans 7e tentative.

    @CA-20 @BE-06 @RM-06
    Scénario: CA-20, La tentative est comptée comme un échec et retentée.
      Étant donné une destination qui répond 404
      Quand une tentative
      Alors la tentative est comptée comme un échec et retentée.

    @CA-21 @BE-06 @RM-06
    Scénario: CA-21, La tentative est interrompue et comptée comme un échec.
      Étant donné une destination qui ne répond pas dans 10 s
      Quand une tentative
      Alors la tentative est interrompue et comptée comme un échec.

  Règle: RM-07, Chaque tentative est signée par le relais avec son propre HMAC (clé par destination) et un horodatage frais (D-10).

    @CA-22 @BE-06 @RM-07
    Scénario: CA-22, La requête porte `X-Relay-Timestamp` frais et `X-Relay-Signature` valide pour ce corps.
      Étant donné une destination avec secret
      Quand une tentative
      Alors la requête porte `X-Relay-Timestamp` frais et `X-Relay-Signature` valide pour ce corps.

    @CA-23 @BE-06 @RM-07
    Scénario: CA-23, `X-Relay-Timestamp` de la 2e tentative diffère de celui de la 1re.
      Étant donné une livraison en 2e tentative, 60 s après la première
      Quand retry
      Alors `X-Relay-Timestamp` de la 2e tentative diffère de celui de la 1re.

  Règle: RM-08, Reprise au démarrage : toute livraison `PENDING` dont l'échéance est passée est retentée.

    @CA-24 @BE-07 @RM-08
    Scénario: CA-24, Les livraisons sont retentées sans nouvel appel du fournisseur.
      Étant donné des livraisons `PENDING` à échéance passée, processus arrêté puis relancé
      Quand démarrage
      Alors les livraisons sont retentées sans nouvel appel du fournisseur.

  Règle: RM-09, Rejeu manuel : une livraison `DELIVERED`, `FAILED` ou `PENDING` peut être rejouée.

    @CA-29 @BE-09 @RM-09
    Scénario: CA-29, Les deux passent à `PENDING`, compteur à 0, puis sont retentées avec le corps d'origine.
      Étant donné un événement avec deux livraisons `FAILED`
      Quand `POST /admin/events/:id/replay`
      Alors les deux passent à `PENDING`, compteur à 0, puis sont retentées avec le corps d'origine.

    @CA-30 @BE-09 @RM-09
    Scénario: CA-30, Seule la livraison A est rejouée.
      Étant donné un événement avec deux livraisons
      Quand `POST /admin/events/:id/replay?destination=A`
      Alors seule la livraison A est rejouée.

    @CA-31 @BE-09 @RM-09
    Scénario: CA-31, Une seule tentative est exécutée, sans tentative parallèle.
      Étant donné une livraison `PENDING` déjà due
      Quand rejeu manuel
      Alors une seule tentative est exécutée, sans tentative parallèle.

    @CA-32 @BE-09 @RM-09
    Scénario: CA-32, Réponse 409.
      Étant donné une destination retirée de la configuration
      Quand rejeu de cette destination
      Alors réponse 409.

    @CA-33 @BE-09 @RM-09
    Scénario: CA-33, Réponse 404.
      Étant donné un identifiant d'événement inconnu
      Quand rejeu
      Alors réponse 404.

    @CA-35 @BE-10 @RM-09
    Scénario: CA-35, Message d'erreur et code de sortie différent de 0.
      Étant donné un identifiant inconnu
      Quand `ea replay <id>`
      Alors message d'erreur et code de sortie différent de 0.

  Règle: RM-10, Droits : l'API d'administration exige `Authorization: Bearer <jeton>`. Les routes `/webhooks/*` n'utilisent pas ce jeton.

    @CA-34 @BE-10 @RM-10
    Scénario: CA-34, Chaque commande appelle l'API et affiche le résultat, code de sortie 0.
      Étant donné l'API en marche
      Quand `ea list`, `ea show <id>`, `ea replay <id>`
      Alors chaque commande appelle l'API et affiche le résultat, code de sortie 0.

    @CA-36 @BE-11 @RM-10
    Scénario: CA-36, Réponse 401.
      Étant donné un jeton absent ou faux
      Quand appel de `/admin/*`
      Alors réponse 401.

    @CA-37 @BE-11 @RM-10
    Scénario: CA-37, Réponse 2xx.
      Étant donné un jeton valide
      Quand appel de `/admin/*`
      Alors réponse 2xx.

    @CA-38 @BE-11 @RM-10
    Scénario: CA-38, Réponse 400 : le jeton n'ouvre pas les routes de webhooks.
      Étant donné un jeton d'administration
      Quand `POST /webhooks/stripe` avec ce jeton mais sans signature valide
      Alors réponse 400 : le jeton n'ouvre pas les routes de webhooks.

    @CA-39 @BE-11 @RM-10
    Scénario: CA-39, Le processus s'arrête avec une erreur explicite.
      Étant donné jeton d'administration non configuré
      Quand démarrage du processus
      Alors le processus s'arrête avec une erreur explicite.

  Règle: RM-11, Purge quotidienne des événements créés il y a plus de 30 jours, livraisons associées comprises.

    @CA-40 @BE-12 @RM-11
    Scénario: CA-40, Événement et livraisons supprimés.
      Étant donné un événement vieux de 31 jours, tous ses statuts terminaux
      Quand passage de la purge
      Alors événement et livraisons supprimés.

    @CA-41 @BE-12 @RM-11
    Scénario: CA-41, Événement conservé.
      Étant donné un événement vieux de 29 jours
      Quand passage de la purge
      Alors événement conservé.

    @CA-42 @BE-12 @RM-11
    Scénario: CA-42, Événement conservé.
      Étant donné un événement vieux de 31 jours avec une livraison `PENDING`
      Quand passage de la purge
      Alors événement conservé.

  Règle: RM-12, Le journal ne renvoie jamais les secrets. Les en-têtes de signature ne sont pas stockés.

    @CA-25 @BE-08 @RM-12
    Scénario: CA-25, 2 événements.
      Étant donné un journal de 3 événements dont 2 Stripe
      Quand `GET /admin/events?provider=stripe`
      Alors 2 événements.

    @CA-27 @BE-08 @RM-12
    Scénario: CA-27, Seuls ceux de la plage sont renvoyés.
      Étant donné des événements sur plusieurs jours
      Quand `GET /admin/events?from=…&to=…`
      Alors seuls ceux de la plage sont renvoyés.

    @CA-28 @BE-08 @RM-12
    Scénario: CA-28, Aucun secret ni en-tête de signature dans la réponse.
      Étant donné une réponse du journal
      Quand `GET /admin/events/:id`
      Alors aucun secret ni en-tête de signature dans la réponse.
