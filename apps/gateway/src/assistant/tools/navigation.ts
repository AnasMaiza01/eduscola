import { z } from 'zod';
import { readTool, L, AssistantTool, Destination } from './types';

const STAFF = ['Admin', 'Manager'] as const;
const ADMIN = ['Admin'] as const;

/**
 * The pages the assistant may open. Only these paths can ever be navigated to:
 * the model names a key, never a URL. `feature` and `roles` are the permission
 * the page's own route asks; the MCP server checks them before a destination is
 * returned (the page's own guard stays the authority).
 *
 * KEEP IN STEP WITH THE SIDEBAR (`apps/web/src/shell/AppShell.tsx`) and the
 * route table (`App.tsx`): the list had drifted, so the assistant did not know
 * "Académique", "Scolarité" or "Évaluations" when asked to open them. `aka`
 * carries the names people actually say, French first.
 */
export const PAGES = {
  home: { path: '/dashboard', label: L('Dashboard', 'Tableau de bord'), feature: null, aka: 'accueil, home' },

  // Academic
  academics: { path: '/dashboard/academics', label: L('Academics', 'Académique'), feature: 'courses', aka: 'académique, academic page, filières, programmes, semestres, unités, UE, modules, matières' },
  pedagogiques: { path: '/dashboard/pedagogiques', label: L('Pédagogiques', 'Pédagogiques'), feature: 'courses', roles: STAFF, aka: 'pédagogie, teaching staff, affectations' },
  teachers: { path: '/dashboard/pedagogiques?tab=teachers', label: L('Teachers', 'Enseignants'), feature: 'teachers', roles: STAFF, aka: 'enseignants, professeurs, profs' },
  scolarite: { path: '/dashboard/scolarite', label: L('Scolarité', 'Scolarité'), feature: 'students', roles: STAFF, aka: 'student office, registrar, vie scolaire' },
  scolarite_students: { path: '/dashboard/scolarite?tab=students', label: L('Students (Scolarité)', 'Étudiants (Scolarité)'), feature: 'students', roles: STAFF, aka: 'liste des étudiants, élèves, inscrits' },
  scolarite_classes: { path: '/dashboard/scolarite?tab=classes', label: L('Classes (Scolarité)', 'Classes (Scolarité)'), feature: 'classes', roles: STAFF, aka: 'groupes, cohortes' },
  class_assignment: { path: '/dashboard/scolarite?tab=class-assignment', label: L('Class assignment', 'Affectation aux classes'), feature: 'students', roles: STAFF, aka: 'affecter des étudiants à une classe' },
  absences: { path: '/dashboard/scolarite?tab=absences', label: L('Student absences', 'Absences'), feature: 'students', roles: STAFF, aka: 'absences des étudiants' },
  grade_entry: { path: '/dashboard/scolarite?tab=grades', label: L('Grade entry (Scolarité)', 'Saisie des notes (Scolarité)'), feature: 'grades', roles: STAFF, aka: 'saisir les notes' },
  pre_enrollments: { path: '/dashboard/scolarite?tab=pre-enrollments', label: L('Pre-enrollments', 'Pré-inscriptions'), feature: 'students', roles: STAFF, aka: 'préinscriptions' },
  re_enrollments: { path: '/dashboard/scolarite?tab=re-enrollments', label: L('Re-enrollments', 'Réinscriptions'), feature: 'students', roles: STAFF, aka: 'réinscrire, passage au niveau suivant' },
  parents: { path: '/dashboard/scolarite?tab=parents', label: L('Parents', 'Parents'), feature: 'students', roles: STAFF },
  administrative_documents: { path: '/dashboard/scolarite?tab=documents', label: L('Administrative documents', 'Documents administratifs'), feature: 'students', roles: STAFF, aka: 'attestations, certificats de scolarité, cartes étudiant' },
  student_requests: { path: '/dashboard/scolarite?tab=requests', label: L('Student requests', 'Demandes des étudiants'), feature: 'students', roles: STAFF, aka: 'demandes' },
  students: { path: '/dashboard/students', label: L('Students', 'Étudiants'), feature: 'students', aka: 'élèves' },
  classes: { path: '/dashboard/classes', label: L('Classes', 'Classes'), feature: 'classes' },
  courses: { path: '/dashboard/courses', label: L('Courses', 'Cours'), feature: 'courses', aka: 'matières' },
  programs: { path: '/dashboard/programs', label: L('Programs', 'Filières'), feature: 'programs', aka: 'programmes' },
  modules: { path: '/dashboard/modules', label: L('Modules', 'Modules'), feature: 'modules' },
  applicants: { path: '/dashboard/applicants', label: L('Admissions', 'Admissions'), feature: 'admissions', roles: STAFF, aka: 'candidatures, candidats, applicants' },
  internships: { path: '/dashboard/internships', label: L('Internships', 'Stages'), feature: 'internships', aka: 'PFE, stages en entreprise' },
  health_internships: { path: '/dashboard/health-plugin/hospitals', label: L('Clinical Internships', 'Stages cliniques'), feature: 'internships', roles: ['Admin', 'Manager', 'Student'], aka: 'hôpitaux, services hospitaliers, places de stage, terrains de stage' },
  grades: { path: '/dashboard/grades', label: L('Grades', 'Notes'), feature: 'grades' },
  evaluations: { path: '/dashboard/evaluations', label: L('Evaluations', 'Évaluations'), feature: 'grades', roles: ['Admin', 'Manager', 'Teacher'], aka: 'devoirs, contrôles' },
  transcripts: { path: '/dashboard/transcripts', label: L('Transcripts', 'Relevés de notes'), feature: 'transcripts', aka: 'bulletins' },
  exams: { path: '/dashboard/exams', label: L('Exams', 'Examens'), feature: 'exams' },
  attendance: { path: '/dashboard/attendance', label: L('Attendance', 'Assiduité'), feature: 'attendance', aka: 'présences' },
  roll_call: { path: '/dashboard/roll-call', label: L('Roll call', 'Appel'), feature: 'attendance', roles: ['Teacher'], aka: 'faire l’appel' },
  elearning: { path: '/dashboard/elearning', label: L('E-Learning', 'E-Learning'), feature: 'course-materials', aka: 'supports de cours, fichiers de cours' },
  competencies: { path: '/dashboard/competencies', label: L('Competencies', 'Compétences'), feature: 'competency' },

  // Planning
  planning: { path: '/dashboard/planning', label: L('Planning', 'Planning'), feature: 'timetabling', roles: STAFF, aka: 'séances, calendrier, année universitaire' },
  timetable: { path: '/dashboard/timetable', label: L('Timetable', 'Emploi du temps'), feature: 'timetabling' },
  teacher_sessions: { path: '/dashboard/teacher-sessions', label: L('My teaching sessions', 'Mes séances'), feature: 'teacher-portal', roles: ['Teacher'] },

  // Finance
  finances: { path: '/dashboard/finances', label: L('Finances', 'Finances'), feature: null, roles: STAFF, aka: 'caisse, dépenses, échéances, comptabilité' },
  payments: { path: '/dashboard/payments', label: L('Student payments', 'Paiements'), feature: 'student-payments', aka: 'frais de scolarité' },

  // Communication
  messages: { path: '/dashboard/messages', label: L('Messages', 'Messages'), feature: 'messages', aka: 'messagerie' },
  documents: { path: '/dashboard/documents', label: L('Documents', 'Documents'), feature: 'documents', aka: 'demandes de documents' },
  announcements: { path: '/dashboard/announcements', label: L('Announcements', 'Annonces'), feature: 'announcements' },
  notifications: { path: '/dashboard/notifications', label: L('Notifications', 'Notifications'), feature: null },
  contact: { path: '/dashboard/contact', label: L('Contacts', 'Contacts'), feature: 'contact', roles: ADMIN, aka: 'messages du site' },
  my_child: { path: '/dashboard/my-child', label: L('My child', 'Mon enfant'), feature: null, roles: ['Parent'] },

  // Steering and administration
  statistics: { path: '/dashboard/statistics', label: L('Statistics', 'Statistiques'), feature: 'statistics', roles: STAFF, aka: 'indicateurs, tableaux de bord' },
  iso: { path: '/dashboard/iso', label: L('ISO 21001', 'ISO 21001'), feature: 'iso', roles: ADMIN, aka: 'qualité, audits' },
  administration: { path: '/dashboard/administration', label: L('Administration', 'Administration'), feature: null, roles: ADMIN },
  users: { path: '/dashboard/administration?tab=users', label: L('Users & roles', 'Utilisateurs et rôles'), feature: null, roles: ADMIN, aka: 'comptes, permissions' },
  data_import: { path: '/dashboard/import', label: L('Data import', 'Import de données'), feature: null, roles: ADMIN, aka: 'importer' },
  audit: { path: '/dashboard/audit', label: L('Audit & errors', 'Audit et erreurs'), feature: null, roles: ADMIN, aka: 'journal' },
  problem_reports: { path: '/dashboard/feedback', label: L('Problem reports', 'Signalements'), feature: null, roles: ADMIN, aka: 'feedback' },
  subscription: { path: '/dashboard/subscription', label: L('Subscription', 'Abonnement'), feature: null, roles: ADMIN, aka: 'offre, plan' },
  settings: { path: '/dashboard/settings', label: L('Settings', 'Paramètres'), feature: null, roles: ADMIN, aka: 'logo, thème, branding' },
  profile: { path: '/dashboard/profile', label: L('My profile', 'Mon profil'), feature: null, aka: 'mot de passe, compte' },
} as const satisfies Record<string, Destination>;

export type PageKey = keyof typeof PAGES;
const PAGE_KEYS = Object.keys(PAGES) as [PageKey, ...PageKey[]];

export const OPEN_PAGE_TOOL: AssistantTool = readTool({
  name: 'open_page',
  title: L('Open a page', 'Ouvrir une page'),
  description: `Take the user to a page of the app so they can see it. Use it when they ask to go somewhere ("open the grades", "va sur la page académique", "show me attendance"). Match what the user says to the closest page by its English name, French name or the other names in brackets; the user may say only part of a name or add "page"/"module". If two pages fit equally, ask which one. Pages, as key = English / French [other names]: ${Object.entries(PAGES as Record<string, Destination>).map(([k, p]) => `${k} = ${p.label.en} / ${p.label.fr}${p.aka ? ` [${p.aka}]` : ''}`).join('; ')}. Answer with one short sentence saying which page you opened. Pages the user cannot use are refused.`,
  input: { page: z.enum(PAGE_KEYS).describe('The page to open') },
  feature: null,
  // Navigation reads nothing and changes nothing: the page itself is the route.
  destination: (args) => PAGES[args.page],
  run: async (_api, args) => ({ opened: PAGES[args.page].label.en, path: PAGES[args.page].path }),
});

export const NAVIGATION_TOOLS: readonly AssistantTool[] = [OPEN_PAGE_TOOL];
