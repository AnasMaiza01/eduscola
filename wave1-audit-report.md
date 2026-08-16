# EduScola QA Audit — Wave 1 Consolidated Report

**Scope audited:** Dashboards (all 5 roles) + navigation + cross-role security · Académique → Pédagogiques/Academics · Scolarité (students/teachers/parents/admissions/requests) · Finances (payments/fees/scholarships/caisse/teacher-pay).
**Method:** live API against the DEV stack (`localhost:4010`, tenant `iteam_university`, enterprise tier, real imported data) as all 5 personas via minted JWTs. No production access. SPA source used only to enumerate the interface; every behaviour verified against the running API.
**Not yet audited (wave 2, not run):** Grades/Evaluations/Deliberation/Transcripts, Exams, Attendance, Planning (rooms/calendar/timetable/sessions), Communication (messages/documents/e-learning/contacts/feedback), Insights (analytics/ISO/competencies), Administration (import/audit/users/roles/subscription/settings). Deep grade/exam/attendance logic is therefore **unvalidated**.

---

## A. Executive summary

| | Count |
|---|---|
| Features/behaviours checked | ~186 |
| Fully working | ~124 |
| Buggy / partial | ~43 |
| Missing / not built | ~21 |
| Distinct defects (after de-duplicating shared root causes) | ~30 |
| **P0 (security, deploy-blocking)** | **2** |
| P1 (functional blocker / integrity) | 8 |
| P2 | ~14 |
| P3 | ~6 |

### Overall verdict: ❌ **FAIL — do not deploy as-is**

Two facts drive this. **(1)** Two P0 data leaks let any logged-in user — including students and parents — read every student's payment receipt/invoice and every teacher's payslip. That alone is a hard block. **(2)** On this cohort-imported tenant the non-admin experience is largely non-functional: teachers see zero classes/students and cannot enter grades, students see no class or schedule, and batch re-enrollment fails 100%.

The good news, and it's substantial: **authorization on the JSON API is genuinely strong.** Across dozens of adversarial probes, no cross-tenant or cross-student *data* leak was found on any JSON endpoint — scoping is fail-closed, the Manager re-scope is enforced server-side (not just hidden), fabricated-identity tokens return empty rather than everything, and wrong-tenant/expired/bad-signature tokens are all rejected. The P0s are confined to the PDF route, which bypasses the scope layer the JSON endpoints use correctly. This is a fixable, well-localized failure — not a systemic authz collapse.

Recommendation: fix the 2 P0s + the scope/cohort resolver + re-enrollment before any pilot; treat the rest as a prioritized backlog.

---

## B. P0 — Security, must fix before deploy

### P0-1 · Any authenticated user can read any student's payment receipt & invoice PDF
- **Repro:** as Student `ahlem.hammami1`, `GET /documents/pdf/payment-receipt?paymentId=1` and `.../invoice?paymentId=1` → **200 `%PDF`** for a payment belonging to another student. The same student correctly gets 404 on `/payments/1`, `/payments/balance/:otherId`, etc.
- **Root cause:** `DocumentsController.renderPdf` enforces scope only via `if (studentId) scope.assertStudent(...)`. The `payment-receipt`/`invoice` kinds take **`paymentId`**, not `studentId`, so the guard is skipped. Leaks student name, amount, fee type, invoice number across the whole tenant by iterating `paymentId`.
- **Fix:** in `renderPdf`, after loading the payment, resolve its `studentId` and call `scope.assertStudent(scope, payment.studentId)` for `payment-receipt`/`invoice` before rendering.

### P0-2 · Any authenticated user can read any teacher's payslip PDF (salary leak)
- **Repro:** as Student and as Parent, `GET /documents/pdf/teacher-payslip?paymentId=<tp>` → **200 `%PDF`**. Exposes teacher salaries/hours/rates to students and parents.
- **Root cause:** same as P0-1 — the payslip kind keys off `paymentId`; no per-payment ownership/role assertion. The teacher-payments *JSON* controller already refuses scoped roles; the PDF route does not.
- **Fix:** refuse `teacher-payslip` for scoped (Student/Parent/Teacher-other) roles in `renderPdf`, mirroring the teacher-payments controller's payroll-scope guard.

> Both P0s share one fix site (`renderPdf` scope handling) and one shape: **PDF kinds that key off a non-student id skip the scope check the JSON layer applies.** Audit every `DocumentPdfKind` for the same gap while fixing.

---

## C. P1 — Functional blockers & data integrity

### P1-1 · Row-level scope never falls back to cohorts → teachers/students see nothing (CROSS-CUTTING)
Surfaced independently by 3 of 4 auditors (dashboards, Pédagogiques, Scolarité).
- **Symptoms:** Teacher dashboard "My classes/students" = 0; `GET /portal/teacher/classes` = `[]`; `POST /grades` for a class they teach → **404 "class not found"**; teacher sees 0 courses; Student dashboard has no class label, empty "Today's classes" and empty timetable; `GET /portal/student/classes` = `[]`.
- **Root cause:** `apps/gateway/src/scope/scope.service.ts` builds class/course authority from `classes__class` (`getByTeacher`/`getByStudent`) and `classes__class.course_id/teacher_id`. In this tenant `classes__class` is **empty** — it runs on `classes__cohort`, and cohort rows carry no `teacher_id`/`course_id`. Scope also never reads `courses.teacher_id`, so the Affectation tab's teacher→course assignment grants no visibility. Fail-closed (no leak) but the entire teacher/student experience is dead on the flagship tenant.
- **Fix:** extend the scope resolvers to fall back to `classes__cohort` (the same fallback the `classes` plugin's `list`/`getStudents` already do) and to derive teacher course-authority from `courses.teacher_id` and timetable-slot `teacherId`. This is the single highest-leverage fix for non-admin usability.

### P1-2 · `teacherType` capitalization mismatch blocks grading & hides nav (CROSS-CUTTING)
- DB stores `Permanent` (118) / `Vacataire` (11); `/auth/me` returns `"teacherType":"Permanent"`. UI compares against lowercase:
  - `GradesPage.tsx:241` → a **vacataire teacher can never enter grades** (compounds P1-1).
  - `AppShell.tsx:77` → the **Réclamations** nav item never shows for permanent teachers.
  - Teacher list `?type=` filter returns 0 rows; worse, an out-of-enum value makes the query schema drop **all** filters and return all 240 teachers (fail-open filter).
- **Fix:** normalize `type` case (server-side canonical value, or case-insensitive compares); make `TeacherListQuerySchema` reject bad enums with 400 instead of silently dropping every filter.

### P1-3 · Batch re-enrollment is 100% broken
- `POST /students/re-enroll` → `succeeded:0, failed:N, "duplicate key … students__student_email_active_key"`; `POST /students/:id/enroll` → raw **500**.
- **Root cause:** migration `0009_email_active_unique_index` (unique email WHERE `deleted_at IS NULL`) is mutually exclusive with `enrollStudent`'s design of inserting a second active row with the same email for the new year. No student can ever be re-enrolled; the whole Réinscriptions tab is dead.
- **Fix:** decide the model — either close out (soft-delete/archive) the prior-year row before inserting the new one, or key the active-email index by academic year. Align the plugin and the index.

### P1-4 · Students cannot file Demandes (requests) at all
- As Student: `POST /students/:id/requests` → 403 "read-only"; `GET .../requests` → 403; `GET /students/:id` → 403 (Admin/Manager-only), so the only UI with a "new request" form is unreachable, and no portal route exists.
- Three independent layers contradict the gateway's own "self-service for the owner" comment. Effectively staff-enter-on-behalf only.
- **Fix:** expose a scoped student-portal request endpoint + UI, or explicitly redefine the feature as staff-only and remove the misleading affordance/comment.

### P1-5 · Payment accepted for a nonexistent student
- `POST /payments {"studentId":"99999999",…}` → **201** (orphan row, `studentName:null`). Plugin never validates the student exists. Creates untraceable financial rows.
- **Fix:** validate student existence over the bus before insert (modules already do this for `programId`).

### P1-6 · Expense "pay" is not idempotent → double-debits the register
- `POST /cash/expenses/:id/pay` twice → status stays "paid" but a **second** debit transaction is inserted; register balance dropped by 2× the amount.
- **Fix:** guard `payExpense` against an already-paid status (no-op or 409).

### P1-7 · Deleting a paid expense orphans its ledger transaction, with no reversal path
- `DELETE /cash/expenses/:id` (paid) → 200, but the debit transaction remains, referencing the deleted expense; there is no `DELETE /cash/transactions` endpoint, so the register permanently diverges.
- **Fix:** block deletion of paid expenses, or post a compensating credit on delete.

### P1-8 · Ghost student row on a 403
- As Manager: `POST /students` with credentials → **403** "Only an Admin may create a student login", **but the student row is created anyway** (role checked after insert). Retrying → duplicate-email 500.
- **Fix:** check role before the insert.

---

## D. P2 — Significant bugs

**Cross-cutting**
- **Non-numeric id → 500 with raw Postgres error** across programs, modules, courses, grades, parents, applicants (`invalid input syntax for type bigint: "abc"`). Leaks DB internals; should be 400/404 with a clean message. (The `users` controller was already hardened for this earlier — apply the same pattern everywhere.)
- **Soft-delete is inconsistent & leaky:**
  - `PATCH` on a soft-deleted **course** → 200 and edits the tombstone; on a soft-deleted **module/program** → 400 leaking `Cannot read properties of null (reading 'program_id'/'id')` **and still commits the mutation** (missing `deleted_at IS NULL` in the UPDATE WHERE).
  - Soft-deleted **students appear** in list/filters/export/counts (list has no `deleted_at` filter) — 2043 shown vs 2032 active; deleted students would receive convocations.
  - Soft-deleted **module codes cannot be reused**, contradicting migration `0005` which was built precisely to allow it (`codeTaken()` omits the `deleted_at` filter).

**Dashboards**
- Admin "Classes" stat tile shows **0** (reads `classes__class` count) while the Classes page shows 131 cohorts.
- `/grades` returns a student's **unpublished** grades (own-data only, no cross-student leak, but the publication gate the portal enforces is bypassed on the raw endpoint).

**Scolarité**
- Duplicate **student** email → 500 (should be 409). Duplicate **teacher** email → **201 accepted** (no uniqueness) — and since teacher scope binds by first email match, a duplicate can silently re-bind a teacher's row authority.
- `POST /students` silently **drops** `class_id`, all booleans, `total_due/paid` (accepted via PATCH a second later) — data loss with no error.
- Student `PATCH` accepts arbitrary `status`, nonexistent `class_id`, cross-programme class — no enum/FK/coherence validation.
- Re-`register` of an already-registered student resets password, re-emails credentials, and wipes the class assignment when `classId` is omitted.
- Deleting a student orphans its requests permanently (render as raw id, no request-delete endpoint).

**Manager UX vs server authz mismatch**
- Set-password buttons, the add-student password field, and the **required** password field in the new-teacher modal are all shown to Managers, but `/auth/admin/set-password` is `@Roles('Admin')` → Manager always hits 403 after the row is created.

**Finances**
- Receipt/invoice PDF for a nonexistent `paymentId` → 500 (should be 404; unrelated to P0-1 but same handler).

---

## E. P3 — Minor / polish

- Installment due dates drift (`2026-03-01, 03-31, 04-30` instead of monthly) — `setMonth()` + UTC skew.
- Applicant→student conversion loses `first_name`/`last_name`/`phone` (only concatenated `name` survives) and jumps straight to `registered`, skipping the pre-enrolled review the module otherwise models.
- Parent link accepts a nonexistent `studentId` → ghost child (`name:null`).
- Duplicate **course** codes allowed (programs/modules enforce uniqueness; courses don't).
- Misleading validation messages (invalid `gradeFormula` → "name and code are required").
- Level enum mismatch: data has `Ingenieur`, UI offers `Ingénieur` → level filter returns 0.
- Delete-program dialog claims children are "detached" (they keep `programId`, orphaned) and shows no child/student counts.

---

## F. Missing features (expected but absent)

- **Server-side pagination** for `/students`, `/parents`, `/courses` (all return the full table; `/courses` gateway even drops `limit`/`offset`). The 2k-student and 842-course lists ship in full every visit.
- **Standalone semester CRUD** — semester is a field on modules, not an entity (partial by design; no rename/bulk ops).
- **ProgramModal cannot edit** `regime`, `ccGradeFormula`, `priceEur`, `registrationFee`, `academicYearId` — API supports all five and the iTeam data uses them; UI exposes only 7 of 12 fields.
- **Module `academicYearId` is immutable** (absent from `UpdateModuleSchema`; the modal sends it, silently dropped) — programs got this fix, modules didn't.
- **Restore/undelete** for soft-deleted programs/modules/courses/students (recovery is SQL-only).
- **Prerequisite enforcement** — stored and displayed, never enforced; prereq semantics (ids vs codes) undefined.
- **Installment→student linkage** — plans are standalone; marking one paid touches no student balance and posts no ledger entry.
- **Partial-payment amount tracking** — "partial" is a status with no amount-paid field.
- **Request deletion/archival**, **admin-side applicant creation**, **delete-rate / delete-transaction** endpoints.
- CSV export covers 17 of 51 student columns despite an "all details" tooltip.

---

## G. Role-scoping assessment

**No P0 *data* leak on any JSON endpoint.** Verified fail-closed: Parent limited to their child (classmate grades/attendance/payments all 403); Student sees only own rows; fabricated-email tokens return empty, not all rows; teacher directory returns own record only; wrong-tenant/expired/bad-sig tokens rejected; the Manager re-scope is enforced server-side (grades/exams/audit/import/users/roles all 403; students/teachers/payments/admissions/internships/cash all work).

**The scoping issues found are the two PDF P0s (C is JSON-only)** plus over-restriction from P1-1/P1-2/P1-4 (teachers and students locked out of their own data — fail-closed, so safe, but broken) and the Manager UX/authz mismatch. One theoretical mis-bind vector: duplicate teacher emails (P2) could re-bind a teacher's row authority.

---

## H. What's solid (don't regress these)

- Admin dashboard: every tile/chart/quick-action returns real, plausible data (2043 students, 239 teachers, 76% success, 25 nationalities, 21 programmes); Admin/Manager gating correct.
- Admissions pipeline: real state machine, enforced transition matrix, gated conversion.
- Parents module: enforced ≥1-child rule, 409 on dup, fail-closed scoping.
- Balance math, scholarships (all 6 types, floor-at-0), financial report (income+expense, graceful degradation), fee-template assignment.
- Curriculum grouping: Semester→UE→Module correct on real data (Licence BI: S1–S5 × 30 ECTS).
- Full-field round-trips on program/module/course CRUD; 400/404/409 handling mostly correct; working fiche-matière PDF.

---

## I. Test residue to clean up (caused by the audit, dev DB only)

- **3 orphan `cash__transaction` rows** in `t_iteam_university`, register balance **−143.45** (was 0), from the P1-6/P1-7 tests — no API path to remove (that's the bug). Needs a direct SQL delete of the 3 QA rows.
- **1 teacher hourly-rate row** (30/hr, test teacher 947) — no delete-rate endpoint.
- All other QA-AUDIT entities (students, teachers, parents, applicants, payments, templates, scholarships, expenses, plans, documents, provisioned logins) were deleted and cleanup was SQL-verified; protected parent id 1 intact.

---

## J. Recommended fix order

1. **P0-1 / P0-2** — one fix site (`renderPdf` scope), unblocks deploy on the security axis.
2. **P1-1** (cohort scope fallback) — unblocks the entire teacher/student experience.
3. **P1-2** (`teacherType` case) — unblocks grade entry + nav; cheap.
4. **P1-3** (re-enrollment) and **P1-5/6/7/8** (finance integrity + ghost row) — data-integrity blockers.
5. **P1-4** (student requests) — decide the model, then wire or remove.
6. P2 batch: non-numeric-id 500s, soft-delete WHERE-clause audit, list `deleted_at` filters, teacher email uniqueness, create-payload field drops, Manager-vs-server authz UI gates.
7. P3 + missing-feature backlog.
