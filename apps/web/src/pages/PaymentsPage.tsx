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
import { money } from '../utils/format';
import { Badge } from '../components/ui/Badge';
import { Modal, Overlay } from '../components/ui/Modal';

const PAGE_SIZE = 8;

/** `cashierName` → "Cashier name": a readable label for a template token. */
function humanizeToken(token: string): string {
  const spaced = token.replace(/[_]+/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2').trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1).toLowerCase();
}

/** The fee types a payment can be recorded for (feedback #500), in the order offered. */
const FORM_FEE_TYPES: PaymentFeeType[] = ['registration', 'tuition'];

/** What a charge is FOR — printed on the receipt as "Objet : Frais de …". */
const FEE_TYPE_LABEL: Record<PaymentFeeType, string> = {
  tuition: 'Tuition',
  registration: 'Registration',
  examination: 'Examination',
  transport: 'Transport',
  lab: 'Lab',
  library: 'Library',
  other: 'Other',
};

/**
 * The wording a charge's AUTOMATIC description opens with (feedback #486). French,
 * because the description lands on receipts and the school's documents.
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

/** Amounts are tracked in Tunisian dinar (matches the app's pricing copy). */

const today = () => new Date().toISOString().slice(0, 10);
const isOverdue = (p: Payment) => p.status !== 'paid' && p.status !== 'cancelled' && p.dueDate < today();

const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  cash: 'Cash',
  cheque: 'Cheque',
  bank_transfer: 'Bank transfer',
  versement: 'Versement',
  western_union: 'Western Union',
  mobile_money: 'Mobile Money',
  card: 'Card',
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
    if (!window.confirm(`Cancel this ${money(p.amount)} fee${p.studentName ? ` for ${p.studentName}` : ''}? Use this when a fee was waived.`)) return;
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
          <p className="mt-1 text-surface-500">Track tuition &amp; fees. Record offline payments and follow up on overdue balances.</p>
        </div>
        )}
        <div className="ml-auto flex items-center gap-2">
          <button
            className="inline-flex items-center rounded-lg border border-surface-200 px-3 py-2.5 text-sm font-semibold hover:bg-surface-50 disabled:opacity-40 dark:border-surface-700 dark:hover:bg-surface-800"
            onClick={exportCsv} disabled={payments.length === 0}
            title="Download the current list as a CSV (opens in Excel)"
          >
            <Download size={16} className="mr-1.5" /> Export
          </button>
          {mayWrite && (
            <button className="btn-primary" onClick={() => setEditing({ payment: null })}>
              <Plus size={16} className="mr-1.5" /> Record Payment
            </button>
          )}
        </div>
      </div>

      {/* Summary bar (scoped to the student filter when one is selected) */}
      <div className="grid gap-4 sm:grid-cols-3">
        <SummaryCard label={filterStudent ? 'Total due (student)' : 'Total due'} value={money(summary?.totalDue ?? 0)} tone="amber" />
        <SummaryCard label={filterStudent ? 'Total paid (student)' : 'Total paid'} value={money(summary?.totalPaid ?? 0)} tone="green" />
        <SummaryCard label="Overdue" value={String(summary?.overdueCount ?? 0)} tone="red" />
      </div>

      <div className="card flex flex-wrap items-end gap-4">
        {showStudentFilter && (
          <div className="min-w-[220px] flex-1">
            {/* A plain <select> listing every student is unusable on
                iteam_university (~2 050 students) — same reasoning as the
                Record-payment modal's StudentPicker below, just for the
                filter instead of a form field. Empty value = "All students". */}
            <StudentPicker students={students} value={filterStudent} onChange={setFilterStudent} placeholder="All students" />
          </div>
        )}
        <div className="min-w-[160px]">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Status</label>
          <select className="field" value={filterStatus} onChange={(e) => setFilterStatus(e.target.value as '' | PaymentStatus)}>
            <option value="">All statuses</option>
            <option value="unpaid">Unpaid</option>
            <option value="overdue">Overdue</option>
            <option value="partial">Partial</option>
            <option value="paid">Paid</option>
            <option value="cancelled">Cancelled</option>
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
            Clear
          </button>
        )}
      </div>

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
      )}

      <div className="card p-0 overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500">
            <Loader2 size={18} className="animate-spin" /> Loading…
          </div>
        ) : payments.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center">
            <Wallet size={26} className="text-surface-400" />
            <p className="text-sm text-surface-500">No payments recorded.</p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                    <th className="px-4 py-3 font-medium">Student</th>
                    <th className="px-4 py-3 font-medium">Amount</th>
                    <th className="px-4 py-3 font-medium">Method</th>
                    <th className="px-4 py-3 font-medium">Due date</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium">Paid on</th>
                    <th className="px-4 py-3 font-medium text-right">Actions</th>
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
                        {p.direction === 'out' ? <>−{money(p.amount)} <Badge tone="warning">Décaissement</Badge></> : money(p.amount)}
                        {p.currency && p.currency !== 'TND' && p.originalAmount != null && (
                          <span className="block text-xs text-surface-400">{p.originalAmount.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} {p.currency}{p.exchangeRate ? ` × ${p.exchangeRate}` : ''}</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{PAYMENT_METHOD_LABEL[p.paymentMethod] ?? p.paymentMethod}</td>
                      <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{p.dueDate}</td>
                      <td className="px-4 py-3">
                        <StatusBadge payment={p} />
                      </td>
                      <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{p.paymentDate ?? '—'}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
                            title="Invoice (PDF)"
                            onClick={() =>
                              apiOpenDocumentPdf('invoice', { paymentId: p.id }).catch((e) => setError((e as Error).message))
                            }
                          >
                            <Download size={15} />
                          </button>
                          {(p.status === 'paid' || p.status === 'partial') && (
                            <button
                              className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
                              title="Receipt (PDF)"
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
                                  title="Record money received against this fee"
                                  onClick={() => setCollecting(p)}
                                >
                                  Encaisser
                                </button>
                              )}
                              {p.status !== 'paid' && p.status !== 'cancelled' && (
                                <button
                                  className="grid h-8 w-8 place-items-center rounded-lg text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-500/10"
                                  title="Mark paid"
                                  onClick={() => setMarking(p)}
                                >
                                  <CheckCircle2 size={16} />
                                </button>
                              )}
                              <button
                                className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
                                title="Edit"
                                onClick={() => setEditing({ payment: p })}
                              >
                                <Pencil size={15} />
                              </button>
                              {p.status !== 'cancelled' && (
                                <button
                                  className="grid h-8 w-8 place-items-center rounded-lg text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-500/10"
                                  title="Cancel (waive this fee)"
                                  onClick={() => cancelPayment(p)}
                                >
                                  <Ban size={15} />
                                </button>
                              )}
                              <button
                                className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10"
                                title="Delete"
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
                {payments.length} payment{payments.length === 1 ? '' : 's'} · page {page} of {pageCount}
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
  const overdue = isOverdue(payment);
  const label = overdue ? 'Overdue' : payment.status.charAt(0).toUpperCase() + payment.status.slice(1);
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
const FORM_METHODS: Array<[PaymentMethod, string]> = [
  ['cash', 'Espèce'],
  ['cheque', 'Chèque'],
  ['versement', 'Versement'],
  ['bank_transfer', 'Virement'],
  ['western_union', 'Western Union'],
  ['card', 'TPE'],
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
  // every {{placeholder}} the platform has no data for becomes a text input,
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
      if (!(amount > 0)) throw new Error('Amount must be greater than 0');
      if (!payment && foreign && !(rateNum > 0)) throw new Error('Saisissez le taux de change (DT pour 1 ' + currency + ')');
      if (!form.studentId) throw new Error('Please select a student');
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
      title={payment ? 'Edit payment' : 'Record payment'}
      onSubmit={onSubmit}
      footer={
        <>
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}
            {saving ? 'Saving…' : payment ? 'Save changes' : 'Record payment'}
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
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Filière</label>
            <select className="field" value={programId} onChange={(e) => { setProgramId(e.target.value); setProgramTouched(true); }}>
              <option value="">— Aucune —</option>
              {yearPrograms.map((p) => <option key={p.id} value={String(p.id)}>{p.name}</option>)}
            </select>
            <p className="mt-1 text-xs text-surface-400">
              Filières de l'année universitaire sélectionnée{selectedYear?.name ? ` (${selectedYear.name})` : ''}. Elle détermine le montant de la liste des frais et la description.
            </p>
          </div>
        )}
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Fee type</label>
          <select className="field" value={form.feeType ?? 'tuition'} onChange={(e) => set('feeType', e.target.value as PaymentFeeType)} required>
            {/* Inscription or Scolarité only (feedback #500). A legacy row of another type keeps its
                type in the list, so opening it for edit does not silently re-type it. */}
            {[...FORM_FEE_TYPES, ...(payment && !FORM_FEE_TYPES.includes(payment.feeType) ? [payment.feeType] : [])].map((ft) => (
              <option key={ft} value={ft}>
                {FEE_TYPE_LABEL[ft]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Amount</label>
          {payment || !foreign ? (
            <AmountInput value={Number(form.amount) || 0} onChange={(n) => { setAmountTouched(true); set('amount', n); }} required />
          ) : (
            <AmountInput value={original} currency={currency} onChange={(n) => { setAmountTouched(true); setOriginal(n); }} required />
          )}
          {!payment && template && quoted != null && (
            <p className="mt-1 text-xs text-surface-400">Liste des frais : {template.name} — {quoted.toLocaleString('fr-FR', { minimumFractionDigits: 2 })} {foreign ? currency : 'DT'}</p>
          )}
          {!payment && template && quoted == null && (
            <p className="mt-1 text-xs text-surface-400">Pas de prix en {currency} dans la liste des frais : saisissez le montant.</p>
          )}
        </div>
        {!payment && (
          <>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Devise</label>
              <select className="field" value={currency} onChange={(e) => { setAmountTouched(false); pickCurrency(e.target.value as PaymentCurrency); }}>
                <option value="TND">DT (TND)</option>
                <option value="EUR">Euro (EUR)</option>
                <option value="USD">Dollar (USD)</option>
              </select>
            </div>
            {foreign && (
              <div>
                <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Taux de change</label>
                <AmountInput value={rateNum} onChange={(n) => setRate(n ? String(n) : '')} currency={`DT / ${currency}`} decimals={4} required />
                <p className="mt-1 text-xs text-surface-400">Valeur en DT : <span className="font-medium tabular-nums">{money(amountDt)}</span></p>
              </div>
            )}
          </>
        )}
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Due date</label>
          <input className="field" type="date" value={form.dueDate} onChange={(e) => set('dueDate', e.target.value)} required />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
            Description <span className="text-surface-400">(optional)</span>
          </label>
          <input className="field" value={form.description ?? ''} onChange={(e) => { setDescriptionTouched(true); set('description', e.target.value); }} placeholder="e.g. Term 1 tuition" />
          {!payment && (
            <p className="mt-1 text-xs text-surface-400">
              {descriptionTouched && form.description !== autoDescription ? (
                <>
                  Texte personnalisé.{' '}
                  <button type="button" className="font-medium text-brand-700 hover:underline dark:text-brand-300" onClick={() => { setDescriptionTouched(false); set('description', autoDescription); }}>
                    Revenir à la description automatique
                  </button>
                </>
              ) : (
                'Générée automatiquement : type de frais, niveau, filière, année universitaire.'
              )}
            </p>
          )}
        </div>
        {templateSpec?.template && (customTokens.length > 0 || autoTokens.length > 0) && (
          <div className="rounded-lg border border-dashed border-surface-300 p-3 sm:col-span-2 dark:border-surface-700">
            <p className="text-xs font-semibold uppercase tracking-wide text-surface-500">
              Fields from the template « {templateSpec.template.name} »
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
                      placeholder={`{{${token}}}`}
                    />
                  </div>
                ))}
              </div>
            )}
            {autoTokens.length > 0 && (
              <p className="mt-2 text-xs text-surface-500">
                Filled automatically: {autoTokens.map(humanizeToken).join(', ')}.
              </p>
            )}
          </div>
        )}
        {!payment && (
          <>
            <div className="sm:col-span-2">
              <span className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Règlement</span>
              <div role="radiogroup" aria-label="Règlement" className="flex gap-6 text-sm">
                <label className="flex items-center gap-2">
                  <input type="radio" name="direction" checked={form.direction !== 'out'} onChange={() => set('direction', 'in')} /> Encaissement
                </label>
                <label className="flex items-center gap-2">
                  <input type="radio" name="direction" checked={form.direction === 'out'} onChange={() => set('direction', 'out')} /> Décaissement
                </label>
              </div>
              {form.direction === 'out' && (
                <p className="mt-1 text-xs text-surface-400">Remboursement versé à l'étudiant : il est enregistré comme une sortie d'argent et n'entre pas dans les sommes encaissées.</p>
              )}
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Mode de paiement</label>
              <select className="field" value={form.paymentMethod ?? 'cash'} onChange={(e) => set('paymentMethod', e.target.value as PaymentMethod)}>
                {FORM_METHODS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </div>
            <div>
              <span className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Statut</span>
              <p className="flex h-[2.625rem] items-center"><Badge tone="success">Payé automatiquement</Badge></p>
            </div>
          </>
        )}
        {payment ? (
          <>
            {/* Legacy rows created before the receipt ledger existed carry a
                hand-set status/reference; keep them editable here. Once a
                receipt exists the server derives the status itself. */}
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Status</label>
              <select className="field" value={form.status} onChange={(e) => set('status', e.target.value as PaymentStatus)}>
                <option value="unpaid">Unpaid</option>
                <option value="partial">Partial</option>
                <option value="paid">Paid</option>
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
                Reference <span className="text-surface-400">(optional)</span>
              </label>
              <input className="field" value={form.reference ?? ''} onChange={(e) => set('reference', e.target.value)} placeholder="e.g. bank transfer receipt id" />
            </div>
            {payment.invoiceNumber && (
              <p className="text-xs text-surface-500 sm:col-span-2">Invoice number: <span className="font-mono">{payment.invoiceNumber}</span></p>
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
    if (!(value > 0)) { setError('Enter an amount greater than zero.'); return; }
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
    if (!window.confirm('Delete this receipt? The fee status will be recalculated.')) return;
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
          <h3 className="text-lg font-semibold">Record a payment</h3>
          <p className="mt-1 text-sm text-surface-500">
            {payment.studentName ?? `#${payment.studentId}`} · {money(payment.amount)}
            {payment.description ? ` · ${payment.description}` : ''}
          </p>
        </div>

        {settlement && (
          <div className="grid grid-cols-3 gap-2 rounded-xl bg-surface-50 p-3 text-center text-sm dark:bg-surface-800/60">
            <div>
              <p className="text-xs text-surface-500">Fee</p>
              <p className="font-semibold">{money(settlement.amount)}</p>
            </div>
            <div>
              <p className="text-xs text-surface-500">Already paid</p>
              <p className="font-semibold text-emerald-600 dark:text-emerald-400">{money(settlement.amountPaid)}</p>
            </div>
            <div>
              <p className="text-xs text-surface-500">Remaining</p>
              <p className="font-semibold text-amber-600 dark:text-amber-400">{money(settlement.remaining)}</p>
            </div>
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Amount</label>
            <AmountInput value={parseAmount(amount)} onChange={(n) => setAmount(n ? String(n) : '')} required autoFocus />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Received on</label>
            <input className="field" type="date" value={receivedOn} onChange={(e) => setReceivedOn(e.target.value)} />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Method</label>
            <select className="field" value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
              {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{PAYMENT_METHOD_LABEL[m]}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Reference</label>
            <input className="field" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Transfer id, cheque no…" />
          </div>
        </div>

        {settlement && settlement.receipts.length > 0 && (
          <div>
            <p className="mb-1.5 text-sm font-medium text-surface-700 dark:text-surface-300">Payments already recorded</p>
            <ul className="divide-y divide-surface-100 rounded-xl border border-surface-200 text-sm dark:divide-surface-800 dark:border-surface-800">
              {settlement.receipts.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-2 px-3 py-2">
                  <span className="min-w-0 truncate">
                    <span className="font-mono text-xs text-surface-500">{r.receiptNumber}</span>
                    <span className="ml-2 text-surface-600 dark:text-surface-300">{r.receivedOn} · {PAYMENT_METHOD_LABEL[r.method] ?? r.method}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    <span className="font-semibold">{money(r.amount)}</span>
                    <button type="button" className="grid h-7 w-7 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10" title="Delete this receipt" onClick={() => removeReceipt(r.id)}>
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
            Close
          </button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null} Record payment
          </button>
        </div>
      </form>
    </Overlay>
  );
}

function ConfirmMarkPaid({ payment, onCancel, onConfirm }: { payment: Payment; onCancel: () => void; onConfirm: () => void | Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <Overlay onClose={onCancel}>
      <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <h2 className="text-lg font-semibold">Mark as paid?</h2>
        <p className="text-sm text-surface-600 dark:text-surface-300">
          Mark <span className="font-medium">{money(payment.amount)}</span>
          {payment.studentName ? <> for <span className="font-medium">{payment.studentName}</span></> : null} as paid today. This sets the status to Paid.
        </p>
        <div className="flex justify-end gap-2 pt-2">
          <button className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onCancel} disabled={busy}>
            Cancel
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
            Mark paid
          </button>
        </div>
      </div>
    </Overlay>
  );
}

function ConfirmDelete({ payment, onCancel, onConfirm }: { payment: Payment; onCancel: () => void; onConfirm: () => void | Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <Overlay onClose={onCancel}>
      <div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <AlertTriangle size={18} className="text-red-500" /> Delete payment?
        </h2>
        <p className="text-sm text-surface-600 dark:text-surface-300">
          This permanently removes the <span className="font-medium">{money(payment.amount)}</span> payment
          {payment.studentName ? <> for <span className="font-medium">{payment.studentName}</span></> : null}. This cannot be undone.
        </p>
        <div className="flex justify-end gap-2 pt-2">
          <button className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onCancel} disabled={busy}>
            Cancel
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
            Delete
          </button>
        </div>
      </div>
    </Overlay>
  );
}

