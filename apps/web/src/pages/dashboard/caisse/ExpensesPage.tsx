import { useCallback, useEffect, useState, FormEvent } from 'react';
import { Pager, usePaged } from '../../../components/ui/Pager';
import { Wallet, Plus, Loader2, Pencil, Trash2, CheckCircle2, XCircle, Clock, BadgeCheck } from 'lucide-react';
import {
  apiListExpenses, apiExpenseSummary, apiCreateExpense, apiUpdateExpense,
  apiApproveExpense, apiPayExpense, apiRejectExpense, apiDeleteExpense,
  ExpenseItem, ExpenseSummary, ExpenseCategory,
  EXPENSE_CATEGORIES, EXPENSE_STATUSES,
} from '../../../api';
import { useSubscription } from '../../../subscription';
import { useToast } from '../../../toast';
import { PageContainer, PageHeader } from '../../../components/ui/Page';
import { StatCard, StatGrid } from '../../../components/ui/StatCard';
import { TableShell, TH_ROW, TH_CELL, TD_CELL, TR_BODY } from '../../../components/ui/Table';
import { ErrorBanner } from '../../../components/ui/States';
import { Modal, ConfirmModal } from '../../../components/ui/Modal';
import { InputField, SelectField, Field } from '../../../components/ui/Field';
import { StatusBadge } from '../../../components/ui/Badge';
import { money } from '../../../utils/format';
import { formatDate } from '../../../utils/format';

const titleCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function CategoryBadge({ cat }: { cat: string }) {
  return (
    <span className="whitespace-nowrap rounded bg-surface-100 px-2 py-0.5 text-xs text-surface-600 dark:bg-surface-800 dark:text-surface-300">
      {titleCase(cat)}
    </span>
  );
}

/** See PaymentsPage — `embedded` drops the duplicate heading inside Finances. */
export function ExpensesPage({ embedded = false }: { embedded?: boolean } = {}) {
  const mayWrite = useSubscription().canWrite('cash');
  const toast = useToast();
  const [expenses, setExpenses] = useState<ExpenseItem[]>([]);
  const paged = usePaged(expenses);
  const [summary, setSummary] = useState<ExpenseSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [filterCategory, setFilterCategory] = useState('');
  const [filterStatus, setFilterStatus] = useState('');

  const [editing, setEditing] = useState<{ expense: ExpenseItem | null } | null>(null);
  const [deleting, setDeleting] = useState<ExpenseItem | null>(null);
  const [paying, setPaying] = useState<ExpenseItem | null>(null);
  // Approve and Reject used to fire on a single click with no confirmation,
  // and neither has an inverse in the UI (only a `pending` row offers them), so
  // a mis-click was unrecoverable from the app.
  const [approving, setApproving] = useState<ExpenseItem | null>(null);
  const [rejecting, setRejecting] = useState<ExpenseItem | null>(null);
  // Guards every confirm button — without it a double-click fires the mutation
  // twice, which for "mark paid" means two cash movements.
  const [busy, setBusy] = useState(false);

  const filtered = Boolean(filterCategory || filterStatus);

  const reload = useCallback(async () => {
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
  }, [filterCategory, filterStatus]);
  useEffect(() => { reload(); }, [reload]);

  /** One runner for every row action, so they all get the busy guard + toast. */
  async function run(action: () => Promise<unknown>, okMessage: string, done: () => void) {
    setBusy(true);
    try {
      await action();
      toast(okMessage);
      done();
      reload();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  const AddButton = mayWrite ? (
    <button className="btn-primary" onClick={() => setEditing({ expense: null })}>
      <Plus size={16} /> Add Expense
    </button>
  ) : null;

  const Wrapper = embedded
    ? ({ children }: { children: React.ReactNode }) => <div className="space-y-6">{children}</div>
    : PageContainer;

  return (
    <Wrapper>
      {embedded ? (
        AddButton && <div className="flex justify-end">{AddButton}</div>
      ) : (
        <PageHeader
          title="Expenses"
          subtitle="Record outgoings, route them through approval, and mark them paid."
          actions={AddButton}
        />
      )}

      <StatGrid>
        <StatCard
          label="Pending"
          value={money(summary?.totalPending)}
          icon={<Clock size={20} />}
          tone="warning"
          hint={summary ? `${summary.pending} items` : undefined}
          loading={loading && !summary}
        />
        <StatCard
          label="Approved"
          value={money(summary?.totalApproved)}
          icon={<BadgeCheck size={20} />}
          tone="info"
          hint={summary ? `${summary.approved} items` : undefined}
          loading={loading && !summary}
        />
        <StatCard
          label="Paid"
          value={money(summary?.totalPaid)}
          icon={<CheckCircle2 size={20} />}
          tone="success"
          hint={summary ? `${summary.paid} items` : undefined}
          loading={loading && !summary}
        />
        {/* Was "Approved + Pending", which just re-added the two cards to its
            left. `rejected` was already fetched and never surfaced anywhere.
            The API exposes a COUNT for it, not a total, so this tile counts —
            hence the plain figure rather than a currency one. */}
        <StatCard
          label="Rejected"
          value={summary ? summary.rejected : '—'}
          icon={<XCircle size={20} />}
          tone="danger"
          hint="items"
          loading={loading && !summary}
        />
      </StatGrid>

      <div className="card-tight flex flex-wrap items-end gap-4">
        <SelectField
          label="Category"
          className="min-w-[180px] flex-1"
          value={filterCategory}
          onChange={(e) => setFilterCategory(e.target.value)}
        >
          <option value="">All categories</option>
          {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{titleCase(c)}</option>)}
        </SelectField>
        <SelectField
          label="Status"
          className="min-w-[180px] flex-1"
          value={filterStatus}
          onChange={(e) => setFilterStatus(e.target.value)}
        >
          <option value="">All statuses</option>
          {EXPENSE_STATUSES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
        </SelectField>
        {filtered && (
          <button
            className="btn-secondary"
            onClick={() => { setFilterCategory(''); setFilterStatus(''); }}
          >
            Clear filters
          </button>
        )}
      </div>

      {error && <ErrorBanner>{error}</ErrorBanner>}

      <TableShell
        loading={loading}
        empty={expenses.length === 0}
        emptyIcon={<Wallet size={26} strokeWidth={1.5} />}
        // "No expenses recorded" was shown even with a filter applied, which
        // reads as "this school has no expenses" rather than "none match".
        emptyTitle={filtered ? 'No expenses match these filters' : 'No expenses recorded yet'}
        emptyDescription={filtered ? 'Try widening or clearing the filters.' : undefined}
        emptyAction={
          filtered ? (
            <button className="btn-secondary" onClick={() => { setFilterCategory(''); setFilterStatus(''); }}>
              Clear filters
            </button>
          ) : mayWrite ? (
            <button className="btn-primary" onClick={() => setEditing({ expense: null })}>
              <Plus size={16} /> Add Expense
            </button>
          ) : undefined
        }
      >
        <table className="w-full text-sm">
          <thead>
            <tr className={TH_ROW}>
              <th scope="col" className={TH_CELL}>Description</th>
              <th scope="col" className={TH_CELL}>Category</th>
              <th scope="col" className={`${TH_CELL} text-right`}>Amount</th>
              <th scope="col" className={TH_CELL}>Status</th>
              <th scope="col" className={`${TH_CELL} text-right`}>Date</th>
              {mayWrite && <th scope="col" className={`${TH_CELL} text-right`}>Actions</th>}
            </tr>
          </thead>
          <tbody>
            {paged.rows.map((e) => (
              <tr key={e.id} className={TR_BODY}>
                <td className={TD_CELL}>
                  <p className="font-medium">{e.description}</p>
                  {e.notes && <p className="mt-0.5 text-xs text-surface-400">{e.notes}</p>}
                </td>
                <td className={TD_CELL}><CategoryBadge cat={e.category} /></td>
                <td className={`${TD_CELL} whitespace-nowrap text-right font-semibold tabular-nums`}>{money(e.amount)}</td>
                <td className={TD_CELL}>
                  {/* Was an unguarded lookup that produced `class="… undefined"`
                      for an unknown status, and printed the raw lowercase enum. */}
                  <StatusBadge status={e.status} label={titleCase(e.status)} />
                </td>
                <td className={`${TD_CELL} whitespace-nowrap text-right text-surface-500`}>{formatDate(e.createdAt)}</td>
                {mayWrite && (
                  <td className={`${TD_CELL} text-right`}>
                    <div className="flex items-center justify-end gap-1">
                      {e.status === 'pending' && (
                        <>
                          <button
                            className="btn-icon text-blue-600 hover:bg-blue-50 hover:text-blue-700 dark:hover:bg-blue-500/10"
                            title="Approve"
                            aria-label={`Approve expense: ${e.description}`}
                            onClick={() => setApproving(e)}
                          >
                            <CheckCircle2 size={16} />
                          </button>
                          <button
                            className="btn-icon text-red-600 hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-500/10"
                            title="Reject"
                            aria-label={`Reject expense: ${e.description}`}
                            onClick={() => setRejecting(e)}
                          >
                            <XCircle size={16} />
                          </button>
                        </>
                      )}
                      {e.status === 'approved' && (
                        <button
                          className="btn-icon text-emerald-600 hover:bg-emerald-50 hover:text-emerald-700 dark:hover:bg-emerald-500/10"
                          title="Mark paid"
                          aria-label={`Mark expense as paid: ${e.description}`}
                          onClick={() => setPaying(e)}
                        >
                          <Wallet size={16} />
                        </button>
                      )}
                      <button
                        className="btn-icon"
                        title="Edit"
                        aria-label={`Edit expense: ${e.description}`}
                        onClick={() => setEditing({ expense: e })}
                      >
                        <Pencil size={16} />
                      </button>
                      <button
                        className="btn-icon text-red-500 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10"
                        title="Delete"
                        aria-label={`Delete expense: ${e.description}`}
                        onClick={() => setDeleting(e)}
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        <Pager paged={paged} />
      </TableShell>

      {editing && (
        <ExpenseModal
          expense={editing.expense}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); reload(); }}
          toast={toast}
        />
      )}

      {deleting && (
        <ConfirmModal
          title="Delete expense?"
          description={`"${deleting.description}" (${money(deleting.amount)}) will be permanently removed.`}
          confirmLabel="Delete"
          busy={busy}
          onClose={() => setDeleting(null)}
          onConfirm={() => run(() => apiDeleteExpense(deleting.id), 'Expense deleted', () => setDeleting(null))}
        />
      )}

      {paying && (
        <ConfirmModal
          title="Mark as paid?"
          description={`"${paying.description}" — ${money(paying.amount)} will be recorded as paid.`}
          confirmLabel="Mark paid"
          destructive={false}
          busy={busy}
          onClose={() => setPaying(null)}
          onConfirm={() => run(() => apiPayExpense(paying.id, paying.paidBy ?? undefined), 'Expense marked as paid', () => setPaying(null))}
        />
      )}

      {approving && (
        <ConfirmModal
          title="Approve expense?"
          description={`"${approving.description}" — ${money(approving.amount)} will be approved for payment.`}
          confirmLabel="Approve"
          destructive={false}
          busy={busy}
          onClose={() => setApproving(null)}
          onConfirm={() => run(() => apiApproveExpense(approving.id), 'Expense approved', () => setApproving(null))}
        />
      )}

      {rejecting && (
        <ConfirmModal
          title="Reject expense?"
          description={`"${rejecting.description}" — ${money(rejecting.amount)} will be rejected. This cannot be undone from here.`}
          confirmLabel="Reject"
          busy={busy}
          onClose={() => setRejecting(null)}
          onConfirm={() => run(() => apiRejectExpense(rejecting.id), 'Expense rejected', () => setRejecting(null))}
        />
      )}
    </Wrapper>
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
  const [fieldErrors, setFieldErrors] = useState<{ amount?: string; description?: string }>({});

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const a = parseFloat(amount);
    const next: typeof fieldErrors = {};
    if (!description.trim()) next.description = 'A description is required.';
    if (!a || a <= 0) next.amount = 'Enter an amount greater than zero.';
    setFieldErrors(next);
    if (Object.keys(next).length) return;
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
    <Modal
      onClose={onClose}
      onSubmit={onSubmit}
      title={expense ? 'Edit expense' : 'Add expense'}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving && <Loader2 size={16} className="animate-spin" />}
            {saving ? 'Saving…' : expense ? 'Update' : 'Create'}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {err && <ErrorBanner>{err}</ErrorBanner>}
        <InputField
          label="Description"
          required
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Office supplies"
          error={fieldErrors.description}
          autoFocus
        />
        {/* `sm:` added — this was a hard grid-cols-2, so on a phone the amount
            and category shared ~150px each. */}
        <div className="grid gap-4 sm:grid-cols-2">
          <InputField
            label="Amount"
            hint="In DT"
            required
            type="number"
            step="0.01"
            min="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="0.00"
            error={fieldErrors.amount}
          />
          <SelectField label="Category" value={category} onChange={(e) => setCategory(e.target.value as ExpenseCategory)}>
            {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{titleCase(c)}</option>)}
          </SelectField>
        </div>
        <Field label="Notes">
          {(a11y) => (
            <textarea
              {...a11y}
              className="field"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional notes…"
            />
          )}
        </Field>
      </div>
    </Modal>
  );
}
