// PM2 config for the AI Fixer watcher (the AutoFeed pattern):
//   pm2 start automation/ecosystem.config.cjs
// or use scripts/start-automation.sh. AUTH_SECRET is read from the repo .env.
module.exports = {
  apps: [
    {
      name: 'eduscola-ai-fixer',
      script: 'src/index.js',
      cwd: __dirname,
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '300M',
      env: {
        NODE_ENV: 'production',
        API_URL: 'http://localhost:4010',
        PROJECT_PATH: require('path').join(__dirname, '..'),
        POLL_INTERVAL: 10000,
        TENANTS: 'acme',
        // SECURITY: keep auto-fix OFF. Feedback stays 'pending' until a tenant
        // Admin explicitly triggers a fix (human review of untrusted text before
        // the agent runs). Only set 'true' if you accept unattended agent runs.
        AUTO_FIX: 'false',
        REDEPLOY: 'false',
      },
    },
  ],
};
