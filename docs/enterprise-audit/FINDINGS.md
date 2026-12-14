# EduScola — Consolidated Findings Register

**Audit date:** 2026-12-13
**Scope:** `eduscola2` monorepo at `/root/eduscola/eduscola2` (source only)
**Method:** static source inspection of gateway/core/plugins/contracts/frontend, deployment configs (`deploy.sh`, PM2 config, CI workflows), and existing test suites. **No running stack was exercised; no production infrastructure or database was accessed.** Findings marked *potential* are code-verified divergences whose production effect was not observed.
**Levels:** Critical / High / Medium / Low. **Type:** Verified defect (code path proven by reading) · Potential risk (logic/config indicates exposure) · Unverified area (insufficient evidence).

> Severity is about impact on real student/grade/financial data and tenant isolation, not effort to fix.

---

## How to read this register

`ID | Severity | Domain | Location | Evidence | Impact | Fix | Verification`

The other documents in `docs/enterprise-audit/` cite these IDs and do not duplicate the evidence.

---

## Critical

### SEC-01 — MFA challenge token is accepted as a full session token (MFA bypass / account takeover)
| Field | Detail |
|---|---|
| Severity | **Critical** |
| Domain | Security / Authentication |
| Location | `apps/gateway/src/auth/auth.service.ts:169-174` (`issueMfaChallenge`), `:213-225` (`verifyToken`); `apps/gateway/src/context/context.middleware.ts:83`; `apps/gateway/src/auth/auth.controller.ts:425-450` |
| Type | **Verified defect** |
| Evidence | `issueMfaChallenge` signs `{ userId, tenantId, scope:'mfa' }`. `verifyToken` accepts any HS256 JWT whose payload merely has `userId` and `tenantId`; it never rejects the `scope` claim. `ContextMiddleware` calls `verifyToken` and, on success, sets `req.user`. `AuthGuard` then only checks `req.user` exists. `POST /auth/mfa/setup` and `/auth/mfa/verify` are protected by `AuthGuard` alone. |
| Impact | An attacker who knows a victim's **password but not their TOTP** receives the challenge token from `POST /auth/login` (`mfaRequired`). Replaying it as `Authorization: Bearer <mfaToken>` authenticates them for 5 minutes as that user on every route that does not require a specific role. They can then call `POST /auth/mfa/setup` (overwrites the stored secret) and `POST /auth/mfa/verify` (enables MFA with the attacker's authenticator), permanently taking over the account and defeating the second factor entirely. |
| Fix | In `verifyToken`, reject any token carrying a `scope` claim (or require an explicit `typ/scope: 'session'` on session tokens), so MFA/SSO state tokens can never be used as sessions. Have `AuthGuard`/`ContextMiddleware` additionally assert `claims.scope === undefined`. Require the current OTP before `mfa/setup` re-enrols an account that already has MFA. |
| Verification | New e2e: obtain `mfaToken` from `/auth/login` for an MFA-enabled user, assert `401` on `GET /auth/me`, `POST /auth/mfa/setup`, and a normal data route; assert `POST /auth/mfa/login` with a valid OTP still succeeds. Add to CI. |

---

## High

### SEC-02 — No refresh-token rotation; long-lived bearer tokens
| Field | Detail |
|---|---|
| Severity | **High** |
| Domain | Security / Session management |
| Location | `apps/gateway/src/auth/auth.service.ts:80-83,132-163`; `/root/eduscola2-prod.config.cjs` (`JWT_EXPIRY: '28800'`); no `refresh_token`/`refreshToken` anywhere in `apps packages plugins` |
| Type | **Verified defect / architecture mismatch** |
| Evidence | Sessions are a single HS256 JWT, default 8 h (`JWT_EXPIRY=28800` in production). There is no refresh token, no rotation, no server-side session record. The task's stated architecture ("refresh-token rotation") is not implemented. |
| Impact | A stolen bearer (or httpOnly cookie) is valid for 8 hours with no rotation/reuse detection. Long-lived tokens widen the theft window and prevent risk-based re-auth. |
| Fix | Introduce short-lived access tokens (e.g. 15 min) plus rotating refresh tokens stored hashed with reuse detection; or migrate to opaque server-side sessions. Keep the cookie `httpOnly; Secure; SameSite=Strict`. |
| Verification | e2e: access token expires; refresh rotates; replaying a rotated refresh token is rejected and invalidates the family. |

### SEC-03 — Revocation and rate limiting are in-memory (single-instance only)
| Field | Detail |
|---|---|
| Severity | **High** |
| Domain | Security / Reliability |
| Location | `apps/gateway/src/auth/token-blacklist.service.ts:9-13`; `apps/gateway/src/middleware/rate-limit.middleware.ts:27-29` |
| Type | **Verified defect (scaling/deploy risk)** |
| Evidence | Logout/forced-logout revocation is a process-local `Map`; rate-limit buckets are process-local too. Comments acknowledge multi-instance needs Redis. |
| Impact | After a gateway restart, previously revoked tokens become valid again until natural expiry. With more than one gateway instance, "log out everywhere" and brute-force throttling do not hold. |
| Fix | Back the blacklist and rate limiter with Redis (`SET jti EX ttl`, `INCR`/sliding window) shared by all instances, or terminate at the edge with a shared limiter. |
| Verification | Integration test with two gateway processes: token revoked on one is rejected by the other; shared counter enforces the limit. |

### SEC-04 — Antivirus is effectively off in production and only covers two upload paths
| Field | Detail |
|---|---|
| Severity | **High** |
| Domain | Security / Files |
| Location | `apps/gateway/src/internships/upload-guard.ts:44-47`; `apps/gateway/src/internships/internships.controller.ts:247-251,392-394,417-419`; `apps/gateway/src/teachers/teachers.controller.ts:218-220`; `/root/eduscola2-prod.config.cjs` (no `UPLOAD_SCAN_COMMAND`) |
| Type | **Verified defect** |
| Evidence | `scanUpload` is a no-op unless `UPLOAD_SCAN_COMMAND` is set; it is called only for internship paperwork and teacher files. The production PM2 env does not set the variable. Document templates, CMS media, branding, student/pre-enrol photos and health-internship uploads are never scanned. |
| Impact | Malware can be stored and later served to users; "ClamAV" in the architecture is not actually active. Content sniffing (`upload-safety.ts`) mitigates executable HTML/script returns but does not detect malware in PDF/ZIP/Office files. |
| Fix | Set `UPLOAD_SCAN_COMMAND=clamdscan --no-summary` in production and route **all** file ingress through `scanUpload` (central upload service/guard), failing closed on scanner error. |
| Verification | e2e/ops: EICAR upload rejected on each upload route; scanner-down returns 503. |

### SEC-05 — Student and tenant PII is stored in plaintext despite `ENCRYPTION_AT_REST`
| Field | Detail |
|---|---|
| Severity | **High** |
| Domain | Security / Privacy |
| Location | `prisma/tenant/schema.prisma:1180+` (`StudentsStudent.name,email,phone1,phone2,address,parent_email,parent_phone,cin,passport,date_of_birth`); `packages/contracts/src/security/field-cipher.ts`; `apps/core/src/control-plane/control-plane.repo.ts` (encryptField usage) |
| Type | **Verified defect** |
| Evidence | `encryptField`/`decryptField` are used for control-plane PII (user full_name/phone, leads, `contact_person`, `mfa_secret`, integration config) and a few plugin fields (health supervisors). The `students` plugin stores names, emails, phones, national IDs, passports and addresses as plaintext columns. |
| Impact | A database dump/backup or SQL-injection read exposes the most sensitive data (minors' identity and contact details) in cleartext, contradicting the "encrypted at rest" posture. Backups are also unencrypted (OPS-05). |
| Fix | Encrypt tenant-schema PII columns via the field cipher (add blind indexes for lookups), prioritising `cin/passport/parent_email/parent_phone/address`; store encryption key in a secrets manager/KMS. Alternatively document an accepted risk with disk/backup encryption as the only control. |
| Verification | Query the raw tenant tables for a sample record and confirm `enc:v1:` envelopes; search-by-email still works via blind index. |

### OPS-01 — Deploy performs migrations and restart with no mandatory backup or rollback path
| Field | Detail |
|---|---|
| Severity | **High** |
| Domain | Data integrity / DevOps |
| Location | `deploy.sh` (no `pg_dump`/`backup`/`rollback` step; `grep -niE "backup|pg_dump|rollback" deploy.sh` returns nothing); steps: `prisma:migrate` → `plugins:migrate` → `years:sync` → build → `pm2 restart` |
| Type | **Verified defect** |
| Evidence | `deploy.sh` migrates the prod database and restarts PM2 without first taking a verified backup. `scripts/backup.sh` exists but is a separate cron, not invoked by deploy. There is no code rollback (previous release is not retained/pinned). |
| Impact | A bad or destructive migration is applied to production with no fresh restore point and no automatic revert. Data-loss/outage risk for student and financial records. |
| Fix | Make a verified `pg_dump` (encrypted) a mandatory deploy step before migrations; abort if it fails. Keep the previous build artifact and add an explicit rollback runbook (restore DB + repoint release). |
| Verification | Dry-run on staging: simulate a failing migration and confirm deploy aborts before applying/restarting and that the backup restores. |

### DATA-01 — Runtime and Prisma control-plane migrations may diverge (role-permission backfills)
| Field | Detail |
|---|---|
| Severity | **High (potential)** |
| Domain | Data integrity / Multi-tenancy |
| Location | `apps/core/src/migrations/control-plane.migrations.ts` (61 runtime entries, `0001`–`0061`); `prisma/control/migrations` (26 folders + `0_init`); `apps/server/src/dev.ts:129` (prod boot path does not call `runControlPlane`); `deploy.sh` (runs `prisma:migrate`, not `migrate:control`) |
| Type | **Potential risk (code-verified divergence; prod DB not inspected)** |
| Evidence | Only two Prisma migrations carry the "Twin of the runtime control-plane migration" marker (`0053`, `0058`). Numerous runtime role/permission backfills (`0014`, `0023`, `0024`, `0025`, `0026`, `0027`, `0037`–`0041`, `0045`, `0046`, `0048`) have no Prisma twin by ID; strings such as `portal.teacher.classes` appear only in the runtime list. Production boots via `dev.ts`, which migrates schemas/plugins explicitly but does **not** run the runtime control-plane list; `deploy.sh` runs `prisma:migrate` only. `CLAUDE.md` explicitly warns this list never reaches prod and every entry needs a Twin. |
| Impact | Existing tenants in production may lack role-permission defaults/backfills applied in dev (e.g. portal tabs, Manager defaults, module view grants), producing authorization behaviour that differs by environment and cannot be reproduced from Prisma. |
| Fix | Establish one migration mechanism. If Prisma is canonical, add the missing twin SQL for every runtime entry and add a CI check that diffs the runtime ID list against the twin markers. Otherwise run `migrate:control` in `deploy.sh` after `prisma:migrate` and make it idempotent. |
| Verification | CI test: parse runtime IDs and assert each has a Prisma twin. On staging, compare `roles.permissions` for a seeded existing tenant after deploy. |

---

## Medium

### SEC-06 — Email verification and mandatory MFA are not enforced in production
| Field | Detail |
|---|---|
| Severity | **Medium** |
| Domain | Security |
| Location | `/root/eduscola2-prod.config.cjs` (no `EMAIL_VERIFICATION_ENFORCED`, no `MFA_ENFORCED`); `.env.production.template` (sets both `true`); `apps/gateway/src/auth/auth.controller.ts:403-408`, `apps/gateway/src/middleware/mfa-enforcement.middleware.ts:29` |
| Type | **Verified config gap** |
| Evidence | These features are opt-in; the production PM2 env does not set them, so unverified-email accounts and non-MFA staff are accepted. `ADMIN_REQUIRE_MFA=true` covers only `/admin/*` (Super Admin), not tenant Admins/Managers. |
| Impact | Weaker account assurance for tenant administrators who manage student/financial data; combined with SEC-01, MFA is optional and bypassable. |
| Fix | Enable `EMAIL_VERIFICATION_ENFORCED=true` and `MFA_ENFORCED=true` (with a grace window) in production, at least for Admin/Manager roles. |
| Verification | e2e with flags on: unverified login refused; non-MFA staff blocked after grace. |

### SEC-07 — CSRF origin guard disabled in production
| Field | Detail |
|---|---|
| Severity | **Medium** |
| Domain | Security |
| Location | `apps/gateway/src/middleware/origin-guard.middleware.ts:48`; prod env lacks `CSRF_ORIGIN_CHECK`/`CSRF_ALLOWED_ORIGINS` |
| Type | **Verified config gap** |
| Evidence | Guard returns immediately unless `CSRF_ORIGIN_CHECK=true`. Session cookie is `SameSite=Strict` (`auth.controller.ts:151-158`), which mitigates classic CSRF, but the explicit defence-in-depth control is off and the SPA also accepts a bearer header. |
| Impact | Reduced defence against cross-origin state-changing requests; a future `SameSite` change would remove the only CSRF control. |
| Fix | Set `CSRF_ORIGIN_CHECK=true` + `CSRF_ALLOWED_ORIGINS=https://*.eduscola.net` in production (template already documents it). |
| Verification | Cross-origin POST with a foreign `Origin` returns 403. |

### SEC-08 — No Content-Security-Policy in production
| Field | Detail |
|---|---|
| Severity | **Medium** |
| Domain | Security |
| Location | `apps/gateway/src/middleware/security-headers.middleware.ts:41-42`; prod env lacks `SECURITY_CSP` |
| Type | **Verified config gap** |
| Evidence | CSP is emitted only when `SECURITY_CSP` is set; production does not set it. HSTS and other headers are on. |
| Impact | XSS impact is less contained (no script-src restriction). The SPA uses no `dangerouslySetInnerHTML` (verified), so risk is moderate. |
| Fix | Ship the documented CSP (already in `.env.production.template`) and test the SPA under it. |
| Verification | Response header present; SPA loads with zero CSP violations. |

### SEC-09 — No per-account lockout / credential-stuffing defence
| Field | Detail |
|---|---|
| Severity | **Medium** |
| Domain | Security |
| Location | `apps/gateway/src/middleware/rate-limit.middleware.ts:133-135`; `apps/gateway/src/auth/auth.controller.ts:353-420` |
| Type | **Potential risk** |
| Evidence | Login is throttled per IP (5/15 min) when `RATE_LIMIT=true` (prod yes). There is no per-account failure counter or lockout/backoff, and distributed IPs bypass the per-IP bucket. |
| Impact | Credential stuffing / targeted brute force against a known account is only IP-limited. |
| Fix | Add per-account progressive backoff/lockout and alerting; consider a breach-password check at registration/reset. |
| Verification | N failed logins for one account from rotating IPs trigger lockout/backoff. |

### SEC-10 — Alternate gateway entrypoint seeds a literal `admin`/`admin` account without a production guard
| Field | Detail |
|---|---|
| Severity | **Medium** |
| Domain | Security / Deployment |
| Location | `apps/gateway/src/main.ts:72-84` (unguarded seed) vs `apps/server/src/dev.ts:133-148` (guarded by `NODE_ENV=production`) |
| Type | **Verified defect in an alternate path** |
| Evidence | Production runs `dev:server` (`dev.ts`), which skips the seed under `NODE_ENV=production`. However `npm run gateway` (`main.ts`) still seeds `admin`/`admin` on a fresh control plane with no `NODE_ENV` check, and `CLAUDE.md`'s own hygiene rule forbids literal credential fallbacks. |
| Impact | If anyone starts the stack with `npm run gateway` against a production database (split deployment, misconfiguration), a known Admin credential is created. |
| Fix | Remove the demo seed from `main.ts` or guard it exactly like `dev.ts` (and require an explicit env/flag). |
| Verification | Start `main.ts` with `NODE_ENV=production` against a fresh DB and assert no `admin` user is created. |

### REL-01 — Background job infrastructure is unused; heavy work runs synchronously
| Field | Detail |
|---|---|
| Severity | **Medium** |
| Domain | Reliability / Performance |
| Location | `apps/core/src/queues/index.ts`; `apps/core/src/workers/*.worker.ts`; repository-wide `grep` finds **zero** `emailQueue.add`/`pdfQueue.add`/`importQueue.add`/`reportQueue.add` calls |
| Type | **Verified defect** |
| Evidence | Four BullMQ queues and four standalone workers exist (with retries/backoff), but no producer enqueues jobs. The queue file states PDF/email/import/reports "still work synchronously". Worker processes also appear unused by the running stack. |
| Impact | Large PDFs/imports/reports block HTTP requests (timeouts under load), have no retry/backoff/decoupling, and a worker failure is invisible; the redundancy is dead code that misleads operators. |
| Fix | Either wire the existing producers into the routes (recommended, with idempotency keys) or remove the unused infrastructure. Add queue depth/failure metrics and alerting. |
| Verification | Import a large file: request returns a job id quickly; worker completes; failure retries and surfaces in monitoring. |

### REL-02 — Audit trail is best-effort, success-only, and lacks field-level change detail
| Field | Detail |
|---|---|
| Severity | **Medium** |
| Domain | Compliance / Reliability |
| Location | `apps/gateway/src/audit/audit.interceptor.ts:5-10,25,64-84`; `plugins/audit/src/index.ts` |
| Type | **Verified defect** |
| Evidence | The interceptor records only **successful** mutating requests, skips `/auth*`, `/admin*`, `/feedback`, `/public`, etc., and writes fire-and-forget with `.catch(() => undefined)`. Details are just `{ method, path }`, no before/after values, no denial/failure events. |
| Impact | Grade/financial changes cannot be attributed with what changed; failed or denied attempts are not recorded; an audit-plugin outage silently loses records. Weak for enterprise/government audit expectations. |
| Fix | Write audit records synchronously in the same transaction as the mutation (or via an outbox with at-least-once delivery), capture actor, before/after (or a diff), result and reason; include auth/privilege events; never silently swallow failures. |
| Verification | Attempt a denied grade write and a successful one; both appear with actor + diff; kill the audit plugin and confirm the request fails or is retried, not silently dropped. |

### OPS-02 — Two competing deploy paths; the GitHub workflow targets the wrong production domain
| Field | Detail |
|---|---|
| Severity | **Medium** |
| Domain | DevOps |
| Location | `.github/workflows/deploy.yml:46-47` (`VITE_GATEWAY_URL=https://api.eduscola.com`, `VITE_PUBLIC_DOMAIN=eduscola.com`); `/root/eduscola2-prod.config.cjs` (`PUBLIC_DOMAIN: 'eduscola.net'`, PM2 `npm run dev:server`); `deploy.sh` (the real PM2 deploy) |
| Type | **Verified defect** |
| Evidence | The Docker/GHCR deploy workflow builds the SPA against `eduscola.com`, while production runs on `eduscola.net` via PM2 + `deploy.sh`. If the workflow were used, the SPA would call the wrong gateway origin. |
| Impact | Confusion about the real release process; an accidental use of the Docker path produces a broken frontend. |
| Fix | Remove or correct the Docker workflow to the actual production model, or document it as not used. One deploy path must be authoritative. |
| Verification | Confirm which workflow is enabled; dry-run the SPA build and assert the gateway URL matches production. |

### OPS-03 — CI runs only 6 of 93 backend e2e suites, and no unit/security/Playwright suites
| Field | Detail |
|---|---|
| Severity | **Medium** |
| Domain | DevOps / Testing |
| Location | `.github/workflows/ci.yml` (runs `e2e`, `e2e:auth`, `e2e:rbac`, `e2e:subscription`, `e2e:subdomain`, `e2e:iso-competency`, `e2e:ai-assistant`); 93 `apps/server/src/*.e2e.ts` exist |
| Type | **Verified defect** |
| Evidence | The vast majority of suites (transcripts, deliberation, payments, documents, internships, health-internships, data scoping, year-schemas, table-placement, memberships, …) never run in CI. No `npm audit`, SAST, secret scan or coverage gate is configured. |
| Impact | Regressions in most business-critical modules merge undetected; SEC-01 has no MFA e2e at all. Quality claims cannot be substantiated by CI. |
| Fix | Run the full e2e matrix (sharded) plus typecheck/boundaries/web/i18n in CI; add `npm audit --audit-level=high`, a secret scanner and SAST; add a minimal coverage/PR gate. |
| Verification | CI green requires all suites; a deliberately broken module fails CI. |

### PERF-01 — Per-request scope resolution performs multiple bus round-trips (N+1 over the bus)
| Field | Detail |
|---|---|
| Severity | **Medium** |
| Domain | Performance |
| Location | `apps/gateway/src/scope/scope.service.ts:153-243` (`resolveTeacher`/`resolveParent`), `:193-196`, `:222-228`, `:237-241` |
| Type | **Potential risk (code-verified)** |
| Evidence | Every request from a scoped role resolves identity with `findByEmail` + `classes.getByTeacher` + `courses.list` + `classes.listCourseTeachers`, then one `classes.getStudents` per class and one `listCourseTeachers` per class (limited to 4 concurrent). There is no request-level cache. |
| Impact | A teacher/student/parent with many classes multiplies bus/DB calls per page (pages already make 15–30 requests), increasing latency and load. |
| Fix | Cache the resolved scope per (tenant,user,session) for the request (memoised promise) and/or short TTL; batch roster lookups into one query; add indexes/endpoint for "my classes + students". |
| Verification | Load test a teacher account with 20 classes; measure DB queries/request before/after. |

### MAINT-01 — Gateway maps downstream errors to HTTP status by message regex
| Field | Detail |
|---|---|
| Severity | **Medium** |
| Domain | Maintainability / API correctness |
| Location | e.g. `apps/gateway/src/students/students.controller.ts` `call()` helper and similar controllers (`/not found/i`→404, `/already/i`→409, `/required|must be|invalid/i`→400) |
| Type | **Verified risk** |
| Evidence | Controllers pattern-match error text to choose status codes, because bus errors carry no typed code. |
| Impact | Changing a message silently changes the API contract; a validation message that matches "not found" can become 404; errors can leak internal text. |
| Fix | Carry a typed error `code`/`kind` in the bus `ResponseEnvelope` and map on the code, not the prose. |
| Verification | Contract test: each domain error maps to the intended status independent of message wording. |

### COMP-01 — Retention policy for analytics events is defined but never enforced
| Field | Detail |
|---|---|
| Severity | **Medium** |
| Domain | Compliance |
| Location | `apps/core/src/control-plane/control-plane.repo.ts:2439-2440` (`pruneSiteEvents`, "12 months"); **no caller** (repository grep) |
| Type | **Verified defect** |
| Evidence | The privacy window is implemented as a method but no scheduler/worker invokes it (only outbox and tenant purge are on timers in `main.ts`). |
| Impact | Site-event PII/telemetry is retained indefinitely, contrary to the stated privacy policy. |
| Fix | Schedule `pruneSiteEvents` daily (and any other retention jobs, e.g. error logs/audit) and record the run. |
| Verification | Insert old events on staging; after the job, they are gone; run is logged. |

### COMP-02 — No data-subject access/erasure tooling (tenant-level deletion only)
| Field | Detail |
|---|---|
| Severity | **Medium** |
| Domain | Compliance / Privacy |
| Location | `apps/core/src/tenancy/provisioning.service.ts:234-278` (tenant purge); no per-person export/erase API (repository grep) |
| Type | **Verified gap** |
| Evidence | GDPR erasure exists at **tenant** granularity (soft-delete + 15-day window + daily purge). There is no endpoint/workflow to export or erase a single student/parent/staff data subject, nor documented DSAR handling. |
| Impact | GDPR/Loi 2004-63 (Tunisia) and similar obligations for individual access/erasure cannot be met operationally without manual SQL. |
| Fix | Add an audited admin DSAR workflow: export all rows for a person across plugins (bus fan-out) and a documented erase/anonymise path that preserves legally required academic records. |
| Verification | Admin exports one student's data and erases another; audit records both; grades retained per policy. |

---

## Low

### SEC-11 — `X-XSS-Protection` (deprecated) emitted
`apps/gateway/src/middleware/security-headers.middleware.ts:28`. Harmless in modern browsers, but misleading; remove it. **Low / Verified.**

### SEC-12 — Failed-login audit line logs the attempted identifier (email)
`apps/gateway/src/auth/auth.controller.ts:369` logs `id=<identifier>`. Useful for triage but writes PII into logs; consider hashing/redacting. **Low / Verified.**

### SEC-13 — Internal worker token has no `jti`/allowlist and is a full Admin token
`apps/core/src/workers/internal-gateway-client.ts:23-31` mints a 5-minute Admin JWT from `AUTH_SECRET` (no `jti`, no restriction other than tenant). Acceptable only because the secret is trusted; if leaked it mints Admin sessions. Prefer a dedicated internal auth mechanism / IP-bound service token. **Low / Verified.**

### TEN-01 — Tenant metadata cache is process-local
`apps/core/src/cache/cache.service.ts:30-37` states single-process design. If core is ever scaled horizontally, subscription/role/plugin-enable changes invalidate only one instance (bounded only by TTLs of 15–300 s). **Low–Medium / Potential.**

### FUNC-01 — Thin e2e coverage for several modules
`materials` (0 suites), `exams` (1), `transcripts` (1), `deliberation` (2), `planning` (1), `messages` (1) mention-specific coverage; see `TESTING_GAPS.md`. **Low / Verified.**

### MAINT-02 — No ESLint / static analysis / dependency & secret scanning
No ESLint config; CI has no SAST/`npm audit`/secret scan/container scan. See OPS-03. **Medium.**

### DEP-01 — 23 packages with high/critical advisories
23 packages with high/critical advisories (1 critical, 22 high, 79 advisory entries); `xlsx` unpatched (GHSA-4r6h-8v6p-xvw6, GHSA-5pgg-2g8v-p4x9); others need triage. **High / Verified dependency.**

### OPS-04 — Backups unencrypted at rest, off-site optional, no restore drill
`scripts/backup.sh` gzips a plain `pg_dump`; `S3_BUCKET` upload is optional and unset in the seen prod env; no automated restore verification. **Medium / Verified.**

### OPS-05 — Monitoring/alerting largely disabled in production
Prod env: `PROMETHEUS_ENABLED=false`; no `SENTRY_DSN`. Only stdout logs (`LOG_LEVEL=info`) and a `/health` probe exist. No DB/queue/disk/backup alerts, no paging. **Medium / Verified config.**

---

### RECETTE-SLOGAN-PENDING — CDC slogan not rendered
Slogan asserted by `e2e:recette:slogan` is not rendered in current frontend. Orphaned i18n key at `apps/web/src/i18n/locales/fr/marketing.ts:67` suggests accidental removal. Product-owner decision pending. Not in CI until resolved. **Low.**

### SEC-01-FOLLOWUP — `mfa/setup` uses the authenticated rate-limit bucket
`mfa/setup` rate-limited under authenticated bucket (~100/min) not login bucket; a stolen session could brute-force OTP. Deferred to SEC-03 session (`rate-limit.middleware.ts` rewrite). **Low–Medium.**

---

## Severity summary

| Severity | Count | IDs |
|---|---|---|
| Critical | 1 | SEC-01 |
| High | 7 | SEC-02, SEC-03, SEC-04, SEC-05, OPS-01, DATA-01, DEP-01 |
| Medium | 16 | SEC-06, SEC-07, SEC-08, SEC-09, SEC-10, REL-01, REL-02, OPS-02, OPS-03, OPS-04, OPS-05, PERF-01, MAINT-01, MAINT-02, COMP-01, COMP-02 |
| Low | 7 | SEC-11, SEC-12, SEC-13, TEN-01, FUNC-01, RECETTE-SLOGAN-PENDING, SEC-01-FOLLOWUP (Low–Medium) |
| **Total** | **31** | — |

---

## Verified strengths (do not regress)

- **Tenant isolation primitives:** schema-per-tenant with `search_path` pinned and re-verified (`apps/core/src/database/database.service.ts`), tenant context asserted on every routed query, SQL that mentions `search_path` or a `t_` schema is rejected, and identifiers are quoted (`assertTenantSql`, `quoteSqlIdentifier`).
- **SQL injection hygiene:** production SQL is parameterised `$1`; the only template-literal interpolations are internal column/table allowlists or quoted identifiers (spot-checked in `control-plane.repo.ts`, `students`, `internships`, `grade`).
- **Row-level RBAC:** `ScopeService` is fail-closed and separates class authority (teacher) from student authority (student/parent), including money exclusions and 404-not-403 for row probes.
- **Auth primitives:** Argon2id; HS256 pinned; login/forgot-password anti-enumeration; password-reset tokens stored SHA-256-hashed; recovery codes Argon2-hashed; impersonation blocked from account/security routes; Super Admin MFA gate.
- **Multi-tenant subdomain enforcement:** a token for tenant A is refused on tenant B's subdomain (`context.middleware.ts:94-103`).
- **Secrets not committed:** `.env`, `.env.production` are gitignored; only templates are tracked.
- **Financial/academic writes use transactions:** `grades.bulkCreate` and `payments.create` run inside `ctx.tx`; cash logic guards double-debit and expense/transaction coupling.
- **Deploy preflight:** `scripts/check-deploy-config.mjs` / `check-node-runtime.mjs` gate `deploy.sh`; health checks and SPA-cache checks after deploy.
- **Tenant purge:** 15-day soft-delete window with a daily, audited purge (`main.ts:139-145`).
