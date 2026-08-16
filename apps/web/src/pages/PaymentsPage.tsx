import { useEffect, useMemo, useState, FormEvent } from 'react';
import { Wallet, Plus, Loader2, Pencil, Trash2, ChevronLeft, ChevronRight, X, CheckCircle2, AlertTriangle, Download, Receipt, Ban } from 'lucide-react';
import {
  apiListPayments,
  apiCreatePayment,
  apiUpdatePayment,
  apiDeletePayment,
  apiMarkPaymentPaid,
  apiPaymentSummary,
  apiListStudents,
  apiOpenDocumentPdf,
  Payment,
  PaymentInput,
  PaymentStatus,
  PaymentMethod,
  PAYMENT_METHODS,
  PaymentSummary,
  Student,
} from '../api';
import { useAuth } from '../auth';
import { useSubscription } from '../subscription';
import { useModuleLabel } from '../hooks/useModuleLabel';
import { useAcademicYear } from '../academic-year';
import { downloadCsv } from '../utils/exportCsv';

const PAGE_SIZE = 8;

/** Amounts are tracked in Tunisian dinar (matches the app's pricing copy). */
function money(n: number): string {
  return `${n.toFixed(2)} DT`;
}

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
export function PaymentsPage() {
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
  const { selected } = useAcademicYear();
  const academicYearId = selected ? String(selected.id) : undefined;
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
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{moduleTitle}</h1>
          <p className="mt-1 text-surface-500">Track tuition &amp; fees. Record offline payments and follow up on overdue balances.</p>
        </div>
        <div className="flex items-center gap-2">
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
          <div className="min-w-[200px] flex-1">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Student</label>
            <select className="field" value={filterStudent} onChange={(e) => setFilterStudent(e.target.value)}>
              <option value="">All students</option>
              {students.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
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
                      <td className="px-4 py-3 text-surface-600 dark:text-surface-300">{money(p.amount)}</td>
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
  const cls = overdue
    ? 'bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300'
    : payment.status === 'paid'
    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300'
    : payment.status === 'partial'
    ? 'bg-sky-50 text-sky-700 dark:bg-sky-500/10 dark:text-sky-300'
    : payment.status === 'cancelled'
    ? 'bg-surface-100 text-surface-500 dark:bg-surface-800 dark:text-surface-400'
    : 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300';
  return <span className={`inline-block rounded-md px-2 py-0.5 text-xs font-semibold ${cls}`}>{label}</span>;
}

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
  const [form, setForm] = useState<PaymentInput>({
    studentId: payment?.studentId ?? '',
    amount: payment?.amount ?? 0,
    dueDate: payment?.dueDate ?? today(),
    description: payment?.description ?? '',
    status: payment?.status ?? 'unpaid',
    paymentMethod: payment?.paymentMethod ?? 'cash',
    invoiceNumber: payment?.invoiceNumber ?? '',
    reference: payment?.reference ?? '',
    academicYearId,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof PaymentInput>(k: K, v: PaymentInput[K]) => setForm((f) => ({ ...f, [k]: v }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const amount = Number(form.amount);
      if (!(amount > 0)) throw new Error('Amount must be greater than 0');
      if (!form.studentId) throw new Error('Please select a student');
      const payload: PaymentInput = {
        studentId: form.studentId,
        amount,
        dueDate: form.dueDate,
        description: (form.description ?? '').toString().trim() || null,
        status: form.status,
        paymentMethod: form.paymentMethod,
        reference: (form.reference ?? '').toString().trim() || null,
        academicYearId,
      };
      // An empty invoice number lets the server generate one (INV-YYYY-######).
      if ((form.invoiceNumber ?? '').trim()) payload.invoiceNumber = form.invoiceNumber!.trim();
      if (payment) await apiUpdatePayment(payment.id, payload);
      else await apiCreatePayment({ ...payload, description: payload.description ?? undefined, academicYearId });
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
          <h2 className="text-lg font-semibold">{payment ? 'Edit payment' : 'Record payment'}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600">
            <X size={18} />
          </button>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Student</label>
            <select className="field" value={form.studentId} onChange={(e) => set('studentId', e.target.value)} required>
              <option value="">Select a student…</option>
              {students.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Amount (DT)</label>
            <input className="field" type="number" min={0.01} step="0.01" value={form.amount} onChange={(e) => set('amount', Number(e.target.value))} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Due date</label>
            <input className="field" type="date" value={form.dueDate} onChange={(e) => set('dueDate', e.target.value)} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Payment method</label>
            <select className="field" value={form.paymentMethod} onChange={(e) => set('paymentMethod', e.target.value as PaymentMethod)}>
              {PAYMENT_METHODS.map((m) => (
                <option key={m} value={m}>
                  {PAYMENT_METHOD_LABEL[m]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
              Invoice number <span className="text-surface-400">(blank = auto)</span>
            </label>
            <input
              className="field"
              value={form.invoiceNumber ?? ''}
              onChange={(e) => set('invoiceNumber', e.target.value)}
              placeholder="INV-2026-000123"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
              Reference <span className="text-surface-400">(optional)</span>
            </label>
            <input className="field" value={form.reference ?? ''} onChange={(e) => set('reference', e.target.value)} placeholder="e.g. bank transfer receipt id" />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Status</label>
            <select className="field" value={form.status} onChange={(e) => set('status', e.target.value as PaymentStatus)}>
              <option value="unpaid">Unpaid</option>
              <option value="partial">Partial</option>
              <option value="paid">Paid</option>
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
              Description <span className="text-surface-400">(optional)</span>
            </label>
            <input className="field" value={form.description ?? ''} onChange={(e) => set('description', e.target.value)} placeholder="e.g. Term 1 tuition" />
          </div>
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}
            {saving ? 'Saving…' : payment ? 'Save changes' : 'Record payment'}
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

function Overlay({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/40 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {children}
    </div>
  );
}
