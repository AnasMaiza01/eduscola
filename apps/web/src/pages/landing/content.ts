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
  FolderOpen,
  GraduationCap,
  HardDrive,
  KeyRound,
  Layers,
  LayoutDashboard,
  ListChecks,
  Lock,
  MonitorPlay,
  Network,
  Palette,
  Rocket,
  Settings,
  ShieldCheck,
  Target,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { msg, type TranslationKey } from '../../i18n';

/**
 * The home page's CONTENT, apart from its layout (./sections.tsx, ../LandingPage.tsx).
 *
 * EVERY CLAIM HERE MUST BE TRUE OF THE SHIPPED PRODUCT. This page is read by
 * institutions deciding whether to trust the platform with their students' records,
 * and by search and answer engines that will repeat it. Before adding or changing a
 * line, check that a plugin, a route or a script backs it:
 *  - no customer names, logos, testimonials or figures (none are authorised or measured);
 *  - no certification, no availability figure, no price;
 *  - a module with no plugin is `roadmap`, shown as such, and never counted.
 * Two inherited lines were corrected against the code in the 2026-11 redesign:
 * timetables are no longer built by drag and drop (the planning module plans weekly
 * sessions and flags conflicts), and the ISO module stores requirements, evidence,
 * audits and status — it has no "improvement plans".
 *
 * Copy is ENGLISH: every string is an i18n key, translated where it is rendered.
 */

export interface Item {
  icon: LucideIcon;
  title: TranslationKey;
  body: TranslationKey;
}

// ── What is EduScola (the answer-engine block) ───────────────────────────────
export const DEFINITION_FACTS: { term: TranslationKey; answer: TranslationKey }[] = [
  {
    term: msg('Who it is for'),
    answer: msg('Universities, higher education schools, private institutions and vocational training centres.'),
  },
  {
    term: msg('What it covers'),
    answer: msg('Student administration, teaching, planning, assessment, finance, documents, internships, quality and competencies: 14 modules in production.'),
  },
  {
    term: msg('How it is delivered'),
    answer: msg('As a web application (SaaS). Each institution has its own isolated data space, its own subdomain and its own visual identity.'),
  },
  { term: msg('Who makes it'), answer: msg('Neivos Groupe, a technology company based in Tunisia.') },
];

// ── §7 Zone 3: the institutions' problems (cahier des charges, verbatim) ─────
export const PROBLEMS: TranslationKey[] = [
  msg('Data scattered across spreadsheets, with no authoritative copy'),
  msg('No visibility on performance or on the risks building up'),
  msg('Coordination between services done by email and corridor'),
  msg('Teaching tools disconnected from the academic record'),
  msg('A competency approach that is documented but not operated'),
  msg('Quality follow-up assembled by hand before each audit'),
  msg('The fear of losing years of data in a migration'),
];

// AN ILLUSTRATION, NOT A CASE STUDY: no named customer, no measured result.
export const USE_CASE_BEFORE: TranslationKey[] = [
  msg('Spreadsheets passed between services, each with its own version'),
  msg('Paper files for enrolment, attendance and justifications'),
  msg('Instant messaging for anything urgent, with no trace afterwards'),
  msg('Separate tools for marks, timetables and payments'),
];
export const USE_CASE_AFTER: TranslationKey[] = [
  msg('Students, classes and programmes in one record'),
  msg('Attendance and marks entered where they are produced'),
  msg('Weekly sessions planned with conflicts flagged as you go'),
  msg('Tuition, instalments and receipts against the same student file'),
  msg('Reports read from the data instead of rebuilt from it'),
];

// ── Product tour ─────────────────────────────────────────────────────────────
// `shot` names a pair of files in /public/screenshots (scripts/capture-screenshots.mjs
// captures them from the RUNNING application, on a throwaway tenant with fictional
// data; scripts/optimize-screenshots.mjs writes the .webp variants). Never a mockup.
export interface TourStop extends Item {
  shot: string;
}
const PLANNING_BODY = msg('Weekly sessions planned per class, teacher and room, with conflicts flagged before they happen, and a shared academic calendar.');
const QUALITY_BODY = msg('ISO 21001 requirements, supporting evidence, audits and compliance status, kept ready for accreditation.');

export const TOUR: TourStop[] = [
  {
    shot: 'dashboard',
    icon: LayoutDashboard,
    title: msg('Dashboard'),
    body: msg('A live overview of enrolment, attendance, results and revenue the moment you sign in.'),
  },
  {
    shot: 'student-records',
    icon: GraduationCap,
    title: msg('Student records'),
    body: msg('Students, teachers, classes and parents: the complete registry, with role-scoped access to every record.'),
  },
  { shot: 'planning', icon: CalendarDays, title: msg('Planning'), body: PLANNING_BODY },
  {
    shot: 'assessment',
    icon: ClipboardCheck,
    title: msg('Assessment'),
    body: msg('Grades, exams with seating plans, attendance, transcripts and full jury deliberations with PV export.'),
  },
  {
    shot: 'finance',
    icon: Wallet,
    title: msg('Finance'),
    body: msg('Student payments, invoicing and overdue tracking, plus teacher fees calculated from taught sessions.'),
  },
  { shot: 'quality', icon: BadgeCheck, title: msg('Quality & accreditation'), body: QUALITY_BODY },
];

// ── Modules, grouped by what an institution does with them ───────────────────
export interface ModuleGroup {
  title: TranslationKey;
  /** A capture shown inside the group's panel, or none. */
  shot?: string;
  modules: (Item & { roadmap?: boolean })[];
}
export const MODULE_GROUPS: ModuleGroup[] = [
  {
    title: msg('Academics and student life'),
    shot: 'courses-programs',
    modules: [
      {
        icon: GraduationCap,
        title: msg('Student records'),
        body: msg('Students, teachers, classes and parents: the complete registry, with role-scoped access to every record.'),
      },
      {
        icon: BookOpen,
        title: msg('Courses & programs'),
        body: msg('Subjects, modules, programs and credit structures, organised per institution.'),
      },
      { icon: CalendarDays, title: msg('Planning'), body: PLANNING_BODY },
      {
        icon: ClipboardCheck,
        title: msg('Assessment'),
        body: msg('Grades, exams with seating plans, attendance, transcripts and full jury deliberations with PV export.'),
      },
    ],
  },
  {
    title: msg('Finance and administration'),
    modules: [
      {
        icon: Wallet,
        title: msg('Finance'),
        body: msg('Student payments, invoicing and overdue tracking, plus teacher fees calculated from taught sessions.'),
      },
      {
        icon: FileText,
        title: msg('Documents'),
        body: msg('Certificates, attestations and transcripts: requested, approved, e-signed by parents and issued as PDF.'),
      },
      {
        icon: Briefcase,
        title: msg('Internships'),
        body: msg('Internship tracking end to end: company supervisors, student reports and graded evaluations with validation.'),
      },
      {
        icon: Settings,
        title: msg('Administration'),
        body: msg('Users, roles with granular view/write permissions, institution settings and subscription management.'),
      },
    ],
  },
  {
    title: msg('Teaching and competencies'),
    shot: 'competency',
    modules: [
      {
        icon: FolderOpen,
        title: msg('Course materials'),
        body: msg('Course documents published by the teacher and downloaded by the students enrolled in that course.'),
      },
      {
        icon: Target,
        title: msg('Competency framework'),
        body: msg('Reference frameworks, course mapping, competency assessment and per-student progress tracking.'),
      },
    ],
  },
  {
    title: msg('Quality and steering'),
    shot: 'analytics',
    modules: [
      { icon: BadgeCheck, title: msg('Quality & accreditation'), body: QUALITY_BODY },
      {
        icon: LayoutDashboard,
        title: msg('Dashboard'),
        body: msg('A live overview of enrolment, attendance, results and revenue the moment you sign in.'),
      },
      {
        icon: BarChart3,
        title: msg('Analytics'),
        body: msg('Cohort performance, attendance trends and financial reporting across your whole institution.'),
      },
      {
        icon: Brain,
        title: msg('Educational intelligence'),
        body: msg('AI over your own data: performance analysis, at-risk student detection and actionable recommendations.'),
      },
    ],
  },
];
/** NO CODE EXISTS for this one: it is shown flagged, and never counted as delivered. */
export const ROADMAP_MODULE: Item = {
  icon: Network,
  title: msg('Alumni & employability'),
  body: msg('Graduate network, employment surveys and professional insertion statistics.'),
};

// ── The eight publics of cahier des charges §5 ───────────────────────────────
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
      msg('Single sign-on and Microsoft 365 account provisioning'),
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

// ── Platform ─────────────────────────────────────────────────────────────────
export const TENANCY: Item[] = [
  {
    icon: Building2,
    title: msg('True multi-tenancy'),
    body: msg('Each institution gets its own database schema and subdomain ({school}.eduscola.net). Complete data isolation: your data stays yours.'),
  },
  {
    icon: Palette,
    title: msg('White-label ready'),
    body: msg('Every institution gets custom branding, logos and colours. Your platform, your identity.'),
  },
  {
    icon: Rocket,
    title: msg('Scalable architecture'),
    body: msg('A gateway-and-core services architecture, connected over an internal message bus, lets EduScola grow from a single training center to a multi-campus institution without a rewrite.'),
  },
];
/** Illustrative tenants for the isolation diagram: kinds of institution, not customers. */
export const DIAGRAM_TENANTS: { host: string; label: TranslationKey }[] = [
  { host: 'universite.eduscola.net', label: msg('A university') },
  { host: 'ecole.eduscola.net', label: msg('A school') },
  { host: 'centre.eduscola.net', label: msg('A training centre') },
];
export const DIAGRAM_OWN: TranslationKey[] = [
  msg('Own database schema'),
  msg('Own branding'),
  msg('Own roles and permissions'),
];

export const HOW_STEPS: { title: TranslationKey; body: TranslationKey }[] = [
  {
    title: msg('Register your institution'),
    body: msg('Sign up and your workspace is provisioned automatically: its own database schema, its own subdomain, isolated from every other institution.'),
  },
  {
    title: msg('Customise branding & invite users'),
    body: msg('Add your logo and colours, then invite admins, teachers, students and parents, each with exactly the permissions their role needs.'),
  },
  {
    title: msg('Run your educational activities'),
    body: msg('Admissions, academics, planning, assessment, finance and accreditation, all from your own space, from day one.'),
  },
];

// EXAMPLES OF INSTITUTION TYPES, NOT A CUSTOMER LIST.
export const INSTITUTION_TYPES: Item[] = [
  {
    icon: GraduationCap,
    title: msg('Universities and higher education schools'),
    body: msg('Several faculties or specialities, juries and deliberation, transcripts and accreditation obligations.'),
  },
  {
    icon: Building2,
    title: msg('Private institutions'),
    body: msg('Enrolment, tuition and instalments followed alongside the academic record rather than in a separate ledger.'),
  },
  {
    icon: MonitorPlay,
    title: msg('IT training centres'),
    body: msg('Short cohorts starting all year, trainers paid by delivered session, and course documents shared with each cohort.'),
  },
  {
    icon: Briefcase,
    title: msg('Vocational training centres'),
    body: msg('Competency frameworks, internships in companies and the paperwork each of them produces.'),
  },
  {
    icon: Network,
    title: msg('Training organisations'),
    body: msg('Several sites and programmes under one roof, each needing its own planning, attendance and reporting.'),
  },
];

// ── Security: each line is something the platform IMPLEMENTS ─────────────────
//   access control   → the role permission matrix + FeatureGuard
//   isolation        → one Postgres schema per institution (t_<tenant>)
//   authentication   → Argon2 hashing, signed sessions with expiry, optional MFA
//   data protection  → field-level encryption of personal data at rest
//   traceability     → the audit trail module, plus platform-side audit records
//   backups          → scripts/backup.sh (pg_dump, daily/weekly/monthly rotation)
export const SECURITY: Item[] = [
  {
    icon: KeyRound,
    title: msg('Access control'),
    body: msg('Each user holds only the permissions their role requires. Roles are defined by the institution, screen by screen, in viewing and in writing.'),
  },
  {
    icon: Building2,
    title: msg('Institution isolation'),
    body: msg('Each institution keeps its data in its own database schema. One establishment never reads another’s records.'),
  },
  {
    icon: Lock,
    title: msg('Secure authentication'),
    body: msg('Passwords are hashed, sessions expire, and two-factor authentication can be required. Single sign-on is available where the institution already uses it.'),
  },
  {
    icon: ShieldCheck,
    title: msg('Data protection'),
    body: msg('Personal information is handled with protection mechanisms appropriate to its sensitivity, including encryption of the most sensitive fields.'),
  },
  {
    icon: ListChecks,
    title: msg('Traceability'),
    body: msg('Significant operations are recorded so they can be reviewed afterwards: who changed what, and when.'),
  },
  {
    icon: HardDrive,
    title: msg('Backups'),
    body: msg('A backup strategy with regular rotation protects against data loss, and restoration is part of the operating procedure.'),
  },
];

export const MIGRATION_STEPS: TranslationKey[] = [
  msg('Analysis of the existing data'),
  msg('Preparation and cleaning'),
  msg('Migration tests'),
  msg('Validation by the institution'),
  msg('Progressive deployment'),
  msg('Training and support'),
];

/*
 * Offers. Every figure is TRUE OF THE SHIPPED PRODUCT: the caps are TIER_LIMITS and
 * the capabilities FEATURES_MAP in packages/contracts/src/subscription.ts — change a
 * tier there, change it here. No price (on quote, cahier des charges §7), no trial,
 * no SLA, and no "most popular" badge: nothing measures which offer is chosen most.
 */
export interface Plan {
  name: TranslationKey;
  audience: TranslationKey;
  cta: TranslationKey;
  to: string;
  highlight: boolean;
  features: TranslationKey[];
}
export const PLANS: Plan[] = [
  {
    name: msg('Essential'),
    audience: msg('Small structures'),
    cta: msg('Start Your Institution'),
    to: '/register',
    highlight: false,
    features: [
      msg('Up to 200 students, 20 teachers, 50 classes'),
      msg('Students, teachers, courses and classes'),
      msg('Programs and modules'),
      msg('Your own subdomain and custom branding'),
    ],
  },
  {
    name: msg('Professional'),
    audience: msg('Structured institutions'),
    cta: msg('Request a proposal'),
    to: '/demo',
    highlight: true,
    features: [
      msg('Up to 1,000 students, 100 teachers, 500 classes'),
      msg('Grades, exams, attendance and transcripts'),
      msg('Programs, modules and student payments'),
    ],
  },
  {
    name: msg('Institutional'),
    audience: msg('Large structures and groups'),
    cta: msg('Request a proposal'),
    to: '/demo',
    highlight: false,
    features: [
      msg('Unlimited students, teachers and classes'),
      msg('Teacher, student and parent spaces'),
      msg('Timetabling, admissions, internships and documents'),
      msg('Quality (ISO 21001), competencies and educational intelligence'),
      msg('Microsoft Teams integration, SSO and MFA'),
    ],
  },
];

/*
 * FAQ. Rendered on the page AND declared as FAQPage structured data, so each answer
 * must stand on its own, start with the answer, and be true. The previous list
 * promised a free trial, per-student billing and online assignment submission —
 * none of which exist — and was rewritten against the code in the 2026-11 redesign.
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
    q: msg('Which modules does EduScola include?'),
    a: msg('Fourteen modules are in production: dashboard, analytics, student records, courses and programmes, planning, assessment (grades, exams, attendance, transcripts, deliberation), finance, documents, course materials, competency framework, quality and accreditation (ISO 21001), educational intelligence, internships and administration. Which modules you get depends on the chosen offer.'),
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
    a: msg('One database schema per institution, role-based permissions set screen by screen, hashed passwords, expiring sessions, optional two-factor authentication and single sign-on, encryption of the most sensitive personal fields, an audit trail and rotating backups. EduScola claims no security certification.'),
  },
  {
    q: msg('Does it work on phones and tablets?'),
    a: msg('Yes. The interface is responsive: timetable, marks, attendance and documents are available from the browser of a phone or tablet, with nothing to install. There is no app-store application to date.'),
  },
  {
    q: msg('In which languages is EduScola available?'),
    a: msg('The interface is available in French and in English, and each user chooses their own language. Records entered by the institution are displayed as they were written.'),
  },
  {
    q: msg('Does EduScola connect to Microsoft 365?'),
    a: msg('Yes, on the Institutional offer: single sign-on and the provisioning of Microsoft 365 accounts for Microsoft Teams.'),
  },
  {
    q: msg('How is EduScola priced?'),
    a: msg('There are three offers: Essential, Professional and Institutional, which differ by capacity and by the modules included. Pricing is established with each institution and communicated on quote; no public price list is published.'),
  },
];
