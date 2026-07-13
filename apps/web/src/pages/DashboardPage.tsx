import { useEffect, useState } from 'react';
import { BadgeCheck, Building2, User } from 'lucide-react';
import { apiAuthMe, apiMe, AuthMeResponse, MeResponse } from '../api';
import { useAuth } from '../auth';
import { useSubscription } from '../subscription';

/**
 * The dashboard: a welcome message plus proof that the protected /me endpoint
 * works — we fetch it live and show the user + tenant the SERVER reports.
 */
function UsageWidget() {
  const { subscription, usage } = useSubscription();
  if (!subscription || !usage) return null;
  const rows: Array<{ label: string; used: number; max: number | null }> = [
    { label: 'Students', used: usage.studentCount, max: usage.maxStudents },
    { label: 'Teachers', used: usage.teacherCount, max: usage.maxTeachers },
    { label: 'Classes', used: usage.classCount, max: usage.maxClasses },
  ];
  return (
    <div className="card">
      <div className="mb-3 flex items-center justify-between">
        <p className="text-sm font-medium text-surface-700 dark:text-surface-300">Plan usage</p>
        <span className="rounded-md bg-brand-50 px-2 py-0.5 text-xs font-semibold capitalize text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">{subscription.tier}</span>
      </div>
      <div className="space-y-3">
        {rows.map((r) => {
          const unlimited = r.max === null;
          const pct = r.max === null || r.max === 0 ? 0 : Math.min(100, Math.round((r.used / r.max) * 100));
          const tone = pct >= 100 ? 'bg-red-500' : pct >= 80 ? 'bg-amber-500' : 'bg-brand-500';
          return (
            <div key={r.label}>
              <div className="mb-1 flex items-baseline justify-between text-sm">
                <span className="text-surface-600 dark:text-surface-300">{r.label}</span>
                <span className="text-surface-500">{r.used}{unlimited ? '' : ` / ${r.max}`}</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-surface-100 dark:bg-surface-800">
                <div className={`h-full rounded-full ${unlimited ? 'bg-emerald-400' : tone}`} style={{ width: unlimited ? '100%' : `${pct}%` }} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function DashboardPage() {
  const { user } = useAuth();
  const [me, setMe] = useState<MeResponse | null>(null);
  // Identity (email/username) comes from /auth/me — the User card must show a
  // human-readable name, not the account's UUID (same source the header uses).
  const [identity, setIdentity] = useState<AuthMeResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiMe().then(setMe).catch((e) => setError((e as Error).message));
    apiAuthMe().then(setIdentity).catch(() => undefined);
  }, []);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Welcome to eduscola 👋</h1>
        <p className="mt-1 text-surface-500">
          You are signed in to <span className="font-medium text-surface-700 dark:text-surface-300">{user?.school}</span>.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="card flex items-center gap-4">
          <div className="grid h-11 w-11 place-items-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-500/10">
            <User size={22} />
          </div>
          <div>
            <p className="text-sm text-surface-500">User</p>
            <p className="break-all font-semibold">{identity?.email ?? '…'}</p>
            {(identity?.role ?? user?.role) && (
              <p className="text-xs text-surface-500">{identity?.role ?? user?.role}</p>
            )}
          </div>
        </div>

        <div className="card flex items-center gap-4">
          <div className="grid h-11 w-11 place-items-center rounded-lg bg-accent-50 text-accent-600 dark:bg-accent-500/10">
            <Building2 size={22} />
          </div>
          <div>
            <p className="text-sm text-surface-500">School (tenant)</p>
            <p className="font-semibold">{me?.tenantId ?? user?.tenantId ?? '…'}</p>
          </div>
        </div>
      </div>

      <UsageWidget />

      <div className="card">
        <div className="mb-2 flex items-center gap-2 text-sm font-medium text-surface-700 dark:text-surface-300">
          <BadgeCheck size={16} className="text-brand-600" />
          Live response from the protected <code className="text-xs">/me</code> endpoint
        </div>
        {error ? (
          <p className="text-sm text-red-600">{error}</p>
        ) : (
          <pre className="overflow-auto rounded-lg bg-surface-50 p-3 text-xs text-surface-700 dark:bg-surface-950 dark:text-surface-300">
            {me ? JSON.stringify(me, null, 2) : 'Loading…'}
          </pre>
        )}
      </div>
    </div>
  );
}
