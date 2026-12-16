#!/usr/bin/env node
/**
 * Compare runtime control-plane migration ids with the Prisma control folders.
 * The two lists are not the same shape. This check only fails when the latest
 * shared change (account_per_school) is missing from either side.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(path.join(root, 'apps/core/src/migrations/control-plane.migrations.ts'), 'utf8');
const runtime = [...source.matchAll(/id:\s*'([^']+)'/g)].map((match) => match[1]);
const prisma = readdirSync(path.join(root, 'prisma/control/migrations'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

const runtimeHas = runtime.some((id) => id.includes('account_per_school'));
const prismaHas = prisma.some((id) => id.includes('account_per_school'));
console.log(`runtime_count ${runtime.length}`);
console.log(`runtime_first ${runtime[0] ?? ''}`);
console.log(`runtime_last ${runtime[runtime.length - 1] ?? ''}`);
console.log(`prisma_count ${prisma.length}`);
console.log(`prisma_first ${prisma[0] ?? ''}`);
console.log(`prisma_last ${prisma[prisma.length - 1] ?? ''}`);
console.log('runtime and prisma migration histories are not identical; the latest shared change is account_per_school');
if (!runtimeHas || !prismaHas) {
  console.error('account_per_school is missing from one migration history');
  process.exit(1);
}
