import type { Lang } from './config';

/**
 * A language's flag, drawn inline. It replaced the regional-indicator emoji drawn
 * by the self-hosted Twemoji font (index.css): the language menu is in the header
 * of every public page, so that 78 kB font was downloaded on every visit to show
 * two flags. Inline SVG costs nothing to fetch and looks the same on every system.
 * Decorative: the language's name is always next to it, or in the button's label.
 *
 * Sized in `em`, like the glyph it replaced, so the existing text-sm/base/lg
 * classes still size it.
 */
export function Flag({ lang, className = '' }: { lang: Lang; className?: string }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox={lang === 'en' ? '0 0 60 30' : '0 0 30 20'}
      preserveAspectRatio="xMidYMid slice"
      className={`inline-block h-[0.9em] w-[1.3em] shrink-0 overflow-hidden rounded-[2px] align-[-0.1em] ring-1 ring-black/10 ${className}`}
    >
      {lang === 'fr' && (
        <>
          <rect width="10" height="20" fill="#002654" />
          <rect x="10" width="10" height="20" fill="#fff" />
          <rect x="20" width="10" height="20" fill="#ce1126" />
        </>
      )}
      {lang === 'en' && (
        // No clip path, so no id: ids from the prerender's client render would not
        // match the ones hydration generates. At this size the thin centred red
        // diagonals read the same as the counterchanged ones.
        <>
          <rect width="60" height="30" fill="#012169" />
          <path d="M0,0L60,30M60,0L0,30" stroke="#fff" strokeWidth="6" />
          <path d="M0,0L60,30M60,0L0,30" stroke="#c8102e" strokeWidth="2" />
          <path d="M30,0v30M0,15h60" stroke="#fff" strokeWidth="10" />
          <path d="M30,0v30M0,15h60" stroke="#c8102e" strokeWidth="6" />
        </>
      )}
      {lang === 'ar' && (
        <>
          <rect width="30" height="20" fill="#e70013" />
          <circle cx="15" cy="10" r="5" fill="#fff" />
          <circle cx="15" cy="10" r="3.75" fill="#e70013" />
          <circle cx="15.95" cy="10" r="3" fill="#fff" />
          <polygon
            points="18.40,10.00 17.01,10.48 16.98,11.95 16.10,10.78 14.69,11.20 15.53,10.00 14.69,8.80 16.10,9.22 16.98,8.05 17.01,9.52"
            fill="#e70013"
          />
        </>
      )}
    </svg>
  );
}
