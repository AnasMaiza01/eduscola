# Testing Gaps & QA Assessment — EduScola

Cross-references `FINDINGS.md`. No suites were executed; the assessment is from the suite corpus, CI config, and code paths.

## 1. Test corpus inventory (source-verified)

- **~93 backend e2e suites** in `apps/server/src/*.e2e.ts` — a genuinely broad corpus covering auth, RBAC, tenancy, subscriptions, transcripts, deliberation, payments, documents, internships, health-internships, data scoping, year-schemas, table-placement, memberships, assistant/MCP, PWA, and more.
- **Frontend:** `apps/web/tests` (Playwright UI + component/route/static checks) exists but is not in CI; run out-of-band with its own stack/DB.
- **Gates that exist as commands:** `build` (typecheck incl. `noUnusedLocals`), `boundaries`, `i18n:check`, `test:i18n`, `web:typecheck`, `admin:typecheck`, `test:ui:typecheck`, `test:deploy-preflight`, `prisma:drift`, per-suite `e2e:*`.
- **No unit-test framework** (Vitest/Jest) configured — verification is e2e-heavy.

## 2. Coverage map by module (mention-specific suites)

| Module | Suites (approx.) | Verdict |
|---|---|---|
| Auth / RBAC / tenancy / subscriptions | many | Strong |
| Grades / transcripts / deliberation | 2 / 1 / 2 | Moderate |
| Payments | several | Good |
| Documents | several | Good |
| Internships / health-internships | several | Good |
| Students / parents / enrolments | several | Good |
| Materials | **0** | **Gap** |
| Exams | 1 | **Gap** |
| Planning | 1 | **Gap** |
| Messaging/push | 1 + PWA | Moderate |
| AI assistant/MCP | present, in CI | Good |
| Audit | none dedicated | Gap |

## 3. Critical test gaps (ranked)

1. **TEST-01 — No MFA test at all.** The MFA-bypass (SEC-01) is untested. This is the highest-value missing test: assert the challenge token cannot hit `/auth/me`, `/auth/mfa/setup`, or any data route.
2. **OPS-03 — CI runs only ~6/93 suites.** Transcripts, payments, documents, internships, health-internships, scoping, year-schemas, table-placement, memberships, etc. never gate merges. Regressions ship.
3. **FUNC-01 — Materials/exams/planning near-zero coverage.** Functional correctness unproven; no CI signal.
4. **REL-02 — No audit-fidelity test** (before/after, failure events, transactionality).
5. **DATA-01 — No migration-twin/drift test in CI.** A test diffing runtime IDs vs Prisma twins would catch the divergence class.
6. **No restore/DR test** for backups (OPS-04).
7. **No load/performance tests** to validate PERF-01/REL-01 assumptions.
8. **No accessibility test** (axe) — WCAG `NOT VERIFIED`.
9. **No dependency/SAST/secret scanning** in CI (DEP-01, MAINT-02).

## 4. Why gaps persist (structural)

- The project explicitly keeps Playwright out of the verify loop and runs backend `e2e:*` instead — sound for speed, but CI was never expanded to run the full backend matrix.
- e2e-only strategy means no fast unit safety net for pure logic (payload re-marshalling, error mapping, cipher, scope math) — MAINT-01 and bus field-drop risks are untested at unit level.
- CI config predates many suites; there is no matrix/sharding.

## 5. Recommended test strategy

1. **P0:** Add the MFA-token-rejection e2e (SEC-01) to CI.
2. **P0:** Expand CI to the full backend e2e matrix (shard by prefix; reuse sessions to respect the 5-login/15-min limiter).
3. **P1:** Add contract/unit tests for (a) bus re-marshalling field coverage, (b) error-code→HTTP mapping, (c) field cipher + blind index, (d) scope-resolution math.
4. **P1:** Add a migration-twin check (runtime IDs ⇄ Prisma twins) and run `prisma:drift` in CI.
5. **P2:** Cover materials/exams/planning with at least smoke + one mutation suite each.
6. **P2:** Add `npm audit --audit-level=high`, a secret scanner, and SAST to CI; add axe to the UI suite.
7. **P2:** Add a staging restore drill and a k6/artillery smoke load test for teacher/parent dashboards.

## 6. Testing verdict

A strong e2e foundation with a **dangerous CI gate gap** and **no unit layer**. The most security-sensitive defect in the platform is unverified by any test. **Testing maturity: 5/10** (broad suites, weak enforcement/coverage breadth).
