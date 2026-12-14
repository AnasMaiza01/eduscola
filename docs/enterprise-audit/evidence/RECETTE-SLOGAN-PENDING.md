# RECETTE-SLOGAN-PENDING — evidence

- **Decision** (product owner): restore the slogan « Plus qu’un ERP, un assistant intelligent pour l’éducation » on the home page. It was dropped in the 2026-11-27 redesign (c7df595).
- **Date**: 2026-12-14
- **Commit**: pending commit
- **Test**: `npm run e2e:recette:slogan` (built and prerendered home page)

## Files changed

- `apps/web/src/pages/LandingPage.tsx` — slogan under the hero H1, through the existing i18n key
- `.github/workflows/ci.yml` — suite removed from `E2E_EXCLUDE`
- `docs/enterprise-audit/FINDINGS.md` — finding closed
- `docs/enterprise-audit/evidence/RECETTE-SLOGAN-PENDING.md` — this file

## Local results (2026-12-14)

- `npm run e2e:recette:slogan`: exit 0, « slogan du CDC présent »
- `npm run e2e:recette`: exit 0, 13/15 (2 blocked on Neivos, 0 non-conforming)
- `npm run build`, `apps/web` `tsc --noEmit`, `npm run i18n:check`: pass
- `node scripts/ci-e2e-shard.mjs 5 6 --list` with an empty `E2E_EXCLUDE`: includes `e2e:recette:slogan`

CI itself has not run on this change yet.
