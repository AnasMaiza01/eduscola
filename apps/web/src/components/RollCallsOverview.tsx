import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarDays, ChevronDown, ChevronRight, ClipboardCheck, Loader2, Search, UserX, Users } from 'lucide-react';
import { apiListClasses, apiListSeances, apiListSessions, AttendanceSession, ClassItem, Seance } from '../api';
import { useAcademicYear } from '../academic-year';
import { useI18n } from '../i18n';

/**
 * Every roll call taken in the school, for Admin/Manager: when, which class,
 * subject and teacher, and WHO WAS ABSENT — the staff side of the teachers'
 * "Faire l'appel" page.
 *
 * No endpoint of its own: `GET /attendance/sessions` with a date range and no
 * class is already school-wide for an unscoped caller and carries every
 * student's status. A roll-call session stores its `seanceId` but not the
 * subject or the teacher's name, so those come from the year's séances
 * (Planning) — one request, joined client-side. Sessions opened by hand (no
 * séance) are listed too, without a subject.
 */

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function daysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return iso(d);
}

export function RollCallsOverview() {
  const { t, lang } = useI18n();
  const { academicYearId } = useAcademicYear();
  const [from, setFrom] = useState(() => daysAgo(6));
  const [to, setTo] = useState(() => iso(new Date()));
  const [classId, setClassId] = useState('');
  const [onlyAbsences, setOnlyAbsences] = useState(false);
  const [query, setQuery] = useState('');
  const [sessions, setSessions] = useState<AttendanceSession[] | null>(null);
  const [seances, setSeances] = useState<Map<string, Seance>>(new Map());
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());

  useEffect(() => {
    // `live`: switching year fires this twice in quick succession, and the
    // previous year's answer arriving LAST used to overwrite the right one —
    // every roll call then showed "No subject" (seen while fixing #463).
    let live = true;
    apiListClasses(academicYearId).then((c) => live && setClasses(c)).catch(() => live && setClasses([]));
    // Best-effort: without Planning the list still works, just without subjects.
    apiListSeances(academicYearId ? { academicYearId } : undefined)
      .then((rows) => live && setSeances(new Map(rows.map((s) => [String(s.id), s]))))
      .catch(() => live && setSeances(new Map()));
    return () => { live = false; };
  }, [academicYearId]);

  useEffect(() => {
    let live = true;
    setSessions(null);
    setError(null);
    apiListSessions({ academicYearId, from, to, ...(classId ? { classId } : {}) })
      .then((rows) => live && setSessions(rows))
      .catch((e) => live && (setError((e as Error).message), setSessions([])));
    return () => { live = false; };
  }, [academicYearId, from, to, classId]);

  const q = query.trim().toLowerCase();
  const rows = useMemo(() => {
    const list = (sessions ?? [])
      .map((s) => {
        const seance = s.seanceId ? seances.get(String(s.seanceId)) : undefined;
        const absent = s.records.filter((r) => r.status === 'absent');
        return {
          s,
          subject: seance?.matiereName ?? s.courseName ?? null,
          teacher: seance?.professeurName ?? s.teacherName ?? null,
          time: s.time ? `${s.time.slice(0, 5)}${seance ? `–${seance.endTime.slice(0, 5)}` : ''}` : null,
          absent,
          taken: s.records.length > 0,
        };
      })
      .filter((r) => (onlyAbsences ? r.absent.length > 0 : true))
      .filter((r) =>
        !q
          ? true
          : `${r.s.className ?? ''} ${r.subject ?? ''} ${r.teacher ?? ''} ${r.absent.map((a) => a.studentName ?? '').join(' ')}`.toLowerCase().includes(q),
      );
    // Newest first; within a day by time.
    return list.sort((a, b) => (a.s.date === b.s.date ? (b.s.time ?? '').localeCompare(a.s.time ?? '') : b.s.date.localeCompare(a.s.date)));
  }, [sessions, seances, onlyAbsences, q]);

  const byDay = useMemo(() => {
    const m = new Map<string, typeof rows>();
    for (const r of rows) {
      const k = r.s.date.slice(0, 10);
      m.set(k, [...(m.get(k) ?? []), r]);
    }
    return [...m.entries()];
  }, [rows]);

  const totals = useMemo(() => {
    const all = sessions ?? [];
    const absences = all.reduce((n, s) => n + s.records.filter((r) => r.status === 'absent').length, 0);
    const students = new Set(all.flatMap((s) => s.records.filter((r) => r.status === 'absent').map((r) => r.studentId)));
    return { calls: all.filter((s) => s.records.length > 0).length, absences, students: students.size };
  }, [sessions]);

  const dayLabel = (d: string) =>
    new Date(`${d}T12:00:00`).toLocaleDateString(lang === 'fr' ? 'fr-FR' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  const toggle = (id: string) => setOpen((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-end gap-3 p-4">
        <label className="text-sm">
          <span className="mb-1 block font-medium text-surface-700 dark:text-surface-300">{t('From')}</span>
          <input type="date" className="field h-9" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} />
        </label>
        <label className="text-sm">
          <span className="mb-1 block font-medium text-surface-700 dark:text-surface-300">{t('To')}</span>
          <input type="date" className="field h-9" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} />
        </label>
        <label className="min-w-[12rem] flex-1 text-sm">
          <span className="mb-1 block font-medium text-surface-700 dark:text-surface-300">{t('Class')}</span>
          <select className="field h-9" value={classId} onChange={(e) => setClassId(e.target.value)}>
            <option value="">{t('All classes')}</option>
            {classes.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </label>
        <label className="relative min-w-[12rem] flex-1 text-sm">
          <span className="mb-1 block font-medium text-surface-700 dark:text-surface-300">{t('Search')}</span>
          <Search size={15} className="pointer-events-none absolute bottom-2.5 left-3 text-surface-400" />
          <input className="field h-9 pl-9" placeholder={t('Student, teacher, subject…')} value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <label className="inline-flex h-9 items-center gap-2 text-sm font-medium text-surface-700 dark:text-surface-300">
          <input type="checkbox" checked={onlyAbsences} onChange={(e) => setOnlyAbsences(e.target.checked)} />
          {t('Only with absences')}
        </label>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Tile icon={<ClipboardCheck size={18} />} label={t('Roll calls taken')} value={sessions ? totals.calls : null} />
        <Tile icon={<UserX size={18} />} label={t('Absences')} value={sessions ? totals.absences : null} tone="red" />
        <Tile icon={<Users size={18} />} label={t('Students absent at least once')} value={sessions ? totals.students : null} />
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      {sessions === null ? (
        <div className="flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>
      ) : rows.length === 0 ? (
        <div className="card flex flex-col items-center gap-2 py-12 text-center">
          <ClipboardCheck size={26} className="text-surface-400" />
          <p className="text-sm text-surface-500">
            {onlyAbsences || q ? t('No roll call matches these filters.') : t('No roll call was taken in this period.')}
          </p>
        </div>
      ) : (
        byDay.map(([day, list]) => (
          <section key={day} className="card overflow-clip p-0">
            <h3 className="flex items-center gap-2 border-b border-surface-200 bg-surface-50 px-4 py-2.5 text-sm font-semibold capitalize dark:border-surface-800 dark:bg-surface-800/50">
              <CalendarDays size={15} className="text-surface-400" /> {dayLabel(day)}
              <span className="ml-auto text-xs font-medium normal-case text-surface-500">{list.length} {t(list.length === 1 ? 'roll call' : 'roll calls')}</span>
            </h3>
            <ul className="divide-y divide-surface-100 dark:divide-surface-800">
              {list.map((r) => {
                const isOpen = open.has(r.s.id);
                return (
                  <li key={r.s.id} className="px-4 py-3">
                    <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
                      <button
                        type="button"
                        onClick={() => toggle(r.s.id)}
                        className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800"
                        aria-label={t('Show the full list')}
                        title={t('Show the full list')}
                      >
                        {isOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                      </button>
                      <span className="w-24 shrink-0 pt-0.5 text-sm font-semibold tabular-nums">{r.time ?? '—'}</span>
                      <div className="min-w-0 flex-1">
                        <p className="font-medium" data-no-translate>{r.s.className ?? `#${r.s.classId}`}</p>
                        <p className="text-xs text-surface-500">
                          <span data-no-translate>{r.subject ?? t('No subject')}</span>
                          {' · '}
                          <span data-no-translate>{r.teacher ?? t('Teacher not recorded')}</span>
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2 text-xs font-semibold">
                        {!r.taken ? (
                          <span className="rounded-full bg-amber-50 px-2.5 py-1 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">{t('Not taken yet')}</span>
                        ) : (
                          <>
                            <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
                              {t('Present')} : {r.s.presentCount}
                            </span>
                            <span className={`rounded-full px-2.5 py-1 ${r.absent.length ? 'bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300' : 'bg-surface-100 text-surface-500 dark:bg-surface-800'}`}>
                              {t('Absent')} : {r.absent.length}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                    {/* Who was absent — the question this page exists for — is shown
                        without opening anything; the chevron reveals everyone. */}
                    {r.absent.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5 pl-[8.5rem]">
                        {r.absent.map((a) => (
                          <Link
                            key={a.studentId}
                            to={`/dashboard/students/${a.studentId}`}
                            className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-medium text-red-700 hover:bg-red-100 dark:bg-red-500/10 dark:text-red-300"
                            title={a.justified ? t('Justified') : t('Not justified')}
                            data-no-translate
                          >
                            <UserX size={12} /> {a.studentName ?? `#${a.studentId}`}
                            {a.justified && <span className="text-[10px] font-semibold uppercase opacity-70">· {t('justified')}</span>}
                          </Link>
                        ))}
                      </div>
                    )}
                    {isOpen && (
                      <ul className="mt-3 grid gap-x-4 gap-y-1 pl-[8.5rem] text-sm sm:grid-cols-2">
                        {[...r.s.records]
                          .sort((a, b) => (a.studentName ?? '').localeCompare(b.studentName ?? '', 'fr'))
                          .map((rec) => (
                            <li key={rec.studentId} className="flex items-center justify-between gap-2 border-b border-surface-100 py-1 dark:border-surface-800">
                              <span className="truncate" data-no-translate>{rec.studentName ?? `#${rec.studentId}`}</span>
                              <span className={`text-xs font-semibold ${rec.status === 'absent' ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                                {rec.status === 'absent' ? t('Absent') : t('Present')}
                              </span>
                            </li>
                          ))}
                        {r.s.records.length === 0 && <li className="text-surface-500">{t('Not taken yet')}</li>}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}

function Tile({ icon, label, value, tone }: { icon: React.ReactNode; label: string; value: number | null; tone?: 'red' }) {
  return (
    <div className="card flex items-center gap-3 p-4">
      <span className={`grid h-10 w-10 place-items-center rounded-lg ${tone === 'red' ? 'bg-red-50 text-red-600 dark:bg-red-500/10 dark:text-red-300' : 'bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-300'}`}>
        {icon}
      </span>
      <div>
        <p className="text-xs font-medium uppercase tracking-wide text-surface-400">{label}</p>
        <p className="text-xl font-bold tabular-nums">{value ?? '—'}</p>
      </div>
    </div>
  );
}
