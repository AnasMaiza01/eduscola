import { useEffect, useState, FormEvent } from 'react';
import { Plus, Loader2, ArrowUpRight, ArrowDownRight, Wallet } from 'lucide-react';
import {
  apiListTransactions, apiCashBalance, apiPeriodSummary, apiCreateTransaction,
  TransactionItem, CashBalance, PeriodSummary, TransactionType,
} from '../../../api';
import { useSubscription } from '../../../subscription';
import { useToast } from '../../../toast';

function money(n: number): string { return `${n.toFixed(2)} DT`; }

function Overlay({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/40 p-4" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      {children}
    </div>
  );
}

export function RegisterPage() {
  const mayWrite = useSubscription().canWrite('cash');
  const toast = useToast();
  const [transactions, setTransactions] = useState<TransactionItem[]>([]);
  const [balance, setBalance] = useState<CashBalance | null>(null);
  const [periodSummary, setPeriodSummary] = useState<PeriodSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [period, setPeriod] = useState<'day' | 'week' | 'month'>('month');
  const [showCreate, setShowCreate] = useState(false);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      const [txs, bal, ps] = await Promise.all([
        apiListTransactions(),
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
  }

  useEffect(() => { reload(); }, []);

  useEffect(() => {
    apiPeriodSummary(period).then(setPeriodSummary).catch(() => {});
  }, [period]);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold tracking-tight">Cash Register</h1>
        {mayWrite && (
          <button className="btn-primary" onClick={() => setShowCreate(true)}>
            <Plus size={16} className="mr-1.5" /> Add Transaction
          </button>
        )}
      </div>

      {balance !== null && (
        <div className="grid gap-4 sm:grid-cols-4">
          <div className="card">
            <p className="text-sm text-surface-500">Current Balance</p>
            <p className={`mt-1 text-2xl font-bold ${balance.balance >= 0 ? 'text-green-600' : 'text-red-600'}`}>
              {money(balance.balance)}
            </p>
            <p className="text-xs text-surface-400">Updated {balance.lastUpdated?.slice(0, 10)}</p>
          </div>
          {periodSummary && (
            <>
              <div className="card">
                <p className="text-sm text-surface-500">This Period Credits</p>
                <p className="mt-1 text-xl font-bold text-green-600">{money(periodSummary.credits)}</p>
                <p className="text-xs text-surface-400">{periodSummary.count} transactions</p>
              </div>
              <div className="card">
                <p className="text-sm text-surface-500">This Period Debits</p>
                <p className="mt-1 text-xl font-bold text-red-600">{money(periodSummary.debits)}</p>
                <p className="text-xs text-surface-400">{periodSummary.count} transactions</p>
              </div>
              <div className="card">
                <p className="text-sm text-surface-500">Net</p>
                <p className={`mt-1 text-xl font-bold ${periodSummary.net >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                  {money(periodSummary.net)}
                </p>
                <p className="text-xs text-surface-400">{periodSummary.count} tx this period</p>
              </div>
            </>
          )}
        </div>
      )}

      <div className="card flex flex-wrap items-end gap-4">
        <div>
          <label className="mb-1 block text-xs font-medium text-surface-500">Period</label>
          <select className="field" value={period} onChange={(e) => setPeriod(e.target.value as 'day' | 'week' | 'month')}>
            <option value="day">Today</option>
            <option value="week">This Week</option>
            <option value="month">This Month</option>
          </select>
        </div>
      </div>

      {error && <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

      <div className="card overflow-hidden p-0">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500">
            <Loader2 size={18} className="animate-spin" /> Loading…
          </div>
        ) : transactions.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center text-surface-400">
            <Wallet size={32} strokeWidth={1.5} />
            <p className="text-sm font-medium">No transactions recorded.</p>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 dark:border-surface-700">
                <th className="px-4 py-3 text-left font-medium text-surface-500">Date</th>
                <th className="px-4 py-3 text-left font-medium text-surface-500">Description</th>
                <th className="px-4 py-3 text-left font-medium text-surface-500">Type</th>
                <th className="px-4 py-3 text-right font-medium text-surface-500">Amount</th>
                <th className="px-4 py-3 text-right font-medium text-surface-500">Balance</th>
              </tr>
            </thead>
            <tbody>
              {transactions.map((tx) => (
                <tr key={tx.id} className="border-b border-surface-100 last:border-0 hover:bg-surface-50 dark:border-surface-800 dark:hover:bg-surface-900/50">
                  <td className="whitespace-nowrap px-4 py-3 text-surface-500">{tx.createdAt?.slice(0, 10)}</td>
                  <td className="px-4 py-3">
                    <p className="font-medium">{tx.description}</p>
                    {tx.category && <p className="mt-0.5 text-xs text-surface-400">{tx.category}</p>}
                  </td>
                  <td className="px-4 py-3">
                    {tx.type === 'credit' ? (
                      <span className="inline-flex items-center gap-1 rounded-md bg-green-50 px-2 py-0.5 text-xs font-semibold text-green-700 dark:bg-green-500/10 dark:text-green-300">
                        <ArrowUpRight size={12} /> Credit
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-md bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700 dark:bg-red-500/10 dark:text-red-300">
                        <ArrowDownRight size={12} /> Debit
                      </span>
                    )}
                  </td>
                  <td className={`px-4 py-3 text-right font-semibold ${tx.type === 'credit' ? 'text-green-600' : 'text-red-600'}`}>
                    {tx.type === 'credit' ? '+' : '-'}{money(tx.amount)}
                  </td>
                  <td className="px-4 py-3 text-right font-medium text-surface-600">{money(tx.balanceAfter)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {showCreate && (
        <TransactionModal
          onClose={() => setShowCreate(false)}
          onSaved={() => { setShowCreate(false); reload(); }}
          toast={toast}
        />
      )}
    </div>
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

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const a = parseFloat(amount);
    if (!description.trim() || !a || a <= 0) { setErr('Description and a positive amount are required.'); return; }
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
    <Overlay onClose={onClose}>
      <form onSubmit={onSubmit} className="w-full max-w-lg space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <h2 className="text-lg font-semibold">Add Transaction</h2>
        {err && <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{err}</div>}
        <div>
          <label className="mb-1.5 block text-sm font-medium">Type</label>
          <select className="field w-full" value={type} onChange={(e) => setType(e.target.value as TransactionType)}>
            <option value="credit">Credit (incoming)</option>
            <option value="debit">Debit (outgoing)</option>
          </select>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium">Amount (DT)</label>
          <input className="field w-full" type="number" step="0.01" min="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" autoFocus />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium">Description</label>
          <input className="field w-full" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Payment received…" />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium">Category</label>
          <input className="field w-full" value={category} onChange={(e) => setCategory(e.target.value)} placeholder="e.g. Tuition, Sales…" />
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving && <Loader2 size={16} className="mr-1.5 animate-spin" />}
            {saving ? 'Saving…' : 'Add'}
          </button>
        </div>
      </form>
    </Overlay>
  );
}
