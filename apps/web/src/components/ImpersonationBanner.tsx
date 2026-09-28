import { LogOut, UserRound } from 'lucide-react';
import { endImpersonation, impersonatorSession } from '../api';
import { useI18n } from '../i18n';

/**
 * The one visible difference between an impersonated session and the real
 * thing: a bar above the header saying whose view this is and whose account
 * is waiting. Rendered outside <main> so it is never mistaken for page content
 * and cannot scroll away.
 */
export function ImpersonationBanner() {
  const { t } = useI18n();
  const parked = impersonatorSession();
  if (!parked) return null;
  const who = parked.viewing.fullName || parked.viewing.email;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100">
      <span className="inline-flex items-center gap-2">
        <UserRound size={16} />
        <span>
          {t('You are viewing the app as')} <strong>{who}</strong>
          {parked.viewing.role ? <span className="opacity-80"> · {t(parked.viewing.role)}</span> : null}
        </span>
      </span>
      <button
        type="button"
        onClick={() => endImpersonation()}
        className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
      >
        <LogOut size={14} /> {t('Back to my account')}
      </button>
    </div>
  );
}
