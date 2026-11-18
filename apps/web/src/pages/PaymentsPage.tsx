import { useEffect, useMemo, useState, FormEvent } from 'react';
import { Wallet, Plus, Loader2, Pencil, Trash2, ChevronLeft, ChevronRight, CheckCircle2, AlertTriangle, Download, Receipt, Ban } from 'lucide-react';
import {
  apiListPayments,
  apiCreatePayment,
  apiUpdatePayment,
  apiDeletePayment,
  apiMarkPaymentPaid,
  apiPaymentSummary,
  apiListStudents,
  apiListClasses,
  apiListPrograms,
  apiListFeeTemplates,
  ClassItem,
  Program,
  apiOpenDocumentPdf,
  apiCreateReceipt,
  apiDeleteReceipt,
  apiPaymentSettlement,
  PaymentSettlement,
  Payment,
  PaymentInput,
  PaymentStatus,
  PaymentMethod,
  PaymentCurrency,
  FeeTemplate,
  PAYMENT_METHODS,
  PaymentFeeType,
  apiGetTemplateFields,
  TemplateFieldsResponse,
  PaymentSummary,
  Student,
} from '../api';
import { useAuth } from '../auth';
import { useSubscription } from '../subscription';
import { useModuleLabel } from '../hooks/useModuleLabel';
import { useAcademicYear } from '../academic-year';
import { StudentPicker } from '../components/StudentPicker';
import { AmountInput, parseAmount } from '../components/ui/AmountInput';
import { downloadCsv } from '../utils/exportCsv';
import { useI18n, msg, type TranslationKey } from '../i18n';
import { Badge } from '../components/ui/Badge';
import { Modal, Overlay } from '../components/ui/Modal';
import { money } from '../utils/format';

const PAGE_SIZE = 8;

/** `cashierName` → "Cashier name": a readable label for a template token. */
function humanizeToken(token: string): string {
  const spaced = token.replace(/[_]+/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2').trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1).toLowerCase();
}

/** The fee types a payment can be recorded for (feedback #500), in the order offered. */
const FORM_FEE_TYPES: PaymentFeeType[] = ['registration', 'tuition'];

/** What a charge is FOR — printed on the receipt as "Objet : Frais de …". */
const FEE_TYPE_LABEL: Record<PaymentFeeType, TranslationKey> = {
  tuition: msg('Tuition'),
  registration: msg('Registration'),
  examination: msg('Examination'),
  transport: msg('Transport'),
  lab: msg('Lab'),
  library: msg('Library'),
  other: msg('Other'),
};

/**
 * The wording a charge's AUTOMATIC description opens with (feedback #486). French,
 * because the description lands on receipts and the school's documents — it is
 * stored data sent to the API, not interface text, so it is not translated.
 */
const FEE_TYPE_DESCRIPTION: Record<PaymentFeeType, string> = {
  tuition: 'Frais de scolarité',
  registration: "Frais d'inscription",
  examination: "Frais d'examen",
  transport: 'Frais de transport',
  lab: 'Frais de laboratoire',
  library: 'Frais de bibliothèque',
  other: 'Autres frais',
};


const today = () => new Date().toISOString().slice(0, 10);
const isOverdue = (p: Payment) => p.status !== 'paid' && p.status !== 'cancelled' && p.dueDate < today();

const PAYMENT_METHOD_LABEL: Record<string, TranslationKey> = {
  cash: msg('method::Cash'),
  cheque: msg('Cheque'),
  bank_transfer: msg('Bank transfer'),
  versement: msg('Bank deposit'),
  western_union: msg('Western Union'),
  mobile_money: msg('Mobile money'),
  card: msg('Card'),
};

/** The stored payment statuses; an unknown one shows title-cased, as before. */
const PAYMENT_STATUS_LABEL: Record<string, TranslationKey> = {
  unpaid: msg('Unpaid'),
  paid: msg('Paid'),
  partial: msg('Partial'),
  overdue: msg('Overdue'),
  cancelled: msg('payment::Cancelled'),
};

/**
 * Student Payments: paginated list (student, amount, due date, colour-coded
 * status) with status + student filters, a summary bar (total due / total paid /
 * overdue count, scoped to the student filter when set), a create/edit modal,
 * mark-paid (confirmation), and delete. Offline tracking only — no gateway.
 */
/**
 * `embedded` is set when FinancesPage renders this page as one of its tabs.
 * Without it the tab showed TWO <h1>s ("Finances" then "Payments") and re-applied
 * its own `max-w-5xl` inside Finances' `max-w-6xl`, so the tab body was visibly
 * narrower than the tab bar above it. It suppresses the page chrome only —
 * every control and every fetch is unchanged.
 */
export function PaymentsPage({ embedded = false }: { embedded?: boolean } = {}) {
  // Role-aware heading: "Courses" for staff, "My Courses" for a teacher or
  // student, "My Children's Courses" for a parent — one route, one page.
  const moduleTitle = useModuleLabel('payments');
  // Students/parents reach this page read-only: the API filters their rows,
  // and `canWrite` hides every mutating control (the backend enforces too).
  const mayWrite = useSubscription().canWrite('student-payments');
  // A Student only ever has ONE student to filter by (themselves) — the
  // "which student" picker is a staff/parent concept (a parent has a real
  // choice among their children); showing it to a Student is just confusing
  // clutter, even though the API already scopes the list to their own rows.
  const { user } = useAuth();
  const { t, plural, formatNumber } = useI18n();
  const showStudentFilter = user?.role !== 'Student';
  // Payments are scoped to the header's selected year.
  const { academicYearId } = useAcademicYear();
  const [payments, setPayments] = useState<Payment[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [summary, setSummary] = useState<PaymentSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  const [filterStatus, setFilterStatus] = useState<'' | PaymentStatus>('');
  const [filterStudent, setFilterStudent] = useState('');

  const [editing, setEditing] = useState<{ payment: Payment | null } | null>(null);
  const [deleting, setDeleting] = useState<Payment | null>(null);
  const [marking, setMarking] = useState<Payment | null>(null);
  const [collecting, setCollecting] = useState<Payment | null>(null);

  useEffect(() => {
    apiListStudents(academicYearId).then(setStudents).catch(() => setStudents([]));
  }, [academicYearId]);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      const [list, sum] = await Promise.all([
        apiListPayments({ status: filterStatus || undefined, studentId: filterStudent || undefined, academicYearId }),
        apiPaymentSummary(filterStudent || undefined, academicYearId),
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
  }, [filterStatus, filterStudent, academicYearId]); // eslint-disable-line react-hooks/exhaustive-deps

  const pageCount = Math.max(1, Math.ceil(payments.length / PAGE_SIZE));
  const current = useMemo(() => payments.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), [payments, page]);

  // Exports the whole FILTERED set, not just the visible page — an export of
  // "page 3 of 12" is not what anyone means by Export.
  const exportCsv = () => downloadCsv('payments', payments, [
    { header: 'ID', value: (r) => r.id },
    { header: 'Student', value: (r) => r.studentName ?? r.studentId },
    { header: 'Description', value: (r) => r.description },
    { header: 'Amount', value: (r) => r.amount },
    { header: 'Due date', value: (r) => r.dueDate },
    { header: 'Status', value: (r) => r.status },
    { header: 'Method', value: (r) => r.paymentMethod },
    { header: 'Invoice', value: (r) => r.invoiceNumber },
    { header: 'Paid at', value: (r) => r.paymentDate },
  ]);

  async function onDeleteConfirmed() {
    if (!deleting) return;
    try {
      await apiDeletePayment(deleting.id);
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
      await apiMarkPaymentPaid(marking.id, 'paid');
      setMarking(null);
      await reload();
    } catch (e) {
      setError((e as Error).message);
      setMarking(null);
    }
  }

  /** Cancel = the fee was waived; excluded from due/overdue totals server-side. */
  async function cancelPayment(p: Payment) {
    const question = p.studentName
      ? t('Cancel this {amount} fee for {name}? Use this when a fee was waived.', { amount: money(p.amount), name: p.studentName })
      : t('Cancel this {amount} fee? Use this when a fee was waived.', { amount: money(p.amount) });
    if (!window.confirm(question)) return;
    try {
      await apiUpdatePayment(p.id, { status: 'cancelled' });
      await reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className={embedded ? 'space-y-6' : 'mx-auto max-w-5xl space-y-6'}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        {!embedded && (
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{moduleTitle}</h1>
          <p className="mt-1 text-surface-500">{t('Track tuition & fees. Record offline payments and follow up on overdue balances.')}</p>
        </div>
        )}
        <div className="ml-auto flex items-center gap-2">
          <button
            className="inline-flex items-center rounded-lg border border-surface-200 px-3 py-2.5 text-sm font-semibold hover:bg-surface-50 disabled:opacity-40 dark:border-surface-700 dark:hover:bg-surface-800"
            onClick={exportCsv} disabled={payments.length === 0}
            title={t('Download the current list as a CSV (opens in Excel)')}
          >
            <Download size={16} className="mr-1.5" /> {t('Export')}
          </button>
          {mayWrite && (
            <button className="btn-primary" onClick={() => setEditing({ payment: null })}>
              <Plus size={16} className="mr-1.5" /> {t('Record Payment')}
            </button>
          )}
        </div>
      </div>

      {/* Summary bar (scoped to the student filter when one is selected) */}
      <div className="grid gap-4 sm:grid-cols-3">
        <SummaryCard label={filterStudent ? t('Total due (student)') : t('Total due')} value={money(summary?.totalDue ?? 0)} tone="amber" />
        <SummaryCard label={filterStudent ? t('Total paid (student)') : t('Total paid')} value={money(summary?.totalPaid ?? 0)} tone="green" />
        <SummaryCard label={t('Overdue')} value={String(summary?.overdueCount ?? 0)} tone="red" />
      </div>

      <div className="card flex flex-wrap items-end gap-4">
        {showStudentFilter && (
          <div className="min-w-[220px] flex-1">
            {/* A plain <select> listing every student is unusable on
                iteam_university (~2 050 students) — same reasoning as the
                Record-payment modal's StudentPicker below, just for the
                filter instead of a form field. Empty value = "All students". */}
            <StudentPicker students={students} value={filterStudent} onChange={setFilterStudent} placeholder={t('All students')} />
          </div>
        )}
        <div className="min-w-[160px]">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Status')}</label>
          <select className="field" value={filterStatus} onChange={(e) => setFilterStatus(e.target.value as '' | PaymentStatus)}>
            <option value="">{t('All statuses')}</option>
            <option value="unpaid">{t('Unpaid')}</option>
            <option value="overdue">{t('Overdue')}</option>
            <option value="partial">{t('Partial')}</option>
            <option value="paid">{t('Paid')}</option>
            <option value="cancelled">{t('payment::Cancelled')}</option>
          </select>
        </div>
        {(filterStatus || filterStudent) && (
          <button
            className="rounded-lg px-3 py-2.5 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800"
            onClick={() => {
              setFilterStatus('');
              setFilterStudent('');
            }}
          >
            {t('Clear')}
          </button>
        )}
      </div>

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      )}

      <div className="card p-0 overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500">
            <Loader2 size={18} className="animate-spin" /> {t('Loading…')}
          </div>
        ) : payments.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <Wallet size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">{t('No payments recorded.')}</p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                    <th className="px-4 py-3 font-medium">{t('Student')}</th>
                    <th className="px-4 py-3 font-medium">{t('Amount')}</th>
                    <th className="px-4 py-3 font-medium">{t('Method')}</th>
                    <th className="px-4 py-3 font-medium">{t('Due date')}</th>
                    <th className="px-4 py-3 font-medium">{t('Status')}</th>
                    <th className="px-4 py-3 font-medium">{t('Paid on')}</th>
                    <th className="px-4 py-3 font-medium text-right">{t('Actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {current.map((p) => (
                    <tr key={p.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                      <td className="px-4 py-3 font-medium">
                        {p.studentName ?? <span className="text-surface-400">#{p.studentId}</span>}
                        {p.description && <span className="block text-xs font-normal text-surface-400">{p.description}</span>}
                      </td>
                      <td className="px-4 py-3 text-surface-600 dark:text-surface-300">
                        {p.direction === 'out' ? <>−{money(p.amount)} <Badge tone="warning">{t('Disbursement')}</Badge></> : money(p.amount)}
                        {p.currency && p.currency !== 'TND' && p.originalAmount != null && (
                          <span className="block text-xs text-surface-400">{formatNumber(p.originalAmount, { minimumFractionDigits: 2 })} {p.currency}{p.exchangeRate ? ` × ${p.exchangeRate}` : ''}</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{PAYMENT_METHOD_LABEL[p.paymentMethod] ? t(PAYMENT_METHOD_LABEL[p.paymentMethod]) : p.paymentMethod}</td>
                      <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{p.dueDate}</td>
                      <td className="px-4 py-3">
                        <StatusBadge payment={p} />
                      </td>
                      <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{p.paymentDate ?? '—'}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
                            title={t('Invoice (PDF)')}
                            onClick={() =>
                              apiOpenDocumentPdf('invoice', { paymentId: p.id }).catch((e) => setError((e as Error).message))
                            }
                          >
                            <Download size={15} />
                          </button>
                          {(p.status === 'paid' || p.status === 'partial') && (
                            <button
                              className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
                              title={t('Receipt (PDF)')}
                              onClick={() =>
                                apiOpenDocumentPdf('payment-receipt', { paymentId: p.id }).catch((e) => setError((e as Error).message))
                              }
                            >
                              <Receipt size={15} />
                            </button>
                          )}
                          {mayWrite && (
                            <>
                              {p.status !== 'paid' && p.status !== 'cancelled' && (
                                <button
                                  className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10"
                                  title={t('Record money received against this fee')}
                                  onClick={() => setCollecting(p)}
                                >
                                  {t('Collect')}
                                </button>
                              )}
                              {p.status !== 'paid' && p.status !== 'cancelled' && (
                                <button
                                  className="grid h-8 w-8 place-items-center rounded-lg text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-500/10"
                                  title={t('Mark paid')}
                                  onClick={() => setMarking(p)}
                                >
                                  <CheckCircle2 size={16} />
                                </button>
                              )}
                              <button
                                className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
                                title={t('Edit')}
                                onClick={() => setEditing({ payment: p })}
                              >
                                <Pencil size={15} />
                              </button>
                              {p.status !== 'cancelled' && (
                                <button
                                  className="grid h-8 w-8 place-items-center rounded-lg text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-500/10"
                                  title={t('Cancel (waive this fee)')}
                                  onClick={() => cancelPayment(p)}
                                >
                                  <Ban size={15} />
                                </button>
                              )}
                              <button
                                className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10"
                                title={t('Delete')}
                                onClick={() => setDeleting(p)}
                              >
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
              <span>
                {plural(payments.length, { one: '{count} payment · page {page} of {pages}', other: '{count} payments · page {page} of {pages}' }, { page, pages: pageCount })}
              </span>
              <div className="flex items-center gap-1">
                <button
                  className="grid h-8 w-8 place-items-center rounded-lg hover:bg-surface-100 disabled:opacity-40 dark:hover:bg-surface-800"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft size={16} />
                </button>
                <button
                  className="grid h-8 w-8 place-items-center rounded-lg hover:bg-surface-100 disabled:opacity-40 dark:hover:bg-surface-800"
                  disabled={page >= pageCount}
                  onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {editing && (
        <PaymentModal
          payment={editing.payment}
          students={students}
          academicYearId={academicYearId}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await reload();
          }}
        />
      )}

      {deleting && <ConfirmDelete payment={deleting} onCancel={() => setDeleting(null)} onConfirm={onDeleteConfirmed} />}
      {marking && <ConfirmMarkPaid payment={marking} onCancel={() => setMarking(null)} onConfirm={onMarkConfirmed} />}
      {collecting && (
        <CollectPaymentModal
          payment={collecting}
          onClose={() => setCollecting(null)}
          onRecorded={async () => {
            setCollecting(null);
            await reload();
          }}
        />
      )}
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
      <p className="mt-2">
        <span className={`inline-block rounded-md px-2 py-0.5 text-xl font-bold ${tones[tone]}`}>{value}</span>
      </p>
    </div>
  );
}

function StatusBadge({ payment }: { payment: Payment }) {
  const { t } = useI18n();
  const overdue = isOverdue(payment);
  const label = overdue
    ? t('Overdue')
    : PAYMENT_STATUS_LABEL[payment.status] ? t(PAYMENT_STATUS_LABEL[payment.status]) : payment.status.charAt(0).toUpperCase() + payment.status.slice(1);
  const tone = overdue
    ? 'danger'
    : payment.status === 'paid'
    ? 'success'
    : payment.status === 'partial'
    ? 'info'
    : payment.status === 'cancelled'
    ? 'neutral'
    : 'warning';
  return <Badge tone={tone}>{label}</Badge>;
}

/** Payment methods offered when recording a payment (feedback #501), in the admin's order. */
const FORM_METHODS: Array<[PaymentMethod, TranslationKey]> = [
  ['cash', msg('method::Cash')],
  ['cheque', msg('Cheque')],
  ['versement', msg('Bank deposit')],
  ['bank_transfer', msg('Transfer')],
  ['western_union', msg('Western Union')],
  ['card', msg('Card terminal')],
];

function PaymentModal({
  payment,
  students,
  academicYearId,
  onClose,
  onSaved,
}: {
  payment: Payment | null;
  students: Student[];
  academicYearId?: string;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  // This modal records a payment (feedback #501): the charge and a receipt for
  // its full amount are created together, so the status is "paid" automatically,
  // with a payment method and a direction — Encaissement (default) or
  // Décaissement (a refund paid back to the student). The fee's TYPE is what the
  // receipt prints ("Objet : Frais de <type>", feedback #410). The old partial-
  // amount section ("Montant déjà reçu") stays gone (feedback #487): partial
  // payments are still recorded with "Encaisser" on the Paiements row. On edit,
  // status/reference stay editable for the legacy rows that predate the ledger.
  const [form, setForm] = useState<PaymentInput>({
    studentId: payment?.studentId ?? '',
    amount: payment?.amount ?? 0,
    dueDate: payment?.dueDate ?? today(),
    description: payment?.description ?? '',
    feeType: payment?.feeType ?? 'tuition',
    status: payment?.status ?? 'unpaid',
    paymentMethod: payment?.paymentMethod ?? 'cash',
    direction: payment?.direction ?? 'in',
    reference: payment?.reference ?? '',
    academicYearId,
  });
  /*
   * Description automatique (feedback #486): "Type de frais — Niveau — Filière —
   * Année universitaire", rebuilt as the student / fee type change until the admin
   * types their own text (then it is left alone). Edit never rewrites a stored one.
   */
  const { selected: selectedYear } = useAcademicYear();
  const { t, rich, formatNumber } = useI18n();
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [descriptionTouched, setDescriptionTouched] = useState(!!payment);
  useEffect(() => {
    if (payment) return;
    apiListClasses(academicYearId).then(setClasses).catch(() => setClasses([]));
    apiListPrograms().then(setPrograms).catch(() => setPrograms([]));
  }, [academicYearId, payment]);
  // Filière (feedback #498): chosen among the programmes of the selected academic year,
  // pre-filled from the student. It names the description and picks the fee-list amount.
  const [templates, setTemplates] = useState<FeeTemplate[]>([]);
  const [programId, setProgramId] = useState('');
  const [programTouched, setProgramTouched] = useState(false);
  useEffect(() => {
    if (payment) return;
    apiListFeeTemplates().then(setTemplates).catch(() => setTemplates([]));
  }, [payment]);
  const yearPrograms = useMemo(
    () => programs.filter((p) => !academicYearId || !p.academicYearId || String(p.academicYearId) === String(academicYearId)),
    [programs, academicYearId],
  );
  const student = students.find((x) => String(x.id) === String(form.studentId));
  const studentClass = student?.class_id ? classes.find((c) => String(c.id) === String(student.class_id)) : undefined;
  useEffect(() => {
    if (payment || programTouched) return;
    const fromStudent = String(studentClass?.program_id ?? student?.program_id ?? '');
    setProgramId(yearPrograms.some((p) => String(p.id) === fromStudent) ? fromStudent : '');
  }, [payment, programTouched, studentClass, student, yearPrograms]);
  const autoDescription = useMemo(() => {
    const stu = student;
    const cls = studentClass;
    const programName = yearPrograms.find((p) => String(p.id) === programId)?.name
      ?? cls?.program_name ?? programs.find((p) => String(p.id) === String(stu?.program_id ?? ''))?.name ?? null;
    return [FEE_TYPE_DESCRIPTION[(form.feeType ?? 'tuition') as PaymentFeeType], cls?.level ?? stu?.year ?? null, programName, selectedYear?.name ?? null]
      .filter((part): part is string => !!part && String(part).trim() !== '')
      .join(' — ');
  }, [student, studentClass, yearPrograms, programs, programId, form.feeType, selectedYear]);
  useEffect(() => {
    if (!payment && !descriptionTouched) setForm((f) => (f.description === autoDescription ? f : { ...f, description: autoDescription }));
  }, [autoDescription, descriptionTouched, payment]);
  // The rest of the form is GENERATED from the school's own receipt template:
  // every {placeholder} the platform has no data for becomes a text input,
  // stored on the charge (`templateFields`) and merged into the document. The
  // tokens the platform fills itself are listed so the admin knows nothing is
  // missing. Same shape for a template-less tenant: nothing extra appears.
  const [templateSpec, setTemplateSpec] = useState<TemplateFieldsResponse | null>(null);
  const [templateFields, setTemplateFields] = useState<Record<string, string>>(payment?.templateFields ?? {});
  useEffect(() => {
    apiGetTemplateFields('payment-receipt').then(setTemplateSpec).catch(() => setTemplateSpec(null));
  }, []);
  const customTokens = useMemo(() => (templateSpec?.fields ?? []).filter((f) => f.source === 'custom').map((f) => f.token), [templateSpec]);
  const autoTokens = useMemo(() => (templateSpec?.fields ?? []).filter((f) => f.source === 'auto').map((f) => f.token), [templateSpec]);
  const unmappedTokens = useMemo(() => (templateSpec?.fields ?? []).filter((f) => f.source === 'unmapped').map((f) => f.token), [templateSpec]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof PaymentInput>(k: K, v: PaymentInput[K]) => setForm((f) => ({ ...f, [k]: v }));

  // Currency (feedback #498): DT, Euro or Dollar. A foreign payment is entered in that currency at
  // a rate (DT per unit); the DT value — what every total uses — is derived from the two.
  const [currency, setCurrency] = useState<PaymentCurrency>('TND');
  const [original, setOriginal] = useState(0);
  const [rate, setRate] = useState('');
  const [amountTouched, setAmountTouched] = useState(false);
  const foreign = currency !== 'TND';
  const rateNum = parseAmount(rate);
  const amountDt = foreign ? Math.round(original * rateNum * 100) / 100 : Number(form.amount) || 0;
  function pickCurrency(c: PaymentCurrency) {
    setCurrency(c);
    if (c === 'TND') return;
    // Offer the rate last used for this currency; the admin still confirms or changes it.
    try { setRate(localStorage.getItem(`eduscola.fx.${c}`) ?? ''); } catch { setRate(''); }
  }
  // The fee list quotes the amount: the template of this filière and fee type — the student's level
  // when one matches, otherwise the "every level" row — in euros when the payment is in euros.
  const level = String(studentClass?.level ?? student?.year ?? '').trim().toLowerCase();
  const template = useMemo(() => {
    if (payment || !programId) return null;
    const rows = templates.filter(
      (t) => String(t.programId ?? '') === programId && t.feeType === (form.feeType ?? 'tuition')
        && (!t.academicYearId || !academicYearId || String(t.academicYearId) === String(academicYearId)),
    );
    return rows.find((t) => level && String(t.level ?? '').trim().toLowerCase() === level) ?? rows.find((t) => !t.level) ?? rows[0] ?? null;
  }, [payment, programId, templates, form.feeType, academicYearId, level]);
  const quoted = template ? (currency === 'EUR' ? template.amountEur ?? null : currency === 'TND' ? template.amount : null) : null;
  useEffect(() => {
    if (payment || amountTouched || quoted == null) return;
    if (foreign) setOriginal(quoted); else set('amount', quoted);
  }, [quoted, foreign, amountTouched, payment]); // eslint-disable-line react-hooks/exhaustive-deps

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const amount = payment ? Number(form.amount) : amountDt;
      if (!(amount > 0)) throw new Error(t('Amount must be greater than 0'));
      if (!payment && foreign && !(rateNum > 0)) throw new Error(t('Enter the exchange rate (DT for 1 {currency})', { currency }));
      if (!form.studentId) throw new Error(t('Please select a student'));
      if (payment) {
        await apiUpdatePayment(payment.id, {
          studentId: form.studentId,
          amount,
          dueDate: form.dueDate,
          feeType: form.feeType,
          description: (form.description ?? '').toString().trim() || null,
          status: form.status,
          reference: (form.reference ?? '').toString().trim() || null,
          academicYearId,
          templateFields,
        });
      } else {
        // The invoice number is always generated server-side (INV-YYYY-######).
        await apiCreatePayment({
          studentId: form.studentId,
          amount,
          dueDate: form.dueDate,
          feeType: form.feeType,
          description: (form.description ?? '').toString().trim() || undefined,
          paymentMethod: form.paymentMethod,
          direction: form.direction ?? 'in',
          settle: true,
          ...(foreign ? { currency, originalAmount: original, exchangeRate: rateNum } : {}),
          academicYearId,
          templateFields,
        });
      }
      if (!payment && foreign) { try { localStorage.setItem(`eduscola.fx.${currency}`, rate); } catch { /* optional convenience */ } }
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    // <Modal> is the shared dialog shell (apps/web/src/components/ui/Modal.tsx):
    // a fixed header, an internal-scrolling body capped at viewport height, and
    // a bordered footer that stays put as the body scrolls — exactly the
    // layout this form needs now that it has grown past a single screen on
    // smaller viewports. Built once for ~70 modals in this app; prefer it over
    // hand-rolling scroll/sticky CSS on a single modal.
    <Modal
      onClose={onClose}
      title={payment ? t('Edit payment') : t('Record payment')}
      onSubmit={onSubmit}
      footer={
        <>
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>
            {t('Cancel')}
          </button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}
            {saving ? t('Saving…') : payment ? t('Save changes') : t('Record payment')}
          </button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {/* One searchable combobox instead of a "Filter students" box + a capped
            <select> (two widgets for one choice, feedback on iteam_university
            with ~2 050 students). Typing IS the filtering; see StudentPicker. */}
        <div className="sm:col-span-2">
          <StudentPicker students={students} value={form.studentId} onChange={(sid) => { set('studentId', sid); setProgramTouched(false); }} required autoFocus={!payment} />
        </div>
        {!payment && (
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Program')}</label>
            <select className="field" value={programId} onChange={(e) => { setProgramId(e.target.value); setProgramTouched(true); }}>
              <option value="">{t('program::— None —')}</option>
              {yearPrograms.map((p) => <option key={p.id} value={String(p.id)}>{p.name}</option>)}
            </select>
            <p className="mt-1 text-xs text-surface-400">
              {selectedYear?.name
                ? t('Programs of the selected academic year ({year}). It sets the fee-list amount and the description.', { year: selectedYear.name })
                : t('Programs of the selected academic year. It sets the fee-list amount and the description.')}
            </p>
          </div>
        )}
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Fee type')}</label>
          <select className="field" value={form.feeType ?? 'tuition'} onChange={(e) => set('feeType', e.target.value as PaymentFeeType)} required>
            {/* Inscription or Scolarité only (feedback #500). A legacy row of another type keeps its
                type in the list, so opening it for edit does not silently re-type it. */}
            {[...FORM_FEE_TYPES, ...(payment && !FORM_FEE_TYPES.includes(payment.feeType) ? [payment.feeType] : [])].map((ft) => (
              <option key={ft} value={ft}>
                {FEE_TYPE_LABEL[ft] ? t(FEE_TYPE_LABEL[ft]) : ft}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Amount')}</label>
          {payment || !foreign ? (
            <AmountInput value={Number(form.amount) || 0} onChange={(n) => { setAmountTouched(true); set('amount', n); }} required />
          ) : (
            <AmountInput value={original} currency={currency} onChange={(n) => { setAmountTouched(true); setOriginal(n); }} required />
          )}
          {!payment && template && quoted != null && (
            <p className="mt-1 text-xs text-surface-400">
              {t('Fee list: {name} — {amount}', {
                name: template.name,
                amount: foreign ? `${formatNumber(quoted, { minimumFractionDigits: 2 })} ${currency}` : t('{amount} DT', { amount: formatNumber(quoted, { minimumFractionDigits: 2 }) }),
              })}
            </p>
          )}
          {!payment && template && quoted == null && (
            <p className="mt-1 text-xs text-surface-400">{t('No {currency} price in the fee list: enter the amount.', { currency })}</p>
          )}
        </div>
        {!payment && (
          <>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Currency')}</label>
              <select className="field" value={currency} onChange={(e) => { setAmountTouched(false); pickCurrency(e.target.value as PaymentCurrency); }}>
                <option value="TND">{t('DT (TND)')}</option>
                <option value="EUR">{t('Euro (EUR)')}</option>
                <option value="USD">{t('Dollar (USD)')}</option>
              </select>
            </div>
            {foreign && (
              <div>
                <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Exchange rate')}</label>
                <AmountInput value={rateNum} onChange={(n) => setRate(n ? String(n) : '')} currency={`DT / ${currency}`} decimals={4} required />
                <p className="mt-1 text-xs text-surface-400">{rich('Value in DT: <b>{amount}</b>', { b: (c) => <span className="font-medium tabular-nums">{c}</span>, amount: money(amountDt) })}</p>
              </div>
            )}
          </>
        )}
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Due date')}</label>
          <input className="field" type="date" value={form.dueDate} onChange={(e) => set('dueDate', e.target.value)} required />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
            {rich('Description <hint>(optional)</hint>', { hint: (c) => <span className="text-surface-400">{c}</span> })}
          </label>
          <input className="field" value={form.description ?? ''} onChange={(e) => { setDescriptionTouched(true); set('description', e.target.value); }} placeholder={t('e.g. Term 1 tuition')} />
          {!payment && (
            <p className="mt-1 text-xs text-surface-400">
              {descriptionTouched && form.description !== autoDescription ? (
                <>
                  {t('Custom text.')}{' '}
                  <button type="button" className="font-medium text-brand-700 hover:underline dark:text-brand-300" onClick={() => { setDescriptionTouched(false); set('description', autoDescription); }}>
                    {t('Back to the automatic description')}
                  </button>
                </>
              ) : (
                t('Generated automatically: fee type, level, program, academic year.')
              )}
            </p>
          )}
        </div>
        {templateSpec?.template && (customTokens.length > 0 || autoTokens.length > 0 || unmappedTokens.length > 0) && (
          <div className="rounded-lg border border-dashed border-surface-300 p-3 sm:col-span-2 dark:border-surface-700">
            <p className="text-xs font-semibold uppercase tracking-wide text-surface-500">
              {t('Fields from the template "{name}"', { name: templateSpec.template.name })}
            </p>
            {customTokens.length > 0 && (
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {customTokens.map((token) => (
                  <div key={token}>
                    <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{humanizeToken(token)}</label>
                    <input
                      className="field"
                      value={templateFields[token] ?? ''}
                      onChange={(e) => setTemplateFields((f) => ({ ...f, [token]: e.target.value }))}
                      placeholder={`{${token}}`}
                      translate="no"
                    />
                  </div>
                ))}
              </div>
            )}
            {autoTokens.length > 0 && (
              <p className="mt-2 text-xs text-surface-500">
                {t('Filled automatically: {fields}.', { fields: autoTokens.map(humanizeToken).join(', ') })}
              </p>
            )}
            {unmappedTokens.length > 0 && (
              <p className="mt-2 text-xs text-amber-600 dark:text-amber-400">
                {t('Printed empty — the app has no data for these template fields: {fields}.', { fields: unmappedTokens.map((token) => `{${token}}`).join(', ') })}
              </p>
            )}
          </div>
        )}
        {!payment && (
          <>
            <div className="sm:col-span-2">
              <span className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Settlement')}</span>
              <div role="radiogroup" aria-label={t('Settlement')} className="flex gap-6 text-sm">
                <label className="flex items-center gap-2">
                  <input type="radio" name="direction" checked={form.direction !== 'out'} onChange={() => set('direction', 'in')} /> {t('Collection')}
                </label>
                <label className="flex items-center gap-2">
                  <input type="radio" name="direction" checked={form.direction === 'out'} onChange={() => set('direction', 'out')} /> {t('Disbursement')}
                </label>
              </div>
              {form.direction === 'out' && (
                <p className="mt-1 text-xs text-surface-400">{t('Refund paid to the student: it is recorded as money going out and is not counted in the amounts collected.')}</p>
              )}
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Payment method')}</label>
              <select className="field" value={form.paymentMethod ?? 'cash'} onChange={(e) => set('paymentMethod', e.target.value as PaymentMethod)}>
                {FORM_METHODS.map(([key, label]) => <option key={key} value={key}>{t(label)}</option>)}
              </select>
            </div>
            <div>
              <span className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Status')}</span>
              <p className="flex h-[2.625rem] items-center"><Badge tone="success">{t('Paid automatically')}</Badge></p>
            </div>
          </>
        )}
        {payment ? (
          <>
            {/* Legacy rows created before the receipt ledger existed carry a
                hand-set status/reference; keep them editable here. Once a
                receipt exists the server derives the status itself. */}
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Status')}</label>
              <select className="field" value={form.status} onChange={(e) => set('status', e.target.value as PaymentStatus)}>
                <option value="unpaid">{t('Unpaid')}</option>
                <option value="partial">{t('Partial')}</option>
                <option value="paid">{t('Paid')}</option>
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
                {rich('Reference <hint>(optional)</hint>', { hint: (c) => <span className="text-surface-400">{c}</span> })}
              </label>
              <input className="field" value={form.reference ?? ''} onChange={(e) => set('reference', e.target.value)} placeholder={t('e.g. bank transfer receipt id')} />
            </div>
            {payment.invoiceNumber && (
              <p className="text-xs text-surface-500 sm:col-span-2">{rich('Invoice number: <code>{number}</code>', { code: (c) => <span className="font-mono">{c}</span>, number: payment.invoiceNumber })}</p>
            )}
          </>
        ) : null}
      </div>
      {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
    </Modal>
  );
}

/**
 * Record money received against one fee, and show what is already on it.
 *
 * This is the workflow "Mark paid" could not express: a family paying 400 of a
 * 1000 fee left the row flagged `partial` with the 400 recorded nowhere. The
 * amount defaults to the REMAINING balance (the common case is settling the
 * rest) and the server refuses anything above it, so an over-payment cannot
 * quietly create a negative balance.
 */
function CollectPaymentModal({
  payment,
  onClose,
  onRecorded,
}: {
  payment: Payment;
  onClose: () => void;
  onRecorded: () => void | Promise<void>;
}) {
  const [settlement, setSettlement] = useState<PaymentSettlement | null>(null);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<PaymentMethod>(payment.paymentMethod ?? 'cash');
  const [reference, setReference] = useState('');
  const [receivedOn, setReceivedOn] = useState(today());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { t } = useI18n();

  useEffect(() => {
    let alive = true;
    apiPaymentSettlement(payment.id)
      .then((s) => {
        if (!alive) return;
        setSettlement(s);
        setAmount(s.remaining > 0 ? String(s.remaining) : '');
      })
      .catch((e) => alive && setError((e as Error).message));
    return () => { alive = false; };
  }, [payment.id]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const value = Number(amount);
    if (!(value > 0)) { setError(t('Enter an amount greater than zero.')); return; }
    setSaving(true);
    try {
      await apiCreateReceipt({
        paymentId: payment.id,
        amount: value,
        method,
        receivedOn,
        ...(reference.trim() ? { reference: reference.trim() } : {}),
      });
      await onRecorded();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function removeReceipt(id: string) {
    if (!window.confirm(t('Delete this receipt? The fee status will be recalculated.'))) return;
    try {
      await apiDeleteReceipt(id);
      await onRecorded();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <Overlay onClose={onClose}>
      <form onSubmit={submit} className="w-full max-w-lg space-y-4 rounded-2xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div>
          <h3 className="text-lg font-semibold">{t('Record a payment')}</h3>
          <p className="mt-1 text-sm text-surface-500">
            {payment.studentName ?? `#${payment.studentId}`} · {money(payment.amount)}
            {payment.description ? ` · ${payment.description}` : ''}
          </p>
        </div>

        {settlement && (
          <div className="grid grid-cols-3 gap-2 rounded-xl bg-surface-50 p-3 text-center text-sm dark:bg-surface-800/60">
            <div>
              <p className="text-xs text-surface-500">{t('Fee')}</p>
              <p className="font-semibold">{money(settlement.amount)}</p>
            </div>
            <div>
              <p className="text-xs text-surface-500">{t('Already paid')}</p>
              <p className="font-semibold text-emerald-600 dark:text-emerald-400">{money(settlement.amountPaid)}</p>
            </div>
            <div>
              <p className="text-xs text-surface-500">{t('Remaining')}</p>
              <p className="font-semibold text-amber-600 dark:text-amber-400">{money(settlement.remaining)}</p>
            </div>
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Amount')}</label>
            <AmountInput value={parseAmount(amount)} onChange={(n) => setAmount(n ? String(n) : '')} required autoFocus />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Received on')}</label>
            <input className="field" type="date" value={receivedOn} onChange={(e) => setReceivedOn(e.target.value)} />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Method')}</label>
            <select className="field" value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
              {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{t(PAYMENT_METHOD_LABEL[m])}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Reference')}</label>
            <input className="field" value={reference} onChange={(e) => setReference(e.target.value)} placeholder={t('Transfer id, cheque no…')} />
          </div>
        </div>

        {settlement && settlement.receipts.length > 0 && (
          <div>
            <p className="mb-1.5 text-sm font-medium text-surface-700 dark:text-surface-300">{t('Payments already recorded')}</p>
            <ul className="divide-y divide-surface-100 rounded-xl border border-surface-200 text-sm dark:divide-surface-800 dark:border-surface-800">
              {settlement.receipts.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-2 px-3 py-2">
                  <span className="min-w-0 truncate">
                    <span className="font-mono text-xs text-surface-500">{r.receiptNumber}</span>
                    <span className="ml-2 text-surface-600 dark:text-surface-300">{r.receivedOn} · {PAYMENT_METHOD_LABEL[r.method] ? t(PAYMENT_METHOD_LABEL[r.method]) : r.method}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    <span className="font-semibold">{money(r.amount)}</span>
                    <button type="button" className="grid h-7 w-7 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10" title={t('Delete this receipt')} onClick={() => removeReceipt(r.id)}>
                      <Trash2 size={14} />
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

        <div className="flex items-center justify-end gap-2">
          <button type="button" className="rounded-lg border border-surface-200 px-4 py-2.5 text-sm font-semibold hover:bg-surface-50 dark:border-surface-700 dark:hover:bg-surface-800" onClick={onClose}>
            {t('Close')}
          </button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null} {t('Record payment')}
          </button>
        </div>
      </form>
    </Overlay>
  );
}

function ConfirmMarkPaid({ payment, onCancel, onConfirm }: { payment: Payment; onCancel: () => void; onConfirm: () => void | Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const { t, rich } = useI18n();
  const strong = (c: React.ReactNode) => <span className="font-medium">{c}</span>;
  return (
    <Overlay onClose={onCancel}>
      <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <h2 className="text-lg font-semibold">{t('Mark as paid?')}</h2>
        <p className="text-sm text-surface-600 dark:text-surface-300">
          {payment.studentName
            ? rich('Mark <b>{amount}</b> for <b>{name}</b> as paid today.', { b: strong, amount: money(payment.amount), name: payment.studentName })
            : rich('Mark <b>{amount}</b> as paid today.', { b: strong, amount: money(payment.amount) })}{' '}
          {t('This sets the status to Paid.')}
        </p>
        <div className="flex justify-end gap-2 pt-2">
          <button className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onCancel} disabled={busy}>
            {t('Cancel')}
          </button>
          <button
            className="inline-flex items-center rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
            onClick={async () => {
              setBusy(true);
              await onConfirm();
            }}
            disabled={busy}
          >
            {busy ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <CheckCircle2 size={16} className="mr-1.5" />}
            {t('Mark paid')}
          </button>
        </div>
      </div>
    </Overlay>
  );
}

function ConfirmDelete({ payment, onCancel, onConfirm }: { payment: Payment; onCancel: () => void; onConfirm: () => void | Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const { t, rich } = useI18n();
  const strong = (c: React.ReactNode) => <span className="font-medium">{c}</span>;
  return (
    <Overlay onClose={onCancel}>
      <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <AlertTriangle size={18} className="text-red-500" /> {t('Delete payment?')}
        </h2>
        <p className="text-sm text-surface-600 dark:text-surface-300">
          {payment.studentName
            ? rich('This permanently removes the <b>{amount}</b> payment for <b>{name}</b>.', { b: strong, amount: money(payment.amount), name: payment.studentName })
            : rich('This permanently removes the <b>{amount}</b> payment.', { b: strong, amount: money(payment.amount) })}{' '}
          {t('This cannot be undone.')}
        </p>
        <div className="flex justify-end gap-2 pt-2">
          <button className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onCancel} disabled={busy}>
            {t('Cancel')}
          </button>
          <button
            className="inline-flex items-center rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
            onClick={async () => {
              setBusy(true);
              await onConfirm();
            }}
            disabled={busy}
          >
            {busy ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Trash2 size={16} className="mr-1.5" />}
            {t('Delete')}
          </button>
        </div>
      </div>
    </Overlay>
  );
}

