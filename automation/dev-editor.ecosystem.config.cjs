// PM2 config for the Dev Editor service (DEV stack only):
//   ./scripts/start-dev-editor.sh   /   ./scripts/stop-dev-editor.sh
//
// Kept SEPARATE from ecosystem.config.cjs (the AI Fixer watcher) on purpose:
// `pm2 start <file>` starts every app in the file, and the two tools have
// different trust models — the watcher runs untrusted end-user feedback behind
// a review queue, the editor runs a signed-in Admin's request immediately.
// Starting one must never silently start the other. AUTH_SECRET is read from
// the repo .env by the service itself.
module.exports = {
  apps: [
    {
      name: 'eduscola2-dev-editor',
      script: 'src/dev-editor.js',
      cwd: __dirname,
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '300M',
      time: true,
      env: {
        NODE_ENV: 'development',
        PROJECT_PATH: require('path').join(__dirname, '..'),
        DEV_EDITOR_PORT: 4090,
        // The agent model. `sonnet` is the watcher's default too; raise to
        // `opus` for harder changes at a higher per-job cost.
        CLAUDE_MODEL: 'sonnet',
        // A backend change is invisible until the ts-node dev server restarts;
        // the service does it when the gates pass. Set 'false' to only report.
        DEV_EDITOR_RESTART_BACKEND: 'true',
        DEV_EDITOR_BACKEND_PM2: 'eduscola2-backend',
        DEV_EDITOR_BACKEND_HEALTH: 'http://127.0.0.1:4010/health',
      },
    },
  ],
};
