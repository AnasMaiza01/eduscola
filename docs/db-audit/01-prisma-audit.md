# PROMPT 01 — Prisma-First Repository Audit

**Tenant:** `iteam_university` · **Schema:** `t_iteam_university` · **Database:** `eduscola2_prod`
**Date:** 2026-09-04 · **Mode:** read-only inspection — no code, schema or data was modified
**Backup:** `backups/t_iteam_university_20260904_121006.dump` (4.5 MB, `pg_dump -Fc`)

---

## ⚠️ Premise corrections (read first)

The brief assumes a NestJS + **Prisma ORM** application with `src/plugins/`, `prisma/schema.prisma`,
`$queryRaw`, Prisma middleware and `npm test`. **None of those hold in this repository.** Several probe
steps therefore return nothing, and the *reason* they return nothing is itself the finding. Corrected
picture:

| Brief assumes | Reality | Consequence for this audit |
|---|---|---|
| Prisma is the runtime ORM | Prisma is the **schema/migration source of truth only**. Runtime data access is raw parameterised SQL over `pg`. **0** uses of `$queryRaw`/`$executeRaw`; **0** imports of the generated client in application code (the `boundaries` gate forbids it). | "Migrate raw SQL to Prisma" is not a gap — it is the architecture. |
| One `prisma/schema.prisma` | **Two**: `prisma/control/schema.prisma` (16 models, `control_plane`) and `prisma/tenant/schema.prisma` (75 models, every `t_<tenant>`). | Model counts must be read per project. |
| `src/plugins/` (NestJS) | Plugins live at **`plugins/*`** (34 packages); HTTP controllers at `apps/gateway/src/*`; platform library at `apps/core`. | Path-based probes miss everything. |
| DTOs with `class-validator` | `class-validator` is **not installed**. Contracts are **zod** schemas in `packages/contracts`. | DTO analysis is done against zod. |
| `npm test` | **No `test` script exists.** Gates are `npm run build` (typecheck), `npm run boundaries`, **79** standalone `e2e:*` suites, and a Playwright UI suite. | No single pass/fail number exists. |
| Prisma soft-delete middleware | No ORM layer exists to host one. Soft-delete is **hand-written per query**. | This is the single largest correctness risk found (Part B). |

Everything below describes what is actually deployed.

---

## PART A — Prisma Schema Inventory

### A.1 Coverage

| Measure | Value |
|---|---|
| Models in `prisma/tenant/schema.prisma` | **75** |
| Models in `prisma/control/schema.prisma` | 16 |
| Base tables live in `t_iteam_university` | **80** |
| Modelled and present | 70 |
| Modelled but **absent** from this tenant | 5 |
| Present but **unmodelled** | 10 |
| Total rows in the tenant | **13,702** |

### A.2 Unmodelled tables present in the database (10)

| Table | Rows | Why it is unmodelled |
|---|---|---|
| `_prisma_migrations` | 11 | Prisma's own ledger — correctly not a model. |
| `caisse__expense` | 0 | **Abandoned module.** Superseded by `cash__*`. See Unknown 9. |
| `caisse__installment` | 0 | idem |
| `caisse__transaction` | 0 | idem |
| `internships__document` | 0 | Removed from the template; the table survives in this tenant. |
| `lms__course_mapping` | 0 | **Phase 38 removed the Moodle plugin.** Table not dropped here — see B.1. |
| `lms__enrollment_mapping` | 0 | idem |
| `lms__grade_sync` | 0 | idem |
| `lms__sync_log` | 0 | idem |
| `lms__user_mapping` | 0 | idem |

All ten are empty, so no data is at risk — but nine are dead weight that the schema still carries.

### A.3 Modelled but absent from this tenant (5)

`import__file`, `import__script`, `import__staged_entity`, `import__staged_file_import`,
`import__staging_workspace`.

The `import` plugin's tables were never provisioned into this tenant. The template is *ahead* of the
live schema here — the mirror image of A.2, and further evidence for the finding in B.1.

### A.4 Enums

| Source | Enums |
|---|---|
| Prisma (both schemas) | **0** |
| PostgreSQL native (`pg_type.typtype='e'`) | **0** |

**No enums exist anywhere.** Every enum-like column (`status`, `type`, `regime`, `category`, `decision`)
is plain `TEXT`, with the permitted values enforced only in zod at the application edge — e.g.
`STUDENT_STATUSES = ['pre_enrolled','registered','graduated','dropped_out']`
(`plugins/students/src/index.ts:60`). There is **no database-level protection** against an invalid
status arriving via direct SQL. Consistent between Prisma and PostgreSQL, so no mismatch — but a
deliberate integrity trade-off worth recording.

### A.5 Model inventory

_All 75 tenant models, ordered by live row count._

| Table (`@@map`) | Prisma model | Fields | Rows | Status |
|---|---|---|---|---|
| `audit__log` | AuditLog | 12 | 7,158 | modelled, in use |
| `students__student` | StudentsStudent | 52 | 2,047 | modelled, in use |
| `grades__grade` | GradesGrade | 26 | 1,940 | modelled, in use |
| `courses__course` | CoursesCourse | 26 | 843 | modelled, in use |
| `modules__module` | ModulesModule | 25 | 423 | modelled, in use |
| `teachers__teacher` | TeachersTeacher | 18 | 240 | modelled, in use |
| `classes__cohort` | ClassesCohort | 13 | 188 | modelled, in use |
| `attendance__record` | AttendanceRecord | 9 | 120 | modelled, in use |
| `classes__class_course_teacher` | ClassesClassCourseTeacher | 8 | 112 | modelled, in use |
| `notifications__notification` | NotificationsNotification | 8 | 82 | modelled, in use |
| `payments__fee_template` | PaymentsFeeTemplate | 12 | 76 | modelled, in use |
| `courses__module_course` | CoursesModuleCourse | 2 | 66 | modelled, in use |
| `feedback__feedback` | FeedbackFeedback | 16 | 54 | modelled, in use |
| `scheduling__timetable_slot` | SchedulingTimetableSlot | 24 | 53 | modelled, in use |
| `audit__error_log` | AuditErrorLog | 7 | 51 | modelled, in use |
| `planning__seance` | PlanningSeance | 17 | 37 | modelled, in use |
| `scheduling__room` | SchedulingRoom | 14 | 29 | modelled, in use |
| `programs__program` | ProgramsProgram | 18 | 27 | modelled, in use |
| `parents__parent` | ParentsParent | 7 | 23 | modelled, in use |
| `parents__student_parent` | ParentsStudentParent | 4 | 23 | modelled, in use |
| `payments__payment` | PaymentsPayment | 18 | 18 | modelled, in use |
| `modules__module_group` | ModulesModuleGroup | 11 | 15 | modelled, in use |
| `documents__document_type` | DocumentsDocumentType | 17 | 14 | modelled, in use |
| `attendance__session` | AttendanceSession | 9 | 12 | modelled, in use |
| `exams__exam` | ExamsExam | 23 | 8 | modelled, in use |
| `messages__message` | MessagesMessage | 19 | 7 | modelled, in use |
| `complaints__complaint` | ComplaintsComplaint | 12 | 6 | modelled, in use |
| `scheduling__calendar_event` | SchedulingCalendarEvent | 16 | 6 | modelled, in use |
| `cash__transaction` | CashTransaction | 9 | 3 | modelled, in use |
| `documents__document_request` | DocumentsDocumentRequest | 20 | 3 | modelled, in use |
| `payments__invoice_item` | PaymentsInvoiceItem | 8 | 2 | modelled, in use |
| `scheduling__academic_year` | SchedulingAcademicYear | 8 | 2 | modelled, in use |
| `cash__expense` | CashExpense | 10 | 1 | modelled, in use |
| `payments__invoice` | PaymentsInvoice | 12 | 1 | modelled, in use |
| `teacher_payments__payment` | TeacherPaymentsPayment | 18 | 1 | modelled, in use |
| `admissions__applicant` | AdmissionsApplicant | 20 | 0 | modelled, empty |
| `blog__post` | BlogPost | 12 | 0 | modelled, empty |
| `cash__installment` | CashInstallment | 9 | 0 | modelled, empty |
| `cash__installment_plan` | CashInstallmentPlan | 9 | 0 | modelled, empty |
| `classes__class` | ClassesClass | 15 | 0 | modelled, empty |
| `classes__class_student` | ClassesClassStudent | 4 | 0 | modelled, empty |
| `contact__inquiry` | ContactInquiry | 10 | 0 | modelled, empty |
| `courses__course_teacher` | CoursesCourseTeacher | 2 | 0 | modelled, empty |
| `deliberation__deliberation` | DeliberationDeliberation | 6 | 0 | modelled, empty |
| `documents__document_type` | DocumentsStudentDocument | 8 | 0 | modelled, empty |
| `exams__absence` | ExamsAbsence | 5 | 0 | modelled, empty |
| `exams__seating` | ExamsSeating | 5 | 0 | modelled, empty |
| `grades__publication` | GradesPublication | 4 | 0 | modelled, empty |
| `import__file` | ImportFile | 19 | — | modelled, **absent from this tenant** |
| `import__script` | ImportScript | 13 | — | modelled, **absent from this tenant** |
| `import__staged_entity` | ImportStagedEntity | 23 | — | modelled, **absent from this tenant** |
| `import__staged_file_import` | ImportStagedFileImport | 14 | — | modelled, **absent from this tenant** |
| `import__staging_workspace` | ImportStagingWorkspace | 12 | — | modelled, **absent from this tenant** |
| `internships__application` | InternshipsApplication | 13 | 0 | modelled, empty |
| `internships__company` | InternshipsCompany | 11 | 0 | modelled, empty |
| `internships__internship` | InternshipsInternship | 37 | 0 | modelled, empty |
| `internships__offer` | InternshipsOffer | 13 | 0 | modelled, empty |
| `iso_competency__audit` | IsoCompetencyAudit | 9 | 0 | modelled, empty |
| `iso_competency__competency` | IsoCompetencyCompetency | 10 | 0 | modelled, empty |
| `iso_competency__course_competency` | IsoCompetencyCourseCompetency | 4 | 0 | modelled, empty |
| `iso_competency__iso_requirement` | IsoCompetencyIsoRequirement | 9 | 0 | modelled, empty |
| `iso_competency__student_competency` | IsoCompetencyStudentCompetency | 7 | 0 | modelled, empty |
| `materials__material` | MaterialsMaterial | 10 | 0 | modelled, empty |
| `payments__receipt` | PaymentsReceipt | 11 | 0 | modelled, empty |
| `payments__scholarship` | PaymentsScholarship | 13 | 0 | modelled, empty |
| `planning__seance_exception` | PlanningSeanceException | 6 | 0 | modelled, empty |
| `scheduling__equipment` | SchedulingEquipment | 9 | 0 | modelled, empty |
| `scheduling__room_equipment` | SchedulingRoomEquipment | 5 | 0 | modelled, empty |
| `students__student_request` | StudentsStudentRequest | 9 | 0 | modelled, empty |
| `teacher_payments__fee_configuration` | TeacherPaymentsFeeConfiguration | 14 | 0 | modelled, empty |
| `teacher_payments__rate` | TeacherPaymentsRate | 6 | 0 | modelled, empty |
| `teacher_sessions__attendance` | TeacherSessionsAttendance | 14 | 0 | modelled, empty |
| `teacher_sessions__session` | TeacherSessionsSession | 16 | 0 | modelled, empty |
| `test_ping__ping_log` | TestPingPingLog | 3 | 0 | modelled, empty |
| `transcripts__transcript` | TranscriptsTranscript | 6 | 0 | modelled, empty |

_75 models._

---

## PART B — Database vs. Prisma Gaps

### B.1 🔴 Critical: this tenant is **not** managed by Prisma migrations

This is the audit's most significant finding.

| Track | Ledger | Applied to `iteam_university` |
|---|---|---|
| **Prisma** (`prisma migrate deploy`) | `t_iteam_university._prisma_migrations` | **11 of 41** — last applied **2026-07-16** |
| **Runtime** (plugin manifests) | `control_plane.migration_ledger` | **115** — last applied **2026-09-04** |

The Prisma ledger stops at `20260714120000_iteam_full_fidelity`. Every schema change since mid-July
reached production through the **plugin-manifest runtime migrations** applied by `apps/core` at process
start, keyed `(scope, plugin_id, migration_id)`.

Verified both directions:
- `20260829000000_drop_lms_tables` — **not** in the Prisma ledger → the five `lms__*` tables are **still
  physically present** in production (A.2), despite the module being removed in Phase 38.
- `courses/0008_course_teacher_backfill` — applied **2026-09-04** via the runtime ledger, and its index
  is present in all seven tenant schemas.

**Consequences**
1. `prisma/tenant/schema.prisma` describes a schema that production has never fully converged to.
2. Any migration written **only** as a Prisma migration never reaches production. Any written **only**
   as a plugin manifest migration never reaches the template. Both failure modes are present today.
3. `npm run prisma:migrate` targets the **dev** database; production is migrated at pm2 restart. These
   are genuinely different pipelines against different databases.

### B.2 Raw SQL inventory

| Measure | Count |
|---|---|
| `$queryRaw` / `$executeRaw` | **0** |
| Generated-client imports in app code | **0** |
| Raw query call sites (`ctx.db.query`, `t.query`, `tenantQuery`) | **544** |
| …of which inside `plugins/` | 523 |
| Sites referencing `deleted_at` | 144 |

Every statement is parameterised (`$1`); the only template-literal interpolation is over hard-coded
table-name arrays in e2e cleanup loops. **Migrating these to Prisma is not applicable** — plugins are
architecturally forbidden from importing the client.

### B.3 🔴 Soft-delete gaps

24 of 80 tables carry `deleted_at`. With no ORM middleware, **every** filter is hand-written, so
coverage must be verified per table. Seven tables have the column but **no query anywhere filters on
it** — their `deleted_at` appears only in the migration DDL that created it:

| Table | Evidence |
|---|---|
| `admissions__applicant` | `plugins/admissions` mentions `deleted_at` only at lines 129/139 (ADD/DROP COLUMN) |
| `documents__document_request` | `plugins/documents` lines 208/212 only |
| `documents__document_type` | idem |
| `teacher_sessions__attendance` | `plugins/teacher-sessions` lines 151/154 only |
| `scheduling__equipment` | plugin filters elsewhere but not this table |
| `modules__module_group` | superseded table (see B.5) |
| `teachers__teacher` | column exists, never written, never filtered — **delete is HARD** |

**An eighth gap, found in PROMPT 03 and of a different shape:** `students__student` **reads** filter
`deleted_at` correctly everywhere, but `students.delete` is a hard `DELETE FROM students__student`
(plugin index.ts). So the column is honoured on read and ignored on write. The detection query above
only catches tables whose plugin never mentions `deleted_at` at all, so this class of gap — filtered
reads, unfiltered delete — is invisible to it. Worth re-running detection on that basis.

**Risk:** a soft-deleted applicant or document request is invisible to nothing — it stays fully visible
in every list. The column implies a guarantee the code does not provide.

### B.4 🟡 `students__student.total_due` / `total_paid` — imported tuition, not a payments cache

> **CORRECTED 2026-09-04.** An earlier revision of this section called these columns "corrupted" and
> "618× wrong" by comparing them against `payments__payment`. **That comparison was invalid** — the two
> measure different things. Retained here because the erroneous framing was acted on downstream.

| Fact | Value |
|---|---|
| Rows carrying a value | 2,040 of 2,047 (760 non-zero) |
| `total_due` distribution | min **1,200** · avg **6,199** · max **9,436** |
| `programs__program.tuition` distribution | min **4,500** · avg **6,159** · max **7,900** |
| `payments__payment` rows | 18 |
| Written by application code | never |

The distributions match: **`total_due` holds each student's tuition owed**, imported from the legacy
Audexy/iTeam system. It is *not* a denormalised copy of `payments__payment`. The payments ledger holds
only 18 rows because the school has barely used the new payments module — not because a cache drifted.

`plugins/payments` exposes its own `totalDue`/`totalPaid` computed with `SUM(...) FILTER (...)`
(index.ts:841-859) over the *new* ledger. That is a different figure with a different meaning, and it
does not read these columns.

**Assessment:** the columns are **stale in the sense of frozen** (nothing updates them as new charges
are raised), but they are the **only surviving record of 760 students' legacy tuition balances,
~4.7 M TND**. They must not be dropped. The real issue is that two different "amount owed" concepts
share a name, and nothing documents which is authoritative. Recommended action is to **document and
reconcile**, not delete.

### B.5 Dead tables holding data

| Table | Rows | Query sites |
|---|---|---|
| `courses__module_course` | **66** | **0** |
| `modules__module_group` | 15 | 1 (a migration's `information_schema` backfill guard) |

`courses__module_course` is a module↔course pivot that nothing reads, while the live link is
`courses__course.module_id` — which is **NULL on all 843 courses**. 66 real associations exist and are
invisible to the entire application.

### B.6 Type observations

No Int↔TEXT mismatches were found between Prisma and PostgreSQL. Two conventions are worth recording:

- **Ids are `BigInt` in Prisma, `BIGSERIAL` in PostgreSQL, and `string` on the wire.** `pg` returns
  bigint as a string and the contracts type them as `string`. Consistent, deliberate.
- **Cross-plugin references are `TEXT`, never typed to their target.** `courses__course_teacher.course_id`
  is `TEXT` while `courses__course.id` is `BIGINT`, so every join needs `::text`.

### B.7 Foreign keys

21 FKs across 80 tables, and a query confirms **0 of them cross a plugin boundary**. This is by design:
a plugin may not reference another plugin's tables, because that plugin may not be installed for a
given tenant. Cross-plugin links are TEXT ids resolved over the message bus, degrading to `null`.

The cost is real: `teachers` hard-deletes, so `courses__course.teacher_id`, `grades__grade.teacher_id`,
`classes__class.teacher_id` and others can dangle with no constraint to prevent it.

**One same-plugin FK is missing:** `courses__course_teacher.course_id → courses__course(id)` is legal
(same namespace) and absent. Blocked behind the `TEXT`→`BIGINT` change in B.6.

---

## PART C — Application Code Dependencies

### C.1 Service layer

There is no NestJS service/repository layer over the data. The shape is:

```
HTTP (apps/gateway/src/<resource>/<resource>.controller.ts)   thin forwarder, no business logic
   → bus request { plugin, operation, version, payload }
      → plugins/<name>/src/index.ts                            raw SQL + business rules
```

| Plugin | Raw SQL | Soft-delete handling |
|---|---|---|
| `students` | yes | manual, applied |
| `classes` | yes | manual, applied (+ cohort fallback) |
| `grades` | yes | manual, applied |
| `courses` | yes | manual, applied |
| `payments` | yes | n/a — no `deleted_at` |
| `teachers` | yes | **absent — hard delete** |
| `documents`, `admissions`, `teacher-sessions` | yes | **column exists, never filtered** |

Gateway controllers add authorization only: `AuthGuard` → `FeatureGuard` (tier + role) → `RolesGuard`
→ `ScopeService` (row-level identity scoping, fail-closed).

### C.2 Contracts (not DTOs)

`class-validator` is not installed. Request/response shapes are zod schemas in `packages/contracts`,
e.g. `CreateCourseSchema`, `UpdateCourseSchema`, `CourseResponse`.

- **Casing is asymmetric by convention:** writes are camelCase (`teacherId`), reads are snake_case
  (`teacher_id`). Long-standing and deliberate.
- **BigInt serialisation:** ids are returned as **strings**, cast in SQL (`::text`) or via `pg`'s
  default bigint-as-string behaviour.
- **The web SPA deliberately does not import `@eduscola/contracts`** — it hand-mirrors the types. A
  contract change therefore needs a matching manual edit in `apps/web/src/api.ts`.
- **One contract under-declares its write surface:** `UpdateTeacherSchema` names three fields
  (`name`, `email`, `subject`), but the handler is column-driven over 13 `EDITABLE_COLUMNS` and never
  validates against the schema. Those ten extra fields are written **unvalidated**, in **snake_case**,
  against a codebase that is camelCase-in everywhere else.

### C.3 Test baseline

| Measure | Value |
|---|---|
| `npm test` | **does not exist** |
| Backend e2e suites (`e2e:*`) | **79** |
| Suites touching soft-delete | 17 |
| Typecheck gate | `npm run build` — **passing** |
| Boundary gate | `npm run boundaries` — **passing** (360 modules, 1,921 dependencies) |
| Browser suite | Playwright, own DB/ports |

Suites are standalone scripts printing `check()` lines, not a runner, so there is no aggregate
pass-rate. **Two suites are currently failing** (`e2e:rbac-data` — 1 check; `e2e:timetable` — 8 checks).
Both were verified to fail identically on a clean baseline: pre-existing, unrelated to recent work.

---

## PART D — 10 Critical Unknowns

### 1. Year rollover strategy — **YES, implemented**
Re-enrolment creates a **new student row** for the target year, linked back via `previous_student_id`.
`plugins/students/src/index.ts:22` documents it; the operation returns
`{ student, previous: src, reenrolled: true }` (line 800), and `preEnroll` (line 427) starts new rows at
`pre_enrolled`. The column is `TEXT`, indexed (`idx_students__student_previous`).
**Risk if misread:** treating a re-enrolment as an update would collapse a student's year-by-year
history into one mutable row and break `previous_student_id` provenance.

### 2. Student status state machine — **4 values, application-enforced only**
`STUDENT_STATUSES = ['pre_enrolled','registered','graduated','dropped_out']`
(`plugins/students/src/index.ts:60`). Stored as plain `TEXT`; **no CHECK constraint and no PG enum**, so
the database accepts any string written outside the API.

### 3. Attendance uniqueness — **YES, relied upon**
`attendance__session_class_id_date_key` — `UNIQUE (class_id, date)` — exists in production. The records
table upserts on the *other* key: `ON CONFLICT (session_id, student_id) DO UPDATE`
(`plugins/attendance/src/index.ts:248, 271`).
**Risk if dropped:** duplicate sessions for one class-day, silently splitting a register in two.

### 4. Timetable canonical source — **BOTH are live, and nothing syncs them**
`scheduling__timetable_slot` = **53** rows · `planning__seance` = **37** rows. Two tables, two editing
surfaces, no synchronisation. Phase 37 retired the *staff* timetable tab and migrated slots into
séances, but Teacher/Student/Parent still reach `/dashboard/timetable`.
⚠️ **Day numbering differs: `timetable_slot` is 0 = Monday, `planning__seance` is 1 = Monday.** Moving a
day number between them without shifting it silently moves every lesson by one day.

### 5. Grade formula owner — **class-level override, else programme**
Resolved once per deliberation run:
`classes.getGradingFormula` → `{ccWeight, examWeight}`; if either is null the **programme's
`grade_formula` stands** (`plugins/deliberation/src/index.ts:133-136`, comment at 125-131).
`cc_weight`/`exam_weight` exist on **both** `classes__class` and `classes__cohort` because a grade's
`class_id` may point at either. Separately, `programs__program.cc_grade_formula` is **free-form TEXT**,
not the `CC_x_EX_y` shape `grade_formula` enforces.

### 6. `total_due` / `total_paid` — **frozen legacy tuition, NOT a payments cache** *(corrected)*
See B.4. Never written by code, so they do not track new charges — but their distribution matches
`programs__program.tuition` (avg 6,199 vs 6,159), confirming they hold **imported tuition owed**, not a
copy of the 18-row payments ledger. They are the only record of ~4.7 M TND of legacy balances across
760 students. **Do not drop them.** Document which figure is authoritative and reconcile instead.

### 7. Class vs. Cohort fallback — **YES**
`plugins/classes/src/index.ts:93`: *"So `list`/`getById` FALL BACK to cohorts — but only when
`classes__class` is …"* — the predicate is that the class table is **completely empty**, never a merge,
because the two tables have **independent id spaces** (id `5` can exist in both). Confirmed by data:
`classes__class` = **0** rows, `classes__cohort` = **188** (104 live).
**Risk if Class is retired:** the fallback is guarded on emptiness; dropping the table rather than
leaving it empty would need that predicate rewritten first.

### 8. Teacher email uniqueness — **NOT unique, and duplicates exist**
| Layer | Unique? |
|---|---|
| Prisma `TeachersTeacher.email` | **No** |
| PostgreSQL index on `teachers__teacher.email` | **No** |

**2 duplicated addresses** currently exist. This matters more than it looks: portals and `ScopeService`
resolve a teacher's identity **by matching the JWT email**, so a duplicate makes identity resolution
ambiguous. Adding a unique index today would fail until the two are reconciled.

### 9. Caisse module — **ABANDONED**
`caisse__expense` / `caisse__installment` / `caisse__transaction`: **0 rows, 0 code references.**
The live module is `cash__*` — **32** code references, `cash__expense` = 1 row, `cash__transaction` = 3.
The `caisse__*` tables are a superseded French-named first cut. Safe to drop.

### 10. Duplicate keys — **students clean, teachers not**
| Entity | Duplicate emails |
|---|---|
| Students (live) | **0** |
| Teachers | **2** |

Blocks a unique index on teacher email until resolved (see Unknown 8).

---

## Summary & Recommendations

### Fix before any schema change
1. **Reconcile the two migration tracks (B.1).** Until production and the Prisma template converge,
   every migration must be written twice or it silently reaches only one environment. This is the
   root cause of the surviving `lms__*` tables and the missing `import__*` tables.
2. **Resolve the 2 duplicate teacher emails (D8)** — they block a unique index and make JWT-email
   identity resolution ambiguous today.

### Correctness fixes
3. **Close the 7 soft-delete gaps (B.3)**, or drop the `deleted_at` columns that nothing honours. The
   current state promises a guarantee it does not deliver.
4. **Do NOT drop `students__student.total_due`/`total_paid` (B.4, corrected)** — they are imported
   legacy tuition, the only record of ~4.7 M TND across 760 students. Document which balance is
   authoritative (legacy column vs computed ledger) and reconcile.
5. **Make `teachers.delete` soft**, or accept dangling `teacher_id` references platform-wide.
6. **Align `UpdateTeacherSchema` with `EDITABLE_COLUMNS` (C.2)** — 10 fields are written unvalidated.

### Cleanup (no data at risk)
7. Drop `caisse__*` (3), `lms__*` (5), `internships__document` — all empty, all dead.
8. Decide `courses__module_course` (B.5): 66 links are invisible to the app. Wire it up or drop it.
9. Retire `modules__module_group` once its backfill into `modules__module.unit` is confirmed complete.

### Risks for subsequent prompts
- Any plan assuming Prisma is the ORM, or that `prisma migrate` reaches production, is unsound.
- Any plan assuming ORM-level soft-delete is unsound — it is 144 hand-written filters.
- `classes__class` being empty is **load-bearing**, not an accident.
- Two timetable tables with **opposite day-numbering bases** are live simultaneously.

---

*Read-only audit. No code, schema or data was modified; `git status` shows only this report and the
generated backup.*
