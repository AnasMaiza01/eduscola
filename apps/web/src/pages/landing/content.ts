import {
  BadgeCheck,
  BarChart3,
  BookOpen,
  Brain,
  Briefcase,
  Building2,
  CalendarDays,
  ClipboardCheck,
  ClipboardList,
  FileText,
  GraduationCap,
  Landmark,
  Layers,
  LayoutDashboard,
  LineChart,
  MonitorPlay,
  Network,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Shuffle,
  Sparkles,
  Target,
  UserCheck,
  Users,
  Wallet,
  Workflow,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { msg, type TranslationKey } from '../../i18n';
import { MARKETING_MODULES } from '../../marketing/modules';

/**
 * The home page's CONTENT, apart from its layout (./sections.tsx, ../LandingPage.tsx).
 * The page follows the 2026-11-27 design (new_design/*.html): its sections, their
 * order and their French wording.
 *
 * EVERY CLAIM HERE MUST BE TRUE OF THE SHIPPED PRODUCT. This page is read by
 * institutions deciding whether to trust the platform with their students' records,
 * and by search and answer engines that will repeat it. Before adding or changing a
 * line, check that a plugin, a route or a script backs it:
 *  - no customer names, logos, testimonials or figures until they are authorised and
 *    measured (the design's mock-up testimonial and its three figures are NOT here
 *    for that reason — see `Partners` in ./sections.tsx);
 *  - no certification, no availability figure, no price, no video that does not exist;
 *  - the offers list what each tier really unlocks (contracts/subscription.ts).
 *
 * Copy is ENGLISH: every string is an i18n key, translated where it is rendered.
 */

export interface Item {
  icon: LucideIcon;
  title: TranslationKey;
  body: TranslationKey;
}

// ── Hero ─────────────────────────────────────────────────────────────────────
export const HERO_CHECKS: TranslationKey[] = [
  // {count} = LIVE_MODULE_COUNT, the same count the /modules page states.
  msg('{count} operational modules'),
  msg('Built-in AI assistant'),
  msg('Secure migration'),
  msg('SaaS, secure and scalable'),
];

// ── Challenges → benefits ────────────────────────────────────────────────────
export const CHALLENGES: Item[] = [
  {
    icon: Layers,
    title: msg('Scattered data'),
    body: msg('Files multiply, with no consolidated view and no way to steer.'),
  },
  {
    icon: ShieldAlert,
    title: msg('Quality and competency requirements'),
    body: msg('ISO 21001, the competency-based approach (APC) and a complex transformation of teaching.'),
  },
  {
    icon: Shuffle,
    title: msg('Migration risk and complexity'),
    body: msg('Fear of losing data and of interrupting academic services.'),
  },
];
export const BENEFITS: Item[] = [
  {
    icon: Workflow,
    title: msg('Unified, efficient management'),
    body: msg('Integrated, automated and collaborative processes.'),
  },
  {
    icon: Sparkles,
    title: msg('Intelligent support'),
    body: msg('AI, ISO 21001 and APC built in, for quality and performance.'),
  },
  {
    icon: ShieldCheck,
    title: msg('A controlled transition'),
    body: msg('A secure migration, with your data carried over and support from start to finish.'),
  },
];

// ── The modules ──────────────────────────────────────────────────────────────
// The LIVE modules of the /modules page (marketing/modules.ts), so both pages show
// the same list and the same count — never a second catalogue here. Only the icon
// and the tile colour (the design's palette) are this page's own.
export type Tone = 'green' | 'cyan' | 'brand' | 'orange' | 'red';
const TILE: Record<string, { icon: LucideIcon; tone: Tone }> = {
  dashboard: { icon: LayoutDashboard, tone: 'green' },
  analytics: { icon: BarChart3, tone: 'cyan' },
  'student-records': { icon: Users, tone: 'brand' },
  'courses-programs': { icon: BookOpen, tone: 'brand' },
  planning: { icon: CalendarDays, tone: 'brand' },
  assessment: { icon: ClipboardCheck, tone: 'cyan' },
  attendance: { icon: UserCheck, tone: 'cyan' },
  exams: { icon: ClipboardList, tone: 'cyan' },
  finance: { icon: Wallet, tone: 'orange' },
  documents: { icon: FileText, tone: 'brand' },
  'e-learning': { icon: MonitorPlay, tone: 'cyan' },
  competency: { icon: Target, tone: 'brand' },
  quality: { icon: BadgeCheck, tone: 'red' },
  'educational-intelligence': { icon: Brain, tone: 'cyan' },
  internships: { icon: Briefcase, tone: 'orange' },
  administration: { icon: Settings, tone: 'cyan' },
};
export const MODULES: { icon: LucideIcon; label: TranslationKey; tone: Tone }[] = MARKETING_MODULES.filter((m) => m.status === 'live').map((m) => ({
  label: m.title,
  ...(TILE[m.key] ?? { icon: Layers, tone: 'brand' as Tone }),
}));
export { LIVE_MODULE_COUNT } from '../../marketing/modules';

// ── Who it is for, role by role (cahier des charges §5: the eight publics) ──
// Not in the design's mock-up, but required: every public is named, with its
// priority message. Rendered compactly in the design's card style.
export interface Audience {
  icon: LucideIcon;
  title: TranslationKey;
  expects: TranslationKey;
  message: TranslationKey;
  points: TranslationKey[];
}
export const AUDIENCES: Audience[] = [
  {
    icon: Building2,
    title: msg('Executive management'),
    expects: msg('Consolidated vision and steering'),
    message: msg('Decide on reliable data'),
    points: [
      msg('One current picture of enrolment, results, attendance and revenue'),
      msg('Indicators consolidated across programmes, sites and academic years'),
      msg('Evidence ready for boards, ministries and accreditation bodies'),
    ],
  },
  {
    icon: Layers,
    title: msg('Academic management'),
    expects: msg('Pedagogical coordination'),
    message: msg('Unify programmes, assessment and competencies'),
    points: [
      msg('Programmes, modules and credit structures held in one place'),
      msg('Grading rules applied consistently, per programme and per class'),
      msg('Competency frameworks mapped onto the teaching that develops them'),
    ],
  },
  {
    icon: ClipboardList,
    title: msg('Registrar'),
    expects: msg('Smooth day-to-day operations'),
    message: msg('Cut duplicate entry and manual work'),
    points: [
      msg('One student record instead of a copy per service'),
      msg('Weekly sessions planned with conflicts flagged as you go'),
      msg('Certificates and attestations issued from a tracked request'),
    ],
  },
  {
    icon: BadgeCheck,
    title: msg('Quality officer'),
    expects: msg('Traceability and improvement'),
    message: msg('Structure quality follow-up and action plans'),
    points: [
      msg('ISO 21001 requirements with their compliance state and evidence'),
      msg('Internal audit preparation and non-conformity tracking'),
    ],
  },
  {
    icon: ShieldCheck,
    title: msg('IT management'),
    expects: msg('Security and integration'),
    message: msg('Migrate and connect without disruption'),
    points: [
      msg('A staged migration validated by the institution before switch-over'),
      msg('Single sign-on and Microsoft 365 account provisioning, on request'),
      msg('Per-institution data isolation, encryption at rest and a full audit trail'),
    ],
  },
  {
    icon: Wallet,
    title: msg('Finance'),
    expects: msg('Control of the flows'),
    message: msg('Connect financial management to academic life'),
    points: [
      msg('Fees, instalments and outstanding balances per student and programme'),
      msg('Receipts issued and recorded against the student file'),
      msg('Teacher fees computed from the sessions actually delivered'),
    ],
  },
  {
    icon: GraduationCap,
    title: msg('Teachers'),
    expects: msg('Useful teaching tools'),
    message: msg('Plan, assess and follow attainment'),
    points: [
      msg('Attendance and marks entered once, in the session'),
      msg('Competency assessment alongside conventional grading'),
      msg('Taught hours recorded automatically from the session clock'),
    ],
  },
  {
    icon: BookOpen,
    title: msg('Students and parents'),
    expects: msg('Centralised access'),
    message: msg('Timetable, results, documents and fees in one place'),
    points: [
      msg('Timetable, marks and attendance from any device'),
      msg('Documents requested and tracked without queuing at a counter'),
      msg('Parents see their own children, and only their own children'),
    ],
  },
];


// ── The EduScola difference ──────────────────────────────────────────────────
// Each bullet is a shipped capability (checked 2026-11-27): the assistant's tools
// (apps/gateway/src/assistant), assisted import, the iso-competency plugin
// (requirements, evidence, KPI, audits with corrective actions, competency
// mapping and assessment) and analytics/statistics. The mock-up's "teaching AI
// agent", "quality AI agent" and "predictive steering" (APC conversion, resource
// generation, drop-out prediction) do NOT exist and are not claimed.
export const DIFFERENCE: { icon: LucideIcon; title: TranslationKey; points: TranslationKey[] }[] = [
  {
    icon: Brain,
    title: msg('AI assistant'),
    points: [
      msg('Answers questions about your own data'),
      msg('Opens the right page and fills in the screens with you'),
      msg('Prepares changes that you approve before they run'),
      msg('AI-assisted import of student and teacher files'),
    ],
  },
  {
    icon: BadgeCheck,
    title: msg('Quality (ISO 21001) and competencies'),
    points: [
      msg('ISO 21001 requirements with their compliance status'),
      msg('Evidence and an indicator for each requirement'),
      msg('Internal audits and corrective actions'),
      msg('Competency frameworks linked to courses and assessed per student'),
    ],
  },
  {
    icon: LineChart,
    title: msg('Steering and statistics'),
    points: [
      msg('Enrolment, results, attendance and finance indicators'),
      msg('Enrolment and collections over time'),
      msg('Figures for each academic year'),
      msg('Indicators exported for your reports'),
    ],
  },
];

// ── Migration, in five steps ─────────────────────────────────────────────────
export const MIGRATION_STEPS: TranslationKey[] = [
  msg('Diagnosis & scoping'),
  msg('Preparation & data recovery'),
  msg('Tests & validation'),
  msg('Deployment & training'),
  msg('Follow-up & support'),
];

// EXAMPLES OF INSTITUTION TYPES, NOT A CUSTOMER LIST.
export const INSTITUTION_TYPES: { icon: LucideIcon; label: TranslationKey }[] = [
  { icon: Landmark, label: msg('Universities and faculties') },
  { icon: Wrench, label: msg('Engineering schools') },
  { icon: Building2, label: msg('Private schools and business schools') },
  { icon: BookOpen, label: msg('Institutes and training centres') },
  { icon: Network, label: msg('Multi-site groups') },
];

/*
 * Offers. Every line is TRUE OF THE SHIPPED PRODUCT: the caps are TIER_LIMITS and
 * the capabilities FEATURES_MAP in packages/contracts/src/subscription.ts — change a
 * tier there, change it here. The same claims are on /offres (marketing/offers.ts).
 * Amounts are never written here: they come from Stripe (components/marketing/Pricing). No trial, no SLA. "Recommended" is
 * the design's editorial choice, not a measured ranking.
 * Student payments belong to Starter. Professional adds assessment. Enterprise
 * adds the portals, planning, documents and the rest of finance.
 */
export interface Plan {
  icon: LucideIcon;
  name: TranslationKey;
  audience: TranslationKey;
  tier: 'starter' | 'professional' | 'enterprise';
  highlight: boolean;
  features: TranslationKey[];
}
export const PLANS: Plan[] = [
  {
    icon: Building2,
    name: msg('Starter'),
    audience: msg('For small structures'),
    tier: 'starter',
    highlight: false,
    features: [
      msg('Up to 200 students'),
      msg('Unlimited teachers and classes'),
      msg('Students, teachers, courses and classes'),
      msg('Programs and modules'),
      msg('Student fees, receipts and invoices'),
    ],
  },
  {
    icon: Landmark,
    name: msg('Professional'),
    audience: msg('For structured institutions'),
    tier: 'professional',
    highlight: true,
    features: [
      msg('Up to 1,000 students'),
      msg('Unlimited teachers and classes'),
      msg('Everything in Starter'),
      msg('Grades, exams, attendance and transcripts'),
    ],
  },
  {
    icon: Network,
    name: msg('Enterprise'),
    audience: msg('For large structures and groups'),
    tier: 'enterprise',
    highlight: false,
    features: [
      msg('Unlimited students'),
      msg('Unlimited teachers and classes'),
      msg('Everything in Professional'),
      msg('Teacher, student and parent spaces'),
      msg('Timetabling, admissions, internships and documents'),
      msg('Quality (ISO 21001), competencies and educational intelligence'),
      msg('Cash desk, teacher fees and the AI assistant'),
    ],
  },
];

/*
 * FAQ. Rendered on the page AND declared as FAQPage structured data, so each answer
 * must stand on its own, start with the answer, and be true.
 */
export const FAQS: { q: TranslationKey; a: TranslationKey }[] = [
  {
    q: msg('What is EduScola?'),
    a: msg('EduScola is a SaaS educational ERP for higher education and vocational training institutions. It brings student administration, teaching, planning, assessment, finance, documents, quality and decision support into one platform, published by Neivos Groupe.'),
  },
  {
    q: msg('Who is EduScola for?'),
    a: msg('Universities and higher education schools, private institutions, IT and vocational training centres, and training organisations with several sites or programmes. Inside the institution it serves management, the registrar, teachers, the quality and finance officers, students and parents.'),
  },
  {
    q: msg('How isolated is each institution’s data?'),
    a: msg('Completely. Every institution gets its own database schema and a dedicated subdomain: data is never shared or co-mingled between institutions, and every request is scoped by role on top of that.'),
  },
  {
    q: msg('Can several institutions really run on the same platform?'),
    a: msg('Yes, that is the core design. Universities, faculties, schools and training centers each run in their own fully independent space, with their own branding, users, roles and data, all on one platform.'),
  },
  {
    q: msg('How long does onboarding take?'),
    a: msg('Minutes. Registration provisions your workspace automatically: schema, modules and default roles included. There is no deployment step and nothing to install.'),
  },
  {
    q: msg('Can we migrate our existing data?'),
    a: msg('Yes. Migration is run as a project: analysis of the existing data, cleaning, test migrations, validation by your teams, then progressive deployment. Students and teachers can also be imported in bulk from spreadsheets, and the previous system stays available until you have validated the result.'),
  },
  {
    q: msg('What security measures does EduScola implement?'),
    a: msg('One database schema per institution, role-based permissions set screen by screen, hashed passwords, expiring sessions, optional two-factor authentication, encryption of the most sensitive personal fields and an audit trail. Single sign-on is available on request. EduScola claims no security certification.'),
  },
  {
    q: msg('Does it work on phones and tablets?'),
    a: msg('Yes. The interface is responsive: timetable, marks, attendance and documents are available from the browser of a phone or tablet, and it can be installed from the browser as an app. There is no app-store application to date.'),
  },
  {
    q: msg('In which languages is EduScola available?'),
    a: msg('The interface is available in French and in English, and each user chooses their own language. Records entered by the institution are displayed as they were written.'),
  },
  {
    q: msg('Does EduScola connect to Microsoft 365?'),
    a: msg('Yes. Single sign-on with a Microsoft or Google account, and the provisioning of Microsoft 365 accounts for Microsoft Teams, are built in. They are switched on during deployment, on request, whatever the offer.'),
  },
  {
    q: msg('How is EduScola priced?'),
    a: msg('There are three offers: Starter, Professional and Enterprise, which differ by capacity and by the modules included. Each offer is a monthly or annual subscription, paid online when you create your institution; the current prices are shown with the offers.'),
  },
];
