import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { Briefcase, FolderKanban, Users } from 'lucide-react';
import { StudentHome } from '../components/internships/StudentHome';
import { SupervisorHome } from '../components/internships/SupervisorHome';
import { CompanySupervisorHome } from '../components/internships/CompanySupervisorHome';
import { useStagesAccess } from '../components/internships/stages-access';
import { msg, useI18n, type TranslationKey } from '../i18n';
import { StagesPage } from './StagesPage';

/** The manifest's per-capacity entries, worded and drawn here (the sidebar shows ONE "Internships" link). */
const SPACE_LABELS: Record<string, TranslationKey> = {
  Internships: msg('Management'),
  'My internship': msg('My internship'),
  'My supervisions': msg('My supervisions'),
  'My intern': msg('My intern'),
};
const SPACE_ICONS: Record<string, typeof Briefcase> = { 'folder-kanban': FolderKanban, briefcase: Briefcase, users: Users };

/**
 * Internships (/dashboard/internships/:view). The VIEW is a capacity declared in
 * the plugin manifest and opened by a permission — never a role name:
 *
 *   manage      → a management permission (validations, planning, configuration)
 *   student     → stages.dossier.own: my file, my journal, my defenses
 *   supervision → stages.encadrement.manage: the students I supervise, my juries
 *   company     → stages.stagiaire.view: the interns whose file names my e-mail
 *
 * The sidebar has a single "Internships" entry; a viewer with several
 * capacities switches between them with the bar at the top of this page.
 * /dashboard/internships alone lands on the viewer's first declared home; a
 * viewer with no permission (e.g. a parent) gets the read-only file list. What
 * each screen may read or change is decided by the API, never here.
 */
export function InternshipsPage() {
  const { view } = useParams<{ view?: string }>();
  const { loading, has, management, home, nav } = useStagesAccess();
  if (loading) return null;
  const open: Record<string, boolean> = {
    manage: management,
    student: has('stages.dossier.own'),
    supervision: has('stages.encadrement.manage'),
    company: has('stages.stagiaire.view'),
  };
  if (!view) return home ? <Navigate to={home} replace /> : <StudentHome readOnly />;
  if (!open[view]) return <Navigate to="/dashboard/internships" replace />;
  const screen = view === 'manage' ? <StagesPage />
    : view === 'supervision' ? <SupervisorHome />
      : view === 'company' ? <CompanySupervisorHome />
        : <StudentHome />;
  // One switch entry per distinct space (the manifest repeats "manage" once per management permission).
  const spaces = nav.filter((e, i) => nav.findIndex((x) => x.to === e.to) === i);
  return (
    <>
      {spaces.length > 1 && <SpaceSwitcher spaces={spaces} current={`/dashboard/internships/${view}`} />}
      {screen}
    </>
  );
}

function SpaceSwitcher({ spaces, current }: { spaces: Array<{ to: string; label: string; icon?: string }>; current: string }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  return (
    <nav aria-label={t('Internship spaces')} className="stages-ui mx-auto mb-5 flex w-full max-w-[1220px] flex-wrap gap-1 rounded-2xl border border-surface-200 bg-white p-1.5 dark:border-surface-800 dark:bg-surface-900">
      {spaces.map((s) => {
        const Icon = SPACE_ICONS[s.icon ?? ''] ?? Briefcase;
        const active = s.to === current;
        return (
          <button key={s.to} type="button" aria-current={active ? 'page' : undefined} onClick={() => navigate(s.to)}
            className={`inline-flex min-h-[44px] items-center gap-2.5 rounded-[10px] px-3 text-[14.5px] transition ${active ? 'bg-brand-500/10 font-semibold text-brand-700 dark:bg-brand-500/20 dark:text-brand-300' : 'font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800'}`}>
            <Icon size={18} aria-hidden />{t(SPACE_LABELS[s.label] ?? msg('Internships'))}
          </button>
        );
      })}
    </nav>
  );
}
