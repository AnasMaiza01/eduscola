import { createContext, useContext, useEffect, useState, useCallback, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Lock } from 'lucide-react';
import { apiGetSubscription, apiSubscriptionUsage, Subscription, SubscriptionUsage, getToken } from './api';

/**
 * Subscription context — loaded once the user is authenticated. Exposes the
 * tenant's tier, unlocked features, and current usage, plus `hasFeature()` so
 * the shell can hide locked nav items and `<FeatureGate>` can block locked routes.
 */
interface SubscriptionValue {
  subscription: Subscription | null;
  usage: SubscriptionUsage | null;
  loading: boolean;
  hasFeature: (feature: string) => boolean;
  refresh: () => Promise<void>;
}

const SubscriptionContext = createContext<SubscriptionValue | null>(null);

export function SubscriptionProvider({ children }: { children: ReactNode }) {
  const [subscription, setSubscription] = useState<Subscription | null>(null);
  const [usage, setUsage] = useState<SubscriptionUsage | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    if (!getToken()) {
      setLoading(false);
      return;
    }
    try {
      const [sub, use] = await Promise.all([apiGetSubscription(), apiSubscriptionUsage().catch(() => null)]);
      setSubscription(sub);
      setUsage(use);
    } catch {
      /* leave defaults — a missing subscription endpoint must not break the app */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Until the subscription loads, treat features as available so the UI doesn't
  // flicker items away (the server still enforces access regardless).
  const hasFeature = useCallback(
    (feature: string) => (subscription ? subscription.features.includes(feature) : true),
    [subscription],
  );

  return (
    <SubscriptionContext.Provider value={{ subscription, usage, loading, hasFeature, refresh }}>
      {children}
    </SubscriptionContext.Provider>
  );
}

export function useSubscription(): SubscriptionValue {
  const ctx = useContext(SubscriptionContext);
  if (!ctx) throw new Error('useSubscription must be used inside <SubscriptionProvider>');
  return ctx;
}

/**
 * Wrap a route element: if the tenant's tier doesn't unlock `feature`, show an
 * upgrade prompt instead of the page (the sidebar also hides locked items, but
 * this covers direct navigation).
 */
export function FeatureGate({ feature, title, children }: { feature: string; title: string; children: ReactNode }) {
  const { subscription, hasFeature } = useSubscription();
  // Don't judge until we know the tier.
  if (!subscription || hasFeature(feature)) return <>{children}</>;
  return <UpgradePrompt title={title} />;
}

export function UpgradePrompt({ title }: { title: string }) {
  return (
    <div className="mx-auto max-w-lg">
      <div className="card flex flex-col items-center gap-3 py-14 text-center">
        <div className="grid h-14 w-14 place-items-center rounded-full bg-amber-50 text-amber-600 dark:bg-amber-500/10">
          <Lock size={28} />
        </div>
        <h1 className="text-xl font-bold tracking-tight">{title} is a premium feature</h1>
        <p className="max-w-sm text-surface-500">
          This feature is available on the Professional and Enterprise plans. Contact support to upgrade your subscription.
        </p>
        <Link to="/dashboard/subscription" className="btn-primary mt-2">View subscription</Link>
      </div>
    </div>
  );
}
