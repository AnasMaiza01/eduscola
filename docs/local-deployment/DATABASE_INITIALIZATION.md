# Database initialization

A local installation owns one PostgreSQL database. That database holds `control_plane` and one schema `t_<tenantId>` per school. Nothing in local startup connects to another EduScola database.

## What creates the empty database

The application role is not assumed to have `CREATEDB`. On this VPS the role in the current `DATABASE_URL` was checked and reported `createdb=false`. Creating the database is a superuser (or `CREATEDB`) step, done by the scripts below, before the Node process starts.

`deploy/local/postgres/init.sh` (Linux) and `deploy/local/windows/init-postgres.ps1` (Windows):

- Read `DATABASE_URL`. Refuse a host other than `127.0.0.1`, `localhost`, or `::1`.
- Refuse database names `eduscola2` and `eduscola2_prod`.
- Refuse a role or database that is not `^[a-z][a-z0-9_]{0,62}$`, and refuse an empty password.
- Create the login role if missing, otherwise `ALTER ROLE` the password from the URL.
- `CREATE DATABASE` with that owner when the database does not exist.
- `REVOKE ALL ON DATABASE` from `PUBLIC` and `GRANT CONNECT, TEMP` to the role.

They do not edit `postgresql.conf`. `deploy/local/postgres/pg_hba.snippet.conf` is a suggested `scram-sha-256` block for loopback only. An operator pastes it. The scripts do not apply it.

Neither init script was executed on this VPS. The isolated test created `eduscola2_local_phase1` with `sudo -n -u postgres` and set the owner to the existing app role, then dropped that database in `finally`. A later listing of `eduscola2_local_phase1`, `eduscola2`, and `eduscola2_prod` returned only `eduscola2` and `eduscola2_prod`.

## What the process applies on startup

Local `apps/server/src/dev.ts`:

1. `assertLocalCoreConfig()` before Nest listens. This requires `DATABASE_URL`, `AUTH_SECRET` (32+), `DATA_ENCRYPTION_KEY` (32+), an absolute `LOCAL_DATA_DIR` outside `EDUSCOLA_INSTALL_DIR`, and a known `LOCAL_SUBSCRIPTION_TIER`. It sets `ENCRYPTION_AT_REST=true`. It throws if the database name is `eduscola2_prod`.
2. `MigrationRunner.runControlPlane()` **before** plugin registration. Registration inserts into `control_plane.plugins`. On an empty database that schema does not exist yet. The first e2e attempt failed with `Unexpected PostgreSQL search_path: expected "control_plane", got ""` for that reason. The product order was then changed to match the test.
3. `PluginRuntime.register` for the host plugin list, then `validateRegistry()`.
4. No `acme` tenant and no `admin` / `admin` user.
5. `LocalSetupService.ensureSetupToken()` when `users` is empty.

Cloud `dev.ts` does not call `runControlPlane`. Hosted schema changes stay on `./deploy.sh`. `apps/server/src/main.ts` (core-only process) already called `runControlPlane` before plugins; local mode only skips the demo seed there.

The runner is the list in `apps/core/src/migrations/control-plane.migrations.ts`. Measured in this session:

| Source | Count | First | Last |
|---|---|---|---|
| Runtime list | 62 | `0001_tenants` | `0062_account_per_school` |
| `prisma/control/migrations` directories | 27 | `0_init` | `20261214180000_account_per_school` |

Local startup does **not** run `prisma migrate`. The fresh database in the e2e was initialized only by the runtime runner plus the migrations of the plugins that process registered. The two lists are not claimed to be identical (known gap DATA-01). Prisma remains the hosted deploy path.

Tenant schemas are created by the existing `ProvisioningService` when setup (or a later school creation) runs. The e2e school `local_school` used schema `t_local_school`.

## Health

`GET /health` needs no session. The gateway returns `{ ok, status, service, services }`. `status` is `ok` when core and the database are ok. Local responses add `deployment`, `storage`, and `jobs` when core sends them.

`jobs` is `redis` when `REDIS_URL` is non-empty, otherwise `local` in local mode, otherwise `not_configured`. A non-empty `REDIS_URL` does not stop the local file worker. To have health report `jobs=local`, leave `REDIS_URL` empty and load config through `EDUSCOLA_ENV_FILE` so a hosted `.env` cannot refill it.

The isolated run's passing health body included `deployment=local`, `storage=local`, `jobs=local`, and `database=ok`.

## Plugin tables

After `control_plane` exists, each registered plugin applies its own SQL through the existing plugin migration path. The e2e registered students, teachers, courses, classes, programs, modules, payments, and blog, and those migrations ran. The full host list in `dev.ts` is larger and was not each exercised by that suite.

`YEAR_SCHEMAS` stays off unless the operator sets it and the tenant has `tenant_year_schemas` rows. The e2e set `YEAR_SCHEMAS=false`.
