import { useState } from 'react';
import { Loader2, LogIn } from 'lucide-react';
import { apiImpersonateUser, impersonatorSession, startImpersonation } from '../api';
import { useAuth } from '../auth';
import { useI18n } from '../i18n';
import { useToast } from '../toast';

/**
 * "Log in as this person" — shown to Admins on a student / teacher / parent
 * record, whose account is linked by e-mail. Hidden for anyone else, when the
 * record has no e-mail, and while already viewing as someone (no chaining —
 * the server refuses it too). The server answers 404 when no account exists
 * for the e-mail; that is surfaced as a toast, not hidden up front, because
 * checking would cost a request per record view.
 */
export function ImpersonateButton({ email, className }: { email: string | null | undefined; className?: string }) {
  const { user } = useAuth();
  const { t } = useI18n();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (user?.role !== 'Admin' || !email || impersonatorSession()) return null;

  async function open() {
    setBusy(true);
    try {
      startImpersonation(await apiImpersonateUser({ email: email as string }));
    } catch (e) {
      toast((e as Error).message, 'error');
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      onClick={() => void open()}
      disabled={busy}
      className={className ?? 'inline-flex items-center rounded-lg border border-surface-200 px-3 py-2.5 text-sm font-semibold hover:bg-surface-50 disabled:opacity-40 dark:border-surface-700 dark:hover:bg-surface-800'}
      title={t('Open the app as this person, without a password')}
    >
      {busy ? <Loader2 size={15} className="mr-1.5 animate-spin" /> : <LogIn size={15} className="mr-1.5" />}
      {t('Log in as')}
    </button>
  );
}
