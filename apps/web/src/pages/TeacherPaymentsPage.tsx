import { useEffect, useMemo, useState, FormEvent } from 'react';
import {
  Banknote, Plus, Loader2, Pencil, Trash2, ChevronLeft, ChevronRight, X, CheckCircle2, AlertTriangle, Calculator, History, Wallet, Download, Settings2,
} from 'lucide-react';
import {
  apiListTeacherPayments, apiCreateTeacherPayment, apiUpdateTeacherPayment, apiDeleteTeacherPayment,
  apiMarkTeacherPaymentPaid, apiTeacherPaymentSummary, apiCalculateTeacherPayment, apiCalculateTeacherPaymentFromSessions,
  apiSetTeacherRate, apiTeacherCurrentRate, apiTeacherRateHistory,
  apiListFeeConfigurations, apiCreateFeeConfiguration, apiUpdateFeeConfiguration, apiDeleteFeeConfiguration,
  apiListTeachers, apiOpenDocumentPdf,
  TeacherPayment, TeacherPaymentInput, TeacherPaymentStatus, TeacherPaymentSummary, TeacherRate, Teacher,
  TeacherFeeConfiguration, TeacherFeeConfigurationInput, FeeCalculationType, FEE_CALCULATION_TYPES,
  PaymentMethod, PAYMENT_METHODS,
} from '../api';
import { useAcademicYear } from '../academic-year';
import { useSubscription } from '../subscription';
import { useI18n, msg, type TranslationKey } from '../i18n';
import { Badge } from '../components/ui/Badge';
import { Overlay } from '../components/ui/Modal';
import { PageTabs } from '../components/ui/Tabs';
import { money } from '../utils/format';

const PAGE_SIZE = 8;
const today = () => new Date().toISOString().slice(0, 10);
const TEACHER_TYPES = ['permanent', 'vacataire', 'contractuel'] as const;
/** The stored teacher-type slugs (French words, not shown as such). */
const TEACHER_TYPE_LABEL: Record<string, TranslationKey> = {
  permanent: msg('Permanent'),
  vacataire: msg('Part-time'),
  contractuel: msg('Fixed-term'),
};
const CALC_TYPE_LABEL: Record<FeeCalculationType, TranslationKey> = { hourly: msg('Hourly'), monthly: msg('Monthly'), fixed: msg('Fixed') };
/** The validation message per calculation type — one sentence each, so French can name the right figure. */
const CALC_TYPE_RATE_ERROR: Record<FeeCalculationType, TranslationKey> = {
  hourly: msg('Enter an hourly rate greater than 0'),
  monthly: msg('Enter a monthly rate greater than 0'),
  fixed: msg('Enter a fixed rate greater than 0'),
};

const PAYMENT_METHOD_LABEL: Record<string, TranslationKey> = {
  cash: msg('method::Cash'),
  cheque: msg('Cheque'),
  bank_transfer: msg('Bank transfer'),
  versement: msg('Bank deposit'),
  western_union: msg('Western Union'),
  mobile_money: msg('Mobile money'),
  card: msg('Card'),
};


/**
 * Teacher Payments — two tabs:
 *   • Payments: paginated list (teacher, period, hours, amount, colour-coded
 *     status), teacher + status filters, a summary bar, a create/edit modal with
 *     an Auto-calculate button (hours × current rate), mark-paid, and delete.
 *   • Rates: each teacher's current hourly rate, with set-rate + rate-history.
 */
/** See PaymentsPage — `embedded` drops the duplicate heading inside Finances. */
export function TeacherPaymentsPage({ embedded = false }: { embedded?: boolean } = {}) {
  const { t } = useI18n();
  const [tab, setTab] = useState<'payments' | 'rates' | 'fee-configs'>('payments');
  return (
    <div className={embedded ? 'space-y-6' : 'mx-auto max-w-6xl space-y-6'}>
      {!embedded && (
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t('Teacher Payments')}</h1>
        <p className="mt-1 text-surface-500">{t('Configure hourly rates and record teacher honoraria for teaching periods.')}</p>
      </div>
      )}
      {/* Nested inside Finances → PageTabs falls back to the horizontal row
          there, and paints the rail only when this page is reached directly. */}
      <PageTabs
        label={t('Teacher payment sections')}
        value={tab}
        onChange={setTab}
        tabs={[
          { key: 'payments' as const, label: t('Payments'), icon: <Wallet size={16} /> },
          { key: 'rates' as const, label: t('Rates'), icon: <Banknote size={16} /> },
          { key: 'fee-configs' as const, label: t('Fee Configs'), icon: <Settings2 size={16} /> },
        ]}
      >
        {tab === 'payments' ? <PaymentsTab /> : tab === 'rates' ? <RatesTab /> : <FeeConfigsTab />}
      </PageTabs>
    </div>
  );
}

/* ============================ Payments tab ============================ */

function PaymentsTab() {
  // Writes on this module are gated server-side by @Feature('teacher-payments')
  // (the role's `write` list), NOT by @Roles — so `canWrite` alone is the
  // matching client check. This page previously had NO gate at all: a
  // read-only role saw Record Payment, Mark paid, Edit, Delete, Set rate and
  // every fee-config control, and each one 403'd on click.
  const mayWrite = useSubscription().canWrite('teacher-payments');
  const { t, plural } = useI18n();

  // Payments are scoped to the header's selected year.
  const { academicYearId } = useAcademicYear();
  const [payments, setPayments] = useState<TeacherPayment[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [summary, setSummary] = useState<TeacherPaymentSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  const [filterStatus, setFilterStatus] = useState<'' | TeacherPaymentStatus>('');
  const [filterTeacher, setFilterTeacher] = useState('');

  const [editing, setEditing] = useState<{ payment: TeacherPayment | null } | null>(null);
  const [deleting, setDeleting] = useState<TeacherPayment | null>(null);
  const [marking, setMarking] = useState<TeacherPayment | null>(null);

  useEffect(() => {
    apiListTeachers({ academicYearId }).then(setTeachers).catch(() => setTeachers([]));
  }, [academicYearId]);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      const [list, sum] = await Promise.all([
        apiListTeacherPayments({ status: filterStatus || undefined, teacherId: filterTeacher || undefined, academicYearId }),
        apiTeacherPaymentSummary(filterTeacher || undefined, academicYearId),
      ]);
      setPayments(list);
      setSummary(sum);
      setPage(1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    reload();
  }, [filterStatus, filterTeacher, academicYearId]); // eslint-disable-line react-hooks/exhaustive-deps

  const pageCount = Math.max(1, Math.ceil(payments.length / PAGE_SIZE));
  const current = useMemo(() => payments.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), [payments, page]);

  async function onDeleteConfirmed() {
    if (!deleting) return;
    try {
      await apiDeleteTeacherPayment(deleting.id);
      setDeleting(null);
      await reload();
    } catch (e) {
      setError((e as Error).message);
      setDeleting(null);
    }
  }
  async function onMarkConfirmed() {
    if (!marking) return;
    try {
      await apiMarkTeacherPaymentPaid(marking.id);
      setMarking(null);
      await reload();
    } catch (e) {
      setError((e as Error).message);
      setMarking(null);
    }
  }

  return (
    <div className="space-y-6">
      {mayWrite && (
        <div className="flex items-center justify-end">
          <button className="btn-primary" onClick={() => setEditing({ payment: null })}>
            <Plus size={16} className="mr-1.5" /> {t('Record Payment')}
          </button>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-3">
        <SummaryCard label={filterTeacher ? t('Unpaid (teacher)') : t('Total unpaid')} value={money(summary?.totalUnpaid ?? 0)} tone="red" />
        <SummaryCard label={filterTeacher ? t('Paid (teacher)') : t('Total paid')} value={money(summary?.totalPaid ?? 0)} tone="green" />
        <SummaryCard label={t('Pending')} value={String(summary?.pendingCount ?? 0)} tone="amber" />
      </div>

      <div className="card flex flex-wrap items-end gap-4">
        <div className="min-w-[200px] flex-1">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Teacher')}</label>
          <select className="field" value={filterTeacher} onChange={(e) => setFilterTeacher(e.target.value)}>
            <option value="">{t('All teachers')}</option>
            {teachers.map((tc) => (
              <option key={tc.id} value={tc.id}>{tc.name}</option>
            ))}
          </select>
        </div>
        <div className="min-w-[160px]">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Status')}</label>
          <select className="field" value={filterStatus} onChange={(e) => setFilterStatus(e.target.value as '' | TeacherPaymentStatus)}>
            <option value="">{t('All statuses')}</option>
            <option value="unpaid">{t('Unpaid')}</option>
            <option value="paid">{t('Paid')}</option>
          </select>
        </div>
        {(filterStatus || filterTeacher) && (
          <button className="rounded-lg px-3 py-2.5 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={() => { setFilterStatus(''); setFilterTeacher(''); }}>
            {t('Clear')}
          </button>
        )}
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      <div className="card p-0 overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
        ) : payments.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center"><Wallet size={26} className="text-surface-400" /><p className="text-sm text-surface-500">{t('No teacher payments recorded.')}</p></div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                    <th className="px-4 py-3 font-medium">{t('Teacher')}</th>
                    <th className="px-4 py-3 font-medium">{t('Period')}</th>
                    <th className="px-4 py-3 font-medium">{t('Hours')}</th>
                    <th className="px-4 py-3 font-medium">{t('Amount')}</th>
                    <th className="px-4 py-3 font-medium">{t('Method')}</th>
                    <th className="px-4 py-3 font-medium">{t('Status')}</th>
                    <th className="px-4 py-3 font-medium text-right">{t('Actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {current.map((p) => (
                    <tr key={p.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                      <td className="px-4 py-3 font-medium">
                        {p.teacherName ?? <span className="text-surface-400">#{p.teacherId}</span>}
                        {p.description && <span className="block text-xs font-normal text-surface-400">{p.description}</span>}
                      </td>
                      <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{p.periodStart} → {p.periodEnd}</td>
                      <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{p.totalHours}</td>
                      <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{money(p.amount)}</td>
                      <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{PAYMENT_METHOD_LABEL[p.paymentMethod] ? t(PAYMENT_METHOD_LABEL[p.paymentMethod]) : p.paymentMethod}</td>
                      <td className="px-4 py-3"><StatusBadge status={p.status} /></td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1">
                          <button className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800" title={t('Payslip (PDF)')} onClick={() => apiOpenDocumentPdf('teacher-payslip', { paymentId: p.id }).catch((e) => setError((e as Error).message))}>
                            <Download size={15} />
                          </button>
                          {mayWrite && p.status !== 'paid' && (
                            <button className="btn-icon text-emerald-600 hover:bg-emerald-50 hover:text-emerald-700 dark:hover:bg-emerald-500/10" title={t('Mark paid')} aria-label={t('Mark payment as paid: {name}', { name: p.teacherName ?? p.teacherId })} onClick={() => setMarking(p)}>
                              <CheckCircle2 size={16} />
                            </button>
                          )}
                          {mayWrite && (
                            <>
                              <button className="btn-icon" title={t('Edit')} aria-label={t('Edit payment: {name}', { name: p.teacherName ?? p.teacherId })} onClick={() => setEditing({ payment: p })}>
                                <Pencil size={15} />
                              </button>
                              <button className="btn-icon text-red-500 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10" title={t('Delete')} aria-label={t('Delete payment: {name}', { name: p.teacherName ?? p.teacherId })} onClick={() => setDeleting(p)}>
                                <Trash2 size={15} />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex items-center justify-between border-t border-surface-200 px-4 py-3 text-sm text-surface-500 dark:border-surface-800">
              <span>{plural(payments.length, { one: '{count} payment · page {page} of {pages}', other: '{count} payments · page {page} of {pages}' }, { page, pages: pageCount })}</span>
              <div className="flex items-center gap-1">
                <button className="grid h-8 w-8 place-items-center rounded-lg hover:bg-surface-100 disabled:opacity-40 dark:hover:bg-surface-800" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}><ChevronLeft size={16} /></button>
                <button className="grid h-8 w-8 place-items-center rounded-lg hover:bg-surface-100 disabled:opacity-40 dark:hover:bg-surface-800" disabled={page >= pageCount} onClick={() => setPage((p) => Math.min(pageCount, p + 1))}><ChevronRight size={16} /></button>
              </div>
            </div>
          </>
        )}
      </div>

      {editing && <PaymentModal payment={editing.payment} teachers={teachers} academicYearId={academicYearId} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await reload(); }} />}
      {deleting && <ConfirmDelete payment={deleting} onCancel={() => setDeleting(null)} onConfirm={onDeleteConfirmed} />}
      {marking && <ConfirmMarkPaid payment={marking} onCancel={() => setMarking(null)} onConfirm={onMarkConfirmed} />}
    </div>
  );
}

function SummaryCard({ label, value, tone }: { label: string; value: string; tone: 'amber' | 'green' | 'red' }) {
  const tones: Record<string, string> = {
    amber: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
    green: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300',
    red: 'bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300',
  };
  return (
    <div className="card">
      <p className="text-sm text-surface-500">{label}</p>
      <p className="mt-2"><span className={`inline-block rounded-md px-2 py-0.5 text-xl font-bold ${tones[tone]}`}>{value}</span></p>
    </div>
  );
}

function StatusBadge({ status }: { status: TeacherPaymentStatus }) {
  const { t } = useI18n();
  // `unpaid` is a WARNING, not a danger: it means "not settled yet", which is
  // the normal state of a fresh honorarium. Red is reserved for overdue, and
  // rendering unpaid in red here contradicted PaymentsPage one tab away.
  return <Badge tone={status === 'paid' ? 'success' : 'warning'}>{status === 'paid' ? t('Paid') : t('Unpaid')}</Badge>;
}

function PaymentModal({ payment, teachers, academicYearId, onClose, onSaved }: { payment: TeacherPayment | null; teachers: Teacher[]; academicYearId?: string; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const [form, setForm] = useState<TeacherPaymentInput>({
    teacherId: payment?.teacherId ?? '',
    amount: payment?.amount ?? 0,
    periodStart: payment?.periodStart ?? today(),
    periodEnd: payment?.periodEnd ?? today(),
    totalHours: payment?.totalHours ?? 0,
    description: payment?.description ?? '',
    status: payment?.status ?? 'unpaid',
    paymentMethod: payment?.paymentMethod ?? 'cash',
    invoiceNumber: payment?.invoiceNumber ?? '',
    ratePerHour: payment?.ratePerHour ?? null,
    deductions: payment?.deductions ?? 0,
    academicYearId,
  });
  const [saving, setSaving] = useState(false);
  const [calculating, setCalculating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const { t, rich } = useI18n();
  const set = <K extends keyof TeacherPaymentInput>(k: K, v: TeacherPaymentInput[K]) => setForm((f) => ({ ...f, [k]: v }));

  async function autoCalc(source: 'plan' | 'sessions' = 'plan') {
    setError(null);
    setHint(null);
    if (!form.teacherId) { setError(t('Select a teacher first')); return; }
    if (!(form.periodStart < form.periodEnd)) { setError(t('Period start must be before period end')); return; }
    setCalculating(true);
    try {
      const calc = source === 'sessions'
        ? await apiCalculateTeacherPaymentFromSessions(form.teacherId, form.periodStart, form.periodEnd)
        : await apiCalculateTeacherPayment({ teacherId: form.teacherId, periodStart: form.periodStart, periodEnd: form.periodEnd });
      setForm((f) => ({ ...f, totalHours: calc.totalHours, amount: calc.amount, ratePerHour: calc.ratePerHour }));
      const figures = { hours: calc.totalHours, rate: money(calc.ratePerHour), amount: money(calc.amount) };
      setHint(calc.ratePerHour > 0
        ? source === 'sessions' ? t('{hours} h (clocked) × {rate}/h = {amount}', figures) : t('{hours} h × {rate}/h = {amount}', figures)
        : t('No current rate set for this teacher — set one in the Rates tab.'));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setCalculating(false);
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const amount = Number(form.amount);
      if (!(amount > 0)) throw new Error(t('Amount must be greater than 0'));
      if (!form.teacherId) throw new Error(t('Please select a teacher'));
      if (!(form.periodStart < form.periodEnd)) throw new Error(t('Period start must be before period end'));
      const payload: TeacherPaymentInput = {
        teacherId: form.teacherId,
        amount,
        periodStart: form.periodStart,
        periodEnd: form.periodEnd,
        totalHours: Number(form.totalHours) || 0,
        description: (form.description ?? '').toString().trim() || null,
        status: form.status,
        paymentMethod: form.paymentMethod,
        ratePerHour: form.ratePerHour && Number(form.ratePerHour) > 0 ? Number(form.ratePerHour) : null,
        deductions: Number(form.deductions) || 0,
        academicYearId,
      };
      // An empty invoice number lets the server generate one (TP-YYYY-######).
      if ((form.invoiceNumber ?? '').trim()) payload.invoiceNumber = form.invoiceNumber!.trim();
      if (payment) await apiUpdateTeacherPayment(payment.id, payload);
      else await apiCreateTeacherPayment({ ...payload, description: payload.description ?? undefined, academicYearId });
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Overlay onClose={onClose}>
      <form onSubmit={onSubmit} className="w-full max-w-lg space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{payment ? t('Edit payment') : t('Record teacher payment')}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label={t('Close')}><X size={18} /></button>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Teacher')}</label>
            <select className="field" value={form.teacherId} onChange={(e) => set('teacherId', e.target.value)} required>
              <option value="">{t('Select a teacher…')}</option>
              {teachers.map((tc) => (<option key={tc.id} value={tc.id}>{tc.name}</option>))}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Period start')}</label>
            <input className="field" type="date" value={form.periodStart} onChange={(e) => set('periodStart', e.target.value)} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Period end')}</label>
            <input className="field" type="date" value={form.periodEnd} onChange={(e) => set('periodEnd', e.target.value)} required />
          </div>
          <div className="sm:col-span-2">
            <button type="button" className="inline-flex items-center gap-1.5 rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-sm font-medium text-brand-700 hover:bg-brand-100 disabled:opacity-60 dark:border-brand-500/30 dark:bg-brand-500/10 dark:text-brand-300" onClick={() => autoCalc('plan')} disabled={calculating}>
              {calculating ? <Loader2 size={15} className="animate-spin" /> : <Calculator size={15} />} {t('Auto-calculate from hours × rate')}
            </button>
            <button type="button" className="ml-2 inline-flex items-center gap-1.5 rounded-lg border border-surface-200 px-3 py-2 text-sm font-medium text-surface-600 hover:bg-surface-50 disabled:opacity-60 dark:border-surface-700 dark:text-surface-300 dark:hover:bg-surface-800" onClick={() => autoCalc('sessions')} disabled={calculating}>
              {calculating ? <Loader2 size={15} className="animate-spin" /> : <Calculator size={15} />} {t('From clocked sessions')}
            </button>
            {hint && <p className="mt-1.5 text-xs text-surface-500">{hint}</p>}
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Total hours')}</label>
            <input className="field" type="number" min={0} step="0.5" value={form.totalHours} onChange={(e) => set('totalHours', Number(e.target.value))} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Amount (DT)')}</label>
            <input className="field" type="number" min={0.01} step="0.01" value={form.amount} onChange={(e) => set('amount', Number(e.target.value))} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Deductions (DT)')}</label>
            <input className="field" type="number" min={0} step="0.01" value={form.deductions} onChange={(e) => set('deductions', Number(e.target.value))} placeholder="0" />
            {/* Amount is the GROSS figure; net is derived server-side. Showing the
                arithmetic here stops anyone entering the net into Amount. */}
            <p className="mt-1.5 text-xs text-surface-500">
              {t('Net to pay: {amount}', { amount: money(Math.max(0, (Number(form.amount) || 0) - (Number(form.deductions) || 0))) })}
            </p>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Rate / hour (DT)')}</label>
            <input className="field" type="number" min={0} step="0.01" value={form.ratePerHour ?? ''} onChange={(e) => set('ratePerHour', Number(e.target.value))} placeholder={t('Snapshot (auto-fills from Auto-calculate)')} />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Payment method')}</label>
            <select className="field" value={form.paymentMethod} onChange={(e) => set('paymentMethod', e.target.value as PaymentMethod)}>
              {PAYMENT_METHODS.map((m) => (
                <option key={m} value={m}>{t(PAYMENT_METHOD_LABEL[m])}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Status')}</label>
            <select className="field" value={form.status} onChange={(e) => set('status', e.target.value as TeacherPaymentStatus)}>
              <option value="unpaid">{t('Unpaid')}</option>
              <option value="paid">{t('Paid')}</option>
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
              {rich('Payslip number <hint>(blank = auto)</hint>', { hint: (c) => <span className="text-surface-400">{c}</span> })}
            </label>
            <input className="field" value={form.invoiceNumber ?? ''} onChange={(e) => set('invoiceNumber', e.target.value)} placeholder="TP-2026-000045" translate="no" />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{rich('Description <hint>(optional)</hint>', { hint: (c) => <span className="text-surface-400">{c}</span> })}</label>
            <input className="field" value={form.description ?? ''} onChange={(e) => set('description', e.target.value)} placeholder={t('e.g. September honorarium')} />
          </div>
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>{t('Cancel')}</button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}
            {saving ? t('Saving…') : payment ? t('Save changes') : t('Record payment')}
          </button>
        </div>
      </form>
    </Overlay>
  );
}

/* ============================== Rates tab ============================== */

function RatesTab() {
  // Writes on this module are gated server-side by @Feature('teacher-payments')
  // (the role's `write` list), NOT by @Roles — so `canWrite` alone is the
  // matching client check. This page previously had NO gate at all: a
  // read-only role saw Record Payment, Mark paid, Edit, Delete, Set rate and
  // every fee-config control, and each one 403'd on click.
  const mayWrite = useSubscription().canWrite('teacher-payments');
  const { academicYearId } = useAcademicYear();
  const { t } = useI18n();

  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [rates, setRates] = useState<Record<string, TeacherRate | null>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Teacher | null>(null);
  const [history, setHistory] = useState<Teacher | null>(null);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      const ts = await apiListTeachers({ academicYearId });
      setTeachers(ts);
      const entries = await Promise.all(ts.map(async (t) => [t.id, await apiTeacherCurrentRate(t.id).catch(() => null)] as const));
      setRates(Object.fromEntries(entries));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { reload(); }, [academicYearId]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="space-y-6">
      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
      <div className="card p-0 overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
        ) : teachers.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center"><Banknote size={26} className="text-surface-400" /><p className="text-sm text-surface-500">{t('No teachers yet. Add teachers first.')}</p></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                  <th className="px-4 py-3 font-medium">{t('Teacher')}</th>
                  <th className="px-4 py-3 font-medium">{t('Current rate')}</th>
                  <th className="px-4 py-3 font-medium">{t('Effective')}</th>
                  <th className="px-4 py-3 font-medium text-right">{t('Actions')}</th>
                </tr>
              </thead>
              <tbody>
                {teachers.map((tc) => {
                  const r = rates[tc.id];
                  return (
                    <tr key={tc.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                      <td className="px-4 py-3 font-medium">{tc.name}</td>
                      <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{r ? t('{amount}/h', { amount: money(r.ratePerHour) }) : <span className="text-surface-400">{t('Not set')}</span>}</td>
                      <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{r?.effectiveDate ?? '—'}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-2">
                          {mayWrite && (
                            <button className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-brand-700 transition hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/50 dark:text-brand-300 dark:hover:bg-brand-500/10" onClick={() => setEditing(tc)}>{t('Set rate')}</button>
                          )}
                          <button className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={() => setHistory(tc)}><History size={13} /> {t('History')}</button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {editing && <RateModal teacher={editing} current={rates[editing.id] ?? null} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await reload(); }} />}
      {history && <RateHistoryModal teacher={history} onClose={() => setHistory(null)} />}
    </div>
  );
}

function RateModal({ teacher, current, onClose, onSaved }: { teacher: Teacher; current: TeacherRate | null; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const [ratePerHour, setRate] = useState<number>(current?.ratePerHour ?? 0);
  const [effectiveDate, setEffectiveDate] = useState<string>(today());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { t } = useI18n();

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (!(Number(ratePerHour) > 0)) throw new Error(t('Rate must be greater than 0'));
      await apiSetTeacherRate({ teacherId: teacher.id, ratePerHour: Number(ratePerHour), effectiveDate });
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
          <h2 className="text-lg font-semibold">{t('Set rate — {name}', { name: teacher.name })}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label={t('Close')}><X size={18} /></button>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Rate / hour (DT)')}</label>
            <input className="field" type="number" min={0.01} step="0.01" value={ratePerHour} onChange={(e) => setRate(Number(e.target.value))} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Effective date')}</label>
            <input className="field" type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} required />
          </div>
        </div>
        <p className="text-xs text-surface-500">{t('Setting a rate for a new date keeps history; the same date updates that entry.')}</p>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>{t('Cancel')}</button>
          <button type="submit" className="btn-primary" disabled={saving}>{saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}{saving ? t('Saving…') : t('Save rate')}</button>
        </div>
      </form>
    </Overlay>
  );
}

function RateHistoryModal({ teacher, onClose }: { teacher: Teacher; onClose: () => void }) {
  const [rates, setRates] = useState<TeacherRate[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { t } = useI18n();
  useEffect(() => {
    apiTeacherRateHistory(teacher.id).then(setRates).catch((e) => setError((e as Error).message));
  }, [teacher.id]);
  return (
    <Overlay onClose={onClose}>
      <div className="w-full max-w-md space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{t('Rate history — {name}', { name: teacher.name })}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label={t('Close')}><X size={18} /></button>
        </div>
        {error ? (
          <p className="text-sm text-red-600">{error}</p>
        ) : !rates ? (
          <div className="flex items-center gap-2 py-6 text-surface-500"><Loader2 size={16} className="animate-spin" /> {t('Loading…')}</div>
        ) : rates.length === 0 ? (
          <p className="py-6 text-center text-sm text-surface-500">{t('No rates set yet.')}</p>
        ) : (
          <ul className="divide-y divide-surface-100 dark:divide-surface-800">
            {rates.map((r) => (
              <li key={r.id} className="flex items-center justify-between py-2.5 text-sm">
                <span className="font-medium">{t('{amount}/h', { amount: money(r.ratePerHour) })}</span>
                <span className="text-surface-500">{t('from {date}', { date: r.effectiveDate })}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Overlay>
  );
}

/* ======================== Fee Configurations tab ======================== */

/**
 * Reusable, named pay-rate templates (e.g. "Vacataire — Doctorat", hourly,
 * a rate) — distinct from the Rates tab's per-teacher rate history. iteam
 * parity (database-parity-report.md §C.3).
 */
function FeeConfigsTab() {
  // Writes on this module are gated server-side by @Feature('teacher-payments')
  // (the role's `write` list), NOT by @Roles — so `canWrite` alone is the
  // matching client check. This page previously had NO gate at all: a
  // read-only role saw Record Payment, Mark paid, Edit, Delete, Set rate and
  // every fee-config control, and each one 403'd on click.
  const mayWrite = useSubscription().canWrite('teacher-payments');
  const { t, rich } = useI18n();

  const [configs, setConfigs] = useState<TeacherFeeConfiguration[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ config: TeacherFeeConfiguration | null } | null>(null);
  const [deleting, setDeleting] = useState<TeacherFeeConfiguration | null>(null);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      setConfigs(await apiListFeeConfigurations());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { reload(); }, []);

  async function onDeleteConfirmed() {
    if (!deleting) return;
    try {
      await apiDeleteFeeConfiguration(deleting.id);
      setDeleting(null);
      await reload();
    } catch (e) {
      setError((e as Error).message);
      setDeleting(null);
    }
  }

  function rateOf(c: TeacherFeeConfiguration): string {
    const v = c.calculationType === 'hourly' ? c.hourlyRate : c.calculationType === 'monthly' ? c.monthlySalary : c.fixedAmount;
    if (v == null) return '—';
    return c.calculationType === 'hourly' ? t('{amount}/h', { amount: money(v) }) : c.calculationType === 'monthly' ? t('{amount}/mo', { amount: money(v) }) : money(v);
  }

  return (
    <div className="space-y-6">
      <div className={mayWrite ? 'flex items-center justify-end' : 'hidden'}>
        <button className="btn-primary" onClick={() => setEditing({ config: null })}>
          <Plus size={16} className="mr-1.5" /> {t('New configuration')}
        </button>
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      <div className="card p-0 overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
        ) : configs.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <Settings2 size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">{t('No fee configurations yet.')}</p>
            <p className="text-xs text-surface-400">{t('Define reusable pay-rate templates by qualification or teacher type.')}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                  <th className="px-4 py-3 font-medium">{t('Name')}</th>
                  <th className="px-4 py-3 font-medium">{t('Type')}</th>
                  <th className="px-4 py-3 font-medium">{t('Rate')}</th>
                  <th className="px-4 py-3 font-medium">{t('Matches')}</th>
                  <th className="px-4 py-3 font-medium">{t('Status')}</th>
                  <th className="px-4 py-3 font-medium text-right">{t('Actions')}</th>
                </tr>
              </thead>
              <tbody>
                {configs.map((c) => (
                  <tr key={c.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                    <td className="px-4 py-3 font-medium">
                      {c.name}
                      {c.description && <span className="block text-xs font-normal text-surface-400">{c.description}</span>}
                    </td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{CALC_TYPE_LABEL[c.calculationType] ? t(CALC_TYPE_LABEL[c.calculationType]) : c.calculationType}</td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{rateOf(c)}</td>
                    <td className="px-4 py-3 text-surface-600 dark:text-surface-300">
                      {[c.qualification, c.teacherType && TEACHER_TYPE_LABEL[c.teacherType] ? t(TEACHER_TYPE_LABEL[c.teacherType]) : c.teacherType].filter(Boolean).join(' · ') || <span className="text-surface-400">{t('Any')}</span>}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-block rounded-md px-2 py-0.5 text-xs font-semibold ${c.isActive ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300' : 'bg-surface-100 text-surface-500 dark:bg-surface-800 dark:text-surface-400'}`}>
                        {c.isActive ? t('Active') : t('Inactive')}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1">
                        {mayWrite && (
                        <>
                        <button className="btn-icon" title={t('Edit')} aria-label={t('Edit fee configuration')} onClick={() => setEditing({ config: c })}>
                          <Pencil size={15} />
                        </button>
                        <button className="btn-icon text-red-500 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10" title={t('Delete')} aria-label={t('Delete fee configuration')} onClick={() => setDeleting(c)}>
                          <Trash2 size={15} />
                        </button>
                        </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {editing && <FeeConfigModal config={editing.config} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await reload(); }} />}
      {deleting && (
        <Overlay onClose={() => setDeleting(null)}>
          <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
            <h2 className="flex items-center gap-2 text-lg font-semibold"><AlertTriangle size={18} className="text-red-500" /> {t('Delete configuration?')}</h2>
            <p className="text-sm text-surface-600 dark:text-surface-300">
              {rich('This removes <b>{name}</b>. Teacher payments already recorded are unaffected.', { b: (c) => <span className="font-medium">{c}</span>, name: deleting.name })}
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={() => setDeleting(null)}>{t('Cancel')}</button>
              <button className="inline-flex items-center rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700" onClick={onDeleteConfirmed}>
                <Trash2 size={16} className="mr-1.5" /> {t('Delete')}
              </button>
            </div>
          </div>
        </Overlay>
      )}
    </div>
  );
}

function FeeConfigModal({ config, onClose, onSaved }: { config: TeacherFeeConfiguration | null; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const [form, setForm] = useState<TeacherFeeConfigurationInput>({
    name: config?.name ?? '',
    description: config?.description ?? '',
    calculationType: config?.calculationType ?? 'hourly',
    qualification: config?.qualification ?? '',
    teacherType: config?.teacherType ?? '',
    hourlyRate: config?.hourlyRate ?? null,
    monthlySalary: config?.monthlySalary ?? null,
    fixedAmount: config?.fixedAmount ?? null,
    isActive: config?.isActive ?? true,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { t, rich } = useI18n();
  const set = <K extends keyof TeacherFeeConfigurationInput>(k: K, v: TeacherFeeConfigurationInput[K]) => setForm((f) => ({ ...f, [k]: v }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (!form.name.trim()) throw new Error(t('Name is required'));
      const rateField = form.calculationType === 'hourly' ? form.hourlyRate : form.calculationType === 'monthly' ? form.monthlySalary : form.fixedAmount;
      if (!(Number(rateField) > 0)) throw new Error(t(CALC_TYPE_RATE_ERROR[form.calculationType]));
      const payload: TeacherFeeConfigurationInput = {
        name: form.name.trim(),
        description: (form.description ?? '').toString().trim() || null,
        calculationType: form.calculationType,
        qualification: (form.qualification ?? '').toString().trim() || null,
        teacherType: (form.teacherType ?? '').toString().trim() || null,
        hourlyRate: form.calculationType === 'hourly' ? Number(form.hourlyRate) : null,
        monthlySalary: form.calculationType === 'monthly' ? Number(form.monthlySalary) : null,
        fixedAmount: form.calculationType === 'fixed' ? Number(form.fixedAmount) : null,
        isActive: form.isActive,
      };
      if (config) await apiUpdateFeeConfiguration(config.id, payload);
      else await apiCreateFeeConfiguration(payload);
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Overlay onClose={onClose}>
      <form onSubmit={onSubmit} className="w-full max-w-lg space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{config ? t('Edit configuration') : t('New fee configuration')}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label={t('Close')}><X size={18} /></button>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Name')}</label>
            <input className="field" value={form.name} onChange={(e) => set('name', e.target.value)} placeholder={t('e.g. Part-time — PhD')} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Calculation type')}</label>
            <select className="field" value={form.calculationType} onChange={(e) => set('calculationType', e.target.value as FeeCalculationType)}>
              {FEE_CALCULATION_TYPES.map((ct) => (<option key={ct} value={ct}>{t(CALC_TYPE_LABEL[ct])}</option>))}
            </select>
          </div>
          {form.calculationType === 'hourly' && (
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Rate / hour (DT)')}</label>
              <input className="field" type="number" min={0.01} step="0.01" value={form.hourlyRate ?? ''} onChange={(e) => set('hourlyRate', Number(e.target.value))} required />
            </div>
          )}
          {form.calculationType === 'monthly' && (
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Monthly salary (DT)')}</label>
              <input className="field" type="number" min={0.01} step="0.01" value={form.monthlySalary ?? ''} onChange={(e) => set('monthlySalary', Number(e.target.value))} required />
            </div>
          )}
          {form.calculationType === 'fixed' && (
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Fixed amount (DT)')}</label>
              <input className="field" type="number" min={0.01} step="0.01" value={form.fixedAmount ?? ''} onChange={(e) => set('fixedAmount', Number(e.target.value))} required />
            </div>
          )}
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{rich('Teacher type <hint>(optional)</hint>', { hint: (c) => <span className="text-surface-400">{c}</span> })}</label>
            <select className="field" value={form.teacherType ?? ''} onChange={(e) => set('teacherType', e.target.value)}>
              <option value="">{t('Any')}</option>
              {TEACHER_TYPES.map((tt) => (<option key={tt} value={tt} className="capitalize">{t(TEACHER_TYPE_LABEL[tt])}</option>))}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{rich('Qualification <hint>(optional)</hint>', { hint: (c) => <span className="text-surface-400">{c}</span> })}</label>
            <input className="field" value={form.qualification ?? ''} onChange={(e) => set('qualification', e.target.value)} placeholder={t('e.g. Doctor')} />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{rich('Description <hint>(optional)</hint>', { hint: (c) => <span className="text-surface-400">{c}</span> })}</label>
            <input className="field" value={form.description ?? ''} onChange={(e) => set('description', e.target.value)} />
          </div>
          <label className="flex items-center gap-2 text-sm text-surface-700 dark:text-surface-300">
            <input type="checkbox" className="h-4 w-4 rounded border-surface-300" checked={form.isActive ?? true} onChange={(e) => set('isActive', e.target.checked)} />
            {t('Active')}
          </label>
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>{t('Cancel')}</button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}
            {saving ? t('Saving…') : config ? t('Save changes') : t('Create configuration')}
          </button>
        </div>
      </form>
    </Overlay>
  );
}

/* ============================ shared modals ============================ */

function ConfirmMarkPaid({ payment, onCancel, onConfirm }: { payment: TeacherPayment; onCancel: () => void; onConfirm: () => void | Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const { t, rich } = useI18n();
  const strong = (c: React.ReactNode) => <span className="font-medium">{c}</span>;
  return (
    <Overlay onClose={onCancel}>
      <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <h2 className="text-lg font-semibold">{t('Mark as paid?')}</h2>
        <p className="text-sm text-surface-600 dark:text-surface-300">
          {payment.teacherName
            ? rich('Mark <b>{amount}</b> for <b>{name}</b> as paid today.', { b: strong, amount: money(payment.amount), name: payment.teacherName })
            : rich('Mark <b>{amount}</b> as paid today.', { b: strong, amount: money(payment.amount) })}
        </p>
        <div className="flex justify-end gap-2 pt-2">
          <button className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onCancel} disabled={busy}>{t('Cancel')}</button>
          <button className="inline-flex items-center rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60" onClick={async () => { setBusy(true); await onConfirm(); }} disabled={busy}>
            {busy ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <CheckCircle2 size={16} className="mr-1.5" />} {t('Mark paid')}
          </button>
        </div>
      </div>
    </Overlay>
  );
}

function ConfirmDelete({ payment, onCancel, onConfirm }: { payment: TeacherPayment; onCancel: () => void; onConfirm: () => void | Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const { t, rich } = useI18n();
  const strong = (c: React.ReactNode) => <span className="font-medium">{c}</span>;
  return (
    <Overlay onClose={onCancel}>
      <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <h2 className="flex items-center gap-2 text-lg font-semibold"><AlertTriangle size={18} className="text-red-500" /> {t('Delete payment?')}</h2>
        <p className="text-sm text-surface-600 dark:text-surface-300">
          {payment.teacherName
            ? rich('This permanently removes the <b>{amount}</b> payment for <b>{name}</b>.', { b: strong, amount: money(payment.amount), name: payment.teacherName })
            : rich('This permanently removes the <b>{amount}</b> payment.', { b: strong, amount: money(payment.amount) })}{' '}
          {t('This cannot be undone.')}
        </p>
        <div className="flex justify-end gap-2 pt-2">
          <button className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onCancel} disabled={busy}>{t('Cancel')}</button>
          <button className="inline-flex items-center rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60" onClick={async () => { setBusy(true); await onConfirm(); }} disabled={busy}>
            {busy ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Trash2 size={16} className="mr-1.5" />} {t('Delete')}
          </button>
        </div>
      </div>
    </Overlay>
  );
}

