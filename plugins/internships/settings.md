# Internships — PFE workflow settings

Every institution-specific value of the five-phase PFE workflow is configuration. There are four levels:

1. **Tenant settings**: one JSON object per tenant (`internships__settings`, key `default`), validated by `InternshipSettingsSchema` in `packages/contracts/src/internship-pfe.ts`. When it is read, the stored value is deep-merged over the defaults below. Objects merge, while arrays and scalars replace. A stored value that fails validation falls back to the defaults, so the module never breaks.
   - Read with `GET /internships/settings` (any management permission).
   - Change with `PUT /internships/settings` (`stages.config.manage`). The body is a *partial* patch; anything you leave out keeps its current value.
   - UI: *Stages → PFE settings*.
2. **Internship type**: decides *which* stages follow the workflow (*Stages → Internship types*).
3. **Document type**: one row per kind of document (*Stages → PFE settings → Document types*).
4. **Per-teacher quota override**: `PUT /internships/teachers/:teacherId/quota` (`stages.encadrement.validate`, *Stages → Supervision*).
5. **Role → permission mapping**: which `stages.*` permission each role of the school holds (*Stages → Permissions*, see §5).

## 1. Tenant settings

Only what a school **changes** is stored (`PUT` deep-merges the patch, a `null` resets a knob to the platform default). A knob the school never touched follows the platform default, so a new default reaches it.

| Key | Default | Meaning |
|---|---|---|
| `durationMonths.min` / `.max` | `4` / `6` | Allowed length, in calendar months, both ends included (a stage of N months runs from its start to start + N months − 1 day: 1 Feb → 31 May = 4 months). `min ≤ max`. Applies to every PFE-workflow stage and to a type-less one (feedback #499); a type overrides it with its own bounds. |
| `nonPfeDurationMonths.min` / `.max` | `0` / `6` | The same rule for a typed stage that does NOT follow the PFE workflow (QA L14/C5): `0` = at least one day. A type overrides it with its own bounds. The default is provisional, pending the institution's legal values (DEFERRALS.md). |
| `dates.maxPastDays` | `30` | A stage may start at most this many days before today (QA L2). Checked when a request is submitted or created by the office, and when its start date moves. |
| `dates.futureAcademicYears` | `1` | A stage may end at most at the end of the Nth academic year after the current one (QA L22): the year containing today by its dates (else the one flagged active); a year not created yet counts as the last known one + 12 months; with no year at all, today + 12 × (N + 1) months. Checked when submitted / created, and when the end date moves. The office may override either date rule, and the overlap rule, with a written reason of at least 5 characters (recorded on the file). |
| `defaultTeacherQuota` | `6` | Live stages one teacher may supervise in an academic year, unless the teacher has an exception (*Supervision* tab): every PFE dossier, plus any other stage whose supervisor came through a validated proposal (a supervisor staff set directly on a non-PFE stage does not count). `0` = nobody. |
| `midTermThresholdPct` | `60` | The follow-up (mid-term) defense opens when progress is **at least** this value (0–100). |
| `progress.tasksPct` / `.journalPct` | `50` / `50` | Progress = tasks rate × tasksPct + journal rate × journalPct; must total 100. |
| `progress.formula` | `"weighted"` | How progress is computed: `weighted` (tasks × tasksPct + journal × journalPct), `milestones_by_journal` (tasks the student linked to a validated journal entry ÷ all tasks, by weight) or `journal_ai` (same ratio, but the AI decides which tasks each validated entry covers: one Claude Haiku call when a supervisor validates an entry, metered as `internship-progress` against the school's AI budget; the entry's text is sent to the AI provider; an entry not compared yet — AI off, budget spent — counts for nothing until the next validation; adding or rewording a task resets the comparisons). |
| `phases.documentReview` | `true` | Staff validate or reject each document a student uploads (a staff upload is validated on arrival). |
| `phases.assignmentLetter` | `true` | Issue the assignment letter once every required document's current version is validated. |
| `phases.companyAccounts` | `true` | Create the professional (company) supervisor's account when a file naming their e-mail is approved — every internship type, not only PFE (feedback #520). Staff see every supervisor and their account state on Encadrement et quotas, and can create the accounts still missing for files approved earlier (`POST /internships/company-supervisors/accounts`). |
| `phases.matching` | `true` | Student↔teacher proposals. Off = staff assign the supervisor directly. On = the supervisor of a PFE stage changes **only** through a validated proposal. |
| `matching.studentToTeacher` / `.teacherToStudent` | `true` / `true` | Flow A (a student proposes a teacher — on ANY stage, PFE or not) / flow B (a teacher proposes to supervise a student without a supervisor — any stage too since feedback #618; the administration decides). |
| ~~`matching.teacherDecides`~~ | removed 2026-11-19 | A teacher proposes and follows, never accepts: only the administration (`stages.encadrement.validate`) decides a supervision. A value a school stored earlier is ignored (stripped on read). |
| `phases.journal` | `true` | Daily journal, tasks and progress. |
| `journal.workingDays` | `[1,2,3,4,5]` | ISO weekdays (1 = Monday … 7 = Sunday). One entry per working day. |
| ~~`journal.editWindowHours`~~ | removed | Since feedback #668 (2026-11-26) there is no edit window: the student may correct an entry however long after writing it, until the administration LOCKS it (reason required, audited; it can unlock it the same way). A stored value is ignored. An entry sent back for revision stays editable; a validated one is final. Late entries are unaffected: any past working day of the period can be written while the journal is open — from the start date on an approved file (`approved`, `agreement_pending`, `ready`, `in-progress`, `completed`, QA L4). |
| `journal.dailyReminder` | `true` | A notification when the last working day has no entry (core job, once per stage per day). |
| `journal.defaultDailyHours` | `8` | Hours recorded when the student gives none (feeds the v2 `min_hours` requirement). |
| `journal.companyMayValidate` | `false` | The company supervisor may also validate journal entries. |
| `tasks.academicMayValidate` | `false` | Tasks of the specifications are validated by the company supervisor (always: someone always holds the button, QA L5/C8) and staff on their behalf; also by the academic supervisor when on. Only once the stage has started (`in-progress`, `suspended`, `completed`, QA L10). |
| `companyAuthorization.requiredForMidTerm` / `.requiredForReport` | `true` / `true` | What the company's authorization gates. |
| `evaluationSheet.documentCode` / `.windowDays` | `fiche-eval-scan` / `15` | The signed evaluation sheet is accepted only from the last N days of the stage (0 = any time). |
| `phases.midTermDefense` | `true` | Offer the optional follow-up defense. It never blocks anything else. |
| `phases.pv` | `true` | Jury PV. Off = a single evaluation grade, as before. |
| `pv.minJurors` | `3` | Fewest jury members of a final defense (must cover `requiredRoles`). |
| `pv.requiredRoles` | `["president","rapporteur"]` | Roles that must be on the jury. |
| `pv.gradeMode` | `"mean"` | `mean` or `median` of the members' grades, 2 decimals. |
| `pv.grid` | one criterion `technical` /20, weight 1 | The grading grid every member fills in: `{ code, label, labelEn?, max, weight, technical }`, exactly one `technical` criterion (the technical grade on 20). A member's grade = Σ(score/max × weight) / Σweight × 20. |
| `uploads.defaultMaxMb` | `10` | Size limit for a document type without its own `maxMb`. |
| `uploads.allowedFormats` | `["pdf","jpg","png","docx"]` | Formats accepted on a PFE dossier, whatever a document type allows. Content is checked by magic bytes. |
| `letter.signatoryName` / `.signatoryTitle` | `""` | Printed on the assignment letter (empty title = "La Direction"). |
| `accountSetupLinkHours` | `72` | Lifetime of the single-use set-password link of a new company supervisor (1–336). |
| `mail.defaultLang` | `"fr"` | Language of the module's e-mails (`fr` or `en`). |
| `mail.timeZone` | `"UTC"` | IANA time zone in which e-mails print dates. |
| `mail.templates` | `{}` | Overrides per event and language. |

### E-mail templates

| Event | Sent to | When |
|---|---|---|
| `company_supervisor_account` | new company supervisor | Request approved, new account (carries `{{link}}`) |
| `company_supervisor_added` | existing account | Request approved, e-mail already known; no password is sent |
| `assignment_letter` | student | Letter issued |
| `supervision_decided` | student and teacher | Supervision request validated or rejected |
| `defense_decided` | student | Follow-up defense request accepted or rejected |
| `defense_scheduled` | student and every jury member | A defense is scheduled (date, room or link) |
| `document_reviewed` | student | A document is validated or rejected (with the reason) |
| `pv_locked` | student and every jury member | PV validated |

- **Placeholders** (`{{name}}`): `school`, `recipientName`, `studentName`, `teacherName`, `company`, `subject`, `email`, `link`, `linkHours`, `appUrl`, `decision`, `reason`, `kind`, `grade`, `date`, `location`, `documentName`. An unknown placeholder renders empty.
- **Look**: the HTML part carries the school's name and brand colour (its `primary_color`, strict `#rrggbb` only).
- **Escaping**: every value is HTML-escaped in the HTML part, so a company name or a rejection reason cannot inject markup.
- **No editor yet**: templates are changed through `PUT /internships/settings`. The screen only sets the language.

## 2. Internship type knobs (per type)

| Field | Default | Meaning |
|---|---|---|
| `pfeWorkflow` | `false` | Stages of this type follow the five-phase workflow. Adding a new kind of stage (alternance, a second PFE track…) means creating a type with this flag set: configuration, not code. |
| `minMonths` / `maxMonths` | `null` | Period bounds for this type, on ANY type (not only PFE), set in the Types screen. Each side falls back separately to `durationMonths`. |
| `requiredDocuments` | `[]` | Phase 1 documents. All must be validated before the letter is issued and before the stage can be `ready`. |
| `completionDocuments` | `[]` | Must be validated before `completed` (e.g. `fiche-eval-scan`). |
| `requiresReport`, `requiresDefense`, … | see v2 | The v2 requirement flags still apply on top. |

A **brand-new tenant** (no internship yet) gets the seeded `pfe` type set with `pfeWorkflow = true`, `requiredDocuments = [demande, convention, cahier-charges]` and `completionDocuments = [fiche-eval-scan]`. An existing school's `pfe` type is left exactly as it was configured.

Shipped document list (migration `0016`, feedback #632): « Autorisation de dépôt PFE » (the supervisors authorize filing the report for the defence), « Attestation de stage (copie conforme) », « Fiche d’évaluation entreprise », « Attestation de paiement ». The insurance certificate and the « livret de stage » are switched OFF and required by no type; an admin can switch either back on in the document configuration. Rows a school already renamed or re-enabled are left alone.

## 3. Document types

Stored in `internships__document_type`. The built-in kinds are seeded as editable rows; a school adds its own with `POST /internships/document-types`.

| Field | Meaning |
|---|---|
| `code` | Stable id (`a-z0-9-`, 2–40 characters), referenced by types. It cannot be changed. |
| `label` / `labelEn` | Display name of a school's own type. Built-ins are worded by the interface catalogue. |
| `formats` | Accepted formats: `pdf`, `png`, `jpg`, `docx`, `xlsx`. The content is checked by magic bytes, never by the file name. |
| `maxMb` | Size limit for this type (null = `uploads.defaultMaxMb`). |
| `phase` | Display grouping only. |
| `isActive` | An inactive type cannot be uploaded or referenced. A built-in type, or a type in use, can be deactivated but not deleted. |
| `generated` | `lettre-affectation`, `pv-jury`: produced by the platform once, stored locked, never uploaded. |

**Size ceiling:** uploads travel as base64 inside a JSON body. The gateway accepts up to 15 MB on `/internships` (`apps/gateway/src/main.ts`, `apps/server/src/dev.ts`), enough for a 10 MB file; the reverse proxy must allow it too (`client_max_body_size 16m`, see `deploy/nginx.conf`). Above that, the per-type `maxMb` / `uploads.defaultMaxMb` applies in the plugin.

## 4. PDF templates

- The assignment letter and the jury PV render through the Documents module's template system, kinds `internship-lettre-affectation` and `internship-pv-jury`. A school that uploads a template for either kind gets its own layout.
- Without a template, the built-in `PdfService` layout is used. The `X-Document-Source` header shows which path ran.
- Either way the PDF is stored locked with its SHA-256 and served unchanged. A **new version** is made only when one is owed: the letter after a validated required document was replaced (the letter is flagged "to regenerate", staff are notified, the new one is issued when the replacement is validated) or when staff ask for it with a reason; the PV after an explicit, audited reopening. Every earlier version is kept (`superseded_at`).

## What is deliberately NOT configurable

- **The company-supervisor role name** (`Company supervisor`). Row-level scoping keys on it, so a renamed role would escape scoping. The interface translates it for display.
- **The sub-workflow graphs** (document review, supervision request, defense, PV) and the v2 lifecycle graph.
- **The hard rules**: the period bounds, the speciality copied from the academic record, the quota enforced in a transaction when a supervision is validated, one validated supervisor per stage, the follow-up gate (progress at least the threshold, plus the authorization when required), the report gate, one journal entry per working day, and the PV rules (own line only, others hidden until you submit, validation only once everyone submitted, frozen after validation, reopening only with a reason). The *values* they use are settings; whether they apply is not.

## 5. Permissions (role → `stages.*`, per school)

The module never tests a role name. Each route needs a **permission** *and* a **relation** to the file (plus the tenant and the status rules of the plugin). The catalogue lives in `packages/contracts/src/internship-permissions.ts`.

| Permission | Relation required | Installation default |
|---|---|---|
| `stages.dossier.own` | the file's student | Student |
| `stages.journal.write` | the file's student | Student |
| `stages.encadrement.propose` | — (student: own file; teacher: themself) | Student, Teacher |
| `stages.encadrement.manage` | assigned academic supervisor | Teacher |
| `stages.autorisation.give` | academic or company supervisor of the file | Teacher, Company supervisor |
| `stages.journal.validate` | academic or company supervisor of the file | Teacher, Company supervisor |
| `stages.documents.validate` | any file the person can see | Manager |
| `stages.encadrement.validate` | any file the person can see | Manager |
| `stages.soutenance.plan` | any file the person can see | Manager |
| `stages.pv.note` | juror of that file's defense (contextual, never a global role) | Teacher |
| `stages.pv.validate` | any file the person can see | Manager |
| `stages.config.manage` | — | Admin (unrestricted roles; always kept) |
| `stages.stagiaire.view` | company supervisor named on the file | Company supervisor |

- A role with unrestricted platform permissions (Admin, or a session with no role) defaults to the **management permissions only** — it runs the module and sees the Management space, never "My internship / My supervisions / My intern" (an unrestricted role named like a seeded role, e.g. a `Student` left without presets, also keeps that role's personal defaults). The school can edit it in the matrix like any other role, except `stages.config.manage`, which an unrestricted role always keeps (no lock-out).
- The permissions decide the **spaces** each role gets (manifest `ui.spaces`). Each space is a separate interface — its own home (first menu entry), menu, routes `/dashboard/internships/<space>/<section>[/<item>]` and screens; spaces share only the shell and the components:
  - `validations` (any management permission) — validation queue, files, supervision & quotas, documents, offers, dashboard; types / configuration / permissions with `stages.config.manage`;
  - `supervision` (`stages.encadrement.manage`) — overview (quota, waiting for me), my students, students without a supervisor (`stages.encadrement.propose`);
  - `jury` (`stages.pv.note` AND sitting on at least one jury — checked by the gateway) — my defenses, the PV of each;
  - `company` (`stages.stagiaire.view`) — my interns, read-only unless the role also holds an action permission;
  - `student` (`stages.dossier.own`) — journey, file, PFE form, journal (`stages.journal.write`), all my internships, offers.
  A viewer with one space sees only it; with several they switch with the selector at the top, menus are never merged. The gateway filters spaces and menu entries (`GET /internships/ui`); every route still enforces its own permission + relation. No space (e.g. a parent) → the read-only file list. The matrix shows the spaces per role.
- A role seen for the first time gets its installation default **persisted once** (`internships__role_grant.is_default = true`), so a later change to the platform default never rewrites a school's mapping. A school's own role that already wrote `internships` gets the management permissions without `stages.config.manage`; any other new role gets none.
- API: `GET /internships/ui` (the caller's permissions and the spaces declared in the plugin manifest, filtered on `can` and relations), `GET /internships/permissions` and `PUT /internships/permissions/:roleId` (`stages.config.manage`).
- The SPA reads the same verdicts (`StagesAccessProvider`, `<Can do on>`); it never decides on its own.
