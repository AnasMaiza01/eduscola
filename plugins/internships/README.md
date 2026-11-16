# Internships plugin

Internships, offers and applications, plus the v2 lifecycle (`internship-workflow.ts`) and the five-phase **PFE workflow** (`internship-pfe.ts`). Nothing here is tied to one school: every institution-specific value is configuration. See [settings.md](settings.md).

| File | What |
|---|---|
| `src/index.ts` | Manifest (migrations 0001–0012), v2 handlers |
| `src/pfe.ts` | PFE handlers (`pfe.*` RPC operations), migration 0012 |
| `src/services/workflow.ts` | v2 requirements engine (pure) |
| `src/services/pfe-rules.ts` | PFE hard rules (pure), unit-tested in `pfe-rules.test.ts` |
| `apps/gateway/src/internships/internships-pfe.controller.ts` | HTTP routes and WHO may call each one |
| `apps/gateway/src/internships/internships-pfe.service.ts` | Company-supervisor accounts, e-mails, letter and PV PDFs |

## Enabling the PFE workflow for a new tenant

1. **Plugin.** The tenant needs the `internships` entitlement (tier) and the plugin enabled. Every tenant provisioned by the platform has both. Migrations run when the plugin is enabled, and `npm run prisma:migrate` brings existing tenants up to date.
2. **Type.**
   - A *new* tenant's seeded `pfe` type already has `pfeWorkflow` set, with the usual documents.
   - For an existing tenant, or another kind of stage: *Stages → Internship types* → edit or create the type, tick **PFE workflow**, and list the **required documents** (phase 1) and **completion documents** (e.g. the signed evaluation sheet). `minMonths`/`maxMonths` are optional.
3. **Settings.** *Stages → PFE settings*: period bounds, mid-term threshold, default quota, the phases and matching flows to use, and the e-mail language. Add the school's own document types there if needed.
4. **Quotas.** *Stages → Supervision*: override the default for individual teachers if needed.
5. **E-mail.** Mail goes through core's `MailService` (Brevo / SMTP; log-only when neither is configured). Templates are overridden in `settings.mail.templates` (settings.md §1).
6. **PDF layout (optional).** Upload a school template for `internship-lettre-affectation` / `internship-pv-jury` in the Documents module.

**The company supervisor's account:**
- It is created when staff **approve** the request, with role `Company supervisor`. That role is created on demand and restricted to the `internships` module.
- A new account gets a single-use set-password link; no password is ever mailed.
- An e-mail already known at another school is *enrolled* here and never given a password, because password-setting stays with the home school.

## Gates

- `npm run test:internships-rules`: unit tests of the hard rules.
- `npm run e2e:internships-pfe`: the five phases end to end, every role, the refusals, the concurrent quota race, the audit trail, tenant isolation.
- `npm run e2e:internships-workflow`, `e2e:internships`, `e2e:table-placement`, `e2e:year-split`, `e2e:scoping`: must stay green.

## API contract: PFE routes (all under `/internships`, JSON)

Who may call each route is enforced by the gateway. The rules themselves are enforced by the plugin. Errors: 400 for a broken rule (the message names it), 403 for a wrong role, 404 for an internship the caller cannot see, 409 for a conflict (quota reached, already decided or requested).

| Method + path | Who | Body → response |
|---|---|---|
| `GET settings` / `PUT settings` | Admin, Manager / Admin | partial `InternshipSettings` → `{ settings }` |
| `GET document-types` | any | → `{ documentTypes }` (scoped roles see active types only) |
| `POST document-types`, `PATCH /:code`, `DELETE /:code` | Admin | `{ code, label, labelEn?, formats, maxMb?, phase?, isActive? }` |
| `GET :id/pfe` | anyone who can see the stage, or its jury | → `{ pfe: PfeOverview }` (phase, documents, progress, mid-term gate, requests, defenses, PV) |
| `POST :id/documents` | staff, owner | v2 upload. Size and formats are per document type; a student's upload starts `pending` |
| `POST :id/documents/:docId/review` | staff | `{ decision: validated\|rejected, reason? }` → `{ letterDocumentId }` |
| `GET :id/assignment-letter` | anyone who can see the stage | PDF (issued once, then immutable) |
| `PUT :id/pfe-form` | owner (draft/rejected), staff | `{ company, subject, startDate, endDate, companySupervisor: { firstName, lastName, email, phone, position } }`. Any `speciality` sent is ignored |
| `POST :id/transition {status:"approved"}` | staff | v2 route; the response carries `companyAccount: { created, linked, emailed }` |
| `GET supervision/teachers` | staff (loads), student (`remaining` only) | → `{ teachers }` |
| `GET supervision/unassigned` | teacher | → `{ internships }` (minimal fields) |
| `POST :id/supervision-requests` | student `{ teacherId }` / teacher `{}` | → `{ request }` (`initiator` recorded) |
| `GET supervision-requests?status&internshipId` | staff, teacher (own), student (own stage) | → `{ requests }` |
| `POST supervision-requests/:rid/decide` | staff | `{ decision, reason? }`. The quota is enforced here, in a transaction → 409 when full |
| `POST supervision-requests/:rid/withdraw` | initiator, staff | |
| `PUT teachers/:teacherId/quota` | Admin | `{ maxStudents: number\|null }` (null = default) |
| `GET :id/milestones`, `POST`, `PATCH /:mid`, `DELETE /:mid` | student (before start), supervisor, staff | `{ title, weight, dueDate? }` |
| `POST :id/journal`, `PATCH :id/journal/:entryId` | owner | `{ entryDate, tasks, difficulties?, skills, workMode: on_site\|remote, hours?, milestoneIds[] }`. One entry per day |
| `PATCH :id/logbook/:entryId/review` | supervisor, staff (+ company if `journal.companyMayValidate`) | v2 route |
| `GET :id/progress` | as `:id/pfe` | → `{ progress: { pct, series, milestones } }` |
| `POST :id/company-authorization` | company supervisor, staff | `{ authorized, reason? }` (a reason is needed to withdraw) |
| `PUT :id/report` | owner, staff | v2 route; refused until the company authorization |
| `GET :id/defenses` · `POST :id/defenses` | as `:id/pfe` · owner | mid-term request; refused unless progress > threshold **and** company authorization |
| `POST :id/defenses/final` | staff | `{ scheduledAt, location? }` |
| `POST defenses/:did/decide\|schedule\|held\|withdraw` | staff (withdraw: owner too) | |
| `GET jury` | teacher | → `{ internships }` on whose jury they sit |
| `GET :id/pv` · `PUT :id/pv/jury` | as `:id/pfe` · staff | `{ members: [{ teacherId, role }] }` |
| `PUT :id/pv/my-row` | jury member | `{ grade, comment? }`. Own line only; the teacher id comes from the session |
| `POST :id/pv/lock` | Admin, Manager | final grade = mean; runs the v2 evaluation → `evaluated` |
| `GET :id/pv.pdf` | as `:id/pv` | stored locked PDF once locked, otherwise a draft |
