import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useSubscription } from '../../subscription';
import { useI18n, type TranslationKey } from '../../i18n';
import {
  apiStagesUi, STAGES_MANAGEMENT_PERMISSIONS,
  type StagesCan, type StagesPermission, type StagesSpace, type StagesUi, type StagesVerdict,
} from '../../api';

/**
 * The viewer's `stages.*` permissions and the role spaces they open, as the
 * gateway computed them (GET /internships/ui — declared by the plugin's
 * manifest, filtered on `can` and on relations such as "sits on a jury"). The SPA never derives access from a role name:
 * it reads these, and per-resource verdicts (`resource.can`) for row actions.
 * UX only — every route enforces the same policy server-side.
 */
interface StagesAccess {
  loading: boolean;
  permissions: ReadonlySet<StagesPermission>;
  has: (p: StagesPermission | StagesPermission[]) => boolean;
  /** Holds one of the management permissions (validations, planning, configuration). */
  management: boolean;
  /** The role spaces the viewer holds (server-filtered, with their menus), in landing order. */
  spaces: StagesSpace[];
  /** Landing page of the module for this viewer (home of their first space). */
  home: string | null;
  refresh: () => Promise<void>;
}

const EMPTY: StagesUi = { permissions: [], spaces: [], widgets: [] };
const Ctx = createContext<StagesAccess | null>(null);

export function StagesAccessProvider({ children }: { children: ReactNode }) {
  const { hasFeature, isPluginEnabled, loading: subLoading } = useSubscription();
  const active = !subLoading && hasFeature('internships') && isPluginEnabled('internships');
  const [ui, setUi] = useState<StagesUi>(EMPTY);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    if (!active) {
      setUi(EMPTY);
      setLoading(subLoading);
      return;
    }
    setLoading(true);
    try {
      setUi(await apiStagesUi());
    } catch {
      setUi(EMPTY); // fail closed: no permission, no menu
    } finally {
      setLoading(false);
    }
  }, [active, subLoading]);

  useEffect(() => { void refresh(); }, [refresh]);

  const value = useMemo<StagesAccess>(() => {
    const permissions = new Set(ui.permissions);
    const has = (p: StagesPermission | StagesPermission[]) => (Array.isArray(p) ? p : [p]).some((x) => permissions.has(x));
    return {
      loading, permissions, has, management: has(STAGES_MANAGEMENT_PERMISSIONS),
      spaces: ui.spaces ?? [], home: ui.spaces?.[0] ? `/dashboard/internships/${ui.spaces[0].id}` : null, refresh,
    };
  }, [ui, loading, refresh]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStagesAccess(): StagesAccess {
  const ctx = useContext(Ctx);
  // i18n-ignore: a programming error, never shown to a user
  if (!ctx) throw new Error('useStagesAccess must be used inside <StagesAccessProvider>');
  return ctx;
}

const REASONS: Record<NonNullable<StagesVerdict['reason']>, TranslationKey> = {
  no_permission: 'Your role does not allow this action.',
  not_related: 'This action belongs to another person on this file.',
  locked: 'This item is locked.',
  status: 'Not possible at this stage of the internship.',
};

/** The verdict for `do` on `on` (server's `can` when present, else the viewer's permissions). */
export function useCan(action: StagesPermission, on?: { can?: StagesCan } | null): StagesVerdict {
  const { has } = useStagesAccess();
  const server = on?.can?.[action];
  if (server) return server;
  return has(action) ? { ok: true } : { ok: false, reason: 'no_permission' };
}

/**
 * `<Can do="stages.pv.note" on={pv}>…</Can>` renders its children when allowed.
 * `fallback="reason"` renders the refusal's reason instead (a disabled control
 * must say why); a render-prop child receives the verdict to disable a button.
 */
export function Can({
  do: action, on, children, fallback = null,
}: {
  do: StagesPermission;
  on?: { can?: StagesCan } | null;
  children: ReactNode | ((verdict: StagesVerdict, reason: string | null) => ReactNode);
  fallback?: ReactNode | 'reason';
}) {
  const { t } = useI18n();
  const verdict = useCan(action, on);
  const reason = verdict.ok ? null : t(REASONS[verdict.reason ?? 'no_permission']);
  if (typeof children === 'function') return <>{children(verdict, reason)}</>;
  if (verdict.ok) return <>{children}</>;
  if (fallback === 'reason') return <p className="text-[13px] text-surface-500 dark:text-surface-400">{reason}</p>;
  return <>{fallback}</>;
}
