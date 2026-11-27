import { Link } from 'react-router-dom';
import { useI18n } from '../i18n';

/**
 * The EduScola logo. Every file it draws lives in /public/brand and is cut from
 * the one source artwork (new_design/assets, see scripts/brand/build-logo-assets.py) —
 * never redraw, recolour, stretch or crop it here.
 *
 * THREE LOCKUPS
 *   default   mark + wordmark, no tagline. Headers and anything under 64px tall.
 *   `lockup`  the full artwork with its "Innovative ERP for Education" tagline.
 *             The tagline is ~1/9 of the height, so it is only legible from 64px
 *             up: use it large (footer), never in a navigation bar.
 *   `mark`    the cap alone, for tight spots. Decorative unless it stands alone.
 *
 * MINIMUM SIZES: default 24px tall, `lockup` 64px, `mark` 16px.
 * CLEAR SPACE: keep at least the height of the cap's board (≈ a third of the logo's
 * height) free on every side; the files carry no built-in padding.
 *
 * SURFACES. The wordmark's "Edu" and the cap's left face are navy, so on a dark
 * surface they must be the light variant: `tone="dark"` forces it (a navy section on a light page),
 * `tone="light"` forces the navy one, and the default `auto` follows the app's
 * dark mode. `auto` renders both files and hides one; the hidden one is
 * `loading="lazy"`, which browsers do not fetch while it is display:none.
 *
 * `width`/`height` are the files' intrinsic sizes, so the browser reserves the box
 * before the image arrives (no layout shift); CSS sets the displayed height and
 * `w-auto` keeps the ratio.
 */
const FILES = {
  logo: { light: '/brand/eduscola-logo.webp', dark: '/brand/eduscola-logo-dark.webp', width: 685, height: 144 },
  lockup: { light: '/brand/eduscola-lockup.webp', dark: '/brand/eduscola-lockup-dark.webp', width: 1222, height: 257 },
  mark: { light: '/brand/eduscola-mark.webp', dark: '/brand/eduscola-mark-dark.webp', width: 301, height: 301 },
} as const;

export function Logo({
  mark = false,
  lockup = false,
  tone = 'auto',
  className,
  to = '/',
  priority = false,
}: {
  mark?: boolean;
  lockup?: boolean;
  /** The SURFACE the logo sits on: `dark` picks the light wordmark. */
  tone?: 'auto' | 'light' | 'dark';
  className?: string;
  to?: string | null;
  /** Above the fold (the header): fetch eagerly and first. */
  priority?: boolean;
}) {
  const { t } = useI18n();
  const file = FILES[mark ? 'mark' : lockup ? 'lockup' : 'logo'];
  const size = className ?? (mark ? 'h-9 w-auto' : lockup ? 'h-16 w-auto' : 'h-8 w-auto');
  // Always named: an image search or a reader of the bare HTML has only this. Inside
  // the link, the link's own aria-label replaces it, so it is not announced twice.
  const alt = lockup ? 'EduScola — Innovative ERP for Education' : 'EduScola';
  const one = (src: string, extra: string, eager: boolean) => (
    <img
      src={src}
      alt={alt}
      width={file.width}
      height={file.height}
      className={`${size} object-contain ${extra}`}
      draggable={false}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      {...(eager && priority ? { fetchpriority: 'high' } : {})}
    />
  );
  const img =
    tone !== 'auto' ? (
      one(tone === 'dark' ? file.dark : file.light, '', true)
    ) : (
      <>
        {one(file.light, 'dark:hidden', true)}
        {one(file.dark, 'hidden dark:block', false)}
      </>
    );
  if (to === null) return img;
  return (
    <Link
      to={to}
      className="inline-flex shrink-0 items-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2"
      aria-label={lockup ? t('EduScola: Innovative ERP for Education, home') : t('EduScola home')}
    >
      {img}
    </Link>
  );
}
