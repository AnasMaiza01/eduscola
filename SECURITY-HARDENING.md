# EduScola2 — Paranoid-Mode Security Hardening

Goal: **the data stays safe even if the entire codebase leaks.** That property comes
from one place — secrets and encryption keys live in the environment / a secrets
manager, never in the repo — reinforced by defense-in-depth at every layer.

Everything the application enforces is **opt-in via environment variables** and
**non-breaking by default**: with none of the flags set, the platform behaves
exactly as before. Turn controls on deliberately, per the matrix below. Server/
network/container items are configs + runbooks under [`deploy/security/`](deploy/security/).

> ⚠️ **The #1 rule:** if you enable `ENCRYPTION_AT_REST`, back up `DATA_ENCRYPTION_KEY`
> somewhere safe and separate from the database. Lose the key and the encrypted
> data is unrecoverable — that is the entire point.

---

## 1. Application controls (implemented, in this repo)

### 1.1 Field encryption at rest — the centerpiece (`packages/contracts/src/security/field-cipher.ts`)
AES-256-GCM envelope encryption for sensitive columns, keyed only from the
environment. Ciphertext is a self-describing `enc:v1:…` string safe for any TEXT
column. Reads transparently pass legacy plaintext through, so you can enable it
and let rows re-encrypt lazily — **no big-bang migration, no downtime**. Tampered
ciphertext is rejected by the GCM auth tag. A keyed **blind index** (`blindIndex()`)
lets you look rows up by an encrypted value without being able to decrypt the index.

Applied today to control-plane PII (`users.full_name`). Extend to any field by
wrapping writes in `encryptField()` and reads in `decryptField()` (both no-ops
when disabled). For a lookup column (e.g. email), store the blind index in a
sibling column and query by it.

- `ENCRYPTION_AT_REST=true`
- `DATA_ENCRYPTION_KEY=<64 hex chars | 44-char base64 | passphrase>` — **required when enabled** (fails closed otherwise)
- `BLIND_INDEX_KEY=<secret>` — optional; derived from the data key if unset

### 1.2 Password policy (`packages/contracts/src/security/password-policy.ts`)
Additive strength checks on register / change / admin-reset. Default keeps the
existing 6-char floor; `strict` demands 16 chars, all character classes, and
blocks common passwords.
- `PASSWORD_POLICY=strict`
- `PASSWORD_MIN_LENGTH=<n>` (optional override)

### 1.3 Token revocation & forced logout (`apps/gateway/src/auth/token-blacklist.service.ts`)
Every JWT carries a `jti`. `POST /auth/logout` revokes the current token
immediately (refused by `ContextMiddleware` even though still unexpired), and a
password change force-logs-out the session. Revocations self-expire at the
token's own `exp`. **Always on** and safe (empty list = no effect). For
short-lived tokens set `JWT_EXPIRY=300` (5 min). Multi-instance → back the
blacklist with Redis (interface is a drop-in).

### 1.4 Hardened response headers (`apps/gateway/src/middleware/security-headers.middleware.ts`)
nosniff / frame-deny / referrer / permissions-policy always on (safe for API+SPA).
HSTS and CSP are opt-in so you enable them once TLS + asset origins are settled.
- `SECURITY_HSTS=true`, `SECURITY_CSP="default-src 'self'; …"`, `SECURITY_HEADERS=false` (kill switch)

### 1.5 Rate limiting (`apps/gateway/src/middleware/rate-limit.middleware.ts`)
Per-IP sliding window: auth 5/15min, authenticated 100/min, anonymous 10/min.
Opt-in so it never trips the e2e suites.
- `RATE_LIMIT=true`, `RATE_LIMIT_LOGIN`, `RATE_LIMIT_AUTH`, `RATE_LIMIT_ANON`

### 1.6 CSRF / Origin guard (`apps/gateway/src/middleware/origin-guard.middleware.ts`)
Validates Origin/Referer on mutating requests against an allow-list; same-origin
passes; cross-origin is 403. Non-browser clients (no Origin) pass unless strict.
- `CSRF_ORIGIN_CHECK=true`, `CSRF_ALLOWED_ORIGINS="https://app.eduscola.com,https://*.eduscola.com"`, `CSRF_STRICT=true`

### 1.7 AI request budget (`apps/gateway/src/ai/ai.controller.ts`)
Per-tenant hourly cap on LLM calls.
- `AI_RATE_LIMIT=true`, `AI_RATE_LIMIT_PER_HOUR=10`

### 1.8 Failed-login audit for fail2ban
`AUTH_FAIL ip=<ip> id=<identifier>` is logged on every bad login (never the
password), consumed by the fail2ban filter below.

**Verify it all:** `npm run e2e:security` (28 checks — encryption round-trip &
tamper, DB PII encryption, password policy, logout revocation, headers, 429,
Origin 403).

---

## 2. Infrastructure (configs + runbooks under `deploy/security/`)

| Layer | Item | File |
|---|---|---|
| 2.1 Firewall | ufw deny-by-default, allow 2222/80/443 | `deploy/security/ufw-setup.sh` |
| 2.1 SSH | key-only, no root, port 2222, modern crypto | `deploy/security/sshd_config.hardened` |
| 2.1 fail2ban | ban SSH + app brute force (3 tries → 24h) | `deploy/security/fail2ban/` |
| 2.3 TLS | TLS 1.3, HSTS, OCSP (auto), CSP headers | `deploy/security/Caddyfile.security.snippet` |
| 8.1 Image | distroless, non-root gateway image | `deploy/security/Dockerfile.gateway.distroless` |
| 8.1 Runtime | read-only FS, cap-drop, no-new-privileges | `deploy/security/docker-compose.hardening.yml` |

### 2.2 Cloudflare (WAF / DDoS / edge rate limit)
Free plan covers most of the ask: proxy all DNS records (orange cloud); enable
**"I'm Under Attack"** mode during incidents; add a rate-limiting rule
(100 req/min per IP on `/auth/*`); turn on Bot Fight Mode + managed WAF rules;
set SSL/TLS mode to **Full (strict)** so Cloudflare↔origin is also verified.
Make the origin only reachable via Cloudflare IPs (ufw allow from Cloudflare
ranges on 443) to prevent origin-IP bypass.

### 3. Database hardening (Layer 3)
- **Connections:** `sslmode=require` in `DATABASE_URL`; enforce `ssl=on` on the
  server (see the compose overlay); `statement_timeout=10000` (10s).
- **Least privilege:** create a `migration_user` (owns schema, runs DDL) and a
  `runtime_user` (CRUD only: `GRANT SELECT,INSERT,UPDATE,DELETE`). Point the app
  at `runtime_user`; run `prisma:migrate` as `migration_user`.
- **Pooling:** cap per-tenant connections (this repo's `TENANT_POOL_MAX`).
- **Encryption at rest — the correction:** PostgreSQL has **no built-in TDE**
  (that's Oracle/SQL Server). Real options: (a) **filesystem/volume encryption**
  with LUKS/dm-crypt on the data directory (the standard answer), (b) a fork with
  TDE (Percona/EDB), or (c) — strongest against a code leak — the **application-
  level field encryption** in §1.1, which keeps data as ciphertext even in a raw
  DB dump. Prefer (a) + §1.1 together.
- **Backups (Layer 3.3):** nightly `pg_dump | gpg --encrypt` to off-box storage;
  WAL archiving for 7-day PITR; **test a restore monthly** (an untested backup is
  a rumor). Never store the gpg key next to the backups.

### 4. Monitoring & incident response (Layer 9)
Alert on: ≥5 failed logins/min (fail2ban + log alert), ≥10 5xx/min, sustained
>50% CPU for 5 min, DB connection failures, new-IP/new-device admin logins. Ship
gateway/core JSON logs to your stack (Loki/ELK/CloudWatch); front-end errors
already flow to `/errors` (wire Sentry via `installErrorReporter`).

**Incident-response runbook:** see [`deploy/security/INCIDENT-RESPONSE.md`](deploy/security/INCIDENT-RESPONSE.md).

---

## 3. Secrets & CI/CD (Layer 6)
- **Never commit secrets.** `.env` and `.claude/settings.local.json` are gitignored;
  `.env.example` holds placeholders only. Verified: no keys/passwords in the tree.
- **Production secrets** belong in a manager (Hashicorp Vault / AWS Secrets
  Manager / Doppler), injected as env at boot — not in a file on the box.
- **Rotate `AUTH_SECRET` every 90 days.** Because JWTs are short-lived (§1.3),
  rotation just invalidates old tokens → users re-login; for zero-downtime accept
  two secrets during a grace window.
- **CI/CD:** GitHub Actions secrets only (never `echo`'d); protect `main` with
  required review + green `build`/`boundaries`/`e2e:*`; deploy only from `main`.

---

## Phase 2 — advanced auth (implemented, opt-in, dual-mode). Verify: `npm run e2e:security-advanced`
- **MFA (TOTP)** — `POST /auth/mfa/{setup,verify,login,recovery,disable}`; QR via
  `qrcode`, codes via `speakeasy`; 10 Argon2id-hashed recovery codes; TOTP secret
  encrypted at rest. Mandatory enforcement + grace window opt-in: `MFA_ENFORCED=true`,
  `MFA_GRACE_PERIOD_DAYS=7` (existing users are never force-locked-out).
- **httpOnly cookie sessions** — login sets an httpOnly + SameSite=Strict cookie
  (Secure unless `AUTH_COOKIE_SECURE=false`). **Dual-mode**: the middleware accepts
  the cookie OR the Bearer header, which is what keeps the SPA + all e2e working
  (a cookie-*only* cutover would not be non-breaking).
- **Device/session binding** — `DEVICE_FINGERPRINTING_ENABLED=true` binds the JWT to
  the User-Agent (+IP if `DEVICE_BIND_IP=true`); mismatch → 401.
- **Session invalidation** — password/MFA change bump a per-user session epoch
  (in-memory, Redis-ready) → all existing tokens rejected; logout revokes the jti
  and clears the cookie.

## What is still deliberately NOT auto-enabled
- **Cookie-ONLY auth** (dropping the Bearer path) — would break the SPA + every e2e;
  kept dual-mode. Migrate the SPA to the cookie first, then retire the header.
- **PostgreSQL "TDE"** — not a real Postgres feature; replaced with LUKS + app-level
  field encryption (§3).
## Phase 3 — SSO (Google + Microsoft), implemented, per-provider opt-in. Verify: `npm run e2e:sso`
- Direct OAuth2 authorization-code flow (`sso.service.ts` / `sso.controller.ts`): a
  provider is live only when its `*_CLIENT_ID`+`*_CLIENT_SECRET` are set (else the
  route 404s). `GET /auth/sso/:provider` → consent; `.../callback` → link/create →
  session handed to the SPA via the `#session=` fragment (or `#sso_mfa=` when the
  account has TOTP). Endpoint URLs are env-overridable → e2e mocks the provider,
  no real API calls.
- Account resolution: match by external id → by email (link `google_id`/`microsoft_id`)
  → auto-create in the tenant hint (`?tenant=` / subdomain / `SSO_DEFAULT_TENANT`)
  with `SSO_DEFAULT_ROLE`; SSO emails are stored pre-verified.
- **MFA composes** with SSO — an MFA account still does the OTP step after SSO.
- Chose a direct flow over passport-*: passport does token/userinfo calls internally,
  which makes "mock providers / no real calls" awkward; the direct flow is env-mockable
  and keeps the DB-free gateway light.
