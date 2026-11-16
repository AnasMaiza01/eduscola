import { loadUser } from '../api';
import { StudentHome } from '../components/internships/StudentHome';
import { SupervisorHome } from '../components/internships/SupervisorHome';
import { StaffManager } from '../components/internships/StaffManager';
import { CompanySupervisorHome } from '../components/internships/CompanySupervisorHome';
import { COMPANY_SUPERVISOR_ROLE } from '../utils/moduleLabels';

/**
 * Internships (/dashboard/internships) for everyone who is not Admin/Manager —
 * App.tsx's `InternshipsRoute` sends Admin/Manager to StagesPage (which carries the
 * same manager plus offers, documents, dashboard and the type configuration).
 *
 *   Student  → their internships with the next step, and the offers they can apply to
 *   Parent   → the same, read-only, for their children
 *   Teacher  → the students they supervise: logbooks to review, evaluations to give
 *   Company supervisor → the interns whose internship names their e-mail
 *   others   → the manager (an unscoped custom role)
 *
 * The role only chooses WHICH screen to open. What each one may read or change is
 * decided by the API (ScopeService + the per-route checks), never here.
 */
export function InternshipsPage() {
  const role = loadUser()?.role ?? null;
  if (role === 'Student') return <StudentHome />;
  if (role === 'Parent') return <StudentHome readOnly />;
  if (role === 'Teacher') return <SupervisorHome />;
  if (role === COMPANY_SUPERVISOR_ROLE) return <CompanySupervisorHome />;
  return <div className="mx-auto max-w-6xl"><StaffManager /></div>;
}
