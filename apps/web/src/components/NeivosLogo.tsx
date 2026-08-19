import { useId } from 'react';

/**
 * Neivos Groupe co-branding — EduScola is Neivos's own flagship product, not a
 * third party, so this is the real Neivos mark (not a placeholder), reproduced
 * from https://neivos-group.com's own header/footer markup (fetched
 * 2026-08-18): a gradient ring with six small nodes standing in for a network,
 * on the brand's own blue→purple gradient (#388BFD → #A371F7).
 *
 * NOTE the real domain is neivos-group.com, not "neivos-groupe.com" — the site
 * resolves under the English spelling despite the French trading name.
 *
 * `useId` keys the gradient: this component is mounted more than once per page
 * (header + footer, sometimes the Neivos-ecosystem section too), and two SVGs
 * sharing a literal id="logoGradient" would collide — the second instance's
 * `url(#logoGradient)` silently resolves to the FIRST element in the document
 * with that id, which happens to work today only because both currently use the
 * same colours.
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
