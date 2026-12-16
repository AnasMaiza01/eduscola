# Local setup

How to boot one EduScola installation on a machine that has its own PostgreSQL. These steps were prepared in this repository. They were not executed against the databases already on this VPS (`eduscola2`, `eduscola2_prod`). Do not point `DATABASE_URL` at either of those.

There is no installer binary in this phase. The process is the existing combined server, `apps/server/src/dev.ts`, started with `npm run local:server`.

## Layout

| Path | What it holds |
|---|---|
| Application directory (`EDUSCOLA_INSTALL_DIR`, example `/opt/eduscola`) | This repository, `node_modules`, built `apps/web/dist` and `apps/admin/dist`. |
| Customer data (`LOCAL_DATA_DIR`, example `/var/lib/eduscola` or `C:\ProgramData\EduScola`) | Env file, `files/`, `jobs/`, `setup-token`, `setup-complete.json`, `backups/`. |

`assertLocalCoreConfig` refuses to start when `LOCAL_DATA_DIR` is inside `EDUSCOLA_INSTALL_DIR`. On Windows, keep the env file under `ProgramData`, not under the install folder.

## 1. Runtime

`.nvmrc` is `24`. This workspace was running Node `v24.22.0`. `package.json` `engines` is `^22.12.0 || >=24`.

```bash
node deploy/local/check-runtime.mjs
```

The script exits 0 when the running Node major matches `.nvmrc`.

The backend is executed with `ts-node`. `npm run build` typechecks; it does not emit a server bundle. A Windows service therefore needs the repository and `node_modules`, plus Node 24.

## 2. Environment file

Copy the template outside the application directory and replace every `CHANGE_ME`. Do not commit the filled file.

```bash
cp deploy/local/eduscola.local.env.example /var/lib/eduscola/eduscola.env
```

Generate the two secrets (32 bytes, hex):

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Put one value in `AUTH_SECRET` and another in `DATA_ENCRYPTION_KEY`. There is no default password anywhere in the template.

Required keys: `EDUSCOLA_DEPLOYMENT=local`, `DATABASE_URL` (loopback host, database name other than `eduscola2` and `eduscola2_prod`), `AUTH_SECRET`, `DATA_ENCRYPTION_KEY`, `LOCAL_DATA_DIR`, `EDUSCOLA_INSTALL_DIR`. `LOCAL_SUBSCRIPTION_TIER` defaults to `enterprise` when unset. `GATEWAY_PORT` in the template is `4010`. If it is unset, `dev.ts` still defaults to `3000` (the historical cloud default). Set it.

Leave `REDIS_URL`, `BREVO_API_KEY`, `MAIL_HOST`, `ANTHROPIC_API_KEY`, `SENTRY_DSN`, and `VAPID_*` unset for an offline install. An empty assignment is safer than deleting a key from a file the process will read: Nest's config loader calls `dotenv` and does not override a key that is already set, but a missing key is filled from the env file.

Start with `EDUSCOLA_ENV_FILE` so the repository `.env` (hosted Redis, mail, and database) is not loaded:

```bash
deploy/local/start-local.sh /var/lib/eduscola/eduscola.env
```

That script exports `EDUSCOLA_DEPLOYMENT=local` and `EDUSCOLA_ENV_FILE`, then runs `npm run local:server`.

## 3. PostgreSQL

Create the role and database on the customer machine only. See `DATABASE_INITIALIZATION.md`. Linux:

```bash
set -a
source /var/lib/eduscola/eduscola.env
set +a
sudo -u postgres deploy/local/postgres/init.sh
```

Windows, from an elevated prompt, after PostgreSQL's `psql` is on `PATH`:

```powershell
$env:DATABASE_URL = 'postgres://eduscola_local:CHOOSE_ONE@127.0.0.1:5432/eduscola_local'
powershell -File deploy\local\windows\init-postgres.ps1
```

Both scripts refuse a non-loopback host, an empty password, and the database names `eduscola2` and `eduscola2_prod`. Neither script was run on this VPS.

## 4. Build the frontends

```bash
deploy/local/build-local.sh
```

This runs `npm run build`, `web:typecheck`, `admin:typecheck`, then `npm run build` in `apps/web` and `apps/admin`. Outputs:

- `apps/web/dist`
- `apps/admin/dist`

Before serving, set the gateway in the built `eduscola-config.js` (source copies live in `apps/web/public/` and `apps/admin/public/`):

```javascript
window.__EDUSCOLA_CONFIG__ = { gatewayUrl: "http://127.0.0.1:4010" };
```

`same-origin` uses the page origin. An empty `gatewayUrl` keeps the previous defaults: web `VITE_GATEWAY_URL` or `http://localhost:4010`, admin `VITE_GATEWAY_URL` or `/api`. The empty default file is what a hosted build should keep. This SPA path was typechecked. It was not exercised in a browser.

## 5. First run

Start the server as in step 2. On an empty `users` table the process:

1. Applies the runtime control-plane migrations (`MigrationRunner.runControlPlane`) before plugin registration.
2. Registers the bundled plugins.
3. Writes `LOCAL_DATA_DIR/setup-token` with mode `0600` and logs the path. It does not log the token.

```bash
curl -sS http://127.0.0.1:4010/setup/status
```

On a fresh local database the body has `setupRequired: true`. Cloud mode returns `setupRequired: false` and `POST /setup` is 404.

Read the token from the file (do not paste it into a ticket) and create the school. `institutionCode` becomes the tenant id and must match `^[a-z][a-z0-9_]{0,40}$`. The password is checked in the gateway: active policy, at least 12 characters, the common-password list, and it must not equal the email. Only the argon2 hash crosses the bus. Nest's default for `@Post()` is **201**.

```bash
TOKEN=$(cat /var/lib/eduscola/setup-token)
curl -sS -D - -X POST http://127.0.0.1:4010/setup \
  -H "content-type: application/json" \
  -H "X-Setup-Token: $TOKEN" \
  -d '{"institutionName":"North School","institutionCode":"north_school","adminEmail":"admin@north.example","adminPassword":"CHOOSE-A-UNIQUE-ONE-1","adminFullName":"School Admin"}'
```

Success body: `{ "ok": true, "tenantId", "userId", "role", "email" }`. No session is returned. Sign in:

```bash
curl -sS -X POST http://127.0.0.1:4010/auth/login \
  -H "content-type: application/json" \
  -d '{"email":"admin@north.example","password":"CHOOSE-A-UNIQUE-ONE-1","tenantId":"north_school"}'
```

The response is `{ token, user: { userId, tenantId, school, role } }`. The role is the school Admin, not a super-admin. `npm run bootstrap:super-admin` stays a separate manual step and is not required to use the school.

A second `POST /setup` returns **409** once any user exists, including when the token file is already gone. A wrong token on an empty database returns **401**. A weak password returns **400**. Public `POST /auth/register` returns **403** unless `LOCAL_ALLOW_PUBLIC_REGISTER=true`.

The first school is stored at `LOCAL_SUBSCRIPTION_TIER` (template: `enterprise`) because there is no billing service. Each registered plugin receives an entitlement. Only the usual starter set is activated. Other plugins stay inactive until an Admin installs them from the marketplace screens, which do not call out to a payment service.

## 6. Windows service (not an installer)

`deploy/local/windows/service.ps1` does not download Node, PostgreSQL, or NSSM.

With NSSM already installed:

```powershell
powershell -File deploy\local\windows\service.ps1 -EnvFile C:\ProgramData\EduScola\eduscola.env -Nssm C:\Tools\nssm.exe
```

That registers `node` with `node_modules\ts-node\dist\bin.js` and `-r tsconfig-paths/register apps/server/src/dev.ts`, environment `EDUSCOLA_DEPLOYMENT=local` and `EDUSCOLA_ENV_FILE`, restart on exit, automatic start.

Without NSSM the script creates a scheduled task `EduScola` that runs `deploy\local\windows\run-eduscola.cmd` at startup. The cmd wrapper requires `EDUSCOLA_ENV_FILE`, checks the Node major, and runs `npm run local:server`.

## 7. Shutdown and persistence

Local `dev.ts` calls `app.enableShutdownHooks()`. Postgres data stays in the cluster data directory. Files, job JSON, and backups stay under `LOCAL_DATA_DIR`. Restarting the process does not re-open setup after the first user exists. A leftover `setup-token` is removed on the next boot when users already exist.

## What this VPS session did not do

`npm run local:server` was not left running here. The isolated proof is `npm run e2e:local-deployment`, which boots the same gateway and core modules against a throwaway database and drops it. See `TEST_RESULTS.md`.
