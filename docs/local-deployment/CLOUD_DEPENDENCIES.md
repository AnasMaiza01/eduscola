# Cloud dependencies

What the hosted product talks to, and whether a local installation needs it. "Cloud-only" means the hosted deployment uses it and local mode does not call it. The business modules are the same code.

## Required on the hosted deployment, and required locally too

- PostgreSQL. Hosted databases are `eduscola2` (dev) and `eduscola2_prod` (production). A local process refuses `eduscola2_prod`.
- `AUTH_SECRET` for JWT.
- Node.js. Production and this workspace run Node 24 (`.nvmrc`). The backend is `ts-node`, not a separate compiled server.

## Used when configured, not required to boot

| Variable or service | Hosted use | Local behaviour when unset |
|---|---|---|
| `MINIO_ENDPOINT`, `MINIO_ACCESS_KEY`, `MINIO_SECRET_KEY` | Private object store. URLs are presigned. | Filesystem under `LOCAL_DATA_DIR/files`. HMAC download URL. |
| `REDIS_URL` | BullMQ workers (`pdf`, `email`, `report`, `import`). The HTTP process does not import Redis. | File queue under `LOCAL_DATA_DIR/jobs`. Health reports `jobs=local`. |
| `EVENT_TRANSPORT=nats` | Optional split of gateway and core. | Combined process, in-memory bus. |
| `BREVO_API_KEY` or `MAIL_HOST` | Outbound mail. | `MailService` logs the message and returns `transported: false`. |
| `ANTHROPIC_API_KEY` | AI assistant and import extraction. | AI calls fail closed. The rest of the ERP runs. |
| `SENTRY_DSN` | Error reporting. | `initSentry` is a no-op. |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Web push. | Push stays off. |
| Teams / SSO client secrets | Optional identity providers. | Those routes do nothing useful until configured. |
| LibreOffice (`soffice`) and Chromium | DOCX/PDF rendering. | Those document routes need the binaries installed on the machine. They are not on the sign-in path. |

## Hosted-only behaviour that local mode turns off

- Demo tenant `acme` and the dev `admin` / `admin` seed in `apps/server/src/dev.ts`. Production already skipped the password when `NODE_ENV=production`. Local skips both.
- Public `POST /auth/register` creating another school. Local returns 403 unless `LOCAL_ALLOW_PUBLIC_REGISTER=true`.
- Fallback public URL `http://144.91.111.53:5180` in mail links. Local uses `PUBLIC_APP_URL` or `http://127.0.0.1:5180`.
- `./deploy.sh` migration and PM2 restart. Not part of local startup.
- Subscription checkout and marketplace payment. Out of scope. The first local school is stored as tier `LOCAL_SUBSCRIPTION_TIER` (default `enterprise`) in its own database. Nothing is billed.

## Not a runtime dependency

- The hosted IP, DNS, and TLS for `*.eduscola` domains. A local install sets `PUBLIC_APP_URL` and `WEB_ORIGIN` to its own origin.
- Any central account directory. `getAccount(email, tenantId)` reads this installation's `users` table only.
- Cross-install replication. Not implemented.

## What still needs a network after install

Nothing on the path the isolated test ran: control-plane init, first school, sign-in, RBAC, a student row, plugin activate, file upload/download, a mail job, backup, and restore.

These still need a network or a local substitute when an operator turns them on: SMTP or Brevo, an AI API, Sentry, push, Teams, SSO, and fetching npm packages to build. Document rendering needs local LibreOffice and Chromium, not the internet.
