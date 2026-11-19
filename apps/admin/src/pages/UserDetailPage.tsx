import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { api, UserResponse } from '../api';
import { ErrorNote, Spinner, StatusBadge, fmtDate, schoolCode } from '../ui';

/** One account across every school it belongs to (Users shows only the home school). */
export function UserDetailPage() {
  const { id = '' } = useParams();
  const [user, setUser] = useState<UserResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setUser(null);
    setError(null);
    api
      .get<{ user: UserResponse }>(`/admin/users/${id}`)
      .then((r) => setUser(r.user))
      .catch((e) => setError(e.message));
  }, [id]);

  if (error) return <ErrorNote message={error} />;
  if (!user) return <Spinner />;

  const memberships = user.memberships ?? [];
  const info: [string, string][] = [
    ['Email', user.email],
    ['Name', user.fullName ?? '—'],
    ['Email verified', user.emailVerified ? 'Yes' : 'No'],
    ['Two-factor (MFA)', user.mfaEnabled ? 'Enabled' : 'Off'],
    ['Teams account', user.teamsStatus ?? '—'],
    ['Created', fmtDate(user.createdAt)],
  ];

  return (
    <div>
      <Link to="/users" className="mb-4 inline-flex items-center gap-1 text-sm text-surface-500 hover:text-surface-800">
        <ArrowLeft size={16} /> Back to users
      </Link>
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <h1 className="break-all text-2xl font-bold text-surface-900">{user.fullName ?? user.email}</h1>
        <StatusBadge suspended={user.isSuspended} />
        {user.isSuperAdmin && (
          <span className="rounded bg-brand-50 px-1.5 py-0.5 text-[10px] font-bold uppercase text-brand-700">Owner</span>
        )}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="card">
          <h2 className="mb-3 font-semibold text-surface-900">Account</h2>
          <dl className="space-y-2 text-sm">
            {info.map(([k, v]) => (
              <div key={k} className="flex justify-between gap-4">
                <dt className="text-surface-500">{k}</dt>
                <dd className="break-all text-right font-medium text-surface-800">{v}</dd>
              </div>
            ))}
          </dl>
        </div>

        <div className="card">
          <h2 className="mb-3 font-semibold text-surface-900">
            Schools <span className="font-normal text-surface-400">({memberships.length})</span>
          </h2>
          {memberships.length === 0 ? (
            <p className="text-sm text-surface-500">This account is not a member of any school.</p>
          ) : (
            <ul className="divide-y divide-surface-100 text-sm">
              {memberships.map((m) => (
                <li key={m.tenantId} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <Link to={`/tenants/${m.tenantId}`} className="font-medium text-brand-700 hover:underline">
                      {m.tenantName}
                    </Link>
                    {m.isHome && (
                      <span className="ml-2 rounded bg-surface-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-surface-600">
                        Home
                      </span>
                    )}
                    <div className="font-mono text-xs text-surface-400">{schoolCode(m.tenantId)}</div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="text-surface-700">{m.role ?? 'No role'}</div>
                    <div className="text-xs text-surface-400">since {fmtDate(m.joinedAt)}</div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
