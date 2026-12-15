/**
 * Header school badge: a plain name, never a way into another school (feedback #1,
 * lerno_academy). A person with an account in two schools signs in at each address.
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
