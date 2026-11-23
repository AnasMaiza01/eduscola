#!/usr/bin/env node
// Prints the models of the health-internships plugin's Prisma schema whose table
// exists in the tenant being aligned.
//
//   node scripts/lib/health-plugin-models.mjs <table> [<table> …]
//
// The plugin's tables are created by its own runtime migrations, per tenant and
// only where the plugin is installed, so they are not part of prisma/tenant. A
// tenant can also be one plugin migration behind (the app has not restarted on
// the new code yet): appending the whole plugin schema would then make the
// alignment diff "create" tables the plugin is about to create itself, and the
// drift check fail on a healthy tenant. Models are therefore kept table by
// table — which is why a plugin model may only relate to models created by the
// SAME plugin migration (see the note in the plugin schema).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const schemaPath = join(dirname(fileURLToPath(import.meta.url)), '../../plugins/health-internships/prisma/schema.prisma');

export function healthPluginModels(schema, tables) {
  const present = new Set(tables);
  const kept = [];
  for (const match of schema.matchAll(/^model \w+ \{\n[\s\S]*?^\}\n?/gm)) {
    const table = /@@map\("([^"]+)"\)/.exec(match[0])?.[1];
    if (table && present.has(table)) kept.push(match[0].trimEnd());
  }
  return kept.join('\n\n') + (kept.length ? '\n' : '');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.stdout.write(healthPluginModels(readFileSync(schemaPath, 'utf8'), process.argv.slice(2)));
}
