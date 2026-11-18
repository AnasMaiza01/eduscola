import { NavLink } from 'react-router-dom';
import {
  Award, BarChart3, BookOpen, Briefcase, Building2, CalendarDays, CheckCircle2, ClipboardCheck, FileText, FolderOpen,
  Gavel, Home, KeyRound, Settings2, SlidersHorizontal, UserPlus, Users,
} from 'lucide-react';
import { msg, useI18n, type TranslationKey } from '../../i18n';
import type { StagesSpace } from '../../api';

/**
 * Role spaces of the internships module. Which spaces a viewer holds, and which
 * entries of each space's menu, come from the server (GET /internships/ui,
 * declared in the plugin manifest, filtered on the viewer's permissions and
 * relations). This file only words and draws them — never a role name, and
 * never `t()` on the API's strings: an entry the SPA has no wording for is a
 * screen it does not implement, so it is not offered.
 */

export const SPACE_LABEL: Record<string, TranslationKey> = {
  validations: msg('Validations'),
  supervision: msg('My supervisions'),
  jury: msg('My juries'),
  company: msg('My intern'),
  student: msg('My internship'),
};

/** `${space}.${entry}` → wording; also the list of screens the SPA implements. */
export const SECTION_LABEL: Record<string, TranslationKey> = {
  'validations.queue': msg('To validate'),
  'validations.files': msg('Files'),
  'validations.supervision': msg('Supervision & quotas'),
  'validations.documents': msg('Documents'),
  'validations.offers': msg('Offers & applications'),
  'validations.dashboard': msg('Dashboard'),
  'validations.types': msg('Internship types'),
  'validations.settings': msg('Internship configuration'),
  'validations.permissions': msg('Permissions'),
  'supervision.overview': msg('Overview'),
  'supervision.students': msg('My students'),
  'supervision.unassigned': msg('Students without a supervisor'),
  'jury.defenses': msg('My defenses'),
  'company.interns': msg('My interns'),
  'student.overview': msg('My internship'),
  'student.dossier': msg('File and documents'),
  'student.form': msg('PFE form'),
  'student.journal': msg('Internship journal'),
  'student.all': msg('All my internships'),
  'student.offers': msg('Opportunities'),
};

const ICONS: Record<string, typeof Briefcase> = {
  'clipboard-check': ClipboardCheck, users: Users, gavel: Gavel, building: Building2, briefcase: Briefcase,
  check: CheckCircle2, award: Award, 'file-text': FileText, chart: BarChart3, settings: Settings2,
  sliders: SlidersHorizontal, key: KeyRound, home: Home, 'user-plus': UserPlus, folder: FolderOpen,
  book: BookOpen, calendar: CalendarDays,
};
const icon = (name?: string) => ICONS[name ?? ''] ?? Briefcase;

export type SpaceMenuEntry = StagesSpace['menu'][number];
export const spacePath = (space: string, section?: string, item?: string) =>
  ['/dashboard/internships', space, section, item].filter(Boolean).join('/');

const itemCls = (active: boolean) =>
  `inline-flex min-h-[44px] items-center gap-2.5 rounded-[10px] px-3 text-[14.5px] transition ${active
    ? 'bg-brand-500/10 font-semibold text-brand-700 dark:bg-brand-500/20 dark:text-brand-300'
    : 'font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800'}`;

/**
 * Switch between the viewer's spaces (only when they hold several). Each space
 * is a separate interface: switching opens that space's own home and menu.
 */
export function SpaceSwitcher({ spaces, current }: { spaces: StagesSpace[]; current: string }) {
  const { t } = useI18n();
  if (spaces.length < 2) return null;
  return (
    <nav aria-label={t('Internship spaces')} className="stages-ui mx-auto mb-5 flex w-full max-w-[1220px] flex-wrap items-center gap-2 text-[13.5px]">
      <span className="font-semibold text-surface-600 dark:text-surface-400">{t('Space')}</span>
      <div className="flex flex-wrap gap-1 rounded-xl border border-surface-200 bg-white p-1 dark:border-surface-800 dark:bg-surface-900">
        {spaces.map((s) => {
          const Icon = icon(s.icon);
          const active = s.id === current;
          return (
            <NavLink key={s.id} to={spacePath(s.id)} aria-current={active ? 'page' : undefined}
              className={`inline-flex min-h-[40px] items-center gap-2 rounded-lg px-3 transition ${active ? 'bg-surface-900 font-semibold text-white dark:bg-surface-50 dark:text-surface-900' : 'font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800'}`}>
              <Icon size={16} aria-hidden />{t(SPACE_LABEL[s.id] ?? msg('Internships'))}
            </NavLink>
          );
        })}
      </div>
    </nav>
  );
}

/** The current space's own menu (server-filtered entries); hidden when the space has a single screen. */
export function SpaceMenu({ space, menu, current }: { space: string; menu: SpaceMenuEntry[]; current: string }) {
  const { t } = useI18n();
  if (menu.length < 2) return null;
  return (
    <nav aria-label={t(SPACE_LABEL[space] ?? msg('Internships'))} className="flex flex-wrap gap-1 rounded-2xl border border-surface-200 bg-white p-1.5 dark:border-surface-800 dark:bg-surface-900">
      {menu.map((e) => {
        const Icon = icon(e.icon);
        const active = e.id === current;
        return (
          <NavLink key={e.id} to={spacePath(space, e.id)} aria-current={active ? 'page' : undefined} className={itemCls(active)}>
            <Icon size={18} aria-hidden />{t(SECTION_LABEL[`${space}.${e.id}`])}
          </NavLink>
        );
      })}
    </nav>
  );
}

/** The props every space screen receives from the router. */
export interface SpaceScreenProps {
  section: string;
  item?: string;
  /** This space's menu as the viewer may see it (server-filtered, limited to screens the SPA has). */
  menu: SpaceMenuEntry[];
}
