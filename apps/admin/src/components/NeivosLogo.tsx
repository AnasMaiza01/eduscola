import { useId } from 'react';

/**
 * Neivos Groupe co-branding for the backoffice.
 *
 * DUPLICATED from apps/web/src/components/NeivosLogo.tsx on purpose: `apps/admin`
 * is a standalone Vite SPA, excluded from the root tsconfig and from
 * dependency-cruiser, and it deliberately shares no module graph with `apps/web`
 * (the same arrangement as the hand-mirrored contract types in `api.ts`). Keep
 * the two copies in step by hand; the mark and the two URLs are the whole
 * surface.
 *
 * This is the REAL Neivos mark, not a placeholder — reproduced from
 * https://neivos-group.com's own markup (gradient ring + six network nodes, on
 * the brand's blue→purple #388BFD → #A371F7). Note the domain is
 * neivos-group.com, not "neivos-groupe.com": the site resolves under the
 * English spelling despite the French trading name.
 *
 * `useId` keys the gradient so two instances on one page cannot collide — the
 * second `url(#id)` would otherwise resolve to the FIRST matching element in the
 * document.
 */
export const NEIVOS_URL = 'https://neivos-group.com';
export const NEIVOS_SERVICES_URL = 'https://neivos-group.com/#services';

export function NeivosLogo({
  wordmark = true,
  markClassName = 'h-5 w-5',
  wordmarkClassName = 'text-sm font-semibold tracking-wide',
  className = '',
}: {
  /** Render the "Neivos" wordmark beside the mark. Set false for icon-only use. */
  wordmark?: boolean;
  markClassName?: string;
  wordmarkClassName?: string;
  className?: string;
}) {
  const gradientId = useId();
  return (
    <span className={`inline-flex items-center gap-1.5 ${className}`}>
      <svg
        className={`shrink-0 ${markClassName}`}
        viewBox="0 0 100 100"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        role={wordmark ? 'presentation' : 'img'}
        aria-hidden={wordmark || undefined}
      >
        {!wordmark && <title>Neivos Groupe</title>}
        <defs>
          <linearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#388BFD" />
            <stop offset="100%" stopColor="#A371F7" />
          </linearGradient>
        </defs>
        <path
          fillRule="evenodd"
          clipRule="evenodd"
          d="M50 100C77.6142 100 100 77.6142 100 50C100 22.3858 77.6142 0 50 0C22.3858 0 0 22.3858 0 50C0 77.6142 22.3858 100 50 100ZM50 88C70.9868 88 88 70.9868 88 50C88 29.0132 70.9868 12 50 12C29.0132 12 12 29.0132 12 50C12 70.9868 29.0132 88 50 88Z"
          fill={`url(#${gradientId})`}
          fillOpacity={0.4}
        />
        <circle cx="50" cy="50" r="4" fill={`url(#${gradientId})`} />
        <circle cx="25" cy="35" r="3" fill={`url(#${gradientId})`} />
        <circle cx="30" cy="20" r="2" fill={`url(#${gradientId})`} />
        <circle cx="70" cy="80" r="2" fill={`url(#${gradientId})`} />
        <circle cx="80" cy="65" r="3" fill={`url(#${gradientId})`} />
        <circle cx="20" cy="60" r="2.5" fill={`url(#${gradientId})`} />
      </svg>
      {wordmark && <span className={wordmarkClassName}>Neivos</span>}
    </span>
  );
}
