/**
 * Header school badge.
 *
 * This used to be a dropdown that swapped the session between the schools an
 * account belongs to. It is now the plain name badge for everyone, including
 * accounts with several memberships: a school's dashboard should not offer a
 * way out into another school (feedback #1, lerno_academy). Memberships and
 * `POST /auth/switch-school` are untouched on the backend — a person with two
 * schools still reaches the other one by signing in on its own address.
 */
export function SchoolSwitcher({ school }: { school: string }) {
  return (
    <span className="flex min-w-0 items-center gap-1">
      {/* `truncate` alone did nothing here: a flex item defaults to
          `min-width: auto`, so the badge refused to shrink below its text and a
          long institution name ("Institut Supérieur des Études Technologiques…")
          widened the whole header past the viewport. */}
      <span
        title={school || undefined}
        className="min-w-0 max-w-[10rem] truncate [@container_(max-width:60rem)]:!max-w-[8rem] rounded-md bg-accent-50 px-2 py-0.5 text-sm font-semibold text-accent-700 dark:bg-accent-500/10 dark:text-accent-300 sm:max-w-[16rem]"
      >
        {school || '—'}
      </span>
    </span>
  );
}
