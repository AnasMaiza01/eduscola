import { readFileSync } from 'fs';
import { join } from 'path';
import { YEAR_TABLES, SHARED_TABLES, tablePlacement } from '@eduscola/contracts';

/* eslint-disable no-console */
/**
 * Table placement check (docs/architecture/year-schemas.md).
 *
 * Pure static check against prisma/tenant/schema.prisma - needs no database.
 * It asserts the two things the schema-per-year layout depends on:
 *   1. every tenant table has exactly one placement (year or shared), and the
 *      placement list names no table that does not exist;
 *   2. no foreign key points from a SHARED table to a PER-YEAR table (the
 *      year schema is created and dropped independently, the base schema is not).
 */

const results: Record<string, boolean> = {};
function check(c: string, ok: boolean) {
  results[c] = ok;
  console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${c}`);
}

const schema = readFileSync(join(process.cwd(), 'prisma/tenant/schema.prisma'), 'utf8');

interface Model { name: string; table: string; fkTargets: string[] }
const models: Model[] = [];
for (const m of schema.matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm)) {
  const name = m[1];
  const body = m[2];
  const map = body.match(/@@map\("([^"]+)"\)/);
  const fkTargets: string[] = [];
  for (const line of body.split('\n')) {
    // a relation field that owns the FK carries `fields: [...]`
    if (!/@relation\([^)]*fields:/.test(line)) continue;
    const t = line.trim().match(/^\w+\s+(\w+)/);
    if (t) fkTargets.push(t[1]);
  }
  models.push({ name, table: map ? map[1] : name, fkTargets });
}
const byName = new Map(models.map((m) => [m.name, m]));

const tables = new Set(models.map((m) => m.table));
const unplaced = [...tables].filter((t) => !tablePlacement(t));
const unknown = [...YEAR_TABLES, ...SHARED_TABLES].filter((t) => !tables.has(t));
const dupes = YEAR_TABLES.filter((t) => SHARED_TABLES.includes(t));

check(`all ${tables.size} tenant tables are placed${unplaced.length ? ` (missing: ${unplaced.join(', ')})` : ''}`, unplaced.length === 0);
check(`placement lists name only existing tables${unknown.length ? ` (unknown: ${unknown.join(', ')})` : ''}`, unknown.length === 0);
check(`no table is both per-year and shared${dupes.length ? ` (${dupes.join(', ')})` : ''}`, dupes.length === 0);

const bad: string[] = [];
let edges = 0;
for (const m of models) {
  edges += m.fkTargets.length;
  if (tablePlacement(m.table) !== 'shared') continue;
  for (const target of m.fkTargets) {
    const t = byName.get(target);
    if (t && tablePlacement(t.table) === 'year') bad.push(`${m.table} -> ${t.table}`);
  }
}
check(`foreign keys were actually parsed (${edges} found)`, edges >= 10);
check(`no foreign key points from a shared table to a per-year table${bad.length ? ` (${bad.join(', ')})` : ''}`, bad.length === 0);

const failed = Object.values(results).filter((v) => !v).length;
console.log(`\n${Object.keys(results).length - failed}/${Object.keys(results).length} checks passed`);
process.exit(failed ? 1 : 0);
