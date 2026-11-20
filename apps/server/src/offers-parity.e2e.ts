import {
  FEATURES_MAP,
  TIER_LIMITS,
  SUBSCRIPTION_TIERS,
  MANAGEABLE_FEATURES,
  themesWithAvailability,
  SubscriptionTier,
} from '@eduscola/contracts';
import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';

/* eslint-disable no-console */
/**
 * Marketing ↔ contract PARITY suite — the public /offres page may not advertise
 * a capability the corresponding tier cannot actually use.
 *
 * WHY: the page carried its capability lists as free text and they had drifted.
 * Essential advertised timetables (enterprise), attendance and marks (both
 * professional); Professional advertised teacher fees and analytics dashboards
 * (both enterprise). Five paid modules promised to tiers whose API answers 403.
 *
 * HOW: apps/web deliberately does not import @eduscola/contracts (see
 * registration-options.ts), so the two sides cannot share a runtime import — and
 * apps/web is an ESM package while the suites are CommonJS, so this file cannot
 * `import` it either. Instead the page's data lives in a plain, DEPENDENCY-FREE
 * module — apps/web/src/marketing/offers.ts, which names the FEATURE KEY behind
 * every sentence — and this suite compiles that one file in memory with the
 * TypeScript API and evaluates it. That works only while the module has no
 * imports of its own, so the suite asserts that first and says why if it fails:
 * the moment somebody puts React in there, this gate must be rethought, not
 * silently skipped.
 *
 * No database, no HTTP, no ports — pure static comparison, so it is cheap enough
 * to run on every change.
 */

interface OfferCapability { label: string; requires: string[] }
interface MarketingOffer {
  tier: SubscriptionTier;
  name: string;
  audience: string;
  positioning: string;
  inheritsFrom?: string;
  limits: { students: number | null; teachers: number | null; classes: number | null };
  capabilities: OfferCapability[];
  themes: number;
  inclusions?: string[];
}

const OFFERS_FILE = path.join(__dirname, '../../web/src/marketing/offers.ts');

/** Compile + evaluate the SPA's offers data module (no imports, see above). */
function loadOffers(): { MARKETING_OFFERS: MarketingOffer[]; ALL_OFFER_CAPABILITIES: string[] } {
  const source = fs.readFileSync(OFFERS_FILE, 'utf8');
  const importing = /^\s*import\s/m.test(source);
  if (importing) {
    throw new Error(
      `${OFFERS_FILE} has grown an import. It must stay dependency-free so this parity gate can read it — `
      + 'move whatever needs an import into OffersPage.tsx.',
    );
  }
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
  }).outputText;
  const exported: Record<string, unknown> = {};
  new Function('exports', js)(exported);
  return exported as unknown as ReturnType<typeof loadOffers>;
}

const { MARKETING_OFFERS, ALL_OFFER_CAPABILITIES } = loadOffers();

const results: Record<string, boolean> = {};
function check(criterion: string, ok: boolean) {
  results[criterion] = ok;
  console.log(`${ok ? '✓ PASS' : '✗ FAIL'}  ${criterion}`);
}
function banner(t: string) {
  console.log('\n' + '─'.repeat(72) + `\n▶ ${t}\n` + '─'.repeat(72));
}

const ALL_KEYS = new Set<string>(Object.values(FEATURES_MAP).flat());

/**
 * Display label → every feature key that carries it. Portal tab keys reuse plain
 * labels ("Grades", "Attendance"), so a label is only forbidden on a tier when
 * NONE of the keys behind it is in that tier — otherwise the Professional card
 * could not say "Attendance registers" without tripping over
 * `portal.student.attendance`, which is enterprise.
 */
const KEYS_BY_LABEL = new Map<string, string[]>();
for (const f of MANAGEABLE_FEATURES) {
  KEYS_BY_LABEL.set(f.label, [...(KEYS_BY_LABEL.get(f.label) ?? []), f.key]);
}

/** Does `text` name `label` as a whole word (case-insensitive)? */
function mentions(text: string, label: string): boolean {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\p{L}])${escaped}([^\\p{L}]|$)`, 'iu').test(text);
}

function main(): void {
  banner('1. One offer per tier, no invented tiers');
  const tiers = MARKETING_OFFERS.map((o) => o.tier);
  check('every subscription tier has exactly one offer card',
    SUBSCRIPTION_TIERS.every((t) => tiers.filter((x) => x === t).length === 1));
  check('no offer names a tier that does not exist',
    tiers.every((t) => (SUBSCRIPTION_TIERS as readonly string[]).includes(t)));

  banner('2. Every advertised capability is owned by the tier');
  for (const o of MARKETING_OFFERS) {
    const owned = FEATURES_MAP[o.tier as SubscriptionTier];
    for (const c of o.capabilities) {
      check(`${o.name}: "${c.label}" — keys exist in FEATURES_MAP (${c.requires.join(', ')})`,
        c.requires.length > 0 && c.requires.every((k) => ALL_KEYS.has(k)));
      const missing = c.requires.filter((k) => !owned.includes(k));
      check(`${o.name}: "${c.label}" is unlocked at ${o.tier}${missing.length ? ` (missing: ${missing.join(', ')})` : ''}`,
        missing.length === 0);
    }
  }

  banner('3. Prose does not name a module the tier cannot use');
  // Catches a feature sneaking back in as free text instead of as a capability
  // with a key — which is exactly how the five wrong claims got there.
  for (const o of MARKETING_OFFERS) {
    const owned = FEATURES_MAP[o.tier as SubscriptionTier];
    const prose = [o.positioning, ...(o.inclusions ?? []), ...o.capabilities.map((c) => c.label)].join(' — ');
    for (const [label, keys] of KEYS_BY_LABEL) {
      if (keys.some((k) => owned.includes(k))) continue; // the tier owns it under some key
      check(`${o.name}: prose does not promise "${label}"`, !mentions(prose, label));
    }
  }

  banner('4. Advertised limits equal TIER_LIMITS');
  for (const o of MARKETING_OFFERS) {
    const t = TIER_LIMITS[o.tier as SubscriptionTier];
    check(`${o.name}: limits match the contract (${o.limits.students ?? '∞'}/${o.limits.teachers ?? '∞'}/${o.limits.classes ?? '∞'})`,
      o.limits.students === t.maxStudents && o.limits.teachers === t.maxTeachers && o.limits.classes === t.maxClasses);
  }

  banner('5. Advertised theme count equals the theme tier gate');
  for (const o of MARKETING_OFFERS) {
    const available = themesWithAvailability(o.tier as SubscriptionTier).filter((t) => t.available).length;
    check(`${o.name}: advertises ${o.themes} themes, gate allows ${available}`, o.themes === available);
  }

  banner('6. "Included in every offer" really is ungated');
  for (const line of ALL_OFFER_CAPABILITIES) {
    for (const [label, keys] of KEYS_BY_LABEL) {
      if (!mentions(line, label)) continue;
      // `some`, not `every`: "Students" is the label of both `students`
      // (starter) and `portal.teacher.students` (enterprise). The line is
      // honest as long as ONE key behind the label is available to every tier.
      check(`all-tier line "${line.slice(0, 40)}…" does not name gated module "${label}"`,
        keys.some((k) => FEATURES_MAP.starter.includes(k)));
    }
  }
  check('the all-tier list is not empty', ALL_OFFER_CAPABILITIES.length > 0);

  banner('7. The five historical mis-claims cannot come back');
  const byTier = (t: SubscriptionTier) => MARKETING_OFFERS.find((o) => o.tier === t)!;
  const keysOf = (t: SubscriptionTier) => byTier(t).capabilities.flatMap((c) => c.requires);
  check('Essential does not advertise timetabling', !keysOf('starter').includes('timetabling'));
  check('Essential does not advertise attendance', !keysOf('starter').includes('attendance'));
  check('Essential does not advertise grades', !keysOf('starter').includes('grades'));
  check('Professional does not advertise teacher-payments', !keysOf('professional').includes('teacher-payments'));
  check('Professional does not advertise ai/analytics', !keysOf('professional').includes('ai'));

  banner('8. Nothing paid is left unadvertised by accident');
  // Not a correctness rule — a drift alarm. If a key is added to a tier and no
  // offer mentions it, the page silently under-sells the product.
  const advertised = new Set(MARKETING_OFFERS.flatMap((o) => o.capabilities.flatMap((c) => c.requires)));
  const unadvertised = [...ALL_KEYS].filter((k) => !advertised.has(k) && !k.startsWith('portal.') && k !== 'ai-fixer'
    // On every tier but not on a card yet: public-site wording is validated text, added by the owner.
    && k !== 'ai-import');
  check(`every tier-gated feature appears on a card (missing: ${unadvertised.join(', ') || 'none'})`,
    unadvertised.length === 0);

  banner('MARKETING ↔ SUBSCRIPTION PARITY — E2E');
  const allPass = Object.values(results).every(Boolean);
  for (const [k, v] of Object.entries(results)) if (!v) console.log(`  ✗ ${k}`);
  const passed = Object.values(results).filter(Boolean).length;
  console.log(`\n${allPass ? '✅ OFFERS PARITY VERIFIED' : '❌ SOME CHECKS FAILED'} (${passed}/${Object.keys(results).length})\n`);
  process.exit(allPass ? 0 : 1);
}

main();
