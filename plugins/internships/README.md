# Internships plugin

Rebuilt from zero on 2026-11-30 (the old module — offers, companies, PFE phases and PV, document
types, the `stages.*` permission matrix, company-supervisor accounts — and its 24 tables were
dropped at the owner's request). Spec: `grep -n "Internships (rebuilt)" docs/claude-spec.md`.

| Piece | Where |
|---|---|
| Contracts (types, statuses, status graph, duration rule) | `packages/contracts/src/internship.ts` |
| Plugin (tables, RPC, rules) | `src/index.ts` |
| Study path + Tunisian preset (pure, unit-tested) | `src/services/path.ts`, `src/services/path.test.ts` |
| HTTP routes and WHO may call each one | `apps/gateway/src/internships/internships.controller.ts` |
| Public company-supervisor link | `apps/gateway/src/internships/internships-company.controller.ts` |
| Web | `apps/web/src/pages/InternshipsPage.tsx`, `apps/web/src/components/internships/*`, `apps/web/src/pages/CompanyLinkPage.tsx` |
| Suite | `npm run e2e:internships` |

Tables: `internships__stage_type` (shared), `internships__stage` (per academic year), and the
shared `internships__stage_file`, `__journal_entry`, `__journal_note`, `__stage_log`, keyed by
the internship id and read through `allYears()`.

Never bump the manifest `version`: it switches the module off at every school until an Admin
clicks Update.
