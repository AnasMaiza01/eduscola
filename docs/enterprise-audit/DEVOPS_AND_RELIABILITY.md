# DevOps, Reliability & Operations Audit — EduScola

Cross-references `FINDINGS.md`.

## 1. Deployment model (verified)

- **Production entrypoint:** `npm run dev:server` → `apps/server/src/dev.ts` (combined gateway+core, single process). Confirmed via `/root/eduscola2-prod.config.cjs` (`PROD_ENV`, lines 33–120) and PM2 config. The `dev.ts` name is misleading — it is the prod runtime.
- **Processor manager:** PM2 (single instance). Env comes from the PM2 config file (not `.env`), which `CLAUDE.md` mandates.
- **Deploy:** `deploy.sh` → preflight (`check-deploy-config`, `check-node-runtime`) → install → `prisma:generate` → `prisma:migrate` → `plugins:migrate` → `years:sync` → build → publish → `pm2 restart` → health checks.
- **Node target:** 24 LTS (`.nvmrc`); dev and prod share `node_modules`.

## 2. CI/CD (OPS-03, OPS-02)

| Gate | State |
|---|---|
| Typecheck (`npm run build`) | In `ci.yml` (assumed) / required in `CLAUDE.md` |
| Boundaries | ✅ enforced |
| Backend e2e | ⚠️ **only 6 of 93 suites** in CI (`e2e`, `e2e:auth`, `e2e:rbac`, `e2e:subscription`, `e2e:subdomain`, `e2e:iso-competency`, `e2e:ai-assistant`) |
| Frontend typecheck / i18n | ✅ commands exist; wired in CI per project docs |
| Unit tests | ❌ none |
| `npm audit` / SAST / secret scan / container scan | ❌ none |
| Playwright UI | ❌ not in CI (project runs it out-of-band) |
| Coverage gate | ❌ none |

**OPS-02:** a second `.github/workflows/deploy.yml` builds a Docker image and bakes `eduscola.com` / `api.eduscola.com` into the SPA, but production is `eduscola.net` via PM2/`deploy.sh`. Two competing release paths; the Docker one is stale/wrong. Must be removed or corrected; one authoritative deploy path.

**OPS-03 impact:** regressions in transcripts/payments/documents/internships/health-internships/scoping/year-schemas never fail CI; the MFA bypass (SEC-01) has **no** test at all.

## 3. Backup & disaster recovery (OPS-01, OPS-04)

- **Pre-deploy backup:** ❌ `deploy.sh` migrates + restarts with **no** `pg_dump`/rollback. `grep -niE "backup|pg_dump|rollback" deploy.sh` → nothing.
- **Backup script:** `scripts/backup.sh` = gzip `pg_dump`, rotation, optional S3 upload (unset in seen prod env). **Unencrypted at rest.** No restore verification/drill. RPO/RTO undefined.
- **Rollback:** no release pinning/blue-green; rollback = manual DB restore + redeploy.
- **DR:** single host, no standby/replica observed; a host loss is a full outage until restore.

**Required:** mandatory encrypted pre-migrate backup with abort-on-failure; retain previous build for quick revert; documented and rehearsed restore runbook; off-site (S3) enabled and tested.

## 4. Configuration & secrets

- Prod toggles **on:** `NODE_ENV=production`, `AUTH_COOKIE_SECURE`, `SECURITY_HSTS`, `RATE_LIMIT`, `ENCRYPTION_AT_REST`, `ADMIN_REQUIRE_MFA`, `MAIL_ENABLED`.
- Prod toggles **off/absent (findings):** `EMAIL_VERIFICATION_ENFORCED`, `MFA_ENFORCED` (SEC-06), `CSRF_ORIGIN_CHECK` (SEC-07), `SECURITY_CSP` (SEC-08), `UPLOAD_SCAN_COMMAND` (SEC-04), `SENTRY_DSN`, `PROMETHEUS_ENABLED` (OPS-05).
- `JWT_EXPIRY=28800` (8 h), no refresh (SEC-02).
- **Secrets** live in a file-permission-restricted PM2 config (not KMS/Vault); no rotation/audit.
- `.env`/`.env.production` gitignored; templates tracked — no committed secrets (verified).

## 5. Observability (OPS-05)

- **Logs:** stdout, `LOG_LEVEL=info`, pino-style structured; user-edit feature. Good baseline.
- **Metrics:** Prometheus **disabled** in prod; `/metrics` not scraped.
- **Errors:** no Sentry (DSN absent) → client/server exceptions invisible beyond logs.
- **Health:** `/health` probe + post-deploy health check. Good.
- **Alerting:** none observed (no paging on auth-failure spikes, scanner down, backup failure, queue depth, disk, DB).
- **Audit:** success-only fire-and-forget (REL-02).

**Impact:** incidents are detected by users, not monitoring; no SLOs. Enterprise gap.

## 6. Migration/operational integrity

- **DATA-01** (High potential): runtime control migrations don't reach prod; Prisma twins missing for many IDs; prod boots via `dev.ts` which doesn't call `runControlPlane`.
- `prisma:drift` exists but is **not** a CI gate.
- `plugins:migrate` + `PLUGIN_OWNED` control plugin-owned tables; new plugin-owned plugins must be registered (documented).

## 7. Reliability findings summary

| ID | Severity | Summary |
|---|---|---|
| OPS-01 | High | No pre-migrate backup / rollback in deploy. |
| OPS-02 | Medium | Competing Docker deploy path with wrong domain. |
| OPS-03 | Medium | CI runs 6/93 e2e; no audit/SAST/secret/container scan. |
| OPS-04 | Medium | Backups unencrypted, off-site optional, no restore drill. |
| OPS-05 | Medium | Prometheus/Sentry/alerting off in prod. |
| REL-01 | Medium | Unused queues; heavy work synchronous. |
| REL-02 | Medium | Best-effort audit, no diffs, skips auth/admin. |
| DATA-01 | High | Migration divergence (potential). |

## 8. DevOps verdict

Solid preflight + health checks + enforced boundaries show real discipline, but the release is **not safe to operate at enterprise standard**: no backup/rollback around migrations, thin CI, minimal observability, and a competing broken deploy workflow. **DevOps 5.0/10, Reliability 5.0/10.**
