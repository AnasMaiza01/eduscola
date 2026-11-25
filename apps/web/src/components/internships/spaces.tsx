import { NavLink } from 'react-router-dom';
import {
  Award, BarChart3, BookOpen, Briefcase, Building2, CalendarDays, CheckCircle2, ClipboardCheck, FileText, FolderOpen,
  Gavel, Home, KeyRound, Settings2, SlidersHorizontal, UserPlus, Users,
} from 'lucide-react';
import { msg, useI18n, type TranslationKey } from '../../i18n';
import type { StagesSpace } from '../../api';
import { TONE, type Tone } from './stages-ui';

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
  // « Fichiers » read as computer files (feedback #661): the screen lists internship files (dossiers).
  'validations.files': msg('Internship files'),
  'validations.supervision': msg('Supervision & quotas'),
  'validations.offers': msg('Offers & applications'),
  'validations.companies': msg('Companies'),
  'validations.dashboard': msg('Dashboard'),
  'validations.types': msg('Internship types'),
  'validations.settings': msg('Internship configuration'),
  'validations.permissions': msg('Permissions'),
  'supervision.overview': msg('Overview'),
  // Named by what the teacher DOES there (feedback #621: the tabs were unclear).
  'supervision.students': msg('Students I supervise'),
  'supervision.unassigned': msg('Offer to supervise'),
  'supervision.requests': msg('Track my requests'),
  'jury.defenses': msg('My defenses'),
  'company.interns': msg('My interns'),
  'student.overview': msg('Dashboard'),
  'student.dossier': msg('Documents'),
  'student.form': msg('PFE form'),
  'student.supervision': msg('stages::Supervision'),
  'student.journal': msg('Journal'),
  'student.progress': msg('Progress'),
  'student.closing': msg('Closing'),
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
  `inline-flex min-h-[44px] items-center gap-2.5 rounded-xl py-1.5 pl-1.5 pr-3.5 text-[14.5px] transition ${active
    ? 'bg-brand-600 font-semibold text-white shadow-sm dark:bg-brand-500'
    : 'font-medium text-surface-700 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800'}`;

/** One colour per menu entry, so a screen is found by its colour as much as by its name. */
const MENU_TONES: Tone[] = ['amber', 'sky', 'violet', 'emerald', 'brand', 'rose'];
export const menuTone = (index: number): Tone => MENU_TONES[index % MENU_TONES.length];
/** The icon of a menu entry (`icon` name from the server's manifest). */
export const menuIcon = (name?: string) => icon(name);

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

/**
 * The current space's own menu (server-filtered entries); hidden when the space has a single screen.
 * `labels` rewords an entry for this menu only (the validations space shows its three
 * configuration screens as one « Settings » entry).
 */
export function SpaceMenu({ space, menu, current, labels }: { space: string; menu: SpaceMenuEntry[]; current: string; labels?: Record<string, TranslationKey> }) {
  const { t } = useI18n();
  if (menu.length < 2) return null;
  return (
    <nav aria-label={t(SPACE_LABEL[space] ?? msg('Internships'))} className="flex flex-wrap gap-1 rounded-2xl border border-surface-200 bg-white p-1.5 dark:border-surface-800 dark:bg-surface-900">
      {menu.map((e, i) => {
        const Icon = icon(e.icon);
        const active = e.id === current;
        return (
          <NavLink key={e.id} to={spacePath(space, e.id)} aria-current={active ? 'page' : undefined} className={itemCls(active)}>
            <span aria-hidden className={`grid h-8 w-8 flex-none place-items-center rounded-lg ${active ? 'bg-white/20 text-white' : TONE[menuTone(i)].chip}`}><Icon size={17} /></span>
            {t(labels?.[e.id] ?? SECTION_LABEL[`${space}.${e.id}`])}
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
