import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { apiListMyMemberships, apiSwitchSchool, landAfterSchoolSwitch, SchoolMembership, SessionUser } from './api';
import { CreateSchoolModal } from './components/CreateSchoolModal';
import { useI18n } from './i18n';

/**
 * Header school switcher — one account, several schools.
 *
 * Most people belong to exactly one school, and for them this is the plain
 * name badge it has always been: the dropdown only appears when there is
 * genuinely somewhere to switch to.
 *
 * Switching replaces the session token (a JWT names exactly one school), so the
 * whole app must be re-read for the new one — every list, permission and
 * feature flag on screen belongs to the school we are leaving. Rather than
 * invalidate that by hand, we navigate (see landAfterSchoolSwitch), which is
 * also what keeps the HOST in step: on {code}.<domain> the subdomain is part of
 * the session's identity and the gateway refuses a token that disagrees with
 * it. A genuine page load is exactly the clean slate we want here — unlike the
 * language switcher, which must NOT reload.
 */
export function SchoolSwitcher({ school }: { school: string }) {
  const { t } = useI18n();
  const [memberships, setMemberships] = useState<SchoolMembership[]>([]);
  const [current, setCurrent] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let cancelled = false;
    apiListMyMemberships()
      .then(({ current: cur, memberships: list }) => {
        if (cancelled) return;
        setCurrent(cur);
        setMemberships(list);
      })
      .catch(() => undefined); // a switcher that fails to load must not break the header
    return () => {
      cancelled = true;
    };
  }, []);

  const badge = (
    // `truncate` alone did nothing here: a flex item defaults to
    // `min-width: auto`, so the badge refused to shrink below its text and a
    // long institution name ("Institut Supérieur des Études Technologiques…")
    // widened the whole header past the viewport. The multi-school <select>
    // below already had a max-w; this is the single-school path catching up.
    <span
      title={school || undefined}
      className="min-w-0 max-w-[10rem] truncate rounded-md bg-accent-50 px-2 py-0.5 text-sm font-semibold text-accent-700 dark:bg-accent-500/10 dark:text-accent-300 sm:max-w-[16rem]"
    >
      {school || '—'}
    </span>
  );
  /**
   * "New organisation" — self-service, no request to the platform owner.
   *
   * It sits next to the school name because that is where "which school am I
   * in" already lives, and because for someone with one school the switcher is
   * otherwise an inert badge. Every role gets it: the same person can create
   * unlimited organisations from the public signup page with another email
   * address, so hiding it here would only make the supported path the awkward
   * one.
   */
  const newButton = (
    <button
      type="button"
      onClick={() => setCreating(true)}
      title={t('Create an organization')}
      aria-label={t('Create an organization')}
      className="btn-icon shrink-0 text-surface-400 hover:text-accent-600 dark:hover:text-accent-300"
    >
      <Plus size={16} />
    </button>
  );

  // One school (the overwhelming majority) → nothing to switch between, but
  // there is still somewhere new to go.
  if (memberships.length < 2) {
    return (
      <span className="flex min-w-0 items-center gap-1">
        {badge}
        {newButton}
        {creating && <CreateSchoolModal onClose={() => setCreating(false)} />}
      </span>
    );
  }

  const switchTo = async (tenantId: string) => {
    if (!tenantId || tenantId === current || busy) return;
    setBusy(true);
    setError(null);
    try {
      const user: SessionUser = await apiSwitchSchool(tenantId);
      // The new session is already stored, so the handoff picks it up. This MUST
      // change host when we are on a school's subdomain — the new token would be
      // refused by the old one's guard.
      landAfterSchoolSwitch(user);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <select
        value={current}
        disabled={busy}
        onChange={(e) => switchTo(e.target.value)}
        title={error ?? t('Switch school')}
        aria-label={t('Switch school')}
        className={`max-w-[12rem] truncate rounded-md border px-2 py-0.5 text-sm font-semibold disabled:opacity-60 ${
          error
            ? 'border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-700 dark:bg-rose-500/10 dark:text-rose-300'
            : 'border-accent-200 bg-accent-50 text-accent-700 dark:border-accent-500/30 dark:bg-accent-500/10 dark:text-accent-300'
        }`}
      >
        {memberships.map((m) => (
          <option key={m.tenantId} value={m.tenantId} disabled={!m.available}>
            {/* A suspended or deleted school stays visible but cannot be entered —
                saying so beats an option that silently refuses. */}
            {m.name}
            {m.role ? ` — ${m.role}` : ''}
            {m.available ? '' : ` (${t('unavailable')})`}
          </option>
        ))}
      </select>
      {newButton}
      {creating && <CreateSchoolModal onClose={() => setCreating(false)} />}
    </span>
  );
}
