import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { InternshipDetail, type Viewer } from '../components/internships/InternshipDetail';
import { ArrowLeft } from 'lucide-react';
import { StagesFrame } from '../components/internships/stages-ui';
import { StudentJournal, usePfeDossier } from '../components/internships/StudentSpace';
import { LoadingState } from '../components/ui/States';
import { useI18n } from '../i18n';
import { StudentHome } from '../components/internships/StudentHome';
import { SupervisorHome } from '../components/internships/SupervisorHome';
import { CompanySupervisorHome } from '../components/internships/CompanySupervisorHome';
import { JuryHome } from '../components/internships/JuryHome';
import { useStagesAccess } from '../components/internships/stages-access';
import { SECTION_LABEL, SpaceSwitcher, spacePath, type SpaceScreenProps } from '../components/internships/spaces';
import { StagesPage } from './StagesPage';

/** Each role space is its own interface: its own screens, picked here by the space id. */
const SCREENS: Record<string, (p: SpaceScreenProps) => JSX.Element | null> = {
  validations: StagesPage,
  supervision: SupervisorHome,
  jury: JuryHome,
  company: CompanySupervisorHome,
  student: StudentHome,
};

/** How each space looks at one internship file opened as a page (/:space/:section/:id). The jury space uses `item` for its PV screen. */
const FILE_VIEWER: Record<string, Viewer> = { validations: 'staff', supervision: 'supervisor', company: 'company', student: 'student' };

// validations/supervision/:item is a professional supervisor's profile (feedback #522), not a file: StagesPage renders it.

/** One internship file as a page of its own: its own address, so Back (button or browser) returns to the list. */
function InternshipFilePage({ space, section, id }: { space: string; section: string; id: string }) {
  const navigate = useNavigate();
  const { has } = useStagesAccess();
  if (space === 'student' && section === 'journal') return <JournalPage id={id} />;
  return (
    <StagesFrame>
      <InternshipDetail asPage internshipId={id} viewer={FILE_VIEWER[space]} isAdmin={space === 'validations' && has('stages.documents.validate')}
        onClose={() => navigate(spacePath(space, section))} onChanged={() => undefined} />
    </StagesFrame>
  );
}

/** Addresses from before the spaces existed (bookmarks, links in e-mails). */
const LEGACY_SPACE: Record<string, string> = { manage: 'validations' };

/**
 * Internships — /dashboard/internships/:space/:section/:item. A SPACE is a kind
 * of user (administration, academic supervisor, juror, company supervisor,
 * student), declared in the plugin manifest and offered by the SERVER (GET
 * /internships/ui) to the viewers who hold its permissions — and, for the jury,
 * who actually sit on a jury. Each space has its own home (first entry of its
 * menu), its own menu (also server-filtered), routes and screens; they share
 * only the shell and the components. A viewer holding a single space sees only
 * that one; with several they switch between them, menus are never merged.
 * The school decides who gets which space in Configuration › Permissions.
 *
 * /dashboard/internships alone lands on the viewer's first space; a viewer with
 * no space (e.g. a parent) gets the read-only file list. What each screen may
 * read or change is still decided by the API, never here.
 */
export function InternshipsPage() {
  const { space, section, item } = useParams<{ space?: string; section?: string; item?: string }>();
  const [params] = useSearchParams();
  const { loading, spaces, home } = useStagesAccess();
  if (loading) return null;
  if (!space) return home ? <Navigate to={home} replace /> : <StudentHome readOnly section="all" menu={[]} />;
  if (LEGACY_SPACE[space]) return <Navigate to={spacePath(LEGACY_SPACE[space])} replace />;

  const current = spaces.find((s) => s.id === space);
  const Screen = SCREENS[space];
  if (!current || !Screen) return <Navigate to="/dashboard/internships" replace />;
  // Server-filtered menu ∩ the screens this SPA implements.
  const menu = current.menu.filter((e) => SECTION_LABEL[`${space}.${e.id}`]);
  if (!menu.length) return <Navigate to="/dashboard" replace />;
  if (!section) {
    // `?tab=` was the student space's address before it had routes.
    const target = menu.find((e) => e.id === params.get('tab')) ?? menu[0];
    return <Navigate to={spacePath(space, target.id)} replace />;
  }
  if (!menu.some((e) => e.id === section)) return <Navigate to={spacePath(space)} replace />;
  return (
    <>
      <SpaceSwitcher spaces={spaces} current={space} />
      {item && FILE_VIEWER[space] && !(space === 'validations' && section === 'supervision')
        ? <InternshipFilePage key={item} space={space} section={section} id={item} />
        : <Screen section={section} item={item} menu={menu} />}
    </>
  );
}

/** The student's daily journal of ONE internship, on a page of its own (feedback #529): it opens on today. */
function JournalPage({ id }: { id: string }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { dossier, error, reload } = usePfeDossier(id);
  return (
    <StagesFrame>
      <div className="flex flex-col gap-6">
        <div>
          <button type="button" onClick={() => navigate(spacePath('student', 'all', id))} className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-700 hover:underline dark:text-brand-300">
            <ArrowLeft size={15} aria-hidden /> {t('Back to the internship')}
          </button>
        </div>
        {dossier ? <StudentJournal dossier={dossier} onChanged={() => void reload()} />
          : error ? <p role="alert" className="text-sm text-red-600">{error}</p> : <LoadingState />}
      </div>
    </StagesFrame>
  );
}
