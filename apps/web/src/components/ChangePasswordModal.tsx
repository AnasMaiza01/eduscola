import { FormEvent, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { modalHost } from './ui/Modal';
import { KeyRound, Loader2, X, CheckCircle2 } from 'lucide-react';
import { apiChangePassword } from '../api';
import { useI18n } from '../i18n';

/**
 * Self-service "change your own password" dialog. Requires the current password
 * (so a stolen session alone can't rotate it). Opened from the header user area.
 */
export function ChangePasswordModal({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (next.length < 8) return setError(t('New password must be at least 8 characters, with letters and numbers.'));
    if (next !== confirm) return setError(t('The new passwords do not match.'));
    setBusy(true);
    try {
      await apiChangePassword(current, next);
      setDone(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-[60] grid place-items-center overflow-auto bg-black/60 p-4 backdrop-blur-sm" onMouseDown={onClose}>
      <div
        className="w-full max-w-sm overflow-hidden rounded-2xl border border-surface-200 bg-white shadow-elevated dark:border-surface-700 dark:bg-surface-900"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-surface-200 px-4 py-3 dark:border-surface-700">
          <div className="flex items-center gap-2 font-semibold"><KeyRound size={18} /> {t('Change password')}</div>
          <button onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label={t('Close')}><X size={18} /></button>
        </div>

        {done ? (
          <div className="flex flex-col items-center gap-3 p-8 text-center">
            <CheckCircle2 size={40} className="text-emerald-500" />
            <p className="text-sm text-surface-600 dark:text-surface-300">{t('Your password has been changed.')}</p>
            <button onClick={onClose} className="btn-primary mt-2 justify-center px-6">{t('Done')}</button>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-3 p-4">
            <input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)}
              placeholder={t('Current password')} className="field w-full" required />
            <input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)}
              placeholder={t('New password (min 8 characters, letters and numbers)')} className="field w-full" required />
            <input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)}
              placeholder={t('Confirm new password')} className="field w-full" required />
            {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
            <button type="submit" disabled={busy} className="btn-primary w-full justify-center">
              {busy ? <Loader2 size={16} className="animate-spin" /> : <KeyRound size={16} />} {t('Update password')}
            </button>
          </form>
        )}
      </div>
    </div>,
    modalHost(),
  );
}
