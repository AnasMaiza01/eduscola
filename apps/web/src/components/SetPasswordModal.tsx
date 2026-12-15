import { useState, useEffect, FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { modalHost } from './ui/Modal';
import { KeyRound, Loader2, X, Wand2, Eye, EyeOff } from 'lucide-react';
import { apiAdminSetPassword, SettableRole } from '../api';
import { generatePassword } from '../utils/generatePassword';
import { useI18n, msg, type TranslationKey } from '../i18n';

/** The built-in roles a login can be created with — names the code knows. */
const ROLE_LABEL: Record<SettableRole, TranslationKey> = { Student: msg('Student'), Teacher: msg('Teacher'), Parent: msg('Parent') };

/**
 * Admin action: give a student/teacher/parent a password.
 *
 * Create-or-reset in one dialog — bulk-imported people have a record but often
 * no login, so a plain "reset" would be useless for them. The server decides
 * which happened and reports it back (`created`), and mails the new password to
 * the person best-effort.
 *
 * The `role` is only applied when an account is CREATED; the server never
 * re-roles an existing user, so this can't escalate anyone.
 */
export function SetPasswordModal({
  person,
  role,
  onClose,
}: {
  person: { name?: string | null; email?: string | null };
  role: SettableRole;
  onClose: (changed: boolean) => void;
}) {
  const { t } = useI18n();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  // The Show control belongs to the new-password field only (iteam-sante #58).
  const [reveal, setReveal] = useState(false);
  const [revealConfirm, setRevealConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ created: boolean; emailed: boolean } | null>(null);

  const email = (person.email ?? '').trim();

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  // Fill BOTH fields with a strong password and reveal the first, so the admin
  // can copy it. The confirm field stays masked until its own eye is used.
  function generate() {
    const pw = generatePassword();
    setPassword(pw);
    setConfirm(pw);
    setReveal(true);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!email) return setError(t('This record has no email address, so it cannot have a login.'));
    // Client-side typo guard only — the confirmation is never sent.
    if (password !== confirm) return setError(t('The two passwords do not match.'));
    setBusy(true);
    try {
      const result = await apiAdminSetPassword(email, password, role, person.name ?? undefined);
      setDone(result);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-auto bg-black/60 p-4 backdrop-blur-sm" onClick={() => onClose(!!done)}>
      <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-elevated dark:bg-surface-900" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-start justify-between">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <KeyRound size={18} /> {t('Set password')}
            </h2>
            <p className="mt-1 text-sm text-surface-500">
              {person.name || email || t('This person')}
              {email && <span className="block text-xs text-surface-400">{email}</span>}
            </p>
          </div>
          <button onClick={() => onClose(!!done)} className="rounded-lg p-1 text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800">
            <X size={18} />
          </button>
        </div>

        {done ? (
          <div className="space-y-3">
            <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
              {done.created ? t('Login created and password set.') : t('Password updated.')}{' '}
              {done.emailed ? t('The new password was emailed to them.') : t('(Email was not sent — check the mail settings.)')}
            </p>
            <button className="btn-primary w-full justify-center" onClick={() => onClose(true)}>
              {t('Done')}
            </button>
          </div>
        ) : (
          <form onSubmit={onSubmit} className="space-y-4">
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label className="block text-sm font-medium text-surface-700 dark:text-surface-300">{t('New password')}</label>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setReveal((v) => !v)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-surface-500 hover:text-surface-700 dark:hover:text-surface-300"
                  >
                    {reveal ? <EyeOff size={12} /> : <Eye size={12} />} {reveal ? t('Hide') : t('Show')}
                  </button>
                  <button
                    type="button"
                    onClick={generate}
                    className="inline-flex items-center gap-1 text-xs font-medium text-brand-600 hover:underline dark:text-brand-300"
                  >
                    <Wand2 size={12} /> {t('Generate')}
                  </button>
                </div>
              </div>
              <input
                className="field font-mono"
                type={reveal ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
                required
                minLength={8}
                placeholder={t('At least 8 characters, with letters and numbers')}
                autoFocus
              />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Confirm password')}</label>
              <div className="relative">
                <input
                  className="field pr-11 font-mono"
                  type={revealConfirm ? 'text' : 'password'}
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  autoComplete="new-password"
                  required
                  minLength={8}
                />
                <button
                  type="button"
                  onClick={() => setRevealConfirm((v) => !v)}
                  className="btn-icon absolute right-1.5 top-1/2 h-8 w-8 -translate-y-1/2"
                  aria-label={revealConfirm ? t('Hide password') : t('Show password')}
                >
                  {revealConfirm ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>
            {error && (
              <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
            )}
            <p className="text-xs text-surface-400">
              {t('If this person has no login yet, one is created with the {role} role.', { role: t(ROLE_LABEL[role]) })}{' '}
              {t('Any existing sessions are signed out.')}
            </p>
            <button type="submit" className="btn-primary w-full justify-center" disabled={busy || !email}>
              {busy ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <KeyRound size={16} className="mr-1.5" />}
              {busy ? t('Saving…') : t('Set password')}
            </button>
          </form>
        )}
      </div>
    </div>,
    modalHost(),
  );
}
