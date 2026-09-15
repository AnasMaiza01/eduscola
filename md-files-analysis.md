# Markdown Documentation Audit — eduscola2

Read-only analysis. Nothing was deleted, moved, or modified while producing this report.
34 Markdown files found (plus 1 reference `.docx`); every category, claim, and
recommendation below is grounded in either the file's own content, current code
on disk, or `git log`.

## A. Executive summary

- **34 Markdown files** total, plus `Cahier_des_charges_Site_vitrine_EduScola_Neivos.docx`
  (the original client spec, binary, not machine-read — kept as ground truth,
  out of scope for content changes).
- **Category breakdown:** AUTHORITATIVE 13, LIVE-TODO 8, STALE 7, HISTORICAL-SNAPSHOT 5,
  ORPHANED 1, DUPLICATE 0, UNCERTAIN 0.
- **Recommendation breakdown:** KEEP-AS-IS 17, MOVE 10, REVIEW 8, MERGE-INTO 0, **DELETE 0**.
  No file survived evidence-based review as a clean deletion candidate — every
  file that looked disposable at a glance turned out to be either actively cited
  by live code, a pending contractual deliverable, or fixable with a small
  correction rather than removal.
- **7 files contradict current code** in at least one concrete, checkable way
  (see §C): `DEPLOYMENT.md`, `MONITORING.md`, `DEMO-FLOW.md`, `README.md`,
  `docs/recette/VALIDATION-CONTENUS.md`, `finances-app/backend/vendor/doc-gen/README.md`,
  `frontend-parity-report.md`. None of these are wholesale-wrong; each has one
  to three specific false claims inside an otherwise-sound document.
- **No true duplicates.** Two pairs of files overlap heavily in subject matter
  (`AUDIT-CONFORMITE-CDC.md` vs `site-vitrine-compliance-report.md`; the three
  recette transmittal docs `NOTE-DE-REMISE.md`/`CERTIFICAT-DE-CONFORMITE.md`/`DOSSIER-DE-RECETTE.md`)
  but each targets a different reader or methodology — flagged as open questions
  (§F) rather than merge candidates.
- **Three important finding categories that changed the picture** during
  verification:
  1. Several files that *look* like disposable one-time audit reports are
     actually **cited by exact filename (and section number) from dozens of
     live code comments** — `database-parity-report.md` (16+ citations across
     plugins), `NEIVOS-INFORMATIONS-REQUISES.md` (`apps/web/src/legal-entity.ts:61`),
     `docs/db-audit/ENROLLMENT_AUTHORITY.md`/`IDENTITY_RESOLUTION.md` (cited in
     `plugins/students/src/index.ts`). These are load-bearing rationale
     documentation, not disposable snapshots.
  2. `docs/recette/*` is an **unsigned, pending client (Neivos) acceptance
     package** — `PV-DE-RECETTE.md` is explicitly marked "NON SIGNÉ" with blank
     signature blocks. This is closer to a legal instrument in progress than
     internal documentation; almost nothing in it should move before the actual
     recette meeting happens.
  3. `DEPLOYMENT.md` and `MONITORING.md` both describe a **Docker Compose
     production deployment that was explicitly abandoned** (`deploy.sh:16-17`
     says so directly, and I deleted the two files it depended on —
     `docker-compose.prod.yml`, `deploy/Caddyfile.prod` — in a prior approved
     step this session). These need a real rewrite, not a move.

---

## B. Recommendation table

| Path | Lines | Last commit | Category | Recommendation | Reason |
|---|---|---|---|---|---|
| `AUDIT-CONFORMITE-CDC.md` | 699 | 2026-07-28 | AUTHORITATIVE | MOVE → `docs/audits/` | Living remediation log, gated by `apps/server/src/recette.e2e.ts`, cited by 5+ other docs and CLAUDE.md. |
| `CLAUDE.md` | 288 | 2026-09-11 | AUTHORITATIVE | KEEP-AS-IS (root) | Read by the AI agent every session (skill instruction), continuously updated, the definitive source of truth. |
| `DEMO-FLOW.md` | 63 | 2026-07-15 | STALE (minor) | REVIEW | One wrong domain line (`app.eduscola.com`); rest still accurate to current features. |
| `DEMO-VIDEO-PLAN.md` | 658 | 2026-08-25 | LIVE-TODO | MOVE → `docs/specs/` | Still unexecuted and still accurate — `demoVideo()` still returns `null`, `demo-video-output/` still doesn't exist. |
| `DEPLOYMENT.md` | 490 | 2026-07-24 | STALE | REVIEW (rewrite) | Docker Compose + `eduscola.com` prod model described throughout is not what runs; even the "real" runbook section has pre-migration domain/path facts. |
| `MONITORING.md` | 124 | 2026-07-17 | STALE | REVIEW (rewrite) | Bring-up instructions assume Docker Compose; the monitoring *content* (dashboards, alert rules, configs) is real and current. |
| `NEIVOS-INFORMATIONS-REQUISES.md` | 161 | 2026-07-28 | LIVE-TODO | MOVE → `docs/audits/` (paired with AUDIT-CONFORMITE-CDC.md) | Actively cited by `apps/web/src/legal-entity.ts:61`; still-missing fields still render `[à compléter]` today. |
| `README.md` | 90 | 2026-07-22 | STALE (numbers only) | REVIEW | "57 e2e suites"/"30 plugins" vs actual 80/35; structural claims still correct. |
| `ROADMAP.md` | 130 | 2026-09-02 | LIVE-TODO | MOVE → `docs/specs/` | Cohort-unification work it describes as unstarted is verifiably still unstarted in `plugins/classes/src/index.ts`. |
| `SECURITY-HARDENING.md` | 173 | 2026-07-15 | AUTHORITATIVE (mostly) | MOVE → `docs/ops/` | 2 of 173 lines describe an inapplicable Docker hardening image; everything else verified against live e2e suites and code. |
| `SECURITY.md` | 66 | 2026-07-15 | AUTHORITATIVE | MOVE → `docs/ops/` | Matches `packages/contracts/src/feedback.ts`, `automation/claude-settings.json`, and CLAUDE.md's own security summary. |
| `apps/web/tests/README.md` | 117 | 2026-09-09 | AUTHORITATIVE (one number stale) | KEEP-AS-IS | Ports/DB/tenant/worker config all verified against `playwright.config.ts`; only the suite-count headline drifted. |
| `database-parity-report.md` | 562 | 2026-08-16 | AUTHORITATIVE | MOVE → `docs/audits/` (keep exact filename) | Cited by name+section from 16+ live code files as schema rationale — functionally load-bearing. |
| `deploy/security/INCIDENT-RESPONSE.md` | 85 | 2026-07-15 | AUTHORITATIVE (1 stale command) | KEEP-AS-IS, fix line 81 | Wrong pm2 process name (`eduscola2-backend` instead of prod's `eduscola2-prod`) — real operational risk if used live. |
| `docs/db-audit/01-prisma-audit.md` | 462 | 2026-09-04 | AUTHORITATIVE | KEEP-AS-IS | Corrects false premises, internally consistent with CLAUDE.md's architecture description. |
| `docs/db-audit/ENROLLMENT_AUTHORITY.md` | 92 | 2026-09-04 | AUTHORITATIVE | KEEP-AS-IS | Cited 5× in `plugins/students/src/index.ts`; documents a still-open deferred decision. |
| `docs/db-audit/IDENTITY_RESOLUTION.md` | 144 | 2026-09-04 | AUTHORITATIVE | KEEP-AS-IS | Cited 3× in `plugins/students/src/index.ts` for live migration/discard logic. |
| `docs/db-audit/soft-delete-checklist.md` | 74 | 2026-09-04 | LIVE-TODO | KEEP-AS-IS | Re-verified today: the gaps it lists (`admissions__applicant`, `documents__document_request/type` soft-delete not filtered) are still real. |
| `docs/recette/CERTIFICAT-DE-CONFORMITE.md` | 232 | 2026-07-28 | HISTORICAL-SNAPSHOT | KEEP-AS-IS | Self-dated, unsigned formal certificate; explicitly points at `e2e:recette` for current truth. |
| `docs/recette/DOCUMENTATION-UTILISATEUR.md` | 268 | 2026-08-25 | AUTHORITATIVE | REVIEW | The real end-user guide; one nav-path claim (Planning tab) predates Phase 37's tab retirement. |
| `docs/recette/DOSSIER-DE-RECETTE.md` | 118 | 2026-07-28 | HISTORICAL-SNAPSHOT | KEEP-AS-IS | Index/hub document, internally consistent, flags one still-open product decision. |
| `docs/recette/FORMATION.md` | 153 | 2026-07-25 | LIVE-TODO | KEEP-AS-IS | Training session not yet delivered (blank attendance sheet); content verified accurate. |
| `docs/recette/GARANTIE.md` | 104 | 2026-08-25 | LIVE-TODO | KEEP-AS-IS | Warranty terms annex to a not-yet-signed contract. |
| `docs/recette/MAQUETTES-DESIGN-SYSTEM.md` | 127 | 2026-07-25 | AUTHORITATIVE | KEEP-AS-IS | Palette/component claims verified against `index.css`/`PageShell.tsx` — matches exactly. |
| `docs/recette/NOTE-DE-REMISE.md` | 161 | 2026-07-28 | HISTORICAL-SNAPSHOT | KEEP-AS-IS | Transmittal letter; overlaps other recette docs by design (different audience), not accidental duplication. |
| `docs/recette/PROTOTYPE-NAVIGABLE.md` | 109 | 2026-07-25 | LIVE-TODO | KEEP-AS-IS | Guided walkthrough script for the actual recette meeting; routes it references still exist. |
| `docs/recette/PV-DE-RECETTE.md` | 164 | 2026-07-28 | LIVE-TODO | KEEP-AS-IS, do not touch structurally | The actual legal sign-off document, currently blank/unsigned. |
| `docs/recette/VALIDATION-CONTENUS.md` | 203 | 2026-07-25 | STALE | REVIEW (fix §3.7) | Lists Moodle as an available integration; Phase 38 removed the `lms` plugin entirely. |
| `finances-app/README.md` | 163 | 2026-08-28 | ORPHANED | REVIEW (tied to `finances-app/` decision) | Accurate to the prototype itself, but nothing signals it was superseded by the real Finances module. |
| `finances-app/backend/vendor/doc-gen/README.md` | 112 | 2026-08-28 | STALE | REVIEW (tied to `finances-app/` decision) | Documents a gateway integration (`documents.controller.ts` route, `TemplateAdminPage.tsx`) that was never built — the real app took a different, independent approach. |
| `frontend-parity-report.md` | 36 | 2026-08-16 | STALE | MOVE → `docs/archive/` + supersede note | 3 of its 7 listed gaps are now closed in code; never updated to reflect that. |
| `prisma/README.md` | 82 | 2026-07-13 | AUTHORITATIVE | KEEP-AS-IS | Commands verified verbatim against `package.json`; matches CLAUDE.md's Prisma alignment section. |
| `site-vitrine-compliance-report.md` | 345 | 2026-08-18 | HISTORICAL-SNAPSHOT | MOVE → `docs/audits/` | Independent compliance audit vs the same CDC docx as `AUDIT-CONFORMITE-CDC.md`, different score/date — needs reconciliation (see §F). |
| `wave1-audit-report.md` | 182 | 2026-08-16 | HISTORICAL-SNAPSHOT | MOVE → `docs/audits/` | QA audit; its headline P0 fix is in, but its own later comment admits the underlying pattern is only partially remediated. |

---

## C. Stale or contradicted files

**`DEPLOYMENT.md`**
> (lines 1-417) describes a Docker Compose + Caddy stack: *"Only Caddy publishes ports... Everything else on an internal Docker network."*
Contradicted by `deploy.sh:16-17`, which says that path "was removed: this host runs pm2 behind the pre-existing nginx and has no Docker daemon... was never exercised" — and by this session's own approved deletion of `docker-compose.prod.yml`/`deploy/Caddyfile.prod` on that same evidence.
Also: line 421-422 claims nginx serves from `/var/www/test.admin.iteam.courses`; actual `WEB_ROOT=/var/www/eduscola.net` (`deploy.sh:31`). Line 452 claims backoffice DNS is `admin.test.admin.iteam.courses`; actual `ADMIN_DOMAIN=admin.eduscola.net` (`deploy.sh:32`). These predate the 2026-08-17 `eduscola.net` migration and were never updated.

**`MONITORING.md`**
> line 19: `docker compose -f docker-compose.yml -f docker-compose.monitoring.yml --env-file .env.production --profile monitoring up -d`
Won't run — no Docker daemon in prod, same root cause as `DEPLOYMENT.md`. The monitoring *content* itself (Prometheus config, Grafana dashboards, alert rules) is verified real and current; only the activation instructions are wrong.

**`README.md`**
> line 23: *"**57** `e2e:*` end-to-end suites"*
Actual count is 80 `e2e:*` npm scripts / 79 `*.e2e.ts` files. The banner also says "30 plugins"; `plugins/*/` currently has 35 entries. Structural/architecture claims are otherwise still accurate.

**`docs/recette/VALIDATION-CONTENUS.md`**
> §3.7: *"Intégrations disponibles : **Moodle**, Microsoft Entra/Teams, Google, import CSV/XLSX"*
Phase 38 removed the `lms`/Moodle plugin entirely. `apps/web/src/marketing/modules.ts:250` carries a comment confirming: *"The Moodle integration this entry used to describe was removed."* This is the one file in the client acceptance package with a factual error, and it's meant to be attested at sign-off.

**`finances-app/backend/vendor/doc-gen/README.md`**
> lines 92-113 ("Backend integration"): documents `nestjs/document-gen.module.ts`, `documents.controller.ts` (`POST /api/documents/generate`), `prisma-store.ts`, `react/TemplateAdminPage.tsx` as the intended integration path into EduScola.
None of these exist anywhere in `apps/gateway`. The real gateway (`apps/gateway/src/documents/template-renderer.service.ts`) took a completely different, independently-built approach — docxtemplater + LibreOffice (CLAUDE.md Phase 34). This describes an integration that was never built and never will be.

**`frontend-parity-report.md`**
Written 2026-08-16, lists 7 feature gaps with items 1-2 "being implemented now." Verified against current code: item 1 (Teacher Fee Configurations) is **closed** (`plugins/teacher-payments/src/index.ts:210-213`); item 2 (Course Assignment/`cc_formula`) is **closed** (`plugins/classes/src/index.ts:50,209,613+`); item 3 (Attendance History) is **closed** (`plugins/attendance/src/index.ts:126,286`). Item 7 (Import Staging Workspace) is still genuinely open — `plugins/import/src/index.ts:142` is an empty `register(_reg): void {}` stub, exactly as the report describes. The doc was never updated as gaps closed, so roughly half its claims are now false.

**`DEMO-FLOW.md`**
> line 5: `https://app.eduscola.com`
Production is `www.eduscola.net` since 2026-08-17. Everything else in the file (MFA, RBAC, i18n, Teacher Sessions, Documents workflow) checks out against current features — a one-line fix.

**`wave1-audit-report.md`** (HISTORICAL-SNAPSHOT, not fully STALE, but worth flagging)
Its P0-1 finding (payment-receipt/invoice PDF scope bypass) appears fixed — `apps/gateway/src/documents/documents.controller.ts:768` now calls `assertStudent` on the resolved `studentId`. But a comment at line 816 in that same file — *"Same gap as payment-receipt/invoice/teacher-payslip: keyed by..."* — admits an analogous, unfixed gap remains elsewhere. The pattern this report flagged is only partially remediated; no "wave 2" report exists to track the rest.

**`deploy/security/INCIDENT-RESPONSE.md`** (AUTHORITATIVE overall, one stale command)
> line 81: `pm2 restart eduscola2-backend # or: docker compose up -d gateway core`
`eduscola2-backend` is the **dev** pm2 process (port 4010). The actual production process is `eduscola2-prod` (port 4020, `deploy.sh:36`). Following this runbook during a real incident would restart the wrong stack.

---

## D. Proposed documentation structure

```
/
├── CLAUDE.md                          # agent guidance — stays at root
├── README.md                          # GitHub entry point — stays at root (fix stale counts)
├── Cahier_des_charges_...docx         # original client spec — stays at root (ground-truth source doc)
└── docs/
    ├── ops/
    │   ├── DEPLOYMENT.md              # after rewrite — Docker Compose sections removed/marked historical
    │   ├── MONITORING.md              # after rewrite — bring-up instructions corrected
    │   ├── SECURITY.md
    │   └── SECURITY-HARDENING.md      # after the 2 Docker-image rows are flagged historical
    ├── audits/
    │   ├── AUDIT-CONFORMITE-CDC.md
    │   ├── NEIVOS-INFORMATIONS-REQUISES.md
    │   ├── database-parity-report.md  # filename preserved — cited by name from 16+ code comments
    │   ├── site-vitrine-compliance-report.md
    │   └── wave1-audit-report.md
    ├── archive/
    │   └── frontend-parity-report.md  # + a one-line "superseded, see git history" header
    ├── specs/
    │   ├── DEMO-VIDEO-PLAN.md
    │   └── ROADMAP.md
    ├── db-audit/                      # existing, unchanged — already well-placed
    │   ├── 01-prisma-audit.md
    │   ├── ENROLLMENT_AUTHORITY.md
    │   ├── IDENTITY_RESOLUTION.md
    │   └── soft-delete-checklist.md
    └── recette/                       # existing, unchanged — unsigned client package, do not disturb before sign-off
        └── (all 10 files stay exactly where they are)

deploy/security/INCIDENT-RESPONSE.md   # stays with the security tooling it documents (unchanged path)
prisma/README.md                       # stays with the schema it documents (unchanged path)
apps/web/tests/README.md               # stays with the test suite it documents (unchanged path)
finances-app/README.md                 # contingent on the finances-app/ deletion decision (§F)
finances-app/backend/vendor/doc-gen/README.md   # same
```

Note: `database-parity-report.md` and `NEIVOS-INFORMATIONS-REQUISES.md` are
cited by **filename only** (not full path) from code comments and
`legal-entity.ts` — moving them into `docs/audits/` is safe as long as the
filename is preserved exactly.

---

## E. Items I should NOT touch

- **`CLAUDE.md`** — read by the agent at the start of every session per the
  skill's own instruction, continuously maintained, the definitive source of
  truth for the whole repo. Never move, rename, or restructure without being
  asked explicitly.
- **`README.md`** — the GitHub entry point; must stay at repo root regardless
  of what content fixes it needs.
- **`docs/recette/PV-DE-RECETTE.md`** — the actual pending legal acceptance
  minutes, currently unsigned with blank checkboxes. Moving or renaming it
  before the real recette meeting would misplace the document the client is
  expected to sign.
- **`docs/recette/*` as a set** — a cohesive, heavily cross-referenced,
  not-yet-executed client deliverable package (dated July 2026, meeting not
  yet held). Moving individual files risks breaking their mutual references
  right before a client-facing sign-off event. All 10 files should move
  together or not at all, and not before you confirm the recette meeting
  timeline.
- **`Cahier_des_charges_Site_vitrine_EduScola_Neivos.docx`** — the original
  client-supplied specification that multiple audits check compliance
  against. It's the ground truth others are measured by; it should never be
  edited by this side.
- **`deploy/security/*` and `prisma/README.md`** — both live alongside the
  tooling/config they document (fail2ban jail files, Prisma schemas). No
  evidence moving them improves discoverability; keeping code and its runbook
  in the same directory is the current, working convention.

---

## F. Open questions

1. **Two conflicting compliance audits.** `AUDIT-CONFORMITE-CDC.md` (91%,
   2026-07-25, English methodology) and `site-vitrine-compliance-report.md`
   (76.1%, 2026-08-17, French methodology) both score compliance against the
   identical CDC document, three weeks apart, with no cross-link and
   different scores. Which is the number Neivos should see as current, or
   should they be reconciled into one audit trail? I can't decide this
   without you.

2. **`finances-app/`.** Already flagged in the prior disk-cruft audit (its
   ~152M `node_modules` pending your decision). Its two README files are
   individually accurate but risk misleading a future reader into thinking
   the documented gateway integration is a live plan. Do you want the whole
   directory removed, or kept with a "superseded — see CLAUDE.md Phase 35"
   banner added to both READMEs?

3. **`docs/recette/VALIDATION-CONTENUS.md` §3.7's Moodle claim.** This is the
   one factual error inside a document meant to be attested at a future
   client sign-off. Fix it before any recette meeting happens, or leave it as
   a dated historical artifact (the package is explicitly dated July 2026 and
   unsigned)?

4. **`DEPLOYMENT.md` / `MONITORING.md` rewrite scope.** Both need more than a
   move — large sections describe an abandoned Docker Compose deployment
   model. Do you want a full rewrite scoped as follow-up work, or is a
   lighter pass (a warning banner + fixing the concrete wrong facts: domain,
   `WEB_ROOT`, `ADMIN_DOMAIN`) sufficient for now?

5. **Trivial numeric staleness** (`README.md`'s "57 e2e suites"/"30 plugins",
   `apps/web/tests/README.md`'s "48 backend e2e suites"). Zero-risk one-line
   fixes. Want these done now as a quick pass, or batched into a later
   "apply approved doc fixes" pass?

6. **`deploy/security/INCIDENT-RESPONSE.md` line 81's wrong pm2 process
   name** is a real operational risk if the runbook is ever used during an
   actual incident (restarts dev instead of prod). Same question as #5 — fix
   now or batch later?
