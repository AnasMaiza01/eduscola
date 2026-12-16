# Security considerations

Local mode reuses the existing password hashing, JWT, RBAC, and tenant isolation. The new surface is the setup API, the filesystem store, the file queue, and the local env file.

## Secrets and configuration

- No default password is shipped. The env template uses `CHANGE_ME` placeholders. Setup rejects a missing or weak password before any user row is written.
- `AUTH_SECRET` must be at least 32 characters. JWT stays HS256.
- `DATA_ENCRYPTION_KEY` must be at least 32 characters. Local startup sets `ENCRYPTION_AT_REST=true`. Passwords remain argon2; the encryption key is for field encryption already in core.
- `EDUSCOLA_ENV_FILE` is read instead of the repository `.env`. A local install that starts without it on a hosted checkout will load hosted `DATABASE_URL`, `REDIS_URL`, and mail settings. `start-local.sh` and the Windows wrappers set the variable.
- `loadDotenv` does not override keys already present. Nest's config loader calls `dotenv` again during init. Deleting `REDIS_URL` from the process environment lets that second load refill it. An offline install keeps optional integrations unset in the local env file.
- Backup `manifest.json` stores the database name and a timestamp. It does not store the URL or the secrets.
- Local startup throws if the database name is `eduscola2_prod`. Init scripts also refuse `eduscola2`. That is a guard, not a substitute for file permissions on the env file.

## First-run setup

- `GET /setup/status` and `POST /setup` exist so a machine with no user can be initialized. Cloud `GET` returns `setupRequired: false` without a query. Cloud `POST` is 404 (`local setup is not available`).
- The token file is `LOCAL_DATA_DIR/setup-token`, mode `0600`. The log line is the path only.
- Comparison is SHA-256 then `timingSafeEqual`. The token may be the `X-Setup-Token` header or `setupToken` in the body. Gateway CORS `allowedHeaders` includes `X-Setup-Token`.
- The password is validated and hashed in the gateway. Core accepts a hash, not the password. Policy: the active password policy, `blockCommon: true`, minimum length at least 12, and the password must not equal the email. The common list includes values such as `password`, `admin`, and `eduscola`.
- Authority is `count(users) > 0`. After the first user, setup returns 409 even if the token is missing, wrong, or still on disk. Two callers serialize on `pg_advisory_lock(842611037)`.
- The token file is removed after the user exists. A later boot removes a leftover token when users already exist. A partial failure that created the user and left the token still returns 409 on retry.
- The first admin is marked `email_verified` so sign-in does not wait on mail that a local machine may not send. That user is the school Admin created by `createTenantWithAdmin`, not a super-admin.
- Public `POST /auth/register` is 403 in local mode unless `LOCAL_ALLOW_PUBLIC_REGISTER=true`.
- Setup does not return a JWT. The operator uses `POST /auth/login`.

## Authentication and RBAC

Unchanged: argon2, school-scoped accounts (`getAccount(email, tenantId)`), feature tier plus role permissions, `ScopeService`. The e2e checked wrong-password 401, admin login, the four default roles, admin-created teacher, teacher 403 on `GET /roles`, and anonymous 401 on `GET /students`.

`ADMIN_EMAIL_VERIFICATION_ENFORCED` was unset in the e2e. When that flag is on, admin verification is still required for accounts that are not verified. The first local admin is verified at setup.

Rate limiting and the origin check stay opt-in (`RATE_LIMIT`, `CSRF_ORIGIN_CHECK`). A customer who exposes the gateway beyond loopback should turn those on and set `GATEWAY_HOST` only behind a firewall. The template binds `127.0.0.1`.

## Tenant isolation

- Tenant id rule is unchanged: `^[a-z][a-z0-9_]{0,40}$`. Schema `t_<id>`. SQL stays parameterized.
- Storage keys must be `<tenantId>/<rest>`. `assertStorageKey` rejects `..`, backslash, empty, absolute, and keys longer than 512 characters. The same check runs for the filesystem and for MinIO.
- Files are stored under `LOCAL_DATA_DIR/files/<tenantId>/…`. The unit test checked that the written file mode has no other-access bits (`mode & 0o007 === 0`). `chmod` failures are ignored so Windows can still store the file; NTFS permissions are then the operator's responsibility on the data directory.
- Download is `GET /storage/object?token=`. The token is an HMAC over the key, with a 15 minute default lifetime. A forged token is 404. This is the local replacement for an S3 presigned URL. The route is unauthenticated, as a presigned URL is. `DeletedTenantGuard` already skips anonymous requests.

## PostgreSQL

- Init scripts require a loopback host and revoke `PUBLIC` connect on the new database.
- `pg_hba.snippet.conf` is documentation. It is not applied automatically. A customer should not add `0.0.0.0/0`.
- The app role used for the isolated test could not `CREATE DATABASE`. That is the intended split: superuser once at install, app role afterwards.
- Backup and restore pass `DATABASE_URL` to `pg_dump` / `pg_restore` as an argument. Do not log the command line on a shared machine.

## Jobs and mail

The local worker writes JSON under `LOCAL_DATA_DIR/jobs` and does not import Redis. With no Brevo key and no SMTP, or with `MAIL_ENABLED=false`, mail is log-only and the job completes with `transported: false`. Password-reset mail is not delivered in that configuration. Do not enable public self-service password reset on an offline box unless SMTP is configured.

## What was not changed

Hosted `GET /health` on the already-running processes (ports 4010 and 4020) was not restarted. Those processes do not yet include the new health fields. Their responses stayed `{ ok, status, service, services: { gateway, nats, core, database } }`.

No production migration was run. No production environment variable was edited.
