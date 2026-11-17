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
