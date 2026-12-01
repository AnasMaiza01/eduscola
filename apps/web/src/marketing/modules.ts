/**
 * The module catalogue behind the public /modules page (cahier des charges §7,
 * "Page Modules").
 *
 * The CDC lists seventeen modules and requires SIX things for each one:
 *   1. une présentation courte      → `summary`
 *   2. les utilisateurs concernés   → `users`
 *   3. les principales fonctionnalités → `features`
 *   4. les bénéfices attendus       → `benefits`
 *   5. un visuel ou une capture d'écran → `screenshot`
 *   6. un appel à la démonstration  → rendered per card by the page
 *
 * `screenshot` names a file in /public/screenshots produced by
 * scripts/capture-screenshots.mjs — a REAL capture of the running product
 * against a seeded demo institution, not a mockup. A module with no capture
 * carries `screenshot: null` and the page says so plainly rather than borrowing
 * another module's picture.
 *
 * `status` is the honesty valve. `live` means the module is in production today;
 * `roadmap` means it is not, and the page badges it. §7 is explicit that nothing
 * may be presented as operational before validation — the Alumni module is the
 * case in point, and it is the reason this field exists rather than a comment.
 *
 * Copy is interface text we wrote, so every string is a `msg()` key (French in
 * i18n/locales/fr/marketing.ts), translated where the page renders it.
 */

import { msg, type TranslationKey } from '../i18n';

export type ModuleStatus = 'live' | 'roadmap';

export interface MarketingModule {
  /** Stable key. Matches LEAD_MODULE_KEYS in api.ts where the two overlap. */
  key: string;
  title: TranslationKey;
  summary: TranslationKey;
  users: TranslationKey[];
  features: TranslationKey[];
  benefits: TranslationKey[];
  /** File name under /screenshots, or null when no capture exists yet. */
  screenshot: string | null;
  status: ModuleStatus;
}

export const MARKETING_MODULES: MarketingModule[] = [
  {
    key: 'dashboard',
    title: msg('Dashboard'),
    summary:
      msg('The state of the institution on one screen, the moment you sign in: enrolment, staffing, class load and outstanding fees, each drawn live from the module that owns it.'),
    users: [msg('Executive management'), msg('Academic management'), msg('Registrar')],
    features: [
      msg('Live enrolment, teaching-staff and class counts'),
      msg('Plan usage against the subscribed limits'),
      msg('Shared academic calendar with the current day highlighted'),
      msg('Quick actions into the modules used most often'),
      msg('Unread internal messages'),
    ],
    benefits: [
      msg('A single, current picture instead of four spreadsheets'),
      msg('Decisions taken on the same figures the departments see'),
      msg('Anomalies visible the day they appear, not at year end'),
    ],
    screenshot: 'dashboard.png',
    status: 'live',
  },
  {
    key: 'analytics',
    title: msg('Analytics'),
    summary:
      msg('Cohort performance, attendance trends and financial reporting across the whole institution, with the ability to compare classes, programmes and academic years.'),
    users: [msg('Executive management'), msg('Academic management'), msg('Quality officer')],
    features: [
      msg('Results by cohort, programme and module'),
      msg('Attendance and absenteeism trends'),
      msg('Revenue, outstanding fees and collection rates'),
      msg('Comparison across academic years'),
    ],
    benefits: [
      msg('Evidence for accreditation and steering committees'),
      msg('Under-performing modules identified while the term can still be changed'),
      msg('Reporting that does not depend on one person’s spreadsheet'),
    ],
    screenshot: 'analytics.png',
    status: 'live',
  },
  {
    key: 'student-records',
    title: msg('Student records'),
    summary:
      msg('The complete registry of students, teachers, classes and parents, with role-scoped access so each person sees exactly the records their function requires.'),
    users: [msg('Registrar'), msg('Administration'), msg('Academic management')],
    features: [
      msg('Full student file: identity, contact, enrolment, class, fees, documents'),
      msg('Teacher records with subjects, contracts and taught hours'),
      msg('Parent accounts linked to their own children only'),
      msg('Bulk import from Excel/CSV with column mapping'),
      msg('Export of the full record set for reporting'),
    ],
    benefits: [
      msg('The end of duplicate data entry across services'),
      msg('One authoritative record per person'),
      msg('Access limited by role, not by trust'),
    ],
    screenshot: 'student-records.png',
    status: 'live',
  },
  {
    key: 'courses-programs',
    title: msg('Courses and programmes'),
    summary:
      msg('Subjects, modules, programmes and credit structures organised per institution, with the grading rules each programme applies.'),
    users: [msg('Academic management'), msg('Programme coordinators'), msg('Teachers')],
    features: [
      msg('Programmes, modules and subjects with credits and coefficients'),
      msg('Per-programme grading formula (continuous assessment vs. examination)'),
      msg('Per-class override of the weighting when a course needs it'),
      msg('Class groups with capacity, room and weekly hours'),
    ],
    benefits: [
      msg('Programme structures that survive a change of coordinator'),
      msg('Grading rules applied consistently, not re-derived each session'),
      msg('A curriculum that can actually be audited'),
    ],
    screenshot: 'courses-programs.png',
    status: 'live',
  },
  {
    key: 'planning',
    title: msg('Planning and timetables'),
    summary:
      msg('A drag-and-drop timetable builder with live conflict detection, room allocation and a shared academic calendar.'),
    users: [msg('Registrar'), msg('Academic management'), msg('Teachers'), msg('Students')],
    features: [
      msg('Drag-and-drop construction with instant conflict shading'),
      msg('Teacher, room and class double-booking refused server-side'),
      msg('Even/odd week alternation'),
      msg('Ten-step undo and redo'),
      msg('Daily planning view and room occupancy'),
    ],
    benefits: [
      msg('Timetables built in an afternoon rather than a fortnight'),
      msg('Conflicts caught at the moment of the drop'),
      msg('One published schedule everyone reads from'),
    ],
    screenshot: 'planning.png',
    status: 'live',
  },
  {
    key: 'assessment',
    title: msg('Assessment and deliberation'),
    summary:
      msg('Marks, examinations, attendance, transcripts and full jury deliberation: from the first continuous-assessment mark to the signed procès-verbal.'),
    users: [msg('Teachers'), msg('Academic management'), msg('Jury members'), msg('Registrar')],
    features: [
      msg('Marks by category: continuous assessment, examination, resit, project'),
      msg('Examination scheduling with seating plans and invigilators'),
      msg('Jury deliberation applying each programme’s formula'),
      msg('Decisions and mentions, resit lists, module debts'),
      msg('PV, émargement, laureate and resit sheets as PDF'),
    ],
    benefits: [
      msg('A deliberation session that runs on computed averages, not manual arithmetic'),
      msg('Every decision traceable to the marks that produced it'),
      msg('Transcripts issued without re-keying anything'),
    ],
    screenshot: 'assessment.png',
    status: 'live',
  },
  {
    key: 'attendance',
    title: msg('Attendance'),
    summary:
      msg('Session-by-session attendance for every class, feeding both the student file and the teacher’s taught-hours record.'),
    users: [msg('Teachers'), msg('Registrar'), msg('Parents'), msg('Students')],
    features: [
      msg('Attendance register per session, marked in one pass'),
      msg('Absence totals per student, class and period'),
      msg('Teacher session clock producing actual taught hours'),
      msg('Attendance reports as PDF'),
    ],
    benefits: [
      msg('Absenteeism visible before it becomes a failure'),
      msg('Parents informed from the same record the school keeps'),
      msg('Teacher payment based on hours actually taught'),
    ],
    screenshot: 'attendance.png',
    status: 'live',
  },
  {
    key: 'exams',
    title: msg('Examinations'),
    summary:
      msg('Examination sessions with rooms, invigilators and deterministic seating plans that respect room capacity.'),
    users: [msg('Registrar'), msg('Academic management'), msg('Teachers')],
    features: [
      msg('Examination calendar per class and module'),
      msg('Room assignment with capacity checking'),
      msg('Invigilator assignment'),
      msg('Seeded seating plan, reproducible and printable'),
    ],
    benefits: [
      msg('Seating plans generated instead of drawn'),
      msg('Capacity conflicts refused rather than discovered on the day'),
      msg('Signature sheets produced from the plan itself'),
    ],
    screenshot: 'exams.png',
    status: 'live',
  },
  {
    key: 'finance',
    title: msg('Finance'),
    summary:
      msg('Student fees, instalments, receipts and overdue tracking, plus teacher fees computed from the sessions actually delivered.'),
    users: [msg('Finance officer'), msg('Executive management'), msg('Registrar'), msg('Parents')],
    features: [
      msg('Fee schedules, instalments and payment status per student'),
      msg('Receipts as PDF'),
      msg('Outstanding and overdue tracking'),
      msg('Teacher fees calculated from recorded sessions'),
    ],
    benefits: [
      msg('Collection followed continuously rather than at term end'),
      msg('Financial position tied to the academic record it comes from'),
      msg('Payroll inputs that do not need reconstructing'),
    ],
    screenshot: 'finance.png',
    status: 'live',
  },
  {
    key: 'documents',
    title: msg('Documents'),
    summary:
      msg('A catalogue of issuable documents with a request workflow (requested, prepared, delivered or refused) and parent e-signature where it is required.'),
    users: [msg('Registrar'), msg('Students'), msg('Parents'), msg('Administration')],
    features: [
      msg('Document type catalogue managed by the institution'),
      msg('Request workflow with status and history'),
      msg('Certificates, attestations, transcripts and receipts as PDF'),
      msg('Parent electronic signature'),
    ],
    benefits: [
      msg('Counter queues replaced by a tracked request'),
      msg('Every issued document recorded against the student file'),
      msg('Turnaround that can be measured'),
    ],
    screenshot: 'documents.png',
    status: 'live',
  },
  {
    // The Moodle integration this entry used to describe was removed: it was
    // never configured in any deployment, and what it wrapped — a synchronised
    // copy of the registry — is not what students used. Course files are.
    // The `key` stays 'e-learning' because it is a LeadModuleKey the demo form
    // and /modules links already carry.
    key: 'e-learning',
    title: msg('Course materials'),
    summary:
      msg('Documents attached to a course by the teacher who owns it, and downloadable by exactly the students enrolled in it, no parallel accounts to create, no second platform to keep in step.'),
    users: [msg('Teachers'), msg('Students'), msg('Academic management')],
    features: [
      msg('Files attached to a course, with a title and description'),
      msg('Download restricted to the students enrolled in that course'),
      msg('Upload and removal reserved to the course’s own teacher'),
    ],
    benefits: [
      msg('Course documents where the course already is'),
      msg('No separate learning platform to administer'),
      msg('Access that follows enrolment, with nothing to grant by hand'),
    ],
    // No capture yet: the tab is new. A module without a screenshot says so
    // rather than borrowing a neighbouring module's picture.
    screenshot: null,
    status: 'live',
  },
  {
    key: 'competency',
    title: msg('Competency framework'),
    summary:
      msg('Competency frameworks mapped onto courses, assessed per student, with the gaps made visible.'),
    users: [msg('Academic management'), msg('Teachers'), msg('Quality officer')],
    features: [
      msg('Competency reference frameworks'),
      msg('Mapping of competencies to programmes and teaching units'),
      msg('Assessment by competency alongside marks'),
      msg('Per-student attainment tracking and gap visualisation'),
    ],
    benefits: [
      msg('A competency approach that is operated, not just documented'),
      msg('Evidence of attainment for accreditation bodies'),
      msg('Gaps identified per student rather than per cohort average'),
    ],
    screenshot: 'competency.png',
    status: 'live',
  },
  {
    key: 'quality',
    title: msg('Quality and accreditation'),
    summary:
      msg('ISO 21001 requirements, compliance indicators, internal audits and improvement plans, kept in the same system as the evidence they refer to.'),
    users: [msg('Quality officer'), msg('Executive management'), msg('Academic management')],
    features: [
      msg('Requirement register with compliance state'),
      msg('Quality indicators and their history'),
      msg('Internal audit preparation and findings'),
      msg('Non-conformity tracking and improvement plans'),
    ],
    benefits: [
      msg('An audit trail that already exists when the auditor arrives'),
      msg('Improvement actions with owners and dates'),
      msg('Documentary structure aligned with ISO 21001'),
    ],
    screenshot: 'quality.png',
    status: 'live',
  },
  {
    key: 'educational-intelligence',
    title: msg('Educational intelligence'),
    summary:
      msg('Analysis over the institution’s own data: performance patterns, students at risk, and suggested actions. Results are decision support and remain subject to validation by the responsible staff.'),
    users: [msg('Executive management'), msg('Academic management'), msg('Quality officer')],
    features: [
      msg('Academic performance analysis by cohort and module'),
      msg('Trend identification across periods'),
      msg('Detection of at-risk situations'),
      msg('Suggested actions and an assistant over institutional data'),
    ],
    benefits: [
      msg('Attention directed at the students who need it soonest'),
      msg('Patterns surfaced that a monthly report would miss'),
      msg('Analysis grounded in the institution’s own records'),
    ],
    screenshot: null,
    status: 'live',
  },
  {
    key: 'internships',
    title: msg('Internships and company relations'),
    summary:
      msg('Internships by year of study, with supervisors, a weekly journal, evaluation and validation: the bridge between the programme and the employer.'),
    users: [msg('Internship coordinators'), msg('Teachers'), msg('Students'), msg('Partner companies')],
    features: [
      msg('Placement records with host company and supervisor'),
      msg('A weekly internship journal, commented by the supervisor'),
      msg('Evaluation out of 20 and formal validation'),
      msg('Follow-up per student and per cohort'),
    ],
    benefits: [
      msg('Placements followed rather than merely recorded'),
      msg('Evaluation captured in the student file'),
      msg('A usable view of employer relationships'),
    ],
    screenshot: 'internships.png',
    status: 'live',
  },
  {
    key: 'administration',
    title: msg('Administration'),
    summary:
      msg('Users, roles, permissions, branding, subscription and audit: the controls that make the institution’s space its own.'),
    users: [msg('Administrators'), msg('IT')],
    features: [
      msg('Users and role assignment'),
      msg('View and write permissions per role, per module'),
      msg('Institution branding: logo, colours, sign-in page, theme'),
      msg('Audit trail of sensitive actions and error log'),
      msg('Subscription and module activation'),
    ],
    benefits: [
      msg('Access granted by function rather than by habit'),
      msg('A space that carries the institution’s identity, not the vendor’s'),
      msg('Actions traceable when a question is asked later'),
    ],
    screenshot: 'administration.png',
    status: 'live',
  },
  {
    key: 'alumni',
    title: msg('Alumni and employability'),
    summary:
      msg('Graduate tracking, employment outcomes and alumni relations. Announced on the roadmap and not available today: it is listed here so that interest in it can be recorded, not because it can be demonstrated.'),
    users: [msg('Executive management'), msg('Career services'), msg('Alumni relations')],
    features: [
      msg('Graduate directory and cohort follow-up'),
      msg('Employment outcome tracking'),
      msg('Alumni communication'),
    ],
    benefits: [
      msg('Employability evidence for accreditation and marketing'),
      msg('A maintained relationship with graduates'),
    ],
    screenshot: null,
    status: 'roadmap',
  },
];

export const LIVE_MODULE_COUNT = MARKETING_MODULES.filter((m) => m.status === 'live').length;
