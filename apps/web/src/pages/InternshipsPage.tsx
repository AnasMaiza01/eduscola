import { Navigate, useParams } from 'react-router-dom';
import { StudentHome } from '../components/internships/StudentHome';
import { SupervisorHome } from '../components/internships/SupervisorHome';
import { CompanySupervisorHome } from '../components/internships/CompanySupervisorHome';
import { useStagesAccess } from '../components/internships/stages-access';
import { StagesPage } from './StagesPage';

/**
 * Internships (/dashboard/internships/:view). The VIEW is a capacity declared in
 * the plugin manifest and opened by a permission — never a role name:
 *
 *   manage      → a management permission (validations, planning, configuration)
 *   student     → stages.dossier.own: my file, my journal, my defenses
 *   supervision → stages.encadrement.manage: the students I supervise, my juries
 *   company     → stages.stagiaire.view: the interns whose file names my e-mail
 *
 * A viewer with several capacities gets one menu entry per capacity (AppShell).
 * /dashboard/internships alone lands on the viewer's first declared home; a
 * viewer with no permission (e.g. a parent) gets the read-only file list. What
 * each screen may read or change is decided by the API, never here.
 */
export function InternshipsPage() {
  const { view } = useParams<{ view?: string }>();
  const { loading, has, management, home } = useStagesAccess();
  if (loading) return null;
  const open: Record<string, boolean> = {
    manage: management,
    student: has('stages.dossier.own'),
    supervision: has('stages.encadrement.manage'),
    company: has('stages.stagiaire.view'),
  };
  if (!view) return home ? <Navigate to={home} replace /> : <StudentHome readOnly />;
  if (!open[view]) return <Navigate to="/dashboard/internships" replace />;
  if (view === 'manage') return <StagesPage />;
  if (view === 'supervision') return <SupervisorHome />;
  if (view === 'company') return <CompanySupervisorHome />;
  return <StudentHome />;
}
