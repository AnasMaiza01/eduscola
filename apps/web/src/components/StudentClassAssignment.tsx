import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { apiListClasses, ClassItem, apiListStudents, Student, apiAssignStudentsBatch } from '../api';
import { useI18n } from '../i18n';
import { useToast } from '../toast';
import { useAcademicYear } from '../academic-year';
import { StudentPicker } from './StudentPicker';

/**
 * Single "student → class" assignment: pick a student, see their current
 * class if they have one, pick the class to assign them to.
 *
 * Replaces the earlier bulk multi-select picker (feedback, 2026-09-10):
 * assigning one student meant scrolling a 2000-row checkbox list to find and
 * tick a single name. `StudentPicker` (search-as-you-type combobox) already
 * solves finding one student out of thousands elsewhere in the app — reused
 * here instead of a second search+pagination widget for the same list.
 *
 * Lived on Pédagogiques → Affectation until feedback #440 ("Affectation
 * Élèves–classes : tâche de la scolarité"): putting a student in a class is
 * enrolment work, so it belongs to Scolarité, next to the student registry —
 * the Pédagogiques Affectation tab keeps only Enseignants → Matières.
 */
export function StudentClassAssignment() {
  const { t } = useI18n();
  const toast = useToast();
  const { academicYearId } = useAcademicYear();
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [studentId, setStudentId] = useState('');
  const [targetClassId, setTargetClassId] = useState('');
  const [busy, setBusy] = useState(false);

  // Both lists follow the header year (feedback #370): under 2025/2026 this
  // picker offered all 2 043 students the school has ever had, 889 of whom
  // are 2024/2025 enrolments. The assign target therefore only ever offers
  // classes of the year being looked at.
  useEffect(() => { apiListClasses(academicYearId).then(setClasses).catch(() => undefined); }, [academicYearId]);
  useEffect(() => { apiListStudents({ academicYearId }).then(setStudents).catch(() => setStudents([])); }, [academicYearId]);

  const selectedStudent = students.find((s) => String(s.id) === studentId) ?? null;
  const currentClass = selectedStudent?.class_id
    ? classes.find((c) => String(c.id) === String(selectedStudent.class_id)) ?? null
    : null;

  // Picking a different student invalidates a target chosen for the last one.
  useEffect(() => { setTargetClassId(''); }, [studentId]);

  async function onAssign() {
    if (!studentId || !targetClassId) return;
    setBusy(true);
    try {
      const res = await apiAssignStudentsBatch({ studentIds: [studentId], classId: targetClassId });
      if (res.succeeded > 0) {
        const assignedTo = classes.find((c) => String(c.id) === targetClassId);
        toast(t('Student assigned') + (assignedTo ? ` — ${assignedTo.name}` : ''), 'success');
        setStudents((prev) => prev.map((s) => (String(s.id) === studentId ? { ...s, class_id: targetClassId } : s)));
        setStudentId('');
        setTargetClassId('');
      } else {
        toast(res.results[0]?.error || t('Assignment failed'), 'error');
      }
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card max-w-xl space-y-4">
      <StudentPicker students={students} value={studentId} onChange={setStudentId} label={t('Student')} placeholder={t('Type a name, e-mail or code…')} />

      {selectedStudent && (
        <p className="text-sm text-surface-500">
          {t('Current class')}:{' '}
          {currentClass ? (
            <span className="font-medium text-surface-800 dark:text-surface-100">{currentClass.name}</span>
          ) : (
            <span className="italic">{t('None')}</span>
          )}
        </p>
      )}

      <div>
        <label className="mb-1.5 block text-sm font-medium">{t('Assign to class')}</label>
        <select
          className="field w-full"
          value={targetClassId}
          onChange={(e) => setTargetClassId(e.target.value)}
          disabled={!selectedStudent}
        >
          <option value="">{t('Select a class')}</option>
          {classes.map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
        </select>
      </div>

      <button className="btn-primary" onClick={onAssign} disabled={busy || !studentId || !targetClassId}>
        {busy ? <Loader2 size={14} className="mr-1.5 animate-spin" /> : null}{t('Assign')}
      </button>
    </div>
  );
}
