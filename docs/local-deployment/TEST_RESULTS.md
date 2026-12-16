# Test results

Commands run in this workspace during the local-deployment work. Outputs below are copied from those runs. Nothing here was pointed at production data. `eduscola2` and `eduscola2_prod` were not migrated, dumped, or restored. PM2 was not restarted. `deploy/local/postgres/init.sh` was not executed.

## Runtime and database probe

Recorded before the suite:

```text
source_db=eduscola2
host=localhost
loopback=true
maintenance=postgres user=eduscola2_user createdb=false
/usr/bin/pg_dump
pg_dump (PostgreSQL) 16.16 (Ubuntu 16.16-0ubuntu0.24.04.1)
/usr/bin/pg_restore
v24.22.0
24
```

`.nvmrc` is `24`. The app role cannot `CREATE DATABASE`. The e2e creates the throwaway database as the local Postgres superuser (`sudo -n -u postgres`, `current_user=postgres`).

Migration lists (count only, no migrate):

```text
runtime_count 62
runtime_first 0001_tenants
runtime_last 0062_account_per_school
prisma_count 27
prisma_first 0_init
prisma_last 20261214180000_account_per_school
```

Repository `.env` key presence, values not printed: `REDIS_URL`, `EVENT_TRANSPORT`, and `MAIL_ENABLED` are set. `STORAGE_DRIVER` and `EDUSCOLA_DEPLOYMENT` are absent.

## Unit tests

```text
npm run test:local-deployment
```

`ts-node -r tsconfig-paths/register apps/core/src/setup/local-foundation.test.ts`

```text
✔ deployment mode defaults to cloud and rejects an unknown value (5.836274ms)
✔ local config refuses a missing secret, a short key, the production database, and data inside the install directory (2.380812ms)
✔ local public URL does not fall back to the hosted address (0.52858ms)
✔ file tokens bind one key and expire (3.506327ms)
✔ storage keys are tenant scoped and cannot escape the root (1.146494ms)
✔ local filesystem storage isolates tenants and is not world-readable (63.590717ms)
✔ storage driver follows the deployment unless STORAGE_DRIVER forces it (1.241531ms)
✔ a local job file survives a new queue and runs once (70.935275ms)
ℹ tests 8
ℹ pass 8
ℹ fail 0
ℹ duration_ms 167.5977
```

These tests do not boot Nest and do not open PostgreSQL. They do not cover the setup service's "count users before the token" check. The e2e covers that.

## Isolated local installation

```text
npm run e2e:local-deployment
```

`ts-node -r tsconfig-paths/register apps/server/src/local-deployment.e2e.ts`

Database `eduscola2_local_phase1`, data directory `/tmp/eduscola-local-e2e-YaFxYU`. Both were removed at the end of the run. The suite sets `EDUSCOLA_DEPLOYMENT=local`, `STORAGE_DRIVER=local`, `EVENT_TRANSPORT=memory`, `YEAR_SCHEMAS=false`, `TENANT_SUBDOMAINS=false`, and blanks `REDIS_URL`, `BREVO_API_KEY`, `MAIL_HOST`, `SENTRY_DSN`, and `ANTHROPIC_API_KEY` so a later dotenv load cannot refill them from the repository `.env`. It deletes `LOCAL_ALLOW_PUBLIC_REGISTER`, `PASSWORD_POLICY`, `ADMIN_EMAIL_VERIFICATION_ENFORCED`, `EMAIL_VERIFICATION_ENFORCED`, `RATE_LIMIT`, and `CSRF_ORIGIN_CHECK`.

The process logged `MAIL_ENABLED=false — mail disabled, running in log-only mode`, applied control-plane migrations from `0001_tenants` onward, started `local file worker`, and registered `control-plane RPC` `operations: 99`.

Final result: `26/26 checks passed`.

```text
✓ PASS  setup token file exists and is not a default password
✓ PASS  health reports database, local deployment, local storage and local jobs
✓ PASS  setup is required on an empty database
✓ PASS  weak or common password is rejected
✓ PASS  setup without the token is rejected
✓ PASS  setup creates the school and its administrator
✓ PASS  setup cannot be run a second time
✓ PASS  public registration is closed
✓ PASS  wrong password is rejected
✓ PASS  administrator can sign in
✓ PASS  default roles exist
✓ PASS  administrator can create a teacher account
✓ PASS  a teacher cannot administer roles
✓ PASS  students require a session
✓ PASS  administrator can create a student
✓ PASS  the student is listed for this school
✓ PASS  starter plugins are enabled
✓ PASS  a bundled plugin can be activated offline
✓ PASS  local file download requires the token and returns the bytes
✓ PASS  a forged file token is rejected
✓ PASS  background job completes without Redis and is stored on disk
✓ PASS  backup writes a dump outside the application directory
✓ PASS  restore command finishes
✓ PASS  sign-in and the student survive a restart and a restore
✓ PASS  the restored file is readable after restart
✓ PASS  the finished job is still on disk after restart
```

Plugins registered in this suite: students, teachers, courses, classes, programs, modules, payments, blog. The host's full plugin list in `dev.ts` was not each started here. The suite boots `PlatformModule` and `GatewayModule` itself. It does not execute `apps/server/src/dev.ts`. `npm run local:server` was not left running.

Earlier attempts on the same suite, before the fixes, are not the result:

- `24/26` failed `health reports database, local deployment, local storage and local jobs` and `setup cannot be run a second time`.
- `25/26` failed the health check. The body was `jobs: "redis"` because `REDIS_URL` had been deleted and Nest's dotenv refill restored it from `.env`. The product health rule was left as written. The suite now assigns `REDIS_URL=''`.
- Setup returned 401 on the second call when the token file was already gone. `complete()` now checks the user count before the token, and the re-run passed `setup cannot be run a second time`.

After the green run, `SELECT datname … WHERE datname IN ('eduscola2_local_phase1','eduscola2','eduscola2_prod')` returned:

```text
eduscola2
eduscola2_prod
```

## Typecheck and boundaries

After the `dev.ts` change that runs `runControlPlane` before plugin registration in local mode:

```text
npm run build
```

Exit code 0 (33.39s). Output:

```text
Plugin database boundary passed (55 source files checked).
```

`tsc --noEmit` produced no errors (the script is `db-boundaries && tsc --noEmit`).

Earlier, after the control-plane RPC type fix and before the setup-service count check and the `dev.ts` order move:

```text
npm run web:typecheck && npm run admin:typecheck && npm run boundaries
```

```text
> tsc --noEmit -p apps/web/tsconfig.json
> tsc --noEmit -p apps/admin/tsconfig.json
✔ no dependency violations found (510 modules, 2797 dependencies cruised)
```

Those three projects do not import `local-setup.service.ts` or `dev.ts`. An earlier `npm run build` also exited 0 before those two edits. The build cited first in this section is the one that typechecks them.

`npm run test:unit` was not run as a whole. `test:unit` now ends with `npm run test:local-deployment`, so a future unit run includes the eight tests above. The full e2e matrix and Playwright were not run.

## Phase 2 checks

`npm run test:local-deployment` — 11 passed, 0 failed. The three new checks cover job health, refusal of the repository `.env`, and plugin-package signatures.

`npm run test:migration-consistency` — runtime 62 migrations (`0001_tenants` through `0062_account_per_school`), Prisma 27 folders (through `20261214180000_account_per_school`). Both histories contain `account_per_school`. They are not the same list.

`npm run test:loaded-plugins` — 34 manifests validated, the same list in `dev.ts` and `main.ts`. This imports the plugins. It does not boot Nest or open PostgreSQL.

`node scripts/smoke-standalone-local.mjs` — compiled `dist/apps/server/src/dev.js` on database `eduscola2_local_phase2` (created and dropped). Health was `deployment=local`, `jobs=local`, `storage=local`, `database=ok`. `GET /setup/status` returned `setupRequired: true`. `deploy/local/backup.mjs` exited 0. After the run, `eduscola2` and `eduscola2_prod` were still present and `eduscola2_local_phase2` was not. The hosted processes were not restarted.

`node deploy/local/plugin-registry/registry.mjs --port 4799 --data /tmp/eduscola-registry-phase2` listened on `127.0.0.1` only, returned 3 signed catalog entries, and was stopped. It was not exposed on a public address.

The desktop suite `dotnet test` on Linux (.NET 10.0.405) passed 8 tests. `dotnet build` of the Avalonia project succeeded. The window was not opened. No Windows or macOS build was produced.

## Cloud processes (read-only)

The dev gateway on port 4010 and the production gateway on port 4020 were not restarted. Both health responses were:

```json
{"ok":true,"status":"ok","service":"eduscola2-gateway","services":{"gateway":"ok","nats":"ok","core":"ok","database":"ok"}}
```

Those processes are still the previous build. They do not show `deployment`, `storage`, or `jobs`. This check shows they were still answering. It is not a regression run of the new code.

## Not verified in a browser

`/eduscola-config.js` is linked from `apps/web/index.html` and `apps/admin/index.html`. Web and admin typecheck passed. No browser session loaded the config or signed in through the SPA.
