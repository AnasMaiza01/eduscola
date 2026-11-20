import { useRef, useState, useEffect, ChangeEvent, FormEvent } from 'react';
import { Image as ImageIcon, Upload, Trash2, Loader2, Check, GraduationCap, AlertCircle, KeyRound, Mail, Lock, Palette, ArrowDownAZ } from 'lucide-react';
import { apiUpdateBranding, DEFAULT_PRIMARY_COLOR, DEFAULT_SECONDARY_COLOR, apiAdminResetPassword, apiResendVerification, apiListThemes, apiSetTheme, ThemeListEntry } from '../api';
import { useBranding } from '../branding';
import { extractLogoPalette, LogoPalette } from '../logoTheme';
import { useToast } from '../toast';
import { MfaCard } from '../components/MfaCard';
import { useI18n, msg, type TranslationKey } from '../i18n';
import { translate } from '../i18n/runtime';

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

type ImageKind = 'logo' | 'background' | 'favicon';
const NOT_AN_IMAGE: Record<ImageKind, TranslationKey> = {
  logo: msg('The logo must be an image file.'),
  background: msg('The background must be an image file.'),
  favicon: msg('The favicon must be an image file.'),
};
const TOO_LARGE: Record<ImageKind, TranslationKey> = {
  logo: msg('That logo is too large. Please pick a smaller file.'),
  background: msg('That background is too large. Please pick a smaller file.'),
  favicon: msg('That favicon is too large. Please pick a smaller file.'),
};
const BAD_HEX: Record<'primary' | 'secondary', TranslationKey> = {
  primary: msg('The primary colour must be a hex value like #078359.'),
  secondary: msg('The secondary colour must be a hex value like #078359.'),
};

/**
 * The theme catalogue is fixed in code (@eduscola/contracts theme.ts) and the API echoes it, so
 * its names/descriptions are translated by theme id here; an id not listed shows as sent.
 */
const THEME_TEXT: Record<string, { name: TranslationKey; description: TranslationKey }> = {
  eduscola: { name: msg('theme::Default'), description: msg('The standard EduScola look, with blue buttons.') },
  default: { name: msg('theme::Current theme'), description: msg('Your own colours: set in Brand colours below, or taken from your logo.') },
  ocean: { name: msg('theme::Ocean'), description: msg('Calm, professional blues inspired by the sea.') },
  forest: { name: msg('theme::Forest'), description: msg('Fresh, natural greens for a grounded feel.') },
  sunset: { name: msg('theme::Sunset'), description: msg('Warm oranges and amber — energetic and welcoming.') },
  midnight: { name: msg('theme::Midnight'), description: msg('A dark theme in deep indigo and violet for low-light comfort.') },
  premium: { name: msg('theme::Premium Dark'), description: msg('A refined dark theme finished with warm gold accents.') },
  elegant: { name: msg('theme::Elegant'), description: msg('Minimalist and understated, in soft mauve and taupe.') },
  vibrant: { name: msg('theme::Vibrant'), description: msg('Bold and expressive — electric magenta over deep space with cyan.') },
};
/** Subscription tiers a locked theme can require. */
const TIER_LABEL: Record<string, TranslationKey> = {
  starter: msg('tier::Starter'),
  professional: msg('tier::Professional'),
  enterprise: msg('tier::Enterprise'),
};

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(translate('Could not read that file')));
    reader.readAsDataURL(file);
  });
}

// `undefined` = unchanged from what the server has; `null` = staged for removal.
type Staged = string | null | undefined;

export function SettingsPage() {
  const { branding, setBranding } = useBranding();
  const toast = useToast();
  const { t, rich } = useI18n();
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
  // The school's OWN palette — the colour pickers and the "Current theme" card.
  // Independent of the selected theme: a theme overrides what the app is painted
  // with, but must not rewrite what these show (feedback #478, and switching to
  // "Default" used to turn the "Current theme" card blue). When the school never
  // chose colours and has a logo, its palette is the one derived from the logo,
  // exactly what BrandingProvider paints under "Current theme".
  const ownPrimary = branding?.customPrimaryColor ?? branding?.primaryColor ?? DEFAULT_PRIMARY_COLOR;
  const ownSecondary = branding?.customSecondaryColor ?? branding?.secondaryColor ?? DEFAULT_SECONDARY_COLOR;
  const [logoPalette, setLogoPalette] = useState<LogoPalette | null>(null);
  const storedIsDefault =
    ownPrimary.toLowerCase() === DEFAULT_PRIMARY_COLOR.toLowerCase() &&
    ownSecondary.toLowerCase() === DEFAULT_SECONDARY_COLOR.toLowerCase();
  const logoForPalette = logo !== undefined ? logo : branding?.logoUrl ?? null;
  const deriveFromLogo = storedIsDefault && !!logoForPalette;
  useEffect(() => {
    let live = true;
    if (!deriveFromLogo) { setLogoPalette(null); return; }
    void extractLogoPalette(logoForPalette).then((p) => { if (live) setLogoPalette(p); });
    return () => { live = false; };
  }, [deriveFromLogo, logoForPalette]);
  const currentPrimary = primary ?? (deriveFromLogo ? logoPalette?.primary : undefined) ?? ownPrimary;
  const currentSecondary = secondary ?? (deriveFromLogo ? logoPalette?.secondary ?? undefined : undefined) ?? ownSecondary;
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
    kind: ImageKind,
    set: (v: Staged) => void,
  ) {
    setError(null);
    setSaved(false);
    const file = e.target.files?.[0];
    e.target.value = ''; // allow re-picking the same file later
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError(t(NOT_AN_IMAGE[kind]));
      return;
    }
    try {
      const dataUrl = await readAsDataUrl(file);
      if (dataUrl.length > max) {
        setError(t(TOO_LARGE[kind]));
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
          setError(t(BAD_HEX[label]));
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
      toast(t('Branding saved'));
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
        <h1 className="text-2xl font-bold tracking-tight">{t('Settings')}</h1>
        <p className="mt-1 text-surface-500">
          {rich('Brand the platform for <b>{name}</b>.', {
            b: (c) => <span className="font-medium text-surface-700 dark:text-surface-300">{c}</span>,
            name: branding?.name ? <span translate="no">{branding.name}</span> : t('your organization'),
          })}{' '}
          {t('Uploads apply to everyone in your organization.')}
        </p>
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
          <AlertCircle size={18} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <ThemePicker brand={{ primary: currentPrimary, secondary: currentSecondary }} />

      {/* Logo */}
      <section className="card space-y-4">
        <div>
          <h2 className="text-lg font-semibold">{t('Platform logo')}</h2>
          <p className="text-sm text-surface-500">
            {t('Shown in the sidebar in place of the eduscola wordmark.')} {t('PNG or SVG with transparency works best.')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-5">
          <div className="grid h-16 w-40 place-items-center overflow-hidden rounded-lg border border-dashed border-surface-300 bg-surface-50 px-3 dark:border-surface-700 dark:bg-surface-800">
            {currentLogo ? (
              <img src={currentLogo} alt={t('Logo preview')} className="max-h-12 max-w-full object-contain" />
            ) : (
              <div className="flex items-center gap-2 text-surface-400">
                <GraduationCap size={20} />
                <span className="text-sm font-semibold" translate="no">eduscola</span>
              </div>
            )}
          </div>
          <div className="flex items-center gap-2">
            <input ref={logoInput} type="file" accept="image/*" className="hidden" onChange={(e) => onPick(e, LOGO_MAX, 'logo', setLogo)} />
            <button className="btn-primary" onClick={() => logoInput.current?.click()}>
              <Upload size={16} className="mr-1.5" /> {t('Upload logo')}
            </button>
            {currentLogo && (
              <button
                className="flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800"
                onClick={() => setLogo(null)}
              >
                <Trash2 size={16} /> {t('Remove')}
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
              <span className="font-medium">{t('Show logo on generated documents')}</span>
              <span className="block text-surface-500">
                {t('Include this logo on attestations, receipts and other generated PDFs.')}{' '}
                {t('Turn this off if your own uploaded document templates already have a letterhead.')}
              </span>
            </span>
          </label>
        )}
      </section>

      {/* Brand colours */}
      <section className="card space-y-4">
        <div>
          <h2 className="text-lg font-semibold">{t('Brand colours')}</h2>
          <p className="text-sm text-surface-500">
            {t('Used for buttons, links and highlights across the platform, and on your sign-in page.')}{' '}
            {t('Every shade is derived from these two, so pick the solid mid-tone of your brand rather than a pale tint.')}
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <ColorField
            label={t('Primary')}
            colorLabel={t('Primary colour')}
            hint={t('Buttons, links, active navigation.')}
            value={currentPrimary}
            onChange={setPrimary}
            onReset={() => setPrimary(DEFAULT_PRIMARY_COLOR)}
          />
          <ColorField
            label={t('Secondary')}
            colorLabel={t('Secondary colour')}
            hint={t('Accents and gradients.')}
            value={currentSecondary}
            onChange={setSecondary}
            onReset={() => setSecondary(DEFAULT_SECONDARY_COLOR)}
          />
        </div>
        {/* Live preview: these swatches are painted with the SAME classes the
            rest of the app uses, so they re-theme only once the change is saved
            and applied — which is exactly the point of the preview. */}
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-surface-200 p-3 dark:border-surface-700">
          <span className="text-xs font-medium uppercase tracking-wide text-surface-400">{t('Preview')}</span>
          <span className="rounded-lg px-3 py-1.5 text-sm font-medium text-white" style={{ background: currentPrimary }}>
            {t('Primary button')}
          </span>
          <span className="text-sm font-medium" style={{ color: currentPrimary }}>
            {t('A link')}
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
          <h2 className="text-lg font-semibold">{t('Sign-in background')}</h2>
          <p className="text-sm text-surface-500">
            {t('Shown behind the panel on your sign-in page.')}{' '}
            {t('A wide, dark-ish photo works best — a gradient scrim is laid over it so the text stays readable.')}{' '}
            {t('Keep it under ~1.5 MB.')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-5">
          <div className="grid h-20 w-36 place-items-center overflow-hidden rounded-lg border border-dashed border-surface-300 bg-surface-50 dark:border-surface-700 dark:bg-surface-800">
            {currentBackground ? (
              <img src={currentBackground} alt={t('Background preview')} className="h-full w-full object-cover" />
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
              <Upload size={16} className="mr-1.5" /> {t('Upload background')}
            </button>
            {currentBackground && (
              <button
                className="flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800"
                onClick={() => setBackground(null)}
              >
                <Trash2 size={16} /> {t('Remove')}
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Favicon */}
      <section className="card space-y-4">
        <div>
          <h2 className="text-lg font-semibold">{t('Browser tab icon (favicon)')}</h2>
          <p className="text-sm text-surface-500">
            {t('The little icon in the browser tab.')}{' '}
            {rich('A square <code>.ico</code> or PNG (32×32 or 64×64) is ideal.', {
              code: (c) => <code className="rounded bg-surface-100 px-1 dark:bg-surface-800">{c}</code>,
            })}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-5">
          <div className="grid h-16 w-16 place-items-center overflow-hidden rounded-lg border border-dashed border-surface-300 bg-surface-50 dark:border-surface-700 dark:bg-surface-800">
            {currentFavicon ? (
              <img src={currentFavicon} alt={t('Favicon preview')} className="h-8 w-8 object-contain" />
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
              <Upload size={16} className="mr-1.5" /> {t('Upload favicon')}
            </button>
            {currentFavicon && (
              <button
                className="flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800"
                onClick={() => setFavicon(null)}
              >
                <Trash2 size={16} /> {t('Remove')}
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Actions */}
      <div className="flex items-center gap-3">
        <button className="btn-primary" onClick={save} disabled={!dirty || saving}>
          {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Check size={16} className="mr-1.5" />}
          {t('Save changes')}
        </button>
        {dirty && !saving && (
          <button
            className="rounded-lg px-3 py-2 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800"
            onClick={reset}
          >
            {t('Discard')}
          </button>
        )}
        {saved && !dirty && (
          <span className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-600 dark:text-emerald-400">
            <Check size={16} /> {t('Saved')}
          </span>
        )}
      </div>

      <StudentNameOrderCard />
      <MfaCard />
      <AdminPasswordReset />
      <AdminResendVerification />
    </div>
  );
}

/**
 * Student names (feedback #551): how grade lists order and write names — by last name, written
 * "Nom Prénom" (the default), or by first name, as entered. Saved at once for the whole school.
 */
function StudentNameOrderCard() {
  const { branding, setBranding } = useBranding();
  const toast = useToast();
  const { t } = useI18n();
  const [saving, setSaving] = useState(false);
  const order = branding?.studentNameOrder ?? 'last';
  async function choose(next: 'first' | 'last') {
    if (next === order) return;
    setSaving(true);
    try {
      setBranding(await apiUpdateBranding({ studentNameOrder: next }));
      toast(t('Student name order saved'));
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  }
  return (
    <section className="card space-y-3">
      <div>
        <h2 className="flex items-center gap-2 text-lg font-semibold"><ArrowDownAZ size={18} /> {t('Student names')}</h2>
        <p className="text-sm text-surface-500">{t('How student lists such as Grade entry and the printed grade sheet are ordered.')}</p>
      </div>
      <div className="flex flex-col gap-2" role="radiogroup" aria-label={t('Student name order')}>
        {([
          { value: 'last', label: msg('By last name'), hint: msg('Written “Last name First name”') },
          { value: 'first', label: msg('By first name'), hint: msg('Written as entered') },
        ] as const).map((o) => (
          <label key={o.value} className="flex cursor-pointer items-start gap-2.5 text-sm">
            <input type="radio" name="student-name-order" className="mt-0.5 accent-brand-600" checked={order === o.value} disabled={saving} onChange={() => void choose(o.value)} />
            <span>
              <span className="font-medium">{t(o.label)}</span>
              <span className="block text-surface-500">{t(o.hint)}</span>
            </span>
          </label>
        ))}
      </div>
    </section>
  );
}

/**
 * Theme picker — Admin-only. Pick a predefined look (colours + light/dark mode)
 * that applies to the whole tenant (sign-in page + dashboard) in one click.
 * Which themes are selectable depends on the tenant's subscription tier; locked
 * ones are shown greyed with the plan they need. Selecting a theme OVERRIDES the
 * custom brand colours below; the "Current theme" entry (id `default`) hands control back to them.
 */
function ThemePicker({ brand }: { brand: { primary: string; secondary: string } }) {
  const { refresh } = useBranding();
  const toast = useToast();
  const { t, rich } = useI18n();
  const [themes, setThemes] = useState<ThemeListEntry[] | null>(null);
  const [current, setCurrent] = useState<string>('default');
  const [applying, setApplying] = useState<string | null>(null);

  useEffect(() => {
    apiListThemes()
      .then((r) => { setThemes(r.themes); setCurrent(r.current); })
      .catch(() => setThemes([]));
  }, []);

  async function pick(th: ThemeListEntry) {
    if (!th.available || applying || th.id === current) return;
    setApplying(th.id);
    try {
      const res = await apiSetTheme(th.id);
      setCurrent(res.current);
      await refresh(); // re-themes the whole app (colours + dark mode) immediately
      toast(t('{name} theme applied', { name: THEME_TEXT[th.id] ? t(THEME_TEXT[th.id].name) : th.name }));
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setApplying(null);
    }
  }

  return (
    <section className="card space-y-4">
      <div>
        <h2 className="flex items-center gap-2 text-lg font-semibold"><Palette size={18} /> {t('Theme')}</h2>
        <p className="text-sm text-surface-500">
          {t('A one-click look for your whole organization — colours and light/dark mode, on the sign-in page and the dashboard.')}{' '}
          {t('Higher plans unlock more themes.')}{' '}
          {rich('Picking a theme overrides the custom brand colours below; choose <b>Current theme</b> to use your own colours again.', {
            b: (c) => <span className="font-medium text-surface-700 dark:text-surface-300">{c}</span>,
          })}
        </p>
      </div>

      {themes === null ? (
        <div className="flex items-center gap-2 py-6 text-sm text-surface-400">
          <Loader2 size={16} className="animate-spin" /> {t('Loading themes…')}
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {themes.map((th) => (
            <ThemeCard
              key={th.id}
              theme={th}
              // "Default" means "use the school's OWN colours" (custom or taken from
              // the logo), so its preview shows those, not the stock indigo it
              // declares (feedback #479).
              brand={th.id === 'default' ? brand : undefined}
              active={th.id === current}
              applying={applying === th.id}
              onPick={() => pick(th)}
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
  brand,
  active,
  applying,
  onPick,
}: {
  theme: ThemeListEntry;
  /** Overrides the preview's primary/accent (the Default theme follows the school's own colours). */
  brand?: { primary: string; secondary: string };
  active: boolean;
  applying: boolean;
  onPick: () => void;
}) {
  const c = brand ? { ...theme.colors, primary: brand.primary, accent: brand.secondary } : theme.colors;
  const { t } = useI18n();
  const locked = !theme.available;
  const tierLabel = TIER_LABEL[theme.requires] ? t(TIER_LABEL[theme.requires]) : theme.requires.charAt(0).toUpperCase() + theme.requires.slice(1);
  const text = THEME_TEXT[theme.id];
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
            <span className="rounded px-2 py-1 text-[9px] font-semibold text-white" style={{ background: c.primary }}>{t('Button')}</span>
            <span className="h-3 w-3 rounded-full" style={{ background: c.accent }} />
          </div>
          <div className="mt-auto h-4 w-full rounded" style={{ background: c.card, border: `1px solid ${c.border}` }} />
        </div>
      </div>

      <div className="space-y-0.5 border-t border-surface-200 p-3 dark:border-surface-700">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-semibold">{text ? t(text.name) : theme.name}</span>
          {active ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-medium text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">
              <Check size={12} /> {t('Active')}
            </span>
          ) : locked ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-surface-100 px-2 py-0.5 text-[11px] font-medium text-surface-500 dark:bg-surface-800 dark:text-surface-400">
              <Lock size={11} /> {tierLabel}
            </span>
          ) : applying ? (
            <Loader2 size={14} className="animate-spin text-surface-400" />
          ) : null}
        </div>
        <p className="text-xs leading-snug text-surface-500">{text ? t(text.description) : theme.description}</p>
      </div>
    </button>
  );
}

/**
 * Admin-only: re-send an account-activation email to any user who hasn't verified
 * yet. Uses the same public resend endpoint, which always answers success (it
 * never reveals whether the address exists or was already verified).
 */
function AdminResendVerification() {
  const toast = useToast();
  const { t } = useI18n();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setNotice(null);
    setBusy(true);
    try {
      await apiResendVerification(email.trim());
      toast(t('Verification link sent to {email}', { email: email.trim() }));
      setNotice({ ok: true, text: t('If {email} needs to verify, a new link is on its way.', { email: email.trim() }) });
      setEmail('');
    } catch (err) {
      setNotice({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card space-y-4">
      <div>
        <h2 className="flex items-center gap-2 text-lg font-semibold"><Mail size={18} /> {t('Resend a verification email')}</h2>
        <p className="text-sm text-surface-500">
          {t("Send a fresh account-activation link to a user who hasn't verified their email yet.")} {t('The link expires in 24 hours.')}
        </p>
      </div>
      <form onSubmit={submit} className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <label className="flex-1 text-sm">
          <span className="mb-1 block font-medium text-surface-600 dark:text-surface-300">{t('User email')}</span>
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="user@example.com" className="field w-full" translate="no" />
        </label>
        <button type="submit" disabled={busy} className="btn-primary justify-center">
          {busy ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Mail size={16} className="mr-1.5" />} {t('Send link')}
        </button>
      </form>
      {notice && (
        <p className={'rounded-lg px-3 py-2 text-sm ' + (notice.ok
          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300'
          : 'bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300')}>
          {notice.text}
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
  const { t } = useI18n();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setNotice(null);
    if (password.length < 8) return setNotice({ ok: false, text: t('Password must be at least 8 characters, with letters and numbers.') });
    setBusy(true);
    try {
      await apiAdminResetPassword(email.trim(), password);
      toast(t('Password set for {email}', { email: email.trim() }));
      setNotice({ ok: true, text: t('Password set for {email}.', { email: email.trim() }) });
      setEmail('');
      setPassword('');
    } catch (err) {
      setNotice({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card space-y-4">
      <div>
        <h2 className="flex items-center gap-2 text-lg font-semibold"><KeyRound size={18} /> {t("Reset a user's password")}</h2>
        <p className="text-sm text-surface-500">
          {t('Set a new password for any account in your organization.')}{' '}
          {t('Give the new password to that user; they can change it themselves afterwards from the key icon in the header.')}
        </p>
      </div>
      <form onSubmit={submit} className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <label className="flex-1 text-sm">
          <span className="mb-1 block font-medium text-surface-600 dark:text-surface-300">{t('User email')}</span>
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="user@example.com" className="field w-full" translate="no" />
        </label>
        <label className="flex-1 text-sm">
          <span className="mb-1 block font-medium text-surface-600 dark:text-surface-300">{t('New password')}</span>
          <input type="text" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder={t('min 8 characters, letters and numbers')} className="field w-full" />
        </label>
        <button type="submit" disabled={busy} className="btn-primary justify-center">
          {busy ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <KeyRound size={16} className="mr-1.5" />} {t('Set password')}
        </button>
      </form>
      {notice && (
        <p className={'rounded-lg px-3 py-2 text-sm ' + (notice.ok
          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300'
          : 'bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300')}>
          {notice.text}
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
  colorLabel,
  hint,
  value,
  onChange,
  onReset,
}: {
  label: string;
  /** Accessible name of the swatch picker ("Primary colour"). */
  colorLabel: string;
  hint: string;
  value: string;
  onChange: (v: string) => void;
  onReset: () => void;
}) {
  const { t } = useI18n();
  return (
    <div>
      <label className="block text-sm font-medium text-surface-700 dark:text-surface-300">{label}</label>
      <p className="mb-1.5 text-xs text-surface-500">{hint}</p>
      <div className="flex items-center gap-2">
        <input
          type="color"
          aria-label={colorLabel}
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
          title={t('Restore the default EduScola colour')}
        >
          {t('Reset')}
        </button>
      </div>
    </div>
  );
}
