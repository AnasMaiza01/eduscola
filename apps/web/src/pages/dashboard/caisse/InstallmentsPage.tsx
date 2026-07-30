import { useEffect, useState, FormEvent } from 'react';
import { Plus, Loader2, Calendar, CheckCircle2, AlertTriangle, Trash2, Wallet } from 'lucide-react';
import {
  apiListPlans, apiCreatePlan, apiDeletePlan, apiMarkInstallmentPaid,
  PlanItem, InstallmentItem,
} from '../../../api';
import { useSubscription } from '../../../subscription';
import { useToast } from '../../../toast';

function money(n: number): string { return `${n.toFixed(2)} DT`; }

const today = () => new Date().toISOString().slice(0, 10);

function Overlay({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/40 p-4" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      {children}
    </div>
  );
}

export function InstallmentsPage() {
  const mayWrite = useSubscription().canWrite('cash');
  const toast = useToast();
  const [plans, setPlans] = useState<PlanItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [deleting, setDeleting] = useState<PlanItem | null>(null);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      const p = await apiListPlans();
      setPlans(p);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { reload(); }, []);

  async function handleMarkPaid(installment: InstallmentItem) {
    try {
      await apiMarkInstallmentPaid(installment.id);
      toast('Installment marked as paid');
      reload();
    } catch (e) { toast((e as Error).message, 'error'); }
  }

  async function handleDeletePlan(plan: PlanItem) {
    try {
      await apiDeletePlan(plan.id);
      toast('Plan deleted');
      setDeleting(null);
      reload();
    } catch (e) { toast((e as Error).message, 'error'); }
  }

  const overdueInstallments = plans.flatMap((p) =>
    p.installments.filter((i) => !i.paidAt && i.dueDate < today()),
  );

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold tracking-tight">Installment Plans</h1>
        {mayWrite && (
          <button className="btn-primary" onClick={() => setShowCreate(true)}>
            <Plus size={16} className="mr-1.5" /> New Plan
          </button>
        )}
      </div>

      {overdueInstallments.length > 0 && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-4 dark:border-red-800 dark:bg-red-900/20">
          <div className="flex items-center gap-2 text-red-700 dark:text-red-300">
            <AlertTriangle size={18} />
            <span className="font-semibold">{overdueInstallments.length} overdue installment{overdueInstallments.length > 1 ? 's' : ''}</span>
          </div>
          <ul className="mt-2 space-y-1 text-sm text-red-600 dark:text-red-400">
            {overdueInstallments.slice(0, 5).map((i) => (
              <li key={i.id}>{money(i.amount)} — due {i.dueDate}</li>
            ))}
            {overdueInstallments.length > 5 && <li className="text-surface-500">…and {overdueInstallments.length - 5} more</li>}
          </ul>
        </div>
      )}

      {error && <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-12 text-surface-500">
          <Loader2 size={18} className="animate-spin" /> Loading…
        </div>
      ) : plans.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-12 text-center text-surface-400">
          <Wallet size={32} strokeWidth={1.5} />
          <p className="text-sm font-medium">No installment plans created.</p>
        </div>
      ) : (
        <div className="space-y-6">
          {plans.map((plan) => {
            const paidCount = plan.installments.filter((i) => i.paidAt).length;
            const totalPaid = plan.installments.filter((i) => i.paidAt).reduce((s, i) => s + i.amount, 0);
            const progress = plan.totalAmount > 0 ? Math.round((totalPaid / plan.totalAmount) * 100) : 0;
            return (
              <div key={plan.id} className="card">
                <div className="flex items-start justify-between">
                  <div>
                    <h3 className="text-lg font-semibold">{plan.label}</h3>
                    <p className="text-sm text-surface-500">
                      {money(plan.totalAmount)} · {plan.installmentCount} installment{plan.installmentCount > 1 ? 's' : ''} · {paidCount} paid · {plan.installments.length - paidCount} remaining
                    </p>
                    {plan.description && <p className="mt-1 text-xs text-surface-400">{plan.description}</p>}
                  </div>
                  {mayWrite && (
                    <button className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50" title="Delete plan" onClick={() => setDeleting(plan)}>
                      <Trash2 size={16} />
                    </button>
                  )}
                </div>

                <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-surface-200 dark:bg-surface-700">
                  <div className="h-full rounded-full bg-brand-600 transition-all" style={{ width: `${Math.min(progress, 100)}%` }} />
                </div>
                <p className="mt-1 text-xs text-surface-400">{progress}% paid</p>

                <div className="mt-4 space-y-2">
                  {plan.installments.map((inst) => {
                    const overdue = !inst.paidAt && inst.dueDate < today();
                    return (
                      <div key={inst.id} className={`flex items-center justify-between rounded-lg border px-4 py-2.5 text-sm ${inst.paidAt ? 'border-green-200 bg-green-50 dark:border-green-800 dark:bg-green-900/20' : overdue ? 'border-red-200 bg-red-50 dark:border-red-800 dark:bg-red-900/20' : 'border-surface-200 dark:border-surface-700'}`}>
                        <div className="flex items-center gap-3">
                          {inst.paidAt ? (
                            <CheckCircle2 size={18} className="text-green-600" />
                          ) : overdue ? (
                            <AlertTriangle size={18} className="text-red-600" />
                          ) : (
                            <Calendar size={18} className="text-surface-400" />
                          )}
                          <div>
                            <p className="font-medium">{money(inst.amount)}</p>
                            <p className="text-xs text-surface-400">Due: {inst.dueDate}{inst.paidAt ? ` · Paid: ${inst.paidAt.slice(0, 10)}` : ''}</p>
                            {inst.notes && <p className="text-xs text-surface-400">{inst.notes}</p>}
                          </div>
                        </div>
                        {!inst.paidAt && mayWrite && (
                          <button className="inline-flex items-center gap-1 rounded-lg bg-green-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-green-700" onClick={() => handleMarkPaid(inst)}>
                            <CheckCircle2 size={14} /> Mark Paid
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {showCreate && (
        <CreatePlanModal
          onClose={() => setShowCreate(false)}
          onSaved={() => { setShowCreate(false); reload(); }}
          toast={toast}
        />
      )}

      {deleting && (
        <Overlay onClose={() => setDeleting(null)}>
          <div className="w-full max-w-sm rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
            <h2 className="text-lg font-semibold">Delete plan?</h2>
            <p className="mt-2 text-sm text-surface-500">"{deleting.label}" and all its installments will be permanently removed.</p>
            <div className="mt-4 flex justify-end gap-2">
              <button className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100" onClick={() => setDeleting(null)}>Cancel</button>
              <button className="inline-flex items-center rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700" onClick={() => handleDeletePlan(deleting)}>Delete</button>
            </div>
          </div>
        </Overlay>
      )}
    </div>
  );
}

function CreatePlanModal({
  onClose, onSaved, toast,
}: {
  onClose: () => void;
  onSaved: () => void;
  toast: (msg: string, kind?: 'success' | 'error') => void;
}) {
  const [label, setLabel] = useState('');
  const [totalAmount, setTotalAmount] = useState('');
  const [installmentCount, setInstallmentCount] = useState('3');
  const [startDate, setStartDate] = useState(today());
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const ta = parseFloat(totalAmount);
    const ic = parseInt(installmentCount, 10);
    if (!label.trim() || !ta || ta <= 0 || !ic || ic < 1) {
      setErr('Label, a positive total amount, and installment count >= 1 are required.');
      return;
    }
    setSaving(true);
    setErr(null);
    try {
      await apiCreatePlan({
        label: label.trim(),
        totalAmount: ta,
        installmentCount: ic,
        startDate,
        description: description.trim() || undefined,
      });
      toast('Installment plan created');
      onSaved();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Overlay onClose={onClose}>
      <form onSubmit={onSubmit} className="w-full max-w-lg space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <h2 className="text-lg font-semibold">New Installment Plan</h2>
        {err && <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{err}</div>}
        <div>
          <label className="mb-1.5 block text-sm font-medium">Label</label>
          <input className="field w-full" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Annual tuition" autoFocus />
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="mb-1.5 block text-sm font-medium">Total Amount (DT)</label>
            <input className="field w-full" type="number" step="0.01" min="0.01" value={totalAmount} onChange={(e) => setTotalAmount(e.target.value)} placeholder="0.00" />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium">Installments</label>
            <input className="field w-full" type="number" min="1" max="60" value={installmentCount} onChange={(e) => setInstallmentCount(e.target.value)} />
          </div>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium">Start Date</label>
          <input className="field w-full" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium">Description</label>
          <textarea className="field w-full" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Optional notes…" />
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving && <Loader2 size={16} className="mr-1.5 animate-spin" />}
            {saving ? 'Creating…' : 'Create Plan'}
          </button>
        </div>
      </form>
    </Overlay>
  );
}
