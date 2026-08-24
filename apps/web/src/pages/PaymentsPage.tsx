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
  apiOpenDocumentPdf,
  apiCreateReceipt,
  apiDeleteReceipt,
  apiPaymentSettlement,
  PaymentSettlement,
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
import { downloadCsv } from '../utils/exportCsv';
import { money } from '../utils/format';
import { Badge } from '../components/ui/Badge';
import { Modal, Overlay } from '../components/ui/Modal';

const PAGE_SIZE = 8;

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
    apiListStudents().then(setStudents).catch(() => setStudents([]));
  }, []);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      const [list, sum] = await Promise.all([
        apiListPayments({ status: filterStatus || undefined, studentId: filterStudent || undefined }),
        apiPaymentSummary(filterStudent || undefined),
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
  }, [filterStatus, filterStudent]); // eslint-disable-line react-hooks/exhaustive-deps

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

function PaymentModal({
  payment,
  students,
  onClose,
  onSaved,
}: {
  payment: Payment | null;
  students: Student[];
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
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof PaymentInput>(k: K, v: PaymentInput[K]) => setForm((f) => ({ ...f, [k]: v }));

  // A plain <select> of every student was unusable on a tenant with thousands
  // of them (reported as a "recording payment" display problem on
  // iteam_university, 2000+ students) — narrow the option list with a search
  // box, same idiom as AssignFeeModal's `query`/`filtered` a few tabs over.
  //
  // A substring match alone isn't enough at THIS scale: many students share
  // very common first/last names (verified live — typing "a" only trims
  // ~2050 down to ~1950), so an unbounded filtered <select> was still a
  // barely-scrollable wall of near-duplicate names — the follow-up feedback
  // ("filtering is not working") was reporting exactly this, not a bug in
  // the filter itself. Cap the visible options the same way the Timetable
  // class palette solved the identical problem (PALETTE_PAGE = 50 there) and
  // say so, so "keep typing" is the obvious next step instead of scrolling.
  const STUDENT_OPTION_CAP = 50;
  const [studentQuery, setStudentQuery] = useState('');
  const matchedStudents = useMemo(() => {
    const q = studentQuery.trim().toLowerCase();
    return q ? students.filter((s) => (s.name ?? '').toLowerCase().includes(q)) : students;
  }, [students, studentQuery]);
  const filteredStudents = useMemo(() => {
    const capped = matchedStudents.slice(0, STUDENT_OPTION_CAP);
    // Always keep the currently-selected student in the list even if it no
    // longer matches the query or fell outside the cap — otherwise typing a
    // search on an EDIT would silently clear the selection out from under
    // the <select>.
    const current = students.find((s) => s.id === form.studentId);
    if (current && !capped.some((s) => s.id === current.id)) capped.unshift(current);
    return capped;
  }, [matchedStudents, students, form.studentId]);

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
      };
      // An empty invoice number lets the server generate one (INV-YYYY-######).
      if ((form.invoiceNumber ?? '').trim()) payload.invoiceNumber = form.invoiceNumber!.trim();
      if (payment) await apiUpdatePayment(payment.id, payload);
      else await apiCreatePayment({ ...payload, description: payload.description ?? undefined });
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
        {/* A separate labeled field (not sharing the "Student" label) so
            `fieldByLabel(modal, 'Student')` in payments.spec.ts still finds
            the <select> immediately after the "Student" label — see the
            xpath following::-axis note in tests/utils/ui.ts. */}
        <div className="sm:col-span-2">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Filter students</label>
          <input
            className="field"
            value={studentQuery}
            onChange={(e) => setStudentQuery(e.target.value)}
            placeholder="Search by name…"
          />
          {matchedStudents.length > STUDENT_OPTION_CAP && (
            <p className="mt-1 text-xs text-surface-500">
              Showing {STUDENT_OPTION_CAP} of {matchedStudents.length} matches — keep typing to narrow further.
            </p>
          )}
        </div>
        <div className="sm:col-span-2">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Student</label>
          <select className="field" value={form.studentId} onChange={(e) => set('studentId', e.target.value)} required>
            <option value="">Select a student…</option>
            {filteredStudents.map((s) => (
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
            <input className="field" type="number" step="0.01" min="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required autoFocus />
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

