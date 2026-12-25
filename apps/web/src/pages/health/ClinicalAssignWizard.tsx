import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  apiAssignManyHealthPlacements,
  apiListStudents,
  apiPreviewHealthAssignment,
  HealthAssignmentPreview,
  HealthHospital,
  Student,
} from '../../api';
import { StudentPicker } from '../../components/StudentPicker';
import { EntityPicker } from '../../components/EntityPicker';
import { Modal } from '../../components/ui/Modal';
import { useI18n } from '../../i18n';
import { useToast } from '../../toast';
import { clearanceLabel, DEPARTMENT_BLOCK_LABEL, departmentBlocks, ErrorNote, healthErrorText } from './healthShared';

/**
 * Department → students (one or a group) → dates → a confirmation that the
 * server checks again. Several students are one transaction.
 * Opened from a department (`initial`), the first step is already answered.
 */
export function ClinicalAssignWizard({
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
  const [step, setStep] = useState<1 | 2 | 3 | 4>(initial ? 2 : 1);
  const [students, setStudents] = useState<Student[]>([]);
  const [picked, setPicked] = useState('');
  const [selected, setSelected] = useState<Array<{ id: string; name: string }>>([]);
  const [hospitalId, setHospitalId] = useState(initial?.hospitalId ?? '');
  const [departmentId, setDepartmentId] = useState(initial?.departmentId ?? '');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [note, setNote] = useState('');
  const [showBlocked, setShowBlocked] = useState(false);
  const [preview, setPreview] = useState<HealthAssignmentPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const requestId = useRef(crypto.randomUUID());

  useEffect(() => {
    apiListStudents().then(setStudents).catch((e) => setError(healthErrorText(e)));
  }, []);

  const hospital = hospitals.find((item) => item.id === hospitalId);
  const freePlaces = (item: { maxQuota: number; currentEnrolled: number }) => Math.max(0, item.maxQuota - item.currentEnrolled);
  const reasons = (itemHospital: HealthHospital, department: HealthHospital['departments'][number]) =>
    departmentBlocks(itemHospital, department).map((block) => t(DEPARTMENT_BLOCK_LABEL[block]));
  const department = hospital?.departments.find((item) => item.id === departmentId);
  const openDepartments = hospital?.departments.filter((item) => reasons(hospital, item).length === 0) ?? [];
  const blockedDepartments = hospital?.departments.filter((item) => reasons(hospital, item).length > 0) ?? [];

  const selectionKey = useMemo(() => selected.map((item) => item.id).join(','), [selected]);

  useEffect(() => {
    if (step !== 4 || !hospitalId || !departmentId || !selected.length) return;
    let cancelled = false;
    setPreview(null);
    setPreviewError(null);
    apiPreviewHealthAssignment({
      studentIds: selected.map((item) => item.id),
      hospitalId,
      departmentId,
      startDate: startDate || null,
      endDate: endDate || null,
    }).then((result) => {
      if (!cancelled) setPreview(result);
    }).catch((e) => {
      if (!cancelled) setPreviewError(healthErrorText(e));
    });
    return () => { cancelled = true; };
  }, [step, selectionKey, hospitalId, departmentId, startDate, endDate, selected]);

  function addStudent() {
    const student = students.find((item) => item.id === picked);
    if (!student || selected.some((item) => item.id === student.id)) return;
    setSelected((current) => [...current, { id: student.id, name: student.name }]);
    setPicked('');
    setError(null);
  }

  function goReview() {
    if (startDate && endDate && startDate > endDate) {
      setError(t('The end date must not be before the start date.'));
      return;
    }
    requestId.current = crypto.randomUUID();
    setError(null);
    setStep(4);
  }

  async function confirm(event: FormEvent) {
    event.preventDefault();
    if (!preview?.eligible || saving) return;
    setSaving(true);
    setError(null);
    try {
      const result = await apiAssignManyHealthPlacements({
        requestId: requestId.current,
        studentIds: selected.map((item) => item.id),
        hospitalId,
        departmentId,
        note: note.trim() || null,
        startDate: startDate || null,
        endDate: endDate || null,
      });
      toast(result.idempotent ? t('This assignment was already confirmed.') : t('Student assigned'), 'success');
      onDone();
    } catch (e) {
      setError(healthErrorText(e));
    } finally {
      setSaving(false);
    }
  }

  const titles = [t('Select a department'), t('Select students'), t('Set the dates'), t('Confirm the assignment')] as const;

  return (
    <Modal
      onClose={onClose}
      onSubmit={step === 4 ? confirm : (event) => event.preventDefault()}
      title={t('New assignment')}
      description={t('Step {step} of {total} — {title}', { step, total: 4, title: titles[step - 1] })}
      footer={(
        <>
          <button type="button" className="btn-secondary" onClick={step === 1 ? onClose : () => { setError(null); setStep((step - 1) as 1 | 2 | 3); }}>
            {step === 1 ? t('Cancel') : t('Back')}
          </button>
          {step < 4 ? (
            <button
              type="button"
              className="btn-primary"
              disabled={
                !hospital || !department || reasons(hospital, department).length > 0
                || (step === 2 && (selected.length === 0 || freePlaces(department) < selected.length))
              }
              onClick={() => (step === 3 ? goReview() : setStep((step + 1) as 2 | 3))}
            >
              {t('Continue')}
            </button>
          ) : (
            <button type="submit" className="btn-primary" disabled={saving || !preview?.eligible}>
              {saving ? t('Saving…') : t('Confirm assignment')}
            </button>
          )}
        </>
      )}
    >
      <div className="space-y-4">
        {step > 1 && hospital && department && (
          <p className="rounded-lg bg-surface-50 px-3 py-2 text-sm dark:bg-surface-800">
            <span className="font-medium">{department.name}</span> · {hospital.nameFr} — {t('{n} place(s) left', { n: freePlaces(department) })}
          </p>
        )}
        {step === 1 && (
          <>
            <EntityPicker
              options={hospitals.map((item) => ({ id: item.id, label: item.nameFr, hint: item.region }))}
              value={hospitalId}
              onChange={(id) => { setHospitalId(id); setDepartmentId(''); }}
              label={t('Establishment')}
              required
            />
            <div>
              <label className="label" htmlFor="clinical-assign-department">{t('Clinical department')}</label>
              <select id="clinical-assign-department" className="field" value={departmentId} disabled={!hospital} onChange={(e) => setDepartmentId(e.target.value)}>
                <option value="">{t('Choose a department')}</option>
                {openDepartments.map((item) => (
                  <option key={item.id} value={item.id}>{item.name} — {t('{n} place(s) left', { n: freePlaces(item) })}</option>
                ))}
              </select>
            </div>
            {hospital && blockedDepartments.length > 0 && (
              <div>
                <button type="button" className="text-sm text-surface-500 underline" onClick={() => setShowBlocked((value) => !value)}>
                  {t('{count} department(s) unavailable', { count: blockedDepartments.length })}
                </button>
                {showBlocked && (
                  <ul className="mt-2 space-y-1 text-sm text-surface-600 dark:text-surface-300">
                    {blockedDepartments.map((item) => (
                      <li key={item.id}><span className="font-medium">{item.name}.</span> {reasons(hospital, item).join(' · ')}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            {hospital && department && reasons(hospital, department).length > 0 && (
              <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
                {reasons(hospital, department).join(' · ')}
              </p>
            )}
          </>
        )}
        {step === 2 && (
          <>
            <StudentPicker students={students} value={picked} onChange={setPicked} label={t('Student')} placeholder={t('Name, e-mail or code…')} />
            <button type="button" className="btn-secondary" disabled={!picked} onClick={addStudent}>{t('Add to the selection')}</button>
            {selected.length > 0 && (
              <ul className="space-y-1 text-sm">
                {selected.map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-2 rounded-lg bg-surface-50 px-3 py-1.5 dark:bg-surface-800">
                    <span>{item.name}</span>
                    <button type="button" className="text-surface-500 underline" onClick={() => setSelected((current) => current.filter((row) => row.id !== item.id))}>{t('Remove')}</button>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-sm text-surface-500">{t('{count} student(s) selected', { count: selected.length })}</p>
            {department && freePlaces(department) < selected.length && (
              <p role="status" className="text-sm text-amber-700 dark:text-amber-300">
                {t('{count} students selected and {free} place(s) left.', { count: selected.length, free: freePlaces(department) })}
              </p>
            )}
          </>
        )}
        {step === 3 && (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="clinical-assign-start">{t('Start date')}</label>
                <input id="clinical-assign-start" type="date" className="field" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
              </div>
              <div>
                <label className="label" htmlFor="clinical-assign-end">{t('End date')}</label>
                <input id="clinical-assign-end" type="date" className="field" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
              </div>
            </div>
            <p className="text-sm text-surface-500">{t('A place stays taken until the assignment is completed or cancelled. Dates do not free it.')}</p>
            <div>
              <label className="label" htmlFor="clinical-assign-note">{t('Message to the student (optional)')}</label>
              <textarea id="clinical-assign-note" className="field" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
          </>
        )}
        {step === 4 && (
          <div className="space-y-2 text-sm">
            <ReviewRow label={t('Students')} value={String(selected.length)} />
            <ReviewRow label={t('Establishment')} value={hospital?.nameFr ?? '—'} />
            <ReviewRow label={t('Clinical department')} value={department?.name ?? '—'} />
            <ReviewRow label={t('Period')} value={startDate && endDate ? `${startDate} – ${endDate}` : t('Dates not set')} />
            <ReviewRow label={t('Places left')} value={preview ? String(preview.freeSeats) : previewError ? '—' : t('Loading…')} />
            <p className="text-surface-500">{t('A place stays taken until the assignment is completed or cancelled. Dates do not free it.')}</p>
            {preview && preview.blockers.length > 0 && (
              <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
                {preview.blockers.map((item) => t(clearanceLabel(item))).join(' · ')}
              </p>
            )}
            {preview && preview.conflicts.length > 0 && (
              <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
                {t('{count} selected student(s) already hold a place.', { count: preview.conflicts.length })}
              </p>
            )}
            {previewError && <ErrorNote>{previewError}</ErrorNote>}
          </div>
        )}
        {error && <ErrorNote>{error}</ErrorNote>}
      </div>
    </Modal>
  );
}

function ReviewRow({ label, value }: { label: string; value: string }) {
  return (
    <p className="flex justify-between gap-3 border-b border-surface-100 py-1 dark:border-surface-800">
      <span className="text-surface-500">{label}</span>
      <span className="font-medium text-right">{value}</span>
    </p>
  );
}
