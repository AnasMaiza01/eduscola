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
import { useI18n, msg, type TranslationKey } from '../../../i18n';
import { formatDate } from '../../../i18n/runtime';
import { money } from '../../../utils/format';


/** `10 Jan 2026` — the shared formatter's layout, in the interface language. */
const shortDate = (value: string | null | undefined) => formatDate(value, { day: '2-digit', month: 'short', year: 'numeric' }) || '—';

type Period = 'day' | 'week' | 'month';

/** Each period's wording — one sentence per key, so French can agree « du jour » / « du mois ». */
const PERIOD_TEXT: Record<Period, { credits: TranslationKey; debits: TranslationKey; net: TranslationKey; empty: TranslationKey }> = {
  day: { credits: msg('Credits today'), debits: msg('Debits today'), net: msg('Net today'), empty: msg('No transactions today') },
  week: { credits: msg('Credits this week'), debits: msg('Debits this week'), net: msg('Net this week'), empty: msg('No transactions this week') },
  month: { credits: msg('Credits this month'), debits: msg('Debits this month'), net: msg('Net this month'), empty: msg('No transactions this month') },
};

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
  const { t, plural } = useI18n();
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

  const periodText = PERIOD_TEXT[period];
  const countHint = periodSummary ? plural(periodSummary.count, { one: '{count} transaction', other: '{count} transactions' }) : undefined;

  const addButton = mayWrite ? (
    <button className="btn-primary" onClick={() => setShowCreate(true)}>
      <Plus size={16} /> {t('Add Transaction')}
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
          title={t('Cash Register')}
          subtitle={t('Record incoming and outgoing cash, and follow the running balance.')}
          actions={addButton}
        />
      )}

      <StatGrid>
        <StatCard
          label={t('Current balance')}
          value={money(balance?.balance)}
          icon={<Wallet size={20} />}
          tone={balance && balance.balance < 0 ? 'danger' : 'brand'}
          hint={balance?.lastUpdated ? t('Updated {date}', { date: shortDate(balance.lastUpdated) }) : undefined}
          loading={loading && !balance}
        />
        <StatCard
          label={t(periodText.credits)}
          value={money(periodSummary?.credits)}
          icon={<ArrowUpRight size={20} />}
          tone="success"
          hint={countHint}
          loading={loading && !periodSummary}
        />
        <StatCard
          label={t(periodText.debits)}
          value={money(periodSummary?.debits)}
          icon={<ArrowDownRight size={20} />}
          tone="danger"
          hint={countHint}
          loading={loading && !periodSummary}
        />
        <StatCard
          label={t(periodText.net)}
          value={money(periodSummary?.net)}
          icon={<Wallet size={20} />}
          tone={periodSummary && periodSummary.net < 0 ? 'danger' : 'success'}
          loading={loading && !periodSummary}
        />
      </StatGrid>

      <div className="card-tight flex flex-wrap items-end gap-4">
        <SelectField
          label={t('Period')}
          className="w-48"
          value={period}
          onChange={(e) => setPeriod(e.target.value as Period)}
        >
          <option value="day">{t('Today')}</option>
          <option value="week">{t('This week')}</option>
          <option value="month">{t('This month')}</option>
        </SelectField>
      </div>

      {error && <ErrorBanner>{error}</ErrorBanner>}

      <TableShell
        loading={loading}
        empty={transactions.length === 0}
        emptyIcon={<Wallet size={26} strokeWidth={1.5} />}
        emptyTitle={t(periodText.empty)}
        emptyDescription={t('Widen the period, or record the first movement for this range.')}
      >
        <table className="w-full text-sm">
          <thead>
            <tr className={TH_ROW}>
              <th scope="col" className={TH_CELL}>{t('Date')}</th>
              <th scope="col" className={TH_CELL}>{t('Description')}</th>
              <th scope="col" className={TH_CELL}>{t('Type')}</th>
              <th scope="col" className={`${TH_CELL} text-right`}>{t('Amount')}</th>
              <th scope="col" className={`${TH_CELL} text-right`}>{t('Balance')}</th>
            </tr>
          </thead>
          <tbody>
            {paged.rows.map((tx) => (
              <tr key={tx.id} className={TR_BODY}>
                <td className={`${TD_CELL} whitespace-nowrap text-surface-500`}>{shortDate(tx.createdAt)}</td>
                <td className={TD_CELL}>
                  <p className="font-medium">{tx.description}</p>
                  {tx.category && <p className="mt-0.5 text-xs text-surface-400">{tx.category}</p>}
                </td>
                <td className={TD_CELL}>
                  {tx.type === 'credit' ? (
                    <Badge tone="success">
                      <ArrowUpRight size={12} aria-hidden="true" /> {t('Credit')}
                    </Badge>
                  ) : (
                    <Badge tone="danger">
                      <ArrowDownRight size={12} aria-hidden="true" /> {t('Debit')}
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
  const { t } = useI18n();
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
    if (!description.trim()) next.description = t('A description is required.');
    if (!a || a <= 0) next.amount = t('Enter an amount greater than zero.');
    setFieldErrors(next);
    if (Object.keys(next).length) return;
    setSaving(true);
    setErr(null);
    try {
      await apiCreateTransaction({ type, amount: a, description: description.trim(), category: category.trim() || undefined });
      toast(t('Transaction recorded'));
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
      title={t('Add transaction')}
      description={t('Records a cash movement and updates the running balance.')}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>{t('Cancel')}</button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving && <Loader2 size={16} className="animate-spin" />}
            {saving ? t('Saving…') : t('Add')}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {err && <ErrorBanner>{err}</ErrorBanner>}
        {/* Description first, then the amount — matching the Expenses form,
            which asked for them in the opposite order for the same concept. */}
        <InputField
          label={t('Description')}
          required
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder={t('Payment received…')}
          error={fieldErrors.description}
          autoFocus
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <InputField
            label={t('Amount')}
            hint={t('In DT')}
            required
            type="number"
            step="0.01"
            min="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="0.00"
            error={fieldErrors.amount}
          />
          <SelectField label={t('Type')} value={type} onChange={(e) => setType(e.target.value as TransactionType)}>
            <option value="credit">{t('Credit (incoming)')}</option>
            <option value="debit">{t('Debit (outgoing)')}</option>
          </SelectField>
        </div>
        <InputField
          label={t('Category')}
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          placeholder={t('e.g. Tuition, Sales…')}
        />
      </div>
    </Modal>
  );
}
