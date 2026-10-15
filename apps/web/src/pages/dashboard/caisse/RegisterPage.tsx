import { useCallback, useEffect, useState, FormEvent } from 'react';
import { Pager, usePaged } from '../../../components/ui/Pager';
import { Plus, Loader2, ArrowUpRight, ArrowDownRight, Wallet } from 'lucide-react';
import {
  apiListTransactions, apiCashBalance, apiPeriodSummary, apiCreateTransaction,
  TransactionItem, CashBalance, PeriodSummary, TransactionType,
} from '../../../api';
import { useSubscription } from '../../../subscription';
import { useToast } from '../../../toast';
import { PageContainer, PageHeader } from '../../../components/ui/Page';
import { StatCard, StatGrid } from '../../../components/ui/StatCard';
import { TableShell, TH_ROW, TH_CELL, TD_CELL, TR_BODY } from '../../../components/ui/Table';
import { ErrorBanner } from '../../../components/ui/States';
import { Modal } from '../../../components/ui/Modal';
import { InputField, SelectField } from '../../../components/ui/Field';
import { Badge } from '../../../components/ui/Badge';
import { money, formatDate } from '../../../utils/format';

type Period = 'day' | 'week' | 'month';

/**
 * The period the summary cards describe, as an explicit date range.
 *
 * This exists because the Period selector used to drive ONLY the summary
 * cards: the ledger below them was fetched with a bare `apiListTransactions()`
 * and always showed every transaction ever recorded. So "Today" sat above a
 * table of the whole year, which in a cash register is not a cosmetic problem
 * — it is the page telling you two different things at once. The endpoint has
 * accepted `dateFrom`/`dateTo` all along (api.ts), they were simply never sent.
 */
function rangeFor(period: Period): { dateFrom: string; dateTo: string } {
  // Local time, not toISOString(): a UTC day boundary puts "today" an hour out
  // for this app's audience and would drop or add a day's transactions.
  const iso = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const now = new Date();
  const from = new Date(now);
  if (period === 'day') {
    /* from = today */
  } else if (period === 'week') {
    from.setDate(now.getDate() - ((now.getDay() + 6) % 7)); // Monday-first
  } else {
    from.setDate(1);
  }
  return { dateFrom: iso(from), dateTo: iso(now) };
}

/** See PaymentsPage — `embedded` drops the page chrome inside Finances. */
export function RegisterPage({ embedded = false }: { embedded?: boolean } = {}) {
  const mayWrite = useSubscription().canWrite('cash');
  const toast = useToast();
  const [transactions, setTransactions] = useState<TransactionItem[]>([]);
  const paged = usePaged(transactions);
  const [balance, setBalance] = useState<CashBalance | null>(null);
  const [periodSummary, setPeriodSummary] = useState<PeriodSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [period, setPeriod] = useState<Period>('month');
  const [showCreate, setShowCreate] = useState(false);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [txs, bal, ps] = await Promise.all([
        apiListTransactions(rangeFor(period)),
        apiCashBalance(),
        apiPeriodSummary(period),
      ]);
      setTransactions(txs);
      setBalance(bal);
      setPeriodSummary(ps);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [period]);

  // One effect, keyed on `period`. There used to be a second one that refetched
  // only the summary, so every mount fired two identical requests and the
  // second swallowed its own failure.
  useEffect(() => {
    reload();
  }, [reload]);

  const periodLabel = period === 'day' ? 'today' : period === 'week' ? 'this week' : 'this month';

  const addButton = mayWrite ? (
    <button className="btn-primary" onClick={() => setShowCreate(true)}>
      <Plus size={16} /> Add Transaction
    </button>
  ) : null;

  const Wrapper = embedded
    ? ({ children }: { children: React.ReactNode }) => <div className="space-y-6">{children}</div>
    : PageContainer;

  return (
    <Wrapper>
      {embedded ? (
        addButton && <div className="flex justify-end">{addButton}</div>
      ) : (
        <PageHeader
          title="Cash Register"
          subtitle="Record incoming and outgoing cash, and follow the running balance."
          actions={addButton}
        />
      )}

      <StatGrid>
        <StatCard
          label="Current balance"
          value={money(balance?.balance)}
          icon={<Wallet size={20} />}
          tone={balance && balance.balance < 0 ? 'danger' : 'brand'}
          hint={balance?.lastUpdated ? `Updated ${formatDate(balance.lastUpdated)}` : undefined}
          loading={loading && !balance}
        />
        <StatCard
          label={`Credits ${periodLabel}`}
          value={money(periodSummary?.credits)}
          icon={<ArrowUpRight size={20} />}
          tone="success"
          hint={periodSummary ? `${periodSummary.count} transactions` : undefined}
          loading={loading && !periodSummary}
        />
        <StatCard
          label={`Debits ${periodLabel}`}
          value={money(periodSummary?.debits)}
          icon={<ArrowDownRight size={20} />}
          tone="danger"
          hint={periodSummary ? `${periodSummary.count} transactions` : undefined}
          loading={loading && !periodSummary}
        />
        <StatCard
          label={`Net ${periodLabel}`}
          value={money(periodSummary?.net)}
          icon={<Wallet size={20} />}
          tone={periodSummary && periodSummary.net < 0 ? 'danger' : 'success'}
          loading={loading && !periodSummary}
        />
      </StatGrid>

      <div className="card-tight flex flex-wrap items-end gap-4">
        <SelectField
          label="Period"
          className="w-48"
          value={period}
          onChange={(e) => setPeriod(e.target.value as Period)}
        >
          <option value="day">Today</option>
          <option value="week">This week</option>
          <option value="month">This month</option>
        </SelectField>
      </div>

      {error && <ErrorBanner>{error}</ErrorBanner>}

      <TableShell
        loading={loading}
        empty={transactions.length === 0}
        emptyIcon={<Wallet size={26} strokeWidth={1.5} />}
        emptyTitle={`No transactions ${periodLabel}`}
        emptyDescription="Widen the period, or record the first movement for this range."
      >
        <table className="w-full text-sm">
          <thead>
            <tr className={TH_ROW}>
              <th scope="col" className={TH_CELL}>Date</th>
              <th scope="col" className={TH_CELL}>Description</th>
              <th scope="col" className={TH_CELL}>Type</th>
              <th scope="col" className={`${TH_CELL} text-right`}>Amount</th>
              <th scope="col" className={`${TH_CELL} text-right`}>Balance</th>
            </tr>
          </thead>
          <tbody>
            {paged.rows.map((tx) => (
              <tr key={tx.id} className={TR_BODY}>
                <td className={`${TD_CELL} whitespace-nowrap text-surface-500`}>{formatDate(tx.createdAt)}</td>
                <td className={TD_CELL}>
                  <p className="font-medium">{tx.description}</p>
                  {tx.category && <p className="mt-0.5 text-xs text-surface-400">{tx.category}</p>}
                </td>
                <td className={TD_CELL}>
                  {tx.type === 'credit' ? (
                    <Badge tone="success">
                      <ArrowUpRight size={12} aria-hidden="true" /> Credit
                    </Badge>
                  ) : (
                    <Badge tone="danger">
                      <ArrowDownRight size={12} aria-hidden="true" /> Debit
                    </Badge>
                  )}
                </td>
                {/* `money()` already renders the sign for a negative figure, so
                    the old manual '+'/'-' prefix double-signed one. */}
                <td
                  className={`${TD_CELL} whitespace-nowrap text-right font-semibold tabular-nums ${tx.type === 'credit' ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}
                >
                  {tx.type === 'credit' ? '+' : '−'}
                  {money(Math.abs(tx.amount))}
                </td>
                <td className={`${TD_CELL} whitespace-nowrap text-right font-medium tabular-nums text-surface-600 dark:text-surface-300`}>
                  {money(tx.balanceAfter)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <Pager paged={paged} />
      </TableShell>

      {showCreate && (
        <TransactionModal
          onClose={() => setShowCreate(false)}
          onSaved={() => { setShowCreate(false); reload(); }}
          toast={toast}
        />
      )}
    </Wrapper>
  );
}

function TransactionModal({
  onClose, onSaved, toast,
}: {
  onClose: () => void;
  onSaved: () => void;
  toast: (msg: string, kind?: 'success' | 'error') => void;
}) {
  const [type, setType] = useState<TransactionType>('credit');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // Per-field, so the message points at the control that is wrong instead of
  // one combined sentence above the whole form.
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
      await apiCreateTransaction({ type, amount: a, description: description.trim(), category: category.trim() || undefined });
      toast('Transaction recorded');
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
      title="Add transaction"
      description="Records a cash movement and updates the running balance."
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving && <Loader2 size={16} className="animate-spin" />}
            {saving ? 'Saving…' : 'Add'}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {err && <ErrorBanner>{err}</ErrorBanner>}
        {/* Description first, then the amount — matching the Expenses form,
            which asked for them in the opposite order for the same concept. */}
        <InputField
          label="Description"
          required
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Payment received…"
          error={fieldErrors.description}
          autoFocus
        />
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
          <SelectField label="Type" value={type} onChange={(e) => setType(e.target.value as TransactionType)}>
            <option value="credit">Credit (incoming)</option>
            <option value="debit">Debit (outgoing)</option>
          </SelectField>
        </div>
        <InputField
          label="Category"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          placeholder="e.g. Tuition, Sales…"
        />
      </div>
    </Modal>
  );
}
