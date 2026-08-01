import { FormEvent, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, Loader2, ShieldCheck } from 'lucide-react';
import { authMe, clearSession, mfaDisable, mfaSetup, mfaVerify } from '../api';
import { ErrorNote, PageHeader, Spinner } from '../ui';

/**
 * Two-factor authentication (TOTP) for the signed-in super admin.
 *
 * The gateway's /auth/mfa/* endpoints are generic — the same ones the tenant
 * web app uses — so this is a client + UI only. One behaviour difference from
 * the tenant app matters here: both mfa/verify and mfa/disable bump the
 * user's session epoch (blacklist.bumpUser), which kills the CURRENT token
 * immediately, and the SuperAdminGuard only trusts an mfaEnabled JWT claim.
 * So after enabling (once the one-time recovery codes are saved) and after
 * disabling, the operator is signed out and must sign back in.
 */
export function SecurityPage() {
  const navigate = useNavigate();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    authMe()
      .then((me) => setEnabled(!!me.mfaEnabled))
      .catch((e) => setError(e.message));
  }, []);

  if (error) return <ErrorNote message={error} />;
  if (enabled === null) return <Spinner />;

  return (
    <div>
      <PageHeader title="Security" subtitle="Two-factor authentication for this platform-admin account." />
      <div className="card max-w-2xl space-y-4">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold text-surface-900">
            <ShieldCheck size={18} className="text-brand-500" /> Two-factor authentication
          </h2>
          <p className="text-sm text-surface-500">
            Add a second step at sign-in using an authenticator app (Google Authenticator, Authy, 1Password…).
            Platform policy can require this for super admins.
          </p>
        </div>
        {enabled ? (
          <DisableMfa onDisabled={() => relogin(navigate)} />
        ) : (
          <EnableMfa onEnabled={() => relogin(navigate)} />
        )}
      </div>
    </div>
  );
}

/** Forced sign-out: the current token died with the session bump, and the
 *  mfaEnabled JWT claim only appears after a fresh login. */
function relogin(navigate: ReturnType<typeof useNavigate>): void {
  clearSession();
  navigate('/login', { replace: true });
}

function EnableMfa({ onEnabled }: { onEnabled: () => void }) {
  const [setup, setSetup] = useState<{ qrDataUrl: string; secret: string } | null>(null);
  const [otp, setOtp] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function begin() {
    setError(null);
    setBusy(true);
    try {
      setSetup(await mfaSetup());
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
      const { recoveryCodes: codes } = await mfaVerify(otp.trim());
      setRecoveryCodes(codes);
      setSetup(null);
      setOtp('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (recoveryCodes) {
    return (
      <div className="space-y-4">
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3">
          <p className="mb-2 text-sm font-medium text-amber-800">
            Save these recovery codes now — each works once, and they are shown only this time.
          </p>
          <div className="grid grid-cols-2 gap-1 font-mono text-sm text-surface-800">
            {recoveryCodes.map((c) => (
              <span key={c}>{c}</span>
            ))}
          </div>
          <div className="mt-3 flex gap-2">
            <button
              className="btn-secondary"
              onClick={() => {
                const blob = new Blob([recoveryCodes.join('\n') + '\n'], { type: 'text/plain' });
                const a = document.createElement('a');
                a.href = URL.createObjectURL(blob);
                a.download = 'eduscola-backoffice-recovery-codes.txt';
                a.click();
                URL.revokeObjectURL(a.href);
              }}
            >
              Download
            </button>
            <button className="btn-primary" onClick={onEnabled}>
              I've saved them
            </button>
          </div>
        </div>
        <p className="text-sm text-surface-500">
          You'll be signed out now — sign back in with your code to activate MFA.
        </p>
      </div>
    );
  }

  if (setup) {
    return (
      <form onSubmit={confirm} className="space-y-3">
        <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center">
          <img src={setup.qrDataUrl} alt="MFA QR code" className="h-40 w-40 rounded-lg border border-surface-200" />
          <div className="text-sm text-surface-500">
            <p>Scan this with your authenticator app, or enter the key manually:</p>
            <code className="mt-1 inline-block break-all rounded bg-surface-100 px-2 py-1 font-mono text-xs">
              {setup.secret}
            </code>
          </div>
        </div>
        <label className="block text-sm">
          <span className="mb-1 block font-medium text-surface-700">Enter the 6-digit code to finish</span>
          <input
            className="field max-w-[200px]"
            value={otp}
            onChange={(e) => setOtp(e.target.value)}
            inputMode="numeric"
            placeholder="123456"
            autoFocus
          />
        </label>
        {error && <ErrorNote message={error} />}
        <button type="submit" disabled={busy} className="btn-primary">
          {busy ? 'Verifying…' : 'Enable MFA'}
        </button>
      </form>
    );
  }

  return (
    <div className="space-y-3">
      <button disabled={busy} className="btn-primary" onClick={begin}>
        {busy ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <ShieldCheck size={16} className="mr-1.5" />} Set up MFA
      </button>
      {error && <ErrorNote message={error} />}
    </div>
  );
}

function DisableMfa({ onDisabled }: { onDisabled: () => void }) {
  const [arm, setArm] = useState(false);
  const [otp, setOtp] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function disable(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await mfaDisable(otp.trim());
      onDisabled();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <p className="inline-flex items-center gap-2 rounded-full bg-emerald-50 px-3 py-1 text-sm font-medium text-emerald-700">
        <Check size={15} /> MFA is active on your account
      </p>
      {!arm ? (
        <button className="btn-secondary" onClick={() => setArm(true)}>
          Disable MFA
        </button>
      ) : (
        <form onSubmit={disable} className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <label className="text-sm">
            <span className="mb-1 block font-medium text-surface-700">Enter a current code to confirm</span>
            <input
              className="field"
              value={otp}
              onChange={(e) => setOtp(e.target.value)}
              inputMode="numeric"
              placeholder="123456"
              autoFocus
            />
          </label>
          <button type="submit" disabled={busy} className="btn-primary">
            {busy ? 'Disabling…' : 'Confirm disable'}
          </button>
        </form>
      )}
      {error && <ErrorNote message={error} />}
    </div>
  );
}
