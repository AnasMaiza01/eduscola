import { z } from 'zod';
import { readTool, L, AssistantTool, Destination } from './types';

/**
 * The pages the assistant may open. Only these paths can ever be navigated to:
 * the model names a key, never a URL. `feature` and `roles` are the permission
 * the page's own route asks; the MCP server checks them before a destination is
 * returned.
 */
export const PAGES = {
  home: { path: '/dashboard', label: L('Dashboard', 'Tableau de bord'), feature: null },
  students: { path: '/dashboard/students', label: L('Students', 'Élèves'), feature: 'students' },
  classes: { path: '/dashboard/classes', label: L('Classes', 'Classes'), feature: 'classes' },
  courses: { path: '/dashboard/courses', label: L('Courses', 'Cours'), feature: 'courses' },
  programs: { path: '/dashboard/programs', label: L('Programs', 'Programmes'), feature: 'programs' },
  modules: { path: '/dashboard/modules', label: L('Modules', 'Modules'), feature: 'modules' },
  grades: { path: '/dashboard/grades', label: L('Grades', 'Notes'), feature: 'grades' },
  attendance: { path: '/dashboard/attendance', label: L('Attendance', 'Présences'), feature: 'attendance' },
  exams: { path: '/dashboard/exams', label: L('Exams', 'Examens'), feature: 'exams' },
  timetable: { path: '/dashboard/timetable', label: L('Timetable', 'Emploi du temps'), feature: 'timetabling' },
  planning: { path: '/dashboard/planning', label: L('Planning', 'Planning'), feature: 'timetabling', roles: ['Admin', 'Manager'] },
  documents: { path: '/dashboard/documents', label: L('Documents', 'Documents'), feature: 'documents' },
  internships: { path: '/dashboard/internships', label: L('Internships', 'Stages'), feature: 'internships' },
  messages: { path: '/dashboard/messages', label: L('Messages', 'Messages'), feature: 'messages' },
  announcements: { path: '/dashboard/announcements', label: L('Announcements', 'Annonces'), feature: 'announcements' },
  elearning: { path: '/dashboard/elearning', label: L('E-Learning', 'E-Learning'), feature: 'course-materials' },
  applicants: { path: '/dashboard/applicants', label: L('Applicants', 'Candidatures'), feature: 'admissions', roles: ['Admin', 'Manager'] },
  statistics: { path: '/dashboard/statistics', label: L('Statistics', 'Statistiques'), feature: 'statistics', roles: ['Admin', 'Manager'] },
  administration: { path: '/dashboard/administration', label: L('Administration', 'Administration'), feature: null, roles: ['Admin'] },
  settings: { path: '/dashboard/settings', label: L('Settings', 'Paramètres'), feature: null, roles: ['Admin'] },
  profile: { path: '/dashboard/profile', label: L('My profile', 'Mon profil'), feature: null },
  notifications: { path: '/dashboard/notifications', label: L('Notifications', 'Notifications'), feature: null },
} as const satisfies Record<string, Destination>;

export type PageKey = keyof typeof PAGES;
const PAGE_KEYS = Object.keys(PAGES) as [PageKey, ...PageKey[]];

export const OPEN_PAGE_TOOL: AssistantTool = readTool({
  name: 'open_page',
  title: L('Open a page', 'Ouvrir une page'),
  description: `Take the user to a page of the app so they can see it. Use it when they ask to go somewhere ("open the grades", "show me attendance"). Pages: ${Object.entries(PAGES).map(([k, p]) => `${k} (${p.label.en})`).join(', ')}. Answer with one short sentence saying which page you opened. Pages the user cannot use are refused.`,
  input: { page: z.enum(PAGE_KEYS).describe('The page to open') },
  feature: null,
  // Navigation reads nothing and changes nothing: the page itself is the route.
  destination: (args) => PAGES[args.page],
  run: async (_api, args) => ({ opened: PAGES[args.page].label.en, path: PAGES[args.page].path }),
});

export const NAVIGATION_TOOLS: readonly AssistantTool[] = [OPEN_PAGE_TOOL];
