# Local and cloud architecture

One product. Two modes. `EDUSCOLA_DEPLOYMENT=cloud` (the default) keeps the hosted path. `EDUSCOLA_DEPLOYMENT=local` is a self-contained installation. An unknown value throws at startup.

Business modules do not branch on the mode. The mode is read at the edges: startup, storage adapter, job worker, setup API, public registration, and the public URL helper.

```
Browser
  apps/web or apps/admin
  gateway URL from /eduscola-config.js, else the build-time default
        |
        v
apps/gateway          (no database)
  /setup              local first-run only
  /auth /students /roles /users /administration/marketplace
  /storage/object     HMAC file token
        |  bus (in-memory in the combined process, NATS if configured)
        v
apps/core
  LocalSetupService   token + createTenantWithAdmin + tier + entitlements
  ProvisioningService unchanged
  PluginRuntime       unchanged
  storage adapter     s3 (MinIO) or local filesystem
  LocalWorkerService  file queue, started only in local mode
  MailService         Brevo, SMTP, or log-only
        |
        v
PostgreSQL            this installation's database only
control_plane + t_<tenantId>
LOCAL_DATA_DIR        files, jobs, setup-token, backups
```

## Mode selection

`packages/bus/src/deployment.ts`

- `deploymentMode()` reads the variable on each call.
- `assertLocalGatewayConfig` requires `AUTH_SECRET` of at least 32 characters.
- `assertLocalCoreConfig` also requires `DATABASE_URL`, `DATA_ENCRYPTION_KEY`, `LOCAL_DATA_DIR`, and a valid tier. It sets `ENCRYPTION_AT_REST=true`. It refuses database name `eduscola2_prod`. It refuses a data directory inside `EDUSCOLA_INSTALL_DIR`.

`loadDotenv` (`packages/bus/src/config.service.ts`) does not fill keys that are already set. `EDUSCOLA_ENV_FILE` replaces the repository `.env` entirely.

## Adapters

**Storage.** `apps/core/src/lib/storage.ts` picks the driver when a function is called. S3 stays the MinIO client. Local uses `local-file-storage.ts`. Keys go through `assertStorageKey` on every driver.

**Jobs.** Cloud workers are still the BullMQ processes and are not started by the HTTP server. Local starts `LocalWorkerService` from `PlatformModule`. The queue is `FileJobQueue` (one JSON file per job, atomic rename).

**Mail and public URL.** `publicAppBaseUrl(cloudFallback)` is the only place that knows the hosted fallback address. Callers pass the historical cloud fallback. Local never uses it unless `PUBLIC_APP_URL` is that address on purpose.

**Setup.** `LocalSetupService` is the local control-plane equivalent of "create the first school". It does not talk to another EduScola. The gateway exposes it as `GET /setup/status` and `POST /setup`. The password is checked and hashed in the gateway. Core stores the hash. Cloud `GET /setup/status` returns `setupRequired: false` without a query. Cloud `POST /setup` is 404.

## First-run

1. Process starts, migrates `control_plane`, registers plugins.
2. If `users` is empty, it writes `LOCAL_DATA_DIR/setup-token` (mode `0600`) and logs the path only.
3. `POST /setup` requires header `X-Setup-Token` or body `setupToken`, plus institution name, code, admin email, and password.
4. Password policy: the active policy, plus at least 12 characters, the common-password list, and a password that is not the email.
5. On success: tenant, Admin user, tier update, entitlement for each registered plugin, `email_verified=true`, token file removed, `setup-complete.json` written.
6. A later `POST /setup` returns 409 once any user exists, including when the token is already gone.
7. The response does not include a session. The operator signs in with `POST /auth/login`.

The database is the authority (`count(users) > 0`). The token is the proof that the caller can read the data directory. An advisory lock (`pg_advisory_lock(842611037)`) serializes two simultaneous setup calls.

## Tenancy and security that did not change

- Schema `t_<tenantId>`. Parameterized SQL. `search_path` checked.
- One account per school. Lookup is `getAccount(email, tenantId)`.
- Tier features still come from `FEATURES_MAP`. Role permissions still come from the tenant's `roles` rows.
- Gateway stays database-free. Setup and file download are RPCs (`getSetupStatus`, `completeLocalSetup`, `downloadStoredObject`). Control-plane RPC count is 99.

## Frontend

`apps/web/src/gateway-url.ts` and the admin helper in `apps/admin/src/api.ts`:

1. `window.__EDUSCOLA_CONFIG__.gatewayUrl` from `/eduscola-config.js`.
2. `same-origin` → `window.location.origin` (admin then still uses its `/api` join only when the runtime value is empty; a non-empty runtime URL is used as given).
3. Empty runtime value: web uses `VITE_GATEWAY_URL` or `http://localhost:4010`. Admin uses `VITE_GATEWAY_URL` or `/api`.

A hosted build that ships the empty default file keeps its current API origin.

## Process model

| Mode | Process | Migrations | Demo data | Shutdown hooks |
|---|---|---|---|---|
| Cloud `dev.ts` (PM2) | Combined | Not in this process (`deploy.sh`) | `acme` + dev admin, except production | Not enabled here |
| Local `dev.ts` | Combined | `runControlPlane` before plugin register | None | Enabled |
| `apps/server/src/main.ts` | Core only | Always `runControlPlane` (existing) | `acme` only when not local | Already enabled |

`npm run local:server` is `dev.ts`. Customer data is `LOCAL_DATA_DIR`, never the install directory.

## Out of scope

Licensing, billing, automatic updates, an installer binary, replication, and sync between two installations. Each database is authoritative for that installation only.
