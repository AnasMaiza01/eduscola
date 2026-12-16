# Architecture audit — local and cloud

Audit of the repository as it stands for a self-contained Local installation of the same product that already runs hosted. No second ERP was added. Cloud behaviour is the default when `EDUSCOLA_DEPLOYMENT` is unset.

## 1. Backend and frontend

- `packages/contracts` and `packages/bus` are shared leaves. The bus is in-memory unless `EVENT_TRANSPORT=nats`.
- `apps/core` owns Postgres, the control plane, plugin runtime, migrations, mail, and storage. It does not import plugins.
- `apps/gateway` is the HTTP front door. It has no database. It calls core over the bus.
- `apps/server/src/dev.ts` is the process PM2 runs (`npm run dev:server` and `npm run local:server`). It hosts gateway and core in one process. `apps/server/src/main.ts` is the core-only host.
- `apps/web` and `apps/admin` are separate React/Vite SPAs. They do not import `@eduscola/contracts`. API calls go through `gatewayBase()` / `adminGatewayBase()`.
- Business modules live in `plugins/*`. A plugin registers with `PluginRuntime` and talks to other plugins over the bus. Tenant data lives in schema `t_<tenantId>`.

## 2. Control plane and tenant provisioning

Control-plane tables (tenants, users, roles, entitlements, plugin registry, migration ledger) live in schema `control_plane`. Runtime SQL is parameterized. Prisma is the schema source of truth for hosted deploys; the process that actually boots a fresh database applies `apps/core/src/migrations/control-plane.migrations.ts` through `MigrationRunner.runControlPlane()`.

`ProvisioningService.createTenantWithAdmin` creates the tenant schema, seeds Admin/Manager/Teacher/Student, inserts the first user, and activates the starter plugins. Local setup calls that method, then sets `LOCAL_SUBSCRIPTION_TIER` (default `enterprise`) and grants an entitlement for every plugin registered in the process. Only the existing starter set is activated. Other plugins stay off until an Admin installs them. There is no call to a central EduScola service.

Public `POST /auth/register` still creates a school in cloud mode. In local mode it returns 403 unless `LOCAL_ALLOW_PUBLIC_REGISTER=true`.

## 3. PostgreSQL, Prisma, and migrations

One Postgres database per installation. Tenant isolation is `search_path` to `t_<tenantId>`, checked after it is set. Local mode refuses database name `eduscola2_prod`.

Two migration mechanisms exist (known gap, DATA-01):

- Runtime list: 62 control-plane migrations, `0001_tenants` through `0062_account_per_school`. This is what a local process applies on startup.
- Prisma: `prisma/control/migrations` (27 directories, latest `20261214180000_account_per_school`) plus `prisma/tenant`. `./deploy.sh` applies these on the hosted servers. A local process does not shell out to `prisma migrate`.

Plugin tables are created by each plugin's own migration list when the tenant is provisioned or when a plugin is installed. The isolated test applied both the control-plane list and the students, teachers, courses, classes, programs, modules, payments, and blog migrations on an empty database.

## 4. Authentication, JWT, and RBAC

Passwords are argon2 hashes. The gateway hashes; only the hash crosses the bus. JWT is HS256 with `AUTH_SECRET` (local mode requires at least 32 characters). Roles are the four seeded school roles. `FeatureGuard` checks the subscription tier and the role's view/write lists. `RolesGuard` restricts `/roles` and `/users` to Admin. The first local administrator is a school Admin, marked `email_verified` so sign-in does not wait for mail. A platform super-admin is still created only by `npm run bootstrap:super-admin`.

There is no default local password. Cloud/dev still seeds `admin` / `admin` only when `EDUSCOLA_DEPLOYMENT` is not `local` and `NODE_ENV` is not `production`.

## 5. File and object storage

`uploadFile`, `downloadFile`, `getFileUrl`, and `deleteFile` choose an adapter at call time:

1. `STORAGE_DRIVER=s3|local|none` wins.
2. Otherwise local deployment uses the filesystem.
3. Otherwise MinIO is used when `MINIO_ENDPOINT`, `MINIO_ACCESS_KEY`, and `MINIO_SECRET_KEY` are set.
4. Otherwise storage is unconfigured (`none`), which is the previous fallback.

Every driver rejects a key that is not `<tenantId>/<rest>` or that contains `..`. Local files live under `LOCAL_FILES_DIR` or `LOCAL_DATA_DIR/files`, mode `0640` where the OS allows it. Local download URLs are HMAC tokens (`packages/bus/src/file-token.ts`) served by `GET /storage/object`. S3 URLs stay presigned. The hosted MinIO path is unchanged.

## 6. Background jobs and external services

The HTTP process does not require Redis. BullMQ workers (`worker:*`) remain optional and still use Redis when an operator runs them. Local mode starts `LocalWorkerService`, which drains JSON files in `LOCAL_DATA_DIR/jobs` every 2 seconds, including jobs left `running` by a crash. The email handler uses `MailService`. With no Brevo key and no SMTP host, mail is logged and the job completes with `transported: false`.

`GET /health` reports `jobs=redis` when `REDIS_URL` is non-empty, otherwise `jobs=local` in local mode, otherwise `not_configured`. Setting `REDIS_URL` does not stop the local file worker.

Outbox relay stays in-process on the combined server. Cache is in-process (`node-cache`), not Redis.

## 7. Plugin registry and initialization

`PluginRuntime.register` validates the manifest and upserts the plugin row. Per-tenant install, activate, and migrate are unchanged. Local setup does not bump a manifest version and does not contact a marketplace server. Activation of an entitled plugin is a database write in the school's own control plane.

`apps/server/src/dev.ts` registers the full host plugin list. The isolated test registered eight of them and activated `blog` after setup, with no network call.

## 8. Environment variables and secrets

`loadDotenv` fills only keys that are still unset. If `EDUSCOLA_ENV_FILE` is set, that file is the only file read, so a local install does not inherit the repository `.env`.

`assertLocalCoreConfig` runs before listen in local mode. It requires `DATABASE_URL`, `AUTH_SECRET` (≥ 32), `DATA_ENCRYPTION_KEY` (≥ 32), an absolute `LOCAL_DATA_DIR`, and a valid `LOCAL_SUBSCRIPTION_TIER`. It forces `ENCRYPTION_AT_REST=true`. When `EDUSCOLA_INSTALL_DIR` is set, `LOCAL_DATA_DIR` must be outside it. No secret has a shipped default. The setup token is 32 random bytes, written mode `0600`, and is not logged.

## 9. Cloud URLs and infrastructure

`publicAppBaseUrl` uses `PUBLIC_APP_URL` when set. Local mode with nothing set uses `http://127.0.0.1:5180`. Cloud mode keeps the previous fallback `http://144.91.111.53:5180` so existing hosted mail links do not change. That address is not used for database access.

The web and admin SPAs load `/eduscola-config.js` before the module. An empty `gatewayUrl` keeps today's API base (`VITE_GATEWAY_URL`, or `http://localhost:4010` on the web app, or same-origin `/api` on the admin app). `same-origin` uses the page origin.

## 10. Startup, deployment, and database initialization

Hosted deploy remains `./deploy.sh` (Prisma migrate, build, PM2 restart). This work does not call it.

Local startup is `EDUSCOLA_ENV_FILE=... npm run local:server` (or `deploy/local/start-local.sh`). On `EDUSCOLA_DEPLOYMENT=local` the combined server migrates the control plane before plugin registration, writes the setup token, skips the demo school, and enables Nest shutdown hooks. Cloud startup of `dev.ts` does not call `runControlPlane` and still seeds `acme` only as it did before.

## Dependency classification

| Dependency | Class | What local does |
|---|---|---|
| Node.js 24 (`.nvmrc`) | Required locally | Process runtime. Backend stays on `ts-node`. |
| PostgreSQL | Required locally | Own database, control plane, and tenant schemas. |
| `AUTH_SECRET`, `DATA_ENCRYPTION_KEY` | Required locally | JWT and field encryption. No defaults. |
| Filesystem under `LOCAL_DATA_DIR` | Required locally | Files, jobs, setup token, backups. |
| In-memory bus | Required locally | Default. NATS is not contacted. |
| argon2, JWT, RBAC, plugin runtime | Required locally | Unchanged business code. |
| Prisma CLI migrate on boot | Replaceable with local implementation | Runtime `runControlPlane` plus plugin migrations initialize a fresh database. Prisma remains the hosted deploy path. |
| MinIO / S3 | Replaceable with local implementation | Filesystem adapter. S3 remains when `STORAGE_DRIVER=s3`. |
| Redis / BullMQ | Optional integration | Not used by the local HTTP process. File queue replaces it for the email job. |
| Brevo / SMTP | Optional integration | Log-only when unset. Mail is not delivered until configured. |
| NATS | Optional integration | In-memory bus in the combined process. |
| Anthropic API | Optional integration | AI features stay off without a key. |
| Sentry | Optional integration | No-op without `SENTRY_DSN`. |
| Web Push (VAPID) | Optional integration | Off without `VAPID_*`. |
| Microsoft Teams / SSO | Optional integration | Unchanged, unused when unset. |
| LibreOffice and Chromium | Optional integration | Document rendering only. Not required to sign in or store files. |
| Public registration and hosted billing | Cloud-only | Local register is closed. No license or payment server. |
| `deploy.sh` PM2 restart of the hosted stack | Cloud-only | Not invoked. |
| One Postgres cluster shared by every customer | Requires redesign | Out of scope. Each install owns its database. No sync. |
| MSI/EXE installer | Requires redesign | Not in this phase. Scripts and service strategy only. |

## Decision recorded before implementation

A local school defaults to tier `enterprise` and is entitled to the bundled plugins. A starter tier would hide grades and the rest of the professional/enterprise modules, and there is no subscription service on the customer's machine. Plugins other than the starter set still start inactive. Cloud registration is unchanged and stays on the starter tier.
