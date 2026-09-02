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
 * Copy is ENGLISH: autotranslate.ts treats the DOM as English and restores it
 * verbatim when switching back from French, so French literals here would make
 * English unreachable. See the note in ContactSection.tsx.
 */

export type ModuleStatus = 'live' | 'roadmap';

export interface MarketingModule {
  /** Stable key. Matches LEAD_MODULE_KEYS in api.ts where the two overlap. */
  key: string;
  title: string;
  summary: string;
  users: string[];
  features: string[];
  benefits: string[];
  /** File name under /screenshots, or null when no capture exists yet. */
  screenshot: string | null;
  status: ModuleStatus;
}

export const MARKETING_MODULES: MarketingModule[] = [
  {
    key: 'dashboard',
    title: 'Dashboard',
    summary:
      'The state of the institution on one screen, the moment you sign in — enrolment, staffing, class load and outstanding fees, each drawn live from the module that owns it.',
    users: ['Executive management', 'Academic management', 'Registrar'],
    features: [
      'Live enrolment, teaching-staff and class counts',
      'Plan usage against the subscribed limits',
      'Shared academic calendar with the current day highlighted',
      'Quick actions into the modules used most often',
      'Unread internal messages',
    ],
    benefits: [
      'A single, current picture instead of four spreadsheets',
      'Decisions taken on the same figures the departments see',
      'Anomalies visible the day they appear, not at year end',
    ],
    screenshot: 'dashboard.png',
    status: 'live',
  },
  {
    key: 'analytics',
    title: 'Analytics',
    summary:
      'Cohort performance, attendance trends and financial reporting across the whole institution, with the ability to compare classes, programmes and academic years.',
    users: ['Executive management', 'Academic management', 'Quality officer'],
    features: [
      'Results by cohort, programme and module',
      'Attendance and absenteeism trends',
      'Revenue, outstanding fees and collection rates',
      'Comparison across academic years',
    ],
    benefits: [
      'Evidence for accreditation and steering committees',
      'Under-performing modules identified while the term can still be changed',
      'Reporting that does not depend on one person’s spreadsheet',
    ],
    screenshot: 'analytics.png',
    status: 'live',
  },
  {
    key: 'student-records',
    title: 'Student records',
    summary:
      'The complete registry of students, teachers, classes and parents, with role-scoped access so each person sees exactly the records their function requires.',
    users: ['Registrar', 'Administration', 'Academic management'],
    features: [
      'Full student file: identity, contact, enrolment, class, fees, documents',
      'Teacher records with subjects, contracts and taught hours',
      'Parent accounts linked to their own children only',
      'Bulk import from Excel/CSV with column mapping',
      'Export of the full record set for reporting',
    ],
    benefits: [
      'The end of duplicate data entry across services',
      'One authoritative record per person',
      'Access limited by role, not by trust',
    ],
    screenshot: 'student-records.png',
    status: 'live',
  },
  {
    key: 'courses-programs',
    title: 'Courses and programmes',
    summary:
      'Subjects, modules, programmes and credit structures organised per institution, with the grading rules each programme applies.',
    users: ['Academic management', 'Programme coordinators', 'Teachers'],
    features: [
      'Programmes, modules and subjects with credits and coefficients',
      'Per-programme grading formula (continuous assessment vs. examination)',
      'Per-class override of the weighting when a course needs it',
      'Class groups with capacity, room and weekly hours',
    ],
    benefits: [
      'Programme structures that survive a change of coordinator',
      'Grading rules applied consistently, not re-derived each session',
      'A curriculum that can actually be audited',
    ],
    screenshot: 'courses-programs.png',
    status: 'live',
  },
  {
    key: 'planning',
    title: 'Planning and timetables',
    summary:
      'A drag-and-drop timetable builder with live conflict detection, room allocation and a shared academic calendar.',
    users: ['Registrar', 'Academic management', 'Teachers', 'Students'],
    features: [
      'Drag-and-drop construction with instant conflict shading',
      'Teacher, room and class double-booking refused server-side',
      'Even/odd week alternation',
      'Ten-step undo and redo',
      'Daily planning view and room occupancy',
    ],
    benefits: [
      'Timetables built in an afternoon rather than a fortnight',
      'Conflicts caught at the moment of the drop',
      'One published schedule everyone reads from',
    ],
    screenshot: 'planning.png',
    status: 'live',
  },
  {
    key: 'assessment',
    title: 'Assessment and deliberation',
    summary:
      'Marks, examinations, attendance, transcripts and full jury deliberation — from the first continuous-assessment mark to the signed procès-verbal.',
    users: ['Teachers', 'Academic management', 'Jury members', 'Registrar'],
    features: [
      'Marks by category: continuous assessment, examination, resit, project',
      'Examination scheduling with seating plans and invigilators',
      'Jury deliberation applying each programme’s formula',
      'Decisions and mentions, resit lists, module debts',
      'PV, émargement, laureate and resit sheets as PDF',
    ],
    benefits: [
      'A deliberation session that runs on computed averages, not manual arithmetic',
      'Every decision traceable to the marks that produced it',
      'Transcripts issued without re-keying anything',
    ],
    screenshot: 'assessment.png',
    status: 'live',
  },
  {
    key: 'attendance',
    title: 'Attendance',
    summary:
      'Session-by-session attendance for every class, feeding both the student file and the teacher’s taught-hours record.',
    users: ['Teachers', 'Registrar', 'Parents', 'Students'],
    features: [
      'Attendance register per session, marked in one pass',
      'Absence totals per student, class and period',
      'Teacher session clock producing actual taught hours',
      'Attendance reports as PDF',
    ],
    benefits: [
      'Absenteeism visible before it becomes a failure',
      'Parents informed from the same record the school keeps',
      'Teacher payment based on hours actually taught',
    ],
    screenshot: 'attendance.png',
    status: 'live',
  },
  {
    key: 'exams',
    title: 'Examinations',
    summary:
      'Examination sessions with rooms, invigilators and deterministic seating plans that respect room capacity.',
    users: ['Registrar', 'Academic management', 'Teachers'],
    features: [
      'Examination calendar per class and module',
      'Room assignment with capacity checking',
      'Invigilator assignment',
      'Seeded seating plan, reproducible and printable',
    ],
    benefits: [
      'Seating plans generated instead of drawn',
      'Capacity conflicts refused rather than discovered on the day',
      'Signature sheets produced from the plan itself',
    ],
    screenshot: 'exams.png',
    status: 'live',
  },
  {
    key: 'finance',
    title: 'Finance',
    summary:
      'Student fees, instalments, receipts and overdue tracking, plus teacher fees computed from the sessions actually delivered.',
    users: ['Finance officer', 'Executive management', 'Registrar', 'Parents'],
    features: [
      'Fee schedules, instalments and payment status per student',
      'Receipts as PDF',
      'Outstanding and overdue tracking',
      'Teacher fees calculated from recorded sessions',
    ],
    benefits: [
      'Collection followed continuously rather than at term end',
      'Financial position tied to the academic record it comes from',
      'Payroll inputs that do not need reconstructing',
    ],
    screenshot: 'finance.png',
    status: 'live',
  },
  {
    key: 'documents',
    title: 'Documents',
    summary:
      'A catalogue of issuable documents with a request workflow — requested, prepared, delivered or refused — and parent e-signature where it is required.',
    users: ['Registrar', 'Students', 'Parents', 'Administration'],
    features: [
      'Document type catalogue managed by the institution',
      'Request workflow with status and history',
      'Certificates, attestations, transcripts and receipts as PDF',
      'Parent electronic signature',
    ],
    benefits: [
      'Counter queues replaced by a tracked request',
      'Every issued document recorded against the student file',
      'Turnaround that can be measured',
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
    title: 'Course materials',
    summary:
      'Documents attached to a course by the teacher who owns it, and downloadable by exactly the students enrolled in it — no parallel accounts to create, no second platform to keep in step.',
    users: ['Teachers', 'Students', 'Academic management'],
    features: [
      'Files attached to a course, with a title and description',
      'Download restricted to the students enrolled in that course',
      'Upload and removal reserved to the course’s own teacher',
    ],
    benefits: [
      'Course documents where the course already is',
      'No separate learning platform to administer',
      'Access that follows enrolment, with nothing to grant by hand',
    ],
    // No capture yet: the tab is new. A module without a screenshot says so
    // rather than borrowing a neighbouring module's picture.
    screenshot: null,
    status: 'live',
  },
  {
    key: 'competency',
    title: 'Competency framework',
    summary:
      'Competency frameworks mapped onto courses, assessed per student, with the gaps made visible.',
    users: ['Academic management', 'Teachers', 'Quality officer'],
    features: [
      'Competency reference frameworks',
      'Mapping of competencies to programmes and teaching units',
      'Assessment by competency alongside marks',
      'Per-student attainment tracking and gap visualisation',
    ],
    benefits: [
      'A competency approach that is operated, not just documented',
      'Evidence of attainment for accreditation bodies',
      'Gaps identified per student rather than per cohort average',
    ],
    screenshot: 'competency.png',
    status: 'live',
  },
  {
    key: 'quality',
    title: 'Quality and accreditation',
    summary:
      'ISO 21001 requirements, compliance indicators, internal audits and improvement plans, kept in the same system as the evidence they refer to.',
    users: ['Quality officer', 'Executive management', 'Academic management'],
    features: [
      'Requirement register with compliance state',
      'Quality indicators and their history',
      'Internal audit preparation and findings',
      'Non-conformity tracking and improvement plans',
    ],
    benefits: [
      'An audit trail that already exists when the auditor arrives',
      'Improvement actions with owners and dates',
      'Documentary structure aligned with ISO 21001',
    ],
    screenshot: 'quality.png',
    status: 'live',
  },
  {
    key: 'educational-intelligence',
    title: 'Educational intelligence',
    summary:
      'Analysis over the institution’s own data: performance patterns, students at risk, and suggested actions. Results are decision support and remain subject to validation by the responsible staff.',
    users: ['Executive management', 'Academic management', 'Quality officer'],
    features: [
      'Academic performance analysis by cohort and module',
      'Trend identification across periods',
      'Detection of at-risk situations',
      'Suggested actions and an assistant over institutional data',
    ],
    benefits: [
      'Attention directed at the students who need it soonest',
      'Patterns surfaced that a monthly report would miss',
      'Analysis grounded in the institution’s own records',
    ],
    screenshot: null,
    status: 'live',
  },
  {
    key: 'internships',
    title: 'Internships and company relations',
    summary:
      'Internship placements with supervisors, reports, evaluation and validation — the bridge between the programme and the employer.',
    users: ['Internship coordinators', 'Teachers', 'Students', 'Partner companies'],
    features: [
      'Placement records with host company and supervisor',
      'Internship report submission',
      'Evaluation out of 20 and formal validation',
      'Follow-up per student and per cohort',
    ],
    benefits: [
      'Placements followed rather than merely recorded',
      'Evaluation captured in the student file',
      'A usable view of employer relationships',
    ],
    screenshot: 'internships.png',
    status: 'live',
  },
  {
    key: 'administration',
    title: 'Administration',
    summary:
      'Users, roles, permissions, branding, subscription and audit — the controls that make the institution’s space its own.',
    users: ['Administrators', 'IT'],
    features: [
      'Users and role assignment',
      'View and write permissions per role, per module',
      'Institution branding: logo, colours, sign-in page, theme',
      'Audit trail of sensitive actions and error log',
      'Subscription and module activation',
    ],
    benefits: [
      'Access granted by function rather than by habit',
      'A space that carries the institution’s identity, not the vendor’s',
      'Actions traceable when a question is asked later',
    ],
    screenshot: 'administration.png',
    status: 'live',
  },
  {
    key: 'alumni',
    title: 'Alumni and employability',
    summary:
      'Graduate tracking, employment outcomes and alumni relations. Announced on the roadmap and not available today — it is listed here so that interest in it can be recorded, not because it can be demonstrated.',
    users: ['Executive management', 'Career services', 'Alumni relations'],
    features: [
      'Graduate directory and cohort follow-up',
      'Employment outcome tracking',
      'Alumni communication',
    ],
    benefits: [
      'Employability evidence for accreditation and marketing',
      'A maintained relationship with graduates',
    ],
    screenshot: null,
    status: 'roadmap',
  },
];

export const LIVE_MODULE_COUNT = MARKETING_MODULES.filter((m) => m.status === 'live').length;
