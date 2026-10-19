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
 * Copy is ENGLISH, like every other public page: the site renders French from
 * the reviewed static catalogue in i18n/marketing-fr.ts. Add the French for any
 * string introduced here, or the page loses translation coverage (§12).
 */

/** Mirrors SUBSCRIPTION_TIERS in packages/contracts/src/subscription.ts. */
export type OfferTier = 'starter' | 'professional' | 'enterprise';

/**
 * One capability bullet. `requires` lists the feature keys the claim depends on
 * — ALL of them must be in FEATURES_MAP[tier] for the bullet to be honest. A
 * bullet may name more than one key (the portals) or a key other than the module
 * it describes (deliberation needs `grades`).
 */
export interface OfferCapability {
  label: string;
  requires: string[];
}

export interface MarketingOffer {
  tier: OfferTier;
  name: string;
  audience: string;
  positioning: string;
  /** Name of the offer whose capabilities this one also includes. */
  inheritsFrom?: string;
  /** null = unlimited. Must equal TIER_LIMITS[tier]. */
  limits: { students: number | null; teachers: number | null; classes: number | null };
  capabilities: OfferCapability[];
  /** Selectable predefined themes at this tier (contracts/theme.ts `requires`). */
  themes: number;
  /** Bullets that are service/commercial, backed by no feature key. */
  inclusions?: string[];
  cta: { label: string; to: string };
  highlight?: boolean;
}

/**
 * Capabilities every tenant gets on every offer, because they are not gated by
 * subscription at all — no `@Feature()` on their controllers and no key in
 * FEATURES_MAP. They are listed apart from the three cards precisely so nobody
 * later "promotes" one onto a paid tier in copy without also gating it in code;
 * the parity suite asserts none of these keys appears in any tier.
 */
export const ALL_OFFER_CAPABILITIES: string[] = [
  'Internal messaging between staff, teachers and students',
  'Notifications and the institution calendar',
  'Audit trail of every change, with error reporting',
  'Single sign-on (Google, Microsoft) and Microsoft 365 provisioning, activated per deployment',
  'Problem reporting from inside the application',
  'Institution branding: logo, colours and a white-labelled sign-in page',
  'Roles and permissions, defined per institution',
  'An isolated database schema per institution',
];

export const MARKETING_OFFERS: MarketingOffer[] = [
  {
    tier: 'starter',
    name: 'Essential',
    audience: 'Small structures',
    positioning:
      'The registry and the money basics: students, teachers, the curriculum and what each student has paid, properly kept.',
    limits: { students: 200, teachers: 20, classes: 50 },
    capabilities: [
      { label: 'Student registry with the full record', requires: ['students'] },
      { label: 'Teacher registry', requires: ['teachers'] },
      { label: 'Classes and cohorts', requires: ['classes'] },
      { label: 'Programmes and filières', requires: ['programs'] },
      { label: 'Units and modules: the study plan', requires: ['modules'] },
      { label: 'Courses', requires: ['courses'] },
      { label: 'Student fees, receipts and invoices', requires: ['student-payments'] },
    ],
    themes: 3,
    cta: { label: 'Start your institution', to: '/register' },
  },
  {
    tier: 'professional',
    name: 'Professional',
    audience: 'Structured institutions',
    positioning:
      'Everything an institution needs to assess: marks, examinations, attendance and the records that come out of them.',
    inheritsFrom: 'Essential',
    limits: { students: 1000, teachers: 100, classes: 500 },
    capabilities: [
      { label: 'Marks, averages and per-class grading formulas', requires: ['grades'] },
      { label: 'Examinations, exam sittings and seating plans', requires: ['exams'] },
      { label: 'Attendance registers', requires: ['attendance'] },
      { label: 'Transcripts (relevés de notes)', requires: ['transcripts'] },
      { label: 'Student complaints (réclamations)', requires: ['complaints'] },
      { label: 'Institution statistics: enrolments, teaching, marks, attendance and fees', requires: ['statistics'] },
      // Jury deliberation is core platform (no feature key), but it computes on
      // marks — so it is only USABLE from the tier that owns `grades`, and it is
      // advertised from there rather than on the Essential card.
      { label: 'Jury deliberation, decisions and printable PV', requires: ['grades'] },
    ],
    themes: 5,
    cta: { label: 'Request a proposal', to: '/demo' },
    highlight: true,
  },
  {
    tier: 'enterprise',
    name: 'Institutional',
    audience: 'Large structures and groups',
    positioning:
      'Quality, competencies, educational intelligence, the portals and the whole finance suite, with reinforced support.',
    inheritsFrom: 'Professional',
    limits: { students: null, teachers: null, classes: null },
    capabilities: [
      { label: 'Teacher, student and parent portals, grantable tab by tab', requires: ['teacher-portal', 'student-portal', 'parent-portal'] },
      { label: 'Timetable builder with conflict detection', requires: ['timetabling'] },
      { label: 'Admissions and the applicant pipeline', requires: ['admissions'] },
      { label: 'Internships (stages): supervisors, reports and evaluations', requires: ['internships'] },
      { label: 'Document catalogue, requests and parent e-signature', requires: ['documents'] },
      { label: 'Teacher fees computed from delivered sessions', requires: ['teacher-payments'] },
      { label: 'Caisse: expenses, cash register and instalment plans', requires: ['cash'] },
      { label: 'Course materials', requires: ['course-materials'] },
      { label: 'Analytics dashboards, global search and the AI assistant', requires: ['ai'] },
      { label: 'ISO 21001 quality management', requires: ['iso'] },
      { label: 'Competency frameworks and assessment', requires: ['competency'] },
      { label: 'Institution blog', requires: ['blog'] },
      { label: 'Public contact inbox', requires: ['contact'] },
    ],
    themes: 8,
    // Not a product feature — a service level, and the only bullet on any card
    // that is deliberately backed by no feature key.
    inclusions: ['Reinforced support and accompaniment'],
    cta: { label: 'Request a proposal', to: '/demo' },
  },
];
