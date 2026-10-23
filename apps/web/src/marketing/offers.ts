/**
 * The three commercial offers behind the public /offres page (cahier des
 * charges §7, "Page Offres et modèle économique").
 *
 * WHY THIS FILE EXISTS — the page used to hold its capability lists as free
 * text, and they had drifted from what the product actually sells: Essential
 * advertised timetables (enterprise), attendance and marks (professional);
 * Professional advertised teacher fees and analytics dashboards (both
 * enterprise). A prospect could therefore buy an offer and find the module
 * missing. Here every capability names the FEATURE KEY that backs it, so the
 * claim and the entitlement are the same statement.
 *
 * THE SOURCE OF TRUTH IS packages/contracts/src/subscription.ts — `FEATURES_MAP`
 * and `TIER_LIMITS` — and it is NOT duplicated here: this file holds only the
 * marketing copy plus the key each sentence depends on. `npm run e2e:offers`
 * compiles this module in memory, evaluates it beside the real contract, and
 * fails if any offer:
 *   • claims a capability whose `requires` keys are not all in FEATURES_MAP[tier];
 *   • states limits that differ from TIER_LIMITS[tier];
 *   • names a gated module in prose on a tier that does not own it;
 *   • advertises a theme count the tier gate does not allow.
 * That suite is why the page cannot silently diverge again. It is also why this
 * module must stay plain data — no React, no JSX, no imports — so a backend
 * suite can read it. (apps/web deliberately does not import @eduscola/contracts;
 * see registration-options.ts. The parity test, not a shared import, is what
 * binds the two sides.)
 *
 * Copy is interface text: every sentence is marked with `msg()` and translated
 * where OffersPage.tsx renders it, from the reviewed French in
 * i18n/locales/fr/marketing.ts. Add the French for any string introduced here,
 * or the build fails (§12).
 */

/**
 * Marks a translation key. A local twin of i18n's `msg()`, because this module may
 * not import anything (see above). It keeps the literal type, so `t()` in
 * OffersPage.tsx still refuses a sentence the French catalogue lacks.
 */
const msg = <K extends string>(key: K): K => key;

/** Mirrors SUBSCRIPTION_TIERS in packages/contracts/src/subscription.ts. */
export type OfferTier = 'starter' | 'professional' | 'enterprise';

/**
 * One capability bullet. `requires` lists the feature keys the claim depends on
 * — ALL of them must be in FEATURES_MAP[tier] for the bullet to be honest. A
 * bullet may name more than one key (the portals) or a key other than the module
 * it describes (deliberation needs `grades`).
 */
export interface OfferCapability<K extends string = string> {
  label: K;
  requires: string[];
}

/** `K` is the type of the text fields: the literal keys marked by `msg()` below. */
export interface MarketingOffer<K extends string = string> {
  tier: OfferTier;
  name: K;
  audience: K;
  positioning: K;
  /** Name of the offer whose capabilities this one also includes. */
  inheritsFrom?: K;
  /** null = unlimited. Must equal TIER_LIMITS[tier]. */
  limits: { students: number | null; teachers: number | null; classes: number | null };
  capabilities: OfferCapability<K>[];
  /** Selectable predefined themes at this tier (contracts/theme.ts `requires`). */
  themes: number;
  /** Bullets that are service/commercial, backed by no feature key. */
  inclusions?: K[];
  cta: { label: K; to: string };
  highlight?: boolean;
}

/**
 * Capabilities every tenant gets on every offer, because they are not gated by
 * subscription at all — no `@Feature()` on their controllers and no key in
 * FEATURES_MAP. They are listed apart from the three cards precisely so nobody
 * later "promotes" one onto a paid tier in copy without also gating it in code;
 * the parity suite asserts none of these keys appears in any tier.
 */
export const ALL_OFFER_CAPABILITIES = [
  msg('Internal messaging between staff, teachers and students'),
  msg('Notifications and the institution calendar'),
  msg('Audit trail of every change, with error reporting'),
  msg('Single sign-on (Google, Microsoft) and Microsoft 365 provisioning, activated per deployment'),
  msg('Problem reporting from inside the application'),
  msg('Institution branding: logo, colours and a white-labelled sign-in page'),
  msg('Roles and permissions, defined per institution'),
  msg('An isolated database schema per institution'),
];

export const MARKETING_OFFERS = [
  {
    tier: 'starter',
    name: msg('Essential'),
    audience: msg('Small structures'),
    positioning:
      msg('The registry and the money basics: students, teachers, the curriculum and what each student has paid, properly kept.'),
    limits: { students: 200, teachers: 20, classes: 50 },
    capabilities: [
      { label: msg('Student registry with the full record'), requires: ['students'] },
      { label: msg('Teacher registry'), requires: ['teachers'] },
      { label: msg('Classes and cohorts'), requires: ['classes'] },
      { label: msg('Programmes and filières'), requires: ['programs'] },
      { label: msg('Units and modules: the study plan'), requires: ['modules'] },
      { label: msg('Courses'), requires: ['courses'] },
      { label: msg('Student fees, receipts and invoices'), requires: ['student-payments'] },
    ],
    themes: 3,
    cta: { label: msg('Start your institution'), to: '/register' },
  },
  {
    tier: 'professional',
    name: msg('Professional'),
    audience: msg('Structured institutions'),
    positioning:
      msg('Everything an institution needs to assess: marks, examinations, attendance and the records that come out of them.'),
    inheritsFrom: msg('Essential'),
    limits: { students: 1000, teachers: 100, classes: 500 },
    capabilities: [
      { label: msg('Marks, averages and per-class grading formulas'), requires: ['grades'] },
      { label: msg('Examinations, exam sittings and seating plans'), requires: ['exams'] },
      { label: msg('Attendance registers'), requires: ['attendance'] },
      { label: msg('Transcripts (relevés de notes)'), requires: ['transcripts'] },
      { label: msg('Student complaints (réclamations)'), requires: ['complaints'] },
      { label: msg('Institution statistics: enrolments, teaching, marks, attendance and fees'), requires: ['statistics'] },
      // Jury deliberation is core platform (no feature key), but it computes on
      // marks — so it is only USABLE from the tier that owns `grades`, and it is
      // advertised from there rather than on the Essential card.
      { label: msg('Jury deliberation, decisions and printable PV'), requires: ['grades'] },
    ],
    themes: 5,
    cta: { label: msg('Request a proposal'), to: '/demo' },
    highlight: true,
  },
  {
    tier: 'enterprise',
    name: msg('Institutional'),
    audience: msg('Large structures and groups'),
    positioning:
      msg('Quality, competencies, educational intelligence, the portals and the whole finance suite, with reinforced support.'),
    inheritsFrom: msg('Professional'),
    limits: { students: null, teachers: null, classes: null },
    capabilities: [
      { label: msg('Teacher, student and parent portals, grantable tab by tab'), requires: ['teacher-portal', 'student-portal', 'parent-portal'] },
      { label: msg('Timetable builder with conflict detection'), requires: ['timetabling'] },
      { label: msg('Admissions and the applicant pipeline'), requires: ['admissions'] },
      { label: msg('Internships (stages): supervisors, reports and evaluations'), requires: ['internships'] },
      { label: msg('Document catalogue, requests and parent e-signature'), requires: ['documents'] },
      { label: msg('Teacher fees computed from delivered sessions'), requires: ['teacher-payments'] },
      { label: msg('Caisse: expenses, cash register and instalment plans'), requires: ['cash'] },
      { label: msg('Course materials'), requires: ['course-materials'] },
      { label: msg('Analytics dashboards, global search and the AI assistant'), requires: ['ai'] },
      { label: msg('ISO 21001 quality management'), requires: ['iso'] },
      { label: msg('Competency frameworks and assessment'), requires: ['competency'] },
      { label: msg('Institution blog'), requires: ['blog'] },
      { label: msg('Public contact inbox'), requires: ['contact'] },
    ],
    themes: 8,
    // Not a product feature — a service level, and the only bullet on any card
    // that is deliberately backed by no feature key.
    inclusions: [msg('Reinforced support and accompaniment')],
    cta: { label: msg('Request a proposal'), to: '/demo' },
  },
] satisfies MarketingOffer[];
