# EduScola — Enterprise Production Readiness Audit — Executive Report

**Date:** 2026-12-13 · **Scope:** `eduscola2` source tree (`/root/eduscola/eduscola2`)
**Auditor stance:** Principal Architect / Security Auditor / DevSecOps / QA. Evidence comes from reading the actual execution paths and deployment configuration. **No production infrastructure or database was accessed; no application code was modified.**

---

## 1. Repository map (verified)

| Layer | Location | Role |
|---|---|---|
| Contracts / Bus | `packages/contracts`, `packages/bus` | Zod schemas/types + in-house event bus (memory/NATS). Leaves; imported by everyone. |
| Platform core | `apps/core/src` | DB pool + schema routing, tenancy/provisioning, plugin runtime, control-plane repo/RPC, cache, queues/workers, mail, push, migrations. No HTTP. |
| Core host + suites | `apps/server/src` | `main.ts` (core only) and `dev.ts` (combined gateway+core; **the prod entrypoint**), ~93 `*.e2e.ts`. |
| HTTP gateway | `apps/gateway/src` | NestJS front door, DB-free over the bus. Auth/guards/controllers for every resource. |
| Tenant SPA | `apps/web` | React 18 + Vite + Tailwind; hand-written fetch layer; no React Query/shadcn. |
| Backoffice SPA | `apps/admin` | Super-admin panel (separate Vite app). |
| Plugins | `plugins/*` (36) | Business modules with own `namespace__*` tables; talk only over the bus. |
| Data | `prisma/control`, `prisma/tenant` | Schema source of truth + migrations; runtime raw parameterised SQL. |
| Ops | `deploy.sh`, `scripts/*`, `ecosystem.config.js`, `/root/eduscola2-prod.config.cjs`, `.github/workflows/*` | PM2/nginx deploy, backups, CI. |

**Verified architecture notes:** gateway↔core are separated over a bus (`EVENT_TRANSPORT=memory` in prod, single process); tenancy is Postgres schema-per-tenant (`t_<tenant>`), optional per-year schemas; authorization is tier (`FEATURES_MAP`) + role view/write grants + row-level `ScopeService`. JWT is HS256, Argon2id passwords, TOTP MFA, optional field encryption. MinIO storage exists; "background jobs" infrastructure exists but is unused; there is **no** refresh-token rotation.

## 2. Headline result

The platform's **data-isolation engineering is strong**: schema routing is pinned and verified, tenant context is asserted, SQL is parameterised, and row-level scoping is fail-closed. However, it is **not enterprise-production-ready today** because of one critical authentication bypass and a cluster of high-severity operational/security gaps around token lifecycle, file safety, PII protection, deployment safety, and untested code paths.

**Overall readiness: ~5.1 / 10 — NOT certified for enterprise production.** One Critical and seven High findings must be closed first.

### Must-fix before any real-school go-live (P0)
1. **SEC-01 (Critical):** MFA challenge token accepted as a full session → second-factor bypass and account takeover.
2. **SEC-02/SEC-03:** no refresh rotation + in-memory revocation (restart revalidates tokens).
3. **SEC-04:** antivirus off in prod and applied to only two upload paths.
4. **SEC-05:** student/tenant PII plaintext at rest.
5. **OPS-01:** deploy migrates + restarts with no mandatory backup/rollback.
6. **DATA-01:** runtime control migrations not reaching prod / no Prisma twins.
7. **DEP-01:** `xlsx` unmaintained with known advisories, parsing untrusted imports.

## 3. Dimension scores (see `QUALITY_SCORECARD.md` for rationale)

| # | Dimension | Score |
|---|---|---|
| 1 | Security | 4.0 |
| 2 | Data integrity | 6.0 |
| 3 | Multi-tenancy | 7.0 |
| 4 | Functionality | 6.0 |
| 5 | Reliability | 5.0 |
| 6 | Performance | 5.0 |
| 7 | UX / Accessibility | 6.0 (WCAG **NOT VERIFIED**) |
| 8 | Maintainability | 6.0 |
| 9 | DevOps | 5.0 |
| 10 | Compliance | 4.0 |

A 10 requires verified implementation **and** passing acceptance tests **and** no unresolved Critical/High. Several dimensions are capped by the same P0 issues.

## 4. What is done well (evidence in `FINDINGS.md` "Verified strengths")

- Pinned/verified `search_path`, tenant-context assertion, `search_path`/schema-qualification rejection → hard cross-tenant isolation.
- Consistent parameterised SQL; fail-closed row-level scoping (class vs student authority, money exclusion, 404-not-403).
- Strong auth primitives (Argon2id, algorithm pinning, anti-enumeration, hashed reset tokens, impersonation restrictions, Super Admin MFA gate).
- Comprehensive backend e2e corpus (93 suites) and enforced dependency boundaries.
- Transactional financial/academic writes; tenant soft-delete + daily purge; deploy preflight + health checks.

## 5. Method & limitations

- **Executed:** static tracing of auth/guards/scoping, DB routing, uploads, storage, workers, audit, migrations, deploy/CI config; targeted `grep` audits for SQL interpolation, guards, secrets, queues, and PII encryption.
- **Not executed:** the running stack, the e2e/Playwright suites, `npm audit`, live DB inspection, load tests, WCAG tooling. Reasons: no running services/DB in scope, explicit prohibition on accessing production, and the project's rule against running Playwright in the verify loop.
- Findings labelled **Potential risk** (DATA-01, PERF-01, TEN-01, SEC-09) are code/config-verified but their production manifestation was not observed.
- No secret values were read or printed; only key names/presence were checked.

## 6. Deliverables index

`FINDINGS.md` (register) · `SECURITY.md` · `DATA_AND_TENANCY.md` · `FUNCTIONAL_AUDIT.md` · `ARCHITECTURE_AND_PERFORMANCE.md` · `DEVOPS_AND_RELIABILITY.md` · `COMPLIANCE.md` · `TESTING_GAPS.md` · `QUALITY_SCORECARD.md` · `REMEDIATION_ROADMAP.md`.
