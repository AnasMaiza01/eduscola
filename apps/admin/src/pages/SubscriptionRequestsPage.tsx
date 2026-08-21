import { useCallback, useEffect, useState } from 'react';
import { ArrowRight, Check, X } from 'lucide-react';
import {
  ListSubscriptionRequestsResult,
  SUBSCRIPTION_REQUEST_STATUSES,
  SubscriptionRequestResponse,
  listSubscriptionRequests,
  reviewSubscriptionRequest,
} from '../api';
import { ErrorNote, Modal, PageHeader, Spinner, TierBadge, fmtDate } from '../ui';

const PAGE = 25;

const STATUS_STYLE: Record<string, string> = {
  pending: 'bg-amber-50 text-amber-700 ring-amber-200',
  approved: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  rejected: 'bg-red-50 text-red-700 ring-red-200',
  cancelled: 'bg-surface-100 text-surface-500 ring-surface-200',
};

function StatusPill({ status }: { status: string }) {
  return (
    <span className={'rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ring-1 ring-inset ' + (STATUS_STYLE[status] ?? STATUS_STYLE.pending)}>
      {status}
    </span>
  );
}

/**
 * The plan-change queue.
 *
 * Schools create themselves — that never reaches this console. What DOES reach
 * it is a school asking to move tiers, because that is the commercial decision.
 * Approving here is what actually applies the plan; there is no separate step
 * to remember, and forgetting one would leave a school paying for a tier it
 * cannot use.
 *
 * The default view is the pending queue rather than everything, because the
 * archive grows without bound and is never what an owner opens this for.
 */
export function SubscriptionRequestsPage() {
  const [data, setData] = useState<ListSubscriptionRequestsResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('pending');
  const [offset, setOffset] = useState(0);
  const [reviewing, setReviewing] = useState<{ request: SubscriptionRequestResponse; action: 'approve' | 'reject' } | null>(null);

  const load = useCallback(() => {
    setData(null);
    setError(null);
    listSubscriptionRequests({ status: status || undefined, limit: PAGE, offset })
      .then(setData)
      .catch((e) => setError(e.message));
  }, [status, offset]);

  useEffect(() => {
    load();
  }, [load]);

  const rows = data?.requests ?? [];

  return (
    <div>
      <PageHeader
        title="Plan Requests"
        subtitle="Organizations asking to change their subscription. Approving applies the plan immediately."
      />

      <div className="mb-5 flex flex-wrap gap-2">
        <FilterChip label="All" active={status === ''} onClick={() => { setOffset(0); setStatus(''); }} />
        {SUBSCRIPTION_REQUEST_STATUSES.map((s) => (
          <FilterChip key={s} label={s} active={status === s} onClick={() => { setOffset(0); setStatus(s); }} />
        ))}
      </div>

      {error && <ErrorNote message={error} />}
      {!data ? (
        <Spinner />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-surface-200 bg-white shadow-card">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[56rem] table-fixed text-sm">
              <thead className="bg-surface-50 text-left text-xs uppercase tracking-wide text-surface-500">
                <tr>
                  <th className="px-4 py-3">Organization</th>
                  <th className="w-[14rem] px-4 py-3">Change</th>
                  <th className="px-4 py-3">Message</th>
                  <th className="w-[7.5rem] px-4 py-3">Status</th>
                  <th className="w-[7.5rem] px-4 py-3">Asked</th>
                  <th className="w-[10rem] px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-100">
                {rows.map((r) => (
                  <tr key={r.id} className="align-middle transition hover:bg-surface-50">
                    <td className="px-4 py-3">
                      <span className="block truncate font-medium text-surface-800">{r.tenantName ?? r.tenantId}</span>
                      <span className="block truncate text-xs text-surface-400">{r.requestedByEmail ?? r.tenantId}</span>
                    </td>
                    <td className="px-4 py-3">
                      <span className="flex items-center gap-2">
                        <TierBadge tier={r.currentTier} />
                        <ArrowRight size={14} className="text-surface-400" />
                        <TierBadge tier={r.requestedTier} />
                      </span>
                    </td>
                    <td className="truncate px-4 py-3 text-surface-600" title={r.message ?? undefined}>
                      {r.message ?? '—'}
                    </td>
                    <td className="px-4 py-3"><StatusPill status={r.status} /></td>
                    <td className="whitespace-nowrap px-4 py-3 text-surface-500">{fmtDate(r.requestedAt)}</td>
                    <td className="px-4 py-3">
                      {/* Only a pending request can be answered — core refuses
                          anything else, so offering the buttons would be a lie. */}
                      {r.status === 'pending' ? (
                        <div className="flex items-center justify-end gap-2">
                          <button className="btn-primary" onClick={() => setReviewing({ request: r, action: 'approve' })}>
                            <Check size={14} /> Approve
                          </button>
                          <button className="btn-secondary" onClick={() => setReviewing({ request: r, action: 'reject' })}>
                            <X size={14} /> Reject
                          </button>
                        </div>
                      ) : (
                        <p className="truncate text-right text-xs text-surface-400" title={r.reviewNote ?? undefined}>
                          {r.reviewedByEmail ? `by ${r.reviewedByEmail}` : '—'}
                        </p>
                      )}
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-12 text-center text-surface-500">
                      No plan requests match these filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-surface-200 px-4 py-3 text-sm text-surface-500">
            <span>
              {data.total} request{data.total === 1 ? '' : 's'}
              {data.total > 0 ? ` · showing ${offset + 1}–${Math.min(offset + PAGE, data.total)}` : ''}
            </span>
            <div className="flex gap-2">
              <button className="btn-secondary" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>
                Previous
              </button>
              <button className="btn-secondary" disabled={offset + PAGE >= data.total} onClick={() => setOffset(offset + PAGE)}>
                Next
              </button>
            </div>
          </div>
        </div>
      )}

      {reviewing && (
        <ReviewModal
          request={reviewing.request}
          action={reviewing.action}
          onClose={() => setReviewing(null)}
          onDone={() => {
            setReviewing(null);
            load();
          }}
        />
      )}
    </div>
  );
}

function FilterChip({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className={
        'flex items-center gap-2 rounded-xl border px-3 py-2 text-sm capitalize transition ' +
        (active ? 'border-brand-500 bg-brand-50/60 text-brand-700 shadow-sm' : 'border-surface-200 bg-white text-surface-600 hover:bg-surface-50')
      }
    >
      {label}
    </button>
  );
}

function ReviewModal({
  request,
  action,
  onClose,
  onDone,
}: {
  request: SubscriptionRequestResponse;
  action: 'approve' | 'reject';
  onClose: () => void;
  onDone: () => void;
}) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await reviewSubscriptionRequest(request.id, { action, note: note.trim() || undefined });
      onDone();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal title={action === 'approve' ? 'Approve plan change' : 'Reject plan change'} onClose={onClose}>
      <p className="text-sm text-surface-600">
        <strong className="text-surface-900">{request.tenantName ?? request.tenantId}</strong>{' '}
        {action === 'approve' ? 'will move from' : 'asked to move from'}{' '}
        <strong className="capitalize">{request.currentTier}</strong> to{' '}
        <strong className="capitalize">{request.requestedTier}</strong>.
      </p>
      {/* The tier the school held when it ASKED is a snapshot; if it has moved
          since, saying so beats silently applying a change nobody expects. */}
      {action === 'approve' && (
        <p className="mt-2 text-xs text-surface-400">
          The plan is applied as soon as you approve, and the usage limits reset to that tier's.
        </p>
      )}
      <label className="mb-1.5 mt-4 block text-sm font-medium text-surface-700">
        Note to the organization <span className="font-normal text-surface-400">(optional)</span>
      </label>
      <textarea
        className="field"
        rows={3}
        maxLength={2000}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder={action === 'approve' ? 'Welcome aboard — invoicing follows separately.' : 'Let us discuss pricing before we switch you over.'}
      />
      {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
      <div className="mt-5 flex justify-end gap-2">
        <button className="btn-secondary" onClick={onClose} disabled={busy}>
          Cancel
        </button>
        <button className={action === 'approve' ? 'btn-primary' : 'btn-danger'} onClick={submit} disabled={busy}>
          {busy ? 'Working…' : action === 'approve' ? 'Approve & apply' : 'Reject'}
        </button>
      </div>
    </Modal>
  );
}
