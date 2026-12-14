import { execSync } from 'child_process';
import { readFileSync, rmSync } from 'fs';
import { join } from 'path';
import { loadDotenv } from '@eduscola/core';

/* eslint-disable no-console */
/**
 * PENDING product-owner decision — see docs/enterprise-audit/FINDINGS.md, entry
 * RECETTE-SLOGAN-PENDING.
 *
 * The cahier des charges slogan, on the BUILT and prerendered home page. Split
 * out of e2e:recette and excluded from CI (E2E_EXCLUDE in ci.yml) until decided.
 */
const DIST = 'apps/web/dist-e2e/recette-slogan';

function main(): void {
  loadDotenv(process.cwd());

  rmSync(join(process.cwd(), DIST), { recursive: true, force: true });
  execSync(`npm run build --workspace @eduscola/web -- --outDir ${JSON.stringify(join(process.cwd(), DIST))} --emptyOutDir`, {
    stdio: 'inherit',
    env: { ...process.env, VITE_GATEWAY_URL: 'http://localhost:4010' },
  });
  execSync(`node scripts/prerender.mjs ${JSON.stringify(DIST)}`, { stdio: 'inherit' });

  const home = readFileSync(join(process.cwd(), DIST, 'index.html'), 'utf8');
  const slogan = /Plus qu’un ERP, un assistant intelligent pour l’éducation/.test(home);
  console.log(`\n${slogan ? '✓ PASS' : '✗ FAIL'}  ${slogan ? 'slogan du CDC présent' : 'slogan du CDC absent'}`);
  console.log(`\n${slogan ? '✅ RECETTE SLOGAN VERIFIED' : '❌ SOME CHECKS FAILED'}\n`);
  process.exit(slogan ? 0 : 1);
}

main();
