# Internships — PFE workflow settings

Every institution-specific value of the five-phase PFE workflow is configuration. There are four levels:

1. **Tenant settings**: one JSON object per tenant (`internships__settings`, key `default`), validated by `InternshipSettingsSchema` in `packages/contracts/src/internship-pfe.ts`. When it is read, the stored value is deep-merged over the defaults below. Objects merge, while arrays and scalars replace. A stored value that fails validation falls back to the defaults, so the module never breaks.
   - Read with `GET /internships/settings` (Admin or Manager).
   - Change with `PUT /internships/settings` (Admin). The body is a *partial* patch; anything you leave out keeps its current value.
   - UI: *Stages → PFE settings*.
2. **Internship type**: decides *which* stages follow the workflow (*Stages → Internship types*).
3. **Document type**: one row per kind of document (*Stages → PFE settings → Document types*).
4. **Per-teacher quota override**: `PUT /internships/teachers/:teacherId/quota` (*Stages → Supervision*).

## 1. Tenant settings

| Key | Default | Meaning |
|---|---|---|
| `durationMonths.min` | `4` | Shortest allowed PFE, in calendar months. A stage of N months runs from its start date to start + N months − 1 day, both days included (1 Feb → 31 May = 4 months). |
| `durationMonths.max` | `6` | Longest allowed PFE. Must be ≥ `min`. |
| `midTermThresholdPct` | `60` | The mid-term defense needs progress **strictly above** this value. |
| `defaultTeacherQuota` | `8` | Maximum number of live PFE dossiers one teacher may supervise in an academic year, unless that teacher has an override. `0` = nobody. |
| `phases.documentReview` | `true` | Staff validate or reject each document a student uploads. A staff upload is validated on arrival. When off, every upload counts as soon as it is filed. |
| `phases.assignmentLetter` | `true` | Issue the assignment letter (*lettre d’affectation*) once every required document is validated. |
| `phases.companyAccounts` | `true` | Create the company supervisor's account when the request is approved. |
| `phases.matching` | `true` | Student↔teacher matching. When off, staff assign the supervisor directly, as before. |
| `matching.studentToTeacher` | `true` | Flow A: a student proposes a teacher. |
| `matching.teacherToStudent` | `true` | Flow B: a teacher selects an unassigned student. |
| `phases.journal` | `true` | Daily journal, milestones and progress. |
| `journal.defaultDailyHours` | `8` | Hours recorded for a journal day when the student gives none. These hours feed the v2 `min_hours` requirement. |
| `journal.companyMayValidate` | `false` | The company supervisor may also validate journal entries. Otherwise only the academic supervisor and staff can. |
| `phases.midTermDefense` | `true` | Offer the optional mid-term defense (*SUIVI_MI_PARCOURS*). |
| `phases.pv` | `true` | Jury PV. When off, a single evaluation grade is used, as before. |
| `pv.requiredRoles` | `["president","rapporteur"]` | Roles that must be on the jury before the PV can be locked. Possible values: `president`, `rapporteur`, `member`. |
| `pv.gradeMode` | `"mean"` | How the final grade is derived: the mean of the jury's grades, 2 decimals. |
| `uploads.defaultMaxMb` | `5` | Size limit for a document type that has no `maxMb` of its own. |
| `accountSetupLinkHours` | `72` | Lifetime of the single-use set-password link mailed to a new company supervisor (1–336). |
| `mail.defaultLang` | `"fr"` | Language of the PFE e-mails (`fr` or `en`). |
| `mail.templates` | `{}` | Overrides per event and per language: `{ "<event>": { "fr": { "subject": "…", "body": "…" } } }`. Anything not overridden uses the built-in template (`DEFAULT_INTERNSHIP_MAIL_TEMPLATES`). |

### E-mail templates

| Event | Sent to | When |
|---|---|---|
| `company_supervisor_account` | new company supervisor | Request approved, new account (carries `{{link}}`) |
| `company_supervisor_added` | existing account | Request approved, e-mail already known; no password is sent |
| `assignment_letter` | student | Letter issued |
| `supervision_decided` | student and teacher | Supervision request validated or rejected |
| `defense_decided` | student | Mid-term request accepted or rejected |
| `pv_locked` | student and every jury member | PV locked |

- **Placeholders** (`{{name}}`): `school`, `recipientName`, `studentName`, `teacherName`, `company`, `subject`, `email`, `link`, `linkHours`, `appUrl`, `decision`, `reason`, `kind`, `grade`. An unknown placeholder renders empty.
- **Escaping**: every value is HTML-escaped in the HTML part, so a company name or a rejection reason cannot inject markup.
- **No editor yet**: templates are changed through `PUT /internships/settings`. The screen only sets the language.

## 2. Internship type knobs (per type)

| Field | Default | Meaning |
|---|---|---|
| `pfeWorkflow` | `false` | Stages of this type follow the five-phase workflow. Adding a new kind of stage (alternance, a second PFE track…) means creating a type with this flag set: configuration, not code. |
| `minMonths` / `maxMonths` | `null` | Period bounds for this type. Each side falls back separately to `durationMonths`. |
| `requiredDocuments` | `[]` | Phase 1 documents. All must be validated before the letter is issued and before the stage can be `ready`. |
| `completionDocuments` | `[]` | Must be validated before `completed` (e.g. `fiche-eval-scan`). |
| `requiresReport`, `requiresDefense`, … | see v2 | The v2 requirement flags still apply on top. |

A **brand-new tenant** (no internship yet) gets the seeded `pfe` type set with `pfeWorkflow = true`, `requiredDocuments = [demande, convention, attestation-assurance, cahier-charges]` and `completionDocuments = [fiche-eval-scan]`. An existing school's `pfe` type is left exactly as it was configured.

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

**Effective size ceiling:** uploads travel as base64 inside a JSON body, and the gateway's body limit is 5 MB (`apps/gateway/src/main.ts`). A file above about 3.7 MB is therefore refused before any `maxMb` applies.

## 4. PDF templates

- The assignment letter and the jury PV render through the Documents module's template system, kinds `internship-lettre-affectation` and `internship-pv-jury`. A school that uploads a template for either kind gets its own layout.
- Without a template, the built-in `PdfService` layout is used. The `X-Document-Source` header shows which path ran.
- Either way the PDF is rendered **once**: when the last required document is validated (letter) or when the PV is locked (PV). It is stored locked with its SHA-256 and served unchanged afterwards.

## What is deliberately NOT configurable

- **The company-supervisor role name** (`Company supervisor`). Row-level scoping keys on it, so a renamed role would escape scoping. The interface translates it for display.
- **The sub-workflow graphs** (document review, supervision request, defense, PV) and the v2 lifecycle graph.
- **The hard rules**: the period bounds, the speciality copied from the academic record, the quota enforced in a transaction when a supervision is validated, the mid-term gate (progress > threshold **and** company authorization), the final-report gate (company authorization), and the PV rules (own line only, frozen after the lock). The *values* they use are settings; whether they apply is not.
