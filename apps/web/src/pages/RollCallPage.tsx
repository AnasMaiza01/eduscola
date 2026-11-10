import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ChevronLeft, ChevronRight, Clock, History, Loader2, RotateCcw, Save, UserCheck, UserX } from 'lucide-react';
import {
  apiCreateSession,
  apiGetClassStudents,
  apiListSessions,
  apiMarkAttendance,
  apiPlanningWeek,
  AttendanceSession,
  RosterStudent,
  SeanceOccurrence,
} from '../api';
import { useAcademicYear } from '../academic-year';
import { useI18n } from '../i18n';
import { useToast } from '../toast';
import { useSubscription } from '../subscription';
import { StudentAvatar } from '../components/StudentAvatar';
import { useStudentPhotos } from '../hooks/useStudentPhotos';
import { shiftDays, todayIso } from './planning/constants';
import { ProfileTabs } from '../components/ProfileLayout';
import { RollCallsOverview } from '../components/RollCallsOverview';

/**
 * "Faire l'appel" — a teacher's roll call for ONE séance of their timetable.
 *
 * Everyone starts PRESENT; the teacher taps the card of each absent student
 * (a second tap undoes it) and saves. One attendance session per séance per
 * day (attendance migration 0004 — `seanceId` on the session), so a class with
 * three séances on a Monday gets three roll calls, and reopening a séance shows
 * the roll call already taken. The list of séances is the teacher's OWN
 * (`GET /planning/week` is scoped to the séances they teach, #446). Saving
 * reuses the existing endpoints: create the séance's session if it does not
 * exist, then `POST /attendance/sessions/:id/mark` with the present ids — which
 * marks everyone else absent and runs the usual parent notifications.
 */
const pad = (n: number) => String(n).padStart(2, '0');
const nowHHMM = () => {
  const d = new Date();
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
/** "Vendredi 2 octobre" — only the first letter up (CSS `capitalize` did every word). */
const upperFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * The teacher's ONE attendance module (feedback #463): take the roll call of a
 * séance, or review the ones already taken — who was absent, and when. The
 * older by-hand "Présences de mes classes" (create a session per class+date)
 * duplicated the first half, so it left the teacher's menu; its review half is
 * the History tab (the same overview staff get, scoped server-side to the
 * teacher's classes).
 */
export function RollCallPage() {
  const { t } = useI18n();
  const [tab, setTab] = useState<'take' | 'history'>('take');
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t('Roll call')}</h1>
        <p className="mt-1 text-surface-500">
          {tab === 'take'
            ? t('Everyone is present by default — tap the students who are absent, then save.')
            : t('The roll calls already taken in your classes, and who was absent.')}
        </p>
      </div>
      <ProfileTabs
        tabs={[
          { id: 'take' as const, label: t('Roll call'), icon: UserCheck },
          { id: 'history' as const, label: t('History'), icon: History },
        ]}
        active={tab}
        onChange={setTab}
      />
      {tab === 'take' ? <TakeRollCall /> : <RollCallsOverview />}
    </div>
  );
}

function TakeRollCall() {
  const { t, plural, formatDate } = useI18n();
  const dayLabel = (iso: string) => upperFirst(formatDate(iso, { weekday: 'long', day: 'numeric', month: 'long' }));
  const toast = useToast();
  const { academicYearId } = useAcademicYear();
  const mayWrite = useSubscription().canWrite('attendance');
  const [date, setDate] = useState(todayIso());
  const [occurrences, setOccurrences] = useState<SeanceOccurrence[] | null>(null);
  const [selectedId, setSelectedId] = useState('');
  const [roster, setRoster] = useState<RosterStudent[] | null>(null);
  const [session, setSession] = useState<AttendanceSession | null>(null);
  const [absent, setAbsent] = useState<Set<string>>(new Set());
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The teacher's séances on `date` (their own only — the planning read is scoped).
  useEffect(() => {
    let live = true;
    setOccurrences(null);
    setSelectedId('');
    apiPlanningWeek(date, academicYearId ? { academicYearId } : undefined, true)
      .then((week) => {
        if (!live) return;
        const day = week.days.find((d) => d.date === date);
        const list = (day?.occurrences ?? [])
          .filter((o) => !o.cancelled)
          .sort((a, b) => a.seance.startTime.localeCompare(b.seance.startTime));
        setOccurrences(list);
        // Pre-select the séance happening now, else the next one, else the first.
        const now = nowHHMM();
        const current =
          (date === todayIso() &&
            (list.find((o) => o.seance.startTime.slice(0, 5) <= now && now < o.seance.endTime.slice(0, 5)) ??
              list.find((o) => o.seance.startTime.slice(0, 5) > now))) ||
          list[0];
        setSelectedId(current ? current.seance.id : '');
      })
      .catch((e) => live && (setError((e as Error).message), setOccurrences([])));
    return () => {
      live = false;
    };
  }, [date, academicYearId]);

  const selected = useMemo(() => occurrences?.find((o) => o.seance.id === selectedId) ?? null, [occurrences, selectedId]);

  // Roster + any roll call already taken for this séance on this date.
  useEffect(() => {
    let live = true;
    setRoster(null);
    setSession(null);
    setAbsent(new Set());
    setDirty(false);
    setError(null);
    if (!selected) return;
    const classId = selected.seance.classeId;
    Promise.all([
      apiGetClassStudents(classId),
      apiListSessions({ classId, seanceId: selected.seance.id, from: date, to: date }).catch(() => [] as AttendanceSession[]),
    ])
      .then(([students, sessions]) => {
        if (!live) return;
        setRoster([...students].sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '', 'fr', { sensitivity: 'base' })));
        const existing = sessions[0] ?? null;
        setSession(existing);
        if (existing) setAbsent(new Set(existing.records.filter((r) => r.status === 'absent').map((r) => String(r.studentId))));
      })
      .catch((e) => live && setError((e as Error).message));
    return () => {
      live = false;
    };
  }, [selected, date]);

  const photos = useStudentPhotos((roster ?? []).map((s) => String(s.id)));

  function toggle(id: string) {
    if (!mayWrite) return;
    setAbsent((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setDirty(true);
  }

  async function save() {
    if (!selected || !roster) return;
    setSaving(true);
    setError(null);
    try {
      const s =
        session ??
        (await apiCreateSession({
          classId: selected.seance.classeId,
          date,
          time: selected.seance.startTime.slice(0, 5),
          teacherId: selected.seance.professeurId ?? undefined,
          academicYearId: selected.seance.academicYearId,
          seanceId: selected.seance.id,
        }));
      const present = roster.map((r) => String(r.id)).filter((id) => !absent.has(id));
      const saved = await apiMarkAttendance(s.id, present);
      setSession(saved);
      setDirty(false);
      toast(
        absent.size === 0 ? t('Roll call saved — everyone is present.') : plural(absent.size, { one: 'Roll call saved — {count} absent student.', other: 'Roll call saved — {count} absent students.' }),
        'success',
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const total = roster?.length ?? 0;

  return (
    <div className="space-y-6">
      {/* Day + séance */}
      <div className="card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1">
            <button type="button" className="btn-icon" onClick={() => setDate((d) => shiftDays(d, -1))} aria-label={t('Previous day')}>
              <ChevronLeft size={16} />
            </button>
            <p className="min-w-[13rem] text-center font-semibold">{dayLabel(date)}</p>
            <button type="button" className="btn-icon" onClick={() => setDate((d) => shiftDays(d, 1))} aria-label={t('Next day')}>
              <ChevronRight size={16} />
            </button>
            {date !== todayIso() && (
              <button type="button" className="btn-secondary ml-1" onClick={() => setDate(todayIso())}>
                {t('Today')}
              </button>
            )}
          </div>
        </div>

        {occurrences === null ? (
          <div className="flex items-center gap-2 text-sm text-surface-500">
            <Loader2 size={15} className="animate-spin" /> {t('Loading…')}
          </div>
        ) : occurrences.length === 0 ? (
          <p className="text-sm text-surface-500">{t('You have no session on this day.')}</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {occurrences.map((o) => {
              const on = o.seance.id === selectedId;
              return (
                <button
                  key={o.seance.id}
                  type="button"
                  onClick={() => setSelectedId(o.seance.id)}
                  className={`rounded-xl border px-3 py-2 text-left text-sm transition ${
                    on
                      ? 'border-brand-500 bg-brand-50 ring-1 ring-brand-400 dark:bg-brand-500/10'
                      : 'border-surface-200 hover:border-brand-300 dark:border-surface-700'
                  }`}
                >
                  <span className="flex items-center gap-1.5 font-semibold tabular-nums">
                    <Clock size={13} className="text-surface-400" />
                    {o.seance.startTime.slice(0, 5)}–{o.seance.endTime.slice(0, 5)}
                  </span>
                  <span className="block max-w-[16rem] truncate" translate="no">{o.seance.matiereName ?? '—'}</span>
                  <span className="block max-w-[16rem] truncate text-xs text-surface-500" translate="no">
                    {o.seance.classeName ?? ''}{o.seance.salleName ? ` · ${o.seance.salleName}` : ''}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      {selected && (
        <div className="card space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="rounded-full bg-emerald-50 px-3 py-1 font-semibold tabular-nums text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
                {plural(total - absent.size, { one: '{count} student present', other: '{count} students present' })}
              </span>
              <span className="rounded-full bg-red-50 px-3 py-1 font-semibold tabular-nums text-red-700 dark:bg-red-500/10 dark:text-red-300">
                {plural(absent.size, { one: '{count} student absent', other: '{count} students absent' })}
              </span>
              {session && !dirty && (
                <span className="inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 size={13} /> {t('Roll call already taken — you can correct it.')}
                </span>
              )}
              {dirty && <span className="text-xs font-semibold text-amber-600 dark:text-amber-400">{t('Not saved yet')}</span>}
            </div>
            {mayWrite && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="inline-flex items-center rounded-lg border border-surface-200 px-3 py-2 text-sm font-semibold hover:bg-surface-50 disabled:opacity-40 dark:border-surface-700 dark:hover:bg-surface-800"
                  onClick={() => { setAbsent(new Set()); setDirty(true); }}
                  disabled={absent.size === 0 || saving}
                >
                  <RotateCcw size={15} className="mr-1.5" /> {t('All present')}
                </button>
                <button type="button" className="btn-primary" onClick={() => void save()} disabled={saving || !roster || total === 0 || (!!session && !dirty)}>
                  {saving ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Save size={16} className="mr-1.5" />} {t('Save roll call')}
                </button>
              </div>
            )}
          </div>

          {roster === null ? (
            <div className="flex items-center justify-center gap-2 py-10 text-surface-500">
              <Loader2 size={18} className="animate-spin" /> {t('Loading…')}
            </div>
          ) : total === 0 ? (
            <p className="py-10 text-center text-sm text-surface-500">{t('No students enrolled in this class.')}</p>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
              {roster.map((s) => {
                const id = String(s.id);
                const isAbsent = absent.has(id);
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => toggle(id)}
                    disabled={!mayWrite}
                    aria-pressed={isAbsent}
                    title={isAbsent ? t('Absent — tap to mark present') : t('Present — tap to mark absent')}
                    className={`relative flex flex-col items-center gap-2 rounded-xl border p-3 text-center transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 ${
                      isAbsent
                        ? 'border-red-300 bg-red-50 dark:border-red-500/50 dark:bg-red-500/10'
                        : 'border-surface-200 bg-white hover:border-brand-300 dark:border-surface-700 dark:bg-surface-900'
                    }`}
                  >
                    <span className={`absolute right-2 top-2 rounded-full px-1.5 py-0.5 text-[10px] font-bold uppercase ${isAbsent ? 'bg-red-600 text-white' : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'}`}>
                      {isAbsent ? t('Absent') : t('Present')}
                    </span>
                    <span className={isAbsent ? 'opacity-50 grayscale' : ''}>
                      <StudentAvatar name={s.name} photo={photos[id]} size="2xl" />
                    </span>
                    <span className={`line-clamp-2 text-sm font-medium ${isAbsent ? 'text-red-700 line-through dark:text-red-300' : ''}`} translate="no">
                      {s.name ?? `#${id}`}
                    </span>
                    {isAbsent && <UserX size={16} className="text-red-500" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
