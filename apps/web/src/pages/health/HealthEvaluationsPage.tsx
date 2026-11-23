import { useCallback, useEffect, useState } from 'react';
import { Copy, Mail, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  apiCreateHealthEvaluationCriterion,
  apiCreateHealthEvaluationLink,
  apiDeleteHealthEvaluationCriterion,
  apiGetHealthEvaluation,
  apiListHealthEvaluationCriteria,
  apiListHealthPlacements,
  apiListMyHealthPlacements,
  apiSaveHealthEvaluation,
  apiUpdateHealthEvaluationCriterion,
  HealthEvaluation,
  HealthEvaluationCriterion,
  HealthEvaluationInput,
  HealthPlacement,
} from '../../api';
import { ConfirmModal, Modal } from '../../components/ui/Modal';
import { Pager, usePaged } from '../../components/ui/Pager';
import { useI18n } from '../../i18n';
import { useToast } from '../../toast';
import { HealthPluginLayout } from './HealthPluginLayout';
import { HealthEvaluationForm, HealthEvaluationSheet } from '../../components/HealthEvaluationForm';
import { EmptyCard, ErrorNote, LoadingCard, Pill, PlacementStatusPill, useIsHealthStaff } from './healthShared';

export function HealthEvaluationsPage() {
  const staff = useIsHealthStaff();
  return <HealthPluginLayout>{staff ? <StaffEvaluations /> : <MyEvaluations />}</HealthPluginLayout>;
}

const evaluable = (placement: HealthPlacement) => placement.status === 'accepted' || placement.status === 'completed';

// --- student ------------------------------------------------------------------

function MyEvaluations() {
  const { t } = useI18n();
  const [placements, setPlacements] = useState<HealthPlacement[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    apiListMyHealthPlacements().then((all) => setPlacements(all.filter(evaluable))).catch((e) => setError((e as Error).message));
  }, []);
  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!placements) return <LoadingCard />;
  if (!placements.length) return <EmptyCard>{t('Your evaluation booklet appears here once a placement has been accepted.')}</EmptyCard>;
  return <div className="space-y-4">{placements.map((placement) => <MyEvaluationCard key={placement.id} placement={placement} />)}</div>;
}

function MyEvaluationCard({ placement }: { placement: HealthPlacement }) {
  const { t } = useI18n();
  const [evaluation, setEvaluation] = useState<HealthEvaluation | null | undefined>(undefined);
  useEffect(() => {
    apiGetHealthEvaluation(placement.id).then(setEvaluation).catch(() => setEvaluation(null));
  }, [placement.id]);
  return (
    <section className="card space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 className="font-semibold">{placement.hospitalName ?? '—'} · {placement.departmentName ?? '—'}</h2>
        <PlacementStatusPill status={placement.status} />
      </div>
      {evaluation === undefined ? <LoadingCard /> : evaluation
        ? <HealthEvaluationSheet evaluation={evaluation} />
        : <p className="text-sm text-surface-500">{t('Your supervisor has not submitted the evaluation yet.')}</p>}
    </section>
  );
}

// --- staff --------------------------------------------------------------------

function StaffEvaluations() {
  const { t, formatNumber } = useI18n();
  const [placements, setPlacements] = useState<HealthPlacement[] | null>(null);
  const [criteria, setCriteria] = useState<HealthEvaluationCriterion[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<HealthPlacement | null>(null);
  const [linking, setLinking] = useState<HealthPlacement | null>(null);

  const load = useCallback(async () => {
    try {
      const [allPlacements, grid] = await Promise.all([apiListHealthPlacements(), apiListHealthEvaluationCriteria()]);
      setPlacements(allPlacements.filter(evaluable));
      setCriteria(grid);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const paged = usePaged(placements ?? [], 20);
  const gridReady = criteria.some((criterion) => criterion.isActive);

  return (
    <div className="space-y-6">
      {error && <ErrorNote>{error}</ErrorNote>}
      <GridEditor criteria={criteria} onChanged={() => void load()} />
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">{t('Evaluation booklets')}</h2>
        {!placements && !error ? <LoadingCard /> : !placements?.length ? (
          <EmptyCard>{t('No accepted placement yet. Booklets appear here once an application is accepted.')}</EmptyCard>
        ) : (
          <div className="card overflow-x-auto p-0">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-surface-200 text-xs uppercase tracking-wide text-surface-500 dark:border-surface-800">
                <tr>
                  <th className="px-4 py-3">{t('Student')}</th>
                  <th className="px-4 py-3">{t('Placement')}</th>
                  <th className="px-4 py-3">{t('Evaluation')}</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-100 dark:divide-surface-800">
                {paged.rows.map((placement) => (
                  <tr key={placement.id}>
                    <td className="px-4 py-3 font-medium">{placement.studentName ?? t('Student #{id}', { id: placement.studentId })}</td>
                    <td className="px-4 py-3">{placement.hospitalName ?? '—'} · {placement.departmentName ?? '—'}</td>
                    <td className="px-4 py-3">
                      {placement.evaluation?.status === 'submitted'
                        ? <Pill tone="good">{formatNumber(placement.evaluation.total)} / {formatNumber(placement.evaluation.maxTotal)}</Pill>
                        : placement.evaluation ? <Pill tone="wait">{t('Draft')}</Pill> : <Pill tone="idle">{t('Not started')}</Pill>}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-2">
                        <button type="button" className="btn-secondary" disabled={!gridReady} onClick={() => setLinking(placement)}><Mail size={15} /> {t('Send to supervisor')}</button>
                        <button type="button" className="btn-secondary" onClick={() => setEditing(placement)}><Pencil size={15} /> {placement.evaluation?.status === 'submitted' ? t('View') : t('Fill in')}</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {(placements?.length ?? 0) > 0 && <Pager paged={paged} />}
      </section>
      {editing && <EvaluationModal placement={editing} onClose={() => { setEditing(null); void load(); }} />}
      {linking && <LinkModal placement={linking} onClose={() => setLinking(null)} />}
    </div>
  );
}

function GridEditor({ criteria, onChanged }: { criteria: HealthEvaluationCriterion[]; onChanged: () => void }) {
  const { t, formatNumber } = useI18n();
  const toast = useToast();
  const [label, setLabel] = useState('');
  const [maxPoints, setMaxPoints] = useState('');
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<HealthEvaluationCriterion | null>(null);
  const total = criteria.filter((criterion) => criterion.isActive).reduce((sum, criterion) => sum + criterion.maxPoints, 0);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    try {
      await action();
      onChanged();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const points = Number(maxPoints.replace(',', '.'));
    if (!label.trim() || !Number.isFinite(points) || points < 0.5 || Math.round(points * 2) !== points * 2) {
      toast(t('Enter a label and a maximum in steps of 0.5.'), 'error');
      return;
    }
    await run(async () => {
      await apiCreateHealthEvaluationCriterion({ label: label.trim(), maxPoints: points });
      setLabel('');
      setMaxPoints('');
    });
  }

  return (
    <section className="card space-y-4">
      <div>
        <h2 className="text-lg font-semibold">{t('Evaluation grid')}</h2>
        <p className="mt-1 text-sm text-surface-500">{t('The criteria every booklet is scored on. Booklets already submitted keep the grid they were filled with.')}</p>
      </div>
      {criteria.length === 0 ? (
        <p className="text-sm text-surface-500">{t('No criterion yet. Add at least one before sending a booklet to a supervisor.')}</p>
      ) : (
        <ul className="divide-y divide-surface-100 rounded-lg border border-surface-200 dark:divide-surface-800 dark:border-surface-800">
          {criteria.map((criterion) => (
            <li key={criterion.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
              <span className={criterion.isActive ? 'font-medium' : 'text-surface-400 line-through'}>{criterion.label}</span>
              <div className="flex items-center gap-3">
                <span className="text-sm text-surface-500">/ {formatNumber(criterion.maxPoints)}</span>
                <label className="flex items-center gap-1 text-sm">
                  <input
                    type="checkbox"
                    checked={criterion.isActive}
                    disabled={busy}
                    onChange={(e) => void run(() => apiUpdateHealthEvaluationCriterion(criterion.id, { isActive: e.target.checked }))}
                  />
                  {t('Used in new booklets')}
                </label>
                <button type="button" className="rounded-lg p-2 text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800" aria-label={t('Delete')} title={t('Delete')} onClick={() => setDeleting(criterion)}>
                  <Trash2 size={15} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {criteria.length > 0 && <p className="text-right text-sm font-semibold">{t('Total: {total} points', { total: formatNumber(total) })}</p>}
      <form className="grid gap-3 sm:grid-cols-[1fr_10rem_auto] sm:items-end" onSubmit={(e) => void add(e)}>
        <div>
          <label className="label" htmlFor="health-criterion-label">{t('New criterion')}</label>
          <input id="health-criterion-label" className="field" maxLength={200} value={label} onChange={(e) => setLabel(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="health-criterion-max">{t('Maximum points')}</label>
          <input id="health-criterion-max" inputMode="decimal" className="field" value={maxPoints} onChange={(e) => setMaxPoints(e.target.value)} />
        </div>
        <button type="submit" className="btn-primary" disabled={busy}><Plus size={15} /> {t('Add')}</button>
      </form>
      {deleting && (
        <ConfirmModal
          title={t('Delete this criterion?')}
          description={t('Booklets already filled in keep their own copy of it.')}
          busy={busy}
          onConfirm={() => void run(() => apiDeleteHealthEvaluationCriterion(deleting.id)).then(() => setDeleting(null))}
          onClose={() => setDeleting(null)}
        />
      )}
    </section>
  );
}

function EvaluationModal({ placement, onClose }: { placement: HealthPlacement; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [evaluation, setEvaluation] = useState<HealthEvaluation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [correcting, setCorrecting] = useState(false);

  useEffect(() => {
    apiGetHealthEvaluation(placement.id).then(setEvaluation).catch((e) => setError((e as Error).message));
  }, [placement.id]);

  async function save(input: HealthEvaluationInput) {
    setBusy(true);
    setError(null);
    try {
      const saved = await apiSaveHealthEvaluation(placement.id, input);
      toast(input.submit ? t('Evaluation submitted') : t('Draft saved'), 'success');
      if (input.submit) onClose();
      else setEvaluation(saved);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const readOnly = evaluation?.status === 'submitted' && !correcting;
  return (
    <Modal
      onClose={onClose}
      size="lg"
      title={t('Evaluation booklet')}
      description={`${placement.studentName ?? ''} — ${placement.hospitalName ?? ''} · ${placement.departmentName ?? ''}`}
      footer={readOnly ? (
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>{t('Close')}</button>
          <button type="button" className="btn-secondary" onClick={() => setCorrecting(true)}>{t('Correct')}</button>
        </>
      ) : undefined}
    >
      {error && <ErrorNote>{error}</ErrorNote>}
      {!evaluation && !error && <LoadingCard />}
      {evaluation && evaluation.scores.length === 0 && <p className="text-sm text-surface-500">{t('No criterion yet. Add at least one before sending a booklet to a supervisor.')}</p>}
      {evaluation && evaluation.scores.length > 0 && (readOnly
        ? <HealthEvaluationSheet evaluation={evaluation} />
        : <HealthEvaluationForm evaluation={evaluation} requireName={false} allowDraft={evaluation.status !== 'submitted'} busy={busy} onSave={(input) => void save(input)} />)}
    </Modal>
  );
}

function LinkModal({ placement, onClose }: { placement: HealthPlacement; onClose: () => void }) {
  const { t, formatDate } = useI18n();
  const toast = useToast();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<{ url: string; expiresAt: string; email: string | null; emailed: boolean } | null>(null);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setLink(await apiCreateHealthEvaluationLink(placement.id, email.trim() || null));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      onClose={onClose}
      onSubmit={link ? undefined : create}
      title={t('Send the booklet to the hospital supervisor')}
      description={`${placement.studentName ?? ''} — ${placement.hospitalName ?? ''} · ${placement.departmentName ?? ''}`}
      footer={link ? <button type="button" className="btn-primary" onClick={onClose}>{t('Close')}</button> : (
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>{t('Cancel')}</button>
          <button type="submit" className="btn-primary" disabled={busy}>{t('Create the link')}</button>
        </>
      )}
    >
      {error && <ErrorNote>{error}</ErrorNote>}
      {!link ? (
        <div className="space-y-3">
          <p className="text-sm text-surface-500">{t('The supervisor fills in the grid from a personal link, without an account. The link works once and for 14 days.')}</p>
          <div>
            <label className="label" htmlFor="health-link-email">{t('Supervisor’s e-mail (optional)')}</label>
            <input id="health-link-email" type="email" className="field" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} />
            <p className="mt-1 text-xs text-surface-500">{t('Left empty, the supervisor recorded on the hospital is used.')}</p>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm">
            {link.emailed && link.email
              ? t('The link was e-mailed to {email}.', { email: link.email })
              : link.email
                ? t('The e-mail to {email} could not be sent. Hand the link over yourself.', { email: link.email })
                : t('No e-mail address is known for the supervisor. Hand the link over yourself.')}
          </p>
          <div className="flex items-center gap-2">
            <input readOnly value={link.url} className="field font-mono text-xs" aria-label={t('Evaluation link')} onFocus={(e) => e.target.select()} />
            <button
              type="button"
              className="btn-secondary"
              onClick={() => { void navigator.clipboard.writeText(link.url).then(() => toast(t('Link copied'), 'success')); }}
            >
              <Copy size={15} /> {t('Copy')}
            </button>
          </div>
          <p className="text-xs text-surface-500">{t('Valid until {date}.', { date: formatDate(link.expiresAt) })}</p>
        </div>
      )}
    </Modal>
  );
}
