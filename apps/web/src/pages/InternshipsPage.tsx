import { Navigate, useParams, useSearchParams } from 'react-router-dom';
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
      <Screen section={section} item={item} menu={menu} />
    </>
  );
}
