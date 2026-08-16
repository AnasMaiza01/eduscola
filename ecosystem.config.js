// PM2 process definitions for EduScola's background job workers.
//
// WHAT THIS FILE DOES NOT DO, AND WHY: it does not start the gateway or the
// combined dev server. Those already run under PM2 today, each managed the
// way this repo already established for its environment:
//   - dev  (`eduscola2-backend`): `pm2 start npm --name eduscola2-backend --
//     run dev:server`, reading secrets from the repo's own gitignored `.env`.
//   - prod (`eduscola2-prod`): `/root/eduscola2-prod.config.cjs`, OUTSIDE the
//     repo on purpose — it carries the production DATABASE_URL/AUTH_SECRET/
//     DATA_ENCRYPTION_KEY/REDIS_URL/MINIO_* etc. in plaintext, and a file this
//     shape must never be committed (see that file's own header comment).
// Duplicating either of those into a repo-committed ecosystem.config.js would
// create a second, driftable source of truth for how the live app actually
// starts. This file only adds the 5 worker processes, which are genuinely
// new — for DEV. Production runs the same 5 workers too, but as extra `apps`
// entries appended to `/root/eduscola2-prod.config.cjs` (again: same secrets
// convention as eduscola2-prod itself, so a worker resolving to the wrong
// Redis DB index or MinIO bucket is impossible by construction).
//
// Usage (dev):
//   pm2 start ecosystem.config.js
//   pm2 save   # persist across reboots — see also `pm2 startup`
//
// Each worker is `ts-node`, matching how eduscola2-backend/eduscola2-prod
// already run (see apps/server/src/dev.ts) — this repo ships no apps/*/dist,
// so a compiled-JS process definition would not start.
const WORKERS = ['email', 'pdf', 'import', 'sync', 'report'];

module.exports = {
  apps: WORKERS.map((name) => ({
    name: `eduscola2-worker-${name}`,
    cwd: __dirname,
    script: 'npm',
    args: `run worker:${name}`,
    time: true,
    // Workers hold open connections (Redis, BullMQ) and should come back
    // after a crash, but not spin forever if the config is actually broken.
    restart_delay: 3000,
    max_restarts: 20,
  })),
};
