import { useRef, useState, ChangeEvent, FormEvent } from 'react';
import { Image as ImageIcon, Upload, Trash2, Loader2, Check, GraduationCap, AlertCircle, KeyRound, Mail } from 'lucide-react';
import { apiUpdateBranding, apiAdminResetPassword, apiResendVerification } from '../api';
import { useBranding } from '../branding';
import { useToast } from '../toast';

/**
 * Branding settings — Admin-only. Lets an org admin upload a logo (shown in the
 * dashboard sidebar) and a favicon (the browser-tab icon). Files are read to
 * base64 data URIs in the browser and sent to PUT /branding; changes are staged
 * locally until "Save changes" so the admin can preview first.
 */

// Keep in sync with the branding contract's server-side caps (data-URI lengths).
const LOGO_MAX = 1_500_000; // ~1.1 MB
const FAVICON_MAX = 512_000; // ~375 KB

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read that file'));
    reader.readAsDataURL(file);
  });
}

// `undefined` = unchanged from what the server has; `null` = staged for removal.
type Staged = string | null | undefined;

export function SettingsPage() {
  const { branding, setBranding } = useBranding();
  const toast = useToast();
  const [logo, setLogo] = useState<Staged>(undefined);
  const [favicon, setFavicon] = useState<Staged>(undefined);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const logoInput = useRef<HTMLInputElement>(null);
  const faviconInput = useRef<HTMLInputElement>(null);

  // Effective value to preview: the staged change if any, else the saved value.
  const currentLogo = logo !== undefined ? logo : branding?.logoUrl ?? null;
  const currentFavicon = favicon !== undefined ? favicon : branding?.faviconUrl ?? null;
  const dirty = logo !== undefined || favicon !== undefined;

  async function onPick(
    e: ChangeEvent<HTMLInputElement>,
    max: number,
    label: string,
    set: (v: Staged) => void,
  ) {
    setError(null);
    setSaved(false);
    const file = e.target.files?.[0];
    e.target.value = ''; // allow re-picking the same file later
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError(`The ${label} must be an image file.`);
      return;
    }
    try {
      const dataUrl = await readAsDataUrl(file);
      if (dataUrl.length > max) {
        setError(`That ${label} is too large. Please pick a smaller file.`);
        return;
      }
      set(dataUrl);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  function reset() {
    setLogo(undefined);
    setFavicon(undefined);
    setError(null);
    setSaved(false);
  }

  async function save() {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const patch: { logoUrl?: string | null; faviconUrl?: string | null } = {};
      if (logo !== undefined) patch.logoUrl = logo;
      if (favicon !== undefined) patch.faviconUrl = favicon;
      const updated = await apiUpdateBranding(patch);
      setBranding(updated); // updates sidebar logo + tab favicon immediately
      setLogo(undefined);
      setFavicon(undefined);
      setSaved(true);
      toast('Branding saved');
    } catch (err) {
      setError((err as Error).message);
      toast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
        <p className="mt-1 text-surface-500">
          Brand the platform for <span className="font-medium text-surface-700 dark:text-surface-300">{branding?.name ?? 'your organization'}</span>. Uploads apply to everyone in your organization.
        </p>
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
          <AlertCircle size={18} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Logo */}
      <section className="card space-y-4">
        <div>
          <h2 className="text-lg font-semibold">Platform logo</h2>
          <p className="text-sm text-surface-500">
            Shown in the sidebar in place of the eduscola wordmark. PNG or SVG with transparency works best.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-5">
          <div className="grid h-16 w-40 place-items-center overflow-hidden rounded-lg border border-dashed border-surface-300 bg-surface-50 px-3 dark:border-surface-700 dark:bg-surface-800">
            {currentLogo ? (
              <img src={currentLogo} alt="Logo preview" className="max-h-12 max-w-full object-contain" />
            ) : (
              <div className="flex items-center gap-2 text-surface-400">
                <GraduationCap size={20} />
                <span className="text-sm font-semibold">eduscola</span>
              </div>
            )}
          </div>
          <div className="flex items-center gap-2">
            <input ref={logoInput} type="file" accept="image/*" className="hidden" onChange={(e) => onPick(e, LOGO_MAX, 'logo', setLogo)} />
            <button className="btn-primary" onClick={() => logoInput.current?.click()}>
              <Upload size={16} className="mr-1.5" /> Upload logo
            </button>
            {currentLogo && (
              <button
                className="flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800"
                onClick={() => setLogo(null)}
              >
                <Trash2 size={16} /> Remove
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Favicon */}
      <section className="card space-y-4">
        <div>
          <h2 className="text-lg font-semibold">Browser tab icon (favicon)</h2>
          <p className="text-sm text-surface-500">
            The little icon in the browser tab. A square <code className="rounded bg-surface-100 px-1 dark:bg-surface-800">.ico</code> or PNG (32×32 or 64×64) is ideal.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-5">
          <div className="grid h-16 w-16 place-items-center overflow-hidden rounded-lg border border-dashed border-surface-300 bg-surface-50 dark:border-surface-700 dark:bg-surface-800">
            {currentFavicon ? (
              <img src={currentFavicon} alt="Favicon preview" className="h-8 w-8 object-contain" />
            ) : (
              <ImageIcon size={20} className="text-surface-400" />
            )}
          </div>
          <div className="flex items-center gap-2">
            <input
              ref={faviconInput}
              type="file"
              accept=".ico,image/x-icon,image/vnd.microsoft.icon,image/png,image/svg+xml"
              className="hidden"
              onChange={(e) => onPick(e, FAVICON_MAX, 'favicon', setFavicon)}
            />
            <button className="btn-primary" onClick={() => faviconInput.current?.click()}>
              <Upload size={16} className="mr-1.5" /> Upload favicon
            </button>
            {currentFavicon && (
              <button
                className="flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800"
                onClick={() => setFavicon(null)}
              >
                <Trash2 size={16} /> Remove
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Actions */}
      <div className="flex items-center gap-3">
        <button className="btn-primary" onClick={save} disabled={!dirty || saving}>
          {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Check size={16} className="mr-1.5" />}
          Save changes
        </button>
        {dirty && !saving && (
          <button
            className="rounded-lg px-3 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800"
            onClick={reset}
          >
            Discard
          </button>
        )}
        {saved && !dirty && (
          <span className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-600 dark:text-emerald-400">
            <Check size={16} /> Saved
          </span>
        )}
      </div>

      <AdminPasswordReset />
      <AdminResendVerification />
    </div>
  );
}

/**
 * Admin-only: re-send an account-activation email to any user who hasn't verified
 * yet. Uses the same public resend endpoint, which always answers success (it
 * never reveals whether the address exists or was already verified).
 */
function AdminResendVerification() {
  const toast = useToast();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    setBusy(true);
    try {
      await apiResendVerification(email.trim());
      toast(`Verification link sent to ${email.trim()}`);
      setMsg({ ok: true, text: `If ${email.trim()} needs to verify, a new link is on its way.` });
      setEmail('');
    } catch (err) {
      setMsg({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card space-y-4">
      <div>
        <h2 className="flex items-center gap-2 text-lg font-semibold"><Mail size={18} /> Resend a verification email</h2>
        <p className="text-sm text-surface-500">
          Send a fresh account-activation link to a user who hasn't verified their email yet. The link expires in 24 hours.
        </p>
      </div>
      <form onSubmit={submit} className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <label className="flex-1 text-sm">
          <span className="mb-1 block font-medium text-surface-600 dark:text-surface-300">User email</span>
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="user@example.com" className="field w-full" />
        </label>
        <button type="submit" disabled={busy} className="btn-primary justify-center">
          {busy ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Mail size={16} className="mr-1.5" />} Send link
        </button>
      </form>
      {msg && (
        <p className={'rounded-lg px-3 py-2 text-sm ' + (msg.ok
          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300'
          : 'bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300')}>
          {msg.text}
        </p>
      )}
    </section>
  );
}

/**
 * Admin-only: set a new password for any user in this organization — the way to
 * unlock accounts that have no usable password (e.g. users imported from another
 * system). The server enforces Admin role AND same-tenant scoping.
 */
function AdminPasswordReset() {
  const toast = useToast();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (password.length < 6) return setMsg({ ok: false, text: 'Password must be at least 6 characters.' });
    setBusy(true);
    try {
      await apiAdminResetPassword(email.trim(), password);
      toast(`Password set for ${email.trim()}`);
      setMsg({ ok: true, text: `Password set for ${email.trim()}.` });
      setEmail('');
      setPassword('');
    } catch (err) {
      setMsg({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card space-y-4">
      <div>
        <h2 className="flex items-center gap-2 text-lg font-semibold"><KeyRound size={18} /> Reset a user's password</h2>
        <p className="text-sm text-surface-500">
          Set a new password for any account in your organization. Give the new password to that user; they can change it
          themselves afterwards from the key icon in the header.
        </p>
      </div>
      <form onSubmit={submit} className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <label className="flex-1 text-sm">
          <span className="mb-1 block font-medium text-surface-600 dark:text-surface-300">User email</span>
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="user@example.com" className="field w-full" />
        </label>
        <label className="flex-1 text-sm">
          <span className="mb-1 block font-medium text-surface-600 dark:text-surface-300">New password</span>
          <input type="text" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="min 6 characters" className="field w-full" />
        </label>
        <button type="submit" disabled={busy} className="btn-primary justify-center">
          {busy ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <KeyRound size={16} className="mr-1.5" />} Set password
        </button>
      </form>
      {msg && (
        <p className={'rounded-lg px-3 py-2 text-sm ' + (msg.ok
          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300'
          : 'bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300')}>
          {msg.text}
        </p>
      )}
    </section>
  );
}
