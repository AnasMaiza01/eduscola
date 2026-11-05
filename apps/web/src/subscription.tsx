import { createContext, useContext, useEffect, useState, useCallback, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Lock } from 'lucide-react';
import { apiGetSubscription, apiSubscriptionUsage, apiMyFeatures, RolePermissions, Subscription, SubscriptionUsage, getToken } from './api';
import { useI18n, type TranslationKey } from './i18n';

/**
 * Subscription context — loaded once the user is authenticated. Exposes the
 * tenant's tier, unlocked features, and current usage, plus `hasFeature()` /
 * `canWrite()` so the shell can hide locked nav items, `<FeatureGate>` can block
 * locked routes, and pages can hide editing actions the role may not perform.
 *
 * Effective access = tier unlocks the feature AND the role grants it. `hasFeature`
 * = can the caller SEE it (role `view`); `canWrite` = can the caller CHANGE it
 * (role `write`). The server enforces both regardless — this is UX only.
 */
interface SubscriptionValue {
  subscription: Subscription | null;
  usage: SubscriptionUsage | null;
  loading: boolean;
  hasFeature: (feature: string) => boolean;
  canWrite: (feature: string) => boolean;
  isPluginEnabled: (pluginId: string) => boolean;
  refresh: () => Promise<void>;
}

const SubscriptionContext = createContext<SubscriptionValue | null>(null);

export function SubscriptionProvider({ children }: { children: ReactNode }) {
  const [subscription, setSubscription] = useState<Subscription | null>(null);
  const [usage, setUsage] = useState<SubscriptionUsage | null>(null);
  const [loading, setLoading] = useState(true);
  // The caller's role view/write grants: null = unrestricted (Admin / no limits).
  const [rolePermissions, setRolePermissions] = useState<RolePermissions | null>(null);

  const refresh = useCallback(async () => {
    if (!getToken()) {
      setLoading(false);
      return;
    }
    try {
      const [sub, use, perms] = await Promise.all([
        apiGetSubscription(),
        apiSubscriptionUsage().catch(() => null),
        apiMyFeatures().catch(() => null),
      ]);
      setSubscription(sub);
      setUsage(use);
      setRolePermissions(perms);
    } catch {
      /* leave defaults — a missing subscription endpoint must not break the app */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Effective access = the tenant's tier unlocks the feature AND the caller's
  // role is granted it. Until the subscription loads, treat features as available
  // so the UI doesn't flicker (the server enforces access regardless).
  const hasFeature = useCallback(
    (feature: string) => {
      const tierHas = subscription ? subscription.features.includes(feature) : true;
      const pluginHas = !subscription?.pluginFeatures?.includes(feature)
        || (subscription.enabledPluginFeatures ?? []).includes(feature);
      const roleHas = rolePermissions === null || rolePermissions.view.includes(feature);
      return tierHas && pluginHas && roleHas;
    },
    [subscription, rolePermissions],
  );

  // Can the caller CHANGE this feature (create/edit/delete)? Requires the tier to
  // unlock it AND the role's `write` grant (Admin/unrestricted → always true).
  const canWrite = useCallback(
    (feature: string) => {
      const tierHas = subscription ? subscription.features.includes(feature) : true;
      const pluginHas = !subscription?.pluginFeatures?.includes(feature)
        || (subscription.enabledPluginFeatures ?? []).includes(feature);
      const roleCan = rolePermissions === null || rolePermissions.write.includes(feature);
      return tierHas && pluginHas && roleCan;
    },
    [subscription, rolePermissions],
  );

  const isPluginEnabled = useCallback(
    (pluginId: string) => (subscription?.enabledPlugins ?? []).includes(pluginId),
    [subscription],
  );

  return (
    <SubscriptionContext.Provider value={{ subscription, usage, loading, hasFeature, canWrite, isPluginEnabled, refresh }}>
      {children}
    </SubscriptionContext.Provider>
  );
}

export function useSubscription(): SubscriptionValue {
  const ctx = useContext(SubscriptionContext);
  // i18n-ignore: a programming error, never shown to a user
  if (!ctx) throw new Error('useSubscription must be used inside <SubscriptionProvider>');
  return ctx;
}

/**
 * Wrap a route element: if the tenant's tier doesn't unlock `feature`, show an
 * upgrade prompt instead of the page (the sidebar also hides locked items, but
 * this covers direct navigation).
 *
 * `feature` may be a LIST, in which case ALL of them are required. Staff pages
 * need more than their headline feature to function — the Grades page can't be
 * used without `classes` to pick a class in — and a role granted only the
 * headline one (Student/Parent get `grades` so their PORTAL works) would
 * otherwise land on a half-rendered page whose every fetch 403s.
 */
export function FeatureGate({
  feature,
  title,
  children,
}: {
  feature: string | string[];
  /** The page's name, as a catalogue key (`msg('Grades')`) — translated where it is shown. */
  title: TranslationKey;
  children: ReactNode;
}) {
  const { subscription, hasFeature } = useSubscription();
  const required = Array.isArray(feature) ? feature : [feature];
  // Don't judge until we know the tier.
  if (!subscription || required.every(hasFeature)) return <>{children}</>;
  // The tier unlocks everything we need but the role doesn't → access denied
  // (not something an upgrade would fix).
  if (required.every((f) => subscription.features.includes(f))) return <AccessDenied title={title} />;
  return <UpgradePrompt title={title} />;
}

/**
 * Requirement list for a staff page whose whole workflow starts with picking a
 * class (Grades, Attendance, Exams, Timetable, Daily Planning): the page is
 * useless — and its class fetch 403s — without `classes` view too.
 */
export function withClasses(feature: string): string[] {
  return [feature, 'classes'];
}

export function AccessDenied({ title }: { title: TranslationKey }) {
  const { t } = useI18n();
  return (
    <div className="mx-auto max-w-lg">
      <div className="card flex flex-col items-center gap-3 py-14 text-center">
        <div className="grid h-14 w-14 place-items-center rounded-full bg-red-50 text-red-600 dark:bg-red-500/10">
          <Lock size={28} />
        </div>
        <h1 className="text-xl font-bold tracking-tight">{t('You don’t have access to {feature}', { feature: t(title) })}</h1>
        <p className="max-w-sm text-surface-500">
          {t('Your role hasn’t been granted this feature. Ask an administrator to enable it for your role.')}
        </p>
      </div>
    </div>
  );
}

export function UpgradePrompt({ title }: { title: TranslationKey }) {
  const { t } = useI18n();
  return (
    <div className="mx-auto max-w-lg">
      <div className="card flex flex-col items-center gap-3 py-14 text-center">
        <div className="grid h-14 w-14 place-items-center rounded-full bg-amber-50 text-amber-600 dark:bg-amber-500/10">
          <Lock size={28} />
        </div>
        <h1 className="text-xl font-bold tracking-tight">{t('{feature} is a premium feature', { feature: t(title) })}</h1>
        <p className="max-w-sm text-surface-500">
          {t('This feature is available on the Professional and Enterprise plans. Contact support to upgrade your subscription.')}
        </p>
        <Link to="/dashboard/subscription" className="btn-primary mt-2">{t('View subscription')}</Link>
      </div>
    </div>
  );
}
