import { useState, FormEvent } from 'react';
import { useNavigate, Navigate, Link } from 'react-router-dom';
import { useAuth } from '../auth';
import { subdomainRedirectUrl } from '../api';
import { AuthShell } from '../components/AuthShell';
import { Button } from '../components/ui/Button';

/** Slugify an org name into a schema-safe code: lowercase, letters/digits/underscore. */
function toCode(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^([0-9])/, 'org_$1')
    .slice(0, 40);
}

/**
 * Public sign-up page (route "/register"). Self-service: creates a NEW
 * organization AND its first Admin user in one call via POST /auth/register,
 * then lands on the dashboard. Already-authenticated users are redirected away.
 */
export function RegisterPage() {
  const { user, register } = useAuth();
  const navigate = useNavigate();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [tenantName, setTenantName] = useState('');
  const [tenantCode, setTenantCode] = useState('');
  const [codeEdited, setCodeEdited] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to="/dashboard" replace />;

  // Auto-suggest the org code from the org name until the user edits it directly.
  function onNameChange(v: string) {
    setTenantName(v);
    if (!codeEdited) setTenantCode(toCode(v));
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const code = tenantCode.trim().toLowerCase();
      await register({
        email: email.trim(),
        password,
        tenantName: tenantName.trim(),
        tenantCode: code,
        userFullName: fullName.trim() || undefined,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      });
      // In production, move the new session onto the tenant's own subdomain
      // ({code}.eduscola.com). In dev (no VITE_PUBLIC_DOMAIN) this is null → stay put.
      const url = subdomainRedirectUrl(code, '/dashboard');
      if (url) { window.location.href = url; return; }
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell
      title="Create your organization"
      subtitle="Set up your school on EduScola — you'll be its administrator."
      tagline="Get your classroom online in minutes."
      footer={
        <>
          Already have an account?{' '}
          <Link to="/login" className="font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400">
            Sign in
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} className="space-y-4">
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
            Your name <span className="text-surface-400">(optional)</span>
          </label>
          <input className="field" value={fullName} onChange={(e) => setFullName(e.target.value)} autoComplete="name" placeholder="Jane Doe" />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Work email</label>
          <input
            className="field"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            placeholder="you@school.edu"
            required
          />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Password</label>
          <input
            className="field"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            placeholder="At least 6 characters"
            minLength={6}
            required
          />
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Organization</label>
            <input className="field" value={tenantName} onChange={(e) => onNameChange(e.target.value)} placeholder="Acme Institute" required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Code</label>
            <input
              className="field font-mono"
              value={tenantCode}
              onChange={(e) => {
                setCodeEdited(true);
                setTenantCode(e.target.value.toLowerCase());
              }}
              placeholder="acme"
              pattern="[a-z][a-z0-9_]*"
              title="Lowercase letters, digits or underscores, starting with a letter"
              required
            />
          </div>
        </div>

        {error && (
          <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/10 dark:bg-red-500/10 dark:text-red-300">
            {error}
          </p>
        )}

        <Button type="submit" size="lg" className="w-full" loading={busy}>
          {busy ? 'Provisioning your school…' : 'Create organization'}
        </Button>
        <p className="text-center text-xs text-surface-400">
          This creates a fresh, isolated workspace — it can take a few seconds.
        </p>
      </form>
    </AuthShell>
  );
}
