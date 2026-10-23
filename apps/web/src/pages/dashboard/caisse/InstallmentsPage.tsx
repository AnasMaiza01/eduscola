import { useCallback, useEffect, useState, FormEvent } from 'react';
import { Pager, usePaged } from '../../../components/ui/Pager';
import { Plus, Loader2, Calendar, CheckCircle2, AlertTriangle, Trash2, Wallet } from 'lucide-react';
import {
  apiListPlans, apiCreatePlan, apiDeletePlan, apiMarkInstallmentPaid,
  apiListStudents, apiListFeeTemplates, apiGetScholarship,
  PlanItem, InstallmentItem, Student, FeeTemplate,
} from '../../../api';
import { useSubscription } from '../../../subscription';
import { useToast } from '../../../toast';
import { PageContainer, PageHeader } from '../../../components/ui/Page';
import { EmptyState, ErrorBanner, LoadingState } from '../../../components/ui/States';
import { Modal, ConfirmModal } from '../../../components/ui/Modal';
import { InputField, Field } from '../../../components/ui/Field';
import { StudentPicker } from '../../../components/StudentPicker';
import { Badge } from '../../../components/ui/Badge';
import { useI18n } from '../../../i18n';
import { formatDate as formatDateIn } from '../../../i18n/runtime';
import { money } from '../../../utils/format';


/** `10 Jan 2026` — the shared formatter's layout, in the interface language. */
const formatDate = (value: string | null | undefined) => formatDateIn(value, { day: '2-digit', month: 'short', year: 'numeric' }) || '—';

/**
 * Local calendar day, not `toISOString()`. The UTC form put "today" an hour
 * behind for this app's audience, so between midnight and 01:00 an installment
 * due today was already flagged overdue.
 */
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** See PaymentsPage — `embedded` drops the page chrome inside Finances. */
export function InstallmentsPage({ embedded = false }: { embedded?: boolean } = {}) {
  const mayWrite = useSubscription().canWrite('cash');
  const toast = useToast();
  const { t, plural } = useI18n();
  const [plans, setPlans] = useState<PlanItem[]>([]);
  const paged = usePaged(plans, 10);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [deleting, setDeleting] = useState<PlanItem | null>(null);
  // "Mark paid" fired on a single click here, while the identical action in
  // Expenses and Payments both asked for confirmation first.
  const [payingInst, setPayingInst] = useState<InstallmentItem | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setPlans(await apiListPlans());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { reload(); }, [reload]);

  async function run(action: () => Promise<unknown>, okMessage: string, done: () => void) {
    setBusy(true);
    try {
      await action();
      toast(okMessage);
      done();
      reload();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  const addButton = mayWrite ? (
    <button className="btn-primary" onClick={() => setShowCreate(true)}>
      <Plus size={16} /> {t('New payment sheet')}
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
          title={t('Installment Plans')}
          subtitle={t('Split a balance into scheduled instalments and track what has been settled.')}
          actions={addButton}
        />
      )}

      {error && <ErrorBanner>{error}</ErrorBanner>}

      {loading ? (
        <div className="card p-0"><LoadingState /></div>
      ) : plans.length === 0 ? (
        // Was floating on the page background while every sibling page put its
        // empty state inside a card.
        <div className="card p-0">
          <EmptyState
            icon={<Wallet size={26} strokeWidth={1.5} />}
            title={t('No installment plans yet')}
            description={t('Create a plan to split a tuition balance into scheduled payments.')}
            action={
              mayWrite ? (
                <button className="btn-primary" onClick={() => setShowCreate(true)}>
                  <Plus size={16} /> {t('New payment sheet')}
                </button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className="space-y-6">
          {paged.rows.map((plan) => {
            const paidCount = plan.installments.filter((i) => i.paidAt).length;
            const totalPaid = plan.installments.filter((i) => i.paidAt).reduce((s, i) => s + i.amount, 0);
            const progress = plan.totalAmount > 0 ? Math.round((totalPaid / plan.totalAmount) * 100) : 0;
            return (
              <div key={plan.id} className="card">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="text-base font-semibold tracking-tight">{plan.label}</h2>
                    <p className="mt-0.5 text-sm text-surface-500">
                      {money(plan.totalAmount)}
                      {' · '}{plural(plan.installmentCount, { one: '{count} installment', other: '{count} installments' })}
                      {' · '}{plural(paidCount, { one: 'singular::{count} paid', other: '{count} paid' })}
                      {' · '}{plural(plan.installments.length - paidCount, { one: 'singular::{count} remaining', other: '{count} remaining' })}
                    </p>
                    {plan.tuitionNetAmount != null && plan.scholarshipPercent ? (
                      <p className="mt-0.5 text-xs text-surface-400">
                        {t('Tuition {amount} → {net} after {percent}% scholarship', { amount: money(plan.tuitionAmount ?? 0), net: money(plan.tuitionNetAmount), percent: plan.scholarshipPercent })}
                        {plan.enrolmentAmount ? ` · ${t('Enrolment {amount}', { amount: money(plan.enrolmentAmount) })}` : ''}
                      </p>
                    ) : null}
                    {plan.description && <p className="mt-1 text-xs text-surface-400">{plan.description}</p>}
                  </div>
                  {mayWrite && (
                    <button
                      className="btn-icon text-red-500 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10"
                      title={t('Delete plan')}
                      aria-label={t('Delete plan: {label}', { label: plan.label })}
                      onClick={() => setDeleting(plan)}
                    >
                      <Trash2 size={16} />
                    </button>
                  )}
                </div>

                <div
                  className="mt-3 h-2 w-full overflow-hidden rounded-full bg-surface-200 dark:bg-surface-700"
                  role="progressbar"
                  aria-valuenow={progress}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label={t('{label} — {percent}% paid', { label: plan.label, percent: progress })}
                >
                  <div className="h-full rounded-full bg-brand-600 transition-all" style={{ width: `${Math.min(progress, 100)}%` }} />
                </div>
                <p className="mt-1 text-xs text-surface-400">{t('{percent}% paid · {paid} of {total}', { percent: progress, paid: money(totalPaid), total: money(plan.totalAmount) })}</p>

                <ul className="mt-4 space-y-2">
                  {plan.installments.map((inst) => {
                    const overdue = !inst.paidAt && inst.dueDate < today();
                    return (
                      <li
                        key={inst.id}
                        // flex-wrap + gap: the row previously could not wrap, so
                        // amount + due date + notes + the button collided on a phone.
                        className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-2.5 text-sm ${
                          inst.paidAt
                            ? 'border-emerald-200 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-900/20'
                            : overdue
                              ? 'border-red-200 bg-red-50 dark:border-red-800 dark:bg-red-900/20'
                              : 'border-surface-200 dark:border-surface-700'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          {inst.paidAt ? (
                            <CheckCircle2 size={18} className="shrink-0 text-emerald-600" aria-hidden="true" />
                          ) : overdue ? (
                            <AlertTriangle size={18} className="shrink-0 text-red-600" aria-hidden="true" />
                          ) : (
                            <Calendar size={18} className="shrink-0 text-surface-400" aria-hidden="true" />
                          )}
                          <div className="min-w-0">
                            <p className="font-medium tabular-nums">{money(inst.amount)}</p>
                            <p className="text-xs text-surface-400">
                              {t('Due {date}', { date: formatDate(inst.dueDate) })}
                              {inst.paidAt ? ` · ${t('Paid {date}', { date: formatDate(inst.paidAt) })}` : ''}
                            </p>
                            {inst.notes && <p className="text-xs text-surface-400">{inst.notes}</p>}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          {/* The row tint and the icon were the ONLY cues for
                              paid/overdue — both colour-only, and the icons carry
                              no accessible name. The badge states it in words. */}
                          <Badge tone={inst.paidAt ? 'success' : overdue ? 'danger' : 'neutral'}>
                            {inst.paidAt ? t('Paid') : overdue ? t('Overdue') : t('Upcoming')}
                          </Badge>
                          {!inst.paidAt && mayWrite && (
                            <button
                              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50"
                              onClick={() => setPayingInst(inst)}
                            >
                              <CheckCircle2 size={14} aria-hidden="true" /> {t('Mark Paid')}
                            </button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
          <Pager paged={paged} />
        </div>
      )}

      {showCreate && (
        <CreatePlanModal
          onClose={() => setShowCreate(false)}
          onSaved={() => { setShowCreate(false); reload(); }}
          toast={toast}
        />
      )}

      {deleting && (
        <ConfirmModal
          title={t('Delete plan?')}
          description={t('"{label}" and all its installments will be permanently removed.', { label: deleting.label })}
          confirmLabel={t('Delete')}
          busy={busy}
          onClose={() => setDeleting(null)}
          onConfirm={() => run(() => apiDeletePlan(deleting.id), t('Plan deleted'), () => setDeleting(null))}
        />
      )}

      {payingInst && (
        <ConfirmModal
          title={t('Mark installment as paid?')}
          description={t('{amount} due {date} will be recorded as paid.', { amount: money(payingInst.amount), date: formatDate(payingInst.dueDate) })}
          confirmLabel={t('Mark paid')}
          destructive={false}
          busy={busy}
          onClose={() => setPayingInst(null)}
          onConfirm={() => run(() => apiMarkInstallmentPaid(payingInst.id), t('Installment marked as paid'), () => setPayingInst(null))}
        />
      )}
    </Wrapper>
  );
}

function CreatePlanModal({
  onClose, onSaved, toast,
}: {
  onClose: () => void;
  onSaved: () => void;
  toast: (msg: string, kind?: 'success' | 'error') => void;
}) {
  // "Fiche de paiement Étudiant" (feedback #490): pick the student, price the
  // sheet from the fee catalogue of THEIR filière, apply the scholarship %,
  // then split what is left across 1–20 instalments.
  const { t } = useI18n();
  const [students, setStudents] = useState<Student[]>([]);
  const [templates, setTemplates] = useState<FeeTemplate[]>([]);
  const [studentId, setStudentId] = useState('');
  const [enrolmentFeeId, setEnrolmentFeeId] = useState('');
  const [tuitionFeeId, setTuitionFeeId] = useState('');
  // Standard = the fee from the filière's fee list; Customized = the admin types the amount (feedback #494).
  // Chosen per fee (feedback #496): standard enrolment + customized tuition, or the opposite.
  const [enrolmentCustom, setEnrolmentCustom] = useState(false);
  const [tuitionCustom, setTuitionCustom] = useState(false);
  const [customEnrolment, setCustomEnrolment] = useState('');
  const [customTuition, setCustomTuition] = useState('');
  const [scholarshipPercent, setScholarshipPercent] = useState('0');
  const [installmentCount, setInstallmentCount] = useState('3');
  const [startDate, setStartDate] = useState(today());
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ student?: string; fee?: string; scholarship?: string; installmentCount?: string }>({});

  useEffect(() => {
    let live = true;
    Promise.all([apiListStudents(), apiListFeeTemplates()])
      .then(([st, tpl]) => { if (live) { setStudents(st); setTemplates(tpl); } })
      .catch((e) => { if (live) setErr((e as Error).message); });
    return () => { live = false; };
  }, []);

  const student = students.find((s) => String(s.id) === studentId) ?? null;
  // The student's own filière plus the school-wide fees (no filière on the template).
  const forStudent = templates.filter((t) => !t.programId || !student?.program_id || String(t.programId) === String(student.program_id));
  const enrolmentOptions = forStudent.filter((t) => t.feeType === 'registration');
  const tuitionOptions = forStudent.filter((t) => t.feeType === 'tuition');
  const parseAmount = (v: string) => { const n = parseFloat(v); return v.trim() !== '' && !isNaN(n) && n >= 0 ? n : null; };
  const enrolmentTpl = enrolmentCustom ? null : enrolmentOptions.find((t) => t.id === enrolmentFeeId) ?? null;
  const tuitionTpl = tuitionCustom ? null : tuitionOptions.find((t) => t.id === tuitionFeeId) ?? null;
  // One shape for both modes (per fee): the amount that goes on the sheet, and the template it came from (none when typed).
  const enrolment = enrolmentCustom ? (parseAmount(customEnrolment) != null ? { id: undefined, amount: parseAmount(customEnrolment) as number } : null) : enrolmentTpl;
  const tuition = tuitionCustom ? (parseAmount(customTuition) != null ? { id: undefined, amount: parseAmount(customTuition) as number } : null) : tuitionTpl;

  function pickStudent(id: string) {
    setStudentId(id);
    setEnrolmentFeeId('');
    setTuitionFeeId('');
    setScholarshipPercent('0');
    if (!id) return;
    // Pre-fill from the scholarship already awarded to this student, if any.
    apiGetScholarship(id)
      .then((sch) => { if (sch?.percentage != null && sch.status === 'active') setScholarshipPercent(String(sch.percentage)); })
      .catch(() => { /* optional pre-fill — the field stays editable */ });
  }

  const pct = Math.min(100, Math.max(0, parseFloat(scholarshipPercent) || 0));
  const tuitionNet = tuition ? Math.round(tuition.amount * (1 - pct / 100) * 100) / 100 : 0;
  const total = Math.round(((enrolment?.amount ?? 0) + tuitionNet) * 100) / 100;
  const count = parseInt(installmentCount, 10);
  const perInstallment = total > 0 && count >= 1 ? money(total / count) : null;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const next: typeof fieldErrors = {};
    if (!student) next.student = t('Select a student.');
    if (!enrolment && !tuition) next.fee = t('Select or enter an enrolment fee or a tuition fee.');
    if ((enrolmentCustom && customEnrolment.trim() !== '' && parseAmount(customEnrolment) == null) || (tuitionCustom && customTuition.trim() !== '' && parseAmount(customTuition) == null)) next.fee = t('Amounts must be zero or more.');
    const rawPct = parseFloat(scholarshipPercent);
    if (scholarshipPercent !== '' && (isNaN(rawPct) || rawPct < 0 || rawPct > 100)) next.scholarship = t('Enter a percentage between 0 and 100.');
    if (!count || count < 1 || count > 20) next.installmentCount = t('Between 1 and 20 installments.');
    setFieldErrors(next);
    if (Object.keys(next).length || !student) return;
    setSaving(true);
    setErr(null);
    try {
      await apiCreatePlan({
        // i18n-ignore: the stored plan label, printed on the school's documents — not interface text
        label: `Fiche de paiement — ${student.name}`,
        installmentCount: count,
        startDate,
        description: description.trim() || undefined,
        studentId,
        enrolmentFeeId: enrolment?.id,
        enrolmentAmount: enrolment?.amount,
        tuitionFeeId: tuition?.id,
        tuitionAmount: tuition?.amount,
        scholarshipPercent: pct,
      });
      toast(t('Payment sheet created'));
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
      title={t('Student payment sheet')}
      description={t("Fees come from the student's filière, or enter them manually. The total is split evenly across the instalments, starting on the date below.")}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>{t('Cancel')}</button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving && <Loader2 size={16} className="animate-spin" />}
            {saving ? t('Creating…') : t('Create sheet')}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {err && <ErrorBanner>{err}</ErrorBanner>}
        <div>
          <StudentPicker students={students} value={studentId} onChange={pickStudent} required autoFocus />
          {fieldErrors.student && <p className="mt-1 text-xs text-red-600">{fieldErrors.student}</p>}
        </div>

        <FeeChoice
          label={t('Enrolment fee')}
          custom={enrolmentCustom}
          onCustom={setEnrolmentCustom}
          options={enrolmentOptions}
          templateId={enrolmentFeeId}
          onTemplate={setEnrolmentFeeId}
          amount={customEnrolment}
          onAmount={setCustomEnrolment}
          disabled={!student}
          emptyHint={student && enrolmentOptions.length === 0 ? t('No enrolment fee defined for this filière.') : undefined}
        />
        <FeeChoice
          label={t('Tuition fee')}
          custom={tuitionCustom}
          onCustom={setTuitionCustom}
          options={tuitionOptions}
          templateId={tuitionFeeId}
          onTemplate={setTuitionFeeId}
          amount={customTuition}
          onAmount={setCustomTuition}
          disabled={!student}
          emptyHint={student && tuitionOptions.length === 0 ? t('No tuition fee defined for this filière.') : undefined}
        />
        {fieldErrors.fee && <p className="-mt-2 text-xs text-red-600">{fieldErrors.fee}</p>}

        <div className="grid gap-4 sm:grid-cols-2">
          <InputField
            label={t('Scholarship applied')}
            hint={t('In %')}
            type="number"
            min="0"
            max="100"
            step="0.01"
            value={scholarshipPercent}
            onChange={(e) => setScholarshipPercent(e.target.value)}
            error={fieldErrors.scholarship}
          />
          <InputField
            label={t('Installments')}
            hint={perInstallment ? t('{amount} each', { amount: perInstallment }) : t('Between 1 and 20')}
            required
            type="number"
            min="1"
            max="20"
            value={installmentCount}
            onChange={(e) => setInstallmentCount(e.target.value)}
            error={fieldErrors.installmentCount}
          />
        </div>

        {(enrolment || tuition) && (
          <dl className="space-y-1 rounded-lg border border-surface-200 p-3 text-sm dark:border-surface-700">
            {enrolment && <div className="flex justify-between"><dt>{t('Enrolment fee')}</dt><dd className="tabular-nums">{money(enrolment.amount)}</dd></div>}
            {tuition && <div className="flex justify-between"><dt>{t('Tuition fee')}</dt><dd className="tabular-nums">{money(tuition.amount)}</dd></div>}
            {tuition && pct > 0 && (
              <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                <dt>{t('Tuition after {percent}% scholarship', { percent: pct })}</dt><dd className="tabular-nums">{money(tuitionNet)}</dd>
              </div>
            )}
            <div className="flex justify-between border-t border-surface-200 pt-1 font-semibold dark:border-surface-700">
              <dt>{t('Total to pay')}</dt><dd className="tabular-nums">{money(total)}</dd>
            </div>
          </dl>
        )}

        <InputField
          label={t('Start date')}
          type="date"
          value={startDate}
          onChange={(e) => setStartDate(e.target.value)}
        />
        <Field label={t('Description')}>
          {(a11y) => (
            <textarea
              {...a11y}
              className="field"
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t('Optional notes…')}
            />
          )}
        </Field>
      </div>
    </Modal>
  );
}

/** One fee line of the payment sheet: Standard (pick from the filière's fee list) or Customized (type the amount). */
function FeeChoice({
  label, custom, onCustom, options, templateId, onTemplate, amount, onAmount, disabled, emptyHint,
}: {
  label: string;
  custom: boolean;
  onCustom: (custom: boolean) => void;
  options: FeeTemplate[];
  templateId: string;
  onTemplate: (id: string) => void;
  amount: string;
  onAmount: (v: string) => void;
  disabled: boolean;
  emptyHint?: string;
}) {
  const { t } = useI18n();
  const group = `fee-mode-${label}`;
  const picked = options.find((t) => t.id === templateId);
  return (
    <div className="space-y-1.5">
      <div role="radiogroup" aria-label={label} className="flex items-center gap-4 text-sm">
        <span className="font-medium text-surface-700 dark:text-surface-300">{label}</span>
        <label className="flex items-center gap-1.5">
          <input type="radio" name={group} checked={!custom} onChange={() => onCustom(false)} /> {t('Standard')}
        </label>
        <label className="flex items-center gap-1.5">
          <input type="radio" name={group} checked={custom} onChange={() => onCustom(true)} /> {t('Customized')}
        </label>
      </div>
      {custom ? (
        <InputField
          label={<span className="sr-only">{label}</span>}
          hint={t('In DT')}
          type="number"
          min="0"
          step="0.01"
          value={amount}
          onChange={(e) => onAmount(e.target.value)}
          placeholder="0.00"
        />
      ) : (
        // The list shows names only; the price sits in gray under the field (feedback #497).
        <Field label={<span className="sr-only">{label}</span>} hint={picked ? money(picked.amount) : emptyHint}>
          {(a11y) => (
            <select {...a11y} className="field" value={templateId} disabled={disabled} onChange={(e) => onTemplate(e.target.value)}>
              <option value="">{t('— None —')}</option>
              {options.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          )}
        </Field>
      )}
    </div>
  );
}
