import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Inbox, Loader2, RefreshCw } from 'lucide-react';
import {
  apiListStudentRequests, apiUpdateStudentRequest,
  StudentRequest, StudentRequestStatus, StudentRequestType,
  STUDENT_REQUEST_TYPES, STUDENT_REQUEST_STATUSES,
} from '../api';
import { useAuth } from '../auth';
import { msg, useI18n, type TranslationKey } from '../i18n';

/**
 * The Admin/Manager queue for student requests (document / change / other).
 * Students submit from the "Demandes" tab of their record; staff
 * triage the whole tenant here in one place. GET /students/requests is
 * @Roles('Admin', 'Manager') on the gateway, so a Teacher or Student reaching
 * this route would 403 on the fetch — the route is StaffOnly too.
 */
const STATUS_STYLES: Record<StudentRequestStatus, string> = {
  pending: 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
  approved: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
  rejected: 'bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300',
};

/** Interface labels of the request kinds and statuses; an unknown value shows as stored. */
const TYPE_LABEL: Record<string, TranslationKey> = {
  document: msg('Document'),
  change: msg('request::Change'),
  other: msg('Other'),
};
const STATUS_LABEL: Record<string, TranslationKey> = {
  pending: msg('Pending'),
  approved: msg('request::Approved'),
  rejected: msg('request::Rejected'),
};

const PAGE_SIZE = 20;

/** `embedded` drops the page heading + outer width when rendered as Scolarité's "Demandes" tab (same contract as ClassesPage / TeacherPaymentsPage). */
export function StudentRequestsPage({ embedded = false }: { embedded?: boolean } = {}) {
  const { t, plural, formatDateTime } = useI18n();
  const { user } = useAuth();
  const isStaff = user?.role === 'Admin' || user?.role === 'Manager';
  const navigate = useNavigate();
  const [requests, setRequests] = useState<StudentRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'' | StudentRequestStatus>('');
  const [typeFilter, setTypeFilter] = useState<'' | StudentRequestType>('');
  const [responses, setResponses] = useState<Record<string, string>>({});
  const [acting, setActing] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      const list = await apiListStudentRequests({
        ...(statusFilter ? { status: statusFilter } : {}),
        ...(typeFilter ? { type: typeFilter } : {}),
      });
      setRequests(list);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter, typeFilter]);

  async function respond(r: StudentRequest, status: 'approved' | 'rejected') {
    setActing(r.id);
    setError(null);
    try {
      await apiUpdateStudentRequest(r.id, { status, adminResponse: responses[r.id]?.trim() || null });
      setResponses((p) => ({ ...p, [r.id]: '' }));
      await reload();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setActing(null);
    }
  }

  const filtered = useMemo(() => requests, [requests]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pageItems = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <div className={embedded ? '' : 'mx-auto max-w-6xl'}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        {embedded ? (
          // Scolarité already carries the h1; a second one would read as two pages.
          <p className="text-sm text-surface-500">
            {t('Leave, document, change and other requests submitted by students — approve or reject with a written answer.')}
          </p>
        ) : (
          <div>
            <h1 className="text-xl font-bold tracking-tight">{t('Student requests')}</h1>
            <p className="mt-0.5 text-sm text-surface-500">
              {t('Leave, document, change and other requests submitted by students — approve or reject with a written answer.')}
            </p>
          </div>
        )}
        <button
          onClick={() => {
            setPage(1);
            reload();
          }}
          className="inline-flex items-center gap-2 rounded-lg border border-surface-300 bg-white px-3 py-2 text-sm font-medium text-surface-700 hover:bg-surface-50 dark:border-surface-700 dark:bg-surface-900 dark:text-surface-300 dark:hover:bg-surface-800"
        >
          <RefreshCw size={15} /> {t('Refresh')}
        </button>
      </div>

      <div className="mb-4 flex flex-wrap gap-2">
        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value as '' | StudentRequestStatus);
            setPage(1);
          }}
          className="rounded-lg border border-surface-300 bg-white px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-900"
        >
          <option value="">{t('All statuses')}</option>
          {STUDENT_REQUEST_STATUSES.map((s) => (
            <option key={s} value={s}>{STATUS_LABEL[s] ? t(STATUS_LABEL[s]) : s}</option>
          ))}
        </select>
        <select
          value={typeFilter}
          onChange={(e) => {
            setTypeFilter(e.target.value as '' | StudentRequestType);
            setPage(1);
          }}
          className="rounded-lg border border-surface-300 bg-white px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-900"
        >
          <option value="">{t('All types')}</option>
          {STUDENT_REQUEST_TYPES.map((k) => (
            <option key={k} value={k}>{TYPE_LABEL[k] ? t(TYPE_LABEL[k]) : k}</option>
          ))}
        </select>
      </div>

      {error && (
        <div className="mb-4 rounded-lg border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex justify-center py-16 text-surface-400"><Loader2 className="animate-spin" size={28} /></div>
      ) : pageItems.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-surface-300 py-16 text-surface-400 dark:border-surface-700">
          <Inbox size={32} />
          <p className="text-sm">{t('No requests match these filters.')}</p>
        </div>
      ) : (
        <div className="space-y-3">
          {pageItems.map((r) => (
            <div
              key={r.id}
              className="rounded-xl border border-surface-200 bg-white p-4 shadow-sm dark:border-surface-800 dark:bg-surface-900"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{TYPE_LABEL[r.type] ? t(TYPE_LABEL[r.type]) : r.type}</span>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_STYLES[r.status]}`}>{STATUS_LABEL[r.status] ? t(STATUS_LABEL[r.status]) : r.status}</span>
                    <span className="text-xs text-surface-400">{formatDateTime(r.createdAt)}</span>
                  </div>
                  {r.studentName && (
                    <button
                      onClick={() => navigate(`/dashboard/students/${r.studentId}`)}
                      className="mt-1 text-sm font-semibold text-brand-600 hover:underline dark:text-brand-400"
                    >
                      {r.studentName}
                    </button>
                  )}
                  {r.message && (
                    <p className="mt-2 whitespace-pre-wrap rounded-lg bg-surface-50 px-3 py-2 text-sm text-surface-700 dark:bg-surface-800 dark:text-surface-300">
                      {r.message}
                    </p>
                  )}
                  {r.adminResponse && (
                    <p className="mt-2 rounded-lg border border-brand-100 bg-brand-50 px-3 py-2 text-sm text-brand-800 dark:border-brand-500/20 dark:bg-brand-500/10 dark:text-brand-200">
                      <span className="font-semibold">{t('Response:')}</span> {r.adminResponse}
                    </p>
                  )}
                </div>
                {r.status === 'pending' && isStaff && (
                  <div className="flex shrink-0 flex-col gap-2 sm:w-72">
                    <input
                      value={responses[r.id] ?? ''}
                      onChange={(e) => setResponses((p) => ({ ...p, [r.id]: e.target.value }))}
                      placeholder={t('Your answer to the student (optional)')}
                      className="rounded-lg border border-surface-300 bg-white px-3 py-2 text-sm dark:border-surface-700 dark:bg-surface-900"
                    />
                    <div className="flex gap-2">
                      <button
                        disabled={acting === r.id}
                        onClick={() => respond(r, 'approved')}
                        className="flex-1 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        {acting === r.id ? <Loader2 size={14} className="animate-spin" /> : t('Approve')}
                      </button>
                      <button
                        disabled={acting === r.id}
                        onClick={() => respond(r, 'rejected')}
                        className="flex-1 rounded-lg bg-rose-600 px-3 py-2 text-sm font-medium text-white hover:bg-rose-700 disabled:opacity-50"
                      >
                        {t('Reject')}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ))}
          {pageCount > 1 && (
            <div className="flex items-center justify-between border-t border-surface-200 pt-4 dark:border-surface-800">
              <span className="text-sm text-surface-500">
                {plural(filtered.length, { one: 'Page {page} of {pages} — {count} request', other: 'Page {page} of {pages} — {count} requests' }, { page, pages: pageCount })}
              </span>
              <div className="flex gap-2">
                <button
                  disabled={page <= 1}
                  onClick={() => setPage(page - 1)}
                  className="rounded-lg border border-surface-300 px-3 py-1.5 text-sm text-surface-700 hover:bg-surface-50 disabled:opacity-40 dark:border-surface-700 dark:text-surface-300"
                >
                  {t('Previous')}
                </button>
                <button
                  disabled={page >= pageCount}
                  onClick={() => setPage(page + 1)}
                  className="rounded-lg border border-surface-300 px-3 py-1.5 text-sm text-surface-700 hover:bg-surface-50 disabled:opacity-40 dark:border-surface-700 dark:text-surface-300"
                >
                  {t('Next')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
