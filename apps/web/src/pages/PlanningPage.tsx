import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { modalHost } from '../components/ui/Modal';
import { CalendarDays, CalendarRange, CalendarPlus, DoorOpen, FileSpreadsheet, ShieldCheck, Timer, AlertTriangle, X, Loader2 } from 'lucide-react';
import { apiListExams, apiAssignInvigilators, apiListTeachers, Exam, Teacher } from '../api';
import { useAcademicYear } from '../academic-year';
import { useI18n } from '../i18n';
import { useToast } from '../toast';
import { DailyPlanningPage } from './DailyPlanningPage';
import { RoomsPage } from './RoomsPage';
import { CalendarPage } from './CalendarPage';
import { TeacherSessionsPage } from './TeacherSessionsPage';
import { ExamsPage } from './ExamsPage';
import { SeancesTab } from './planning/SeancesTab';

/**
 * The "Emplois du temps" tab (the drag-and-drop grid) was RETIRED from this
 * umbrella: the school reported it twice as unusable (feedback #407 "a refaire :
 * emploi du temps", #412 "this page is not useful") and the Séances tab now
 * covers the same job. `/dashboard/timetable` stays a real route — Teacher,
 * Student and Parent reach their own schedule through it from the sidebar, and
 * only STAFF navigation went through this tab. Do not re-add it here without
 * deciding what happens to the two sources of truth: séances and timetable
 * slots are separate tables and nothing syncs them.
 *
 * Planning — a staff-only umbrella page over seven already-complete surfaces
 * (Timetable builder, Daily planning, Rooms, Calendar, Teacher sessions,
 * Exams) plus one genuinely new one (Surveillance/supervision). Every tab but
 * Surveillance embeds an existing full page directly rather than
 * re-implementing it: TimetablePage already has drag-and-drop,
 * auto-generation and iCal/CSV/PDF export; ExamsPage already has seating
 * plans and per-exam absence entry. Duplicating that logic here would only
 * create a second place for it to drift out of sync.
 *
 * Rooms/Calendar/Daily Planning have no other audience (their standalone
 * routes were Admin-only, same as this page), so their sidebar entries were
 * removed outright in favour of this one. Timetable and Teacher Sessions are
 * different — Teacher/Student/Parent use them directly for their own
 * schedule/sessions, unrelated to this staff umbrella — so those two routes
 * and their sidebar entries stay, just hidden from staff (who now reach the
 * same pages via the tabs below). See AppShell.tsx.
 */

type Tab = 'seances' | 'daily' | 'rooms' | 'calendar' | 'sessions' | 'evaluation' | 'supervision';

const TABS: Array<{ key: Tab; label: string; icon: React.ReactNode }> = [
  { key: 'seances', label: 'Séances', icon: <CalendarPlus size={16} /> },
  { key: 'daily', label: 'Planning journalier', icon: <CalendarDays size={16} /> },
  { key: 'rooms', label: 'Salles', icon: <DoorOpen size={16} /> },
  { key: 'calendar', label: 'Calendrier', icon: <CalendarRange size={16} /> },
  { key: 'sessions', label: 'Séances enseignants', icon: <Timer size={16} /> },
  { key: 'evaluation', label: 'Évaluation', icon: <FileSpreadsheet size={16} /> },
  { key: 'supervision', label: 'Surveillance', icon: <ShieldCheck size={16} /> },
];

export function PlanningPage() {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>('seances');
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t('Planning')}</h1>
        <p className="mt-1 text-surface-500">{t('Sessions, rooms, calendar, daily planning, teacher sessions, exams and supervision — in one place.')}</p>
      </div>
      <div className="flex flex-wrap gap-1 border-b border-surface-200 dark:border-surface-800">
        {TABS.map((tb) => (
          <button
            key={tb.key}
            onClick={() => setTab(tb.key)}
            className={'flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-medium transition ' + (tab === tb.key ? 'border-brand-600 text-brand-700 dark:text-brand-300' : 'border-transparent text-surface-500 hover:text-surface-800 dark:hover:text-surface-200')}
          >
            {tb.icon} {t(tb.label)}
          </button>
        ))}
      </div>
      {tab === 'seances' && <SeancesTab />}
      {tab === 'daily' && <DailyPlanningPage />}
      {tab === 'rooms' && <RoomsPage />}
      {tab === 'calendar' && <CalendarPage />}
      {tab === 'sessions' && <TeacherSessionsPage />}
      {tab === 'evaluation' && <ExamsPage />}
      {tab === 'supervision' && <SupervisionTab />}
    </div>
  );
}

/* ============================ 5. Surveillance ============================ */

interface TimeRange { date: string; startTime: string; endTime: string }
function overlaps(a: TimeRange, b: TimeRange): boolean {
  return a.date === b.date && a.startTime < b.endTime && b.startTime < a.endTime;
}

/**
 * Supervision: every exam with its assigned invigilators, a double-booking
 * check across ALL exams (a teacher supervising two overlapping exams is a
 * scheduling mistake nothing else in the app catches — exams live in a
 * separate table from timetable slots, so the timetable's own conflict
 * checker never sees them), and a per-teacher filter for "my supervision
 * schedule". Advisory only, like the timetable's drag-and-drop conflict
 * shading — Admin/Manager still decide how to resolve it.
 */
function SupervisionTab() {
  const { t } = useI18n();
  const toast = useToast();
  const { academicYearId } = useAcademicYear();
  const [exams, setExams] = useState<Exam[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [teacherFilter, setTeacherFilter] = useState('');
  const [editing, setEditing] = useState<Exam | null>(null);

  const today = new Date().toISOString().slice(0, 10);

  async function reload() {
    setLoading(true);
    setError(null);
    try {
      const [e, tc] = await Promise.all([
        apiListExams({ from: today }, academicYearId),
        apiListTeachers(),
      ]);
      setExams([...e].sort((a, b) => (a.date + a.startTime).localeCompare(b.date + b.startTime)));
      setTeachers(tc);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { reload(); }, [academicYearId]); // eslint-disable-line react-hooks/exhaustive-deps

  /** teacherId -> set of exam ids that overlap another exam that teacher also supervises. */
  const conflictsByTeacher = useMemo(() => {
    const byTeacher = new Map<string, Exam[]>();
    for (const e of exams) {
      for (const tid of e.invigilators) {
        if (!byTeacher.has(tid)) byTeacher.set(tid, []);
        byTeacher.get(tid)!.push(e);
      }
    }
    const conflictExamIds = new Set<string>();
    const detail = new Map<string, string[]>(); // examId -> conflicting exam names
    for (const [, list] of byTeacher) {
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          if (overlaps(list[i], list[j])) {
            conflictExamIds.add(list[i].id);
            conflictExamIds.add(list[j].id);
            (detail.get(list[i].id) ?? detail.set(list[i].id, []).get(list[i].id)!).push(list[j].name);
            (detail.get(list[j].id) ?? detail.set(list[j].id, []).get(list[j].id)!).push(list[i].name);
          }
        }
      }
    }
    return { conflictExamIds, detail };
  }, [exams]);

  const visible = teacherFilter ? exams.filter((e) => e.invigilators.includes(teacherFilter)) : exams;
  const conflictCount = conflictsByTeacher.conflictExamIds.size;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <label className="text-sm font-medium text-surface-600 dark:text-surface-300">{t('Supervisor')}</label>
          <select className="field w-56" value={teacherFilter} onChange={(e) => setTeacherFilter(e.target.value)}>
            <option value="">{t('All teachers')}</option>
            {teachers.map((tc) => <option key={tc.id} value={tc.id}>{tc.name}</option>)}
          </select>
        </div>
        {conflictCount > 0 && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-red-100 px-3 py-1 text-xs font-semibold text-red-700 dark:bg-red-500/15 dark:text-red-300">
            <AlertTriangle size={13} /> {conflictCount} {t('exam(s) with a double-booked supervisor')}
          </span>
        )}
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      <div className="card p-0 overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
        ) : visible.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center"><ShieldCheck size={26} className="text-surface-400" /><p className="text-sm text-surface-500">{t('No upcoming exams.')}</p></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                  <th className="px-4 py-3 font-medium">{t('Exam')}</th>
                  <th className="px-4 py-3 font-medium">{t('Date')}</th>
                  <th className="px-4 py-3 font-medium">{t('Time')}</th>
                  <th className="px-4 py-3 font-medium">{t('Room')}</th>
                  <th className="px-4 py-3 font-medium">{t('Supervisors')}</th>
                  <th className="px-4 py-3 font-medium text-right">{t('Actions')}</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((e) => {
                  const conflicted = conflictsByTeacher.conflictExamIds.has(e.id);
                  return (
                    <tr key={e.id} className={'border-b border-surface-100 last:border-0 dark:border-surface-800/60' + (conflicted ? ' bg-red-50/60 dark:bg-red-500/5' : '')}>
                      <td className="px-4 py-3 font-medium">{e.name}<span className="block text-xs font-normal text-surface-400">{e.className ?? e.courseName ?? '—'}</span></td>
                      <td className="px-4 py-3">{e.date}</td>
                      <td className="px-4 py-3 text-surface-500">{e.startTime}–{e.endTime}</td>
                      <td className="px-4 py-3 text-surface-500">{e.roomName ?? e.room ?? '—'}</td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1">
                          {e.invigilatorNames.length === 0
                            ? <span className="text-surface-400">—</span>
                            : e.invigilatorNames.map((n) => <span key={n} className="rounded-full bg-surface-100 px-2 py-0.5 text-xs font-medium text-surface-600 dark:bg-surface-800 dark:text-surface-300">{n}</span>)}
                          {conflicted && (
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-600 dark:text-red-400" title={`Also supervising: ${(conflictsByTeacher.detail.get(e.id) ?? []).join(', ')}`}>
                              <AlertTriangle size={12} /> {t('conflict')}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button className="rounded-lg px-3 py-1.5 text-xs font-semibold text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10" onClick={() => setEditing(e)}>{t('Manage')}</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {editing && (
        <SupervisorModal
          exam={editing}
          teachers={teachers}
          onClose={() => setEditing(null)}
          onSaved={async () => { setEditing(null); toast(t('Supervisors updated'), 'success'); await reload(); }}
        />
      )}
    </div>
  );
}

function SupervisorModal({ exam, teachers, onClose, onSaved }: { exam: Exam; teachers: Teacher[]; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const { t } = useI18n();
  const [selectedIds, setSelectedIds] = useState<string[]>(exam.invigilators);
  const [supervisorQuery, setSupervisorQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await apiAssignInvigilators(exam.id, selectedIds);
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/60 p-4 backdrop-blur-sm" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="w-full max-w-lg space-y-4 rounded-xl bg-white p-6 shadow-xl dark:bg-surface-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{t('Supervisors')} — {exam.name}</h2>
          <button type="button" onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label="Close"><X size={18} /></button>
        </div>
        <p className="text-xs text-surface-500">{exam.date} · {exam.startTime}–{exam.endTime} · {exam.roomName ?? exam.room ?? t('no room')}</p>
          {/*
            Same defect as feedback #432 on the exams invigilator picker: every
            teacher rendered as a chip in an unbounded flex-wrap, which on a
            tenant with 240 of them is taller than the dialog and spills out of
            it. Bounded + scrollable + searchable, with the current selection
            pinned first so filtering cannot hide it.
          */}
          {teachers.length > 12 && (
            <input
              className="field w-full"
              placeholder={t('Search teachers…')}
              value={supervisorQuery}
              onChange={(e) => setSupervisorQuery(e.target.value)}
            />
          )}
          <div className="flex max-h-40 flex-wrap items-start gap-2 overflow-y-auto rounded-lg border border-surface-200 p-2 dark:border-surface-700">
            {(() => {
              if (teachers.length === 0) return <span className="text-xs text-surface-400">{t('No teachers yet')}</span>;
              const q = supervisorQuery.trim().toLowerCase();
              const visible = teachers
                .filter((tc) => selectedIds.includes(tc.id) || !q || (tc.name ?? '').toLowerCase().includes(q))
                .sort((a, b) => Number(selectedIds.includes(b.id)) - Number(selectedIds.includes(a.id)));
              if (visible.length === 0) return <span className="text-xs text-surface-400">{t('No teacher matches that search.')}</span>;
              return visible.map((tc) => {
                const sel = selectedIds.includes(tc.id);
                return (
                  <button
                    key={tc.id}
                    type="button"
                    onClick={() => setSelectedIds((ids) => sel ? ids.filter((x) => x !== tc.id) : [...ids, tc.id])}
                    className={'h-fit shrink-0 rounded-full px-3 py-1 text-xs font-medium transition ' + (sel ? 'bg-brand-600 text-white' : 'bg-surface-100 text-surface-600 hover:bg-surface-200 dark:bg-surface-800 dark:text-surface-300 dark:hover:bg-surface-700')}
                  >
                    {tc.name}
                  </button>
                );
              });
            })()}
          </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>{t('Cancel')}</button>
          <button type="button" className="btn-primary" disabled={saving} onClick={save}>
            {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : null}{saving ? t('Saving…') : t('Save')}
          </button>
        </div>
      </div>
    </div>,
    modalHost(),
  );
}
