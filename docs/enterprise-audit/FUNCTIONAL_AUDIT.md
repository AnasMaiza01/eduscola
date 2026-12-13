# Functional Audit — EduScola

Cross-references `FINDINGS.md`. Goal: is the system **functionally correct and complete enough for a school to operate**, judged from the source and suite inventory (no runtime execution).

## 1. Module inventory (36 plugins) and functional state

| Domain | Module(s) | State (source-verified) | Notes |
|---|---|---|---|
| Identity & access | core users, users plugin, roles | ✅ Mature | Registration/parent onboarding/role grants/password reset/impersonation; MFA present but bypassable (SEC-01). |
| Tenancy & billing | core tenancy, subscriptions, admin | ✅ Mature | Plans, feature gates, plan requests, branding, provisioning + purge. |
| Students & families | students, parents, enrolments | ✅ Core flow | CRUD, pre-enrolment, sibling/parent links, importers. PII plaintext (SEC-05). |
| Classes & scheduling | classes, courses, timetable | ✅ Core flow | One membership write path; per-year schema aware. |
| Grades & evaluation | grades, deliberation, transcripts | ✅ Core flow | Bulk grades, deliberation, transcript/PDF generation. Thin e2e (FUNC-01). |
| Attendance | attendance | ✅ Core flow | Daily/period attendance, scoping. |
| Finances | payments, fees | ✅ Core flow | Atomic payment creation, receipts, expense coupling, double-debit guards. |
| Documents | documents, templates | ✅ Core flow | `{token}` placeholders, docxtemplater + LibreOffice, hard-400 on template failure. |
| Internships | internships (rebuilt), health-internships | ✅ Substantial | Types, path grid, company directory, public single-use supervisor links, health placement quotas. |
| Communication | messages, notifications, announcements, push | ✅ Core flow | In-app + email + optional web push. |
| Materials & exams | materials, exams | ⚠️ Thin coverage | Materials has **0** dedicated e2e; exams **1**. Functional correctness `NOT VERIFIED` beyond route presence. |
| Planning | planning | ⚠️ Thin | 1 suite; feature surface unverified. |
| AI assistant | core AI + MCP | ✅ Good | Prepare/approve loop, screen tools, returns shaping; e2e in CI. |
| Audit | audit plugin | ⚠️ Partial | Success-only, no diffs (REL-02). |
| Site/analytics | site events, CMS, feedback | ✅ Core flow | Retention job unscheduled (COMP-01). |
| Super admin | admin SPA + `/admin/*` | ✅ Good | SuperAdminGuard + capability profiles + mandatory MFA gate. |

## 2. Features that exist but are effectively dormant (verified)

- **BullMQ queues/workers:** four queues + four workers with retries/backoff, but **zero producers** (`grep` for `.add(` across core/plugins/gateway). PDF/email/import/reports run synchronously. This is dead infrastructure and a latency/reliability risk (REL-01), not a missing feature — but it signals incomplete wiring.
- **Field encryption:** implemented but applied to a minority of PII (SEC-05).
- **CSRF / CSP / email-verification / mandatory-MFA toggles:** implemented but off in production (SEC-06/07/08).

## 3. Functional correctness risks (from source)

- **Error→HTTP mapping by message regex** (MAINT-01): a domain change can flip a route's status code silently. E.g. a "must be …" message becoming a 400 where the client expected 409. API contract is fragile but not broken today.
- **Synchronous heavy work** (REL-01): large transcript/PDF generation and bulk imports block the request; under load they time out with no retry, and partial work is not resumable.
- **Thin test coverage** on materials/exams/planning/transcripts means functional regressions there would ship undetected (FUNC-01, TEST-01).

## 4. Data flows reviewed

- **Enrolment → class → grades → deliberation → transcript** is coherent: single membership write path, grades inside `ctx.tx`, deliberation reads via scope, transcript PDF via document pipeline. No contradictory writers found.
- **Payments → receipts/expenses:** cash path guards double-debit and couples expense/transaction in one `ctx.tx`. Consistent.
- **Internships** enforce status transitions and actor authority in the controller from `ScopeService` kinds; the company supervisor is a hashed single-use public link (no account). Consistent with the spec.
- **Health internships** take-a-place is one transaction that creates the `accepted` placement and decrements quota; give-back allowed before start. Consistent.

## 5. NOT VERIFIED (cannot be asserted from source)

- Exact behaviour of material/exam/planning modules (routes exist; no dedicated suites read in depth).
- End-to-end UX flows (login, enrolment, grading, payment, report card) — not executed.
- Locale/i18n rendering correctness at runtime (`i18n:check` not run here; static config suggests the gate exists).
- PDF/document rendering fidelity (LibreOffice/Chromium present; not exercised).

## 6. Functional verdict

Core school operations (identity, enrolment, classes, grades, attendance, payments, documents, internships, messaging) are **implemented and internally coherent**. Peripherals (materials, exams, planning) are **present but thinly verified**. The dominant functional risk is not broken features but **unverified ones** plus synchronous heavy work and regex-based error mapping.

**Functionality score: 6.0/10** — broad and coherent, but verification depth and dormant background infrastructure cap it.
