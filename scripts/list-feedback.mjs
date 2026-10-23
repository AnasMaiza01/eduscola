#!/usr/bin/env node
/**
 * list-feedback.mjs — list feedback across tenants without hand-written SQL.
 *
 *   node scripts/list-feedback.mjs                          # every known tenant, every status
 *   node scripts/list-feedback.mjs iteam_university          # one tenant
 *   node scripts/list-feedback.mjs --status=pending          # only pending, all tenants
 *   node scripts/list-feedback.mjs iteam_university --status=fixing
 *   node scripts/list-feedback.mjs --details                 # full description/page/reporter/
 *                                                             #   screenshot/resolution log per item
 *                                                             #   (an inline screenshot is saved to .ai-fixer/)
 *   node scripts/list-feedback.mjs 421 --details              # one specific id, in detail
 *
 * `--details` (alias `-d`, `--full`) switches from the one-line-per-item table
 * to an expanded block per item — the table truncates the description to 60
 * chars and shows nothing else, which is fine for a quick scan but not enough
 * to actually work a specific item without opening the DB by hand.
 *
 * A bare numeric argument (e.g. `421`) filters to that single feedback id
 * (across whichever tenants are in scope) instead of being read as a tenant
 * name — combine with --details for "show me everything about #421".
 *
 * Hits GET /feedback/admin — the SAME endpoint the in-app Admin "Feedback"
 * page calls — instead of querying feedback__feedback directly, so it goes
 * through the plugin's own read path rather than reaching past it.
 *
 * Defaults to the PROD gateway (4020): real user feedback is submitted there,
 * not the dev stack (CLAUDE.md "User Feedback Management"; load-next-feedback.sh
 * and update-feedback.sh default to dev/4010 for local iteration, but actual
 * reports live in prod). Point at dev instead with:
 *   GATEWAY_URL=http://localhost:4010 node scripts/list-feedback.mjs
 *
 * AUTH_SECRET is auto-detected from the pm2 process matching GATEWAY_URL's
 * port, looked up by NAME via `pm2 jlist` — prod's pm2 id drifts across
 * restarts (it is NOT reliably 11), so never hardcode it. Falls back to
 * .env's AUTH_SECRET (dev only — .env.production is stale, same gotcha
 * documented for load-next-feedback.sh). Override by exporting AUTH_SECRET
 * yourself if neither applies (e.g. running from outside the VPS).
 *
 * Tenants default to the known feedback-bearing set; override with
 * FEEDBACK_TENANTS="a,b,c" or by passing tenant names as bare arguments —
 * same env var name the UserPromptSubmit "no unresolved feedback" hook uses.
 */
import { execSync } from 'child_process';
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'fs';
import path from 'path';
import jwt from 'jsonwebtoken';

const DEFAULT_TENANTS = [
  'iteam_university', 'acme', 'eduscola_platform',
  'test_tenant_2026', 'showcase', 'iteam_sante', 'digital_academy',
];

const args = process.argv.slice(2);
const statusArg = args.find((a) => a.startsWith('--status='));
const statusFilter = statusArg ? statusArg.slice('--status='.length) : null;
const detailsMode = args.some((a) => a === '--details' || a === '-d' || a === '--full');
const idArg = args.find((a) => /^\d+$/.test(a));
const idFilter = idArg ? Number(idArg) : null;
const tenantArgs = args.filter((a) => !a.startsWith('-') && a !== idArg);
const tenants = tenantArgs.length > 0
  ? tenantArgs
  : (process.env.FEEDBACK_TENANTS ? process.env.FEEDBACK_TENANTS.split(',').map((t) => t.trim()) : DEFAULT_TENANTS);

const GATEWAY_URL = process.env.GATEWAY_URL || 'http://localhost:4020';

function findAuthSecret() {
  if (process.env.AUTH_SECRET) return process.env.AUTH_SECRET;

  const port = (GATEWAY_URL.match(/:(\d+)/) || [])[1];
  const pm2Name = port === '4020' ? 'eduscola2-prod' : port === '4010' ? 'eduscola2-backend' : null;
  if (pm2Name) {
    try {
      const list = JSON.parse(execSync('pm2 jlist', { stdio: ['ignore', 'pipe', 'ignore'] }).toString());
      const proc = list.find((p) => p.name === pm2Name);
      if (proc) {
        const envOut = execSync(`pm2 env ${proc.pm_id}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString();
        // `pm2 env` colours its output — left in, the ANSI codes corrupt the secret.
        const clean = envOut.replace(/\x1b\[[0-9;]*m/g, '');
        const match = clean.match(/^AUTH_SECRET:\s*(.+)$/m);
        if (match) return match[1].trim();
      }
    } catch {
      /* pm2 unavailable or process not found — fall through to .env */
    }
  }

  if (existsSync('.env')) {
    const match = readFileSync('.env', 'utf8').match(/^AUTH_SECRET=(.*)$/m);
    if (match) return match[1].trim();
  }

  console.error('AUTH_SECRET not found (checked env, pm2, .env). Set it explicitly:');
  console.error('  AUTH_SECRET=... node scripts/list-feedback.mjs');
  process.exit(1);
}

const AUTH_SECRET = findAuthSecret();

const STATUS_COLOR = {
  pending: '\x1b[33m', // yellow
  analyzing: '\x1b[36m', // cyan
  fixing: '\x1b[34m', // blue
  resolved: '\x1b[32m', // green
  failed: '\x1b[31m', // red
};
const RESET = '\x1b[0m';

function mintToken(tenantId) {
  return jwt.sign(
    { userId: 'list-feedback-cli', email: `list-feedback@${tenantId}.local`, tenantId, role: 'Admin' },
    AUTH_SECRET,
    { algorithm: 'HS256', expiresIn: 120 },
  );
}

async function listForTenant(tenantId) {
  const token = mintToken(tenantId);
  const qs = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : '';
  const res = await fetch(`${GATEWAY_URL}/feedback/admin${qs}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    console.log(`  (${tenantId}: HTTP ${res.status} — skipped, likely no feedback plugin/tenant)`);
    return [];
  }
  const body = await res.json();
  return body.feedbacks ?? [];
}

/** Wrap `text` to `width` columns, indenting every line (including the first) by `indent`. */
function wrap(text, indent = '      ', width = 96) {
  const words = text.split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const w of words) {
    if (line && (line.length + 1 + w.length) > width) {
      lines.push(line);
      line = w;
    } else {
      line = line ? `${line} ${w}` : w;
    }
  }
  if (line) lines.push(line);
  return lines.map((l) => indent + l).join('\n');
}

function printCompact(f) {
  const color = STATUS_COLOR[f.status] ?? '';
  const desc = (f.description ?? '').replace(/\s+/g, ' ').slice(0, 60);
  const date = f.createdAt ? f.createdAt.slice(0, 10) : '';
  console.log(`  #${String(f.id).padEnd(4)} ${color}${f.status.padEnd(9)}${RESET} ${f.type.padEnd(8)} ${date}  ${desc}`);
}

/** Inline images only (same whitelist as load-next-feedback.sh): written under .ai-fixer/ so they can be viewed. */
function saveScreenshot(f) {
  const m = /^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/.exec(f.screenshotUrl ?? '');
  if (!m) return null;
  const dir = path.join(process.cwd(), '.ai-fixer');
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `feedback-${f.id}-screenshot.${m[1] === 'jpeg' ? 'jpg' : m[1]}`);
  writeFileSync(file, Buffer.from(m[2], 'base64'));
  return file;
}

function printDetails(f) {
  const color = STATUS_COLOR[f.status] ?? '';
  console.log(`\n  #${f.id} ${color}${f.status}${RESET} · ${f.type} · ${f.createdAt ?? ''}`);
  console.log(`    Page:       ${f.pageUrl ?? '—'}`);
  console.log(`    Reporter:   ${f.userId ?? '—'}`);
  console.log(`    Screenshot: ${f.screenshotUrl ? 'yes' : 'no'}`);
  const shot = saveScreenshot(f);
  if (shot) console.log(`    Saved to:   ${shot}  (view it with the Read tool)`);
  console.log('    Description:');
  console.log(wrap((f.description ?? '').trim()));
  if (f.resolutionLog) {
    console.log('    Resolution log:');
    console.log(wrap(f.resolutionLog.trim()));
  }
}

let grandTotal = 0;
for (const tenantId of tenants) {
  let items;
  try {
    items = await listForTenant(tenantId);
  } catch (err) {
    console.log(`  (${tenantId}: ${err.message} — skipped, is the gateway running at ${GATEWAY_URL}?)`);
    continue;
  }
  if (idFilter !== null) items = items.filter((f) => Number(f.id) === idFilter);
  if (items.length === 0) continue;
  grandTotal += items.length;

  console.log(`\n=== ${tenantId} (${items.length}) ===`);
  for (const f of [...items].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))) {
    if (detailsMode) printDetails(f);
    else printCompact(f);
  }
}

if (grandTotal === 0) {
  const what = idFilter !== null ? `#${idFilter}` : statusFilter ? `status "${statusFilter}"` : null;
  console.log(what ? `No feedback matching ${what} found.` : 'No feedback found.');
} else {
  console.log(`\n${grandTotal} total across ${tenants.length} tenant(s) checked.`);
}
