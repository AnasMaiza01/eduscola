import { useEffect, useMemo, useState, FormEvent } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import {
  apiListClasses, ClassItem, apiListStudents, Student,
  apiListSessions, apiCreateSession, apiMarkAttendance, AttendanceSession, apiAttendanceByStudent,
} from '../api';
import { useI18n } from '../i18n';
import { useToast } from '../toast';
import { useAcademicYear } from '../academic-year';
import { StudentAvatar } from './StudentAvatar';
import { useStudentPhotos } from '../hooks/useStudentPhotos';
import { Overlay } from './ui/Modal';

/**
 * Student absences — Scolarité → Absences (feedback #400: "absences des
 * étudiants doit être dans scolarité"). Recording a class session and marking
 * who was absent is student-lifecycle work; teacher absences stay under
 * Pédagogiques. Moved verbatim from PedagogiquesPage's `StudentAbsences`.
 */
export function StudentAbsences() {
  const { t, rich } = useI18n();
  const toast = useToast();
  const { academicYearId } = useAcademicYear();
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [classId, setClassId] = useState('');
  const [sessions, setSessions] = useState<AttendanceSession[]>([]);
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [reason, setReason] = useState('');
  const [marking, setMarking] = useState<AttendanceSession | null>(null);
  const [absentIds, setAbsentIds] = useState<Set<string>>(new Set());
  const [roster, setRoster] = useState<Student[]>([]);
  // Faces for the roster being marked — a class-sized, bounded set.
  const rosterPhotos = useStudentPhotos(roster.map((s) => String(s.id)));
  const [reportStudentId, setReportStudentId] = useState('');
  const [reportSessions, setReportSessions] = useState<AttendanceSession[] | null>(null);
  const [students, setStudents] = useState<Student[]>([]);

  useEffect(() => { apiListClasses(academicYearId).then(setClasses).catch(() => undefined); apiListStudents({ academicYearId }).then(setStudents).catch(() => undefined); }, [academicYearId]);
  useEffect(() => { if (classId) apiListSessions({ classId, academicYearId }).then(setSessions).catch(() => setSessions([])); }, [classId, academicYearId]);

  async function onCreateSession(e: FormEvent) {
    e.preventDefault();
    if (!classId) return;
    try {
      const session = await apiCreateSession({ classId, date, academicYearId });
      setSessions((s) => [session, ...s]);
      const r = await apiListStudents({ classId, academicYearId });
      setRoster(r);
      setAbsentIds(new Set());
      setMarking(session);
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  }

  async function onSaveMarks() {
    if (!marking) return;
    try {
      const presentIds = roster.map((s) => String(s.id)).filter((id) => !absentIds.has(id));
      await apiMarkAttendance(marking.id, presentIds);
      toast(t('Attendance recorded'), 'success');
      setMarking(null);
      if (classId) apiListSessions({ classId, academicYearId }).then(setSessions).catch(() => undefined);
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  }

  // The report loads as soon as a student is picked (feedback #464 — there
  // used to be a "Load" button to press after choosing). `stale` drops the
  // answer for a previous pick that lands after a newer one.
  const [reportLoading, setReportLoading] = useState(false);
  useEffect(() => {
    setReportSessions(null);
    if (!reportStudentId) return;
    let stale = false;
    setReportLoading(true);
    apiAttendanceByStudent(reportStudentId, { academicYearId })
      .then((r) => { if (!stale) setReportSessions(r); })
      .catch(() => { if (!stale) setReportSessions([]); })
      .finally(() => { if (!stale) setReportLoading(false); });
    return () => { stale = true; };
  }, [reportStudentId, academicYearId]);

  const reportAbsenceCount = useMemo(() => (reportSessions ?? []).reduce((n, s) => n + (s.records.find((r) => r.studentId === reportStudentId)?.status === 'absent' ? 1 : 0), 0), [reportSessions, reportStudentId]);

  return (
    <div className="space-y-6">
      <div className="card">
        <p className="mb-3 text-sm font-medium">{t('Record a session')}</p>
        <form onSubmit={onCreateSession} className="flex flex-wrap items-end gap-2">
          <div>
            <label className="mb-1 block text-xs text-surface-500">{t('Class')}</label>
            <select className="field w-auto" value={classId} onChange={(e) => setClassId(e.target.value)} required>
              <option value="">{t('Select a class')}</option>
              {classes.map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs text-surface-500">{t('Date')}</label>
            <input type="date" className="field w-auto" value={date} onChange={(e) => setDate(e.target.value)} required />
          </div>
          <input className="field w-48" placeholder={t('Reason (optional)')} value={reason} onChange={(e) => setReason(e.target.value)} />
          <button type="submit" className="btn-primary">{t('New session')}</button>
        </form>
        {sessions.length > 0 && (
          <ul className="mt-4 divide-y divide-surface-100 dark:divide-surface-800">
            {sessions.slice(0, 8).map((s) => (
              <li key={s.id} className="flex items-center justify-between py-2 text-sm">
                <span>{s.date} · {s.className ?? '—'}</span>
                <span className="flex items-center gap-2">
                  <span className="text-xs text-surface-400">{t('{present} present / {absent} absent', { present: s.presentCount, absent: s.absentCount })}</span>
                  <button onClick={async () => { setRoster(await apiListStudents({ classId: s.classId, academicYearId })); setAbsentIds(new Set(s.records.filter((r) => r.status === 'absent').map((r) => r.studentId))); setMarking(s); }} className="rounded-md px-2 py-0.5 text-xs font-medium text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10">{t('Mark')}</button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="card">
        <p className="mb-3 text-sm font-medium">{t('Per-student report')}</p>
        <div className="flex flex-wrap items-end gap-2">
          <select className="field w-64" value={reportStudentId} onChange={(e) => setReportStudentId(e.target.value)}>
            <option value="">{t('Select a student')}</option>
            {students.map((s) => (<option key={s.id} value={String(s.id)}>{s.name}</option>))}
          </select>
          {reportLoading && <span className="pb-2 text-xs text-surface-400">{t('Loading…')}</span>}
        </div>
        {reportSessions !== null && (
          <p className="mt-3 text-sm">
            <AlertTriangle size={14} className={`mr-1.5 inline ${reportAbsenceCount >= 3 ? 'text-red-500' : 'text-surface-400'}`} />
            {rich('Total absences: <b>{absences}</b> / {sessions} sessions', { b: (c) => <strong>{c}</strong>, absences: reportAbsenceCount, sessions: reportSessions.length })}
          </p>
        )}
      </div>

      {marking && (
        <Overlay onClose={() => setMarking(null)}>
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900" onClick={(e) => e.stopPropagation()}>
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-semibold">{t('Mark attendance')} — {marking.date}</h2>
              <button onClick={() => setMarking(null)} className="text-surface-400 hover:text-surface-600"><X size={18} /></button>
            </div>
            <ul className="max-h-72 space-y-1 overflow-y-auto">
              {roster.map((s) => (
                <li key={s.id} className="flex items-center gap-2 py-0.5 text-sm">
                  <input type="checkbox" className="h-4 w-4 rounded border-surface-300" checked={absentIds.has(String(s.id))} onChange={() => setAbsentIds((a) => { const n = new Set(a); const id = String(s.id); n.has(id) ? n.delete(id) : n.add(id); return n; })} />
                  <StudentAvatar name={s.name} photo={rosterPhotos[String(s.id)]} size="sm" />
                  {s.name} <span className="text-xs text-surface-400">{absentIds.has(String(s.id)) ? t('absent') : t('present')}</span>
                </li>
              ))}
            </ul>
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setMarking(null)} className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800">{t('Cancel')}</button>
              <button onClick={onSaveMarks} className="btn-primary">{t('Save')}</button>
            </div>
          </div>
        </Overlay>
      )}
    </div>
  );
}
