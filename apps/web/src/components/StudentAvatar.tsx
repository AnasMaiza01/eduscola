import { User } from 'lucide-react';
import { initialsOf } from '../utils/studentPhoto';

/**
 * A student's face, everywhere one is shown.
 *
 * One component rather than an `<img>` per page, because the fallback is the
 * interesting part: most students have no photo, so what this renders most of
 * the time is the placeholder, and a roster where half the rows fall back to a
 * differently-shaped placeholder looks broken. The ladder is
 * photo → initials → generic icon, and every rung occupies exactly the same box.
 *
 * Sizes match the circles already in the app: `sm` is the roster/table row,
 * `md` the detail-page header (h-10, StudentDetailPage/TeacherDetailPage), `lg`
 * the profile card (h-12, ProfilePage), `xl` the child card (h-16, MyChildPage).
 */

const SIZES = {
  sm: { box: 'h-8 w-8', text: 'text-[11px]', icon: 14 },
  md: { box: 'h-10 w-10', text: 'text-xs', icon: 18 },
  lg: { box: 'h-12 w-12', text: 'text-sm', icon: 22 },
  xl: { box: 'h-16 w-16', text: 'text-lg', icon: 28 },
  '2xl': { box: 'h-24 w-24', text: 'text-2xl', icon: 40 },
} as const;

export type StudentAvatarSize = keyof typeof SIZES;

export function StudentAvatar({
  name,
  photo,
  size = 'md',
  className = '',
}: {
  name?: string | null;
  /** Display or thumbnail data URI; anything falsy falls through to initials. */
  photo?: string | null;
  size?: StudentAvatarSize;
  className?: string;
}) {
  const { box, text, icon } = SIZES[size];
  const initials = initialsOf(name);
  // Decorative: the student's name is always rendered as text beside this, so
  // announcing it twice only adds noise for a screen reader.
  const shell = `${box} shrink-0 overflow-hidden rounded-full ${className}`;

  if (photo) {
    return (
      <img
        src={photo}
        alt=""
        aria-hidden="true"
        loading="lazy"
        className={`${shell} bg-surface-100 object-cover dark:bg-surface-800`}
      />
    );
  }

  return (
    <span
      aria-hidden="true"
      title={name ?? undefined}
      className={`${shell} grid place-items-center bg-brand-100 font-semibold text-brand-700 dark:bg-brand-500/15 dark:text-brand-300`}
    >
      {initials ? <span className={text}>{initials}</span> : <User size={icon} />}
    </span>
  );
}
