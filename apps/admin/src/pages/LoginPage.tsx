import { FormEvent, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { ApiError, isAuthed, login, mfaLogin } from '../api';
import { NeivosLogo } from '../components/NeivosLogo';

export function LoginPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (isAuthed()) return <Navigate to="/dashboard" replace />;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mfaToken) {
        await mfaLogin(mfaToken, otp.trim(), email.trim());
        navigate('/dashboard', { replace: true });
        return;
      }
      const result = await login(email.trim(), password);
      if (result.status === 'mfa') {
        setMfaToken(result.mfaToken);
      } else {
        navigate('/dashboard', { replace: true });
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Sign-in failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-full items-center justify-center bg-navy-950 px-4">
      <div className="w-full max-w-sm rounded-2xl bg-white p-8 shadow-elevated">
        <div className="mb-6 flex flex-col items-center text-center">
          <img src="/brand/eduscola-logo.webp" alt="EduScola" width={685} height={144} className="mb-3 h-10 w-auto" draggable={false} />
          <div className="text-lg font-bold text-surface-900">Platform Admin</div>
          <div className="text-xs text-surface-500">Backoffice — super admins only</div>
          <span className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-surface-200 px-2.5 py-1 text-[11px] font-medium text-surface-500">
            <NeivosLogo wordmark={false} markClassName="h-3.5 w-3.5" />
            An enterprise product by Neivos Groupe
          </span>
        </div>
        <form onSubmit={onSubmit} className="space-y-4">
          {!mfaToken ? (
            <>
              <div>
                <label className="mb-1 block text-sm font-medium text-surface-700">Email</label>
                <input className="field" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium text-surface-700">Password</label>
                <input className="field" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
              </div>
            </>
          ) : (
            <div>
              <label className="mb-1 block text-sm font-medium text-surface-700">Authentication code</label>
              <input className="field" inputMode="numeric" value={otp} onChange={(e) => setOtp(e.target.value)} placeholder="6-digit code" required autoFocus />
            </div>
          )}
          {error && <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
          <button className="btn-primary w-full justify-center" disabled={busy}>
            {busy ? 'Signing in…' : mfaToken ? 'Verify' : 'Sign in'}
          </button>
        </form>
      </div>
    </div>
  );
}
