# Avancement — module Stages et PFE

Branche : `feature/stages-pfe` (base : `fix/deployment-and-health-workflows` @ b2b465c).

## Fait
- Exploration → `CONTEXT.md` ; plan → `PLAN.md` (en attente de validation, décisions D1–D9).

## Reste
- Validation du plan, puis lots 1 → 7.

## Commandes
- Gates : `npm run build && npm run boundaries`
- Unitaires : `npm run test:internships-rules`
- E2E : `npm run e2e:internships-pfe`, `npm run e2e:internships-pfe-tenants`
- Web : `npm run web:typecheck && npm run i18n:check && npm run test:i18n`
- Migrations dev : `npm run prisma:migrate` (prod : jamais sans accord)
