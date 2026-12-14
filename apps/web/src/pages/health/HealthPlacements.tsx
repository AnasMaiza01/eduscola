import { useCallback, useEffect, useState } from 'react';
import { Check, X } from 'lucide-react';
import {
  apiAssignHealthPlacement,
  apiCancelMyHealthPlacement,
  apiDecideHealthPlacement,
  apiListHealthPlacements,
  apiUpdateHealthPlacement,
  apiListStudents,
  HealthHospital,
  HealthPlacement,
  Student,
} from '../../api';
import { EntityPicker } from '../../components/EntityPicker';
import { StudentPicker } from '../../components/StudentPicker';
import { ConfirmModal, Modal } from '../../components/ui/Modal';
import { useI18n } from '../../i18n';
import { useToast } from '../../toast';
import { ErrorNote, healthErrorText, PlacementStatusPill } from './healthShared';

/** The student's place (or older pending request), above the hospital catalogue. */
export function MyPlacementCard({ placement, onChanged }: { placement: HealthPlacement; onChanged: () => void }) {
  const { t, formatDate } = useI18n();
  const toast = useToast();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  // A held place can be given back until the stage starts (the server decides; this only hides the button).
  const held = placement.status === 'accepted';
  const started = !!placement.startDate && placement.startDate <= new Date().toISOString().slice(0, 10);

  async function cancel() {
    setBusy(true);
    try {
      await apiCancelMyHealthPlacement(placement.id);
      toast(held ? t('Place given back') : t('Application cancelled'), 'success');
      setConfirming(false);
      onChanged();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card space-y-2">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-surface-500">{held || placement.status === 'completed' ? t('My placement') : t('My application')}</p>
          <p className="mt-1 font-semibold">{placement.hospitalName ?? '—'} · {placement.departmentName ?? '—'}</p>
          <p className="mt-0.5 text-sm text-surface-500">{t('Sent on {date}', { date: formatDate(placement.createdAt) })}</p>
        </div>
        <PlacementStatusPill status={placement.status} />
      </div>
      {placement.startDate && placement.endDate && (
        <p className="text-sm">{t('From {start} to {end}', { start: formatDate(placement.startDate), end: formatDate(placement.endDate) })}</p>
      )}
      {placement.decisionNote && <p className="rounded-lg bg-surface-50 px-3 py-2 text-sm dark:bg-surface-800">{placement.decisionNote}</p>}
      {held && !placement.startDate && <p className="text-sm text-surface-500">{t('The school will set the dates of your stage.')}</p>}
      {(placement.status === 'pending' || (held && !started)) && (
        <div>
          <button type="button" className="btn-secondary" onClick={() => setConfirming(true)}>{held ? t('Give my place back') : t('Cancel my application')}</button>
        </div>
      )}
      {confirming && (
        <ConfirmModal
          title={held ? t('Give this place back?') : t('Cancel this application?')}
          description={held ? t('The place becomes free for another student. You will be able to take another one afterwards.') : t('You will be able to apply to another department afterwards.')}
          confirmLabel={held ? t('Give my place back') : t('Cancel my application')}
          cancelLabel={t('Keep it')}
          busy={busy}
          onConfirm={() => void cancel()}
          onClose={() => setConfirming(false)}
        />
      )}
    </div>
  );
}

/**
 * Staff: who holds a place (students take them directly since feedback #45)
 * and any older request still waiting for a decision. Hidden when empty.
 */
export function PendingApplicationsPanel({ onChanged }: { onChanged: () => void }) {
  const { t, formatDate } = useI18n();
  const toast = useToast();
  const [pending, setPending] = useState<HealthPlacement[]>([]);
  const [held, setHeld] = useState<HealthPlacement[]>([]);
  const [releasing, setReleasing] = useState<HealthPlacement | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deciding, setDeciding] = useState<{ placement: HealthPlacement; decision: 'accept' | 'refuse' } | null>(null);

  const load = useCallback(async () => {
    try {
      const all = await apiListHealthPlacements();
      setPending(all.filter((p) => p.status === 'pending'));
      setHeld(all.filter((p) => p.status === 'accepted'));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function release() {
    if (!releasing) return;
    setBusy(true);
    try {
      await apiUpdateHealthPlacement(releasing.id, { status: 'cancelled' });
      toast(t('Place released'), 'success');
      setReleasing(null);
      void load();
      onChanged();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  if (!pending.length && !held.length && !error) return null;
  return (
    <section className="card space-y-3">
      {error && <ErrorNote>{error}</ErrorNote>}
      {held.length > 0 && (
        <details open={held.length <= 8}>
          <summary className="cursor-pointer text-lg font-semibold">{t('Places taken by students ({count})', { count: held.length })}</summary>
          <ul className="mt-2 divide-y divide-surface-100 dark:divide-surface-800">
            {held.map((placement) => (
              <li key={placement.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="font-medium">{placement.studentName ?? t('Student #{id}', { id: placement.studentId })}</p>
                  <p className="text-sm text-surface-500">
                    {placement.hospitalName ?? '—'} · {placement.departmentName ?? '—'} · {formatDate(placement.createdAt)}
                    {placement.startDate && placement.endDate && ` · ${t('From {start} to {end}', { start: formatDate(placement.startDate), end: formatDate(placement.endDate) })}`}
                  </p>
                  {placement.motivation && <p className="mt-1 text-sm">{placement.motivation}</p>}
                </div>
                <button type="button" className="btn-secondary" onClick={() => setReleasing(placement)}><X size={15} /> {t('Release the place')}</button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {releasing && (
        <ConfirmModal
          title={t('Release this place?')}
          description={t('{student} loses the place in {department} and it becomes free again.', { student: releasing.studentName ?? t('Student #{id}', { id: releasing.studentId }), department: releasing.departmentName ?? '—' })}
          confirmLabel={t('Release the place')}
          cancelLabel={t('Keep it')}
          busy={busy}
          onConfirm={() => void release()}
          onClose={() => setReleasing(null)}
        />
      )}
      {pending.length > 0 && <h2 className="text-lg font-semibold">{t('Applications awaiting a decision ({count})', { count: pending.length })}</h2>}
      <ul className="divide-y divide-surface-100 dark:divide-surface-800">
        {pending.map((placement) => (
          <li key={placement.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <p className="font-medium">{placement.studentName ?? t('Student #{id}', { id: placement.studentId })}</p>
              <p className="text-sm text-surface-500">{placement.hospitalName ?? '—'} · {placement.departmentName ?? '—'} · {formatDate(placement.createdAt)}</p>
              {placement.motivation && <p className="mt-1 text-sm">{placement.motivation}</p>}
            </div>
            <div className="flex gap-2">
              <button type="button" className="btn-secondary" onClick={() => setDeciding({ placement, decision: 'refuse' })}><X size={15} /> {t('Refuse')}</button>
              <button type="button" className="btn-primary" onClick={() => setDeciding({ placement, decision: 'accept' })}><Check size={15} /> {t('Accept')}</button>
            </div>
          </li>
        ))}
      </ul>
      {deciding && (
        <DecisionModal
          placement={deciding.placement}
          decision={deciding.decision}
          onClose={() => setDeciding(null)}
          onDone={() => { setDeciding(null); void load(); onChanged(); }}
        />
      )}
    </section>
  );
}

function DecisionModal({
  placement,
  decision,
  onClose,
  onDone,
}: {
  placement: HealthPlacement;
  decision: 'accept' | 'refuse';
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const [note, setNote] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const accept = decision === 'accept';

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (accept && startDate && endDate && startDate > endDate) {
      setError(t('The end date must not be before the start date.'));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await apiDecideHealthPlacement(placement.id, {
        decision,
        note: note.trim() || null,
        ...(accept ? { startDate: startDate || null, endDate: endDate || null } : {}),
      });
      toast(accept ? t('Application accepted') : t('Application refused'), 'success');
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      onClose={onClose}
      onSubmit={submit}
      title={accept ? t('Accept the application') : t('Refuse the application')}
      description={`${placement.studentName ?? ''} — ${placement.hospitalName ?? ''} · ${placement.departmentName ?? ''}`}
      footer={(
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>{t('Cancel')}</button>
          <button type="submit" className="btn-primary" disabled={saving}>{accept ? t('Accept') : t('Refuse')}</button>
        </>
      )}
    >
      <div className="space-y-4">
        {accept && (
          <>
            <p className="text-sm text-surface-500">{t('Accepting takes one place in this department. The dates can be set now or later.')}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="health-decision-start">{t('Start date')}</label>
                <input id="health-decision-start" type="date" className="field" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
              </div>
              <div>
                <label className="label" htmlFor="health-decision-end">{t('End date')}</label>
                <input id="health-decision-end" type="date" className="field" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
              </div>
            </div>
          </>
        )}
        <div>
          <label className="label" htmlFor="health-decision-note">{accept ? t('Message to the student (optional)') : t('Reason given to the student')}</label>
          <textarea id="health-decision-note" className="field" rows={3} maxLength={1000} required={!accept} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        {error && <ErrorNote>{error}</ErrorNote>}
      </div>
    </Modal>
  );
}

/**
 * The office places a student in a department of any hospital (feedback #52).
 * The server applies the same gates as for a student's own choice; the ones
 * this listing already shows as open are explained here before submitting.
 * Opened from a department (`initial`), that department is the answer: only the
 * student is asked (feedback #53). Dates are set later on the placement.
 */
export function AssignPlacementModal({
  hospitals,
  initial,
  onClose,
  onDone,
}: {
  hospitals: HealthHospital[];
  initial?: { hospitalId: string; departmentId: string };
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const [students, setStudents] = useState<Student[]>([]);
  const [studentId, setStudentId] = useState('');
  const [hospitalId, setHospitalId] = useState(initial?.hospitalId ?? '');
  const [departmentId, setDepartmentId] = useState(initial?.departmentId ?? '');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { apiListStudents().then(setStudents).catch((e) => setError((e as Error).message)); }, []);

  const hospital = hospitals.find((item) => item.id === hospitalId);
  const department = hospital?.departments.find((item) => item.id === departmentId);
  const freePlaces = (item: { maxQuota: number; currentEnrolled: number }) => Math.max(0, item.maxQuota - item.currentEnrolled);
  const blockers = hospital && department
    ? [
        ...(hospital.conventionDocFilename ? [] : [t('Hospital framework convention missing')]),
        ...(department.isChefApproved && department.authorizationDocFilename ? [] : [t('Head of department approval pending')]),
        ...(freePlaces(department) > 0 ? [] : [t('Department quota reached')]),
      ]
    : [];

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (startDate && endDate && startDate > endDate) {
      setError(t('The end date must not be before the start date.'));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await apiAssignHealthPlacement({
        studentId, hospitalId, departmentId, note: note.trim() || null, startDate: startDate || null, endDate: endDate || null,
      });
      toast(t('Student assigned'), 'success');
      onDone();
    } catch (err) {
      setError(healthErrorText(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      onClose={onClose}
      onSubmit={submit}
      title={t('Assign a student')}
      description={initial && hospital && department
        ? `${department.name} · ${hospital.nameFr} — ${freePlaces(department) > 0 ? t('{n} place(s) left', { n: freePlaces(department) }) : t('Full')}`
        : t('The student takes one place in the chosen department at once.')}
      footer={(
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>{t('Cancel')}</button>
          <button type="submit" className="btn-primary" disabled={saving || !studentId || !department || blockers.length > 0}>{t('Assign')}</button>
        </>
      )}
    >
      <div className="space-y-4">
        <StudentPicker students={students} value={studentId} onChange={setStudentId} label={t('Student')} placeholder={t('Name, e-mail or code…')} required />
        {!initial && <><EntityPicker
          options={hospitals.map((item) => ({ id: item.id, label: item.nameFr, hint: item.region }))}
          value={hospitalId}
          onChange={(id) => { setHospitalId(id); setDepartmentId(''); }}
          label={t('Hospital')}
          required
        />
        <div>
          <label className="label" htmlFor="health-assign-department">{t('Hospital department')}</label>
          <select id="health-assign-department" className="field" required disabled={!hospital} value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
            <option value="">{t('Choose a department')}</option>
            {hospital?.departments.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} — {freePlaces(item) > 0 ? t('{n} place(s) left', { n: freePlaces(item) }) : t('Full')}
              </option>
            ))}
          </select>
        </div></>}
        {blockers.length > 0 && (
          <div role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
            <p className="font-medium">{t('No student can be assigned to this department yet:')}</p>
            <ul className="mt-1 list-disc pl-5">{blockers.map((item) => <li key={item}>{item}</li>)}</ul>
          </div>
        )}
        {!initial && <><div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="health-assign-start">{t('Start date')}</label>
            <input id="health-assign-start" type="date" className="field" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="health-assign-end">{t('End date')}</label>
            <input id="health-assign-end" type="date" className="field" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
          </div>
        </div>
        <div>
          <label className="label" htmlFor="health-assign-note">{t('Message to the student (optional)')}</label>
          <textarea id="health-assign-note" className="field" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
        </div></>}
        {error && <ErrorNote>{error}</ErrorNote>}
      </div>
    </Modal>
  );
}
