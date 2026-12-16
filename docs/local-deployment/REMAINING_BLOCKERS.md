# Remaining blockers

The success criterion for this phase is met in the isolated suite: a fresh PostgreSQL database, runtime control-plane initialization, one school and its administrator, sign-in, RBAC, a student row, local files, one plugin activation, a file-backed job, and backup/restore, with Redis, MinIO, Brevo, Sentry, and Anthropic blank. Cloud code paths were not rewritten. The running cloud processes were not restarted, so they have not loaded this code.

These items are still open. None of them is a reason to add an installer, a license server, or a second codebase in this phase.

## Phase 2 (desktop) — what this file used to call a blocker

`npm run build:standalone` compiles the backend to `dist/` and rewrites `@eduscola/*` to relative JavaScript. `deploy/local/start-local.sh` runs `node dist/apps/server/src/dev.js`. It does not use ts-node. Local mode does not read the repository `.env`, and nestjs-config does not reload it when `EDUSCOLA_DEPLOYMENT=local` is already set in the process. `/health` reports `jobs=local` while the file worker is running, even if `REDIS_URL` is set. The desktop client is the sibling project `eduscola-desktop`. It was built and unit-tested on this Linux machine. It was not launched in a window. Windows and macOS were not built or run.

## Mandatory to operate a local install

- Node.js to run the compiled server. `.nvmrc` is `24`. This machine ran `v24.22.0`. `npm run local:server` is still the ts-node entry for development. A customer machine needs Node and the production `node_modules` next to `dist/`. The compile step does not vendor dependencies.
- PostgreSQL on loopback, plus `pg_dump` and `pg_restore` for the backup scripts (this machine: PostgreSQL 16.16 client tools).
- A superuser or `CREATEDB` role once, to create the database. The app role checked here has `rolcreatedb=false`. `deploy/local/postgres/init.sh` expects to run as the local Postgres superuser. It was not executed on this VPS.
- `npm install` needs a network (or a vendored `node_modules`) once, before the first start. The tested runtime path does not.

## CI

`e2e:local-deployment` is registered in `package.json`. The CI shard discovers `apps/server/src/*.e2e.ts` and fails if the script is missing, so the suite is not skipped. The suite always creates its database with `sudo -n -u postgres`. A runner without passwordless sudo and without another way to create `eduscola2_local_phase1` will fail this suite. It does not try the application role first. It also needs `pg_dump` and `pg_restore`.

## Not proven equivalent

- Runtime control-plane migrations (62 entries, through `0062_account_per_school`) are what local startup applies. `prisma/control/migrations` has 27 directories through the same account-per-school change. `prisma migrate` was not run on the isolated database. Do not treat the two as proven identical.
- The e2e registers 8 plugins. `dev.ts` registers the full host list. That list was typechecked by `npm run build` (exit 0 after the migrate-before-register edit) and was not booted plugin by plugin.
- `npm run local:server` was not left running as a daemon. The e2e does not execute `dev.ts`. The order in `dev.ts` now matches the order the e2e needed (migrate, then register).
- The SPA gateway config was typechecked and not loaded in a browser.
- Live health on `127.0.0.1:4010` and `127.0.0.1:4020` is the previous process. Both returned `database: ok` and did not include the new fields. Restarting them was intentionally not done.

## Optional integrations that stay external

When the operator leaves them unset, the ERP boots without them. Turning the feature on requires the integration (or a local substitute):

| Feature | Needs |
|---|---|
| Mail delivery, including password-reset mail | SMTP or Brevo. Otherwise log-only, `transported: false`. The repository `.env` has `MAIL_ENABLED` set; a local env file must not inherit that if the operator expects otherwise. The e2e logged `MAIL_ENABLED=false`. |
| BullMQ | `REDIS_URL`. If it is non-empty, health reports `jobs=redis` even though the local file worker still starts. Leave it empty for the file queue. |
| MinIO | `STORAGE_DRIVER=s3` or MinIO variables when not in local mode. Local mode uses the filesystem unless `STORAGE_DRIVER` forces another driver. |
| Split gateway and core | `EVENT_TRANSPORT=nats`. The combined process uses the in-memory bus. |
| AI assistant and import extraction | `ANTHROPIC_API_KEY`. Calls fail closed. |
| Error reporting | `SENTRY_DSN`. |
| Web push | `VAPID_*`. |
| Teams / SSO | Those client secrets. |
| DOCX/PDF rendering | Local LibreOffice (`soffice`) and Chromium. Not on the sign-in path. Not part of the local foundation suite. |

No call to a central EduScola API is required for the path the suite ran.

## Product decisions that are easy to misread

- The first local school is tier `LOCAL_SUBSCRIPTION_TIER`, default `enterprise`, with an entitlement per registered plugin. Only the starter set is activated. This is local-only. Cloud registration stays on the starter tier and does not receive that grant. There is no billing call.
- The first user is a school Admin. Super-admin bootstrap is still `npm run bootstrap:super-admin`.
- `dev.ts` uses port `3000` when `GATEWAY_PORT` is unset. The env template sets `4010`. Operators must set it.
- File modes are best-effort. `chmod` errors are ignored so Windows can store files. The data directory's ACL is then the customer's control.
- `pg_restore --clean` may exit non-zero on benign "does not exist" warnings. `restore.mjs` treats connection, authentication, missing-database, and `FATAL` errors as fatal and otherwise continues. The e2e checked the row and the file, not a silent `pg_restore`.

## Out of scope (not blockers for this phase)

MSI/EXE installer, licensing, subscription billing, marketplace payments, automatic updates, cross-installation synchronization, database replication, and a new desktop application.
