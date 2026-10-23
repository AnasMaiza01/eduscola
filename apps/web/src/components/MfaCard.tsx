import { FormEvent, useEffect, useState } from 'react';
import { Check, Loader2, ShieldCheck } from 'lucide-react';
import { apiAuthMe, apiMfaSetup, apiMfaVerify, apiMfaDisable } from '../api';
import { useToast } from '../toast';
import { useI18n } from '../i18n';

/**
 * Two-factor authentication (TOTP). Enrol: scan the QR in an authenticator app,
 * confirm a code, then save the one-time recovery codes shown ONCE. Disable
 * requires a current code. All per-user (this is the signed-in account).
 *
 * Lived inside the Admin-only Settings page, which meant a Teacher, Student or
 * Parent had no way to turn 2FA on at all. It is now shared: Settings keeps it,
 * and My Profile shows it to every role.
 */
export function MfaCard({ onChange }: { onChange?: (enabled: boolean) => void } = {}) {
  const toast = useToast();
  const { t } = useI18n();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [setup, setSetup] = useState<{ qrDataUrl: string; secret: string } | null>(null);
  const [otp, setOtp] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [disarm, setDisarm] = useState(false);

  useEffect(() => {
    apiAuthMe().then((m) => setEnabled(!!m.mfaEnabled)).catch(() => setEnabled(false));
  }, []);

  async function begin() {
    setError(null);
    setBusy(true);
    try {
      setSetup(await apiMfaSetup());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function confirm(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const { recoveryCodes: codes } = await apiMfaVerify(otp.trim());
      setRecoveryCodes(codes);
      setSetup(null);
      setOtp('');
      setEnabled(true);
      onChange?.(true);
      toast(t('Two-factor authentication enabled'));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function disable(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await apiMfaDisable(otp.trim());
      setEnabled(false);
      setDisarm(false);
      setOtp('');
      onChange?.(false);
      toast(t('Two-factor authentication disabled'));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const errBox = error && (
    <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
  );

  return (
    <section className="card space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold"><ShieldCheck size={18} /> {t('Two-factor authentication')}</h2>
          <p className="text-sm text-surface-500">
            {t('Add a second step at sign-in using an authenticator app (Google Authenticator, Authy, 1Password…).')}
          </p>
        </div>
        {enabled !== null && (
          <span
            className={
              'inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold '
              + (enabled
                ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                : 'bg-surface-100 text-surface-600 dark:bg-surface-800 dark:text-surface-300')
            }
          >
            {enabled ? <><Check size={12} /> {t('mfa::On')}</> : t('mfa::Off')}
          </span>
        )}
      </div>

      {/* Recovery codes — shown once, right after enabling. */}
      {recoveryCodes && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 dark:border-amber-500/30 dark:bg-amber-500/10">
          <p className="mb-2 text-sm font-medium text-amber-800 dark:text-amber-300">
            {t('Save these recovery codes now — each works once, and they are shown only this time.')}
          </p>
          <div className="grid grid-cols-2 gap-1 font-mono text-sm text-surface-800 dark:text-surface-200">
            {recoveryCodes.map((c) => <span key={c}>{c}</span>)}
          </div>
          <div className="mt-3 flex gap-2">
            <button
              className="btn-secondary"
              onClick={() => {
                const blob = new Blob([recoveryCodes.join('\n') + '\n'], { type: 'text/plain' });
                const a = document.createElement('a');
                a.href = URL.createObjectURL(blob);
                a.download = 'eduscola-recovery-codes.txt';
                a.click();
                URL.revokeObjectURL(a.href);
              }}
            >
              {t('Download')}
            </button>
            <button className="btn-primary" onClick={() => setRecoveryCodes(null)}>{t("I've saved them")}</button>
          </div>
        </div>
      )}

      {enabled === null && <p className="text-sm text-surface-400">{t('Loading…')}</p>}

      {/* Enabled state. */}
      {enabled === true && !recoveryCodes && (
        <div className="space-y-3">
          <p className="inline-flex items-center gap-2 rounded-full bg-emerald-50 px-3 py-1 text-sm font-medium text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
            <Check size={15} /> {t('MFA is active on your account')}
          </p>
          {!disarm ? (
            <button className="btn-secondary" onClick={() => { setDisarm(true); setError(null); }}>{t('Disable MFA')}</button>
          ) : (
            <form onSubmit={disable} className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <label className="text-sm">
                <span className="mb-1 block font-medium text-surface-600 dark:text-surface-300">{t('Enter a current code to confirm')}</span>
                <input className="field" value={otp} onChange={(e) => setOtp(e.target.value)} inputMode="numeric" placeholder="123456" />
              </label>
              <button type="submit" disabled={busy} className="btn-primary">{t('Confirm disable')}</button>
            </form>
          )}
          {errBox}
        </div>
      )}

      {/* Disabled → enrolment flow. */}
      {enabled === false && !recoveryCodes && (
        setup ? (
          <form onSubmit={confirm} className="space-y-3">
            <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center">
              <img src={setup.qrDataUrl} alt={t('MFA QR code')} className="h-40 w-40 rounded-lg border border-surface-200 dark:border-surface-700" />
              <div className="text-sm text-surface-500">
                <p>{t('Scan this with your authenticator app, or enter the key manually:')}</p>
                <code className="mt-1 inline-block break-all rounded bg-surface-100 px-2 py-1 font-mono text-xs dark:bg-surface-800">{setup.secret}</code>
              </div>
            </div>
            <label className="block text-sm">
              <span className="mb-1 block font-medium text-surface-600 dark:text-surface-300">{t('Enter the 6-digit code to finish')}</span>
              <input className="field max-w-[200px]" value={otp} onChange={(e) => setOtp(e.target.value)} inputMode="numeric" placeholder="123456" autoFocus />
            </label>
            {errBox}
            <button type="submit" disabled={busy} className="btn-primary">{busy ? t('Verifying…') : t('Enable MFA')}</button>
          </form>
        ) : (
          <div className="space-y-3">
            <button disabled={busy} className="btn-primary" onClick={begin}>
              {busy ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <ShieldCheck size={16} className="mr-1.5" />} {t('Set up MFA')}
            </button>
            {errBox}
          </div>
        )
      )}
    </section>
  );
}
