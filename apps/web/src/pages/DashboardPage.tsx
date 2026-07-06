import { useEffect, useState } from 'react';
import { BadgeCheck, Building2, User } from 'lucide-react';
import { apiMe, MeResponse } from '../api';
import { useAuth } from '../auth';

/**
 * The dashboard: a welcome message plus proof that the protected /me endpoint
 * works — we fetch it live and show the user + tenant the SERVER reports.
 */
export function DashboardPage() {
  const { user } = useAuth();
  const [me, setMe] = useState<MeResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiMe().then(setMe).catch((e) => setError((e as Error).message));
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
            <p className="font-semibold">{me?.userId ?? user?.userId ?? '…'}</p>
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
