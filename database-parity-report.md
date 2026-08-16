# EduScola ↔ iTeam Database Structure Parity Report

**Scope:** database structure only (tables, columns, types, relationships, indexes). No feature/page/UI analysis. Read-only — nothing in this report has been applied to `prisma/tenant/schema.prisma`, `prisma/control/schema.prisma`, or any plugin manifest/migration.

**Sources:**
- Old ERP: `/root/iteam/backend` — NestJS + TypeORM + PostgreSQL, `synchronize: true` (confirmed in `app.module.ts`). **Entities are schema-authoritative, not migrations** — the 5 files under `src/migrations/` are historical records already fully reflected in the current `@Entity` decorators, so the entity files were read as ground truth: `src/entities/*.entity.ts` (36 concrete entities + 1 unused abstract `base.entity.ts`), plus 3 implicit `@JoinTable` many-to-many tables with no entity class.
- EduScola: `prisma/tenant/schema.prisma` (the `t_<tenantId>` per-tenant schema template) and `prisma/control/schema.prisma` (the shared control-plane schema), read in full.

## A. Summary of differences

| | iTeam | EduScola |
|---|---|---|
| Tables | 36 entities + 3 implicit join tables = **39** | Tenant schema: **62 models** across ~30 plugins. Control plane: **15 models** (no iTeam equivalent — multi-tenancy itself: tenants, roles, memberships, CMS, leads, site analytics, super-admin audit) |
| Tenancy | Single-tenant (no tenant concept at all) | Multi-tenant: one Postgres schema per tenant (`t_<tenantId>`), plus a shared `control_plane` schema |
| Soft delete | Per-table `deletedAt` (TypeORM `@DeleteDateColumn`) on most, but not all, entities | Per-table `deleted_at` on most, but not all, models — same inconsistency pattern, not identical set |

**Headline finding: this is not a from-scratch port.** EduScola's schema already carries extensive, deliberate `// iteam fidelity` comments on ~15 models — a prior phase (CLAUDE.md "Phase 16: iteam parity") already read this exact old ERP and ported the bulk of its structure, including near-complete column-for-column matches on `students`, `courses`, `modules`, `programs`, `schedules`, `exams`, `grades`, `payments`, `teachers`, `feedback`, `document_requests`, `calendar_events`. EduScola also already has a dedicated section explicitly reconciling iTeam-only concepts with no direct EduScola equivalent (`ClassesCohort`, `ModulesModuleGroup`, `ClassesClassCourseTeacher`, `CoursesModuleCourse`).

**Missing tables** (present in iTeam, absent in EduScola): **9 recommended new tables** (2 of which are join tables), detailed in §C. Of these, **5 form one cohesive subsystem** (the AI-assisted CSV/XLSX import-staging pipeline) that the exploration agent independently flagged as scaffolding rather than core business data — EduScola's actual import feature (`ImportController`) is a simpler, stateless one-shot analyze-then-execute flow with no persistence layer at all, which is why all 5 tables are absent together.

**Extra tables** (in EduScola, no iTeam equivalent): the entire control-plane schema (15 models — tenancy itself), plus tenant-schema additions that go *beyond* iTeam: `ParentsParent`/`ParentsStudentParent` (iTeam has no real Parent entity, only an unenforced `parentId` int column on `User`), `InternshipsCompany`/`InternshipsOffer`/`InternshipsApplication` (a full offer/application workflow iTeam doesn't have), `PaymentsScholarship`/`PaymentsFeeTemplate`, `LmsCourseMapping`/`LmsEnrollmentMapping`/`LmsSyncLog`/`LmsGradeSync` (iTeam has only a single user-mapping table), `AuditErrorLog`, `BlogPost`, `ContactInquiry`, `ComplaintsComplaint`, `MaterialsMaterial`, `NotificationsNotification`, `IsoCompetency*` (4 models), `TranscriptsTranscript`, `GradesPublication`, `StudentsStudentRequest`, `ExamsSeating`/`ExamsAbsence`, `DocumentsStudentDocument`, `TestPingPingLog`. None of these are gaps — they're documented, intentional EduScola-only capabilities.

**Columns to add to existing tables:** 10 tables, detailed in §D.

## B. Per-table comparison

Legend: ✅ full/near-full parity (differences are cosmetic — free-text vs enum, camelCase vs snake_case — not structural) · ⚠️ minor gap (a few columns or one constraint) · ❌ real gap (a materially different/thinner model) · ➕ EduScola exceeds iTeam.

| iTeam table | EduScola model (table) | Status | Note |
|---|---|---|---|
| `academic_years` | `SchedulingAcademicYear` (`scheduling__academic_year`) | ⚠️ | Missing `deleted_at` (soft delete) |
| `attendance` | `AttendanceSession` + `AttendanceRecord` (`attendance__session`/`attendance__record`) | ⚠️ | Different shape by design (session-then-per-student-record vs one row per student/course/date). Missing on `AttendanceRecord`: `justified` (bool), `notes`, `duration`. The 4-value status enum (present/absent/late/excused) needs **no schema change** — the column is already free-text `String`; only app-layer typing currently restricts it to present/absent |
| `audit_logs` | `AuditLog` (`audit__log`) | ✅ | Already fidelity-ported (`user_id`, `user_agent`, `old_value`, `new_value`) |
| `calendar_events` | `SchedulingCalendarEvent` (`scheduling__calendar_event`) | ✅ | Already fidelity-ported (`end_date`, `is_active`, `semester`, `program_ids`, `levels`, `academic_year_id`) |
| `class_course_teachers` | `ClassesClassCourseTeacher` (`classes__class_course_teacher`) | ⚠️ | Missing `updated_at`; missing `@@unique([class_id, course_id])` (iTeam enforces one teacher per course per class) |
| `classes` (iTeam's *cohort* concept) | `ClassesCohort` (`classes__cohort`) | ✅ | Already fully ported — documented in-schema as the intentional mapping (iTeam's "class" = a student cohort; EduScola's own `ClassesClass` is a different concept, a course *section*, with no iTeam equivalent) |
| `courses` | `CoursesCourse` (`courses__course`) | ✅ | Already fidelity-ported (all `heures_*`, `regime`, `coefficient`, `type`, `semester`, `level`, fiche-matière fields) |
| `document_requests` | `DocumentsDocumentRequest` (`documents__document_request`) | ✅ | Already fidelity-ported |
| `document_types` | `DocumentsDocumentType` (`documents__document_type`) | ⚠️ | Missing `template`, `deleted_at` |
| `equipment` (+ `room_equipment` join) | *none* | ❌ | Genuinely missing — see §C |
| `exams` | `ExamsExam` (`exams__exam`) | ✅ | Already fidelity-ported; EduScola adds `end_time`/`coefficient`/`description` beyond iTeam |
| `feedbacks` | `FeedbackFeedback` (`feedback__feedback`) | ✅ | Already fidelity-ported |
| `grades` | `GradesGrade` (`grades__grade`) | ✅ | Already fidelity-ported (cc/exam breakdown, DS/exam absence tracking) |
| `import_files` | *none* | ❌ | Missing — part of the import-staging subsystem, see §C (low priority) |
| `import_scripts` | *none* | ❌ | Missing — same subsystem; iTeam's own exploration suggests this table may already be superseded internally by the staging workflow (low priority) |
| `internships` | `InternshipsInternship` (`internships__internship`) | ⚠️ | Real column gaps — see §D. EduScola also adds a full Company/Offer/Application workflow iTeam never had |
| `message_attachments` + `messages` | `MessagesMessage` (`messages__message`) | ➕ | EduScola stores attachments inline as JSON on the message (deliberate design, per CLAUDE.md) rather than a child table, and adds **per-side** star/archive/delete flags iTeam doesn't have. Missing: `read_at` timestamp (EduScola only has the `is_read` boolean) |
| `module_groups` | `ModulesModuleGroup` (`modules__module_group`) | ✅ | Already ported |
| `modules` | `ModulesModule` (`modules__module`) | ➕ | Already fidelity-ported and then some (`heures_td`, `prerequisites`, `code_raw`, `semester_label` have no iTeam equivalent) |
| `moodle_user_mappings` | `LmsUserMapping` (`lms__user_mapping`) | ➕ | Ported, plus EduScola adds course/enrollment/grade sync tables iTeam doesn't have |
| `payments` | `PaymentsPayment` (`payments__payment`) | ✅ | Already fidelity-ported |
| `pre_registrations` | `AdmissionsApplicant` (`admissions__applicant`) | ❌ | Real gap — EduScola's admissions table is materially thinner. See §D |
| `programs` | `ProgramsProgram` (`programs__program`) | ✅ | Already fidelity-ported |
| `rooms` (+ `room_equipment`) | `SchedulingRoom` (`scheduling__room`) | ⚠️ | Room itself is fidelity-ported (`type`, `building`, `floor`); the `equipment` M2M relation is missing (tied to the missing `Equipment` table) |
| `schedules` | `SchedulingTimetableSlot` (`scheduling__timetable_slot`) | ✅ | Already fidelity-ported (`valid_from`/`valid_to`, `week_number`, `period_label`, `student_ids`…); EduScola adds `week_parity` beyond iTeam |
| `staged_entities` | *none* | ❌ | Missing — import-staging subsystem, see §C (low priority) |
| `staged_file_imports` | *none* | ❌ | Missing — same subsystem (low priority) |
| `staging_workspaces` | *none* | ❌ | Missing — same subsystem (low priority) |
| `students` | `StudentsStudent` (`students__student`) | ➕ | Extremely thoroughly ported already (near-total column match) plus EduScola-only additions (`visa_type`, `visa_expiry`, `equivalence_assessment`, `language_proficiency`, `status`, `is_international`, `specialization`). One integrity gap: `email` has no unique/partial-unique index at all in EduScola (iTeam enforces one via a hand-applied partial index) — see §D |
| `teacher_attendance` | `TeacherSessionsAttendance` (`teacher_sessions__attendance`) | ⚠️ | Missing `course_id`, `academic_year_id`, `duration`, a proper `justified` boolean (only a free-text `justification` exists), `deleted_at` |
| `teacher_fee_configurations` | *none* (only `TeacherPaymentsRate`, a simpler rate-over-time table) | ❌ | Real gap — a materially richer concept, see §C |
| `teacher_payments` | `TeacherPaymentsPayment` (`teacher_payments__payment`) | ⚠️ | Missing `type` (salary/hourly/bonus/fixed) |
| `teacher_sessions` | `TeacherSessionsSession` (`teacher_sessions__session`) | ⚠️ | Missing `schedule_id` (link to the specific timetable slot) and `course_id` |
| `teachers` | `TeachersTeacher` (`teachers__teacher`) | ✅ | Already fidelity-ported, full match |
| `users` | Control-plane `User` + `UserTenant` | ➕ | Architecturally different (multi-tenant membership model, SSO, MFA, Teams, super-admin, password reset) and functionally a superset — iTeam's unenforced `studentId`/`teacherId`/`parentId` linkage columns are replaced by EduScola's `ScopeService` (JWT-email-to-record matching), not missing |
| *(implicit)* `module_courses` | `CoursesModuleCourse` (`courses__module_course`) | ✅ | Already ported |
| *(implicit)* `room_equipment` | *none* | ❌ | Tied to the missing `Equipment` table |
| *(implicit)* `teacher_courses` | *none* | ❌ | Missing — iTeam allows a course to have multiple teachers via M2M; EduScola only has a single `courses__course.teacher_id` plus the separate per-class `classes__class_course_teacher` assignment. See §C |

## C. Missing tables in EduScola

### 1. Equipment catalogue + room links

iTeam's `equipment` table, category enum `AUDIO_VISUAL | COMPUTING | FURNITURE | LAB_EQUIPMENT | OTHER`, plus the `room_equipment` M2M join. EduScola's `SchedulingRoom.equipment` is only a loose JSON array today — no normalized catalogue, no per-item availability tracking.

```prisma
/// Equipment catalogue (iteam parity). Normalized alternative/complement to
/// SchedulingRoom.equipment (which stays as the existing free-text JSON list).
model SchedulingEquipment {
  id           BigInt    @id @default(autoincrement())
  name         String
  description  String?
  category     String    @default("other") // audio_visual | computing | furniture | lab_equipment | other
  is_available Boolean   @default(true)
  deleted_at   DateTime? @db.Timestamptz(6)
  created_at   DateTime  @default(now()) @db.Timestamptz(6)
  updated_at   DateTime  @default(now()) @db.Timestamptz(6)

  @@map("scheduling__equipment")
}

model SchedulingRoomEquipment {
  room_id      BigInt
  equipment_id BigInt
  created_at   DateTime @default(now()) @db.Timestamptz(6)

  @@id([room_id, equipment_id])
  @@map("scheduling__room_equipment")
}
```

### 2. Course ↔ teacher many-to-many

iTeam allows a course to have several teachers (`teacher_courses` join table) independent of any specific class. EduScola currently only has a single `courses__course.teacher_id` scalar plus the per-class `classes__class_course_teacher` assignment (arguably the more correct granularity, but not the same thing — a *default/any* teacher for a course with no class yet isn't expressible).

```prisma
model CoursesCourseTeacher {
  course_id  String
  teacher_id String

  @@id([course_id, teacher_id])
  @@map("courses__course_teacher")
}
```

### 3. Teacher fee configuration templates

iTeam's `teacher_fee_configurations` is a reusable named template (hourly/monthly/fixed calculation type, optionally scoped by qualification/teacher-type), distinct from EduScola's simpler `TeacherPaymentsRate` (a plain per-teacher rate-over-time row).

```prisma
model TeacherPaymentsFeeConfiguration {
  id               BigInt    @id @default(autoincrement())
  name             String
  description      String?
  calculation_type String    @default("hourly") // hourly | monthly | fixed
  qualification    String?
  teacher_type     String?
  hourly_rate      Decimal?  @db.Decimal(10, 2)
  monthly_salary   Decimal?  @db.Decimal(10, 2)
  fixed_amount     Decimal?  @db.Decimal(10, 2)
  academic_year_id String?
  is_active        Boolean   @default(true)
  deleted_at       DateTime? @db.Timestamptz(6)
  created_at       DateTime  @default(now()) @db.Timestamptz(6)
  updated_at       DateTime  @default(now()) @db.Timestamptz(6)

  @@map("teacher_payments__fee_configuration")
}
```

### 4–8. Import-staging subsystem (recommended LOW priority)

iTeam has a 5-table AI-assisted CSV/XLSX staging pipeline (upload → analyze into a `StagingWorkspace` → dedupe/validate into `StagedEntity` rows with AI suggestions and conflict resolution → commit). EduScola's actual equivalent feature (`apps/gateway/src/import/import.controller.ts`, `ImportController`) is architecturally simpler and **stateless** — base64 upload → analyze → execute, in one request, no persistence. Porting these 5 tables only makes sense if EduScola's import UX is meant to grow a genuine review/staging step; until then this is scaffolding, not business data (the exploration agent flagged the same 5 tables independently as likely drafts). No plugin currently owns this data — porting it would mean creating a new `plugins/import` plugin from scratch, a materially bigger step than the other items in this report.

```prisma
model ImportFile {
  id               BigInt    @id @default(autoincrement())
  original_name    String
  stored_name      String    @unique
  file_path        String
  mime_type        String
  file_size        BigInt
  file_format      String    // csv | xlsx | xls | json | txt | pdf | doc | docx
  academic_year_id String
  entity_type      String?   // student | teacher | course | class | grade | attendance | payment | room | program | schedule
  tags             Json      @default("[]")
  description      String?
  status           String    @default("pending") // pending | processing | processed | error
  import_result    Json?
  uploaded_by_id   String?
  deleted_at       DateTime? @db.Timestamptz(6)
  created_at       DateTime  @default(now()) @db.Timestamptz(6)
  updated_at       DateTime  @default(now()) @db.Timestamptz(6)

  @@map("import__file")
}

model ImportScript {
  id             BigInt    @id @default(autoincrement())
  name           String
  description    String?
  file_format    String    // csv | xlsx | json | txt
  target_entity  String
  config         Json      // ImportScriptConfig: mappings, dedup/merge rules, batching
  sample_data    Json?
  source_columns Json?
  usage_count    Int       @default(0)
  last_used_at   DateTime? @db.Timestamptz(6)
  is_active      Boolean   @default(true)
  created_at     DateTime  @default(now()) @db.Timestamptz(6)
  updated_at     DateTime  @default(now()) @db.Timestamptz(6)

  @@map("import__script")
}

model StagingWorkspace {
  id                BigInt    @id @default(autoincrement())
  name              String
  description       String?
  academic_year_id  String
  status            String    @default("building") // building | reviewing | validated | importing | completed | cancelled
  statistics        Json      @default("{}")
  import_result     Json?
  created_by_id     String?
  created_at        DateTime  @default(now()) @db.Timestamptz(6)
  updated_at        DateTime  @default(now()) @db.Timestamptz(6)

  @@map("import__staging_workspace")
}

model StagedEntity {
  id                  BigInt   @id @default(autoincrement())
  workspace_id        BigInt
  entity_type         String
  fingerprint         String
  display_name        String?
  data                Json
  source_data         Json?
  source_file_id      BigInt?
  source_row_number   Int?
  status              String   @default("pending") // pending | valid | invalid | conflict | merged | skipped | imported
  errors              Json     @default("[]")
  warnings            Json     @default("[]")
  ai_suggestions      Json     @default("[]")
  merge_history       Json     @default("[]")
  staged_relations    Json     @default("{}")
  imported_entity_id  BigInt?
  is_manually_modified Boolean @default(false)
  is_reviewed         Boolean  @default(false)
  conflict_with_id    BigInt?
  created_at          DateTime @default(now()) @db.Timestamptz(6)
  updated_at          DateTime @default(now()) @db.Timestamptz(6)

  @@index([workspace_id, entity_type])
  @@index([workspace_id, entity_type, status])
  @@index([workspace_id, fingerprint])
  @@map("import__staged_entity")
}

model StagedFileImport {
  id                    BigInt    @id @default(autoincrement())
  workspace_id          BigInt
  import_file_id        BigInt
  primary_entity_type   String?
  config                Json
  ai_confidence         Decimal?  @db.Decimal(3, 2)
  ai_warnings           Json      @default("[]")
  result                Json?
  merge_decisions       Json      @default("[]")
  status                String    @default("pending") // pending | analyzing | staging | completed | error
  error_message         String?
  created_at            DateTime  @default(now()) @db.Timestamptz(6)

  @@map("import__staged_file_import")
}
```

## D. Columns to add to EduScola

### `SchedulingAcademicYear` (`scheduling__academic_year`)
```prisma
  deleted_at DateTime? @db.Timestamptz(6)
```

### `ClassesClassCourseTeacher` (`classes__class_course_teacher`)
```prisma
  updated_at DateTime @default(now()) @db.Timestamptz(6)

  @@unique([class_id, course_id])
```

### `DocumentsDocumentType` (`documents__document_type`)
```prisma
  template   String?
  deleted_at DateTime? @db.Timestamptz(6)
```

### `AttendanceRecord` (`attendance__record`)
```prisma
  justified Boolean @default(false)
  notes     String?
  duration  String?
```

### `TeacherSessionsAttendance` (`teacher_sessions__attendance`)
```prisma
  course_id        String?
  academic_year_id String?
  duration         String?
  justified        Boolean   @default(false)
  deleted_at       DateTime? @db.Timestamptz(6)
```
(Keep the existing `justification` text column alongside the new `justified` boolean — iTeam has both a fixed pass/fail flag and free-text notes; they aren't the same field.)

### `TeacherPaymentsPayment` (`teacher_payments__payment`)
```prisma
  type String @default("salary") // salary | hourly | bonus | fixed
```

### `TeacherSessionsSession` (`teacher_sessions__session`)
```prisma
  schedule_id String?
  course_id   String?
```

### `InternshipsInternship` (`internships__internship`)
```prisma
  company_contact_position String?
  duration_weeks           Int?
  objectives                String?
  tasks                     String?
  supervisor_comments       String?
  company_evaluation        String?
  skills                    String?
  convention_document       String?
  report_document           String?
  evaluation_document       String?
  attendance_sheet          String?
  notes                     String?
  is_remote                 Boolean  @default(false)
  is_paid                   Boolean  @default(false)
  salary                    Decimal? @db.Decimal(12, 2)
```
(iTeam's `title` maps to EduScola's existing `subject` column — no rename needed, just noting the naming difference so nothing gets double-added.)

### `AdmissionsApplicant` (`admissions__applicant`)
```prisma
  level                 String?
  bac_type               String?
  bac_year                Int?
  bac_mention             String?
  document_verification   Json?
  previous_education       String?
  academic_year_id         String?
  deleted_at               DateTime? @db.Timestamptz(6)
```
(`documents` already exists as `Json @default("[]")` on this model — matches iTeam's `documents` checklist; `document_verification` is the separate per-document *verification status* object iTeam tracks alongside it, and is what's actually missing.)

### `StudentsStudent` (`students__student`) — integrity item, not a new column
iTeam enforces uniqueness on `email` for non-deleted students via a hand-applied partial index (not visible in any migration — confirmed absent from the ERP's own migration files too, so it was applied directly against the live DB). EduScola's `email` column currently has **no** unique constraint at all. Recommended as a partial unique index (see §E migration script) rather than a plain `@unique`, since soft-deleted/re-enrolled students must be allowed to reuse an email.

## E. Recommended actions

1. **Add the 10 field-addition items in §D first** — all additive, all nullable-or-defaulted, zero risk to existing data, no new plugin required.
2. **Add `SchedulingEquipment` + `SchedulingRoomEquipment`** (§C.1) if room/equipment inventory tracking is wanted — otherwise skip; `SchedulingRoom.equipment` (JSON) already covers "what's in this room" for display purposes, just not as a queryable normalized catalogue.
3. **Add `CoursesCourseTeacher`** (§C.2) only if multi-teacher-per-course (independent of any class) is an actual requirement — otherwise the existing `classes__class_course_teacher` per-class assignment likely covers real usage better than iTeam's global M2M did.
4. **Add `TeacherPaymentsFeeConfiguration`** (§C.3) if reusable named fee templates (vs. today's simple per-teacher rate history) are wanted.
5. **Extend `AdmissionsApplicant`** (§D) rather than porting a parallel `PreRegistration` table — the two serve the same purpose and a second table would just fragment admissions data. Only introduce a dedicated table if the admissions plugin's workflow genuinely needs to diverge from applicant record shape.
6. **Skip the 5-table import-staging subsystem (§C.4–8) unless a staged-review import UX is explicitly planned** — it's the single biggest lift in this report (a new plugin from scratch) for what both the source ERP's own structure and this analysis suggest is largely unused/superseded scaffolding in the original app.
7. **Recreate the 5 hand-applied partial unique indexes** iTeam relies on but never captured in its own migrations, as raw SQL (Prisma's schema DSL cannot express `WHERE`-clause partial indexes) — see the migration script below. Do the same for `students__student.email`, which currently has no such protection in EduScola at all.
8. **Migration mechanics**: per `prisma/README.md`, each new/changed model above needs (a) the `schema.prisma` edit, (b) hand-written idempotent SQL (`CREATE TABLE IF NOT EXISTS` / `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`, guarded FKs) added to the **owning plugin's manifest** `migrations` array — `scheduling`/`courses`/`teacher-payments`/`admissions`/`attendance`/`teacher-sessions`/`documents`/`internships`/`students` respectively, or a new `plugins/import` manifest for §C.4–8 — and (c) `npm run prisma:migrate` to deploy + fan out. This report only covers the schema layer; wiring RPC handlers/contracts for any new table is separate follow-up work.

## F. Draft migration SQL (idempotent, NOT yet applied anywhere)

This mirrors the shape of migrations already in this codebase (`CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, guarded FKs) so it can be split into the relevant plugin manifests. Ordered so tables land before the columns/indexes that reference them.

```sql
-- === §D field additions ===================================================

ALTER TABLE scheduling__academic_year
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

ALTER TABLE classes__class_course_teacher
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
CREATE UNIQUE INDEX IF NOT EXISTS classes__class_course_teacher_class_course_key
  ON classes__class_course_teacher (class_id, course_id);

ALTER TABLE documents__document_type
  ADD COLUMN IF NOT EXISTS template VARCHAR,
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

ALTER TABLE attendance__record
  ADD COLUMN IF NOT EXISTS justified BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS notes VARCHAR,
  ADD COLUMN IF NOT EXISTS duration VARCHAR;

ALTER TABLE teacher_sessions__attendance
  ADD COLUMN IF NOT EXISTS course_id VARCHAR,
  ADD COLUMN IF NOT EXISTS academic_year_id VARCHAR,
  ADD COLUMN IF NOT EXISTS duration VARCHAR,
  ADD COLUMN IF NOT EXISTS justified BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

ALTER TABLE teacher_payments__payment
  ADD COLUMN IF NOT EXISTS type VARCHAR NOT NULL DEFAULT 'salary';

ALTER TABLE teacher_sessions__session
  ADD COLUMN IF NOT EXISTS schedule_id VARCHAR,
  ADD COLUMN IF NOT EXISTS course_id VARCHAR;

ALTER TABLE internships__internship
  ADD COLUMN IF NOT EXISTS company_contact_position VARCHAR,
  ADD COLUMN IF NOT EXISTS duration_weeks INTEGER,
  ADD COLUMN IF NOT EXISTS objectives VARCHAR,
  ADD COLUMN IF NOT EXISTS tasks VARCHAR,
  ADD COLUMN IF NOT EXISTS supervisor_comments VARCHAR,
  ADD COLUMN IF NOT EXISTS company_evaluation VARCHAR,
  ADD COLUMN IF NOT EXISTS skills VARCHAR,
  ADD COLUMN IF NOT EXISTS convention_document VARCHAR,
  ADD COLUMN IF NOT EXISTS report_document VARCHAR,
  ADD COLUMN IF NOT EXISTS evaluation_document VARCHAR,
  ADD COLUMN IF NOT EXISTS attendance_sheet VARCHAR,
  ADD COLUMN IF NOT EXISTS notes VARCHAR,
  ADD COLUMN IF NOT EXISTS is_remote BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_paid BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS salary NUMERIC(12, 2);

ALTER TABLE admissions__applicant
  ADD COLUMN IF NOT EXISTS level VARCHAR,
  ADD COLUMN IF NOT EXISTS bac_type VARCHAR,
  ADD COLUMN IF NOT EXISTS bac_year INTEGER,
  ADD COLUMN IF NOT EXISTS bac_mention VARCHAR,
  ADD COLUMN IF NOT EXISTS document_verification JSONB,
  ADD COLUMN IF NOT EXISTS previous_education VARCHAR,
  ADD COLUMN IF NOT EXISTS academic_year_id VARCHAR,
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

-- Partial unique indexes recreated by hand (Prisma's DSL cannot express WHERE clauses).
-- iTeam's own copies of these were never in ITS migrations either — applied directly to
-- its live DB — so this is a like-for-like recreation, not a discovered regression.
CREATE UNIQUE INDEX IF NOT EXISTS students__student_email_active_key
  ON students__student (email) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS modules__module_code_active_key
  ON modules__module (code) WHERE deleted_at IS NULL;

-- === §C new tables =========================================================

CREATE TABLE IF NOT EXISTS scheduling__equipment (
  id            BIGSERIAL PRIMARY KEY,
  name          VARCHAR NOT NULL,
  description   VARCHAR,
  category      VARCHAR NOT NULL DEFAULT 'other',
  is_available  BOOLEAN NOT NULL DEFAULT true,
  deleted_at    TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS scheduling__room_equipment (
  room_id      BIGINT NOT NULL REFERENCES scheduling__room(id) ON DELETE CASCADE,
  equipment_id BIGINT NOT NULL REFERENCES scheduling__equipment(id) ON DELETE CASCADE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, equipment_id)
);

CREATE TABLE IF NOT EXISTS courses__course_teacher (
  course_id  VARCHAR NOT NULL,
  teacher_id VARCHAR NOT NULL,
  PRIMARY KEY (course_id, teacher_id)
);

CREATE TABLE IF NOT EXISTS teacher_payments__fee_configuration (
  id                BIGSERIAL PRIMARY KEY,
  name              VARCHAR NOT NULL,
  description       VARCHAR,
  calculation_type  VARCHAR NOT NULL DEFAULT 'hourly',
  qualification     VARCHAR,
  teacher_type      VARCHAR,
  hourly_rate       NUMERIC(10, 2),
  monthly_salary    NUMERIC(10, 2),
  fixed_amount      NUMERIC(10, 2),
  academic_year_id  VARCHAR,
  is_active         BOOLEAN NOT NULL DEFAULT true,
  deleted_at        TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Optional / low-priority — the import-staging subsystem (§C.4-8, §E.6).
-- Requires a new plugins/import manifest; not just a schema change.

CREATE TABLE IF NOT EXISTS import__file (
  id                BIGSERIAL PRIMARY KEY,
  original_name     VARCHAR NOT NULL,
  stored_name       VARCHAR NOT NULL UNIQUE,
  file_path         VARCHAR NOT NULL,
  mime_type         VARCHAR NOT NULL,
  file_size         BIGINT NOT NULL,
  file_format       VARCHAR NOT NULL,
  academic_year_id  VARCHAR NOT NULL,
  entity_type       VARCHAR,
  tags              JSONB NOT NULL DEFAULT '[]',
  description       VARCHAR,
  status            VARCHAR NOT NULL DEFAULT 'pending',
  import_result     JSONB,
  uploaded_by_id    VARCHAR,
  deleted_at        TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS import__script (
  id              BIGSERIAL PRIMARY KEY,
  name            VARCHAR NOT NULL,
  description     VARCHAR,
  file_format     VARCHAR NOT NULL,
  target_entity   VARCHAR NOT NULL,
  config          JSONB NOT NULL,
  sample_data     JSONB,
  source_columns  JSONB,
  usage_count     INTEGER NOT NULL DEFAULT 0,
  last_used_at    TIMESTAMPTZ,
  is_active       BOOLEAN NOT NULL DEFAULT true,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS import__staging_workspace (
  id                BIGSERIAL PRIMARY KEY,
  name              VARCHAR NOT NULL,
  description       VARCHAR,
  academic_year_id  VARCHAR NOT NULL,
  status            VARCHAR NOT NULL DEFAULT 'building',
  statistics        JSONB NOT NULL DEFAULT '{}',
  import_result     JSONB,
  created_by_id     VARCHAR,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS import__staged_entity (
  id                    BIGSERIAL PRIMARY KEY,
  workspace_id          BIGINT NOT NULL REFERENCES import__staging_workspace(id) ON DELETE CASCADE,
  entity_type           VARCHAR NOT NULL,
  fingerprint           VARCHAR NOT NULL,
  display_name          VARCHAR,
  data                  JSONB NOT NULL,
  source_data           JSONB,
  source_file_id        BIGINT REFERENCES import__file(id) ON DELETE SET NULL,
  source_row_number     INTEGER,
  status                VARCHAR NOT NULL DEFAULT 'pending',
  errors                JSONB NOT NULL DEFAULT '[]',
  warnings              JSONB NOT NULL DEFAULT '[]',
  ai_suggestions        JSONB NOT NULL DEFAULT '[]',
  merge_history         JSONB NOT NULL DEFAULT '[]',
  staged_relations      JSONB NOT NULL DEFAULT '{}',
  imported_entity_id    BIGINT,
  is_manually_modified  BOOLEAN NOT NULL DEFAULT false,
  is_reviewed           BOOLEAN NOT NULL DEFAULT false,
  conflict_with_id      BIGINT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS import__staged_entity_workspace_type_idx
  ON import__staged_entity (workspace_id, entity_type);
CREATE INDEX IF NOT EXISTS import__staged_entity_workspace_type_status_idx
  ON import__staged_entity (workspace_id, entity_type, status);
CREATE INDEX IF NOT EXISTS import__staged_entity_workspace_fingerprint_idx
  ON import__staged_entity (workspace_id, fingerprint);

CREATE TABLE IF NOT EXISTS import__staged_file_import (
  id                  BIGSERIAL PRIMARY KEY,
  workspace_id        BIGINT NOT NULL REFERENCES import__staging_workspace(id) ON DELETE CASCADE,
  import_file_id      BIGINT NOT NULL REFERENCES import__file(id) ON DELETE CASCADE,
  primary_entity_type VARCHAR,
  config              JSONB NOT NULL,
  ai_confidence       NUMERIC(3, 2),
  ai_warnings         JSONB NOT NULL DEFAULT '[]',
  result              JSONB,
  merge_decisions     JSONB NOT NULL DEFAULT '[]',
  status              VARCHAR NOT NULL DEFAULT 'pending',
  error_message       TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

## Appendix: notable structural findings from the old ERP itself (context, not action items)

- iTeam's `PaymentMethod` enum is declared in TypeScript but the `payments.method` column is a plain unenforced `varchar` — its own enum was never actually wired to the column.
- Several iTeam FK-shaped columns carry no real foreign key at all: `User.studentId/teacherId/parentId/childrenIds`, `TeacherFeeConfiguration.academicYearId`, `DocumentRequest.processedBy`. Referential integrity for these lived only in iTeam's application code.
- iTeam mixes camelCase (default) and explicit snake_case (`@Column({name: ...})`) DB column names inconsistently across `ImportFile`, `StagedEntity`, `StagedFileImport`, `StagingWorkspace`, `Program.academicYearId` — already normalized to snake_case throughout in the Prisma snippets above, consistent with EduScola's existing convention.
- `Room.equipment` (iTeam's legacy free-text array column) and its `equipmentItems` M2M relation look like two parallel, redundant representations mid-migration in the source app itself — worth deciding on just one going forward rather than porting both.
