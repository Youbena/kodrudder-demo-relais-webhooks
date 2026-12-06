### Parcours principaux

Il n'y a pas d'interface graphique (X-01). Les « écrans » sont les surfaces d'interaction : réponses HTTP aux fournisseurs, API d'administration (JSON) et sorties de la CLI `ea`. Seuls U-02 et U-01 agissent à la main. U-03 n'a pas de parcours, sa surface est S-01 et S-02.

**P-01 : Personne d'astreinte (U-02), retrouver puis rejouer un événement**

1. Lancer `ea list --provider stripe --status FAILED` pour lister les événements en échec.
2. Repérer l'événement dans le tableau (identifiant, fournisseur, date, statut agrégé).
3. Lancer `ea show <id>` : détail de l'événement et état de chaque livraison.
4. Lancer `ea replay <id>` pour toutes les destinations, ou `ea replay <id> --destination A` pour une seule.
5. Lire la confirmation (livraisons remises en `PENDING`), puis relancer `ea show <id>` pour suivre le résultat.
6. En cas d'erreur (identifiant inconnu, destination retirée, jeton refusé), lire le message et le code de sortie non nul.

**P-02 : Développeur de l'équipe (U-01), vérifier qu'aucun événement n'est perdu**

1. Après une panne d'un service interne, lancer `ea list --from <date> --status PENDING`.
2. Constater que les livraisons sont en attente de retry (aucune perte, BE-07).
3. Lancer `ea show <id>` sur un événement : nombre de tentatives, prochaine échéance, dernière erreur.
4. Si une livraison est `FAILED`, rejouer avec `ea replay <id> --destination <nom>`.

### Écrans et surfaces

| ID | But | Éléments clés | États à gérer | CA |
|---|---|---|---|---|
| S-01 | Réception Stripe : `POST /webhooks/stripe` | Corps brut, `Stripe-Signature`, réponse HTTP sans corps utile | 200 enregistré ou doublon, 400 signature, horodatage ou identifiant invalide, 413 trop gros, 500 écriture échouée | CA-01 à CA-04, CA-08 à CA-14 |
| S-02 | Réception GitHub : `POST /webhooks/github` | Corps brut, `X-Hub-Signature-256`, `X-GitHub-Delivery` | 200, 401 signature absente ou fausse, 400 identifiant absent, 413, 500 | CA-05 à CA-07, CA-09 à CA-14 |
| S-03 | Liste du journal : `GET /admin/events` et `ea list` | Filtres `provider`, `status`, `from`, `to` ; colonnes id, fournisseur, date, statut agrégé | Liste vide (message « aucun événement », code 0), filtre sans résultat, 401 jeton, API injoignable (CLI) | CA-25 à CA-27, CA-34, CA-36, CA-37 |
| S-04 | Détail d'un événement : `GET /admin/events/:id` et `ea show` | Événement, une ligne par livraison (destination, statut, tentatives, prochaine échéance, dernière erreur) ; aucun secret | 404 inconnu, livraisons `PENDING` avec échéance, `FAILED`, événement sans livraison (aucune destination) | CA-17, CA-26, CA-28, CA-34 |
| S-05 | Rejeu : `POST /admin/events/:id/replay` et `ea replay` | Option `destination`, confirmation listant les livraisons remises en `PENDING` | Succès, 404 événement inconnu, 409 destination retirée, livraison déjà due (une seule tentative), 401 | CA-29 à CA-33, CA-35 |
| S-06 | Démarrage et erreurs de configuration | Message sur la sortie d'erreur, code de sortie non nul | Jeton absent : arrêt explicite ; destination sans secret : avertissement | CA-39 |

### Sorties de la CLI

| Commande | Succès | Échec |
|---|---|---|
| `ea list` | Tableau lisible, une ligne par événement, option `--json` (H) | Message court, code de sortie non nul |
| `ea show <id>` | Bloc événement, puis tableau des livraisons | « Événement introuvable », code non nul |
| `ea replay <id>` | Une ligne par livraison remise en `PENDING` | Message d'erreur avec cause (404, 409, 401), code non nul |

### Règles d'accessibilité et mobile

- Pas de mobile ni de navigateur : la CLI doit rester lisible dans un terminal de 80 colonnes, sans retour à la ligne qui casse un tableau.
- Ne jamais coder un statut par la seule couleur : le mot (`PENDING`, `DELIVERED`, `FAILED`) est toujours affiché.
- Aucune interaction obligatoire : toute commande fonctionne sans invite, ce qui la rend utilisable au clavier seul et par un lecteur d'écran.
- Chaque erreur nomme la cause et l'action possible (jeton, identifiant, destination), et utilise le code de sortie pour les scripts.
- Les réponses JSON de l'API ont une forme stable et un code HTTP cohérent avec les critères CA, pour que la CLI et un futur front les consomment sans cas particulier.
- Si une interface graphique est ajoutée plus tard (X-01), reprendre les mêmes états et viser WCAG 2.2 niveau AA (clavier, focus visible, contraste), à tester sur le rendu réel.
