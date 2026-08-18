import { useEffect, useMemo, useState, FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Wallet,
  ClipboardList,
  FileText,
  Award,
  BarChart3,
  Banknote,
  CreditCard,
  CalendarClock,
  PiggyBank,
  Plus,
  Loader2,
  Pencil,
  Trash2,
  X,
  Download,
  Receipt,
  Ban,
  Send,
} from 'lucide-react';
import {
  apiListFeeTemplates,
  apiCreateFeeTemplate,
  apiUpdateFeeTemplate,
  apiDeleteFeeTemplate,
  apiAssignFeeTemplate,
  apiListPrograms,
  apiListStudents,
  apiListPayments,
  apiUpdatePayment,
  apiOpenDocumentPdf,
  apiListScholarships,
  apiSetScholarship,
  apiDeleteScholarship,
  apiPaymentReport,
  apiTeacherPaymentSummary,
  FeeTemplate,
  FeeTemplateInput,
  Program,
  Student,
  Payment,
  PaymentStatus,
  PAYMENT_FEE_TYPES,
  PaymentFeeType,
  Scholarship,
  ScholarshipType,
  SCHOLARSHIP_TYPES,
  PaymentReport,
  TeacherPaymentSummary,
} from '../api';
import { useAcademicYear } from '../academic-year';
import { useToast } from '../toast';
import { downloadCsv } from '../utils/exportCsv';
import { PaymentsPage } from './PaymentsPage';
import { TeacherPaymentsPage } from './TeacherPaymentsPage';
import { ExpensesPage } from './dashboard/caisse/ExpensesPage';
import { RegisterPage } from './dashboard/caisse/RegisterPage';
import { InstallmentsPage } from './dashboard/caisse/InstallmentsPage';
import { useSubscription } from '../subscription';
import { PageContainer, PageHeader } from '../components/ui/Page';
import { EmptyState } from '../components/ui/States';
import { money } from '../utils/format';
import { StatusBadge } from '../components/ui/Badge';
import { Overlay } from '../components/ui/Modal';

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

type Tab =
  | 'fees' | 'payments' | 'documents' | 'scholarships' | 'reports'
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
  { key: 'fees', label: 'Frais de scolarité', icon: <ClipboardList size={16} />, feature: 'student-payments' },
  { key: 'payments', label: 'Paiements', icon: <Wallet size={16} />, feature: 'student-payments' },
  { key: 'installments', label: 'Échéanciers', icon: <CalendarClock size={16} />, feature: 'cash' },
  { key: 'documents', label: 'Factures & Reçus', icon: <FileText size={16} />, feature: 'student-payments' },
  { key: 'scholarships', label: 'Bourses', icon: <Award size={16} />, feature: 'student-payments' },
  { key: 'payroll', label: 'Horaire enseignants', icon: <Banknote size={16} />, feature: 'teacher-payments' },
  { key: 'expenses', label: 'Dépenses', icon: <CreditCard size={16} />, feature: 'cash' },
  { key: 'register', label: 'Caisse', icon: <PiggyBank size={16} />, feature: 'cash' },
  { key: 'reports', label: 'Rapports financiers', icon: <BarChart3 size={16} />, feature: 'student-payments' },
];

export function FinancesPage() {
  const { hasFeature } = useSubscription();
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
      {visible.length === 0 ? (
        <div className="card p-0">
          <EmptyState
            icon={<PiggyBank size={26} />}
            title="No finance modules are enabled"
            description="Tuition payments, teacher payroll and the cash register are each part of a subscription tier. Ask an administrator to enable one."
          />
        </div>
      ) : (
      <>
      <div
        role="tablist"
        aria-label="Finance sections"
        className="flex flex-wrap gap-1 border-b border-surface-200 dark:border-surface-800"
      >
        {visible.map((tb) => (
          <button
            key={tb.key}
            role="tab"
            aria-selected={tab === tb.key}
            onClick={() => select(tb.key)}
            className={'flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/50 ' + (tab === tb.key ? 'border-brand-600 text-brand-700 dark:text-brand-300' : 'border-transparent text-surface-500 hover:text-surface-800 dark:hover:text-surface-200')}
          >
            {tb.icon} {tb.label}
          </button>
        ))}
      </div>
      {tab === 'fees' && <FeesTab />}
      {tab === 'payments' && <PaymentsPage embedded />}
      {tab === 'installments' && <InstallmentsPage embedded />}
      {tab === 'documents' && <DocumentsTab />}
      {tab === 'scholarships' && <ScholarshipsTab />}
      {tab === 'reports' && <ReportsTab />}
      {tab === 'payroll' && <TeacherPaymentsPage embedded />}
      {tab === 'expenses' && <ExpensesPage embedded />}
      {tab === 'register' && <RegisterPage embedded />}
      </>
      )}
    </PageContainer>
  );
}

/* ======================= 1. Frais de scolarité ======================= */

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
  const { selected: year } = useAcademicYear();
  const academicYearId = year ? String(year.id) : undefined;
  const [templates, setTemplates] = useState<FeeTemplate[]>([]);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<{ template: FeeTemplate | null } | null>(null);
  const [assigning, setAssigning] = useState<FeeTemplate | null>(null);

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
                {templates.map((tpl) => (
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
      </div>

      {editing && (
        <FeeTemplateModal
          template={editing.template}
          programs={programs}
          academicYearId={academicYearId}
          onClose={() => setEditing(null)}
          onSaved={async () => { setEditing(null); await reload(); }}
        />
      )}
      {assigning && (
        <AssignFeeModal
          template={assigning}
          academicYearId={academicYearId}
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
  academicYearId,
  onClose,
  onSaved,
}: {
  template: FeeTemplate | null;
  programs: Program[];
  academicYearId?: string;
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
        ...(template ? {} : { academicYearId }),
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
  academicYearId,
  onClose,
  onAssigned,
}: {
  template: FeeTemplate;
  academicYearId?: string;
  onClose: () => void;
  onAssigned: (count: number) => void;
}) {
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
      const res = await apiAssignFeeTemplate(template.id, { studentIds: [...selected], dueDate, academicYearId });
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

/* ===================== 3. Factures & Reçus ===================== */

function DocumentsTab() {
  const toast = useToast();
  const { selected: year } = useAcademicYear();
  const academicYearId = year ? String(year.id) : undefined;
  const [payments, setPayments] = useState<Payment[]>([]);
  const [statusFilter, setStatusFilter] = useState<'' | PaymentStatus>('');
  const [loading, setLoading] = useState(true);

  async function reload() {
    setLoading(true);
    try {
      setPayments(await apiListPayments({ status: statusFilter || undefined, academicYearId }));
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { reload(); }, [statusFilter, academicYearId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function voidDoc(p: Payment) {
    if (!window.confirm(`Cancel invoice ${p.invoiceNumber ?? p.id}? Use this when a fee was waived.`)) return;
    try {
      await apiUpdatePayment(p.id, { status: 'cancelled' });
      await reload();
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }

  const exportCsv = () => downloadCsv('invoices', payments, [
    { header: 'Invoice #', value: (p) => p.invoiceNumber },
    { header: 'Student', value: (p) => p.studentName ?? p.studentId },
    { header: 'Amount', value: (p) => p.amount },
    { header: 'Status', value: (p) => p.status },
    { header: 'Due date', value: (p) => p.dueDate },
    { header: 'Paid on', value: (p) => p.paymentDate },
  ]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-48">
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Status</label>
          <select className="field" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as '' | PaymentStatus)}>
            <option value="">All statuses</option>
            <option value="unpaid">Unpaid (invoice only)</option>
            <option value="partial">Partial (invoice + receipt)</option>
            <option value="paid">Paid (invoice + receipt)</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </div>
        <button
          className="inline-flex items-center rounded-lg border border-surface-200 px-3 py-2.5 text-sm font-semibold hover:bg-surface-50 disabled:opacity-40 dark:border-surface-700 dark:hover:bg-surface-800"
          onClick={exportCsv}
          disabled={payments.length === 0}
        >
          <Download size={16} className="mr-1.5" /> Export
        </button>
      </div>

      <div className="card p-0 overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> Loading…</div>
        ) : payments.length === 0 ? (
          <div className="py-12 text-center text-sm text-surface-400">No invoices yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                  <th className="px-4 py-2">Invoice #</th>
                  <th className="px-4 py-2">Student</th>
                  <th className="px-4 py-2 text-right">Amount</th>
                  <th className="px-4 py-2">Status</th>
                  <th className="px-4 py-2 text-right">Documents</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                {payments.map((p) => (
                  <tr key={p.id}>
                    <td className="px-4 py-2 font-mono text-xs">{p.invoiceNumber ?? `#${p.id}`}</td>
                    <td className="px-4 py-2 font-medium">{p.studentName ?? p.studentId}</td>
                    <td className="px-4 py-2 text-right font-semibold">{money(p.amount)}</td>
                    {/* The same PaymentStatus enum is a coloured badge on the
                        Paiements tab and was plain grey text here — identical
                        data, two renderings, one click apart. */}
                    <td className="px-4 py-2"><StatusBadge status={p.status} label={p.status.charAt(0).toUpperCase() + p.status.slice(1)} /></td>
                    <td className="px-4 py-2">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
                          title="Invoice (PDF)"
                          onClick={() => apiOpenDocumentPdf('invoice', { paymentId: p.id }).catch((e) => toast((e as Error).message, 'error'))}
                        >
                          <Download size={15} />
                        </button>
                        {(p.status === 'paid' || p.status === 'partial') && (
                          <button
                            className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
                            title="Receipt (PDF)"
                            onClick={() => apiOpenDocumentPdf('payment-receipt', { paymentId: p.id }).catch((e) => toast((e as Error).message, 'error'))}
                          >
                            <Receipt size={15} />
                          </button>
                        )}
                        {p.status !== 'cancelled' && (
                          <button className="grid h-8 w-8 place-items-center rounded-lg text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-500/10" title="Cancel" onClick={() => voidDoc(p)}>
                            <Ban size={15} />
                          </button>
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
    </div>
  );
}

/* ============================ 4. Bourses ============================ */

const SCHOLARSHIP_TYPE_LABEL: Record<ScholarshipType, string> = {
  full: 'Full',
  partial: 'Partial',
  merit: 'Merit-based',
  need: 'Need-based',
  external: 'External',
  other: 'Other',
};

function ScholarshipsTab() {
  const toast = useToast();
  const { selected: year } = useAcademicYear();
  const academicYearId = year ? String(year.id) : undefined;
  const [scholarships, setScholarships] = useState<Scholarship[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<{ scholarship: Scholarship | null } | null>(null);

  async function reload() {
    setLoading(true);
    try {
      const [s, st] = await Promise.all([apiListScholarships(), apiListStudents()]);
      setScholarships(s);
      setStudents(st);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { reload(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const studentName = useMemo(() => new Map(students.map((s) => [s.id, s.name])), [students]);
  const total = scholarships.reduce((sum, s) => sum + s.amount, 0);

  async function remove(s: Scholarship) {
    if (!window.confirm(`Remove the scholarship for ${studentName.get(s.studentId) ?? s.studentId}?`)) return;
    try {
      await apiDeleteScholarship(s.studentId, s.academicYearId ?? undefined);
      await reload();
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="card">
          <p className="text-sm text-surface-500">Active scholarships</p>
          <p className="mt-2 text-2xl font-bold">{scholarships.length}</p>
        </div>
        <div className="card">
          <p className="text-sm text-surface-500">Total granted</p>
          <p className="mt-2 text-2xl font-bold text-brand-700 dark:text-brand-300">{money(total)}</p>
        </div>
      </div>

      <div className="card p-0 overflow-hidden">
        <div className="flex items-center justify-between border-b border-surface-200 p-4 dark:border-surface-800">
          <h3 className="text-sm font-semibold text-surface-800 dark:text-surface-200">Scholarships</h3>
          <button className="btn-primary" onClick={() => setEditing({ scholarship: null })}>
            <Plus size={16} className="mr-1.5" /> Award scholarship
          </button>
        </div>
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> Loading…</div>
        ) : scholarships.length === 0 ? (
          <div className="py-12 text-center text-sm text-surface-400">No scholarships awarded yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-xs uppercase tracking-wide text-surface-400 dark:border-surface-800">
                  <th className="px-4 py-2">Student</th>
                  <th className="px-4 py-2">Type</th>
                  <th className="px-4 py-2">Provider</th>
                  <th className="px-4 py-2 text-right">Amount</th>
                  <th className="px-4 py-2">Dates</th>
                  <th className="px-4 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                {scholarships.map((s) => (
                  <tr key={s.id}>
                    <td className="px-4 py-2 font-medium">
                      {studentName.get(s.studentId) ?? s.studentId}
                      {s.description && <span className="block text-xs font-normal text-surface-400">{s.description}</span>}
                    </td>
                    <td className="px-4 py-2 text-surface-500">{SCHOLARSHIP_TYPE_LABEL[s.type]}</td>
                    <td className="px-4 py-2 text-surface-500">{s.provider ?? '—'}</td>
                    <td className="px-4 py-2 text-right font-semibold">{money(s.amount)}</td>
                    <td className="px-4 py-2 text-xs text-surface-500">{s.startDate ?? '—'}{s.endDate ? ` → ${s.endDate}` : ''}</td>
                    <td className="px-4 py-2">
                      <div className="flex items-center justify-end gap-1">
                        <button className="grid h-8 w-8 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800" title="Edit" onClick={() => setEditing({ scholarship: s })}>
                          <Pencil size={15} />
                        </button>
                        <button className="grid h-8 w-8 place-items-center rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10" title="Remove" onClick={() => remove(s)}>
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
      </div>

      {editing && (
        <ScholarshipModal
          scholarship={editing.scholarship}
          students={students}
          academicYearId={academicYearId}
          onClose={() => setEditing(null)}
          onSaved={async () => { setEditing(null); await reload(); }}
        />
      )}
    </div>
  );
}

function ScholarshipModal({
  scholarship,
  students,
  academicYearId,
  onClose,
  onSaved,
}: {
  scholarship: Scholarship | null;
  students: Student[];
  academicYearId?: string;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const [studentId, setStudentId] = useState(scholarship?.studentId ?? '');
  const [query, setQuery] = useState('');
  const [amount, setAmount] = useState(scholarship?.amount ?? 0);
  const [type, setType] = useState<ScholarshipType>(scholarship?.type ?? 'merit');
  const [provider, setProvider] = useState(scholarship?.provider ?? '');
  const [startDate, setStartDate] = useState(scholarship?.startDate ?? '');
  const [endDate, setEndDate] = useState(scholarship?.endDate ?? '');
  const [description, setDescription] = useState(scholarship?.description ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const filteredStudents = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return students;
    return students.filter((s) => String(s.id) === studentId || (s.name ?? '').toLowerCase().includes(q));
  }, [students, query, studentId]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      if (!studentId) throw new Error('Please select a student');
      if (!(Number(amount) >= 0)) throw new Error('Amount must be 0 or more');
      await apiSetScholarship({
        studentId,
        amount: Number(amount),
        academicYearId: scholarship?.academicYearId ?? academicYearId,
        description: description.trim() || undefined,
        type,
        provider: provider.trim() || null,
        startDate: startDate || null,
        endDate: endDate || null,
      });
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
          <h2 className="text-lg font-semibold">{scholarship ? 'Edit scholarship' : 'Award scholarship'}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label="Close"><X size={18} /></button>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Student</label>
            {scholarship ? (
              <input className="field bg-surface-50 dark:bg-surface-800" value={students.find((s) => s.id === studentId)?.name ?? studentId} disabled />
            ) : (
              <>
                <input className="field mb-2" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search students by name…" />
                <select className="field" value={studentId} onChange={(e) => setStudentId(e.target.value)} required>
                  <option value="">Select a student…</option>
                  {filteredStudents.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </>
            )}
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Type</label>
            <select className="field" value={type} onChange={(e) => setType(e.target.value as ScholarshipType)}>
              {SCHOLARSHIP_TYPES.map((t) => <option key={t} value={t}>{SCHOLARSHIP_TYPE_LABEL[t]}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Amount (DT, 0 clears it)</label>
            <input className="field" type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(Number(e.target.value))} required />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Provider <span className="text-surface-400">(if external)</span></label>
            <input className="field" value={provider} onChange={(e) => setProvider(e.target.value)} placeholder="e.g. Ministry of Education" />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Start date</label>
            <input className="field" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">End date</label>
            <input className="field" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Description <span className="text-surface-400">(optional)</span></label>
            <input className="field" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Merit award, top 5% of class" />
          </div>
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

