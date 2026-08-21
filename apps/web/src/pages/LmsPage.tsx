import { useEffect, useState } from 'react';
import { CloudOff, GraduationCap, Loader2, RefreshCw, Trash2 } from 'lucide-react';
import {
  apiLmsConfig,
  apiLmsDeleteMapping,
  apiLmsMappings,
  apiLmsPending,
  apiLmsSync,
  apiLmsUpsertMapping,
  LmsMapping,
  LmsPendingUser,
} from '../api';
import { useAuth } from '../auth';
import { useI18n } from '../i18n';

/**
 * LMS / e-learning (/dashboard/lms) — for every user: the embedded Moodle when
 * MOODLE_URL is configured (or a friendly notice); for Admins additionally the
 * user-provisioning panel: pending local users, one-click sync to Moodle web
 * services, and the mapping table with sync state.
 */

const STATUS_CLS: Record<string, string> = {
  pending: 'bg-amber-100 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
  synced: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300',
  failed: 'bg-red-100 text-red-700 dark:bg-red-500/10 dark:text-red-300',
};

export function LmsPage() {
  const { t } = useI18n();
  const { user } = useAuth();
  const isAdmin = user?.role === 'Admin';
  const [config, setConfig] = useState<{ configured: boolean; url: string | null } | null>(null);

  useEffect(() => {
    apiLmsConfig().then(setConfig).catch(() => setConfig({ configured: false, url: null }));
  }, []);

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t('E-Learning')}</h1>
        <p className="text-sm text-surface-500">{t('Online courses via the connected e-learning platform.')}</p>
      </div>

      {config === null ? (
        <div className="grid h-32 place-items-center text-surface-400"><Loader2 size={20} className="animate-spin" /></div>
      ) : config.configured && config.url ? (
        <iframe
          src={config.url}
          title="E-Learning"
          className="h-[70vh] w-full rounded-xl border border-surface-200 bg-white dark:border-surface-800"
        />
      ) : (
        <div className="grid h-40 place-items-center rounded-xl border border-dashed border-surface-300 text-surface-400 dark:border-surface-700">
          <span className="flex flex-col items-center gap-2 text-sm">
            <CloudOff size={22} />
            {t('No e-learning platform connected yet — configure the LMS connection on the server.')}
          </span>
        </div>
      )}

      {isAdmin && <AdminSyncPanel configured={config?.configured ?? false} />}
    </div>
  );
}

function AdminSyncPanel({ configured }: { configured: boolean }) {
  const { t } = useI18n();
  const [pending, setPending] = useState<LmsPendingUser[]>([]);
  const [mappings, setMappings] = useState<LmsMapping[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  async function reload() {
    try {
      const [p, m] = await Promise.all([apiLmsPending(), apiLmsMappings()]);
      setPending(p);
      setMappings(m);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  useEffect(() => {
    reload();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function syncAll() {
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      const r = await apiLmsSync();
      setInfo(`${t('Synced')} ${r.synced}/${r.total}${r.failed.length ? ` — ${r.failed.length} ${t('failed')}` : ''}`);
      reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function prepare(u: LmsPendingUser) {
    try {
      await apiLmsUpsertMapping({ localEmail: u.email, role: u.kind });
      reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function remove(m: LmsMapping) {
    if (!window.confirm(`${t('Remove the e-learning mapping for')} ${m.localEmail}?`)) return;
    try {
      await apiLmsDeleteMapping(m.id);
      reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="flex flex-col gap-4 rounded-xl border border-surface-200 bg-white p-5 dark:border-surface-800 dark:bg-surface-900">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-bold"><GraduationCap size={18} /> {t('User provisioning')}</h2>
        <button
          onClick={syncAll}
          disabled={!configured || busy}
          title={configured ? t('Push pending users to the e-learning platform') : t('Configure the LMS connection first')}
          className="flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
        >
          {busy ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />} {t('Sync all')}
        </button>
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      {info && <p className="text-sm text-emerald-600">{info}</p>}

      <div className="grid gap-4 lg:grid-cols-2">
        <div>
          <p className="mb-2 text-sm font-semibold text-surface-500">{t('Not on the e-learning platform yet')} ({pending.length})</p>
          <div className="max-h-72 overflow-y-auto rounded-lg border border-surface-100 dark:border-surface-800">
            {pending.length === 0 ? (
              <p className="p-4 text-sm text-surface-400">{t('Every teacher and student is mapped.')}</p>
            ) : (
              <ul className="divide-y divide-surface-100 text-sm dark:divide-surface-800">
                {pending.map((u) => (
                  <li key={u.email} className="flex items-center justify-between px-3 py-2">
                    <span>
                      {u.name} <span className="text-xs text-surface-400">({u.kind} · {u.email})</span>
                    </span>
                    <button onClick={() => prepare(u)} className="text-xs font-medium text-brand-600 hover:underline">
                      {t('Prepare mapping')}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div>
          <p className="mb-2 text-sm font-semibold text-surface-500">{t('Mappings')} ({mappings.length})</p>
          <div className="max-h-72 overflow-y-auto rounded-lg border border-surface-100 dark:border-surface-800">
            {mappings.length === 0 ? (
              <p className="p-4 text-sm text-surface-400">{t('No mappings yet.')}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                    {mappings.map((m) => (
                      <tr key={m.id}>
                        <td className="px-3 py-2">
                          {m.localEmail}
                          {m.error && <p className="text-xs text-red-500">{m.error}</p>}
                        </td>
                        <td className="px-3 py-2 text-xs">{m.moodleUsername ?? '—'}</td>
                        <td className="px-3 py-2">
                          <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_CLS[m.syncStatus]}`}>{m.syncStatus}</span>
                        </td>
                        <td className="px-3 py-2 text-right">
                          <button onClick={() => remove(m)} className="rounded-lg p-1 text-surface-400 hover:text-red-600"><Trash2 size={13} /></button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
