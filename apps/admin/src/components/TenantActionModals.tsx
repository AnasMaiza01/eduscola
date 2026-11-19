import { useState } from 'react';
import { api, SUBSCRIPTION_TIERS, TenantResponse } from '../api';
import { Modal } from '../ui';

/** The per-client actions, shared by the Clients list and the client detail page. */

export function SuspendModal({ tenant, onClose, onDone }: { tenant: TenantResponse; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title={`Suspend ${tenant.name}`} onClose={onClose}>
      <p className="mb-3 text-sm text-surface-600">
        Members will be unable to sign in until you reactivate the organization. Platform owners are unaffected.
      </p>
      <textarea className="field mb-3" rows={3} placeholder="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)} />
      {error && <div className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
      <div className="flex justify-end gap-2">
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
        <button
          className="btn-danger"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await api.post(`/admin/tenants/${tenant.id}/suspend`, { reason: reason.trim() || undefined });
              onDone();
            } catch (e) {
              setError((e as Error).message);
              setBusy(false);
            }
          }}
        >
          Suspend client
        </button>
      </div>
    </Modal>
  );
}

export function TierModal({ tenant, onClose, onDone }: { tenant: TenantResponse; onClose: () => void; onDone: () => void }) {
  const [tier, setTier] = useState(tenant.subscriptionTier);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title={`Change subscription — ${tenant.name}`} onClose={onClose}>
      <label className="mb-1 block text-sm font-medium text-surface-700">Subscription tier</label>
      <select className="field mb-4 capitalize" value={tier} onChange={(e) => setTier(e.target.value)}>
        {SUBSCRIPTION_TIERS.map((t) => (
          <option key={t} value={t}>
            {t}
          </option>
        ))}
      </select>
      {error && <div className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
      <div className="flex justify-end gap-2">
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
        <button
          className="btn-primary"
          disabled={busy || tier === tenant.subscriptionTier}
          onClick={async () => {
            setBusy(true);
            try {
              await api.put(`/admin/tenants/${tenant.id}/subscription`, { tier });
              onDone();
            } catch (e) {
              setError((e as Error).message);
              setBusy(false);
            }
          }}
        >
          Save
        </button>
      </div>
    </Modal>
  );
}

export function DeleteModal({ tenant, onClose, onDone }: { tenant: TenantResponse; onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title={`Delete ${tenant.name}`} onClose={onClose}>
      <p className="mb-3 text-sm text-surface-600">
        Are you sure you want to delete {tenant.name}? This action can be undone within 15 days. Members are locked
        out immediately.
      </p>
      {error && <div className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
      <div className="flex justify-end gap-2">
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
        <button
          className="btn-danger"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await api.del(`/admin/tenants/${tenant.id}`);
              onDone();
            } catch (e) {
              setError((e as Error).message);
              setBusy(false);
            }
          }}
        >
          Delete client
        </button>
      </div>
    </Modal>
  );
}

export function RestoreModal({ tenant, onClose, onDone }: { tenant: TenantResponse; onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title={`Restore ${tenant.name}`} onClose={onClose}>
      <p className="mb-3 text-sm text-surface-600">
        Are you sure you want to restore {tenant.name}? All data will be accessible again.
      </p>
      {error && <div className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
      <div className="flex justify-end gap-2">
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
        <button
          className="btn-primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await api.post(`/admin/tenants/${tenant.id}/restore`);
              onDone();
            } catch (e) {
              setError((e as Error).message);
              setBusy(false);
            }
          }}
        >
          Restore client
        </button>
      </div>
    </Modal>
  );
}
