# Quality Scorecard — EduScola

Scoring rule: **0–10**, evidence-based. **10** is reserved for: verified implementation **and** passing acceptance tests **and** no open Critical/High in that dimension. **NOT VERIFIED** areas cap the relevant score. Scores are not rounded up to look better.

| # | Dimension | Score | Why (one-line) |
|---|---|---|---|
| 1 | **Security** | **4.0** | Critical MFA bypass (SEC-01) + no refresh rotation + in-memory revocation + AV off + plaintext PII. Strong primitives, but P0s dominate. |
| 2 | **Data integrity** | **6.0** | Transactional grades/payments, good constraints, delayed audited purge; but migration divergence (DATA-01) and plaintext PII drag it down. |
| 3 | **Multi-tenancy** | **7.0** | Pinned/verified `search_path`, tenant-context assertion, fail-closed scoping, subdomain binding, per-year model. Deducted for single-process cache and unproven route-level IDOR exhaustively. |
| 4 | **Functionality** | **6.0** | Core school flows coherent; peripherals (materials/exams/planning) thinly verified; synchronous heavy work; regex error mapping. |
| 5 | **Reliability** | **5.0** | Unused queues + synchronous heavy work, best-effort audit, in-memory session state; good health checks but no HA/DR drill. |
| 6 | **Performance** | **5.0** | Per-request scope N+1 over bus (PERF-01), no Redis/query cache, base64 uploads; good lazy frontend splitting. |
| 7 | **UX / Accessibility** | **6.0** | Solid patterns (alt, aria, keyboard modals, lazy bundles, i18n typing); **WCAG 2.2 AA NOT VERIFIED** (no axe run) caps it. |
| 8 | **Maintainability** | **6.0** | Clean layering + boundaries + typed contracts; but two migration systems, regex error mapping, no ESLint/statics, unused infra. |
| 9 | **DevOps** | **5.0** | Preflight + health checks + enforced boundaries; but no pre-migrate backup/rollback, thin CI, competing broken deploy workflow, minimal observability. |
| 10 | **Compliance** | **4.0** | Consent + encryption primitives + isolation; but no DSAR per-subject, retention unenforced, audit lacks diffs, unencrypted backups, off toggles. |

**Overall readiness: ≈ 5.1 / 10 — NOT enterprise-production-ready.**

## Score rationale notes

- **Security 4.0 (not lower):** the underlying primitives (Argon2id, HS256 pinning, anti-enumeration, hashed reset tokens, impersonation limits, Super Admin MFA gate, field cipher) are above average; the score reflects one catastrophic bypass plus several config/process gaps, not a wholesale weak design.
- **Data 6.0 / Tenancy 7.0 (highest):** isolation and transactional writes are the system's genuine strengths; deduct only for PII and migration divergence.
- **Reliability/Performance/DevOps 5.0:** each has real gaps that would surface under load or incident, tempered by solid deploy preflight and health checks.
- **Compliance 4.0:** missing per-subject privacy rights tooling and retention enforcement are structural, not cosmetic.
- **UX 6.0 is provisional:** without a WCAG run, 6.0 is a "looks disciplined, unproven" score; it could rise to 7 with an axe-clean run or fall if issues are found.

## What moves each score up

| Dimension | To +1 point, close/verify |
|---|---|
| Security | SEC-01, SEC-02/03, SEC-04, SEC-05; enable SEC-06/07/08 |
| Data integrity | DATA-01 (single migration source + CI twin check); SEC-05 |
| Multi-tenancy | Per-route scoped IDOR matrix; Redis-backed cache (TEN-01) |
| Functionality | Materials/exams/planning suites; wire queues (REL-01) |
| Reliability | Queue offload, shared session state, DR drill |
| Performance | PERF-01 scope memoisation/batching; load test |
| UX | Axe/WCAG 2.2 AA audit; fix findings |
| Maintainability | ESLint/statics, typed bus error codes (MAINT-01), remove dead infra |
| DevOps | OPS-01 backup/rollback, full CI matrix, OPS-02 cleanup, OPS-05 observability |
| Compliance | COMP-01 retention job, COMP-02 DSAR, REL-02 audit diffs, OPS-04 encrypted backups |

## Certification statement

> EduScola is **not** certified production-ready for enterprise or public-sector deployment at this time. One Critical (SEC-01) and seven High findings must be remediated and re-verified, with the full e2e matrix in CI, before a re-audit can raise the overall score above 7 and support a production certification.
