import { useCallback, useEffect, useState } from 'react';
import { Loader2, Mail, Megaphone, UserPlus } from 'lucide-react';
import { CreateTenantResult, LeadResponse, LEAD_KINDS, LEAD_STATUSES, ListLeadsResult, getLead, listLeads, updateLead } from '../api';
import { ErrorNote, Modal, PageHeader, Spinner, fmtDate, schoolCode } from '../ui';
import { CreateTenantModal } from '../components/CreateTenantModal';

const PAGE = 25;

const STATUS_STYLE: Record<string, string> = {
  new: 'bg-brand-50 text-brand-700 ring-brand-200',
  contacted: 'bg-amber-50 text-amber-700 ring-amber-200',
  qualified: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  won: 'bg-emerald-500 text-white ring-emerald-500',
  lost: 'bg-surface-100 text-surface-500 ring-surface-200',
};

const KIND_META: Record<string, { icon: typeof Mail; className: string; label: string }> = {
  contact: { icon: Mail, className: 'bg-surface-100 text-surface-600', label: 'Contact' },
  demo: { icon: Megaphone, className: 'bg-brand-50 text-brand-700', label: 'Demo' },
};

/** Friendly labels for the demo-qualification answers (stable keys in the API). */
const DETAIL_LABELS: Record<string, string> = {
  orgType: 'Organization type',
  studentCount: 'Students',
  siteCount: 'Sites',
  currentSystem: 'Current system',
  modules: 'Modules',
  migrationNeeded: 'Migration needed',
  timeframe: 'Timeframe',
};

function titleCase(key: string): string {
  return key.replace(/[-_]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function KindIcon({ kind }: { kind: string }) {
  const meta = KIND_META[kind] ?? KIND_META.contact;
  const Icon = meta.icon;
  return (
    <span className={'grid h-8 w-8 shrink-0 place-items-center rounded-lg ' + meta.className} title={meta.label}>
      <Icon size={16} />
    </span>
  );
}

function StatusPill({ status }: { status: string }) {
  return (
    <span className={'rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ring-1 ring-inset ' + (STATUS_STYLE[status] ?? STATUS_STYLE.new)}>
      {status}
    </span>
  );
}

export function LeadsPage() {
  const [data, setData] = useState<ListLeadsResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [kind, setKind] = useState('');
  const [offset, setOffset] = useState(0);
  const [detailId, setDetailId] = useState<string | null>(null);

  const load = useCallback(() => {
    setData(null);
    setError(null);
    listLeads({ kind: kind || undefined, status: status || undefined, limit: PAGE, offset })
      .then(setData)
      .catch((e) => setError(e.message));
  }, [kind, status, offset]);

  useEffect(() => {
    load();
  }, [load]);

  const rows = data?.leads ?? [];

  return (
    <div>
      <PageHeader
        title="Leads"
        subtitle="The commercial pipeline from the marketing site's contact and demo forms."
      />

      {/* Clickable status filter. */}
      <div className="mb-5 flex flex-wrap gap-2">
        <FilterChip label="All" active={status === ''} onClick={() => { setOffset(0); setStatus(''); }} />
        {LEAD_STATUSES.map((s) => (
          <FilterChip key={s} label={s} active={status === s} onClick={() => { setOffset(0); setStatus(s); }} />
        ))}
      </div>

      <div className="mb-4 flex flex-wrap gap-3">
        <select className="field max-w-[11rem]" value={kind} onChange={(e) => { setOffset(0); setKind(e.target.value); }}>
          <option value="">All kinds</option>
          {LEAD_KINDS.map((k) => (
            <option key={k} value={k}>
              {k}
            </option>
          ))}
        </select>
      </div>

      {error && <ErrorNote message={error} />}
      {!data ? (
        <Spinner />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-surface-200 bg-white shadow-card">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[54rem] table-fixed text-sm">
              <thead className="bg-surface-50 text-left text-xs uppercase tracking-wide text-surface-500">
                <tr>
                  <th className="px-4 py-3">Prospect</th>
                  <th className="w-[12rem] px-4 py-3">Organization</th>
                  <th className="w-[6rem] px-4 py-3">Country</th>
                  <th className="px-4 py-3">Request</th>
                  <th className="w-[7.5rem] px-4 py-3">Status</th>
                  <th className="w-[7.5rem] px-4 py-3">Created</th>
                  <th className="w-[7.5rem] px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-100">
                {rows.map((l) => (
                  <tr
                    key={l.id}
                    className="cursor-pointer align-middle transition hover:bg-surface-50"
                    onClick={() => setDetailId(l.id)}
                  >
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <KindIcon kind={l.kind} />
                        <div className="min-w-0 flex-1">
                          <span className="block truncate font-medium text-surface-800">{l.name}</span>
                          <span className="block truncate text-xs text-surface-400">{l.email}</span>
                        </div>
                      </div>
                    </td>
                    <td className="truncate px-4 py-3 text-surface-600" title={l.organization ?? undefined}>
                      {l.organization ?? '—'}
                    </td>
                    <td className="px-4 py-3 text-surface-600">{l.country ?? '—'}</td>
                    <td className="truncate px-4 py-3 text-surface-600" title={l.message ?? undefined}>
                      {l.kind === 'demo'
                        ? Array.isArray(l.details.modules)
                          ? `${l.details.modules.length} modules · ${titleCase(String(l.details.timeframe ?? 'no timeframe'))}`
                          : 'Demo request'
                        : (l.message ?? '—')}
                    </td>
                    <td className="px-4 py-3"><StatusPill status={l.status} /></td>
                    <td className="whitespace-nowrap px-4 py-3 text-surface-500">{fmtDate(l.createdAt)}</td>
                    <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-end gap-2">
                        <button className="btn-secondary" title="View & manage" onClick={() => setDetailId(l.id)}>
                          Manage
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-12 text-center text-surface-500">
                      No leads match these filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-surface-200 px-4 py-3 text-sm text-surface-500">
            <span>
              {data.total} lead{data.total === 1 ? '' : 's'}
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

      {detailId && (
        <DetailModal id={detailId} onClose={() => setDetailId(null)} onChanged={() => { setDetailId(null); load(); }} />
      )}
    </div>
  );
}

function FilterChip({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className={
        'flex items-center gap-2 rounded-xl border px-3 py-2 text-sm transition ' +
        (active ? 'border-brand-500 bg-brand-50/60 text-brand-700 shadow-sm' : 'border-surface-200 bg-white text-surface-600 hover:bg-surface-50')
      }
    >
      <span className="font-medium capitalize">{label}</span>
    </button>
  );
}

function DetailModal({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const [lead, setLead] = useState<LeadResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [provisioning, setProvisioning] = useState(false);

  useEffect(() => {
    getLead(id)
      .then(({ lead: l }) => {
        setLead(l);
        setStatus(l.status);
        setNotes(l.notes ?? '');
      })
      .catch((e) => setError(e.message));
  }, [id]);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await updateLead(id, { status: status === lead?.status ? undefined : status, notes: notes.trim() || null });
      onChanged();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  /** Tenant provisioned from this lead → move the pipeline to `won`. Fired at
   *  success (while the password panel is still up), so it must not close
   *  anything; the CreateTenantModal's own "Done" does that. */
  async function onProvisioned(result: CreateTenantResult) {
    const newNotes = (notes.trim() ? notes.trim() + '\n' : '') + `Client provisioned: ${schoolCode(result.code)}`;
    try {
      await updateLead(id, { status: 'won', notes: newNotes });
    } catch {
      // cosmetic — a failed status update must not fail the provisioning UX
    }
    setStatus('won');
    setNotes(newNotes);
  }

  const utmKeys = lead ? Object.entries(lead.utm).filter(([, v]) => v) : [];

  return (
    <Modal title={lead ? `${lead.kind === 'demo' ? 'Demo request' : 'Contact'} — ${lead.name}` : 'Lead'} onClose={onClose} wide>
      {error && <ErrorNote message={error} />}
      {!lead ? (
        <Spinner />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <KindIcon kind={lead.kind} />
            <span className="font-semibold text-surface-900">{lead.email}</span>
            <StatusPill status={lead.status} />
            <span className="text-surface-400">· {fmtDate(lead.createdAt)}</span>
          </div>

          <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-3">
            <Field k="Name" v={lead.name} />
            <Field k="Email" v={lead.email} />
            <Field k="Phone" v={lead.phone ?? '—'} />
            <Field k="Organization" v={lead.organization ?? '—'} />
            <Field k="Role" v={lead.jobTitle ?? '—'} />
            <Field k="Country" v={lead.country ?? '—'} />
          </dl>

          {lead.kind === 'demo' && (
            <div className="rounded-xl border border-surface-200 p-4">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-surface-500">Demo qualification</h3>
              <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-3">
                {Object.entries(DETAIL_LABELS).map(([key, label]) => {
                  const v = lead.details[key];
                  if (v === undefined || v === null) return null;
                  let shown: string;
                  if (Array.isArray(v)) shown = v.map((m) => titleCase(String(m))).join(', ');
                  else if (typeof v === 'boolean') shown = v ? 'Yes' : 'No';
                  else shown = String(v);
                  return <Field key={key} k={label} v={shown} />;
                })}
              </dl>
            </div>
          )}

          {lead.message && (
            <div className="whitespace-pre-wrap rounded-xl bg-surface-50 px-4 py-3 text-sm text-surface-800">{lead.message}</div>
          )}

          <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-3">
            <Field k="Submitted from" v={lead.pageUrl ?? '—'} />
            <Field k="Consent" v={lead.consentAt ? fmtDate(lead.consentAt) : 'not given'} />
            <Field k="Source" v={utmKeys.length ? utmKeys.map(([k, v]) => `${k}=${v}`).join(' · ') : 'direct'} />
          </dl>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand-200 bg-brand-50/50 p-4">
            <div className="text-sm text-surface-700">
              <p className="font-semibold text-surface-900">Convert this prospect into a client</p>
              <p className="text-surface-500">
                Provision the organisation now — the form is pre-filled from this lead and the temporary password is returned once.
              </p>
            </div>
            <button className="btn-primary" onClick={() => setProvisioning(true)} disabled={busy}>
              <UserPlus size={15} /> Provision client…
            </button>
          </div>

          <div className="rounded-xl border border-surface-200 p-4">
            <label className="mb-3 block text-sm sm:max-w-xs">
              <span className="mb-1 block font-medium text-surface-700">Status</span>
              <select className="field capitalize" value={status} onChange={(e) => setStatus(e.target.value)}>
                {LEAD_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              <span className="mb-1 block font-medium text-surface-700">Notes</span>
              <textarea className="field" rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional note for the team…" />
            </label>
            <div className="mt-3 flex justify-end gap-2">
              <button className="btn-secondary" onClick={onClose}>
                Cancel
              </button>
              <button
                className="btn-primary"
                disabled={busy || (status === lead.status && notes === (lead.notes ?? ''))}
                onClick={save}
              >
                {busy ? <Loader2 size={15} className="animate-spin" /> : null} Save
              </button>
            </div>
          </div>
        </div>
      )}
      {provisioning && lead && (
        <CreateTenantModal
          initial={{
            tenantName: lead.organization ?? lead.name,
            email: lead.email,
            userFullName: lead.name,
            phone: lead.phone ?? undefined,
            country: lead.country ?? undefined,
            contactPerson: lead.name,
          }}
          onClose={() => setProvisioning(false)}
          onCreated={onProvisioned}
        />
      )}
    </Modal>
  );
}

function Field({ k, v }: { k: string; v: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs uppercase tracking-wide text-surface-400">{k}</dt>
      <dd className="truncate font-medium text-surface-800" title={v}>
        {v}
      </dd>
    </div>
  );
}
