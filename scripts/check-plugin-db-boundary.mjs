import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pluginRoot = path.join(root, 'plugins');
const sourceExtensions = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs']);
const forbiddenPatterns = [
  {
    name: 'direct database driver or ORM import',
    pattern: /(?:from\s*|import\s*\(|require\s*\()\s*['"](?:pg|pg-pool|postgres|@prisma\/client|@prisma\/adapter-pg|typeorm|sequelize|knex|drizzle-orm|mysql2|better-sqlite3|sqlite3)(?:\/[^'"]*)?['"]/,
  },
  {
    name: 'direct database connection construction',
    pattern: /\b(?:new\s+(?:Pool|Client|PrismaClient)\s*\(|\bcreate(?:Pool|Connection)\s*\(|\bpostgres\s*\()/,
  },
  {
    name: 'direct database credentials/configuration',
    pattern: /\b(?:DATABASE_URL|PGHOST|PGPORT|PGUSER|PGPASSWORD)\b/,
  },
  {
    name: 'tenant schema qualification bypasses routed search_path',
    pattern: /(?:^|[^\w])"?t_[a-z][a-z0-9_]*"?\s*\./i,
  },
  {
    name: 'search_path may only be set by the core Database service',
    pattern: /\bsearch_path\b/i,
  },
];

async function sourceFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await sourceFiles(fullPath));
    else if (sourceExtensions.has(path.extname(entry.name))) files.push(fullPath);
  }
  return files;
}

export function violationsFor(source, filePath = '<source>') {
  const violations = [];
  for (const rule of forbiddenPatterns) {
    const match = rule.pattern.exec(source);
    if (match) {
      const line = source.slice(0, match.index).split('\n').length;
      violations.push(`${filePath}:${line}: ${rule.name}`);
    }
  }
  return violations;
}

async function main() {
  const files = await sourceFiles(pluginRoot);
  const violations = [];
  for (const file of files) {
    violations.push(...violationsFor(await readFile(file, 'utf8'), path.relative(root, file)));
  }
  if (violations.length) {
    console.error(`Plugin database boundary violation:\n${violations.join('\n')}`);
    process.exitCode = 1;
    return;
  }
  console.log(`Plugin database boundary passed (${files.length} source files checked).`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
