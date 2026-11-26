# Internships plugin

Internships, offers and applications, plus the v2 lifecycle (`internship-workflow.ts`) and the five-phase **PFE workflow** (`internship-pfe.ts`). Nothing here is tied to one school: every institution-specific value is configuration. See [settings.md](settings.md).

| File | What |
|---|---|
| `src/index.ts` | Manifest (migrations 0001–0014, `stages.*` permissions, UI contribution with `can`), v2 handlers |
| `src/permissions.ts` | Role → permission mapping per school (`stages.grants.*`, migration 0014) |
| `src/pfe.ts` | PFE handlers (`pfe.*` RPC operations), migration 0012 |
| `src/services/workflow.ts` | v2 requirements engine (pure) |
| `src/services/pfe-rules.ts` | PFE hard rules (pure), unit-tested in `pfe-rules.test.ts` |
| `src/services/progress.ts` | Progress, working days, journal lock, evaluation-sheet window (pure), unit-tested in `progress.test.ts` |
| `apps/core/src/jobs/internship-reminders.job.ts` | The daily journal reminder (one bus request per tenant with the module) |
| `apps/gateway/src/internships/file-links.ts` | Signed, short-lived download links |
| `apps/gateway/src/internships/upload-guard.ts` | Bearer-only uploads, per-user rate limit, optional antivirus |
| `apps/server/src/fixtures/internships-demo-seed.ts` | TEST-ONLY demo seed (iTeam-like school on a throwaway tenant) |
| `apps/gateway/src/internships/internships-pfe.controller.ts` | HTTP routes and WHO may call each one |
| `apps/gateway/src/internships/stages-policy.service.ts` | `StagesPolicy` (the caller's permissions, matrix, UI filter) + `@StagesCan` guard |
| `apps/gateway/src/internships/stages-capacity.ts` | Pure permission + relation decision, unit-tested in `stages-policy.test.ts` |
| `apps/web/src/components/internships/stages-access.tsx` | SPA: `StagesAccessProvider`, `useStagesAccess`, `<Can do on>` |
| `apps/gateway/src/internships/internships-pfe.service.ts` | Company-supervisor accounts, e-mails, letter and PV PDFs |

## Enabling the PFE workflow for a new tenant

1. **Plugin.** The tenant needs the `internships` entitlement (tier) and the plugin enabled. Every tenant provisioned by the platform has both; a school can switch it off/on in the backoffice marketplace (`PluginRuntime.enableForTenant/disableForTenant`). Switched off, every route answers 404 and the menu entry disappears. Enabling runs the plugin migrations and seeds the built-in document types (idempotent, `ON CONFLICT DO NOTHING`); `npm run prisma:migrate` brings existing tenants up to date.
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
- `npm run e2e:internships-pfe`: the five phases end to end, every role, the refusals, the concurrent quota race, the audit trail, versions, signed links, upload limits.
- `npm run e2e:internships-pfe-tenants`: two throwaway tenants (A = the demo seed: 1 admin, 3 teachers, 5 students at different steps, 1 company supervisor; B = another school): no cross-tenant read / write / attachment / download / notification, per-school settings, quotas and templates, the job per tenant, a module switched off answers 404.
- `npm run e2e:internships-workflow`, `e2e:internships`, `e2e:table-placement`, `e2e:year-split`, `e2e:scoping`: must stay green.

## API contract: PFE routes (all under `/internships`, JSON)

Who may call each route is enforced by the gateway. The rules themselves are enforced by the plugin. Who = a `stages.*` permission plus a relation to the file (see `settings.md` §5); the role names below are the installation defaults. Errors: 400 for a broken rule (the message names it), 403 for a missing permission, 404 for an internship the caller cannot see, 409 for a conflict (quota reached, already decided or requested).

| Method + path | Who | Body → response |
|---|---|---|
| `GET ui` | any | → `{ permissions, spaces, widgets }` — the role spaces of the manifest (`ui.spaces`) the caller holds, each with its menu filtered on `can`; the jury space only for a teacher who sits on a jury |
| `GET permissions` / `PUT permissions/:roleId` | `stages.config.manage` | `{ permissions: StagesPermission[] }` → `{ roles }` / `{ role }` |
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
| `POST :id/supervision-requests` | student `{ teacherId }` / teacher `{}` / staff `{ teacherId }` | → `{ request }` (`initiator` recorded). On a supervised stage it is a CHANGE proposal; validating it moves the previous supervision to `replaced` |
| `GET supervision-requests?status&internshipId` | staff, teacher (own), student (own stage) | → `{ requests }` |
| `POST supervision-requests/:rid/decide` | staff holding `stages.encadrement.validate` only — a teacher never decides, not even a proposal naming them (403) | `{ decision, reason? }`. The quota is enforced here, in a transaction → 409 when full; validation assigns the supervisor |
| `POST supervision-requests/:rid/withdraw` | initiator, staff | |
| `PUT teachers/:teacherId/quota` | Admin | `{ maxStudents: number\|null }` (null = default) |
| `GET :id/milestones`, `POST`, `PATCH /:mid`, `DELETE /:mid` | student (before start), supervisor, staff | `{ title, weight, dueDate? }` |
| `POST :id/journal`, `PATCH :id/journal/:entryId` | owner | `{ entryDate, tasks, difficulties?, skills, workMode: on_site\|remote, hours?, milestoneIds[] }`. One entry per day |
| `PATCH :id/logbook/:entryId/review` | supervisor, staff (+ company if `journal.companyMayValidate`) | v2 route |
| `GET :id/progress` | as `:id/pfe` | → `{ progress: { pct, series, milestones } }` |
| `POST :id/company-authorization` | company supervisor, staff | `{ authorized, reason? }` (a reason is needed to withdraw) |
| `PUT :id/report` | owner, staff | v2 route; refused until the company authorization |
| `GET :id/defenses` · `POST :id/defenses` | as `:id/pfe` · owner | mid-term request; refused unless progress ≥ threshold (and the company authorization when required) |
| `POST :id/defenses/final` | staff | `{ scheduledAt, location? }` |
| `POST defenses/:did/decide\|schedule\|held\|withdraw` | staff (withdraw: owner too) | |
| `GET jury` | teacher | → `{ internships }` on whose jury they sit |
| `GET :id/pv` · `PUT :id/pv/jury` | as `:id/pfe` · staff | `{ members: [{ teacherId, role }] }` |
| `PUT :id/pv/my-row` | jury member | `{ grade, comment? }`. Own line only; the teacher id comes from the session |
| `POST :id/pv/lock` | Admin, Manager | final grade = mean; runs the v2 evaluation → `evaluated` |
| `GET :id/pv.pdf` | as `:id/pv` (a draft: staff and jury only) | stored locked PDF once locked, otherwise a draft |
| `POST :id/pv/reopen` | Admin, Manager | `{ reason }` (≥ 5 chars). Back to open, every line to draft, old PDF kept; audited |
| `PUT :id/pv/my-row` | jury member | `{ scores: { <criterion>: n }, comment?, submit }` (or `{ grade }` for a one-criterion grid). Draft until `submit`, then frozen |
| `POST :id/milestones/:mid/validate` | company supervisor, staff (+ academic if `tasks.academicMayValidate`) | `{ validated, reason? }` (a reason to withdraw) |
| `GET :id/journal` | as `:id/pfe` | entries with `editable`, comments |
| `PATCH :id/journal/:entryId` | owner | unless validated or locked by the administration (feedback #668) |
| `POST :id/journal/:entryId/lock` · `/unlock` | staff (`stages.documents.validate`) | `{ reason }` (≥ 5 chars), audited |
| `POST :id/journal/:entryId/comments` | academic supervisor, company supervisor, staff | `{ body }` (author role from the session) |
| `POST journal/reminders/run` | Admin, Manager | run today's reminders for this school (the core job does it hourly) |
| `POST :id/assignment-letter/regenerate` | staff | `{ reason }`: a new version (old kept) |
| `POST documents/:docId/link`, `POST :id/report/link`, `POST :id/assignment-letter/link` | whoever may read the file | → `{ url, expiresAt }`: a signed link valid `INTERNSHIP_FILE_LINK_TTL_SECONDS` (300 s) |
| `GET files/:token` | public (the token) | the file; refused on another school's host |
| `GET companies/suggest?q=` | any internships role | this school's company names (directory + past stages) |
| `POST :id/defenses/final` | staff | `{ scheduledAt, location?, jury: [{ teacherId, role }] }` (≥ `pv.minJurors`, or a jury already on the PV) |
| `POST defenses/:did/decide` | staff | accept `{ decision: validated, scheduledAt, location?, jury }` or reject `{ decision: rejected, reason }` |
