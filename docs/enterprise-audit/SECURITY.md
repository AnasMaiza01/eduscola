# Security Audit — EduScola

Cross-references the master register (`FINDINGS.md`). OWASP ASVS 5.0 / Top 10:2025 mapping is provided for triage; it is **not** a certification.

## 1. Authentication & session management

| Control | State | Evidence / finding |
|---|---|---|
| Password hashing | ✅ Argon2id (64 MB, t=3) | `auth.service.ts:73-78,116-127` |
| JWT algorithm pinning | ✅ HS256 only | `auth.service.ts:80,217` |
| Secret fail-closed | ✅ refuses boot without `AUTH_SECRET` | `auth.service.ts:94-101` |
| Login anti-enumeration | ✅ same 401 for unknown user/wrong password | `auth.controller.ts:364-371` |
| Forgot-password anti-enumeration | ✅ always `{ok:true}` | `auth.controller.ts:773-815` |
| Reset token at rest | ✅ SHA-256 verifier, repo never sees plaintext | `control-plane.repo.ts:1618-1658` |
| MFA (TOTP) + recovery codes | ⚠️ implemented but **bypassable** | **SEC-01** |
| Refresh-token rotation | ❌ none (8 h bearer) | **SEC-02** |
| Revocation / logout everywhere | ⚠️ in-memory only | **SEC-03** |
| Account lockout | ❌ per-IP throttle only | **SEC-09** |
| Email verification in prod | ⚠️ not enforced | **SEC-06** |
| Mandatory MFA in prod | ⚠️ only `/admin/*` | **SEC-06** |
| Cookie hardening | ✅ `httpOnly; Secure; SameSite=Strict` | `auth.controller.ts:151-158` |
| Impersonation restrictions | ✅ blocked from account/security routes; cannot chain; cannot impersonate Admin/Super | `auth.guard.ts:19-27`, `users.controller.ts:365-416` |
| Super Admin MFA gate | ✅ `ADMIN_REQUIRE_MFA` | `super-admin.guard.ts:46-48` |

**SEC-01 (Critical) detail.** `verifyToken()` accepts the 5-minute MFA challenge token (`{userId, tenantId, scope:'mfa'}`) because it only requires `userId` + `tenantId`. An attacker with the password but not the TOTP can authenticate as the victim and call `POST /auth/mfa/setup` + `/auth/mfa/verify` to bind their own authenticator → permanent takeover. This is the single most important security fix in the platform. See `FINDINGS.md#sec-01`.

## 2. Authorization (ASVS V4 / Top10 A01 Broken Access Control)

- **Layered model:** tier (`FEATURES_MAP`) → role view/write (`normalizeRolePermissions`, `FeatureGuard`) → hard `@Roles` (`RolesGuard`) → row-level `ScopeService`.
- **FeatureGuard** correctly merges handler+controller `@Feature` keys and treats non-GET as write (`feature.guard.ts:31-70`).
- **ScopeService** is fail-closed: unmatched teacher/student/parent email ⇒ empty scope, not whole tenant; teachers get class authority, students/parents student authority only; money excluded from teachers; row denials return 404 to avoid ID-space leaks (`scope.service.ts:138-436`).
- **Systematic check:** every `*.controller.ts` that uses `@Feature` also imports `FeatureGuard`; every `@Roles` file imports `RolesGuard`; every `/admin/*` controller imports `SuperAdminGuard` (scripted check). Dashboard/feedback intentionally omit `@Feature` (documented base-page / all-tier surfaces).
- **IDOR:** row access is enforced in the shared management controllers via `ScopeService`; portal/document/transcript routes assert student ownership. **Exhaustive per-route IDOR proof is `NOT VERIFIED`** (requires a scoped runtime matrix); sampled routes are consistent.

**Risk:** error mapping by message regex (MAINT-01) can turn a validation failure into a 404/wrong status, which is an API-correctness (and minor information-disclosure) concern, not a scoping bypass.

## 3. Files & uploads (ASVS V12 / Top10 A08)

- **Content sniffing** (magic bytes), extension/content agreement, safe filename, inline only for PDF/PNG/JPG, `nosniff` + `attachment` otherwise: `upload-safety.ts` — good.
- **Antivirus:** optional (`UPLOAD_SCAN_COMMAND`) and **unset in production**, applied only to internships + teacher files → **SEC-04**.
- **Transport:** files arrive base64 in JSON; route-specific JSON limits (5–42 MB) are bounded (`main.ts:54-66`).
- **Object storage:** MinIO private bucket; pre-signed 15-min URLs; keys are tenant-prefixed for worker-produced objects (`storage.ts`, `pdf.worker.ts`). Access is server-mediated.
- **Cross-tenant storage:** no client-supplied bucket/key; download URLs are minted per generated object. Sampled as safe.

## 4. Cryptography (ASVS V6)

- **At-rest field cipher:** AES-256-GCM with random 96-bit IV, auth tag, versioned envelope, HMAC blind index, fail-closed key requirement (`packages/contracts/src/security/field-cipher.ts`). Good design.
- **Coverage gap:** only selected control-plane fields + a few plugin fields are encrypted; **student PII is plaintext** → SEC-05.
- **No hand-rolled primitives** in the auth path; uses `jsonwebtoken`, `argon2`, Node `crypto`.
- **Secrets:** `.env`/`.env.production` are gitignored; prod secrets live in a `chmod 600` PM2 config file (not a KMS/Vault). Acceptable for a single host, but no rotation/audit story.

## 5. API & edge hardening (ASVS V14 / Top10 A05, A06)

| Control | State |
|---|---|
| Security headers | ✅ nosniff, frame DENY, referrer, COOP/CORP, permissions-policy, no `X-Powered-By`; HSTS on in prod |
| CSP | ❌ not set in prod (**SEC-08**) |
| CORS | ✅ exact origin or `*.PUBLIC_DOMAIN`, `credentials:true` |
| CSRF | ⚠️ guard off in prod (**SEC-07**); mitigated by `SameSite=Strict` |
| Rate limiting | ✅ prod on (login 5/15 min per IP; authed 100/min/user; anon 10/min), but in-memory (**SEC-03**) and no account lockout (**SEC-09**) |
| Client-IP spoof resistance | ✅ trusts forwarding headers only from a trusted proxy; uses `X-Real-IP`/last XFF (`client-ip.ts`) |
| Public routes | deliberately `@Public`: auth, health, metrics (token/404), public branding/programs, pre-enroll (honeypot+throttle), company/health evaluation (single-use hashed token), SSO, mobile compat. Reviewed; token/tenant resolution is server-side. |
| Multi-tenant subdomain replay | ✅ token tenant must equal subdomain tenant (`context.middleware.ts:94-103`) |

## 6. Secrets & dependencies (ASVS V10 / Top10 A02, A03)

- Secrets are not committed (verified `git ls-files`).
- **DEP-01:** `xlsx@0.18.5` is the unmaintained npm build with known prototype-pollution/ReDoS advisories; it parses untrusted import files. High priority to replace/isolate.
- **No dependency/secret/container scanning in CI** (**OPS-03**, MAINT-02). No `npm audit` gate.
- Framework versions are current (NestJS 10, Prisma 7, React 18) — no known end-of-life issues observed.

## 7. Logging & monitoring of security events

- `AUTH_FAIL` structured warnings + fail2ban hint (`auth.controller.ts:369`); Super Admin audit in control plane.
- **Gaps:** tenant audit is success-only fire-and-forget (**REL-02**); Sentry/Prometheus off in prod (**OPS-05**); no alerting on repeated auth failures, scanner outages, or backup failures.
- Minor: attempted identifier (email) written to logs (**SEC-12**).

## 8. Priority security fixes

1. SEC-01 (Critical) — scope-claim rejection in `verifyToken`.
2. SEC-02/SEC-03 — short-lived access + rotating refresh; shared (Redis) revocation.
3. SEC-04 — enable ClamAV and route all uploads through it.
4. SEC-05 — encrypt tenant PII (or formally accept with backup/disk encryption).
5. SEC-06/07/08 — turn on email verification, MFA, CSRF origin check, CSP in production.
6. SEC-09 — per-account lockout; DEP-01 — replace `xlsx`; OPS-03 — scanning in CI.
