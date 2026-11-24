# Avancement — module Stages et PFE

Branche : `feature/stages-pfe` (base : `fix/deployment-and-health-workflows` @ b2b465c). Plan validé tel quel (D1–D9 = défauts proposés).

## Fait
### Lot 1 — permissions, policies, manifeste, config, activation ✅
- **Contrats** : `contracts/internship-permissions.ts` contient les 13 permissions avec leur relation, `defaultStagesGrants` et `STAGES_MANAGEMENT_PERMISSIONS`. Le manifeste gagne `marketplace.permissionNamespace` (D1) et `ui.{navEntries.section, home, widgets}` avec `can` ; la validation vérifie que chaque `can` est déclaré.
- **Plugin** : `src/permissions.ts`, avec la migration `0014_stages_permissions` (`internships__role_grant`) et les RPC `stages.grants.resolve/set` et `stages.ui`. Le manifeste déclare permissions, menu par section et accueil par profil. Le défaut d'installation est persisté une fois par rôle.
- **Gateway** :
  - `stages-policy.service.ts` : `StagesPolicy`, `@StagesCan` et `StagesPermissionGuard` (remplace tous les `@Roles` des deux contrôleurs Stages).
  - `stages-capacity.ts` : décision pure permission + relation, utilisée par `assertMay(…, perms)`. `isAdminOrManager` est supprimé.
  - Routes `GET /internships/ui`, `GET /internships/permissions`, `PUT /internships/permissions/:roleId`.
  - Les notifications de l'équipe vont aux rôles qui détiennent `stages.documents.validate`.
  - Un compte sans rôle est non restreint, comme ailleurs sur la plateforme (FeatureGuard).
- **Web** :
  - `stages-access.tsx` : `StagesAccessProvider`, `useStagesAccess`, `useCan`, `<Can do on>`.
  - Le menu latéral est construit depuis le manifeste, une entrée par section.
  - Route `/dashboard/internships/:view` (manage / student / supervision / company) choisie par permission ; la redirection du tableau de bord se fait par permission.
  - Onglet **Permissions** (matrice rôle × permission, `StagesPermissionsAdmin.tsx`).
  - Plus aucun test de nom de rôle dans `components/internships/*`, `StagesPage` ni `App.tsx` pour les stages.
- **Config (D3)** : quota 6, minimum 3 jurés, seuil de la soutenance de suivi **strictement** supérieur. La durée de validité de 72 h existe déjà (`accountSetupLinkHours`) ; le lot 3 la réutilise pour le mot de passe temporaire.
- **Prisma** : modèle `InternshipsRoleGrant`, migration `20261117180000_stages_permissions`, placement dans les tables partagées. Appliqué en **dev** sur 17 schémas ; `t_acme` correspond au template (« No difference detected »).
- **Doc** : `settings.md` §5, `README.md`, `docs/claude-spec.md` (section « Stages module — permissions & policies »), `CLAUDE.md`.
- **Tests** : unitaires 14 + 6 + 8 (nouveau `apps/gateway/src/internships/stages-policy.test.ts`). E2E `internships-pfe` 179/179, `internships-pfe-tenants` 60/60 (nouvelle section 8 : permissions par école, révocation immédiate API et UI, isolation A/B, rôle non restreint, provisioning rejoué deux fois), `internships`, `internships-workflow` 117, `table-placement`, `year-split`, `scoping`, `rbac`, `notifications`, `documents`, `mail`, `build`, `boundaries`, `web:typecheck`, `test:ui:typecheck`, `i18n:check`, `test:i18n` : tous verts.

### Maquettes appliquées (`internships_module_design/`) ✅
Les 7 écrans de la maquette sont appliqués à l'interface, sur les données que l'API renvoie déjà.
- **Langage visuel** : `components/internships/stages-ui.tsx` regroupe les cartes, pastilles de statut, boutons de 46/40 px, le parcours, la courbe SVG avec seuil, les compteurs, le contrôle segmenté et les onglets d'espace. La police Geist est auto-hébergée (`public/fonts/Geist-latin.woff2` + licence OFL, D8) et limitée au module par la classe `.stages-ui`.
- **Étudiant** (`StudentSpace.tsx`, ouvert par `StudentHome` quand l'étudiant a un dossier PFE en cours ; onglet dans `?tab=`) :
  - Mon stage : parcours en 8 étapes déduit du dossier, avancement avec courbe et seuil, conditions de la soutenance de suivi, journal, documents officiels.
  - Dossier et documents : nature du stage en lecture seule, motif de rejet, lettre « X sur Y validés ».
  - Formulaire PFE : en page, durée vérifiée en direct, liste de vérification, brouillon ou soumission.
  - Journal : modalité, jalons, compétences en étiquettes, calendrier du mois, dernières entrées.
- **Enseignant** (`SupervisorHome.tsx`) : quota personnel, ce qui m'attend, mes étudiants, mes jurys et étudiants sans encadrant. Le PV de jury est un écran à part (`JuryPv.tsx`) : lignes des autres jurés masquées selon l'API, ma rubrique, dossier de l'étudiant.
- **Administration** : nouvel onglet **Validations** (`ValidationsDesk.tsx`), avec 4 compteurs et 4 files (documents, propositions d'encadrement avec quota, demandes de soutenance de suivi, PV prêts) et le quota par défaut avec ses exceptions.
- **Backend** :
  - RPC en lecture seule `pfe.validations.queue` et route `GET /internships/validations`. Elle est réservée aux comptes non restreints qui détiennent une permission de gestion.
  - `GET /internships/supervision/teachers` renvoie désormais à un enseignant **sa seule ligne** (son quota).
  - 6 vérifications e2e ajoutées, `e2e:internships-pfe` 185/185.
- **Écarts assumés** (les données n'existent pas encore) :
  - Les 3 cartes radio de nature, prévues au lot 2, sont remplacées par le type choisi à la déclaration, en lecture seule.
  - L'autorisation de soutenance reste celle de l'encadrant **pro**, en attendant D4 (lot 5).
  - La colonne « Avancement / dernier journal » est absente de la liste enseignant.
  - Les boutons « Exporter » et « Planifier une soutenance » de l'admin ne sont pas repris : la planification se fait depuis le dossier.
  - Le compte de l'encadrant pro reçoit un **lien** pour définir son mot de passe (la maquette parle d'un mot de passe temporaire : D2, lot 3).

## Points signalés
- La relation (étudiant, enseignant, encadrant pro) reste déduite par `ScopeService` de la plateforme, qui s'appuie sur le nom du rôle (Teacher/Student/`Company supervisor`). C'est hors du module ; à traiter au niveau plateforme si vous le souhaitez.
- La dérive control-plane `tenants.dashboard_background` signalée par `prisma:drift` existait avant ce lot.
- Le backend de dev **n'a pas été redémarré** (accord requis). L'interface de dev ne verra le lot 1 qu'après `pm2 restart eduscola2-backend`.
- Prod : rien de migré ni de déployé.

## Reste
- Lot 2 : nature des stages (NORMAL_OBLIGATOIRE / NORMAL_OPTIONNEL / PFE), CAHIER_CHARGES si PFE, clôture sans soutenance, lettre selon le gabarit du tenant, écran Étudiant · Dossier.
- Lots 3 → 7 selon `PLAN.md`. Prochaine migration plugin : `0015_stages_nature`.

## Commandes
- Gates : `npm run build && npm run boundaries`
- Unitaires : `npm run test:internships-rules`
- E2E : `npm run e2e:internships-pfe`, `npm run e2e:internships-pfe-tenants` (+ `e2e:internships`, `e2e:internships-workflow`, `e2e:table-placement`, `e2e:scoping`, `e2e:rbac`)
- Web : `npm run web:typecheck && npm run i18n:check && npm run test:i18n`
- Migrations dev : `npm run prisma:migrate` ; vérification du template : `npx prisma migrate diff --config prisma/tenant/prisma.config.ts --from-config-datasource --to-schema prisma/tenant/schema.prisma --exit-code`
- Prod : jamais sans accord.

### Interfaces par rôle (2026-11-18) ✅
Exigence « chaque rôle a sa propre interface, pas une même page avec des boutons cachés ».
- **Manifeste** : nouveau champ `ui.spaces` (contrat validé) — 5 espaces, chacun avec son menu et ses `can` : `validations` (administration), `supervision` (encadrant académique), `jury` (membre de jury, relation vérifiée), `company` (encadrant pro, lecture seule), `student`.
- **Gateway** : `GET /internships/ui` renvoie les espaces détenus et leur menu filtrés côté serveur ; l'espace jury n'est proposé qu'à un enseignant qui siège dans au moins un jury.
- **Web** : routes `/dashboard/internships/<espace>/<section>[/<id>]`, une page d'accueil (1re entrée du menu), un menu et des écrans par espace ; sélecteur d'espaces seulement pour un utilisateur multi-espaces, menus jamais fusionnés. L'ancien onglet « Mes jurys » quitte l'espace enseignant (`JuryHome.tsx`). `manage` redirige vers `validations`, `?tab=` de l'étudiant vers sa section.
- **Configuration** : l'administrateur choisit les espaces de chaque rôle dans Paramètres › Permissions (ligne « Espaces visibles par ce rôle »). L'Admin (rôle non restreint) a par défaut l'espace Validations seul ; il garde toujours `stages.config.manage`.
- **Tests** : `e2e:internships-pfe-tenants` 68/68 (espaces par rôle, relation jury, menus filtrés pour un Manager), `e2e:internships-pfe` 185/185, `e2e:internships`, `e2e:internships-workflow` 117, unitaires 14 + 6 + 9.
- **Écart** : l'encadrant pro garde par défaut `stages.journal.validate` et `stages.autorisation.give` (D4/D5 non tranchés) ; son espace est en lecture seule dès que l'école retire ces deux permissions dans la matrice.

### Spec « Stages & PFE » — Phase 1 : schéma, migrations, réglage d'avancement, jeu de démo (2026-11-18) ✅
Décisions de la spec et correspondance avec l'existant : `PLAN.md`, section « Spec « Stages & PFE » du 2026-11-18 ».
- **Migration plugin `0015_stages_spec_alignment`** (idempotente) + jumeau Prisma `20261118120000_stages_spec_alignment` :
  - `internships__type.nature` (mandatory / optional / pfe), complété depuis `pfe_workflow` et le type `facultatif` ; exposé dans l'API des types (contrat `INTERNSHIP_NATURES`).
  - `internships__authorization` : autorisations de l'encadrant **académique** (D4), une seule active par type d'autorisation (index unique partiel, non déclaré dans Prisma).
  - `internships__jury_member` : membres du jury par soutenance (unique soutenance × enseignant), rempli depuis `defense.jury` et tenu à jour par les deux chemins d'écriture.
  - Évaluation entreprise : `company_evaluation_score`, `_submitted_at`, `_submitted_by`.
  - Types de documents intégrés `rapport-final` et `convocation` (généré).
  - Placement dans `table-placement.ts` + règles `split-tenant-years.ts`.
- **Réglage `progress.formula`** (admin, Paramètres › PFE) : `weighted` (défaut, rien ne change pour les écoles) ou `milestones_by_journal` (règle du cahier des charges). Calcul pur `milestoneCoverage` dans `services/progress.ts`, testé. Le libellé du seuil dit désormais « strictement supérieur ».
- **Jeu de démo** `scripts/seed-stages-demo.mjs` (acme uniquement, refuse le port prod, marqueurs `[STAGES]` / `@stages-demo.example`, `--rollback`) : 3 enseignants (dont 1 juré), 3 étudiants avec spécialité, 1 encadrante pro (Vermeg), 1 admin, connexions avec `DEMO_PASSWORD`, 3 dossiers brouillon (2 PFE, 1 stage obligatoire). Appliqué en dev.
- **Tests** : unitaires 14 + 7 + 9 ; e2e `internships-pfe` 185, `internships-pfe-tenants` 68, `internships` 63, `internships-workflow` 117, `table-placement` 5, `year-split` 20 ; `build`, `web:typecheck`, `i18n:check`, `test:i18n`. `t_acme` = template Prisma (« No difference detected ») après le chemin runtime des e2e.
- **Appliqué** : dev seulement (17 schémas). Prod : rien.

### Points pour la revue de la phase 1
- L'encadrante pro ne voit le dossier de Sarra qu'une fois celui-ci **approuvé** par l'école (règle existante) : le jeu de démo s'arrête aux brouillons ; la phase « jeu de démo complet » le fera avancer.
- Rapport final : la spec bloque son dépôt tant que le document `AUTORISATION_ENTREPRISE` n'est pas VALIDE ; avec D4, l'autorisation vient de l'encadrant académique. À trancher : document entreprise, autorisation académique, ou les deux ?
- La suppression de l'ancienne colonne JSON `defense.jury` n'est pas faite (un DROP bloquerait `deploy.sh`).

### Tableau de bord étudiant (maquette du 2026-11-18) ✅
L'espace étudiant reprend la maquette « Stage PFE · tableau de bord ». Seule la présentation change : tout vient des données que l'API renvoie déjà.
- **Menu** : barre de menu en haut, la même (`SpaceMenu`) que les espaces administration, encadrant, jury et entreprise (retour #514 : le rail à gauche rendait l'espace étudiant différent du module administrateur ; `SpaceRail` est supprimé).
- **Manifeste** : le menu étudiant gagne trois entrées, `supervision`, `progress` et `closing`. Il se lit désormais : overview, dossier, form, supervision, journal, progress, closing, all, offers. Les libellés sont Tableau de bord, Documents, Formulaire PFE, Encadrement, Journal, Avancement, Clôture.
- **Tableau de bord** (`StudentDashboard.tsx`) :
  - En-tête : type · spécialité, avec la pastille de statut.
  - `PhaseStepper` sur les 5 phases calculées par le serveur (`pfe.phase`), cliquable, avec une phrase « ce qu'il faut faire maintenant ».
  - Jauge d'avancement avec le nombre de jalons, barres, courbe de progression.
  - Prochaines actions : d'abord ce qui est à faire, en ambre avec un bouton, puis l'état des conditions.
  - Encadrants, liste de vérification des documents, et carte de la soutenance de suivi (grisée tant qu'elle est verrouillée, avec le nombre de conditions manquantes).
- **Nouveaux écrans** :
  - Encadrement : académique, historique des demandes, proposition ou retrait, encadrant entreprise, autorisation.
  - Avancement : jauge, statistiques, courbe avec seuil, jalons.
  - Clôture : fiche d'évaluation, rapport final, soutenance finale, PV, lettre.
- `StudentOverview`, `journeySteps` et `Journey` sont supprimés, remplacés par les éléments ci-dessus.
- **Tests** : `build`, `boundaries`, `web:typecheck`, `i18n:check`, `test:i18n`, unitaires 14 + 7 + 9, `e2e:internships-pfe-tenants` 68/68 (menu étudiant mis à jour), `e2e:internships-pfe` 185/185.
- Le backend de dev doit redémarrer pour servir les 3 nouvelles entrées du menu ; avant cela, le tableau de bord s'affiche sans elles.

## 2026-11-24 — Formule d'avancement `journal_ai` (feedback #519)

- **Troisième valeur de `progress.formula`** : `journal_ai`. Même ratio que `milestones_by_journal` (poids des tâches couvertes ÷ poids total), mais c'est l'IA (Claude Haiku via `ctx.ai`, feature `internship-progress`) qui dit quelles tâches du cahier des charges chaque entrée de journal VALIDÉE couvre. Les liens saisis par l'étudiant ne comptent plus dans cette formule.
- **Quand** : à la validation d'une entrée (`logbook.reviewEntry` → `compareJournalWithTasks` dans `pfe.ts`). Un appel pour au plus 15 entrées validées non encore comparées. Best-effort : IA éteinte ou budget épuisé → la validation réussit, l'entrée reste en attente (`aiPendingEntries` dans la réponse d'avancement) et repart à la validation suivante.
- **Stockage** : `internships__logbook_entry.ai_milestone_ids` (migration plugin 0018 + jumeau Prisma). NULL = pas comparée. Remis à NULL quand l'entrée est renvoyée/modifiée, et pour tout le dossier quand une tâche est ajoutée ou reformulée.
- **Garde-fous** : texte du journal = donnée (balises, consigne système), seules les entrées validées par un encadrant partent, la réponse est filtrée sur les ids demandés (`services/journal-ai.ts`, testé). Défaut inchangé : `weighted`.

## 2026-11-24 — Un compte pour chaque encadrant professionnel (feedback #520)

- **Tous les types de stage** : `pfe.companyAccount.pending` ne demande plus un type PFE. Tout dossier validé (statut hors brouillon / soumis / en examen / refusé / annulé) qui nomme l'e-mail d'un encadrant professionnel lui donne un compte (même chemin qu'avant : lien pour choisir le mot de passe, jamais de mot de passe ; e-mail connu = rattaché). Le crochet de la gateway tourne après TOUTE transition faite par le personnel, plus seulement `approved`.
- **Encadrement et quotas** : nouvelle section « Encadrants professionnels » (`GET /internships/company-supervisors`, personnel uniquement, `pfe.companySupervisors.list`) — une ligne par e-mail avec entreprise, nombre de dossiers et état du compte. Bouton « Créer les comptes manquants » (et par ligne) pour les dossiers validés avant ce changement (`POST /internships/company-supervisors/accounts`, `stages.encadrement.validate`, confirmation car des e-mails partent).
- Réglage inchangé : `phases.companyAccounts` reste l'interrupteur.


## 2026-11-24 — Rapport QA « Parcours Stages » (iTeam University, 35 points)

- **Critiques** : C1 le `Modal` partagé appelle `preventDefault()` (les modales Stages rechargeaient la page : entrée de journal perdue, retour en haut de page) ; une modale ne se ferme qu'en cas de succès ; dates du journal bornées à la période. C2 un type de document exigé par le type de stage (ou la fiche d'évaluation) reste déposable même désactivé/absent (`uploadableDocType`) ; désactiver un type encore exigé est refusé. C3 e-mail/téléphone de l'encadrant pro validés côté serveur (`SUPERVISOR_EMAIL`/`SUPERVISOR_PHONE`) ; pas de compte pour une adresse invalide. C4 nouvelle exigence `start_date` (vers `in-progress`) : démarrer avant la date = dérogation motivée, ou « démarrer aujourd'hui et décaler les dates » (`shiftDates`, même durée, tracé `dates_changed`).
- **Majeurs** : renvoi pour correction motivé (`isReturnForCorrection`) et motif affiché à l'étudiant ; un seul journal (le journal hebdomadaire refusé sur un dossier PFE à journal quotidien, `dailyJournal` dans l'aperçu) ; documents de fin seulement une fois le stage commencé ; validation de tâche / autorisation entreprise par le service = « pour l'entreprise », motif obligatoire, `onBehalfOf` dans l'historique ; rapports déposés dans la file des validations (`reportsFiled`) + notification ; échéance de tâche dans la période ; « Redéposé » seulement après un rejet (`replacedStatus`) et confirmation avant de remplacer un document validé ; extension du nom vérifiée contre le contenu (`nameMatchingContent`) ; aperçus servis en blob même origine ; spécialité = programme à défaut, nom d'encadrant à champ unique ; actions faites en impersonation nommées (`actedByAdmin`).
- **Mineurs** : actions proposées selon l'étape, file des validations par ligne (plus de clics perdus, mail envoyé en arrière-plan), notifications dans la langue de l'école avec le motif, lettre d'affectation (date en toutes lettres, titre français), compteurs de la liste, tableau de bord d'un rôle sans statistiques, menus au-dessus du bouton flottant.
- **Laissés tels quels (conception)** : L2 dérogation au démarrage (motif tracé, réservée) ; L4 la convention se dépose avec la demande (revue avec le dossier) ; une soutenance passée reste enregistrable (avertissement). T13 = doublons de données, pas de code.
- **Tests** : `build`, `boundaries`, `web:typecheck`, `i18n:check`, `test:i18n`, unitaires (test de seuil mis à jour, #650), `e2e:internships-workflow` 133, `e2e:internships`, `e2e:internships-pfe` 236/237 (échec préexistant : suggestions d'entreprises).
