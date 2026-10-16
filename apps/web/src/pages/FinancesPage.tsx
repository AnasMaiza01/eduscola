import { useEffect, useMemo, useState, FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Wallet,
  ClipboardList,
  FileText,
  BarChart3,
  Banknote,
  CreditCard,
  CalendarClock,
  Landmark,
  Plus,
  Loader2,
  Pencil,
  Trash2,
  X,
  Download,
  Ban,
  Send,
  LayoutDashboard,
  TrendingUp,
  TrendingDown,
  AlertTriangle,
  Users,
} from 'lucide-react';
import {
  apiListFeeTemplates,
  apiCreateFeeTemplate,
  apiUpdateFeeTemplate,
  apiDeleteFeeTemplate,
  apiAssignFeeTemplate,
  apiListPrograms,
  apiListStudents,
  apiOpenDocumentPdf,
  apiPaymentReport,
  apiTeacherPaymentSummary,
  apiListInvoices,
  apiCreateInvoice,
  apiUpdateInvoice,
  apiDeleteInvoice,
  apiListReceipts,
  apiPaymentSummary,
  apiListDocumentTypes,
  apiSetDocumentTypeFinanceDefault,
  DocumentType,
  FINANCE_TEMPLATE_KINDS,
  FeeTemplate,
  FeeTemplateInput,
  Program,
  Student,
  PAYMENT_FEE_TYPES,
  PaymentFeeType,
  PaymentReport,
  TeacherPaymentSummary,
  Invoice,
  InvoiceStatus,
  Receipt as ReceiptRecord,
} from '../api';
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid, Legend } from 'recharts';
import { useToast } from '../toast';
import { downloadCsv } from '../utils/exportCsv';
import { PaymentsPage } from './PaymentsPage';
import { TeacherPaymentsPage } from './TeacherPaymentsPage';
import { ExpensesPage } from './dashboard/caisse/ExpensesPage';
import { RegisterPage } from './dashboard/caisse/RegisterPage';
import { InstallmentsPage } from './dashboard/caisse/InstallmentsPage';
import { useSubscription } from '../subscription';
import { useAcademicYear } from '../academic-year';
import { PageContainer, PageHeader } from '../components/ui/Page';
import { PageTabs } from '../components/ui/Tabs';
import { EmptyState } from '../components/ui/States';
import { money } from '../utils/format';
import { StatusBadge } from '../components/ui/Badge';
import { Overlay } from '../components/ui/Modal';
import { Pager, usePaged } from '../components/ui/Pager';
import { StudentPicker } from '../components/StudentPicker';

/**
 * Finances — the staff-only home for every money surface in the product.
 *
 * Five tabs embed already-complete pages as-is (Payments, Teacher Payments,
 * Expenses, Cash Register, Installments); each takes an `embedded` prop that
 * drops its page header and width wrapper so the tab body doesn't carry a
 * second <h1> under this page's own. The other four are defined here: a fee-
 * template catalogue that stamps out ordinary payment rows (no new "student
 * fee" table — see payment.ts's doc comment), a document ledger over the
 * invoice/receipt PDFs the documents service already renders, a tenant-wide
 * scholarships view (the data already existed, just buried inside
 * StudentDetailPage), and a report view wired to an income/expense endpoint
 * that had no UI at all before this.
 */

const today = () => new Date().toISOString().slice(0, 10);

/**
 * French labels for the stored payment-method slugs. The enum is English
 * (`bank_transfer`) and this page is French — a receipt row reading
 * "bank_transfer" is a defect, not a cosmetic detail. An unmapped value falls
 * through to the raw slug rather than rendering blank.
 */
const PAYMENT_METHOD_LABEL: Record<string, string> = {
  cash: 'Espèces',
  cheque: 'Chèque',
  bank_transfer: 'Virement bancaire',
  versement: 'Versement',
  western_union: 'Western Union',
  mobile_money: 'Paiement mobile',
  card: 'Carte bancaire',
};

const INVOICE_STATUS_LABEL: Record<InvoiceStatus, string> = {
  draft: 'Brouillon',
  sent: 'Envoyée',
  paid: 'Payée',
  cancelled: 'Annulée',
};

type Tab =
  | 'dashboard' | 'fees' | 'payments' | 'invoices' | 'reports'
  | 'payroll' | 'expenses' | 'register' | 'installments';

/**
 * Every finance surface in the product, in one page.
 *
 * The six separate sidebar entries (Finances / Payments / Teacher Pay /
 * Expenses / Register / Installments) were six routes over one subject, and
 * three of them were ALREADY embedded here as tabs — so the same screen was
 * reachable two ways, once with a page header and once without. The standalone
 * routes are kept (bookmarks, and `/dashboard/payments` is the route a Student
 * or Parent uses — they cannot reach this staff-only page at all), but the
 * staff sidebar now points here and here only.
 *
 * `feature` gates each tab against the tenant's subscription, so a tenant
 * without `cash` simply does not see the three Caisse tabs rather than seeing
 * a tab that renders a permissions banner.
 */
const TABS: Array<{ key: Tab; label: string; icon: React.ReactNode; feature: string }> = [
  { key: 'dashboard', label: 'Tableau de bord', icon: <LayoutDashboard size={16} />, feature: 'student-payments' },
  { key: 'fees', label: 'Liste des frais', icon: <ClipboardList size={16} />, feature: 'student-payments' },
  { key: 'payments', label: 'Paiements', icon: <Wallet size={16} />, feature: 'student-payments' },
  { key: 'installments', label: 'Fiche de paiement', icon: <CalendarClock size={16} />, feature: 'cash' },
  { key: 'invoices', label: 'Factures & Reçus', icon: <FileText size={16} />, feature: 'student-payments' },
  { key: 'payroll', label: 'Horaire enseignants', icon: <Banknote size={16} />, feature: 'teacher-payments' },
  { key: 'expenses', label: 'Dépenses', icon: <CreditCard size={16} />, feature: 'cash' },
  { key: 'register', label: 'Caisse', icon: <Landmark size={16} />, feature: 'cash' },
  { key: 'reports', label: 'Rapports financiers', icon: <BarChart3 size={16} />, feature: 'student-payments' },
];

export function FinancesPage() {
  const { hasFeature, canWrite } = useSubscription();
  // `?tab=` keeps a tab linkable and survives a refresh — with nine tabs behind
  // one route, "send me the scholarships screen" otherwise has no answer.
  const [params, setParams] = useSearchParams();
  const visible = TABS.filter((t) => hasFeature(t.feature));
  const requested = params.get('tab') as Tab | null;
  const tab: Tab = visible.some((t) => t.key === requested) ? (requested as Tab) : (visible[0]?.key ?? 'fees');

  const select = (key: Tab) => {
    // `replace` so tab-switching doesn't stack history entries — Back should
    // leave Finances, not walk back through nine tabs.
    params.set('tab', key);
    setParams(params, { replace: true });
  };

  return (
    <PageContainer width="2xl">
      <PageHeader
        title="Finances"
        subtitle="Tuition fees, payments, instalments, invoices, scholarships, payroll, expenses, the cash register and reports — in one place."
      />
      <FinanceTemplateSettings canEdit={canWrite('documents')} />
      {visible.length === 0 ? (
        <div className="card p-0">
          <EmptyState
            icon={<Landmark size={26} />}
            title="No finance modules are enabled"
            description="Tuition payments, teacher payroll and the cash register are each part of a subscription tier. Ask an administrator to enable one."
          />
        </div>
      ) : (
      <PageTabs label="Finance sections" value={tab} onChange={select} tabs={visible}>
        {tab === 'dashboard' && <DashboardTab />}
        {tab === 'fees' && <FeesTab />}
        {tab === 'payments' && <PaymentsPage embedded />}
        {tab === 'installments' && <InstallmentsPage embedded />}
        {tab === 'invoices' && <InvoicesTab />}
        {tab === 'reports' && <ReportsTab />}
        {tab === 'payroll' && <TeacherPaymentsPage embedded />}
        {tab === 'expenses' && <ExpensesPage embedded />}
        {tab === 'register' && <RegisterPage embedded />}
      </PageTabs>
      )}
    </PageContainer>
  );
}

/* ======================= 0. Tableau de bord ======================= */

/** The month-to-date window every dashboard figure is scoped to. */
function monthRange(): { from: string; to: string } {
  return { from: monthStart(), to: today() };
}

/**
 * Finance dashboard — the one summary surface the page was missing.
 *
 * Every figure here is scoped to the current month EXCEPT "reste à recouvrer",
 * which is a standing balance and would be meaningless windowed (a fee raised
 * last term is still owed today). The labels say which is which, because a
 * month-to-date income figure sitting next to an all-time debt figure is
 * exactly the kind of pair a reader silently adds up.
 */
function DashboardTab() {
  const toast = useToast();
  const [report, setReport] = useState<PaymentReport | null>(null);
  const [summary, setSummary] = useState<{ totalDue: number; totalReceived: number; overdueCount: number } | null>(null);
  const [receipts, setReceipts] = useState<ReceiptRecord[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    (async () => {
      const { from, to } = monthRange();
      try {
        const [r, s, rec] = await Promise.all([
          apiPaymentReport({ from, to }),
          apiPaymentSummary(),
          apiListReceipts({ from, to }),
        ]);
        if (!alive) return;
        setReport(r);
        setSummary(s);
        // Newest first, and only the handful the panel shows.
        setReceipts([...rec].sort((a, b) => b.receivedOn.localeCompare(a.receivedOn)).slice(0, 8));
      } catch (e) {
        if (alive) toast((e as Error).message, 'error');
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (loading) {
    return <div className="flex items-center justify-center gap-2 py-16 text-surface-500"><Loader2 size={18} className="animate-spin" /> Chargement…</div>;
  }

  const cards = [
    { label: 'Recettes (ce mois)', value: report?.incomeTotal ?? 0, icon: <TrendingUp size={18} />, tone: 'text-emerald-600 dark:text-emerald-400' },
    { label: 'Dépenses (ce mois)', value: report?.expenseTotal ?? 0, icon: <TrendingDown size={18} />, tone: 'text-red-600 dark:text-red-400' },
    { label: 'Solde net (ce mois)', value: report?.netTotal ?? 0, icon: <Wallet size={18} />, tone: (report?.netTotal ?? 0) >= 0 ? 'text-brand-700 dark:text-brand-300' : 'text-red-600 dark:text-red-400' },
    { label: 'Reste à recouvrer (tout l’historique)', value: summary?.totalDue ?? 0, icon: <AlertTriangle size={18} />, tone: 'text-amber-600 dark:text-amber-400' },
  ];

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map((c) => (
          <div key={c.label} className="card">
            <div className="flex items-start justify-between gap-2">
              <p className="text-sm text-surface-500">{c.label}</p>
              <span className={c.tone}>{c.icon}</span>
            </div>
            <p className={`mt-2 text-2xl font-bold ${c.tone}`}>{money(c.value)}</p>
          </div>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="card lg:col-span-2">
          <h3 className="mb-3 text-sm font-semibold text-surface-800 dark:text-surface-200">Trésorerie du mois</h3>
          <CashFlowChart byDate={report?.byDate ?? []} />
        </div>

        <div className="card">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-surface-800 dark:text-surface-200">Encaissements récents</h3>
            <Users size={15} className="text-surface-400" />
          </div>
          {receipts.length === 0 ? (
            <p className="py-8 text-center text-sm text-surface-400">Aucun encaissement ce mois.</p>
          ) : (
            <ul className="divide-y divide-surface-100 text-sm dark:divide-surface-800">
              {receipts.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-surface-800 dark:text-surface-200">{r.studentName ?? `#${r.studentId}`}</p>
                    <p className="truncate text-xs text-surface-400">{r.receivedOn} · {PAYMENT_METHOD_LABEL[r.method] ?? r.method}</p>
                  </div>
                  <span className="shrink-0 font-semibold text-emerald-600 dark:text-emerald-400">{money(r.amount)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="card">
          <p className="text-sm text-surface-500">Total encaissé</p>
          <p className="mt-2 text-xl font-bold text-surface-800 dark:text-surface-200">{money(summary?.totalReceived ?? 0)}</p>
          {/* `apiPaymentSummary` takes no date range, so this is all-time and is
              NOT comparable to the month-to-date cards above it. */}
          <p className="mt-0.5 text-xs text-surface-400">Registre des reçus — tout l’historique</p>
        </div>
        <div className="card">
          <p className="text-sm text-surface-500">Échéances en retard</p>
          <p className="mt-2 text-xl font-bold text-amber-600 dark:text-amber-400">{summary?.overdueCount ?? 0}</p>
        </div>
        <div className="card">
          <p className="text-sm text-surface-500">Jours avec mouvement (ce mois)</p>
          <p className="mt-2 text-xl font-bold text-surface-800 dark:text-surface-200">{report?.byDate.length ?? 0}</p>
        </div>
      </div>
    </div>
  );
}

/**
 * Daily income vs expense over the selected range. Shared by the dashboard and
 * the reports tab so the two can never draw the same data differently.
 */
function CashFlowChart({ byDate }: { byDate: PaymentReport['byDate'] }) {
  if (byDate.length === 0) {
    return <p className="py-16 text-center text-sm text-surface-400">Aucun mouvement sur la période.</p>;
  }
  const data = byDate.map((d) => ({ date: d.date.slice(5), Recettes: d.collected, Dépenses: d.spent, Net: d.collected - d.spent }));
  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id="fin-in" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#10b981" stopOpacity={0.35} />
              <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
            </linearGradient>
            <linearGradient id="fin-out" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#ef4444" stopOpacity={0.3} />
              <stop offset="95%" stopColor="#ef4444" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" className="stroke-surface-200 dark:stroke-surface-800" vertical={false} />
          <XAxis dataKey="date" tick={{ fontSize: 11 }} stroke="currentColor" className="text-surface-400" />
          <YAxis tick={{ fontSize: 11 }} stroke="currentColor" className="text-surface-400" width={56} />
          <Tooltip
            formatter={(v: number | string) => money(Number(v))}
            contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid rgb(var(--brand-600) / 0.2)' }}
          />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Area type="monotone" dataKey="Recettes" stroke="#10b981" fill="url(#fin-in)" strokeWidth={2} />
          <Area type="monotone" dataKey="Dépenses" stroke="#ef4444" fill="url(#fin-out)" strokeWidth={2} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

/* ======================= 0b. Factures ======================= */

/**
 * Real multi-line invoices. The Paiements tab lists CHARGES (one row, one
 * amount, the `invoice_number` on a payment); this tab is the document that
 * bills several of them at once, which a charge row can never represent however
 * it is styled.
 */
function InvoicesTab() {
  const toast = useToast();
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [statusFilter, setStatusFilter] = useState<'' | InvoiceStatus>('');
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<{ invoice: Invoice | null } | null>(null);
  const paged = usePaged(invoices);

  async function reload() {
    setLoading(true);
    try {
      setInvoices(await apiListInvoices(statusFilter ? { status: statusFilter } : undefined));
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { reload(); }, [statusFilter]); // eslint-disable-line react-hooks/exhaustive-deps

  async function setStatus(inv: Invoice, status: InvoiceStatus) {
    try {
      await apiUpdateInvoice(inv.id, { status });
      toast(`Facture ${inv.invoiceNumber} — ${INVOICE_STATUS_LABEL[status].toLowerCase()}`, 'success');
      await reload();
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }

  async function remove(inv: Invoice) {
    if (!window.confirm(`Supprimer la facture ${inv.invoiceNumber} ?`)) return;
    try {
      await apiDeleteInvoice(inv.id);
      await reload();
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }

  const exportCsv = () => downloadCsv('factures', invoices, [
    { header: 'Numéro', value: (i) => i.invoiceNumber },
    { header: 'Étudiant', value: (i) => i.studentName ?? i.studentId },
    { header: 'Lignes', value: (i) => i.items.length },
    { header: 'Total', value: (i) => i.total },
    { header: 'Émise le', value: (i) => i.issuedOn },
    { header: 'Échéance', value: (i) => i.dueDate ?? '' },
    { header: 'Statut', value: (i) => i.status },
  ]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="w-48">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Statut</label>
          <select className="field" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as '' | InvoiceStatus)}>
            <option value="">Tous les statuts</option>
            {(Object.keys(INVOICE_STATUS_LABEL) as InvoiceStatus[]).map((s) => (
              <option key={s} value={s}>{INVOICE_STATUS_LABEL[s]}</option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-2">
          <button
            className="inline-flex items-center rounded-lg border border-surface-200 px-3 py-2.5 text-sm font-semibold hover:bg-surface-50 disabled:opacity-40 dark:border-surface-700 dark:hover:bg-surface-800"
            onClick={exportCsv}
            disabled={invoices.length === 0}
          >
            <Download size={16} className="mr-1.5" /> Exporter
          </button>
          <button className="btn-primary" onClick={() => setEditing({ invoice: null })}>
            <Plus size={16} className="mr-1.5" /> Nouvelle facture
          </button>
        </div>
      </div>

      <div className="card p-0 overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> Chargement…</div>
        ) : invoices.length === 0 ? (
          <div className="py-12 text-center text-sm text-surface-400">Aucune facture pour l’instant.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                  <th className="px-4 py-2">Numéro</th>
                  <th className="px-4 py-2">Étudiant</th>
                  <th className="px-4 py-2">Lignes</th>
                  <th className="px-4 py-2 text-right">Total</th>
                  <th className="px-4 py-2">Échéance</th>
                  <th className="px-4 py-2">Statut</th>
                  <th className="px-4 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                {paged.rows.map((inv) => (
                  <tr key={inv.id}>
                    <td className="px-4 py-2 font-mono text-xs">{inv.invoiceNumber}</td>
                    <td className="px-4 py-2 font-medium">{inv.studentName ?? `#${inv.studentId}`}</td>
                    <td className="px-4 py-2 text-surface-500">
                      <span title={inv.items.map((i) => `${i.description} — ${money(i.amount)}`).join('\n')}>
                        {inv.items.length} ligne{inv.items.length > 1 ? 's' : ''}
                      </span>
                    </td>
                    <td className="px-4 py-2 text-right font-semibold">{money(inv.total)}</td>
                    <td className="px-4 py-2 text-surface-500">{inv.dueDate ?? '—'}</td>
                    <td className="px-4 py-2"><StatusBadge status={inv.status} label={INVOICE_STATUS_LABEL[inv.status]} /></td>
                    <td className="px-4 py-2">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
                          title="Télécharger la facture (PDF)"
                          onClick={() => apiOpenDocumentPdf('student-invoice', { invoiceId: inv.id }).catch((e) => toast((e as Error).message, 'error'))}
                        >
                          <Download size={15} />
                        </button>
                        {inv.status === 'draft' && (
                          <button className="rounded-lg px-3 py-1.5 text-xs font-semibold text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10" onClick={() => setStatus(inv, 'sent')}>
                            <Send size={13} className="mr-1 inline" /> Envoyer
                          </button>
                        )}
                        {inv.status !== 'paid' && inv.status !== 'cancelled' && (
                          <button className="rounded-lg px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 dark:text-emerald-300 dark:hover:bg-emerald-500/10" onClick={() => setStatus(inv, 'paid')}>
                            Marquer payée
                          </button>
                        )}
                        {inv.status !== 'cancelled' && (
                          <button className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800" title="Annuler" onClick={() => setStatus(inv, 'cancelled')}>
                            <Ban size={15} />
                          </button>
                        )}
                        <button className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800" title="Modifier" onClick={() => setEditing({ invoice: inv })}>
                          <Pencil size={15} />
                        </button>
                        <button className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10" title="Supprimer" onClick={() => remove(inv)}>
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager paged={paged} />
      </div>

      {editing && (
        <InvoiceModal
          invoice={editing.invoice}
          onClose={() => setEditing(null)}
          onSaved={async () => { setEditing(null); await reload(); }}
        />
      )}
    </div>
  );
}

/** Create/edit an invoice with dynamically added line items. */
function InvoiceModal({ invoice, onClose, onSaved }: { invoice: Invoice | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [students, setStudents] = useState<Student[]>([]);
  const [studentId, setStudentId] = useState(invoice?.studentId ?? '');
  const [dueDate, setDueDate] = useState(invoice?.dueDate ?? '');
  const [notes, setNotes] = useState(invoice?.notes ?? '');
  const [items, setItems] = useState<Array<{ description: string; amount: string }>>(
    invoice?.items.length ? invoice.items.map((i) => ({ description: i.description, amount: String(i.amount) })) : [{ description: '', amount: '' }],
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Only needed when creating: an existing invoice cannot be re-pointed at
    // another student, so the picker is read-only then and the list is not used.
    if (invoice) return;
    apiListStudents().then(setStudents).catch(() => setStudents([]));
  }, [invoice]);

  const total = items.reduce((s, i) => s + (Number(i.amount) || 0), 0);

  const setItem = (idx: number, patch: Partial<{ description: string; amount: string }>) =>
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const clean = items
      .map((i) => ({ description: i.description.trim(), amount: Number(i.amount) }))
      .filter((i) => i.description && Number.isFinite(i.amount));
    if (!clean.length) { setError('Ajoutez au moins une ligne avec une description et un montant.'); return; }
    if (!invoice && !studentId) { setError('Sélectionnez un étudiant.'); return; }
    setSaving(true);
    try {
      if (invoice) {
        await apiUpdateInvoice(invoice.id, { items: clean, dueDate: dueDate || null, notes: notes.trim() || null });
      } else {
        await apiCreateInvoice({ studentId, items: clean, dueDate: dueDate || null, notes: notes.trim() || undefined });
      }
      toast(invoice ? 'Facture mise à jour' : 'Facture créée', 'success');
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Overlay onClose={onClose}>
      <form onSubmit={submit} className="w-full max-w-2xl space-y-4 rounded-2xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-semibold">{invoice ? `Facture ${invoice.invoiceNumber}` : 'Nouvelle facture'}</h3>
          <button type="button" className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            {invoice ? (
              <>
                <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Étudiant</label>
                <p className="field bg-surface-50 text-surface-500 dark:bg-surface-800">{invoice.studentName ?? `#${invoice.studentId}`}</p>
              </>
            ) : (
              <StudentPicker students={students} value={studentId} onChange={setStudentId} label="Étudiant" placeholder="Nom, e-mail ou code…" required />
            )}
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Échéance</label>
            <input className="field" type="date" value={dueDate ?? ''} onChange={(e) => setDueDate(e.target.value)} />
          </div>
        </div>

        <div className="space-y-2">
          <label className="block text-sm font-medium text-surface-700 dark:text-surface-300">Lignes</label>
          {items.map((it, idx) => (
            <div key={idx} className="flex items-center gap-2">
              <input
                className="field flex-1"
                placeholder="Désignation (ex. Frais de scolarité — S1)"
                value={it.description}
                onChange={(e) => setItem(idx, { description: e.target.value })}
              />
              <input
                className="field w-32"
                type="number"
                step="0.01"
                placeholder="Montant"
                value={it.amount}
                onChange={(e) => setItem(idx, { amount: e.target.value })}
              />
              <button
                type="button"
                className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-red-500 hover:bg-red-50 disabled:opacity-30 dark:hover:bg-red-500/10"
                title="Retirer la ligne"
                disabled={items.length === 1}
                onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
              >
                <Trash2 size={15} />
              </button>
            </div>
          ))}
          <button
            type="button"
            className="inline-flex items-center rounded-lg border border-dashed border-surface-300 px-3 py-2 text-sm font-medium text-surface-600 hover:bg-surface-50 dark:border-surface-700 dark:text-surface-300 dark:hover:bg-surface-800"
            onClick={() => setItems((prev) => [...prev, { description: '', amount: '' }])}
          >
            <Plus size={15} className="mr-1.5" /> Ajouter une ligne
          </button>
        </div>

        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Note (facultative)</label>
          <textarea className="field" rows={2} value={notes ?? ''} onChange={(e) => setNotes(e.target.value)} />
        </div>

        <div className="flex items-center justify-between border-t border-surface-200 pt-4 dark:border-surface-800">
          <div className="text-sm">
            <span className="text-surface-500">Total </span>
            <span className="text-lg font-bold text-surface-900 dark:text-surface-100">{money(total)}</span>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" className="rounded-lg border border-surface-200 px-4 py-2.5 text-sm font-semibold hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800" onClick={onClose}>
              Annuler
            </button>
            <button type="submit" className="btn-primary" disabled={saving}>
              {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null} {invoice ? 'Enregistrer' : 'Créer la facture'}
            </button>
          </div>
        </div>

        {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      </form>
    </Overlay>
  );
}

/* ======================= 1. Liste des frais ======================= */

const FEE_TYPE_LABEL: Record<PaymentFeeType, string> = {
  tuition: 'Tuition',
  registration: 'Registration',
  examination: 'Examination',
  transport: 'Transport',
  lab: 'Lab',
  library: 'Library',
  other: 'Other',
};

function FeesTab() {
  const toast = useToast();
  const [templates, setTemplates] = useState<FeeTemplate[]>([]);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<{ template: FeeTemplate | null } | null>(null);
  const [assigning, setAssigning] = useState<FeeTemplate | null>(null);
  const paged = usePaged(templates);

  async function reload() {
    setLoading(true);
    try {
      const [t, p] = await Promise.all([apiListFeeTemplates(), apiListPrograms()]);
      setTemplates(t);
      setPrograms(p);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { reload(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function remove(tpl: FeeTemplate) {
    if (!window.confirm(`Delete the "${tpl.name}" fee template? Already-assigned fees are not affected.`)) return;
    try {
      await apiDeleteFeeTemplate(tpl.id);
      await reload();
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }

  return (
    <div className="space-y-6">
      <div className="card p-0 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-surface-200 p-4 dark:border-surface-800">
          <div>
            <h3 className="text-sm font-semibold text-surface-800 dark:text-surface-200">Fee templates</h3>
            <p className="text-xs text-surface-500">Registration, tuition, lab, library and other reusable fee amounts. Assign one to stamp out payment rows for students.</p>
          </div>
          <button className="btn-primary" onClick={() => setEditing({ template: null })}>
            <Plus size={16} className="mr-1.5" /> New template
          </button>
        </div>
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> Loading…</div>
        ) : templates.length === 0 ? (
          <div className="py-12 text-center text-sm text-surface-400">No fee templates yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                  <th className="px-4 py-2">Name</th>
                  <th className="px-4 py-2">Type</th>
                  <th className="px-4 py-2">Program</th>
                  <th className="px-4 py-2 text-right">Amount</th>
                  <th className="px-4 py-2">Required</th>
                  <th className="px-4 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                {paged.rows.map((tpl) => (
                  <tr key={tpl.id}>
                    <td className="px-4 py-2 font-medium">{tpl.name}</td>
                    <td className="px-4 py-2 text-surface-500">{FEE_TYPE_LABEL[tpl.feeType]}</td>
                    <td className="px-4 py-2 text-surface-500">{tpl.programName ?? 'All programs'}</td>
                    <td className="px-4 py-2 text-right font-semibold">{money(tpl.amount)}</td>
                    <td className="px-4 py-2 text-surface-500">{tpl.isRequired ? 'Yes' : 'Optional'}</td>
                    <td className="px-4 py-2">
                      <div className="flex items-center justify-end gap-1">
                        <button className="rounded-lg px-3 py-1.5 text-xs font-semibold text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10" onClick={() => setAssigning(tpl)}>
                          Assign
                        </button>
                        <button className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800" title="Edit" onClick={() => setEditing({ template: tpl })}>
                          <Pencil size={15} />
                        </button>
                        <button className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10" title="Delete" onClick={() => remove(tpl)}>
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager paged={paged} />
      </div>

      {editing && (
        <FeeTemplateModal
          template={editing.template}
          programs={programs}
          onClose={() => setEditing(null)}
          onSaved={async () => { setEditing(null); await reload(); }}
        />
      )}
      {assigning && (
        <AssignFeeModal
          template={assigning}
          onClose={() => setAssigning(null)}
          onAssigned={(count) => { setAssigning(null); toast(`Assigned to ${count} student${count === 1 ? '' : 's'}`, 'success'); }}
        />
      )}
    </div>
  );
}

function FeeTemplateModal({
  template,
  programs,
  onClose,
  onSaved,
}: {
  template: FeeTemplate | null;
  programs: Program[];
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const [form, setForm] = useState<FeeTemplateInput>({
    name: template?.name ?? '',
    feeType: template?.feeType ?? 'tuition',
    amount: template?.amount ?? 0,
    programId: template?.programId ?? '',
    isRequired: template?.isRequired ?? true,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof FeeTemplateInput>(k: K, v: FeeTemplateInput[K]) => setForm((f) => ({ ...f, [k]: v }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const amount = Number(form.amount);
      if (!(amount > 0)) throw new Error('Amount must be greater than 0');
      if (!form.name.trim()) throw new Error('Name is required');
      const payload: FeeTemplateInput = {
        name: form.name.trim(),
        feeType: form.feeType,
        amount,
        programId: form.programId || null,
        isRequired: form.isRequired,
      };
      if (template) await apiUpdateFeeTemplate(template.id, payload);
      else await apiCreateFeeTemplate(payload);
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Overlay onClose={onClose}>
      <form onSubmit={onSubmit} className="w-full max-w-md space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{template ? 'Edit fee template' : 'New fee template'}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label="Close"><X size={18} /></button>
        </div>
        <div className="space-y-4">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Name</label>
            <input className="field" value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. Semester 1 tuition" required />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Type</label>
              <select className="field" value={form.feeType} onChange={(e) => set('feeType', e.target.value as PaymentFeeType)}>
                {PAYMENT_FEE_TYPES.map((ft) => <option key={ft} value={ft}>{FEE_TYPE_LABEL[ft]}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Amount (DT)</label>
              <input className="field" type="number" min={0.01} step="0.01" value={form.amount} onChange={(e) => set('amount', Number(e.target.value))} required />
            </div>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Program <span className="text-surface-400">(optional)</span></label>
            <select className="field" value={form.programId ?? ''} onChange={(e) => set('programId', e.target.value)}>
              <option value="">All programs</option>
              {programs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <label className="flex items-center gap-2 text-sm text-surface-700 dark:text-surface-300">
            <input type="checkbox" checked={form.isRequired ?? true} onChange={(e) => set('isRequired', e.target.checked)} />
            Required fee
          </label>
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null} {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </Overlay>
  );
}

function AssignFeeModal({
  template,
  onClose,
  onAssigned,
}: {
  template: FeeTemplate;
  onClose: () => void;
  onAssigned: (count: number) => void;
}) {
  const { academicYearId } = useAcademicYear();
  const [students, setStudents] = useState<Student[]>([]);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dueDate, setDueDate] = useState(today());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiListStudents({ programId: template.programId ?? undefined, academicYearId })
      .then(setStudents)
      .catch(() => setStudents([]));
  }, [template.programId, academicYearId]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return students;
    return students.filter((s) => (s.name ?? '').toLowerCase().includes(q));
  }, [students, query]);

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  async function assign(e: FormEvent) {
    e.preventDefault();
    if (selected.size === 0) { setError('Select at least one student'); return; }
    setSaving(true);
    setError(null);
    try {
      const res = await apiAssignFeeTemplate(template.id, { studentIds: [...selected], dueDate });
      onAssigned(res.created);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Overlay onClose={onClose}>
      <form onSubmit={assign} className="w-full max-w-lg space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold">Assign "{template.name}"</h2>
            <p className="text-xs text-surface-500">{money(template.amount)} · {FEE_TYPE_LABEL[template.feeType]}</p>
          </div>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label="Close"><X size={18} /></button>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Due date</label>
          <input className="field max-w-xs" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} required />
        </div>
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <label className="text-sm font-medium text-surface-700 dark:text-surface-300">Students ({selected.size} selected)</label>
            <div className="flex gap-2 text-xs">
              <button type="button" className="text-brand-700 hover:underline dark:text-brand-300" onClick={() => setSelected(new Set(filtered.map((s) => s.id)))}>Select all</button>
              <button type="button" className="text-surface-500 hover:underline" onClick={() => setSelected(new Set())}>Clear</button>
            </div>
          </div>
          <input className="field mb-2" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search students by name…" />
          <div className="max-h-60 overflow-y-auto rounded-lg border border-surface-200 dark:border-surface-800">
            {filtered.length === 0 ? (
              <p className="p-4 text-center text-sm text-surface-400">No students found.</p>
            ) : (
              filtered.map((s) => (
                <label key={s.id} className="flex cursor-pointer items-center gap-2 border-b border-surface-100 px-3 py-2 text-sm last:border-0 hover:bg-surface-50 dark:border-surface-800/60 dark:hover:bg-surface-800/60">
                  <input type="checkbox" checked={selected.has(s.id)} onChange={() => toggle(s.id)} />
                  {s.name}
                </label>
              ))
            )}
          </div>
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Send size={16} className="mr-1.5" />} {saving ? 'Assigning…' : `Assign to ${selected.size || ''} student${selected.size === 1 ? '' : 's'}`}
          </button>
        </div>
      </form>
    </Overlay>
  );
}

/* ===================== 5. Rapports financiers ===================== */

function monthStart() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}

function ReportsTab() {
  const toast = useToast();
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const [report, setReport] = useState<PaymentReport | null>(null);
  const [payroll, setPayroll] = useState<TeacherPaymentSummary | null>(null);
  const [loading, setLoading] = useState(true);

  async function reload() {
    setLoading(true);
    try {
      const [r, p] = await Promise.all([apiPaymentReport({ from, to }), apiTeacherPaymentSummary()]);
      setReport(r);
      setPayroll(p);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { reload(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const exportCsv = () => {
    if (!report) return;
    downloadCsv('financial-report', report.byDate, [
      { header: 'Date', value: (r) => r.date },
      { header: 'Collected', value: (r) => r.collected },
      { header: 'Spent', value: (r) => r.spent },
      { header: 'Net', value: (r) => r.collected - r.spent },
    ]);
  };

  const maxFeeType = Math.max(1, ...(report?.byFeeType ?? []).map((r) => r.collected));
  const maxExpenseCat = Math.max(1, ...(report?.byExpenseCategory ?? []).map((r) => r.spent));

  return (
    <div className="space-y-6">
      <div className="card flex flex-wrap items-end gap-4">
        <div className="w-44">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">From</label>
          <input className="field" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div className="w-44">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">To</label>
          <input className="field" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        <button className="btn-primary" onClick={reload} disabled={loading}>
          {loading ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null} Apply
        </button>
        <button
          className="inline-flex items-center rounded-lg border border-surface-200 px-3 py-2.5 text-sm font-semibold hover:bg-surface-50 disabled:opacity-40 dark:border-surface-700 dark:hover:bg-surface-800"
          onClick={exportCsv}
          disabled={!report || report.byDate.length === 0}
        >
          <Download size={16} className="mr-1.5" /> Export CSV
        </button>
      </div>

      {report && (
        <>
          <div className="grid gap-4 sm:grid-cols-4">
            <div className="card">
              <p className="text-sm text-surface-500">Income</p>
              <p className="mt-2 text-2xl font-bold text-emerald-600 dark:text-emerald-400">{money(report.incomeTotal)}</p>
            </div>
            <div className="card">
              <p className="text-sm text-surface-500">Expenses</p>
              <p className="mt-2 text-2xl font-bold text-red-600 dark:text-red-400">{money(report.expenseTotal)}</p>
            </div>
            <div className="card">
              <p className="text-sm text-surface-500">Net</p>
              <p className={`mt-2 text-2xl font-bold ${report.netTotal >= 0 ? 'text-brand-700 dark:text-brand-300' : 'text-red-600 dark:text-red-400'}`}>{money(report.netTotal)}</p>
            </div>
            {/**
             * Labelled "all time" on purpose. The three figures beside it are
             * scoped to the From/To pickers above, but `apiTeacherPaymentSummary`
             * accepts only teacherId/academicYearId — there is no date range on
             * that endpoint — so this one is NOT comparable to its neighbours.
             * Unlabelled, a reader adds it to a ranged Expenses figure and gets
             * a number that means nothing. Scoping it properly needs a backend
             * change (a from/to on /teacher-payments/summary), not a frontend one.
             */}
            <div className="card">
              <p className="text-sm text-surface-500">Payroll paid</p>
              <p className="mt-2 text-2xl font-bold text-surface-700 dark:text-surface-200">{money(payroll?.totalPaid ?? 0)}</p>
              <p className="mt-0.5 text-xs text-surface-400">All time — not filtered by the range above</p>
            </div>
          </div>

          {/* Daily cash-flow curve — the same component the dashboard draws, so
              the two surfaces can never render the same range differently. */}
          <div className="card">
            <h3 className="mb-3 text-sm font-semibold text-surface-800 dark:text-surface-200">Recettes et dépenses par jour</h3>
            <CashFlowChart byDate={report.byDate} />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="card space-y-3">
              <h3 className="text-sm font-semibold text-surface-800 dark:text-surface-200">Income by fee type</h3>
              {report.byFeeType.length === 0 ? (
                <p className="text-sm text-surface-400">No income in this range.</p>
              ) : report.byFeeType.map((r) => (
                <div key={r.fee_type}>
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <span className="font-medium text-surface-600 dark:text-surface-300">{FEE_TYPE_LABEL[r.fee_type] ?? r.fee_type}</span>
                    <span className="font-semibold">{money(r.collected)}</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-surface-100 dark:bg-surface-800">
                    <div className="h-full rounded-full bg-emerald-500" style={{ width: `${(r.collected / maxFeeType) * 100}%` }} />
                  </div>
                </div>
              ))}
            </div>
            <div className="card space-y-3">
              <h3 className="text-sm font-semibold text-surface-800 dark:text-surface-200">Expenses by category</h3>
              {report.byExpenseCategory.length === 0 ? (
                <p className="text-sm text-surface-400">No expenses in this range.</p>
              ) : report.byExpenseCategory.map((r) => (
                <div key={r.category}>
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <span className="font-medium capitalize text-surface-600 dark:text-surface-300">{r.category}</span>
                    <span className="font-semibold">{money(r.spent)}</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-surface-100 dark:bg-surface-800">
                    <div className="h-full rounded-full bg-red-500" style={{ width: `${(r.spent / maxExpenseCat) * 100}%` }} />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="card p-0 overflow-hidden">
            <div className="border-b border-surface-200 p-4 dark:border-surface-800">
              <h3 className="text-sm font-semibold text-surface-800 dark:text-surface-200">Daily cash flow</h3>
            </div>
            {report.byDate.length === 0 ? (
              <p className="py-8 text-center text-sm text-surface-400">No activity in this range.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                      <th className="px-4 py-2">Date</th>
                      <th className="px-4 py-2 text-right">Collected</th>
                      <th className="px-4 py-2 text-right">Spent</th>
                      <th className="px-4 py-2 text-right">Net</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                    {report.byDate.map((r) => (
                      <tr key={r.date}>
                        <td className="px-4 py-2">{r.date}</td>
                        <td className="px-4 py-2 text-right text-emerald-600 dark:text-emerald-400">{money(r.collected)}</td>
                        <td className="px-4 py-2 text-right text-red-600 dark:text-red-400">{money(r.spent)}</td>
                        <td className="px-4 py-2 text-right font-semibold">{money(r.collected - r.spent)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/* ======================= Finance template picker ======================= */

const FINANCE_KIND_LABEL: Record<string, string> = {
  'payment-receipt': 'Reçu de paiement',
  'payment-certificate': 'Attestation de paiement',
  invoice: 'Facture (paiement unique)',
  'teacher-payslip': 'Fiche de paie enseignant',
};

/**
 * Which document type wins when several are linked to the same finance
 * pdf_kind — a school with more than one uploaded receipt/invoice/certificate/
 * payslip template picks the one every future recording in Finances uses,
 * instead of the plugin silently choosing whichever type was created first.
 * Hidden entirely for tenants with no usable finance-kind template: a picker
 * offering only "built-in" has nothing to add. Types are managed (uploaded,
 * activated) on the Documents admin page — this is selection only.
 */
function FinanceTemplateSettings({ canEdit }: { canEdit: boolean }) {
  const toast = useToast();
  const { hasFeature } = useSubscription();
  const [types, setTypes] = useState<DocumentType[] | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  // Generate a student's finance documents from here (feedback #503).
  const [students, setStudents] = useState<Student[]>([]);
  const [studentId, setStudentId] = useState('');
  const [generating, setGenerating] = useState<string | null>(null);
  const canCertificate = hasFeature('student-payments');
  const canSheet = hasFeature('cash');
  const canGenerate = canCertificate || canSheet;

  useEffect(() => {
    if (hasFeature('documents')) apiListDocumentTypes().then(setTypes).catch(() => setTypes([]));
    else setTypes([]);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (canGenerate) apiListStudents().then(setStudents).catch(() => setStudents([]));
  }, [canGenerate]);

  async function generate(kind: 'payment-certificate' | 'payment-sheet') {
    if (!studentId) { toast('Sélectionnez d\'abord l\'étudiant concerné', 'error'); return; }
    setGenerating(kind);
    try {
      await apiOpenDocumentPdf(kind, { studentId });
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setGenerating(null);
    }
  }

  async function choose(kind: string, current: DocumentType | undefined, id: string) {
    if (saving || current?.id === id) return;
    setSaving(kind);
    try {
      if (current) await apiSetDocumentTypeFinanceDefault(current.id, false);
      if (id) await apiSetDocumentTypeFinanceDefault(id, true);
      setTypes(await apiListDocumentTypes());
      toast('Modèle mis à jour');
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setSaving(null);
    }
  }

  if (types === null) return null; // no layout flash before the first load resolves
  const byKind = FINANCE_TEMPLATE_KINDS
    .map((kind) => ({
      kind,
      label: FINANCE_KIND_LABEL[kind] ?? kind,
      options: types.filter((t) => t.pdfKind === kind && t.isActive && t.fileType),
    }))
    .filter((k) => k.options.length > 0);
  if (byKind.length === 0 && !canGenerate) return null;

  return (
    <section className="card space-y-3">
      <div>
        <h2 className="flex items-center gap-2 text-base font-semibold"><FileText size={16} /> Modèle de document</h2>
        {canGenerate && <p className="text-sm text-surface-500">Sélectionnez l'étudiant concerné pour générer son attestation de paiement ou sa fiche de paiement.</p>}
        {byKind.length > 0 && (
          <p className="text-sm text-surface-500">
            Quand plusieurs modèles sont liés au même type de document, choisissez celui que chaque
            enregistrement de Finances doit utiliser. « Modèle intégré » revient à la mise en page par défaut.
          </p>
        )}
      </div>
      {canGenerate && (
        <div className="space-y-2 rounded-lg border border-surface-200 p-3 dark:border-surface-700">
          <StudentPicker students={students} value={studentId} onChange={setStudentId} label="Étudiant concerné" placeholder="Nom, e-mail ou code…" />
          <div className="flex flex-wrap gap-2">
            {canCertificate && (
              <button type="button" className="btn-secondary" disabled={generating !== null} onClick={() => generate('payment-certificate')}>
                {generating === 'payment-certificate' ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <FileText size={16} className="mr-1.5" />}
                Attestation de paiement
              </button>
            )}
            {canSheet && (
              <button type="button" className="btn-secondary" disabled={generating !== null} onClick={() => generate('payment-sheet')}>
                {generating === 'payment-sheet' ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <FileText size={16} className="mr-1.5" />}
                Fiche de paiement
              </button>
            )}
          </div>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        {byKind.map(({ kind, label, options }) => {
          const current = options.find((t) => t.isDefaultForFinance);
          return (
            <label key={kind} className="flex flex-col gap-1 text-sm">
              <span className="text-surface-500">{label}</span>
              {canEdit ? (
                <select
                  className="field"
                  value={current?.id ?? ''}
                  disabled={saving === kind}
                  onChange={(e) => choose(kind, current, e.target.value)}
                >
                  <option value="">Modèle intégré (par défaut)</option>
                  {options.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              ) : (
                <span className="font-medium">{current?.name ?? 'Modèle intégré (par défaut)'}</span>
              )}
            </label>
          );
        })}
      </div>
    </section>
  );
}

