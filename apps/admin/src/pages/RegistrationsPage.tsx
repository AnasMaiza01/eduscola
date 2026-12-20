import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { RotateCcw, X } from 'lucide-react';
import {
  REGISTRATION_STATUSES,
  RegistrationAdminRow,
  cancelRegistration,
  listRegistrations,
  retryRegistration,
} from '../api';
import { ConfirmModal, ErrorNote, PageHeader, Spinner, TierBadge, fmtDate, schoolCode } from '../ui';

const STATUS_STYLE: Record<string, string> = {
  pending_email: 'bg-surface-100 text-surface-600 ring-surface-200',
  email_verified: 'bg-sky-50 text-sky-700 ring-sky-200',
  checkout_open: 'bg-sky-50 text-sky-700 ring-sky-200',
  paid: 'bg-amber-50 text-amber-700 ring-amber-200',
  provisioning: 'bg-amber-50 text-amber-700 ring-amber-200',
  completed: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  failed: 'bg-red-50 text-red-700 ring-red-200',
  flagged: 'bg-red-50 text-red-700 ring-red-200',
  expired: 'bg-surface-100 text-surface-500 ring-surface-200',
  canceled: 'bg-surface-100 text-surface-500 ring-surface-200',
};

const LABEL: Record<string, string> = {
  pending_email: 'Email to confirm',
  email_verified: 'Email confirmed',
  checkout_open: 'In Checkout',
  paid: 'Paid',
  provisioning: 'Provisioning',
  completed: 'Completed',
  failed: 'Failed',
  flagged: 'Needs review',
  expired: 'Expired',
  canceled: 'Canceled',
};

/** Statuses an operator is most likely to open this page for. */
const ATTENTION = ['failed', 'flagged'];

function StatusPill({ status }: { status: string }) {
  return (
    <span className={'whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ' + (STATUS_STYLE[status] ?? STATUS_STYLE.pending_email)}>
      {LABEL[status] ?? status}
    </span>
  );
}

/**
 * Paid self-service registrations.
 *
 * Nothing here approves a registration: a paid one provisions its school by
 * itself. This page shows the pipeline (who is waiting on email or payment,
 * what is being created) and is where a person steps in for the exceptions —
 * a provisioning that failed past its automatic retries, or one flagged for
 * review (code taken by another school, an extra payment to refund in Stripe).
 * Retrying never charges again: it reuses the recorded Stripe subscription.
 */
export function RegistrationsPage() {
  const [rows, setRows] = useState<RegistrationAdminRow[] | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [action, setAction] = useState<{ row: RegistrationAdminRow; kind: 'retry' | 'cancel' } | null>(null);

  const load = useCallback(() => {
    setRows(null);
    setError(null);
    listRegistrations({ status: status || undefined, limit: 200 })
      .then((res) => {
        setRows(res.registrations);
        setCounts(res.counts);
      })
      .catch((e: Error) => setError(e.message));
  }, [status]);

  useEffect(() => {
    load();
  }, [load]);

  const total = Object.values(counts).reduce((a, b) => a + b, 0);

  return (
    <div>
      <PageHeader
        title="Registrations"
        subtitle="Online signups. Paid registrations create their school automatically; act only on failures and items that need review."
        actions={
          <button className="btn-secondary" onClick={load}>
            Refresh
          </button>
        }
      />

      <div className="mb-5 flex flex-wrap gap-2">
        <FilterChip label={`All (${total})`} active={status === ''} onClick={() => setStatus('')} />
        {REGISTRATION_STATUSES.map((s) => (
          <FilterChip
            key={s}
            label={`${LABEL[s]} (${counts[s] ?? 0})`}
            active={status === s}
            attention={ATTENTION.includes(s) && (counts[s] ?? 0) > 0}
            onClick={() => setStatus(s)}
          />
        ))}
      </div>

      {error && <ErrorNote message={error} />}
      {!rows ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <div className="rounded-2xl border border-surface-200 bg-white p-10 text-center text-sm text-surface-500 shadow-card">
          No registrations here.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-surface-200 bg-white shadow-card">
          <table className="min-w-full text-sm">
            <thead className="bg-surface-50 text-left text-xs font-semibold uppercase tracking-wide text-surface-500">
              <tr>
                <th className="px-4 py-3">Institution</th>
                <th className="px-4 py-3">Administrator</th>
                <th className="px-4 py-3">Plan</th>
                <th className="px-4 py-3">Payment</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Created</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-100">
              {rows.map((r) => (
                <tr key={r.id} className="align-top">
                  <td className="px-4 py-3">
                    <div className="font-medium text-surface-900">{r.tenantName}</div>
                    <div className="font-mono text-xs text-surface-500">
                      {r.tenantId ? <Link to={`/tenants/${r.tenantId}`} className="text-brand-600 hover:underline">{schoolCode(r.tenantCode)}</Link> : schoolCode(r.tenantCode)}
                      {r.country ? ` · ${r.country}` : ''}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="text-surface-800">{r.adminEmail}</div>
                    {r.contactEmail !== r.adminEmail && <div className="text-xs text-surface-500">{r.contactEmail}</div>}
                  </td>
                  <td className="px-4 py-3">
                    <TierBadge tier={r.tier} /> <span className="text-xs text-surface-500">{r.interval === 'year' ? 'annual' : 'monthly'}</span>
                  </td>
                  <td className="px-4 py-3 text-xs text-surface-600">
                    <div>{r.paidAt ? `Paid ${fmtDate(r.paidAt)}` : r.paymentStatus ?? '—'}</div>
                    {r.stripeSubscriptionId && <div className="font-mono text-surface-400">{r.stripeSubscriptionId}</div>}
                  </td>
                  <td className="px-4 py-3">
                    <StatusPill status={r.status} />
                    {r.attempts > 0 && <div className="mt-1 text-xs text-surface-500">{r.attempts} attempt{r.attempts === 1 ? '' : 's'}</div>}
                    {(r.lastError || r.flagReason) && (
                      <div className="mt-1 max-w-xs text-xs text-red-700">{r.flagReason ?? r.lastError}</div>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-xs text-surface-500">{fmtDate(r.createdAt)}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right">
                    {['paid', 'failed', 'flagged', 'provisioning'].includes(r.status) && r.stripeSubscriptionId && (
                      <button className="btn-secondary inline-flex items-center gap-1" onClick={() => setAction({ row: r, kind: 'retry' })}>
                        <RotateCcw className="h-3.5 w-3.5" /> Retry
                      </button>
                    )}
                    {['pending_email', 'email_verified', 'checkout_open'].includes(r.status) && (
                      <button className="btn-secondary ml-2 inline-flex items-center gap-1" onClick={() => setAction({ row: r, kind: 'cancel' })}>
                        <X className="h-3.5 w-3.5" /> Cancel
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {action && (
        <ConfirmModal
          title={action.kind === 'retry' ? 'Retry provisioning' : 'Cancel registration'}
          message={
            action.kind === 'retry'
              ? `Run provisioning again for ${action.row.tenantName}. It reuses the payment already recorded in Stripe; nothing is charged again.`
              : `Cancel the unpaid registration of ${action.row.tenantName}. Its open Checkout is closed and the code ${schoolCode(action.row.tenantCode)} is released.`
          }
          confirmLabel={action.kind === 'retry' ? 'Retry' : 'Cancel registration'}
          danger={action.kind === 'cancel'}
          onConfirm={async () => {
            if (action.kind === 'retry') await retryRegistration(action.row.id);
            else await cancelRegistration(action.row.id);
            setAction(null);
            load();
          }}
          onClose={() => setAction(null)}
        />
      )}
    </div>
  );
}

function FilterChip({ label, active, attention, onClick }: { label: string; active: boolean; attention?: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className={
        'flex items-center gap-2 rounded-xl border px-3 py-2 text-sm transition ' +
        (active
          ? 'border-brand-500 bg-brand-50/60 text-brand-700 shadow-sm'
          : attention
            ? 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'
            : 'border-surface-200 bg-white text-surface-600 hover:bg-surface-50')
      }
    >
      {label}
    </button>
  );
}
