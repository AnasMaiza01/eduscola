# NAVIGATION — which files to open for what

A map from "what I want to change" to "which files to open". Every path here
was checked against the repo on 2026-09-15. If a path has moved since,
`git log --follow <old path>` finds it.

For the *why* behind decisions (gotchas, invariants, history), read
`CLAUDE.md`. This file only tells you *where* things are.

---

## Part 1 — The 60-second tour

| Folder | What it is |
| :--- | :--- |
| `apps/web` | The school-facing website and app (React + Vite): marketing pages, sign-in, and the whole `/dashboard`. This is what schools use. |
| `apps/admin` | A **separate** React app for the platform owner (Super Admin backoffice: all tenants, plans, health, leads, CMS). Not used by schools. |
| `apps/gateway` | The HTTP API the browser talks to. It checks who you are and what you may do, then forwards the request. It has **no database access** of its own. |
| `apps/core` | The platform engine: the database connection, the plugin runtime, the "control plane" (tenants, users, roles, plans), email, background queues. |
| `apps/server` | The programs that start everything (`dev.ts` is what actually runs, gateway + core in one process), plus ~80 backend test suites (`*.e2e.ts`). |
| `plugins/` | One folder per business feature (students, grades, payments…). Each plugin owns its own tables and talks to other plugins only through messages. That separation is enforced (`npm run boundaries`), so one feature can't reach into another's data. |
| `packages/contracts` | Shared shapes and validation rules (zod schemas) for requests and responses, plus shared constants like plans and default role permissions. |
| `packages/bus` | The message system that carries requests between gateway, core and plugins (in-memory in dev, NATS optionally). You rarely touch it. |
| `prisma/` | The database **schema definition** and migrations. `prisma/control` = platform-wide tables (tenants, users, roles…). `prisma/tenant` = the template copied into every school's own schema (`t_<school>`). |
| `scripts/` | One-off and operational scripts: imports for iTeam, backfills, feedback tools, screenshots, backups, cert sync. |
| `deploy/` | Infrastructure snippets: nginx/Caddy config, monitoring (Prometheus/Grafana), security hardening. The real deploy is `./deploy.sh` at the root. |
| `automation/` | Two background helpers run by pm2: the AI Fixer watcher (user feedback) and the Dev Editor (the wand button in dev). |
| `config/` | Default settings applied to every new school (`tenant-defaults.yml`, `tenant-overrides.yml`). |

**Two things that surprise newcomers:**

1. **Prisma is not used to read or write data at runtime.** It only defines the
   schema and runs migrations. Plugins use plain SQL with `$1` parameters
   (`ctx.db.query(...)`).
2. **Every school has its own Postgres schema** (`t_iteam_university`,
   `t_acme`…). A plugin table is named `<plugin>__<table>`, e.g.
   `students__student`.

---

## Part 2 — The three-layer pattern (read this before Part 3)

Every feature follows the same path. Once you understand one, you understand
all of them.

```
Page component          apps/web/src/pages/<Feature>Page.tsx
    ↓ calls an apiXxx() function
API client              apps/web/src/api.ts        (one big file, one section per feature)
    ↓ fetch() over HTTP
Gateway controller      apps/gateway/src/<feature>/<feature>.controller.ts
    ↓ checks login, plan and role, then sends a bus request
Plugin                  plugins/<feature>/src/index.ts   (reg.onRequest('list', …))
    ↓ plain SQL on its own tables
Database                t_<school>.<feature>__<table>
                        (shape defined in prisma/tenant/schema.prisma)
```

Shapes and validation for the requests in the middle live in
`packages/contracts/src/<feature>.ts`.

**Finding things inside `api.ts`:** it is ~7,000 lines, split into sections
with headers like `// --- Students ---`. Search for `// --- ` followed by the
feature name.

**Who may do what** is decided in three places, always in this order:

1. **The plan** (Starter / Professional / Enterprise): `packages/contracts/src/subscription.ts` (`FEATURES_MAP`)
2. **The role's permissions** (view/write per feature): `packages/contracts/src/role.ts` (`DEFAULT_ROLE_PERMISSIONS`), editable per school in Administration → Rôles
3. **Row-level scoping** (a teacher sees only their classes, a student only themselves): `apps/gateway/src/scope/scope.service.ts`

On a controller this shows up as `@UseGuards(AuthGuard, FeatureGuard)` +
`@Feature('students')`, sometimes `@Roles('Admin', 'Manager')`. The guards are
in `apps/gateway/src/auth/`. The frontend mirrors them (for hiding buttons
only, never as the real gate): `useSubscription().hasFeature()` / `canWrite()`
in `apps/web/src/subscription.tsx`.

**Where a page appears:**

- Route (URL → page): `apps/web/src/App.tsx`
- Sidebar entry: `apps/web/src/shell/AppShell.tsx` (the `sections` array)
- Role-specific labels ("My Courses" vs "Courses"): `apps/web/src/utils/moduleLabels.ts`

**Umbrella pages:** several sidebar entries are one page with tabs
(Scolarité, Pédagogiques, Planning, Finances, Evaluations, Stages,
Administration). The active tab is in the URL (`?tab=…`). Old standalone
URLs redirect into the right tab (see `App.tsx`). Tabs use the shared
`apps/web/src/components/ui/Tabs.tsx` (`PageTabs`).

---

## Part 3 — The feature map

Common changes that apply to **every** feature are in Part 4. Each block
below lists what is specific to that feature.

---

#### Feature: Dashboard (Tableau de bord)

**What it does:** The home page after sign-in. Admins see stats, calendar,
charts and shortcuts; each other role gets its own home.

**Where it lives:**
- Page: `apps/web/src/pages/DashboardPage.tsx`: `AdminDashboard`, `ManagerDashboard`, `TeacherDashboard`, `StudentDashboard`, `ParentDashboard` (picked by role at the bottom of the file)
- "Analyses" charts (grade distribution, attendance by class, new students, CSV export; enterprise only): `AnalyticsSection` in the same file
- Gateway: `apps/gateway/src/dashboard/dashboard.controller.ts` (stats, upcoming events), `apps/gateway/src/analytics/analytics.controller.ts` (charts + CSV), `apps/gateway/src/portal/portal.controllers.ts` (teacher/student/parent homes)
- Plugin: `plugins/analytics/src/index.ts` (`getDashboardStats`, `getUpcomingEvents`, `getAnalytics`). It owns no tables; it asks other plugins.
- API client: `// --- Dashboard widgets`, `// --- Analytics`, `// --- Portals`
- Contracts: `packages/contracts/src/analytics.ts`
- Tests: `apps/server/src/analytics.e2e.ts`, `portal-dashboards.e2e.ts`; Playwright `ai-analytics.spec.ts`

**How it works:**
`AdminDashboard` calls `apiGetDashboardStats(yearId)` → `GET /dashboard/stats`
→ plugin `analytics.getDashboardStats` → it asks `students.list` and
`grades.list` over the bus and counts. Everything follows the year chosen
in the header (`useAcademicYear()` from `apps/web/src/academic-year.tsx`).

**Common changes:**

| To do this | Touch these files |
| :--- | :--- |
| Add or change a stat tile or widget | `DashboardPage.tsx` (inside the role's dashboard component) |
| Change what a number counts | `plugins/analytics/src/index.ts` |
| Change a teacher/student/parent home | `DashboardPage.tsx` + `apps/gateway/src/portal/portal.controllers.ts` |
| Change the CSV export columns | `apps/gateway/src/analytics/analytics.controller.ts` (`export`) |

---

#### Feature: Academics (Filières → Modules → Matières) and Pédagogiques

**What it does:** The curriculum: programmes (filières), their semesters and
teaching units, modules, and courses (matières). Pédagogiques is the staff
workspace around it (absences, teacher assignment, course planning, exams,
complaints).

**Where it lives:**
- Pages: `apps/web/src/pages/AcademicsPage.tsx` (merged curriculum view), `PedagogiquesPage.tsx` (tabs: modules, absences, affectation, planning, calendar, exams, complaints), `ProgramDetailPage.tsx`, `ModuleDetailPage.tsx`, `CourseDetailPage.tsx`; legacy `ProgramsPage.tsx`, `ModulesPage.tsx`, `CoursesPage.tsx`
- Modals: `apps/web/src/components/ProgramModal.tsx`, `ModuleModal.tsx`, `CourseModal.tsx`
- Year/semester labels: `apps/web/src/utils/studyYear.ts`
- Gateway: `apps/gateway/src/programs/`, `modules/`, `courses/`, `academics/academics.controller.ts`
- Plugins: `plugins/programs`, `plugins/modules` (`getCurriculum`), `plugins/courses`
- API client: `// --- Programs`, `// --- Modules`, `// --- Academics study plan`, `// --- Courses`
- Contracts: `packages/contracts/src/program.ts`, `module.ts`, `course.ts`
- Prisma models: `ProgramsProgram`, `ModulesModule`, `CoursesCourse`, `CoursesCourseTeacher`
- Tests: `programs.e2e.ts`, `modules.e2e.ts`, `courses.e2e.ts`; Playwright `academic-crud`, `programs`, `modules`

**How it works:**
`AcademicsPage` calls `apiGetCurriculum(programId)` → `GET /academics/:programId`
(`apps/gateway/src/academics/academics.controller.ts`) → plugin
`modules.getCurriculum` groups modules by (study year, semester, unit) and
asks `courses` for each module's courses.

**Common changes:**

| To do this | Touch these files |
| :--- | :--- |
| Change how the study plan is grouped/shown | `AcademicsPage.tsx`, `plugins/modules/src/index.ts` (`getCurriculum`) |
| Add a field to a module or course | the Part 4 recipe, with `module.ts`/`course.ts` and `ModuleModal.tsx`/`CourseModal.tsx` |
| Change teacher assignment to courses | `plugins/courses/src/index.ts` (teachers are a set: `courses__course_teacher`), `CourseModal.tsx` |
| Change a Pédagogiques tab | `PedagogiquesPage.tsx` (most tabs are inline components in that file; exams embed `ExamsPage.tsx`) |

---

#### Feature: Scolarité (Students, Teachers, Parents, Classes, Requests, Admissions)

**What it does:** The student lifecycle: records, pre-enrolment, registration,
re-enrolment, teachers, parents, classes and rosters, administrative
documents, student requests. Admissions (applicants) has its own page.

**Where it lives:**
- Umbrella page: `apps/web/src/pages/ScolaritePage.tsx`. Tabs: overview, students, classes, pre-enrollments, re-enrollments, teachers, parents, documents, requests. Most tabs are components inside this file.
- Embedded pages: `ClassesPage.tsx`, `ParentsPage.tsx`, `StudentRequestsPage.tsx`
- Detail pages: `StudentDetailPage.tsx`, `TeacherDetailPage.tsx`, `ParentDetailPage.tsx`, `ClassDetailPage.tsx`; the Teacher-only list `StudentsPage.tsx`
- Admissions: `ApplicantsPage.tsx` (staff), `ApplyPage.tsx` / `PreEnrollPage.tsx` (public forms)
- Student picker for long lists: `apps/web/src/components/StudentPicker.tsx`
- Gateway: `apps/gateway/src/students/` (`students.controller.ts`, `pre-enroll.controller.ts`), `teachers/`, `parents/`, `classes/`, `admissions/`
- Plugins: `plugins/students`, `plugins/teachers`, `plugins/parents`, `plugins/classes`, `plugins/admissions`
- API client: `// --- Students`, `// --- Scolarité: pre-enrollment…`, `// --- Student requests`, `// --- Teachers`, `// --- Parents (admin)`, `// --- Classes`, `// --- Admissions`
- Contracts: `student.ts`, `teacher.ts`, `parent.ts`, `class.ts`, `admission.ts`, `registration.ts`
- Prisma models: `StudentsStudent`, `StudentsStudentRequest`, `StudentsEnrollment`, `TeachersTeacher`, `ParentsParent`, `ParentsStudentParent`, `ClassesClass`, `ClassesClassStudent`, `ClassesCohort`, `AdmissionsApplicant`
- Tests: `students.e2e.ts`, `teachers.e2e.ts`, `classes.e2e.ts`, `admissions.e2e.ts`, `scoping.e2e.ts`; Playwright `applicants`, `parents`

**How it works:**
The Étudiants tab calls `apiListStudents(...)` → `GET /students` →
`StudentsController.list` → plugin `students.list` (SQL on
`students__student`) → the gateway trims the result to what the caller may
see (`ScopeService`).

**Common changes:**

| To do this | Touch these files |
| :--- | :--- |
| Add a field to the student record | the Part 4 recipe, with `student.ts`, `plugins/students/src/index.ts`, `StudentDetailPage.tsx` / `ScolaritePage.tsx`. **Exports:** the list endpoint returns only ~5 columns; the full row is `/students/export`. |
| Change the students list/filters | `ScolaritePage.tsx` (`StudentsTab`) |
| Change which class a student is in | `plugins/classes/src/index.ts` (`applyMembership`, the single write path). Don't write `students.class_id` directly. |
| Change the class roster modal | `ClassesPage.tsx` |
| Change the public pre-enrolment form | `PreEnrollPage.tsx`, `apps/gateway/src/students/pre-enroll.controller.ts` |
| Convert an applicant into a student | `plugins/admissions/src/index.ts` (`convertToStudent`) |

---

#### Feature: Grades (Notes)

**What it does:** Marks per student, per class/course, with a category (CC,
exam, rattrapage, project), class averages and result publication.

**Where it lives:**
- Page: `apps/web/src/pages/GradesPage.tsx` (also embedded as Evaluations → Saisie des notes)
- Gateway: `apps/gateway/src/grades/grades.controller.ts`
- Plugin: `plugins/grades/src/index.ts` (`bulkCreate`, `calculateAverages`, `publishResults`…)
- Weighting per class (`cc_weight`/`exam_weight`): `plugins/classes/src/index.ts` (`getGradingFormula`/`setGradingFormula`)
- API client: `// --- Grades`
- Contracts: `packages/contracts/src/grade.ts`
- Prisma models: `GradesGrade`, `GradesPublication`
- Tests: `grades.e2e.ts`

**How it works:**
Entering marks calls `apiBulkCreateGrades` → `POST /grades/bulk` → plugin
`grades.bulkCreate`. Averages use the class weighting, falling back to the
programme's `grade_formula`. **Careful:** the grades plugin returns
snake_case fields (`class_id`, `student_id`).

**Common changes:**

| To do this | Touch these files |
| :--- | :--- |
| Change how averages are computed | `plugins/grades/src/index.ts` (`calculateAverages`) |
| Change the marks-entry grid | `GradesPage.tsx` |
| Add a grade category | `packages/contracts/src/grade.ts` + the plugin + `GradesPage.tsx` |

---

#### Feature: Evaluations

**What it does:** One control panel over the grading lifecycle: marks entry,
formulas, averages/ranking, annual PV, retakes, publication, transcripts and
certificates. Teachers see only the entry and averages tabs.

**Where it lives:**
- Page: `apps/web/src/pages/EvaluationsPage.tsx`. Tabs: entry, formulas, averages, pv, retakes, publication, documents. It embeds `GradesPage`, `DeliberationPage` and `TranscriptsPage`.
- Route gate: `EvaluationsAccess` in `apps/web/src/App.tsx`
- Backend: no plugin of its own; it uses grades, deliberation and transcripts (see those blocks)

**Common changes:**

| To do this | Touch these files |
| :--- | :--- |
| Add/remove a tab or change what a Teacher sees | `EvaluationsPage.tsx` |
| Change a tab's actual behaviour | the embedded page (`GradesPage`, `DeliberationPage`, `TranscriptsPage`) or the tab component inside `EvaluationsPage.tsx` |

---

#### Feature: Deliberation (Délibération, jury)

**What it does:** Computes each student's result for a class (category
averages × formula, rattrapage replaces the exam when better), assigns
decisions/mentions, saves PV snapshots, lists module debts, prints the
jury documents.

**Where it lives:**
- Page: `apps/web/src/pages/DeliberationPage.tsx` (also Evaluations → PV annuels)
- Gateway: `apps/gateway/src/deliberation/deliberation.controller.ts`
- Plugin: `plugins/deliberation/src/index.ts` (`compute`, `save`, `validatePV`, `moduleDebts`)
- PDFs (PV, émargement, lauréats, rattrapage): `apps/gateway/src/documents/pdf.service.ts`, served by `documents.controller.ts` at `GET /documents/pdf/:kind`
- API client: `// --- Deliberation (jury)`
- Contracts: `packages/contracts/src/deliberation.ts`
- Prisma model: `DeliberationDeliberation`
- Tests: `deliberation.e2e.ts`; Playwright `deliberation.spec.ts`

**How it works:**
`apiComputeDeliberation(classId)` → `POST /deliberation/compute` → plugin
`deliberation.compute` asks `grades` and `classes` over the bus, applies the
formula and returns decisions. Saving writes a snapshot row.

**Common changes:**

| To do this | Touch these files |
| :--- | :--- |
| Change decision thresholds or mentions | `plugins/deliberation/src/index.ts` |
| Change a printed PV layout | `apps/gateway/src/documents/pdf.service.ts` |

---

#### Feature: Transcripts (Relevés de notes)

**What it does:** Generates and stores a student's transcript and prints it.

**Where it lives:**
- Page: `apps/web/src/pages/TranscriptsPage.tsx` (also Evaluations → Relevés & attestations)
- Gateway: `apps/gateway/src/transcripts/transcripts.controller.ts`
- Plugin: `plugins/transcripts/src/index.ts` (`generate`, `list`, `getById`)
- PDF: `pdf.service.ts` (kind `transcript`)
- API client: `// --- Transcripts`
- Contracts: `packages/contracts/src/transcript.ts`
- Prisma model: `TranscriptsTranscript`
- Tests: `transcripts.e2e.ts`; Playwright `transcripts.spec.ts`

**Common changes:**

| To do this | Touch these files |
| :--- | :--- |
| Change what goes into a transcript | `plugins/transcripts/src/index.ts` |
| Change the printed layout | `apps/gateway/src/documents/pdf.service.ts` |

---

#### Feature: Attendance (Assiduité)

**What it does:** Class sessions and who was present/absent, absence
history, statistics.

**Where it lives:**
- Page: `apps/web/src/pages/AttendancePage.tsx`; staff absence log also in Pédagogiques → Absences
- Gateway: `apps/gateway/src/attendance/attendance.controller.ts`
- Plugin: `plugins/attendance/src/index.ts` (`createSession`, `markAttendance`, `getHistory`, `getStats`)
- API client: `// --- Attendance`
- Contracts: `packages/contracts/src/attendance.ts`
- Prisma models: `AttendanceSession`, `AttendanceRecord`
- Tests: `attendance.e2e.ts`; Playwright `attendance-register.spec.ts`

**How it works:**
Taking the register calls `apiMarkAttendance(sessionId, presentIds)` →
`POST /attendance/sessions/:id/mark` → plugin writes one record per student
and the session's present/absent counts.

**Common changes:**

| To do this | Touch these files |
| :--- | :--- |
| Change the register UI | `AttendancePage.tsx` |
| Change absence statistics | `plugins/attendance/src/index.ts` (`getStats`, `getHistory`) |

Teacher attendance (not students) is a different feature: Planning → Séances enseignants.

---

#### Feature: Exams

**What it does:** Exam schedule, rooms and invigilators, deterministic seating
plans, exam absences, convocations.

**Where it lives:**
- Page: `apps/web/src/pages/ExamsPage.tsx`. `StaffExams` is embedded in Pédagogiques → Examens/DS; Admins are redirected there. Teacher/student/parent use `/dashboard/exams`.
- Convocations widget: `ExamConvocations` in `DashboardPage.tsx`
- Gateway: `apps/gateway/src/exams/exams.controller.ts`
- Plugin: `plugins/exams/src/index.ts` (`generateSeating`, `assignRooms`, `assignInvigilators`, `markAbsence`)
- API client: `// --- Exams`
- Contracts: `packages/contracts/src/exam.ts`
- Prisma models: `ExamsExam`, `ExamsSeating`, `ExamsAbsence`
- Tests: `exams.e2e.ts`, `exam-seating.e2e.ts`; Playwright `exams-browser.spec.ts`

**Common changes:**

| To do this | Touch these files |
| :--- | :--- |
| Change seating rules | `plugins/exams/src/index.ts` (`generateSeating`) |
| Change the staff exam screen | `ExamsPage.tsx` (`StaffExams`) |
| Change the émargement sheet | `apps/gateway/src/documents/pdf.service.ts` |

---

#### Feature: Stages / Internships

**What it does:** Internships with supervisors, reports and evaluation (/20),
plus companies, offers and applications, internship paperwork with
signatures, and a dashboard.

**Where it lives:**
- Pages: `apps/web/src/pages/StagesPage.tsx` (staff; tabs: internships, documents, encadrement, offers, dashboard), `InternshipsPage.tsx` (teacher/student/parent list; `InternshipsList` is reused by Stages). The route picks one by role (`InternshipsRoute` in `App.tsx`).
- Gateway: `apps/gateway/src/internships/internships.controller.ts`
- Plugin: `plugins/internships/src/index.ts` (internships, companies, offers, applications, documents)
- API client: `// --- Internships`, `// --- Stages: companies / offers / applications / dashboard`
- Contracts: `packages/contracts/src/internship.ts`
- Prisma models: `InternshipsInternship`, `InternshipsDocument`, `InternshipsCompany`, `InternshipsOffer`, `InternshipsApplication`
- Tests: `internships.e2e.ts`; Playwright `internships.spec.ts`

**Common changes:**

| To do this | Touch these files |
| :--- | :--- |
| Change a Stages tab | `StagesPage.tsx` |
| Change the evaluation/validation rules | `plugins/internships/src/index.ts` (`evaluate`, `validateSupervisors`) |

---

#### Feature: Planning (Séances, Timetable, Rooms, Calendar, Academic years)

**What it does:** The weekly class schedule (séances), the older timetable
grid, rooms and equipment, the university calendar, daily planning, teacher
session clocking, academic years.

**Where it lives:**
- Umbrella page (staff): `apps/web/src/pages/PlanningPage.tsx`. Tabs: seances, daily, rooms, calendar, sessions, evaluation, supervision.
- Séances (default tab): `apps/web/src/pages/planning/SeancesTab.tsx`, `SeanceCard.tsx`, `SeanceFormModal.tsx`, `constants.ts`; pickers in `components/EntityPicker.tsx`
- Embedded pages: `DailyPlanningPage.tsx`, `RoomsPage.tsx`, `CalendarPage.tsx` (which also holds the **Academic Years** management tab), `TeacherSessionsPage.tsx`
- Timetable grid (drag and drop, still used by teacher/student/parent as "My Schedule"): `TimetablePage.tsx`, `hooks/useTimetableHistory.ts`, `utils/timetableConflicts.ts`
- Header year selector: `apps/web/src/academic-year.tsx`
- Gateway: `apps/gateway/src/planning/planning.controller.ts` (séances), `scheduling/scheduling.controllers.ts` (rooms, calendar, academic years, timetable), `teacher-sessions/teacher-sessions.controller.ts`
- Plugins: `plugins/planning` (séances, conflicts, week expansion), `plugins/scheduling` (rooms, years, events, timetable slots, `dailyPlanning`, `getActiveYear`), `plugins/teacher-sessions`
- API client: `// --- Scheduling: …` sections, `// --- Daily planning`, `/* === Planning (séances) === */`, `// --- Teacher sessions`
- Contracts: `planning.ts`, `scheduling.ts`, `teacher-session.ts`, `day-of-week.ts`
- Prisma models: `PlanningSeance`, `PlanningSeanceException`, `SchedulingRoom`, `SchedulingAcademicYear`, `SchedulingCalendarEvent`, `SchedulingTimetableSlot`, `TeacherSessionsSession`, `TeacherSessionsAttendance`
- Tests: `planning.e2e.ts`, `scheduling.e2e.ts`, `timetable.e2e.ts`, `daily-planning.e2e.ts`, `teacher-sessions.e2e.ts`, `academic-year.e2e.ts`; Playwright `timetable-builder`, `rooms`, `calendar`, `daily-planning`, `teacher-sessions`

**How it works:**
A séance is a **recurring weekly template**. `weekPlanning` expands templates
onto one real week, then applies holidays and per-date cancellations. Saving
a clashing séance returns 409 with the clashing séances, and the modal offers
"Enregistrer quand même". **Day numbers differ:** séances use 1 = Monday,
timetable slots use 0 = Monday.

**Common changes:**

| To do this | Touch these files |
| :--- | :--- |
| Change conflict rules | `plugins/planning/src/index.ts` (`findConflicts`) |
| Change the séance form | `apps/web/src/pages/planning/SeanceFormModal.tsx` |
| Add a room attribute | the Part 4 recipe on `plugins/scheduling` + `RoomsPage.tsx` |
| Change academic years management | `CalendarPage.tsx` (Years tab), `plugins/scheduling/src/index.ts` |

---

#### Feature: Finances (Payments, Fees, Invoices, Scholarships, Teacher pay, Caisse)

**What it does:** Student charges and the money actually received
(receipts), fee templates, installment plans, multi-line invoices,
scholarships, teacher payroll, expenses and the cash register, reports.

**Where it lives:**
- Umbrella page (staff): `apps/web/src/pages/FinancesPage.tsx`. Tabs: dashboard, fees, payments, installments, invoices, documents, scholarships, payroll, expenses, register, reports.
- Embedded pages: `PaymentsPage.tsx` (also the student/parent "My Payments"), `TeacherPaymentsPage.tsx`, `dashboard/caisse/ExpensesPage.tsx`, `dashboard/caisse/RegisterPage.tsx`, `dashboard/caisse/InstallmentsPage.tsx`
- Gateway: `apps/gateway/src/payments/payments.controller.ts`, `teacher-payments/`, `cash/`
- Plugins: `plugins/payments` (charges, receipts, invoices, fee templates, scholarships), `plugins/teacher-payments` (payroll, rates, deductions), `plugins/cash` (expenses, transactions, installment plans)
- Receipts/invoices as PDF or from the school's Word template: `apps/gateway/src/documents/pdf.service.ts`, `template-renderer.service.ts`
- API client: `// --- Payments`, `// --- Fee templates`, `// --- Receipts`, `// --- Invoices`, `// --- Cash (Caisse)`, `// --- Teacher Payments`
- Contracts: `payment.ts`, `teacher-payment.ts`, `cash.ts`
- Prisma models: `PaymentsPayment`, `PaymentsReceipt`, `PaymentsInvoice`, `PaymentsInvoiceItem`, `PaymentsFeeTemplate`, `PaymentsScholarship`, `TeacherPaymentsPayment`, `TeacherPaymentsRate`, `TeacherPaymentsFeeConfiguration`, `CashExpense`, `CashTransaction`, `CashInstallmentPlan`, `CashInstallment`
- Tests: `payments.e2e.ts`, `finances.e2e.ts`, `teacher-payments.e2e.ts`; Playwright `payments.spec.ts`, `finances-template-picker.spec.ts`

**How it works:**
A **charge** (`payments__payment`) is what is owed. A **receipt**
(`payments__receipt`) is money received. A charge's status is **derived**
from its receipts; never set it by hand once receipts exist.

**Common changes:**

| To do this | Touch these files |
| :--- | :--- |
| Change the "Record payment" modal | `PaymentsPage.tsx` |
| Change balance / outstanding maths | `plugins/payments/src/index.ts` (`getBalance`, `getSummary`, `syncChargeStatus`) |
| Change payslip gross/deductions/net | `plugins/teacher-payments/src/index.ts`, `pdf.service.ts` (payslip) |
| Add an expense category | `packages/contracts/src/cash.ts` (`EXPENSE_CATEGORIES`) |
| Change a finance report | `FinancesPage.tsx` (reports tab), `plugins/payments/src/index.ts` (`getReport`) |

---

#### Feature: Communication (Messages, Documents, E-Learning, Notifications, Contacts, Feedback)

**Messages (internal mail)**
- Page `MessagesPage.tsx`; unread badge in `components/NotificationsMenu.tsx`
- Gateway `apps/gateway/src/messages/` (`messages.controller.ts`, `audience.service.ts` for "send to a group")
- Plugin `plugins/messages`; contracts `message.ts`; model `MessagesMessage`; tests `messages.e2e.ts`
- API client `// --- Messages`

**Documents (document types, requests workflow, school Word templates, student files)**
- Page `DocumentsPage.tsx`
- Gateway `apps/gateway/src/documents/documents.controller.ts` (also every PDF at `GET /documents/pdf/:kind`), `pdf.service.ts` (built-in PDFs, pdfkit), `template-renderer.service.ts` (fills the school's .docx and converts to PDF)
- Plugin `plugins/documents`; contracts `document.ts`
- Models `DocumentsDocumentType`, `DocumentsDocumentRequest`, `DocumentsStudentDocument`
- Tests `documents.e2e.ts`; Playwright `documents.spec.ts`
- API client `// --- Documents`, `// --- Student file storage`

**E-Learning (course files)**
- Page `ElearningPage.tsx`; the same component is used as a course's "Fichiers" tab: `components/CourseFilesTab.tsx`, `FileUploadModal.tsx`, `FileList.tsx`
- Gateway `apps/gateway/src/materials/`; plugin `plugins/materials`; contracts `material.ts`; model `MaterialsMaterial`
- Tests `materials.e2e.ts`

**Notifications and announcements**
- Pages `NotificationsPage.tsx`; bell `components/NotificationBell.tsx`
- Gateway `apps/gateway/src/notifications/`; plugin `plugins/notifications`; contracts `notification.ts`
- Automatic emails on events: `NotificationsService` in `apps/core/src/mail/mail.service.ts`

**Contacts (inbox of the school's public contact form)**
- No dashboard page (removed, feedback #783); the form and API remain: gateway `apps/gateway/src/contact/`; plugin `plugins/contact`; model `ContactInquiry`; tests `contact.e2e.ts`
- The platform's own marketing leads are different: `apps/gateway/src/leads/`, control-plane table `leads`

**Feedback ("Report a problem" → AI Fixer)**
- Widget `components/FeedbackWidget.tsx`; admin page `FeedbackAdminPage.tsx`
- Gateway `apps/gateway/src/feedback/`; plugin `plugins/feedback`; contracts `feedback.ts`
- Watcher `automation/src/feedback-watcher.js`; scripts `scripts/load-next-feedback.sh`, `update-feedback.sh`, `list-feedback.mjs`
- Tests `ai-fixer.e2e.ts`; Playwright `feedback-widget.spec.ts`

**Réclamations (complaints)**
- Staff: Pédagogiques → Réclamations; `apps/gateway/src/complaints/`; `plugins/complaints`; tests `complaints.e2e.ts`
- The teacher page `/dashboard/complaints` (`TeacherComplaintsPage.tsx`) was deleted (feedback #445).

| To do this | Touch these files |
| :--- | :--- |
| Change a built-in PDF (receipt, certificate, payslip…) | `apps/gateway/src/documents/pdf.service.ts` |
| Make a school's Word template fill a new token | `template-renderer.service.ts` + the token builders in `documents.controller.ts` (keep the `*_AUTO_TOKENS` lists in step) |
| Add an automatic email on an event | `apps/core/src/mail/mail.service.ts` (`NotificationsService`) |
| Change who a message can be sent to | `apps/gateway/src/messages/audience.service.ts` |

---

#### Feature: Insights (Analytics, ISO 21001, Competencies, Search, AI assistant)

- **Analytics:** there is no Analytics page any more. The charts are the "Analyses" section of the Admin dashboard (see Dashboard).
- **ISO 21001 & Competencies:** pages `IsoPage.tsx`, `CompetenciesPage.tsx`; gateway `apps/gateway/src/iso/iso.controllers.ts`; one plugin for both, `plugins/iso-competency` (`req*`, `audit*`, `comp*`, `assess`); contracts `iso.ts`; models `IsoCompetency*`; tests `iso-competency.e2e.ts`; Playwright `iso-competency.spec.ts`; API client `// --- ISO 21001 & Competency`
- **Global search (header):** `components/GlobalSearch.tsx`; `apps/gateway/src/search/`; `plugins/search`; tests `search.e2e.ts`
- **AI assistant (floating button):** `components/AiAssistant.tsx`; `apps/gateway/src/ai/`; `plugins/ai-assistant` (asks core's AI service, `apps/core/src/ai`, Claude by default); tests `ai-assistant.e2e.ts`, `ai-provider.e2e.ts`

| To do this | Touch these files |
| :--- | :--- |
| Change ISO requirement/audit fields | the Part 4 recipe on `plugins/iso-competency` + `IsoPage.tsx` |
| Change what global search searches | `plugins/search/src/index.ts` |
| Change the assistant's prompt/model | `plugins/ai-assistant/src/index.ts` |

---

#### Feature: Administration (Users & Roles, Settings, Import, Audit, Subscription)

**What it does:** Everything an Admin uses to run the school account.

**Where it lives:**
- Umbrella page: `apps/web/src/pages/AdministrationPage.tsx`. Tabs (`?tab=`): database, users, archive, backups, migration. **Users & Roles is the `users` tab** (`?view=roles` for Rôles). They have no page or sidebar entry of their own; `/dashboard/users` and `/dashboard/roles` redirect there.
- Users: `UsersPage.tsx` (embedded), user detail `UserProfilePage.tsx`; gateway `apps/gateway/src/users/users.controller.ts`
- Roles and the permission matrix: `RolesPage.tsx` (embedded); gateway `apps/gateway/src/roles/roles.controller.ts`; defaults `packages/contracts/src/role.ts`
- Users and roles are **control-plane** data, not a plugin: `apps/core/src/control-plane/control-plane.repo.ts` (SQL) and `control-plane.rpc.ts` (operations), called from the gateway through `apps/gateway/src/core-client.service.ts`
- Settings (logo, colours, theme): `SettingsPage.tsx`; gateway `apps/gateway/src/branding/`, `theme/`; web `apps/web/src/branding.tsx`, `theme.ts`, `logoTheme.ts`; theme catalogue `packages/contracts/src/theme.ts`
- Import (CSV/XLSX): `ImportPage.tsx` (also the Migration tab); gateway `apps/gateway/src/import/import.controller.ts`
- Audit & error logs: `AuditLogsPage.tsx`; gateway `apps/gateway/src/audit/` (`audit.interceptor.ts` records every successful change); plugin `plugins/audit`
- Subscription (plan, usage, change requests): `SubscriptionPage.tsx`; gateway `apps/gateway/src/subscription/`; plans `packages/contracts/src/subscription.ts`; frontend gate `apps/web/src/subscription.tsx`
- Schema tables: `prisma/control/schema.prisma` → `User`, `UserTenant`, `Role`, `Tenant`, `SubscriptionRequest`
- Tests: `rbac.e2e.ts`, `rbac-complete.e2e.ts`, `memberships.e2e.ts`, `subscription.e2e.ts`, `entitlements.e2e.ts`, `tenant-branding.e2e.ts`, `tenant-themes.e2e.ts`, `import.e2e.ts`, `audit.e2e.ts`; Playwright `admin-users`, `roles`, `settings-branding-theme`, `subscription`, `import`, `audit`

**How it works:**
The Utilisateurs view calls `apiListUsers()` → `GET /users` →
`UsersController` → `CoreClient` → core RPC → `ControlPlaneRepo` (SQL on
`control_plane.users` joined with `user_tenants`).

**Common changes:**

| To do this | Touch these files |
| :--- | :--- |
| Change the users table | `UsersPage.tsx` |
| Change the permission matrix UI | `RolesPage.tsx` (`RoleModal`) |
| Add a feature to the matrix | `packages/contracts/src/subscription.ts`; mirror it in `apps/web/src/api.ts` (`MANAGEABLE_FEATURES`) |
| Change what a new school's roles get by default | `packages/contracts/src/role.ts`. **Existing** schools need a control-plane migration too (defaults only apply to new schools). |
| Change what a plan includes | `packages/contracts/src/subscription.ts` (`FEATURES_MAP`, `TIER_LIMITS`) |
| Add an Administration tab | `AdministrationPage.tsx` (`TABS`) + the `tabs` map on its entry in `AppShell.tsx` |

---

#### Also worth knowing

| Area | Where |
| :--- | :--- |
| Sign-in, MFA, SSO, password reset, sessions | `apps/web/src/pages/LoginPage.tsx`, `ForgotPasswordPage.tsx`, `ResetPasswordPage.tsx`, `auth.tsx`; gateway `apps/gateway/src/auth/` (`auth.controller.ts`, `sso.controller.ts`, `mfa.service.ts`, `session.service.ts`) |
| Registration (new school) | `apps/web/src/pages/RegisterPage.tsx`, `registration-options.ts`; `apps/core/src/control-plane/` + `ProvisioningService` |
| School switcher (one account, several schools) | `apps/web/src/school-switcher.tsx`, `components/CreateSchoolModal.tsx` |
| Public marketing site | `apps/web/src/pages/public/`, `pages/LandingPage.tsx`, `marketing/`, `components/marketing/`; French copy `apps/web/src/i18n/marketing-fr.ts` |
| Dashboard translations (FR) | `apps/web/src/i18n.tsx` (`FR` map); runtime machine translation `autotranslate.ts` |
| Super Admin backoffice | `apps/admin/src/` (pages in `apps/admin/src/pages/`); gateway `apps/gateway/src/admin/`, `cms/`, `leads/` |
| Tenant from subdomain / `X-Tenant-Code` | `apps/gateway/src/tenancy/tenant-resolver.service.ts`, `middleware/subdomain.tenant.resolver.ts` |
| Rate limits, security headers, CSRF | `apps/gateway/src/middleware/` |
| Background jobs | `apps/core/src/queues/index.ts`, `apps/core/src/workers/` |

---

## Part 4 — "If I want to…"

| If I want to… | Start here |
| :--- | :--- |
| Add a page to the sidebar | `apps/web/src/shell/AppShell.tsx` (`sections`) + a `<Route>` in `apps/web/src/App.tsx`. If it's a shared module with role-based labels, also `apps/web/src/utils/moduleLabels.ts`. **Check first** whether an existing umbrella page (Scolarité, Planning, Finances, Administration…) should get a tab instead. |
| Add a tab to an umbrella page | that page's `TABS` array + render block; add its key to the `tabs` map of its `AppShell.tsx` entry so the breadcrumb names it |
| Add a backend endpoint | handler in `plugins/<feature>/src/index.ts` (`reg.onRequest('op', 1, …)` **and** add `{ operation: 'op', version: 1 }` to the manifest's `rpc` list) → method in `apps/gateway/src/<feature>/<feature>.controller.ts` → `apiXxx()` in `apps/web/src/api.ts` |
| Add a database column to a school table | **both**: the plugin manifest's `migrations: [...]` in `plugins/<feature>/src/index.ts` (new `{ id, up }`, idempotent SQL) **and** `prisma/tenant/schema.prisma` + a new folder in `prisma/tenant/migrations/`. Recipe: `prisma/README.md`. |
| Add a column to a platform table (users, tenants…) | `prisma/control/schema.prisma` + `prisma/control/migrations/`, and `apps/core/src/migrations/control-plane.migrations.ts` |
| Add or change a validation rule | `packages/contracts/src/<feature>.ts` (zod schema) |
| Add a permission / gate a feature | key in `packages/contracts/src/subscription.ts`; default grants in `packages/contracts/src/role.ts`; `@Feature('key')` on the controller; mirror in `apps/web/src/api.ts` (`MANAGEABLE_FEATURES`) |
| Limit a route to Admin/Manager | `@Roles('Admin', 'Manager')` on the controller method (`apps/gateway/src/auth/roles.decorator.ts`); on the web side `AdminOnly`/`StaffOnly` in `App.tsx`, `useStaffWrite` in `apps/web/src/hooks/useStaffWrite.ts` |
| Add a document template (school's .docx) | upload in Documents; filling logic in `apps/gateway/src/documents/template-renderer.service.ts` + tokens in `documents.controller.ts`; tokenizing iTeam files: `scripts/tokenize-iteam-templates.mjs` |
| Add a built-in PDF | `apps/gateway/src/documents/pdf.service.ts` + a `kind` in `documents.controller.ts` (and in `PDF_KIND_FEATURE` if it needs a plan feature) |
| Add an email type | `apps/core/src/mail/mail.service.ts` (`MailService.send`, `NotificationsService` for event-driven emails) |
| Change colours / theme | `apps/web/src/theme.ts` (runtime palette), `apps/web/src/index.css` (default CSS variables), `apps/web/tailwind.config.js`, curated themes in `packages/contracts/src/theme.ts`; the Admin UI is `SettingsPage.tsx` |
| Add a French translation | dashboard: `apps/web/src/i18n.tsx` (`FR`); public site: `apps/web/src/i18n/marketing-fr.ts` |
| Add a new plugin | copy a small plugin folder (e.g. `plugins/complaints`: `package.json`, `tsconfig.json`, `src/index.ts`) → add the path alias in `tsconfig.base.json` → import it and add it to `LOADED_PLUGINS` in **both** `apps/server/src/dev.ts` and `apps/server/src/main.ts` → a controller in `apps/gateway/src/<name>/` registered in `apps/gateway/src/gateway.module.ts` → run `npm run boundaries` |
| Add a backend test | new `apps/server/src/<name>.e2e.ts` + an `e2e:<name>` script in `package.json` |
| Add a browser test | `apps/web/tests/e2e/<name>.spec.ts` (helpers in `apps/web/tests/utils/ui.ts`; docs `apps/web/tests/README.md`) |
| Change the deploy | `./deploy.sh` (prod process config lives outside the repo: `/root/eduscola2-prod.config.cjs`) |
| Restrict what a teacher/student/parent sees in a list | `apps/gateway/src/scope/scope.service.ts` + the `filter…`/`assert…` call in that controller |

---

## Part 5 — Where the configs live

| Config | Path | Note |
| :--- | :--- | :--- |
| Environment (dev) | `.env` | gitignored; template `.env.example` |
| Environment (prod) | `/root/eduscola2-prod.config.cjs` (outside the repo) | `.env.production` exists but is **stale**; the live prod values are in the pm2 file |
| Web dev overrides | `apps/web/.env.development.local` | `VITE_GATEWAY_URL` for the dev SPA |
| Test stack env | `.env.test` | used by the Playwright suite |
| Prisma (school template) | `prisma/tenant/schema.prisma` | |
| Prisma (control plane) | `prisma/control/schema.prisma` | |
| TypeScript | `tsconfig.base.json` (backend + plugin path aliases), `apps/web/tsconfig.json`, `apps/admin/tsconfig.json` | |
| Boundaries rules | `.dependency-cruiser.cjs` | |
| Tailwind | `apps/web/tailwind.config.js` | `.js`, not `.ts` |
| Vite | `apps/web/vite.config.ts`, `apps/admin/vite.config.ts` | |
| Playwright | `playwright.config.ts` (repo root) | |
| Package scripts | `package.json` (root; workspaces `packages/*`, `apps/*`, `plugins/*`) | |
| New-school defaults | `config/tenant-defaults.yml`, `config/tenant-overrides.yml` | |
| Nginx | `/etc/nginx/sites-available/` on the server | `deploy/nginx.conf` is for the unused Docker setup |
| PM2 | `ecosystem.config.js` (dev workers only), `/root/eduscola2-prod.config.cjs` (prod), `automation/ecosystem.config.cjs`, `automation/dev-editor.ecosystem.config.cjs` | the dev server itself is `pm2 start npm -- run dev:server` |
| Monitoring | `deploy/monitoring/` | opt-in |
