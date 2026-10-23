# Academic-year scoping audit

Date: 2026-10-22 · **Follow-up: the schema-per-year design that answers most of this is in `docs/architecture/year-schemas.md` (built, not yet activated).** · Scope: contracts, plugins, gateway, `apps/web`, and the live `iteam_university` data on prod (read-only) · No code was changed.

Why: the school keeps hitting "logical" problems that all trace back to the year (feedback #563 "class list shows last year's classes", #564/#566 lists resetting, #562 duplicates). This audit answers *how the year is separated today*, where it is inconsistent, and what that costs on real data.

## 1. Verdict

The year is **a column on most entities, not a rule of the system**. Each plugin, each gateway route and each page decides on its own whether to filter by year, what to do with undated rows, and which year to use on create. Nothing enforces consistency, so every new page or picker can (and several do) diverge. On top of that, the prod data for the active year is partly meaningless (class assignment), which turns the inconsistency into visible bugs.

## 2. Data model — what carries a year

| Entity | Year stored as | Undated rows when a year is requested | List with NO year | Create with no year |
|---|---|---|---|---|
| Students | one **row per student per year** (`academic_year_id`, linked by `person_id`) | hidden (strict `=`) | **all years** (2,047 rows) | active year |
| Classes (real, `classes__class`) | `academic_year_id` | **shown** (`NULL OR =`) | all | selected / active |
| Cohorts (`classes__cohort`) | `academic_year_id` | hidden | all (189 incl. 84 deleted) | – |
| Programmes | `academic_year_id`, optional | **hidden** | all (21) | active year |
| Modules | `academic_year_id` + `academic_year_ids[]`, tri-state | **shown** (`NULL` = permanent) | all | active year |
| Courses | `academic_year_id`, tri-state | **shown** | all (954) | active year |
| Teachers | **membership table** `teacher_year` | not a member = hidden | all (239) | active year |
| Exams, grades, attendance, payments, teacher-payments, scheduling, planning séances | `academic_year_id` | hidden (strict `=`) | all | active year |
| Deliberation, transcripts, documents, parents, internships, cash, complaints, messages, notifications | **no year column** — year is implied through the class/student they point at | – | – | – |

Prod snapshot (iteam_university): years 2024/25 (id 6), **2025/26 (id 7, active)**, 2026/27 (id 8, empty).

## 3. Findings (ranked)

### F1 — Student pickers without a year list every person once per year  · High
`GET /students` with no year returns **2,047 rows for 1,476 distinct people; 543 people appear twice** (their 2024/25 and 2025/26 rows). Pickers that call `apiListStudents()` with no year therefore show duplicates and let the user pick the wrong year's row (wrong payments / transcript / attestation):
`EvaluationsPage.tsx:408` (Relevés & attestations), `FinancesPage.tsx:559,1233`, `TranscriptsPage.tsx:56`, `CompetenciesPage.tsx:196`, `ParentsPage.tsx:79,257`, `ParentDetailPage.tsx:73`, `DocumentsPage.tsx:385`, `caisse/InstallmentsPage.tsx:297`, `DashboardPage.tsx:765` (recent students).
(Checked and fine: `StudentsPage`, `ExamsPage`, `CoursesPage`, `ModulesPage`, `ScolaritePage` pass the year — multi-line calls.)

### F2 — Class assignment of the active year is mostly junk data  · High
Of 1,150 students of 2025/26: **1,104 sit in 6 live cohorts that have no year**, of which two buckets hold 1,005 (`MP BD 2ème année` 543, `MP GP 1ère année 2024-2025` 462) regardless of programme — e.g. 528 *ING TC 1ère année* students are in a cohort named after another programme. Only **13** are in cohorts dated 2025/26 and **30** in the 28 real classes. 512 people studied in both years and **none** is in the same class both years (expected, but it means class ≠ continuity).
Consequence: any list/grade sheet/PV that goes through "the student's class" is unreliable until students are re-assigned.

### F3 — Two class stores with independent id spaces  · High
`students__student.class_id` is an untyped pointer into **either** `classes__cohort` or `classes__class`; the two id spaces overlap in principle (documented in the classes plugin). Different screens read different stores: the student edit form's *Classe* field lists **cohorts** (`apiListCohorts`), the *Change class* modal lists **classes** (`apiListClasses`, which falls back to cohorts only when `classes__class` is empty — it is not, since 2026-10-14). The same student can show a different "class list" depending on the button used.

### F4 — Undated rows are treated three different ways  · High
Same question, three answers: **strict** (students, cohorts, programmes, exams, grades, attendance, payments…) hides undated rows; **`OR NULL`** (courses, modules, real classes) shows them everywhere; **membership** (teachers) hides non-members.
Live effect: `GET /programs?academicYearId=7` returns **3 of 21** programmes (17 are undated), yet most pages call `apiListPrograms()` unscoped and `ProgramsPage`/`StudentsPage.tsx:218` call it scoped — so the filière list differs page to page. `AcademicsPage`, `ScolaritePage` etc. deliberately stay unscoped (feedback #391); nothing documents *which* pages must.

### F5 — Class pickers that ignore the header year  · Medium (latent)
`DeliberationPage.tsx:214` (PV class picker), `AttendancePage.tsx:583,773`, `StudentClassAssignment.tsx:43` (all classes), `MyChildPage.tsx:25`, `StudentDetailPage.tsx:291`. Harmless on prod today because all 28 real classes are 2025/26; **the day 2026/27 classes exist, these pickers list both years and do not follow the selector**.

### F6 — Subject pickers pull the 840 historic courses  · Medium
Unscoped `apiListCourses()` returns 954 courses, **840 stamped 2024/25 from the old Audexy import with no module/programme link**. Callers without a year: `hooks/useClassSubjects.ts:33` (class subjects!), `StudentCoursesView.tsx:58`, `TeacherCoursesView.tsx:60`, `ElearningPage.tsx:77`, `CompetenciesPage.tsx:149`, `TeacherDetailPage.tsx:258`, `PedagogiquesPage.tsx:276`; modules: `useClassSubjects.ts:34`, `CoursesPage.tsx:82`, `TeacherDetailPage.tsx:259`.

### F7 — Create defaults to the *active* year, not the *selected* one  · Medium
Twelve plugins fall back to `resolveActiveYearId()` when a create omits the year. A page that forgets to send it silently writes into the active year while the user is looking at another. Which create calls omit the year was **not enumerated** (see §5).

### F8 — Entities without a year lean on the class  · Medium
Deliberation reads marks with `grades.getByClass` and **no year filter** — safe only because every class belongs to one year (true for all 28 real classes and the dated cohorts). It breaks the moment a class is reused across years, and deliberation/transcripts/documents have no year of their own to fall back on.

### F9 — Permanent modules/courses change history  · Low / design
A "permanent" module (NULL year) edited today changes past years too (documented 2026-09-22). Intentional, but there is no versioning; PVs of past years recompute with today's coefficients/ECTS.

### F10 — Selector behaviour  · Low
`academic-year.tsx`: defaults to the active year, remembered in `localStorage`, **no "all years" option**. A year switch only refetches on pages that put `academicYearId` in their effect deps — not verified page by page (§5).

### F11 — Data gaps  · Low
2 students with no year; 12 with no `person_id` (cannot be traced across years); 6 undated live cohorts; 17 undated programmes; 6 teachers not in 2025/26.

## 4. What is solid

- Backend create paths are centralised (`resolveActiveYearId` pattern) and covered by `e2e:academic-year` (53 checks).
- Séance conflicts are correctly scoped per year; teacher-per-year membership is explicit; statistics has a previous-year comparison.
- ~45 web files already read `useAcademicYear()` and pass it to the class/teacher/exam/grade/payment lists.

## 5. Not audited (limits)

- Create/update call sites that omit `academicYearId` (F7) and effect-dependency correctness on year switch (F10).
- Attendance and planning list endpoints (my probe URLs 404'd, so no live numbers), statistics/analytics, the admin SPA, scripts.
- The web scan is grep-based; multi-line calls were hand-checked only for the ones listed in F1.

## 6. Suggested order (if you want to act)

1. **Fix the data (F2/F3):** dry-run script moving 2025/26 students from the import buckets to real classes by programme; decide cohorts vs classes as the single store.
2. **Student pickers (F1):** one shared `StudentPicker` default = selected year, dedupe by `person_id` when no year.
3. **One rule for undated rows (F4):** pick either "permanent" (`OR NULL`) or "strict" and apply it to every list; stamp the 17 programmes accordingly.
4. **Server-side default year (F7):** read the selected year from a request header so pages cannot forget it.
5. Add a test that lists every list endpoint's behaviour for {no year, dated, undated}.
