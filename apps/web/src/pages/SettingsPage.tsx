import { useRef, useState, useEffect, ChangeEvent, FormEvent } from 'react';
import { Image as ImageIcon, Upload, Trash2, Loader2, Check, GraduationCap, AlertCircle, KeyRound, Mail, ShieldCheck, Lock, Palette } from 'lucide-react';
import { apiUpdateBranding, DEFAULT_PRIMARY_COLOR, DEFAULT_SECONDARY_COLOR, apiAdminResetPassword, apiResendVerification, apiAuthMe, apiMfaSetup, apiMfaVerify, apiMfaDisable, apiListThemes, apiSetTheme, ThemeListEntry } from '../api';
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
// Smaller than you might expect on purpose: the sign-in background is served by
// the PUBLIC branding endpoint, so it is transferred on every anonymous hit of
// the tenant's /login. See MAX_LOGIN_BACKGROUND_DATA_URI in the contract.
const BACKGROUND_MAX = 2_000_000; // ~1.5 MB
const HEX_RE = /^#[0-9a-fA-F]{6}$/;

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
  const [background, setBackground] = useState<Staged>(undefined);
  const [primary, setPrimary] = useState<string | undefined>(undefined);
  const [secondary, setSecondary] = useState<string | undefined>(undefined);
  const [showOnDocuments, setShowOnDocuments] = useState<boolean | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const logoInput = useRef<HTMLInputElement>(null);
  const faviconInput = useRef<HTMLInputElement>(null);
  const backgroundInput = useRef<HTMLInputElement>(null);

  // Effective value to preview: the staged change if any, else the saved value.
  const currentLogo = logo !== undefined ? logo : branding?.logoUrl ?? null;
  const currentFavicon = favicon !== undefined ? favicon : branding?.faviconUrl ?? null;
  const currentBackground = background !== undefined ? background : branding?.loginBackground ?? null;
  const currentPrimary = primary ?? branding?.primaryColor ?? DEFAULT_PRIMARY_COLOR;
  const currentSecondary = secondary ?? branding?.secondaryColor ?? DEFAULT_SECONDARY_COLOR;
  const currentShowOnDocuments = showOnDocuments !== undefined ? showOnDocuments : branding?.showLogoOnDocuments ?? true;
  const dirty =
    logo !== undefined ||
    favicon !== undefined ||
    background !== undefined ||
    primary !== undefined ||
    secondary !== undefined ||
    showOnDocuments !== undefined;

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
    setBackground(undefined);
    setPrimary(undefined);
    setSecondary(undefined);
    setShowOnDocuments(undefined);
    setError(null);
    setSaved(false);
  }

  async function save() {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      // Validate before sending so a typed hex gets a friendly message rather
      // than a 400 from the contract.
      for (const [label, value] of [['primary', primary], ['secondary', secondary]] as const) {
        if (value !== undefined && !HEX_RE.test(value)) {
          setError(`The ${label} colour must be a hex value like #4F46E5.`);
          setSaving(false);
          return;
        }
      }
      const patch: {
        logoUrl?: string | null;
        faviconUrl?: string | null;
        loginBackground?: string | null;
        primaryColor?: string | null;
        secondaryColor?: string | null;
        showLogoOnDocuments?: boolean;
      } = {};
      if (logo !== undefined) patch.logoUrl = logo;
      if (favicon !== undefined) patch.faviconUrl = favicon;
      if (background !== undefined) patch.loginBackground = background;
      if (primary !== undefined) patch.primaryColor = primary;
      if (secondary !== undefined) patch.secondaryColor = secondary;
      if (showOnDocuments !== undefined) patch.showLogoOnDocuments = showOnDocuments;
      const updated = await apiUpdateBranding(patch);
      setBranding(updated); // updates sidebar logo, tab favicon and palette immediately
      setLogo(undefined);
      setFavicon(undefined);
      setBackground(undefined);
      setPrimary(undefined);
      setSecondary(undefined);
      setShowOnDocuments(undefined);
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

      <ThemePicker />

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
        {currentLogo && (
          <label className="flex items-start gap-2.5 text-sm">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={currentShowOnDocuments}
              onChange={(e) => setShowOnDocuments(e.target.checked)}
            />
            <span>
              <span className="font-medium">Show logo on generated documents</span>
              <span className="block text-surface-500">
                Include this logo on attestations, receipts and other generated PDFs. Turn this off if your
                own uploaded document templates already have a letterhead.
              </span>
            </span>
          </label>
        )}
      </section>

      {/* Brand colours */}
      <section className="card space-y-4">
        <div>
          <h2 className="text-lg font-semibold">Brand colours</h2>
          <p className="text-sm text-surface-500">
            Used for buttons, links and highlights across the platform, and on your sign-in page. Every
            shade is derived from these two, so pick the solid mid-tone of your brand rather than a pale tint.
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <ColorField
            label="Primary"
            hint="Buttons, links, active navigation."
            value={currentPrimary}
            onChange={setPrimary}
            onReset={() => setPrimary(DEFAULT_PRIMARY_COLOR)}
          />
          <ColorField
            label="Secondary"
            hint="Accents and gradients."
            value={currentSecondary}
            onChange={setSecondary}
            onReset={() => setSecondary(DEFAULT_SECONDARY_COLOR)}
          />
        </div>
        {/* Live preview: these swatches are painted with the SAME classes the
            rest of the app uses, so they re-theme only once the change is saved
            and applied — which is exactly the point of the preview. */}
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-surface-200 p-3 dark:border-surface-700">
          <span className="text-xs font-medium uppercase tracking-wide text-surface-400">Preview</span>
          <span className="rounded-lg px-3 py-1.5 text-sm font-medium text-white" style={{ background: currentPrimary }}>
            Primary button
          </span>
          <span className="text-sm font-medium" style={{ color: currentPrimary }}>
            A link
          </span>
          <span
            className="h-8 w-24 rounded-lg"
            style={{ background: `linear-gradient(135deg, ${currentPrimary}, ${currentSecondary})` }}
          />
        </div>
      </section>

      {/* Sign-in background */}
      <section className="card space-y-4">
        <div>
          <h2 className="text-lg font-semibold">Sign-in background</h2>
          <p className="text-sm text-surface-500">
            Shown behind the panel on your sign-in page. A wide, dark-ish photo works best — a
            gradient scrim is laid over it so the text stays readable. Keep it under ~1.5 MB.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-5">
          <div className="grid h-20 w-36 place-items-center overflow-hidden rounded-lg border border-dashed border-surface-300 bg-surface-50 dark:border-surface-700 dark:bg-surface-800">
            {currentBackground ? (
              <img src={currentBackground} alt="Background preview" className="h-full w-full object-cover" />
            ) : (
              <ImageIcon size={20} className="text-surface-400" />
            )}
          </div>
          <div className="flex items-center gap-2">
            <input
              ref={backgroundInput}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => onPick(e, BACKGROUND_MAX, 'background', setBackground)}
            />
            <button className="btn-primary" onClick={() => backgroundInput.current?.click()}>
              <Upload size={16} className="mr-1.5" /> Upload background
            </button>
            {currentBackground && (
              <button
                className="flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800"
                onClick={() => setBackground(null)}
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

      <MfaCard />
      <AdminPasswordReset />
      <AdminResendVerification />
    </div>
  );
}

/**
 * Theme picker — Admin-only. Pick a predefined look (colours + light/dark mode)
 * that applies to the whole tenant (sign-in page + dashboard) in one click.
 * Which themes are selectable depends on the tenant's subscription tier; locked
 * ones are shown greyed with the plan they need. Selecting a theme OVERRIDES the
 * custom brand colours below; the "Default" theme hands control back to them.
 */
function ThemePicker() {
  const { refresh } = useBranding();
  const toast = useToast();
  const [themes, setThemes] = useState<ThemeListEntry[] | null>(null);
  const [current, setCurrent] = useState<string>('default');
  const [applying, setApplying] = useState<string | null>(null);

  useEffect(() => {
    apiListThemes()
      .then((r) => { setThemes(r.themes); setCurrent(r.current); })
      .catch(() => setThemes([]));
  }, []);

  async function pick(t: ThemeListEntry) {
    if (!t.available || applying || t.id === current) return;
    setApplying(t.id);
    try {
      const res = await apiSetTheme(t.id);
      setCurrent(res.current);
      await refresh(); // re-themes the whole app (colours + dark mode) immediately
      toast(`${t.name} theme applied`);
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setApplying(null);
    }
  }

  return (
    <section className="card space-y-4">
      <div>
        <h2 className="flex items-center gap-2 text-lg font-semibold"><Palette size={18} /> Theme</h2>
        <p className="text-sm text-surface-500">
          A one-click look for your whole organization — colours and light/dark mode, on the sign-in page and the
          dashboard. Higher plans unlock more themes. Picking a theme overrides the custom brand colours below;
          choose <span className="font-medium text-surface-700 dark:text-surface-300">Default</span> to use your own again.
        </p>
      </div>

      {themes === null ? (
        <div className="flex items-center gap-2 py-6 text-sm text-surface-400">
          <Loader2 size={16} className="animate-spin" /> Loading themes…
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {themes.map((t) => (
            <ThemeCard
              key={t.id}
              theme={t}
              active={t.id === current}
              applying={applying === t.id}
              onPick={() => pick(t)}
            />
          ))}
        </div>
      )}
    </section>
  );
}

/** One selectable theme: a live colour preview + name/description, or a lock. */
function ThemeCard({
  theme,
  active,
  applying,
  onPick,
}: {
  theme: ThemeListEntry;
  active: boolean;
  applying: boolean;
  onPick: () => void;
}) {
  const c = theme.colors;
  const locked = !theme.available;
  const tierLabel = theme.requires.charAt(0).toUpperCase() + theme.requires.slice(1);
  return (
    <button
      type="button"
      onClick={onPick}
      disabled={locked || applying}
      aria-pressed={active}
      className={
        'group relative overflow-hidden rounded-xl border text-left transition ' +
        (active
          ? 'border-brand-500 ring-2 ring-brand-500/40'
          : 'border-surface-200 hover:border-surface-300 dark:border-surface-700 dark:hover:border-surface-600') +
        (locked ? ' cursor-not-allowed opacity-70' : ' cursor-pointer')
      }
    >
      {/* Live preview — a miniature app snippet painted with the theme's OWN
          colours via inline styles, so it looks the same in this (possibly
          differently-themed) settings page. */}
      <div className="flex h-24 w-full" style={{ background: c.background }}>
        <div className="flex w-8 flex-col gap-1 p-1.5" style={{ background: c.sidebar }}>
          <span className="h-1.5 w-full rounded-full" style={{ background: c.primary }} />
          <span className="h-1.5 w-4/5 rounded-full" style={{ background: c.border }} />
          <span className="h-1.5 w-4/5 rounded-full" style={{ background: c.border }} />
        </div>
        <div className="flex flex-1 flex-col gap-1.5 p-2">
          <div className="h-2.5 w-2/3 rounded-full" style={{ background: c.text, opacity: 0.85 }} />
          <div className="flex items-center gap-1.5">
            <span className="rounded px-2 py-1 text-[9px] font-semibold text-white" style={{ background: c.primary }}>Button</span>
            <span className="h-3 w-3 rounded-full" style={{ background: c.accent }} />
          </div>
          <div className="mt-auto h-4 w-full rounded" style={{ background: c.card, border: `1px solid ${c.border}` }} />
        </div>
      </div>

      <div className="space-y-0.5 border-t border-surface-200 p-3 dark:border-surface-700">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-semibold">{theme.name}</span>
          {active ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-medium text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">
              <Check size={12} /> Active
            </span>
          ) : locked ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-surface-100 px-2 py-0.5 text-[11px] font-medium text-surface-500 dark:bg-surface-800 dark:text-surface-400">
              <Lock size={11} /> {tierLabel}
            </span>
          ) : applying ? (
            <Loader2 size={14} className="animate-spin text-surface-400" />
          ) : null}
        </div>
        <p className="text-xs leading-snug text-surface-500">{theme.description}</p>
      </div>
    </button>
  );
}

/**
 * Two-factor authentication (TOTP). Enrol: scan the QR in an authenticator app,
 * confirm a code, then save the one-time recovery codes shown ONCE. Disable
 * requires a current code. All per-user (this is the signed-in account).
 */
function MfaCard() {
  const toast = useToast();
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
      toast('Two-factor authentication enabled');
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
      toast('Two-factor authentication disabled');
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
      <div>
        <h2 className="flex items-center gap-2 text-lg font-semibold"><ShieldCheck size={18} /> Two-factor authentication</h2>
        <p className="text-sm text-surface-500">
          Add a second step at sign-in using an authenticator app (Google Authenticator, Authy, 1Password…).
        </p>
      </div>

      {/* Recovery codes — shown once, right after enabling. */}
      {recoveryCodes && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 dark:border-amber-500/30 dark:bg-amber-500/10">
          <p className="mb-2 text-sm font-medium text-amber-800 dark:text-amber-300">
            Save these recovery codes now — each works once, and they are shown only this time.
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
              Download
            </button>
            <button className="btn-primary" onClick={() => setRecoveryCodes(null)}>I've saved them</button>
          </div>
        </div>
      )}

      {enabled === null && <p className="text-sm text-surface-400">Loading…</p>}

      {/* Enabled state. */}
      {enabled === true && !recoveryCodes && (
        <div className="space-y-3">
          <p className="inline-flex items-center gap-2 rounded-full bg-emerald-50 px-3 py-1 text-sm font-medium text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
            <Check size={15} /> MFA is active on your account
          </p>
          {!disarm ? (
            <button className="btn-secondary" onClick={() => { setDisarm(true); setError(null); }}>Disable MFA</button>
          ) : (
            <form onSubmit={disable} className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <label className="text-sm">
                <span className="mb-1 block font-medium text-surface-600 dark:text-surface-300">Enter a current code to confirm</span>
                <input className="field" value={otp} onChange={(e) => setOtp(e.target.value)} inputMode="numeric" placeholder="123456" />
              </label>
              <button type="submit" disabled={busy} className="btn-primary">Confirm disable</button>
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
              <img src={setup.qrDataUrl} alt="MFA QR code" className="h-40 w-40 rounded-lg border border-surface-200 dark:border-surface-700" />
              <div className="text-sm text-surface-500">
                <p>Scan this with your authenticator app, or enter the key manually:</p>
                <code className="mt-1 inline-block break-all rounded bg-surface-100 px-2 py-1 font-mono text-xs dark:bg-surface-800">{setup.secret}</code>
              </div>
            </div>
            <label className="block text-sm">
              <span className="mb-1 block font-medium text-surface-600 dark:text-surface-300">Enter the 6-digit code to finish</span>
              <input className="field max-w-[200px]" value={otp} onChange={(e) => setOtp(e.target.value)} inputMode="numeric" placeholder="123456" autoFocus />
            </label>
            {errBox}
            <button type="submit" disabled={busy} className="btn-primary">{busy ? 'Verifying…' : 'Enable MFA'}</button>
          </form>
        ) : (
          <div className="space-y-3">
            <button disabled={busy} className="btn-primary" onClick={begin}>
              {busy ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <ShieldCheck size={16} className="mr-1.5" />} Set up MFA
            </button>
            {errBox}
          </div>
        )
      )}
    </section>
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
    if (password.length < 8) return setMsg({ ok: false, text: 'Password must be at least 8 characters, with letters and numbers.' });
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
          <input type="text" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="min 8 characters, letters and numbers" className="field w-full" />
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

/**
 * A hex colour input: a native swatch picker and a text field that stay in
 * sync. The text field exists because brand guidelines are given as hex codes —
 * typing `#1A56DB` is the common case, and a colour wheel cannot express it.
 */
function ColorField({
  label,
  hint,
  value,
  onChange,
  onReset,
}: {
  label: string;
  hint: string;
  value: string;
  onChange: (v: string) => void;
  onReset: () => void;
}) {
  return (
    <div>
      <label className="block text-sm font-medium text-surface-700 dark:text-surface-300">{label}</label>
      <p className="mb-1.5 text-xs text-surface-500">{hint}</p>
      <div className="flex items-center gap-2">
        <input
          type="color"
          aria-label={`${label} colour`}
          value={value}
          onChange={(e) => onChange(e.target.value.toUpperCase())}
          className="h-10 w-12 shrink-0 cursor-pointer rounded-lg border border-surface-300 bg-transparent p-1 dark:border-surface-700"
        />
        <input
          className="field font-mono uppercase"
          value={value}
          spellCheck={false}
          maxLength={7}
          onChange={(e) => {
            // Keep a leading '#' so the swatch stays in sync as the user types.
            const v = e.target.value.trim();
            onChange((v.startsWith('#') ? v : `#${v}`).toUpperCase());
          }}
        />
        <button
          type="button"
          onClick={onReset}
          className="shrink-0 rounded-lg px-2 py-2 text-xs font-medium text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
          title="Restore the default EduScola colour"
        >
          Reset
        </button>
      </div>
    </div>
  );
}
