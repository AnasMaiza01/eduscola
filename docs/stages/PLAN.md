# Plan — module Stages et PFE (branche `feature/stages-pfe`)

Point de départ : le plugin `internships` couvre déjà l'essentiel du workflow (commit b2b465c). Ce plan est un **delta** : il ajoute la couche permissions/policies, aligne les règles sur la nouvelle spec et construit les écrans demandés. On garde l'id de plugin `internships` et les tables `internships__*` : les renommer casserait les installations, le registre des migrations et les données existantes.

## Décisions à valider (défaut proposé en gras)

| # | Sujet | Conflit | Proposition |
|---|---|---|---|
| D1 | Noms de permission `stages.*` | Le manifeste impose le préfixe de l'id du plugin (`internships.`). | **Ajouter un champ `marketplace.permissionNamespace: 'stages'`** (petit changement de contrat) pour garder vos noms tels quels. |
| D2 | Mot de passe temporaire 72 h pour l'encadrant pro | CLAUDE.md impose aujourd'hui un lien de définition de mot de passe, jamais un mot de passe. Le core ne sait pas forcer un changement. | **Appliquer la spec** : migration control-plane (`users.must_change_password`, `password_expires_at`), connexion refusée après expiration, écran de changement forcé à la 1re connexion. Ce changement touche le chemin d'authentification de tous les tenants. Alternative : garder le lien, qui est plus sûr et déjà fait. |
| D3 | Valeurs par défaut | Elles changent par rapport à b2b465c : quota 5→6, jurés 2→3, seuil ≥ → strictement >, mot de passe 72 h. | **Nouveaux défauts.** Ils s'appliquent à toutes les écoles qui ne les ont pas surchargés (seules les surcharges sont stockées). |
| D4 | Qui donne les autorisations (soutenance de suivi, dépôt du rapport) | Aujourd'hui c'est l'encadrant **pro**. | **Encadrant académique** (`stages.autorisation.give`), table dédiée par type d'autorisation. L'ancien drapeau entreprise est conservé en lecture seule. |
| D5 | Qui valide les jalons | Aujourd'hui l'encadrant pro (le réglage `academicMayValidate` existe). | **Encadrant académique** par défaut, l'encadrant pro en option dans les réglages. Point ouvert signalé. |
| D6 | Avancement | Calcul actuel : 50 % tâches + 50 % jours remplis. | **50 % jalons atteints + 50 % jours ouvrés *validés*.** On ajoute un historique stocké (instantané quotidien et à chaque validation) pour la courbe. |
| D7 | Menu, routes, page d'accueil et widgets venant du manifeste | Le menu est codé en dur dans `AppShell`. | **Contribution UI déclarée dans le manifeste, avec `can`.** La gateway la filtre (`GET /plugins/ui`) et `AppShell` fusionne les sections. Seul le plugin Stages migre ; les autres modules restent en dur. |
| D8 | Police Geist | Pas dans le dépôt. | **Fichiers woff2 Geist (licence OFL) auto-hébergés** dans `apps/web/public/fonts`, avec Inter en repli. Aucun paquet npm ajouté. |
| D9 | Base de la branche | — | **`feature/stages-pfe` part de `fix/deployment-and-health-workflows` (qui contient b2b465c)**, pas de `main`. |

## Correspondance données spec → existant
| Spec | Existant / à créer |
|---|---|
| dossiers_stage | `internships__internship` + colonne `nature` (via le type) |
| documents_stage | `internships__document` (versions, `superseded_at`) |
| encadrants_pro | contact sur le stage + compte control-plane |
| affectations_encadrement | `internships__supervision_request` (initiateur, statut) |
| quotas_enseignant | `internships__teacher_quota` |
| jalons_cdc | `internships__milestone` |
| journal_quotidien | `internships__logbook_entry` + colonnes `difficulties`, `skills[]`, `milestone_id` à vérifier ou ajouter |
| avancement_historique | **nouvelle** table `internships__progress_snapshot` |
| autorisations | **nouvelle** table `internships__authorization` |
| soutenances | `internships__defense` (kind `mid_term` / `final`) |
| jury_membres | `internships__defense.jury` en JSONB → **nouvelle** table `internships__jury_member`, unique (soutenance, enseignant) |
| notes_jury | `internships__pv_jury`, unique (pv, juré) |
| stages_config | `internships__settings` |
| audit | `internships__event` + audit plateforme |
| utilisateurs.specialite | déjà présent (`students.specialization`) |

## Lots

### Lot 1 — Permissions, policies, manifeste, config, activation
- **Contrats** : `contracts/internship-permissions.ts` contient les 13 permissions, le mapping par défaut rôle → permissions (utilisé une seule fois, à l'installation) et l'extension `UiContributionSchema` (`can`, `section`, `home`, `widgets`), plus `permissionNamespace` (D1).
- **Plugin** : migration 0014, table `internships__role_permission (role_id, permission)` remplie à l'activation de façon idempotente (`ON CONFLICT DO NOTHING`). RPC `permissions.get/set`. Le manifeste déclare permissions, menu, routes, accueil par profil et widgets.
- **Gateway** : `internships/stages-policy.service.ts`, avec une fonction unique `can(action, resource)` = permission + propriété (étudiant du dossier, encadrant académique ou pro affecté, juré de *cette* soutenance) + tenant + statut. Elle remplace `isAdminOrManager()` et les capacités déduites du nom de rôle dans `assertMay`. Chaque réponse porte `can: { action: bool, reason? }` ; ajout de `GET /internships/me/permissions` et `GET /plugins/ui`.
- **Web** : composant `<Can do on>` (lit `resource.can` / les permissions, affiche la raison si refusé) et `AppShell` qui fusionne les sections du manifeste.
- **Config** : nouveaux défauts (D3) ; réglage `passwordTtlHours` (72) ; écran Paramètres › Permissions (matrice rôle × permission par école).
- **Tests** : unitaires de la policy (permission sans propriété = refus, statut verrouillé = refus, autre tenant = 404) ; e2e d'activation et désactivation (404), provisioning rejoué deux fois.

### Lot 2 — Dossier, documents, lettre, parcours optionnel
- Colonne `nature` (NORMAL_OBLIGATOIRE | NORMAL_OPTIONNEL | PFE) sur `internships__type` ; règle « CAHIER_CHARGES requis si PFE ».
- Clôture sans soutenance (réglage du type) après validation de l'attestation.
- Lettre : gabarit par tenant (gabarit DOCX si présent, sinon pdfkit), document non modifiable, e-mail envoyé de façon asynchrone.
- Écran **Étudiant · Dossier** : 3 cartes radio, liste des documents, motif de rejet en encadré rouge, lettre verrouillée « X sur Y validés ».
- Tests : transitions de document, gabarit propre à chaque tenant.

### Lot 3 — Formulaire PFE, compte encadrant pro
- D2 : mot de passe aléatoire, haché, expirant, changement forcé, jamais logué ni placé dans un événement. Si l'e-mail existe déjà, le compte est rattaché à l'école.
- Écran **Étudiant · Formulaire PFE** : spécialité verrouillée, durée vérifiée en direct, liste de vérification, brouillon / soumettre.
- Tests : durée (unitaire), création ou rattachement, expiration, aucune trace du mot de passe.

### Lot 4 — Encadrement, quotas
- Double flux (déjà en place), validation par `stages.encadrement.validate`, e-mail à chaque changement, verrou transactionnel conservé.
- Écrans **Enseignant · Mes encadrements** (quota, étudiants sans encadrant) et **Admin · Validations** (4 compteurs, files, quota par défaut et exceptions).
- Tests : quota sous concurrence, quota atteint = proposition et validation refusées.

### Lot 5 — Journal, avancement, autorisations, soutenance de suivi
- Journal : champs complets, modalité PRESENTIEL / EN_LIGNE, `jalon_cdc_id`, validation par l'académique.
- Avancement selon D6, avec historique.
- Autorisations selon D4 ; soutenance de suivi si avancement strictement > seuil **et** autorisation donnée ; l'admin accepte (date, lieu, jury) ou refuse avec motif.
- Écrans **Étudiant · Mon stage** (parcours 8 étapes, courbe avec ligne du seuil, deux conditions) et **Étudiant · Journal** (modalité segmentée, compétences en étiquettes, calendrier).
- Tests : seuil strict (60 % → refus, 60,01 % → ok), formule, unicité (dossier, date).

### Lot 6 — Clôture, jury, PV, PDF
- Table `internships__jury_member` (PRESIDENT / RAPPORTEUR / MEMBRE, 3 au minimum), notes masquées jusqu'à complétude, validation par `stages.pv.validate`, verrouillage + PDF ; fiche d'évaluation scannée ; rapport bloqué sans autorisation.
- Écran **Jury · PV** (lignes des autres jurés cadenassées, « N notes sur M »).
- Tests : masquage, saisie limitée à sa seule ligne, verrouillage.

### Lot 7 — Écrans restants, i18n, isolation
- Écrans : planification, demandes de soutenance de suivi, PV à valider, paramètres et quotas, encadrement et clôture (étudiant), espace encadrant pro.
- Tokens du thème (variables CSS de neutres et de statuts, accent du tenant + teinte 8 %), Geist (D8), accessibilité (cibles ≥ 44 px, `aria-*`, contraste).
- i18n FR/EN complète.
- Suite A/B étendue : données, fichiers, liens, cache, jobs, e-mails, PDF, permissions.

## Migrations (toutes idempotentes)
- Plugin : `0014_stages_permissions` (lot 1), `0015_stages_nature` (2), `0016_stages_journal_progress_auth` (5), `0017_stages_jury` (6), avec leurs miroirs Prisma `prisma/tenant/migrations/2026111x…`.
- Placement des nouvelles tables dans `table-placement.ts` + `split-tenant-years.ts`.
- Control plane (D2, lot 3) : `prisma/control/migrations/…_password_expiry`.
- Application : `npm run prisma:migrate` en dev. **En prod, seulement à la main et après votre accord.**

## Méthode par lot
Les tests ciblés passent (`build`, `boundaries`, unitaires, e2e du lot, `web:typecheck`/`i18n:check` si l'interface est touchée), `PROGRESS.md` est mis à jour, puis un commit sur `feature/stages-pfe`. Pas de déploiement ni de redémarrage sans votre accord.


## Spec « Stages & PFE » du 2026-11-18 — décisions
Nouvelle spec reçue (cahier des charges, 9 phases). Décisions prises avec vous le 2026-11-18 :
- **Base** : on étend le plugin `internships` existant (tables `internships__*`, espaces par rôle). Les routes `/stages/...` de la spec deviennent des alias des espaces `/dashboard/internships/<espace>`. Pas de nouveau plugin `stages`.
- **Pile** : celle du dépôt, pas celle de la spec — Tailwind sans shadcn, `fetch` sans TanStack Query, catalogues `locales/fr/*.ts` (pas `fr.json`), Recharts seulement dans un module chargé à la demande, Prisma comme source du schéma + SQL paramétré, comptes = utilisateurs de la plateforme (référencés par id), jury = relation (enseignant siégeant à *cette* soutenance), règles chiffrées = réglages d'école avec les valeurs de la spec par défaut.
- **D2 confirmé** : mot de passe temporaire + changement forcé pour l'encadrant pro (lot « auth »).
- **D4 confirmé** : les deux autorisations (soutenance de suivi, dépôt du rapport final) sont données par l'**encadrant académique** — table `internships__authorization`.
- **D6 remplacé** : la formule d'avancement est un **réglage de l'admin** (`progress.formula`) — `weighted` (actuelle, par défaut pour ne rien changer en silence) ou `milestones_by_journal` (celle du cahier des charges : jalons couverts par une entrée de journal validée ÷ tous les jalons, au poids).
- **Jeu de démo** : école `acme` du stack de dev (`scripts/seed-stages-demo.mjs`).
- Inchangé : 3 jurés au minimum (président + rapporteur + membre).

### Correspondance modèle de la spec → existant
| Spec | Existant |
|---|---|
| `DossierStage` / `typeStage` / `specialiteAuto` / `statut` | `internships__internship` / `internships__type.nature` (0015) / `speciality` (copiée du dossier étudiant, jamais saisie) / graphe de statuts (libellés BROUILLON…CLOTURE à l'affichage) |
| `DocumentStage` + `TypeDocument` | `internships__document` (versions) + `internships__document_type` (`demande`, `convention`, `attestation-stage`, `cahier-charges`, `lettre-affectation`, `autorisation-entreprise`, `fiche-eval-scan`, `rapport-final` (0015)) |
| `AffectationEncadrement` | `internships__supervision_request` (initiateur, statut, verrou de quota) + `internships__teacher_quota` |
| `JournalQuotidien` (unique dossier × jour) | `internships__logbook_entry` (`entry_date` unique par dossier, `milestone_ids`, `difficulties`, `work_mode`, statut `approved`) |
| `avancementPct` | calculé à la lecture (`progressOf`), jamais stocké |
| `SoutenancePV` / `NoteJury` | `internships__defense` (+ `internships__jury_member`, 0015) / `internships__pv` + `internships__pv_jury` (une ligne par juré) |
| autorisation | `internships__authorization` (0015) — l'ancien drapeau `company_authorized` reste en lecture seule |
| évaluation entreprise | `company_evaluation_score` / `_submitted_at` / `_submitted_by` (0015) |
| `quotaMax` | `internships__teacher_quota` (+ défaut d'école) |
