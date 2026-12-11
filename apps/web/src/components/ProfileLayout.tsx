import { ReactNode } from 'react';
import { Info, LucideIcon } from 'lucide-react';

/**
 * The ONE profile anatomy every person page shares — the student record's
 * (#409): a banner, the avatar overlapping it, name + status badges + contact
 * line, the actions on the right, then a strip of the facts asked for most;
 * below it a tab bar and section cards with an icon title.
 *
 * Student, teacher, parent, user-account and "My profile" pages all render
 * through these pieces, so a person looks the same whichever role they hold
 * and whichever door they were opened from. Change the look HERE, not in a
 * page, or the pages drift apart again.
 */

export const initialsOf = (name: string | null | undefined): string =>
  (name ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';

/** Initials disc sized to sit in the header's avatar slot (same box as StudentAvatar size="2xl"). */
export function InitialsAvatar({ name }: { name: string | null | undefined }) {
  return (
    <span className="grid h-20 w-20 place-items-center rounded-full bg-brand-100 text-2xl font-bold text-brand-700 dark:bg-brand-500/20 dark:text-brand-200">
      {initialsOf(name)}
    </span>
  );
}

export function ProfileHeader({
  avatar,
  title,
  badges,
  contact,
  below,
  actions,
  facts,
  cover,
  coverAction,
}: {
  /** The avatar itself (photo or initials) plus any overlay control, e.g. a camera button. */
  avatar: ReactNode;
  title: ReactNode;
  badges?: ReactNode;
  /** The grey line under the name: e-mail, phone, id… */
  contact?: ReactNode;
  /** Anything else under the contact line (photo errors, a "remove photo" link). */
  below?: ReactNode;
  actions?: ReactNode;
  /** `<HeaderFact>` elements — up to four read best. */
  facts?: ReactNode;
  /** Account cover photo. Absent → the brand gradient. */
  cover?: string | null;
  /** Control drawn on the banner (change / remove the cover). */
  coverAction?: ReactNode;
}) {
  return (
    <div className="card relative overflow-hidden p-0">
      <div className="relative h-20">
        {cover ? (
          <img src={cover} alt="" className="h-20 w-full object-cover" />
        ) : (
          <div aria-hidden="true" className="h-20 bg-gradient-to-r from-brand-600/90 via-brand-500/80 to-accent-500/70" />
        )}
        {coverAction && <div className="absolute right-3 top-3">{coverAction}</div>}
      </div>
      <div className="flex flex-wrap items-end justify-between gap-4 px-6 pb-5">
        <div className="flex min-w-0 items-start gap-4">
          <div className="relative -mt-10 shrink-0 rounded-full border-4 border-white bg-white dark:border-surface-900 dark:bg-surface-900">
            {avatar}
          </div>
          <div className="min-w-0 pt-3">
            <div className="flex flex-wrap items-center gap-2">
              {/* A person's name is data: rendered as stored, never translated. */}
              <h1 className="truncate text-2xl font-bold tracking-tight" translate="no">{title}</h1>
              {badges}
            </div>
            {contact && <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-surface-500">{contact}</div>}
            {below}
          </div>
        </div>
        {/* ml-auto keeps the actions on the right even when they wrap below
            the name on a narrow window, instead of dropping under the avatar. */}
        {actions && <div className="ml-auto flex flex-wrap items-center justify-end gap-2">{actions}</div>}
      </div>
      {facts && (
        <dl className="grid grid-cols-2 border-t border-surface-200 dark:border-surface-800 sm:grid-cols-4">{facts}</dl>
      )}
    </div>
  );
}

/** `raw`: the value is stored data (a name, a class…), never translated. */
export function HeaderFact({ icon: Icon, label, value, raw }: { icon: LucideIcon; label: string; value: string; raw?: boolean }) {
  return (
    <div className="flex min-w-0 items-start gap-3 border-surface-200 px-6 py-3 dark:border-surface-800 sm:[&:not(:first-child)]:border-l">
      <Icon size={16} className="mt-0.5 shrink-0 text-surface-400" />
      <div className="min-w-0">
        <dt className="text-[11px] font-medium uppercase tracking-wide text-surface-400">{label}</dt>
        <dd className="line-clamp-2 break-words text-sm font-medium leading-snug text-surface-800 dark:text-surface-200" title={value || undefined} {...(raw ? { translate: 'no' as const } : {})}>
          {value || '—'}
        </dd>
      </div>
    </div>
  );
}

export interface ProfileTab<T extends string> {
  id: T;
  label: string;
  icon: LucideIcon;
}

export function ProfileTabs<T extends string>({
  tabs,
  active,
  onChange,
}: {
  tabs: ReadonlyArray<ProfileTab<T>>;
  active: T;
  onChange: (id: T) => void;
}) {
  return (
    <div className="flex gap-1 overflow-x-auto rounded-xl border border-surface-200 bg-white p-1 dark:border-surface-800 dark:bg-surface-900">
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          className={
            'inline-flex shrink-0 items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition ' +
            (active === t.id
              ? 'bg-brand-600 text-white shadow-sm'
              : 'text-surface-500 hover:bg-surface-100 hover:text-surface-800 dark:hover:bg-surface-800 dark:hover:text-surface-200')
          }
          onClick={() => onChange(t.id)}
        >
          <t.icon size={15} /> {t.label}
        </button>
      ))}
    </div>
  );
}

export function SectionTitle({ title, icon: Icon = Info }: { title: ReactNode; icon?: LucideIcon }) {
  return (
    <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-surface-500">
      <span className="grid h-7 w-7 place-items-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-300">
        <Icon size={15} />
      </span>
      {title}
    </h2>
  );
}

/** A read-only section card: icon title + a two-column label/value grid. Empty values are skipped. */
export function InfoSection({
  title,
  icon,
  rows,
  action,
}: {
  title: ReactNode;
  icon?: LucideIcon;
  rows: Array<{ label: string; value: ReactNode }>;
  action?: ReactNode;
}) {
  const filled = rows.filter((r) => r.value !== null && r.value !== undefined && r.value !== '');
  return (
    <div className="card space-y-4">
      <div className="flex items-center justify-between gap-2">
        <SectionTitle title={title} icon={icon} />
        {action}
      </div>
      {filled.length > 0 && (
        <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
          {filled.map((r) => (
            <div key={r.label}>
              <dt className="text-xs font-medium uppercase tracking-wide text-surface-400">{r.label}</dt>
              <dd className="mt-0.5 break-words text-sm text-surface-800 dark:text-surface-200">{r.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
