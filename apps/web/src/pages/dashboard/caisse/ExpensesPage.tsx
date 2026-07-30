import { useEffect, useState, FormEvent } from 'react';
import { Wallet, Plus, Loader2, Pencil, Trash2, CheckCircle2, XCircle } from 'lucide-react';
import {
  apiListExpenses, apiExpenseSummary, apiCreateExpense, apiUpdateExpense,
  apiApproveExpense, apiPayExpense, apiRejectExpense, apiDeleteExpense,
  ExpenseItem, ExpenseSummary, ExpenseCategory,
  EXPENSE_CATEGORIES, EXPENSE_STATUSES,
} from '../../../api';
import { useSubscription } from '../../../subscription';
import { useToast } from '../../../toast';

function money(n: number): string { return `${n.toFixed(2)} DT`; }

const STATUS_COLORS: Record<string, string> = {
  pending: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
  approved: 'bg-blue-50 text-blue-700 dark:bg-blue-500/10 dark:text-blue-300',
  paid: 'bg-green-50 text-green-700 dark:bg-green-500/10 dark:text-green-300',
  rejected: 'bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300',
};

function CategoryBadge({ cat }: { cat: string }) {
  const label = cat.charAt(0).toUpperCase() + cat.slice(1);
  return <span className="rounded bg-surface-100 px-2 py-0.5 text-xs text-surface-600 dark:bg-surface-800 dark:text-surface-300">{label}</span>;
}

function Overlay({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/40 p-4" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      {children}
    </div>
  );
}

export function ExpensesPage() {
  const mayWrite = useSubscription().canWrite('cash');
  const toast = useToast();
  const [expenses, setExpenses] = useState<ExpenseItem[]>([]);
  const [summary, setSummary] = useState<ExpenseSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [filterCategory, setFilterCategory] = useState('');
  const [filterStatus, setFilterStatus] = useState('');

  const [editing, setEditing] = useState<{ expense: ExpenseItem | null } | null>(null);
  const [deleting, setDeleting] = useState<ExpenseItem | null>(null);
  const [paying, setPaying] = useState<ExpenseItem | null>(null);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      const [list, sum] = await Promise.all([
        apiListExpenses({ category: filterCategory || undefined, status: filterStatus || undefined }),
        apiExpenseSummary(),
      ]);
      setExpenses(list);
      setSummary(sum);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { reload(); }, [filterCategory, filterStatus]);

  async function handleApprove(id: string) {
    try {
      await apiApproveExpense(id);
      toast('Expense approved');
      reload();
    } catch (e) { toast((e as Error).message, 'error'); }
  }

  async function handlePay(expense: ExpenseItem) {
    try {
      await apiPayExpense(expense.id, expense.paidBy ?? undefined);
      toast('Expense marked as paid');
      setPaying(null);
      reload();
    } catch (e) { toast((e as Error).message, 'error'); }
  }

  async function handleReject(id: string) {
    try {
      await apiRejectExpense(id);
      toast('Expense rejected');
      reload();
    } catch (e) { toast((e as Error).message, 'error'); }
  }

  async function handleDelete(id: string) {
    try {
      await apiDeleteExpense(id);
      toast('Expense deleted');
      setDeleting(null);
      reload();
    } catch (e) { toast((e as Error).message, 'error'); }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold tracking-tight">Expenses</h1>
        {mayWrite && (
          <button className="btn-primary" onClick={() => setEditing({ expense: null })}>
            <Plus size={16} className="mr-1.5" /> Add Expense
          </button>
        )}
      </div>

      {summary && (
        <div className="grid gap-4 sm:grid-cols-4">
          <div className="card">
            <p className="text-sm text-surface-500">Pending</p>
            <p className="mt-1 text-xl font-bold text-amber-600">{money(summary.totalPending)}</p>
            <p className="text-xs text-surface-400">{summary.pending} items</p>
          </div>
          <div className="card">
            <p className="text-sm text-surface-500">Approved</p>
            <p className="mt-1 text-xl font-bold text-blue-600">{money(summary.totalApproved)}</p>
            <p className="text-xs text-surface-400">{summary.approved} items</p>
          </div>
          <div className="card">
            <p className="text-sm text-surface-500">Paid</p>
            <p className="mt-1 text-xl font-bold text-green-600">{money(summary.totalPaid)}</p>
            <p className="text-xs text-surface-400">{summary.paid} items</p>
          </div>
          <div className="card">
            <p className="text-sm text-surface-500">Approved + Pending</p>
            <p className="mt-1 text-xl font-bold">{money(summary.totalPending + summary.totalApproved)}</p>
            <p className="text-xs text-surface-400">{summary.pending + summary.approved} items</p>
          </div>
        </div>
      )}

      <div className="card flex flex-wrap items-end gap-4">
        <div>
          <label className="mb-1 block text-xs font-medium text-surface-500">Category</label>
          <select className="field" value={filterCategory} onChange={(e) => setFilterCategory(e.target.value)}>
            <option value="">All categories</option>
            {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{c.charAt(0).toUpperCase() + c.slice(1)}</option>)}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-surface-500">Status</label>
          <select className="field" value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)}>
            <option value="">All statuses</option>
            {EXPENSE_STATUSES.map((s) => <option key={s} value={s}>{s.charAt(0).toUpperCase() + s.slice(1)}</option>)}
          </select>
        </div>
      </div>

      {error && <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

      <div className="card overflow-hidden p-0">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500">
            <Loader2 size={18} className="animate-spin" /> Loading…
          </div>
        ) : expenses.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center text-surface-400">
            <Wallet size={32} strokeWidth={1.5} />
            <p className="text-sm font-medium">No expenses recorded.</p>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 dark:border-surface-700">
                <th className="px-4 py-3 text-left font-medium text-surface-500">Description</th>
                <th className="px-4 py-3 text-left font-medium text-surface-500">Category</th>
                <th className="px-4 py-3 text-right font-medium text-surface-500">Amount</th>
                <th className="px-4 py-3 text-center font-medium text-surface-500">Status</th>
                <th className="px-4 py-3 text-right font-medium text-surface-500">Date</th>
                {mayWrite && <th className="px-4 py-3 text-right font-medium text-surface-500">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {expenses.map((e) => (
                <tr key={e.id} className="border-b border-surface-100 last:border-0 hover:bg-surface-50 dark:border-surface-800 dark:hover:bg-surface-900/50">
                  <td className="px-4 py-3">
                    <p className="font-medium">{e.description}</p>
                    {e.notes && <p className="mt-0.5 text-xs text-surface-400">{e.notes}</p>}
                  </td>
                  <td className="px-4 py-3"><CategoryBadge cat={e.category} /></td>
                  <td className="px-4 py-3 text-right font-semibold">{money(e.amount)}</td>
                  <td className="px-4 py-3 text-center">
                    <span className={`inline-block rounded-md px-2 py-0.5 text-xs font-semibold ${STATUS_COLORS[e.status]}`}>
                      {e.status}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-right text-surface-500">{e.createdAt?.slice(0, 10)}</td>
                  {mayWrite && (
                    <td className="px-4 py-3 text-right">
                      <div className="flex items-center justify-end gap-1">
                        {e.status === 'pending' && (
                          <>
                            <button className="grid h-8 w-8 place-items-center rounded-lg text-blue-600 hover:bg-blue-50" title="Approve" onClick={() => handleApprove(e.id)}>
                              <CheckCircle2 size={16} />
                            </button>
                            <button className="grid h-8 w-8 place-items-center rounded-lg text-red-600 hover:bg-red-50" title="Reject" onClick={() => handleReject(e.id)}>
                              <XCircle size={16} />
                            </button>
                          </>
                        )}
                        {e.status === 'approved' && (
                          <button className="grid h-8 w-8 place-items-center rounded-lg text-green-600 hover:bg-green-50" title="Mark Paid" onClick={() => setPaying(e)}>
                            <Wallet size={16} />
                          </button>
                        )}
                        <button className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100" title="Edit" onClick={() => setEditing({ expense: e })}>
                          <Pencil size={16} />
                        </button>
                        <button className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50" title="Delete" onClick={() => setDeleting(e)}>
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {editing && (
        <ExpenseModal
          expense={editing.expense}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); reload(); }}
          toast={toast}
        />
      )}

      {deleting && (
        <Overlay onClose={() => setDeleting(null)}>
          <div className="w-full max-w-sm rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
            <h2 className="text-lg font-semibold">Delete expense?</h2>
            <p className="mt-2 text-sm text-surface-500">"{deleting.description}" will be permanently removed.</p>
            <div className="mt-4 flex justify-end gap-2">
              <button className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100" onClick={() => setDeleting(null)}>Cancel</button>
              <button className="inline-flex items-center rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700" onClick={() => handleDelete(deleting.id)}>Delete</button>
            </div>
          </div>
        </Overlay>
      )}

      {paying && (
        <Overlay onClose={() => setPaying(null)}>
          <div className="w-full max-w-sm rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
            <h2 className="text-lg font-semibold">Mark as paid?</h2>
            <p className="mt-2 text-sm text-surface-500">"{paying.description}" — {money(paying.amount)}</p>
            <div className="mt-4 flex justify-end gap-2">
              <button className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100" onClick={() => setPaying(null)}>Cancel</button>
              <button className="btn-primary" onClick={() => handlePay(paying)}>Mark Paid</button>
            </div>
          </div>
        </Overlay>
      )}
    </div>
  );
}

function ExpenseModal({
  expense, onClose, onSaved, toast,
}: {
  expense: ExpenseItem | null;
  onClose: () => void;
  onSaved: () => void;
  toast: (msg: string, kind?: 'success' | 'error') => void;
}) {
  const [description, setDescription] = useState(expense?.description ?? '');
  const [amount, setAmount] = useState(String(expense?.amount ?? ''));
  const [category, setCategory] = useState<ExpenseCategory>(expense?.category ?? 'other');
  const [notes, setNotes] = useState(expense?.notes ?? '');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const a = parseFloat(amount);
    if (!description.trim() || !a || a <= 0) { setErr('Description and a positive amount are required.'); return; }
    setSaving(true);
    setErr(null);
    try {
      if (expense) {
        await apiUpdateExpense(expense.id, { description: description.trim(), amount: a, category, notes: notes.trim() || null });
        toast('Expense updated');
      } else {
        await apiCreateExpense({ description: description.trim(), amount: a, category, notes: notes.trim() || undefined });
        toast('Expense created');
      }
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
        <h2 className="text-lg font-semibold">{expense ? 'Edit Expense' : 'Add Expense'}</h2>
        {err && <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{err}</div>}
        <div>
          <label className="mb-1.5 block text-sm font-medium">Description</label>
          <input className="field w-full" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Office supplies" autoFocus />
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="mb-1.5 block text-sm font-medium">Amount (DT)</label>
            <input className="field w-full" type="number" step="0.01" min="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium">Category</label>
            <select className="field w-full" value={category} onChange={(e) => setCategory(e.target.value as ExpenseCategory)}>
              {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{c.charAt(0).toUpperCase() + c.slice(1)}</option>)}
            </select>
          </div>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium">Notes</label>
          <textarea className="field w-full" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional notes…" />
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving && <Loader2 size={16} className="mr-1.5 animate-spin" />}
            {saving ? 'Saving…' : expense ? 'Update' : 'Create'}
          </button>
        </div>
      </form>
    </Overlay>
  );
}
