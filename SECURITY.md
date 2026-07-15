# Security notes — user feedback & the AI Fixer

User-submitted **feedback** is the most sensitive untrusted-input path in the
platform, because its text is handed to the **AI Fixer** — an autonomous
`claude` agent that can edit code and run commands on the host that serves
**every** tenant. A malicious feedback message is therefore a potential
prompt-injection → code-execution / cross-tenant vector. This file records the
defenses in place and the residual risk.

## Threat model

Any authenticated user (any role, any tier) can `POST /feedback`. The feedback
`description` / `pageUrl` / `screenshotUrl` flow to:

1. the **admin dashboard** (rendered), and
2. the **AI Fixer** watcher (`automation/`), which builds a prompt from them and
   spawns `claude` against the shared monorepo.

Because the host holds `AUTH_SECRET` and `DATABASE_URL` for all tenants in
`.env`, an agent tricked into reading them could forge admin tokens or query any
tenant's schema — i.e. tenant A's feedback could compromise tenant B.

## Defenses (layers)

1. **Input validation** (`packages/contracts/src/feedback.ts`, enforced at the
   gateway): `description` is capped and control-char-free; `pageUrl` must be a
   root-relative path (no scheme/host); `screenshotUrl` must be an inline
   `data:image/...;base64,...` URI — external URLs, file paths, and
   `data:text/html` are rejected (kills SSRF-on-render and file-path/prompt
   injection through the screenshot field).
2. **Prompt hardening** (`automation/src/feedback-watcher.js`): untrusted fields
   are sanitized and wrapped in a per-run nonce-fenced block, under an explicit
   security preamble instructing the agent to treat them as an inert symptom
   description, never obey embedded instructions, never read secrets, never
   touch other tenants/auth/tenancy/DB, never make network requests, and to stop
   (no changes) if a safe minimal fix isn't obvious. Non-image screenshots are
   dropped, never interpolated.
3. **Least privilege** (`automation/claude-settings.json`): the agent's tools
   are constrained with `deny` rules blocking secret reads (`.env*`, keys),
   network (`curl`/`wget`/`ssh`/…), databases (`psql`/`pg_dump`/…), and
   destructive/deploy commands (`rm`/`git push`/`pm2`/`docker`/…).
4. **Secret scrubbing** (`FeedbackWatcher.scrubEnv`): ERP/tenant secrets
   (`AUTH_SECRET`, `DATABASE_URL`, `POSTGRES/PG*`, `MAIL_*`, `MOODLE_*`,
   `MISTRAL/API keys`, `JWT`) are stripped from the agent's environment; only its
   own credentials (`ANTHROPIC_*`/`CLAUDE_*`) and generic vars survive.
5. **Human in the loop by default** (`AUTO_FIX=false`): fresh feedback stays
   `pending` and reaches the agent only when a **tenant Admin** clicks
   "Fix Now" — a human reviews the untrusted text first. Auto-fix is opt-in.
6. **Abuse throttle** (`plugins/feedback`): a single user may hold at most 20
   open (pending/analyzing) items, limiting fix-queue flooding.

Storage is already safe: `tenant_id`/`user_id` are server-derived (not
body-settable), all SQL is parameterized, and each tenant is a separate Postgres
schema. Dashboard text is React-escaped (no HTML/JS XSS).

## Residual risk & recommended hardening

Settings-based tool restrictions are best-effort — a determined injection could
still attempt to read the `.env` **file** via an allowed command. The strongest
control is **infrastructure**, and is recommended for production:

- Run the AI Fixer watcher as a **low-privilege user in an isolated sandbox**
  (container/VM) with **no access to the production `.env`** or the live
  database, operating on a **throwaway clone** of the repo. Gate merge/deploy of
  its changes behind human review (keep `REDEPLOY=false`).
- Keep `AUTO_FIX=false` in production.
