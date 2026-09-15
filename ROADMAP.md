# eduscola2 — Roadmap

Planned, investigated-but-not-started work. Unlike CLAUDE.md (which documents
what shipped and why), this file documents what's next and the reasoning
behind the chosen approach — so a future session doesn't have to re-run the
same investigation before starting.

## Follow-ups from retiring the Analytics page (2026-09-15)

The standalone `/dashboard/analytics` page was removed; its grade distribution,
attendance-by-class and new-students charts (plus CSV export) now live in the
Admin dashboard's "Analyses" section, year-scoped and still `ai`-gated. Two
things were deliberately left for separate tasks:

- **Marketing screenshot still targets the deleted page.** `scripts/capture-screenshots.mjs`
  captures `['analytics', '/dashboard/analytics']`, and `apps/web/src/marketing/modules.ts`
  shows `analytics.png` for the analytics module on `/modules`. The existing
  image file is untouched (so `e2e:pages` keeps passing), but the next capture
  run would photograph the redirect target (the whole dashboard). Point the
  capture at the dashboard's Analyses section and refresh the module copy.
- **Insights group is down to two items** (ISO 21001, Competencies). Candidate
  for one page with two tabs — not started.

## Classes/cohort unification (paused — investigated 2026-09-02)

**Goal**: make `classes__cohort` the single source of truth for class groups,
retiring the `classes__class` empty-table fallback documented in CLAUDE.md's
Phase 22 "Cohort fallback" note.

**The premise needs correcting before anyone starts this**: `classes__class`
is not legacy. It is the only table with real CRUD — `create`/`update`/
`delete`/`enroll`/`unenroll` in `plugins/classes/src/index.ts` all target it
exclusively. `classes__cohort` has no write path outside the one-time iTeam/
Audexy import script (plus the `cc_weight`/`exam_weight`/soft-delete patches
added since); its rows are also missing fields the app already depends on
(`teacher_id`, `course_id`, `start_date`/`end_date`, `room`, `hours_per_week`,
`schedule` — none exist on `classes__cohort`), and cohort "enrollment" isn't a
join-table row at all, it's `students__student.class_id` pointing straight at
the cohort. So "cohort as sole source of truth" is not deleting a fallback —
it is a real data-model migration.

**Tenant survey at investigation time** (prod + dev):

| Tenant | `classes__class` | `classes__cohort` (active) |
|---|---|---|
| `iteam_university` (prod) | 0 | 104 |
| `showcase` (**prod**) | **8** | 0 |
| `test_tenant_2026` (**prod**) | **2** | 0 |
| `acme` (dev) | 1 | 2 (invisible today — the empty-table predicate picks `classes__class`) |
| `navt`/`rbacdata`/`rbacdatb`/`scopet` (dev, e2e fixtures) | 2 each | 0 |

Only `iteam_university` is cohort-only. Every other tenant with real class
data — including two live production tenants — has it in `classes__class`.

**Bonus findings, independent bugs worth fixing regardless of this migration**:
- `getTotalHoursByTeacher` (feeds teacher **payroll**) reads only
  `classes__class`. For `iteam_university` (240 teachers, real payroll) it
  silently returns 0 hours for everyone.
- Editing a cohort-backed "class" in the UI today opens a form with blank
  dates/room/hours (cohort has none) and Save calls `update`, which targets
  `classes__class` and fails silently since that id doesn't exist there.
- `classes__class_course_teacher.class_id` is untyped TEXT with no table
  restriction and, checked directly, iTeam's 112 rows already correctly
  reference cohort ids — course-teacher assignment is accidentally unified
  already and needs no work either direction.

### Two directions considered

**Direction A (recommended): migrate `classes__cohort` → `classes__class`.**
Reuses all existing working logic (capacity checks, the enrollment join
table, cascade delete) unmodified. Cost is backfilling ~104–131 cohort rows
per cohort tenant with the class-only fields (nullable is fine, the app
already tolerates blank class fields elsewhere) and rewriting
`iteam_university`'s **2,043 students'** `class_id` to the new class ids,
plus every other table that stores the old cohort id.

**Direction B: migrate `classes__class` → `classes__cohort`.**
Requires building enrollment (join-table vs. `student.class_id` — a real
schema decision), capacity, and course/teacher assignment from scratch
against cohort, then migrating `showcase` (8 rows, prod) and
`test_tenant_2026` (2 rows, prod) plus 4 e2e fixture tenants into it.

**Direction A costs strictly less new code** (no CRUD to invent) and touches
far less live data. The reference-rewrite cost (below) is identical either
way — that's the real ceiling on how big this gets, not the direction.

### Phased plan for Direction A

1. **Schema**: add nullable `teacher_id`, `course_id`, `academic_year_id`,
   `start_date`, `end_date`, `room`, `hours_per_week`, `schedule` to
   `classes__class` if not already present (idempotent migration + Prisma
   tenant-schema twin, per the standard workflow in `prisma/README.md`).
2. **Per-tenant migration script** — dry-run by default, like every other
   data-touching script in this repo (`import-iteam-data.mjs`,
   `migrate-timetable-to-seances.mjs`): for each cohort-using tenant,
   `INSERT INTO classes__class` from `classes__cohort` rows, capture an
   **old-cohort-id → new-class-id** map, then rewrite that id across, in
   dependency order: `students__student.class_id` →
   `classes__class_course_teacher.class_id` → `attendance__session` →
   `exams__exam` → `grades__grade`/`grades__publication` →
   `deliberation__deliberation` → `scheduling__timetable_slot` →
   `teacher_sessions__session`/`attendance` → `planning__seance.classe_id`.
   None of these are FK-enforced (all plain TEXT), so each rewrite is a plain
   `UPDATE … SET class_id = map[class_id]`, verified by row-count comparison
   before/after per table — not by a database constraint.
3. **Plugin cleanup**: delete `selectCohorts`/`cohortMode`/`cohortToResponse`/
   the `listCohorts` RPC (superseded by the endpoint added 2026-09-02, see
   below) and the cohort arm of `getStudents` in
   `plugins/classes/src/index.ts`; every RPC becomes a single, unconditional
   `classes__class` path.
4. **Frontend**: none expected — `ClassesPage.tsx` already only calls the
   class-shaped API; nothing cohort-specific leaks into the SPA today.
5. **e2e**: `scopet`/`rbacdata`/`rbacdatb`/`navt` are class-only already,
   unaffected. `e2e:academic-year`, `e2e:memberships`, `e2e:planning` touch
   `class_id` — need a pass to confirm none assert cohort-specific behavior.
6. **Retire** `classes__cohort` last, only after a verification pass per
   migrated tenant (row counts match, spot-check a student's grades/
   attendance/exams still resolve).

### Before starting

- Confirm direction A is still wanted (or B, accepting its larger cost).
- `showcase` and `test_tenant_2026` need **no data migration**, only the
  plugin cleanup in step 3 — they're already class-only.
- Only `iteam_university` (prod and dev) needs the row migration. Given it's
  a live school with 2,043 real students, run the script in dry-run, review
  the exact row/id counts per table, and get an explicit go before `--apply`
  touches prod — same pattern as every other data-touching script this
  session.

### Progress already made toward this (2026-09-02, ahead of the pause)

Three small, isolated pieces that are useful regardless of which direction
is chosen, so they were done immediately rather than waiting on the decision
above:
- `packages/contracts/src/day-of-week.ts` — the shared weekday-derivation
  helper the scheduling and planning plugins both now use, replacing two
  independently-hand-rolled copies of the same date→weekday formula.
- `{{academicYear}}` now resolves for real in the PDF template engine
  (`documents.controller.ts`'s `identityTokens`) instead of always rendering
  empty — the fix Phase 36 (academic-year restore) had already unblocked but
  nobody had wired up yet.
- `DELETE /classes/cohorts/:id` (`deleteCohort` RPC + gateway route) —
  cohort soft-delete now has a real endpoint instead of needing hand-written
  SQL, which is exactly what was used to clean up the "Classe 1".."Classe 27"
  junk cohorts on `iteam_university` before this endpoint existed.
