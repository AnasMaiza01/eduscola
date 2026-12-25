# eduscola2 — Deployment Guide

Production deployment of the eduscola2 multi-tenant education ERP: Dockerized
services (Gateway ↔ Core over NATS + Postgres), a static React frontend, Caddy
edge with automatic HTTPS, and per-tenant custom subdomains.

- **Main site:** `eduscola.com` (landing, sign-up)
- **API:** `api.eduscola.com` (the Gateway)
- **Each tenant:** `{code}.eduscola.com` (e.g. `iteam.eduscola.com`)

---

## 1. Architecture

```
                    ┌──────────────── Caddy (:80/:443, auto-TLS) ────────────────┐
  Browser ───────▶  │  api.eduscola.com → gateway   │   *.eduscola.com → web      │
                    └──────┬───────────────────────────────────┬─────────────────┘
                           │ HTTP                               │ static SPA
                     ┌─────▼──────┐   RPC over NATS      ┌──────▼─────┐
                     │  gateway   │◀───────────────────▶ │    core    │──▶ Postgres
                     │ (HTTP door)│      (JetStream)      │ (DB+plugins)│
                     └────────────┘                       └────────────┘
```

Only **Caddy** publishes ports. Everything else is on an internal Docker network.
The Gateway holds no database — it talks to Core over NATS. Core owns Postgres,
migrations, the plugin runtime and the control plane.

---

## 2. Prerequisites

- A VPS (2 vCPU / 4 GB RAM is comfortable) with **Docker** + **Docker Compose v2**.
- SSH access.
- A domain with DNS you control. Create these records → server IP:
  - `A  eduscola.com          → <IP>`
  - `A  www.eduscola.com      → <IP>`
  - `A  api.eduscola.com      → <IP>`
  - `A  *.eduscola.com        → <IP>`   ← **wildcard, required for tenant subdomains**
- Ports **80** and **443** open to the internet (Caddy needs 80 for ACME challenges).

---

## 3. Environment variables

Copy `.env.production` to the server and fill it in. Every variable:

| Variable | Required | Description |
|---|---|---|
| `PUBLIC_DOMAIN` | ✅ | Base domain. Drives subdomain URLs, CORS (`*.PUBLIC_DOMAIN`) and TLS. |
| `ACME_EMAIL` | ✅ | Email for Let's Encrypt registration. |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | ✅ | Database credentials (strong password!). |
| `AUTH_SECRET` | ✅ | JWT signing secret. `openssl rand -hex 32`. The app refuses to boot without it. |
| `JWT_EXPIRY` | – | Token lifetime (seconds). Default `28800` (8h). |
| `VITE_GATEWAY_URL` | ✅ | API base URL baked into the web build. Usually `https://api.PUBLIC_DOMAIN`. |
| `ANTHROPIC_API_KEY` | – | Claude API key — the ONLY AI provider (Claude Haiku 5.5 by default). Used by core's AI service for the tenant assistant (Enterprise `@Feature('ai')`), the backoffice assistant, document AI fill and the assisted import, and by the dev-only Q&A panel (read from the repo `.env` file). No key → the assistants show a "not configured" message. Never export it in a shell profile: the AI Fixer / Dev Editor pass every `ANTHROPIC_*` variable to their own Claude CLI. Check a live call with `npm run ai:live`. |
| `AI_MODEL` | `claude-haiku-5-5` | Claude model override. (`AI_PROVIDER` and `MISTRAL_*` are gone since 2026-11-23 and ignored if still set.) |
| `AI_TIMEOUT_MS` / `AI_MAX_RETRIES` | `60000` / `3` | Per-request timeout; retries with backoff on 429/5xx/network. |
| `AI_MONTHLY_CAP_USD` / `AI_IMPORT_MONTHLY_CAP_USD` | `5` / `2` | Estimated AI spend allowed per school per calendar month (all features / data import alone). `off` disables. Per-school override: `control_plane.ai_tenant_limits`. Usage is logged in `control_plane.ai_usage` (metadata only). |
| `AI_IMPORT_REQUESTS_PER_MINUTE` | `30` | Assisted-import pacing, one queue shared by every school (under the 50/min of the lowest Claude API tier). |
| `REGISTRY` / `TAG` | – | Image registry + tag (set by CI). |
| `LOG_LEVEL` | – | Pino level. `info` in prod (structured JSON to stdout). |

> **Secrets** are injected as environment variables — never baked into images or
> committed. Keep `.env.production` on the server only (it's gitignored).

### 3.1 Email (Brevo / SMTP)

Outbound email (verification links, admin password resets, notifications) is sent
by core's `MailService`. Transport is chosen **once at boot** in this precedence:

1. `MAIL_ENABLED=false` → **log-only** (nothing is transported; `sentLog` still records).
2. `BREVO_API_KEY` set → **Brevo transactional API** (preferred — works where outbound SMTP ports are blocked).
3. `MAIL_HOST` set → **SMTP** (nodemailer; point it at `smtp-relay.brevo.com` to use Brevo over SMTP).
4. none of the above → **log-only** (the safe default; the platform boots without a mail provider).

| Variable | Required | Description |
|---|---|---|
| `MAIL_ENABLED` | – | Kill-switch. `true` allows transport; `false` (or unset+no transport) = log-only. |
| `BREVO_SENDER_NAME` | – | Display name on every email. Set to `EduScola`. Defaults to `EduScola` if unset. |
| `BREVO_SENDER_EMAIL` | – | From address. Use a neutral business address, e.g. `noreply@iteam.tn`. |
| `MAIL_FROM` | – | SMTP `From` header / fallback address, e.g. `EduScola <noreply@iteam.tn>`. |
| `BREVO_REPLY_TO` | – | Optional `Reply-To` so replies to a `noreply@` reach a monitored inbox. |
| `BREVO_API_KEY` | – | Brevo v3 API key → enables the API transport. Leave unset for log-only. |
| `MAIL_HOST` / `MAIL_PORT` / `MAIL_USER` / `MAIL_PASS` | – | SMTP relay (alternative to the API key — configure one, not both). |

**Sender identity is neutral by design** — no personal names appear in any header
or template. To change it, set `BREVO_SENDER_NAME` / `BREVO_SENDER_EMAIL` (and
`MAIL_FROM`); do not hardcode names in templates.

> ⚠️ **Verify the sender domain in Brevo first.** In the Brevo dashboard
> (*Senders, Domains & Dedicated IPs*), verify `iteam.tn` (SPF/DKIM). Until the
> domain is authenticated, Brevo rejects sends from `noreply@iteam.tn` and the
> platform silently falls back to log-only (sends are best-effort and never break
> a request). After verifying, paste the key into `BREVO_API_KEY` and redeploy.

To go live: set `MAIL_ENABLED=true`, `BREVO_SENDER_NAME=EduScola`,
`BREVO_SENDER_EMAIL=noreply@iteam.tn`, uncomment `BREVO_API_KEY=<key>`, then
trigger a registration (verification email) or an admin password reset to confirm
the sender shows as **EduScola &lt;noreply@iteam.tn&gt;**.

---

## 4. Deploy (single command)

```bash
git clone <repo> /opt/eduscola2 && cd /opt/eduscola2
cp .env.production .env.production.local   # then edit secrets
docker compose -f docker-compose.yml --env-file .env.production up -d
```

That brings up **postgres → nats → core (runs migrations on boot) → gateway → web → caddy**.
`depends_on` health conditions order the boot; Core applies control-plane + plugin
migrations automatically on startup. First run also seeds the demo `admin/admin`.

Check it:
```bash
docker compose ps
curl -s https://api.eduscola.com/health | jq   # {"ok":true,"status":"ok","services":{...}}
```

### Local testing without a domain
A bare `docker compose up -d` auto-applies `docker-compose.override.yml`: it
publishes the gateway on `:4010` and the web on `:8080`, and disables Caddy. Test
subdomains with `http://iteam.localhost:8080` (the gateway resolves `{code}.localhost`).
For just Postgres+NATS + the ts-node dev workflow, use `docker-compose.dev.yml`.

---

## 5. Multi-tenant subdomains — how it works

1. **DNS:** the wildcard `*.eduscola.com` sends every subdomain to the server.
2. **TLS:** Caddy issues a certificate per subdomain **on demand** (first hit),
   gated by the gateway's `GET /internal/tls-check?domain=…` which only says "yes"
   for the apex/api and hosts whose subdomain is a real tenant — so certs aren't
   minted for random hostnames. (Alternative: one wildcard cert via DNS-01 — see
   the commented block in `deploy/Caddyfile` / `deploy/nginx.conf`.)
3. **Routing:** `api.` → gateway; apex/`www`/`*.` → the SPA.
4. **Tenant resolution:** `SubdomainTenantResolver` reads the subdomain from the
   `Host` header (or the SPA's `X-Tenant-Code`) into `req.tenantCode`.
   `ContextMiddleware` then enforces that the JWT belongs to that tenant — a token
   for tenant A returns **403** on tenant B's subdomain. Requests with no subdomain
   are unchanged (tenant comes from the JWT).
5. **New tenants:** self-service registration at `eduscola.com/register` creates the
   org + schema and redirects the new admin to `{code}.eduscola.com/dashboard`
   (the session is handed off in a URL fragment across the origin). **No manual DNS
   per tenant** — the wildcard covers it. `code` is DNS-validated by `TENANT_CODE_RE`.
6. **Login is host-agnostic, then redirects.** `POST /auth/login` resolves the tenant
   from the *email* (globally unique), so the shared login page works on the apex and
   on any subdomain. On success the SPA moves the session to `{code}.eduscola.com`
   via the same fragment handoff (`landOnTenantSubdomain`, `apps/web/src/api.ts`);
   SSO does the equivalent server-side (`SsoController.tenantWebBase`). Without this
   a user signing in on the wrong host gets a valid token that then 403s on every
   call — so the SPA also treats a wrong-subdomain 403 as a redirect signal
   (`handleUnauthorized`), gated on a local code mismatch so ordinary permission
   403s are untouched.

> **Both prod edges now serve `*.{PUBLIC_DOMAIN}`.** `deploy/Caddyfile.prod`
> (same-origin `/api`, used by `docker-compose.prod.yml`) gained the wildcard vhost
> with on-demand TLS. The wildcard **DNS A record is a hard prerequisite** — without
> it the post-login redirect sends users to a host that does not resolve. Run
> `caddy validate --config deploy/Caddyfile.prod --adapter caddyfile` before deploying.

### 5.1 Per-tenant branding & themes

Each tenant white-labels its own `{code}.<domain>` — logo, favicon, palette, sign-in
background, page title (Phase 23) — plus a one-click **theme** (Phase 24):

- **Branding** lives on the control-plane `tenants` row (`logo_url`, `favicon_url`,
  `primary_color`, `secondary_color`, `login_background`) and is read pre-auth via the
  PUBLIC `GET /tenants/branding` (resolved from the subdomain). Nothing to configure at
  deploy time; images are `data:` URIs on the row (no blob store). Managed at
  `/dashboard/settings`.
- **Themes** are curated looks (colours + light/dark **mode**), tier-gated, defined in
  code (`packages/contracts/src/theme.ts` — the catalogue, not the DB). The only DB
  change is one nullable column, `tenants.theme` (migration `0030_tenant_theme`, applied
  by `npm run prisma:migrate` / the runtime control-plane migrator). NULL = default =
  the tenant's own branding colours. **Adding a new theme is a code change only** — a new
  entry in `THEMES`, no migration, no endpoint. A downgrade auto-reverts a now-locked
  theme to default at read time (no job). Gate: `npm run e2e:tenant-themes`.

---

## 6. Monitoring & observability

- **Health:** `GET /health` → `{ ok, status: ok|degraded, services: { gateway, nats, core, database } }`.
  `ok` = liveness (process up); `status` = readiness (Core + DB reachable over the bus).
  Use `ok` for liveness probes and `status==ok` for readiness/LB checks.
- **NATS:** monitoring UI at `nats:8222` (JetStream stats, connections).
- **Logs:** Pino structured JSON to stdout (`LOG_PRETTY=false` in prod). Collect with
  `docker logs` / a driver (Loki, Datadog, ELK) or `journald` + logrotate.
- **Metrics / Error tracking (roadmap):** expose `/metrics` (Prometheus) on
  gateway+core and add Sentry DSNs (`SENTRY_DSN`) to gateway + frontend. Grafana
  dashboards: API latency, error rate, NATS queue depth, DB connections.

---

## 7. Backups & recovery

**Off-site (whole cluster, point-in-time, uploaded files):** pgBackRest to Cloudflare R2, off until
configured. Setup, activation checklist and every recovery procedure: `deploy/backup/README.md`.
It needs EduScola's own PostgreSQL cluster: `deploy/postgres/README.md`.
What production runs, and how to go back to the previous release: `deploy/release/README.md`.
The local dumps below stay as they are.

`scripts/backup.sh` runs `pg_dump` with daily/weekly/monthly rotation (keeps 7/4/12),
optionally uploading to S3 (`S3_BUCKET`). Schedule via cron:

```cron
0 2 * * *  cd /opt/eduscola2 && ./scripts/backup.sh >> /var/log/eduscola-backup.log 2>&1
```

**Restore:**
```bash
gunzip -c /var/backups/eduscola/daily/eduscola-YYYYMMDD-HHMMSS.sql.gz \
  | docker compose exec -T postgres psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"
```
The Postgres data lives in the named volume `pgdata` — snapshot it too if you use
volume-level backups.

---

### Changing the Redis password

The instance `redis-server@eduscola2` (port 6380, this machine only) serves production and dev. Redis accepts both
passwords during the change, so queued jobs are not interrupted. Use a separate SSH session, and one shell for all of it:
the passwords stay in its variables and are never displayed.
```bash
export PORT=6380 CONF=/etc/redis/redis-eduscola2.conf
FILES="/root/eduscola2-prod.config.cjs /root/eduscola/eduscola2/.env /root/eduscola2-ai-import/.env"   # links to .env need nothing
export OLD=$(sed -n 's/^requirepass //p' $CONF | tr -d '"') NEW=$(openssl rand -hex 32)
printf 'ACL SETUSER default >%s\n' "$NEW" | REDISCLI_AUTH=$OLD redis-cli -p $PORT          # OK: both work now
perl -pi -e 's/\Q$ENV{OLD}\E/$ENV{NEW}/g if /requirepass|redis:/' $CONF $(readlink -f $FILES | sort -u)
REDISCLI_AUTH=$NEW redis-cli -p $PORT ping                                                  # PONG
```
Restart production **from its configuration file** (a plain `pm2 restart` keeps the old address), and dev:
```bash
pm2 startOrRestart /root/eduscola2-prod.config.cjs --update-env && pm2 save
pm2 restart eduscola2-backend eduscola2-worker-email eduscola2-worker-pdf eduscola2-worker-import eduscola2-worker-report
```
Once a sign-in and a PDF export work, refuse the old password:
```bash
printf 'ACL SETUSER default <%s\n' "$OLD" | REDISCLI_AUTH=$NEW redis-cli -p $PORT
REDISCLI_AUTH=$OLD redis-cli -p $PORT ping                                                  # must fail
unset OLD NEW
```
Snapshots taken before the change contain the old password.

## 8. Scaling

The app is **stateless** behind the JWT and the bus, so it scales horizontally:

```bash
docker compose -f docker-compose.yml up -d --scale gateway=3 --scale core=2
```

- Multiple **gateways** sit behind Caddy (add them to the upstream / use Docker's
  built-in DNS round-robin, or a dedicated LB).
- Multiple **core** instances share the NATS queue group, so RPCs load-balance
  across them automatically; JetStream gives at-least-once event delivery.
- **Postgres** is the one stateful component — scale it with a managed service or
  streaming replicas + PgBouncer when needed.

---

## 9. CI/CD

- `.github/workflows/ci.yml` — typecheck + boundaries + e2e (in-memory bus,
  throwaway Postgres) on every push/PR.
- `.github/workflows/deploy.yml` — on push to `main`: gates → build & push the
  `gateway`/`core`/`web` images to GHCR → SSH to the VPS → `docker compose pull && up -d`.
  Requires repo secrets: `SSH_HOST`, `SSH_USER`, `SSH_KEY`, `DEPLOY_DIR`.

---

## 10. Post-deploy verification

```bash
# 1. TLS + health on the API subdomain
curl -s https://api.eduscola.com/health | jq '.status'      # "ok"

# 2. Subdomain routing → the SPA loads on a tenant subdomain
curl -sI https://iteam.eduscola.com | grep -i '200\|content-type'

# 3. Tenant isolation via subdomain (a token for tenant A on B's subdomain → 403)
#    (exercised by `npm run e2e:subdomain` locally)

# 4. Point the e2e suite at a dedicated test tenant / staging URL and run it.
```

---

## 11. Multi-tenant infrastructure libraries

Phase 15 layered proven libraries over the tenancy core. Everything here is
additive: default behavior is identical to before, and plugins still depend
only on `@eduscola/contracts`.

### Tenant configuration (nestjs-config)

Per-tenant provisioning settings live in YAML, loaded at startup by
`nestjs-config` (namespace `tenant-config`, loader `config/tenant-config.ts`):

- `config/tenant-defaults.yml` — settings every NEW tenant starts from
  (`timezone`, `locale`, optional `dbHost` hint for ops).
- `config/tenant-overrides.yml` — per-tenant-code overrides, merged over the
  defaults (e.g. `sunrise_academy: { timezone: America/New_York }`).

Resolution at registration: explicit request value → override → default → UTC.
Values are PERSISTED onto the control-plane tenant row at provisioning time;
editing YAML later affects only future tenants. Ship the `config/` directory
with the core image (it is read from the process working directory).

### Migrations (umzug + Prisma)

Two complementary tracks:

- **Plugin-manifest migrations** now run through the umzug-backed
  `MigrationService` (`up`/`down`/`pending`/`executed`), storing history in the
  SAME `control_plane.migration_ledger` as before — `MigrationRunner` is a
  stable façade over it, so provisioning and plugin enablement are unchanged.
  Manifest migrations MAY now declare `down` SQL for emergency rollback
  (`migrations.down(tenantId, manifest)` reverts the last applied one; a
  migration without `down` refuses loudly). Verified by `npm run e2e:migrations`.
- **Prisma migrations** remain the schema source of truth + fan-out mechanism
  (`npm run prisma:migrate`, see `prisma/README.md`). The two share no state:
  Prisma tracks per-schema `_prisma_migrations`, umzug tracks the plugin ledger.

### Tenant metadata caching (node-cache)

`TenantCacheService` (core) fronts the hottest control-plane RPCs:

| Cached                              | TTL  | Invalidated by                       |
|-------------------------------------|------|--------------------------------------|
| `getSubscription` (tier/limits/features) | 60s  | `updateSubscription` (tenant-wide flush) |
| `checkFeature` verdicts             | 60s  | `updateSubscription`                 |
| tenant row (`getTenantById`/branding) | 5min | `updateTenantBranding`, deprovision |

`checkLimits` is deliberately NOT cached — it embeds live usage counts that
enforce plan caps. Null tenant rows are never cached. The cache is per-process;
in a multi-replica core deployment TTLs bound staleness at 60s/5min for reads
served by a replica that didn't take the write (writes themselves are always
consistent — they go to the DB). Verified (incl. >80% hit ratio) by
`npm run e2e:cache`.

### Per-tenant connection pooling (pg-pool) — opt-in

`TENANT_POOLING=true` gives each tenant a dedicated pool of
`TENANT_POOL_MAX` (default 5) connections, created lazily and closed on
deprovision/shutdown. Leave it OFF (default, shared pool) unless you run many
(~100+) concurrently active tenants, and size
`tenants × TENANT_POOL_MAX < max_connections` on Postgres.

## 12. Production go-live runbook (iTeam University)

The final checklist to take the platform live. **The destructive/outward-facing
steps (real credentials, `docker compose up -d` on the live box, and the
wipe-and-load of real data) are run by an operator on the VPS — never
automatically — and only AFTER a verified backup.** Security hardening is turned
on via `.env.production` (see `.env.production.template`).

### 12.1 Pre-flight (on a dev/CI box)
```bash
npm ci
npm run build            # typecheck — must be clean
npm run boundaries       # dependency rules — must be clean
# Full regression (48 suites incl. security/MFA/SSO). Needs Postgres.
for s in e2e $(node -e "s=require('./package.json').scripts;console.log(Object.keys(s).filter(k=>k.startsWith('e2e:')&&k!=='e2e:nats').join(' '))"); do npm run $s || { echo \"FAILED: $s\"; break; }; done
```
All must pass before deploying.

### 12.2 Configure secrets (on the VPS)
```bash
cp .env.production.template .env.production
# Fill EVERY <PLACEHOLDER>: AUTH_SECRET, DATA_ENCRYPTION_KEY (openssl rand -hex 32),
# DATABASE_URL (+ migration_user), Brevo, Google/Microsoft OAuth, PUBLIC_DOMAIN…
```
> ⚠️ **Back up `DATA_ENCRYPTION_KEY` off-box.** With `ENCRYPTION_AT_REST=true`,
> losing it makes encrypted fields unrecoverable. `.env.production` is gitignored.

### 12.3 Deploy the stack
```bash
docker compose --env-file .env.production \
  -f docker-compose.yml -f deploy/security/docker-compose.hardening.yml \
  up -d --build
docker compose ps            # all services healthy
```

### 12.4 Verify health
```bash
curl -s https://api.eduscola.com/health | jq
# → { "ok": true, "status": "ok", "services": { "gateway":"ok","core":"ok","database":"ok","nats":"ok" } }
```
`status: "ok"` means core + database are reachable. `degraded` → check
`docker compose logs core postgres`.

### 12.5 Data migration for iTeam University — REVERSIBLE
The wipe-and-load replaces the `iteam_university` tenant's data. **Take a full,
encrypted backup first; keep it until the new data is verified.**
```bash
# 1. BACKUP (mandatory — the rollback point)
docker compose exec -T postgres pg_dump -U postgres eduscola \
  | gpg --symmetric --cipher-algo AES256 -o backup_$(date +%Y%m%d_%H%M%S).sql.gpg

# 2. MIGRATE (schema first, then the data loader you used before)
npm run prisma:migrate          # applies control 0015/0016/0017 + tenant migrations
#    then run the iteam data-load step for the iteam_university tenant.

# 3. VERIFY (see 12.6) BEFORE deleting the backup.
```
**Rollback** (if verification fails):
```bash
gpg -d backup_<ts>.sql.gpg | docker compose exec -T postgres psql -U postgres eduscola
```
Full-stack rollback to before any security work: `git checkout 1cf9ddf` and redeploy.

### 12.6 Verify logins (admin, teachers, students)
- Admin: sign in at `https://app.eduscola.com` (or `iteam_university.eduscola.com`).
  With `MFA_ENFORCED=true`, first login prompts MFA enrolment within the 7-day grace.
- Spot-check a teacher and a student account (password reset from Settings →
  "Reset a user's password" if a migrated account has no known password).
- `EMAIL_VERIFICATION_ENFORCED=true`: newly created accounts must click the
  emailed link before first sign-in.

### 12.7 Post-deploy hardening (host, one-time)
```bash
sudo bash deploy/security/ufw-setup.sh
sudo cp deploy/security/sshd_config.hardened /etc/ssh/sshd_config.d/10-hardening.conf && sudo systemctl reload ssh
sudo cp deploy/security/fail2ban/jail.local /etc/fail2ban/jail.local
sudo cp deploy/security/fail2ban/filter.d/eduscola-auth.conf /etc/fail2ban/filter.d/ && sudo systemctl restart fail2ban
```
Put the origin behind Cloudflare (proxy + WAF + rate limit) per SECURITY-HARDENING §2.2.

## Monitoring & observability

The full observability stack (Prometheus, Grafana, Sentry, Loki, Uptime Kuma,
Alertmanager) is documented in **MONITORING.md** and ships as an opt-in overlay.

Deploy runbook additions:
1. In `.env.production` set `PROMETHEUS_ENABLED=true`, `PROMETHEUS_NAMESPACE=eduscola`,
   a strong `METRICS_TOKEN`, `GF_SECURITY_ADMIN_PASSWORD`, and (optionally) the
   `SENTRY_DSN` / `VITE_SENTRY_DSN` and alert secrets.
2. Bring up the overlay:
   `docker compose -f docker-compose.yml -f docker-compose.monitoring.yml --env-file .env.production --profile monitoring up -d`
3. Verify `/metrics` is reachable from Prometheus:
   `curl -H "Authorization: Bearer $METRICS_TOKEN" http://gateway:4010/metrics | head`
   (and `http://core:4011/metrics`).
4. Verify Grafana is collecting data: open `:3000`, log in, check the
   **EduScola — API** dashboard shows request-rate data (target UP in
   Prometheus → Status → Targets).
5. `npm run e2e:monitoring` sanity-checks the `/metrics` output + config files.

## Production deploy (deploy.sh)

`./deploy.sh` at the repo root is the ONE deploy script. It targets this
host's live layout — nginx serving the SPA from `/var/www/test.admin.iteam.courses`,
pm2 running the gateway as `eduscola2-prod` on 127.0.0.1:4020, system Postgres —
and does: config check -> `npm install` -> prisma migrate of the DEV database
(`.env`) -> typecheck -> build web + backoffice -> **migrate the PROD database**
-> rsync -> `pm2 restart` -> wait for `/health`. It is idempotent; run it after every change.

The prod migration (step 4d) runs `npm run prisma:migrate` and then
`npm run years:sync`, using the `MIGRATOR_DATABASE_URL` from the PM2 ecosystem
file (the `app_migrator` role, which owns every prod table). It refuses to go
on, and so does not restart, if that URL is missing, is the app's own URL, or
is dev's. It then checks that every active prod tenant records the newest
tenant migration as applied. It runs after the typecheck, so a broken tree never
touches prod, and before the restart, so new code never meets an old schema.
Before this step existed (2026-11-09 to 2026-11-19), nothing migrated prod, and
each deploy that shipped a migration broke a page ("column … does not exist").

`scripts/redeploy.sh` (called by the AI Fixer watcher) forwards to it, so there
is exactly one deploy path.

### Prerendered public pages (French and English)

Step 4c (`scripts/prerender.mjs`) renders every public route in the system
Chromium (driven through Playwright) and writes `<route>/index.html` (French,
the clean URL) and `<route>/index.en.html` (English, the `?lang=en` address
that canonical, hreflang and the sitemap give). The browser HYDRATES these pages
instead of rebuilding them — see the header of `scripts/prerender.mjs` and
`canHydrate` in `apps/web/src/main.tsx`.

**Prerendered English pages — nginx change APPLIED to prod 2026-11-30**
(`/etc/nginx/sites-available/eduscola.net`, www server only; backup of the
previous vhost at `/root/eduscola.net.nginx.bak-2026-11-30`). nginx ignores the
query string on its own, so without it `?lang=en` is answered with the French
file and crawlers that do not run JavaScript (most AI/answer-engine crawlers)
read French at the English address. The change, for any new host:

```nginx
# http {} level, once:
map $arg_lang $prerender_lang { en .en; default ""; }

# in the SPA location, instead of `try_files $uri $uri/index.html $uri/ /index.html;`
try_files $uri $uri/index$prerender_lang.html $uri/index.html $uri/ /index.html;
```

then `nginx -t && systemctl reload nginx`. A route without an English copy falls
through to the French file. `scripts/nginx-spa-shell.sh` accepts this form of
the fallback as well as the plain one.

### Production configuration — where PUBLIC_DOMAIN / TENANT_SUBDOMAINS come from

**The PM2 ecosystem file `/root/eduscola2-prod.config.cjs` is the source of
truth** for the production app (`eduscola2-prod`). `.env` in the repo is the
**dev** stack's file: dev runs on loopback with `PUBLIC_DOMAIN=` empty on
purpose, and prod only falls back to `.env` (via dotenv) for variables PM2 does
not set. An empty `.env` `PUBLIC_DOMAIN` is therefore expected and not a
conflict. Do not copy the prod domain into `.env`, because that would switch
the dev stack to subdomain mode.

What prod actually runs with is decided at restart: `pm2 restart <app>
--update-env` does **not** re-read the ecosystem file. It keeps the process's
saved env and merges the deploy shell's environment over it. Step 1 of
`deploy.sh` (`scripts/check-deploy-config.mjs`) computes that effective value
(a deploy-shell export, else the running process, else the file on a first
start). It fails on:

- an empty `PUBLIC_DOMAIN`;
- a `PUBLIC_DOMAIN` other than the domain the SPA is built for (`BASE_DOMAIN`);
- a non-boolean `TENANT_SUBDOMAINS`;
- an ecosystem-file edit that was never applied.

The SPA's `VITE_TENANT_SUBDOMAINS` is baked from the same value. The check
only proves configuration. Whether `{slug}.eduscola.net` resolves and has a
certificate is DNS/TLS (see "Tenant slug hostnames"), and is not tested by it.

To apply an edited ecosystem file deliberately (this restarts the app):

```bash
pm2 startOrReload /root/eduscola2-prod.config.cjs --only eduscola2-prod --update-env
pm2 save
```

### Node.js

Target: **Node.js 24 LTS** (`.nvmrc`). Supported range (`package.json`
`engines.node`): `^22.12.0 || >=24.0.0`, which is what the installed dependency
tree declares. `@prisma/streams-local` (pulled in by `prisma` → `@prisma/dev`)
requires node >=22. Prisma 7.8 itself accepts ^20.19, ^22.12 or >=24. That
package only backs `prisma dev` (a local Prisma Postgres) and is never run here:
our URLs are plain `postgresql://`. Its `bun >=1.3.6` engine is therefore
irrelevant, and Bun is not needed. Node 20 reached end-of-life on 2026-04-30.

Production is pinned to a project-specific Node, `/opt/node24` (installed beside
the system `/usr/bin/node`, which the host's other apps keep using). The pin is the
`interpreter` field in `/root/eduscola2-prod.config.cjs`. `deploy.sh` reads that
field and puts its directory first on PATH for its own run, so a plain
`./deploy.sh` builds with the app's Node. No shell profile or system setting is
involved.

Step 1b of `deploy.sh` (`scripts/check-node-runtime.mjs`) fails when the deploy
shell's or the pm2 app's Node is outside that range. It also fails when the two
are different majors, because native modules such as argon2 are compiled by the
deploy's `npm install` and loaded by the app. To deploy deliberately on the
current runtime while the upgrade is pending (Prisma's floor 20.19 still
applies):

```bash
ALLOW_UNSUPPORTED_NODE=1 ./deploy.sh
```

Upgrading the server is a manual, planned change. The dev stack (`eduscola2-backend`)
and prod (`eduscola2-prod` and its workers) share ONE checkout and ONE
`node_modules`, so they must move together:

```bash
# 1. install Node 24 next to the current one (e.g. nvm, or the NodeSource 24.x repo)
# 2. with Node 24 first on PATH, in /root/eduscola2:
npm ci                                   # rebuilds native modules (argon2) for Node 24's ABI
npm run build && npm run test:deploy-preflight
# 3. restart every eduscola2 pm2 process on Node 24, e.g.
pm2 startOrReload /root/eduscola2-prod.config.cjs --update-env   # prod app + workers
pm2 startOrReload ecosystem.config.js --update-env               # dev stack
pm2 save
# 4. confirm: pm2 jlist shows node_version 24.x for eduscola2-prod, then ./deploy.sh
```

Verified in an isolated worktree on Node 24.22.0 (2026-10-19): `npm ci` with no
EBADENGINE warnings, `prisma generate`, the backend typecheck, boundaries, the
web and backoffice builds, `admin:typecheck`, `test:ui:typecheck`, argon2, and
`e2e:statistics`, `e2e:grades` and `e2e:scoping` against the isolated
`eduscola2_e2e_ui` database. The live processes still run Node 20.19.6.

### Super Admin backoffice — https://admin.test.admin.iteam.courses

The platform-owner control panel (`apps/admin`) is served publicly at
**https://admin.test.admin.iteam.courses**. **No SSH tunnel is required any
more**; the old tunnel still works and is documented below as a fallback.

Access is enforced by the API, not by the web server. `/admin/*` is guarded by
`AuthGuard` + `SuperAdminGuard`, which demands an `isSuperAdmin` JWT claim, so
serving the SPA publicly exposes no data: a logged-out visitor sees the login
screen, and a tenant Admin — however privileged inside their own tenant — gets
**403** on every backoffice route. The flag is set manually, never at
registration: `npm run bootstrap:super-admin -- <email>` (takes effect at the
user's next login).

Layout:

| Piece | Value |
| --- | --- |
| vhost | `/etc/nginx/sites-available/eduscola-backoffice-public` |
| document root | `/var/www/eduscola-backoffice` (same bundle as the loopback vhost) |
| API | `/api/` → `127.0.0.1:4020`, same-origin, so no CORS is involved |
| TLS cert | `test.admin.iteam.courses-wildcard` (`*.test.admin.iteam.courses`) |
| DNS | `admin.test.admin.iteam.courses` A → `144.91.111.53`, Cloudflare, **DNS-only** |
| session | `ADMIN_JWT_EXPIRY=900` (15 min) in `/root/eduscola2-prod.config.cjs` |

**Why a wildcard cert.** `*.iteam.courses` covers only ONE label, so it does not
cover this 4th-level name — and Let's Encrypt **refuses** to issue a single cert
for `admin.test.admin.iteam.courses` ("Disallowed identifier … too many
subdomain labels indicative of recursive on-demand issuance"). The wildcard
`*.test.admin.iteam.courses` *is* permitted, and is what the vhost uses. Reissue
with the same DNS-01 method as the other certs:

```bash
certbot certonly --dns-cloudflare \
  --dns-cloudflare-credentials /root/.secrets/cloudflare.ini \
  --cert-name test.admin.iteam.courses-wildcard -d '*.test.admin.iteam.courses'
```

Keep the Cloudflare record **DNS-only (grey cloud)**: proxying it would put
Cloudflare's Universal SSL in front, which likewise does not cover a 4th-level
name.

**Hardening available (all env-gated, currently off).** Now that the panel is
public, consider setting these in `/root/eduscola2-prod.config.cjs`:

- `ADMIN_IP_ALLOWLIST=1.2.3.4,5.6.7.8` — refuse `/admin` from any other IP,
  checked before auth. Note the operator IP on this host rotates (see the
  firewall runbook), so an allow-list will need maintenance.
- `ADMIN_REQUIRE_MFA=true` — a super admin without MFA active is refused.
  Enrol TOTP **before** enabling, or the owner is locked out of their own panel.
- `ADMIN_RATE_LIMIT=60` — requests/min for the aggressive `/admin` bucket.

`deploy.sh` verifies on every run that `https://admin.test.admin.iteam.courses/`
serves and that an anonymous `GET /api/admin/stats` returns **401** — the deploy
FAILS if that route ever answers anything else, so a regression that unguards
the panel cannot ship silently.

**Loopback fallback** (unchanged, still deployed): the
`eduscola-backoffice-local` vhost binds `127.0.0.1:8081` only —
`ssh -L 8081:127.0.0.1:8081 root@<server>`, then http://localhost:8081.

## Stripe webhook

Production does not use the dev Stripe CLI listener (`eduscola2-stripe-listen`).
Nginx on `www.eduscola.net` proxies only `location ^~ /api/` to
`http://127.0.0.1:4020/` and strips the `/api` prefix. The gateway route is
`POST /billing/stripe/webhook` (no global prefix). The URL that reaches that
route is:

`https://www.eduscola.net/api/billing/stripe/webhook`

`https://www.eduscola.net/billing/stripe/webhook` is served by the static SPA
and will not verify a Stripe signature. Do not register that path.

The same `/api/` strip exists on `admin.eduscola.net` and the tenant wildcard.
Register the `www` URL above, not a tenant host.

Events the handler applies:

- `checkout.session.completed` — link the Stripe customer. The tier does not change here.
- `invoice.payment_failed` — set `past_due`. The paid tier and academic rows stay. Access remains full until `subscription_expires_at`.
- `customer.subscription.created` and `customer.subscription.updated` — apply a known price while `active` or `trialing`. A renewal is an `updated` event that stays `active` and moves the period end; that restores full access. A second subscription id for a school that already has a live one is cancelled in Stripe and does not replace the stored plan.
- `customer.subscription.deleted` — record `canceled` and the period end. The tier is not moved to a free Starter plan. Academic rows are not deleted. Full access continues until the period end, then for `BILLING_GRACE_DAYS` (default 30), then only students, teachers, classes, courses, programs and modules (export stays on students).

`invoice.paid` is not a separate handler. Recovery after a failed payment is `customer.subscription.updated` with status `active`.

Schools with no `stripe_customer_id` are legacy. They keep their current tier until a Checkout links them. Do not treat them as expired.

### Activation checklist

Do this only when production billing is explicitly turned on. Sandbox keys stay off the production process until that decision.

1. Apply control-plane migrations `20261218180000_stripe_billing` and `20261218190000_stripe_event_order` on `eduscola2_prod` via `./deploy.sh` step 4d. A pm2 restart alone does not migrate.
2. Put `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, the six `STRIPE_PRICE_*` ids, and `BILLING_GRACE_DAYS` (optional, default 30) in `/root/eduscola2-prod.config.cjs`. Keep using the Stripe **test** account until a live account is a separate decision. `EDUSCOLA_DEPLOYMENT=local` never calls Stripe.
3. In the Stripe Dashboard, add one endpoint for `https://www.eduscola.net/api/billing/stripe/webhook` and the events listed above. Put that endpoint's signing secret in `STRIPE_WEBHOOK_SECRET` in the production process environment. The CLI listener secret is not a Dashboard secret.
4. Do not start `eduscola2-stripe-listen` on the production host.
5. Restart `eduscola2-prod` only as part of that activation. Confirm an unsigned POST to the `/api/billing/stripe/webhook` URL returns 400, not the SPA.
6. Confirm a legacy school (null `stripe_customer_id`) still has its previous features.

### Paid self-service registration

`/register` on the main site takes a new institution through email confirmation
and Stripe Checkout; the school is provisioned by core once Stripe confirms the
payment (signed webhook, or core reading the Checkout Session back with the
secret key). The browser's return from Checkout is never treated as payment.
Backoffice: **Registrations** in the admin console (retry / cancel; audited).

Before deploying it:

1. Migration `20261220120000_self_registration` (table `registrations`) is applied by `./deploy.sh` step 4d.
2. Add these events to the Dashboard endpoint, beside the ones above: `checkout.session.expired`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`. (`checkout.session.completed` is already there.)
3. **Check which Stripe keys production actually loads.** `/root/eduscola2-prod.config.cjs` sets no `STRIPE_*` and no `EDUSCOLA_ENV_FILE`, and `loadDotenv` fills every unset key from the repository `.env` (shared cwd), which holds the **sandbox** keys. Without explicit values in the prod config, production would sell sandbox subscriptions and create real schools from them. Set the intended keys (or explicit empty values to keep billing and registration closed) in the prod config.
4. `FREE_REGISTRATION` must stay unset in production: `POST /auth/register` then answers 403 and the paid flow is the only public way to create a school.
5. `PUBLIC_APP_URL` (`https://www.eduscola.net`) is where Stripe returns and where the confirmation link points; `{code}.eduscola.net` workspace URLs need `TENANT_SUBDOMAINS=true`.

### Rollback

1. Disable or delete the Dashboard webhook endpoint. Stripe then stops delivering events. Academic schemas are not dropped by this code.
2. Remove `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, and `STRIPE_PUBLISHABLE_KEY` from the production process environment.
3. Restart `eduscola2-prod` only when that rollback was requested. Checkout and the portal then report that billing is not configured. Stored tiers, caps, and academic rows stay as they are.
4. Leave the `stripe_*` columns in place. Dropping them is not part of rollback.

