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
 * Scans EVERY environment (prod 4020 + dev 4010) and, in each, EVERY active tenant of
 * that environment's control plane — discovered, not hardcoded, so a tenant created later
 * (or one that exists on one stack only, like lerno_academy) is never missed. Real user
 * feedback mostly lands on prod, but it arrives on both (CLAUDE.md "User Feedback Management").
 *
 *   node scripts/list-feedback.mjs --env=prod                # one environment only (prod | dev | all)
 *   node scripts/list-feedback.mjs lerno_academy             # bare names restrict the tenants (any environment holding them)
 *   FEEDBACK_TENANTS="a,b" node scripts/list-feedback.mjs    # same, as an env var (the hook's name for it)
 *
 * Per environment, AUTH_SECRET / GATEWAY_URL / DATABASE_URL come from scripts/lib/feedback-env.mjs
 * (dev: .env; prod: the pm2 process `eduscola2-prod`, looked up by NAME — never .env.production,
 * whose secret is stale). To point at some OTHER gateway by hand, export both GATEWAY_URL and
 * AUTH_SECRET: that runs a single "custom" environment and skips discovery.
 */
import { mkdirSync, writeFileSync } from 'fs';
import path from 'path';
import jwt from 'jsonwebtoken';
import { ENVIRONMENTS, resolveEnv, discoverTenants } from './lib/feedback-env.mjs';

const args = process.argv.slice(2);
const statusArg = args.find((a) => a.startsWith('--status='));
const statusFilter = statusArg ? statusArg.slice('--status='.length) : null;
const detailsMode = args.some((a) => a === '--details' || a === '-d' || a === '--full');
const idArg = args.find((a) => /^\d+$/.test(a));
const idFilter = idArg ? Number(idArg) : null;
const envArg = args.find((a) => a.startsWith('--env='));
const envChoice = envArg ? envArg.slice('--env='.length) : 'all';
if (envChoice !== 'all' && !ENVIRONMENTS.includes(envChoice)) {
  console.error(`--env must be one of: all, ${ENVIRONMENTS.join(', ')}`);
  process.exit(1);
}
// People type the hyphen form (lerno-academy); the internal id is underscore. Both are accepted.
const asId = (t) => t.trim().toLowerCase().replace(/-/g, '_');
const asName = (t) => t.replace(/_/g, '-');
const tenantArgs = args.filter((a) => !a.startsWith('-') && a !== idArg).map(asId);
const tenantRestriction = tenantArgs.length > 0
  ? tenantArgs
  : (process.env.FEEDBACK_TENANTS ? process.env.FEEDBACK_TENANTS.split(/[\s,]+/).filter(Boolean).map(asId) : null);

/** The environments to scan: a manual GATEWAY_URL+AUTH_SECRET pair is one "custom" stack, otherwise the real ones. */
function targets() {
  if (process.env.GATEWAY_URL && process.env.AUTH_SECRET) {
    return [{ name: 'custom', gatewayUrl: process.env.GATEWAY_URL, authSecret: process.env.AUTH_SECRET, databaseUrl: process.env.DATABASE_URL }];
  }
  return (envChoice === 'all' ? ENVIRONMENTS : [envChoice]).map(resolveEnv);
}

const STATUS_COLOR = {
  pending: '\x1b[33m', // yellow
  analyzing: '\x1b[36m', // cyan
  fixing: '\x1b[34m', // blue
  resolved: '\x1b[32m', // green
  failed: '\x1b[31m', // red
};
const RESET = '\x1b[0m';

function mintToken(env, tenantId) {
  return jwt.sign(
    { userId: 'list-feedback-cli', email: `list-feedback@${tenantId}.local`, tenantId, role: 'Admin' },
    env.authSecret,
    { algorithm: 'HS256', expiresIn: 120 },
  );
}

async function listForTenant(env, tenantId) {
  const token = mintToken(env, tenantId);
  const qs = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : '';
  const res = await fetch(`${env.gatewayUrl}/feedback/admin${qs}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    console.log(`  (${env.name}/${asName(tenantId)}: HTTP ${res.status} — skipped, likely no feedback plugin/tenant)`);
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
function saveScreenshot(f, env, tenantId) {
  const m = /^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/.exec(f.screenshotUrl ?? '');
  if (!m) return null;
  const dir = path.join(process.cwd(), '.ai-fixer');
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `feedback-${env}-${asName(tenantId)}-${f.id}-screenshot.${m[1] === 'jpeg' ? 'jpg' : m[1]}`);
  writeFileSync(file, Buffer.from(m[2], 'base64'));
  return file;
}

function printDetails(f, env, tenantId) {
  const color = STATUS_COLOR[f.status] ?? '';
  console.log(`\n  #${f.id} ${color}${f.status}${RESET} · ${f.type} · ${f.createdAt ?? ''}`);
  console.log(`    Page:       ${f.pageUrl ?? '—'}`);
  console.log(`    Reporter:   ${f.userId ?? '—'}`);
  console.log(`    Screenshot: ${f.screenshotUrl ? 'yes' : 'no'}`);
  const shot = saveScreenshot(f, env, tenantId);
  if (shot) console.log(`    Saved to:   ${shot}  (view it with the Read tool)`);
  console.log('    Description:');
  console.log(wrap((f.description ?? '').trim()));
  if (f.resolutionLog) {
    console.log('    Resolution log:');
    console.log(wrap(f.resolutionLog.trim()));
  }
}

let grandTotal = 0;
let scanned = 0;
for (const env of targets()) {
  let tenants = env.name === 'custom' ? null : await discoverTenants(env);
  if (!tenants) {
    if (!tenantRestriction) {
      console.log(`  (${env.name}: cannot discover tenants — pass tenant names as arguments, or check the control-plane database)`);
      continue;
    }
    tenants = tenantRestriction; // discovery unavailable: trust the caller's list
  } else if (tenantRestriction) {
    tenants = tenants.filter((t) => tenantRestriction.includes(t));
  }
  for (const tenantId of tenants) {
    let items;
    try {
      items = await listForTenant(env, tenantId);
    } catch (err) {
      console.log(`  (${env.name}/${asName(tenantId)}: ${err.message} — skipped, is the gateway running at ${env.gatewayUrl}?)`);
      continue;
    }
    scanned++;
    if (idFilter !== null) items = items.filter((f) => Number(f.id) === idFilter);
    if (items.length === 0) continue;
    grandTotal += items.length;

    console.log(`\n=== ${env.name} / ${asName(tenantId)} (${items.length}) ===`);
    for (const f of [...items].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))) {
      if (detailsMode) printDetails(f, env.name, tenantId);
      else printCompact(f);
    }
  }
}

if (grandTotal === 0) {
  const what = idFilter !== null ? `#${idFilter}` : statusFilter ? `status "${statusFilter}"` : null;
  console.log(what ? `No feedback matching ${what} found (${scanned} tenant(s) checked).` : `No feedback found (${scanned} tenant(s) checked).`);
} else {
  console.log(`\n${grandTotal} total across ${scanned} tenant(s) checked.`);
}
