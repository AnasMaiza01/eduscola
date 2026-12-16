# Implementation plan

The smallest change that makes one codebase boot as Cloud or Local. Implemented in this phase. Not a rewrite.

## Decisions

1. `EDUSCOLA_DEPLOYMENT` unset or `cloud` is today's hosted behaviour. `local` is the new mode. Anything else throws.
2. No `if (local)` inside plugin business logic. Adapters live in storage, the local worker, setup, startup, and the public URL helper.
3. A local installation gets its own Postgres database and its own `LOCAL_DATA_DIR`. It does not call the hosted API.
4. First school: existing `createTenantWithAdmin`, then tier `LOCAL_SUBSCRIPTION_TIER` (default `enterprise`), then an entitlement per registered plugin. Starter plugins are the only ones activated automatically.
5. No default password. A one-time token file gates `POST /setup`. After the first user exists, setup returns 409.
6. Files: keep MinIO. Add a filesystem adapter behind the same four functions. Tenant key rules apply to both.
7. Jobs: keep BullMQ for operators who run it. Add a file queue that starts only in local mode.
8. `EDUSCOLA_ENV_FILE` is the local env file and disables the fallback to the repo `.env`.
9. Customer data is outside `EDUSCOLA_INSTALL_DIR` when that variable is set.
10. Windows: scripts and a service strategy. No MSI.

## What landed

| Piece | Where |
|---|---|
| Mode, config guard, public URL | `packages/bus/src/deployment.ts` |
| Env file selection | `packages/bus/src/config.service.ts` |
| File HMAC token | `packages/bus/src/file-token.ts` |
| Storage key + filesystem + driver switch | `apps/core/src/lib/storage-key.ts`, `local-file-storage.ts`, `storage.ts` |
| File job queue and worker | `apps/core/src/jobs/` |
| First-run service | `apps/core/src/setup/local-setup.service.ts` |
| RPCs: setup status, complete setup, download object; health fields | `apps/core/src/control-plane/control-plane.rpc.ts` |
| Gateway setup and download | `apps/gateway/src/setup/`, `apps/gateway/src/storage/` |
| Local register closed; demo seed skipped | `auth.controller.ts`, `apps/gateway/src/main.ts`, `apps/server/src/dev.ts`, `apps/server/src/main.ts` |
| Runtime API origin | `apps/web/src/gateway-url.ts`, `apps/admin/src/api.ts`, `public/eduscola-config.js` |
| Env template, backup, restore, Postgres init, Windows service notes | `deploy/local/` |
| Tests | `apps/core/src/setup/local-foundation.test.ts`, `apps/server/src/local-deployment.e2e.ts` |

## Order of work that was required

1. Audit the real boot path (`dev.ts` is the hosted process), storage, Redis, and mail.
2. Add the mode and the guards before any listen.
3. Add adapters without changing plugin SQL.
4. Prove a fresh database: the e2e creates `eduscola2_local_phase1`, migrates, runs setup, and drops that database.
5. Fix the combined server so local migrations run before plugin registration. Registration writes the plugin row into `control_plane`, which does not exist on an empty database.

## Explicitly not done

- MSI or EXE installer.
- License server, billing, marketplace payments.
- Automatic updates.
- Sync or replication between installations.
- A new desktop shell.
- Restart of the running dev (port 4010) or production (port 4020) processes.
- `./deploy.sh`.
- Running `deploy/local/postgres/init.sh` against this machine's existing databases.

## Later phases (not scheduled here)

An installer would copy the built web/admin assets, a pinned Node runtime, and the repo or a packaged `node_modules`, then run the Postgres script and `npm run local:server` under NSSM. It would not add a second application. Updates would replace the install directory and leave `LOCAL_DATA_DIR` in place.
