# Remediation Roadmap — EduScola

Cross-references `FINDINGS.md`. Ordered by risk. Effort is an estimate for a competent engineer familiar with the codebase; dependencies are noted.

## P0 — Blockers (before any real-school go-live)

| Order | ID | Action | Effort | Depends on | Exit criteria |
|---|---|---|---|---|---|
| 1 | **SEC-01** | Reject `scope`-bearing tokens in `verifyToken`/guards; require current OTP before re-enrol; add MFA e2e | S (1–2 d) | — | `mfaToken` → 401 on `/auth/me`, `/auth/mfa/setup`, data routes; valid OTP login still works; test in CI |
| 2 | **SEC-02** | Short-lived access (15 min) + rotating refresh with reuse detection (or opaque server sessions) | L (1–2 wk) | SEC-03 (storage) | Rotation + reuse revocation proven by e2e |
| 3 | **SEC-03** | Redis-backed token blacklist + rate limiter (shared across instances) | M (3–5 d) | Redis infra | Two-instance test: revoked on one → rejected by other; shared counter |
| 4 | **SEC-04** | Set `UPLOAD_SCAN_COMMAND`; route **all** uploads through `scanUpload`, fail closed | M (3–5 d) | ClamAV host | EICAR rejected on every upload route; scanner-down → 503 |
| 5 | **SEC-05** | Encrypt tenant student/parent PII with field cipher + blind indexes; KMS/secret for key | L (1–2 wk) | Key management | Raw row shows `enc:v1:`; search-by-email still works |
| 6 | **OPS-01** | Mandatory encrypted pre-migrate `pg_dump` (abort on fail) + retain previous build + rollback runbook | M (2–4 d) | — | Failing migration aborts deploy pre-restart; restore verified on staging |
| 7 | **DATA-01** | One migration source; add Prisma twins for all runtime IDs; CI twin check; run `prisma:drift` in CI | M–L (1 wk) | — | CI fails if a runtime ID lacks a twin; staging `roles.permissions` matches |
| 8 | **DEP-01** | Replace/isolate `xlsx@0.18.5` (maintained SheetJS build or sandboxed parser) | S–M (2–5 d) | — | Import path uses supported lib; `npm audit` clean of xlsx advisories |

## P1 — High-value hardening (first month)

| Order | ID | Action | Effort |
|---|---|---|---|
| 9 | SEC-06 | Enable `EMAIL_VERIFICATION_ENFORCED` + `MFA_ENFORCED` (grace window) in prod, at least Admin/Manager | S |
| 10 | OPS-03 | Run full backend e2e matrix in CI (sharded), plus typecheck/boundaries/web/i18n | M |
| 11 | REL-01 | Wire BullMQ producers for imports/PDF/email/reports (`202 + jobId`), add metrics; or remove unused infra | M |
| 12 | REL-02 | Transactional audit with actor + before/after + failure/denial events; never swallow failures | M |
| 13 | SEC-07 | Enable `CSRF_ORIGIN_CHECK` + allowed origins in prod | S |
| 14 | SEC-08 | Ship the documented CSP and verify SPA under it | S–M |
| 15 | SEC-09 | Per-account progressive lockout/backoff + alerting | M |
| 16 | OPS-04 | Encrypt backups, enable off-site S3, automate restore drill | M |
| 17 | OPS-05 | Enable Prometheus/Sentry (or equivalent) + alerts (auth spikes, scanner/backup/queue/disk/DB) | M |
| 18 | OPS-02 | Remove/correct the Docker deploy workflow; single authoritative path | S |
| 19 | SEC-10 | Guard/remove the `admin`/`admin` seed in `main.ts` like `dev.ts` | S |

## P2 — Quality & scale (quarter)

| Order | ID | Action | Effort |
|---|---|---|---|
| 20 | PERF-01 | Memoise scope per request; batch roster lookups; add indexes; load test | M |
| 21 | TEN-01 | Redis tenant cache (or document single-instance constraint) | S–M |
| 22 | COMP-01 | Schedule `pruneSiteEvents` (+ other retention) daily, logged | S |
| 23 | COMP-02 | Audited per-subject DSAR export/erase workflow (bus fan-out) | L |
| 24 | MAINT-01 | Typed bus error `code` → HTTP mapping (remove regex mapping) | M |
| 25 | MAINT-02 | Add ESLint/statics + dependency/secret/container scanning to CI | M |
| 26 | FUNC-01 | Smoke + mutation suites for materials/exams/planning | M |
| 27 | TEST-01 | Contract tests for bus re-marshalling field coverage + cipher/scope math | M |

## P3 — Polish

| Order | ID | Action | Effort |
|---|---|---|---|
| 28 | UX-01 | Axe/WCAG 2.2 AA audit + fixes | M |
| 29 | SEC-11 | Remove deprecated `X-XSS-Protection` | XS |
| 30 | SEC-12 | Redact/hash attempted identifier in logs | XS |
| 31 | SEC-13 | Dedicated internal service auth (`jti`/IP-bound) instead of Admin JWT | S |
| 32 | — | Document SLOs, incident-response and DR runbooks | M |

## Sequencing rationale

- **SEC-01 first** — one-line-class fix, catastrophic impact, no test today.
- **SEC-02/03 together** — refresh rotation needs shared revocation storage; do them as one session-management project.
- **OPS-01 + DATA-01 before the next production deploy** — a bad migration without a backup is unrecoverable.
- **SEC-04/05** — file and PII exposure must be closed before real student data lands.
- **P1 config toggles** are low effort and high leverage; batch them into one deploy after P0.
- **P2/P3** raise the ceiling from "safe" to "enterprise-grade" (observability, scale, compliance evidence).

## Re-audit criteria (to exceed 7.0 overall and certify)

1. SEC-01..SEC-05 closed with passing tests; OPS-01 + DATA-01 closed with CI/staging proof.
2. Full e2e matrix green in CI + `npm audit`/secret/SAST gates.
3. Backup restore drill + rollback rehearsed; Prometheus/Sentry + alerts live.
4. WCAG 2.2 AA audit completed; compliance evidence (retention, DSAR, audit diffs) in place.
