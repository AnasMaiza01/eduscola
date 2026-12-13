#!/usr/bin/env node
/**
 * Summarise `npm audit --json` output (high + critical only) for CI.
 *
 *   npm audit --audit-level=high --json > audit.json || true
 *   node scripts/format-audit.mjs [audit.json]
 *
 * Informational: always exits 0. The `audit` CI job is non-blocking until the
 * advisories are triaged. Flags `xlsx` (DEP-01) wherever it appears.
 */
import { readFileSync, existsSync } from 'node:fs';

const file = process.argv[2] ?? 'audit.json';
const WATCH = ['xlsx'];
const LEVELS = new Set(['high', 'critical']);

function load() {
  if (!existsSync(file)) return { error: `${file} not found` };
  const text = readFileSync(file, 'utf8').trim();
  if (!text) return { error: `${file} is empty (npm audit printed nothing)` };
  try {
    return { report: JSON.parse(text) };
  } catch {
    return { error: `${file} is not JSON (first bytes: ${JSON.stringify(text.slice(0, 120))})` };
  }
}

function rows(report) {
  const out = [];
  for (const [name, v] of Object.entries(report.vulnerabilities ?? {})) {
    if (!LEVELS.has(v.severity)) continue;
    const advisories = (v.via ?? []).filter((x) => typeof x === 'object' && x.url);
    // Advisories that are only a transitive pointer (a string in `via`) carry no URL here.
    const urls = [...new Set(advisories.map((a) => a.url))];
    const titles = [...new Set(advisories.map((a) => a.title))];
    out.push({
      name,
      severity: v.severity,
      advisories: advisories.length,
      url: urls.join(' '),
      title: titles[0] ?? '',
      fix: v.fixAvailable ? 'Y' : 'N',
      major: typeof v.fixAvailable === 'object' && v.fixAvailable.isSemVerMajor ? ' (semver-major)' : '',
      watched: WATCH.includes(name),
    });
  }
  return out.sort((a, b) => (a.severity === b.severity ? a.name.localeCompare(b.name) : a.severity === 'critical' ? -1 : 1));
}

const loaded = load();
if (loaded.error) {
  console.log(`::warning::npm audit summary unavailable: ${loaded.error}`);
  console.log(`Dependency audit: no report. ${loaded.error}`);
  process.exit(0);
}

const list = rows(loaded.report);
const meta = loaded.report.metadata?.vulnerabilities ?? {};
const critical = list.filter((r) => r.severity === 'critical').length;
const high = list.length - critical;

console.log(`Dependency audit (high + critical, non-blocking)`);
console.log(`Packages: ${list.length} (critical ${critical}, high ${high}); advisory entries: ${list.reduce((n, r) => n + r.advisories, 0)}`);
console.log(`npm metadata: critical ${meta.critical ?? 0}, high ${meta.high ?? 0}`);
console.log('');

if (list.length === 0) {
  console.log('No high or critical advisories.');
} else {
  const w = (s, n) => String(s ?? '').slice(0, n).padEnd(n);
  console.log(`${w('PACKAGE', 22)} ${w('SEVERITY', 9)} ${w('FIX', 4)} ADVISORY (first; all advisories in audit.json)`);
  console.log(`${'-'.repeat(22)} ${'-'.repeat(9)} ${'-'.repeat(4)} ${'-'.repeat(40)}`);
  for (const r of list) {
    const mark = r.watched ? ' <== FLAGGED' : '';
    const [first, ...rest] = r.url.split(' ');
    const more = rest.length ? ` (+${rest.length} more)` : '';
    console.log(`${w(r.name, 22)} ${w(r.severity, 9)} ${w(r.fix, 4)} ${first ?? '-'}${more}${r.major}${mark}`);
    if (r.title) console.log(`${' '.repeat(38)}${r.title}`);
  }
}

for (const r of list.filter((x) => x.watched)) {
  console.log(`::warning::DEP-01: ${r.name} has ${r.severity} advisories, fix available: ${r.fix}. See docs/enterprise-audit/FINDINGS.md#dep-01`);
}
process.exit(0);
