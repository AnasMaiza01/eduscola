import { readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { FeedbackWatcher } from './feedback-watcher.js';

/**
 * AI Fixer automation entrypoint (the AutoFeed pattern). Run standalone
 * (`node src/index.js`) or under PM2 (`pm2 start ecosystem.config.cjs`).
 * All config via env; AUTH_SECRET falls back to the repo's .env.
 */

const PROJECT_PATH = process.env.PROJECT_PATH || join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const API_URL = process.env.API_URL || 'http://localhost:4010';
const POLL_INTERVAL = parseInt(process.env.POLL_INTERVAL) || 10000;
const TENANTS = (process.env.TENANTS || 'acme').split(',').map((t) => t.trim()).filter(Boolean);

// AUTH_SECRET: env first, then the repo's .env (the watcher mints admin JWTs).
let authSecret = process.env.AUTH_SECRET || '';
if (!authSecret && existsSync(join(PROJECT_PATH, '.env'))) {
  const line = readFileSync(join(PROJECT_PATH, '.env'), 'utf8').split('\n').find((l) => l.startsWith('AUTH_SECRET='));
  if (line) authSecret = line.slice('AUTH_SECRET='.length).trim();
}
if (!authSecret) {
  console.error('AUTH_SECRET is required (env or <project>/.env) — the watcher mints admin tokens with it.');
  process.exit(1);
}

console.log('EduScola AI Fixer Automation Starting...');
console.log(`API URL: ${API_URL}`);
console.log(`Project Path: ${PROJECT_PATH}`);
console.log(`Poll Interval: ${POLL_INTERVAL}ms`);
console.log(`Tenants: ${TENANTS.join(', ')}`);

const watcher = new FeedbackWatcher({
  apiUrl: API_URL,
  projectPath: PROJECT_PATH,
  pollInterval: POLL_INTERVAL,
  tenants: TENANTS,
  authSecret,
  claudeBin: process.env.CLAUDE_BIN || 'claude',
  model: process.env.CLAUDE_MODEL || 'sonnet',
  timeoutMs: parseInt(process.env.TIMEOUT_MS) || 5 * 60 * 1000,
  maxRetries: parseInt(process.env.MAX_RETRIES) || 2,
  autoFix: process.env.AUTO_FIX === 'true', // opt-in: default requires an Admin "Fix Now" (human reviews the text first)
  redeploy: process.env.REDEPLOY === 'true',
});

watcher.start();

process.on('SIGINT', () => {
  console.log('\nShutting down...');
  watcher.stop();
  process.exit(0);
});
