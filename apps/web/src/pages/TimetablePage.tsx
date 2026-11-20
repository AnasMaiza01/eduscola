import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CalendarClock, ClipboardCheck, Clock, DoorOpen, GraduationCap, LayoutGrid, List, Loader2, PartyPopper, Pencil, Printer, User, XCircle,
} from 'lucide-react';
import { apiListClasses, apiListExams, apiListSeances, apiPlanningWeek, ClassItem, Exam, PlanningWeek, SeanceOccurrence } from '../api';
import { useStaffWrite } from '../hooks/useStaffWrite';
import { useModuleLabel } from '../hooks/useModuleLabel';
import { useAuth } from '../auth';
import { useAcademicYear } from '../academic-year';
import { useI18n } from '../i18n';
import { dirOf } from '../i18n/config';
import { useBranding } from '../branding';
import { EntityPicker } from '../components/EntityPicker';
import { Modal } from '../components/ui/Modal';
import { DAY_LABELS, EXAM_SESSION_LABELS, EXAM_STATUS_LABELS, PARITY_LABELS, longDate, shiftDays, shortDate, todayIso } from './planning/constants';
import { PeriodPicker, weekPeriod, weeksOfPeriod } from './planning/PeriodPicker';
import { periodNote, runsInPeriod } from './planning/period';

/**
 * The timetable — a weekly calendar, filtered by class (feedback #418: "just a
 * simple calendar and the user can select by class").
 *
 * It READS the séances staff build in Planning → Séances (`GET /planning/week`),
 * so it can never disagree with what was planned; holidays and per-date
 * cancellations come with that feed. The class's EXAMS for the same week sit
 * on the same days (feedback #420; `GET /exams?classId&from&to`, gateway-scoped
 * like the séances — a role without the exams feature simply sees none).
 *
 * Scoping is the gateway's: a Student/Parent receives only their own classes'
 * séances/exams and gets no picker; a Teacher's class list is already narrowed
 * to the classes they teach.
 *
 * Two layouts of the same data: a TIME GRID (hours down, days across — where a
 * session sits, how long it lasts and where the gaps are, at a glance) and an
 * AGENDA list, the default on a phone. Nothing here writes; Admin/Manager get
 * a link to Planning.
 */

type ViewMode = 'grid' | 'agenda';
const VIEW_KEY = 'eduscola.timetable.view';
const CLASS_KEY = 'eduscola.timetable.class';

const HOUR_PX = 48;
/** Past this many side-by-side blocks on one day the grid is slivers, not a timetable. */
const MAX_LANES = 6;
/** The legend names subjects; past this it is a list, not a key. */
const LEGEND_MAX = 12;
const DEFAULT_START = 8 * 60;
const DEFAULT_END = 22 * 60;

/** One thing on the calendar — a séance occurrence or an exam — in one shape. */
interface CalItem {
  key: string;
  kind: 'seance' | 'exam';
  date: string;
  start: number;
  end: number;
  title: string;
  teacher: string | null;
  room: string | null;
  klass: string | null;
  cancelled: boolean;
  colorKey: string;
  /** Typical-week view: the séance covers only part of the period — why. */
  note?: string | null;
  /** The séance runs online (Teams): `room` is then the label, not a room. */
  online?: boolean;
  /** Typical-week view: `date` is a stand-in weekday, not a real date. */
  typical?: boolean;
  occurrence?: SeanceOccurrence;
  exam?: Exam;
}

interface Placed extends CalItem {
  lane: number;
  lanes: number;
}

/* Subject colours — one per matière so a week reads by colour. Amber is kept for
 * exams and grey for cancellations, so neither is in this list. Whole class
 * strings so Tailwind ships them. */
const SUBJECT_STYLES = [
  { block: 'border-navy-300 bg-navy-100 text-navy-950 dark:border-navy-400/50 dark:bg-navy-400/20 dark:text-navy-50', dot: 'bg-navy-400' },
  { block: 'border-rose-300 bg-rose-100 text-rose-950 dark:border-rose-500/50 dark:bg-rose-500/20 dark:text-rose-50', dot: 'bg-rose-400' },
  { block: 'border-emerald-300 bg-emerald-100 text-emerald-950 dark:border-emerald-500/50 dark:bg-emerald-500/20 dark:text-emerald-50', dot: 'bg-emerald-400' },
  { block: 'border-violet-300 bg-violet-100 text-violet-950 dark:border-violet-500/50 dark:bg-violet-500/20 dark:text-violet-50', dot: 'bg-violet-400' },
  { block: 'border-orange-300 bg-orange-100 text-orange-950 dark:border-orange-500/50 dark:bg-orange-500/20 dark:text-orange-50', dot: 'bg-orange-400' },
  { block: 'border-teal-300 bg-teal-100 text-teal-950 dark:border-teal-500/50 dark:bg-teal-500/20 dark:text-teal-50', dot: 'bg-teal-400' },
  { block: 'border-fuchsia-300 bg-fuchsia-100 text-fuchsia-950 dark:border-fuchsia-500/50 dark:bg-fuchsia-500/20 dark:text-fuchsia-50', dot: 'bg-fuchsia-400' },
  { block: 'border-pink-300 bg-pink-100 text-pink-950 dark:border-pink-500/50 dark:bg-pink-500/20 dark:text-pink-50', dot: 'bg-pink-400' },
  { block: 'border-lime-300 bg-lime-100 text-lime-950 dark:border-lime-500/50 dark:bg-lime-500/20 dark:text-lime-50', dot: 'bg-lime-400' },
  { block: 'border-yellow-300 bg-yellow-100 text-yellow-950 dark:border-yellow-500/50 dark:bg-yellow-500/20 dark:text-yellow-50', dot: 'bg-yellow-400' },
];
/** The same ten subject colours for the PRINTED week (fill, accent), in SUBJECT_STYLES order. */
const PRINT_COLORS: Array<[string, string]> = [
  ['#e4eaef', '#415668'], ['#ffe4e6', '#e11d48'], ['#d1fae5', '#059669'], ['#ede9fe', '#7c3aed'], ['#ffedd5', '#ea580c'],
  ['#ccfbf1', '#0d9488'], ['#fae8ff', '#c026d3'], ['#fce7f3', '#db2777'], ['#ecfccb', '#65a30d'], ['#fef9c3', '#ca8a04'],
];
function printColorOf(colorKey: string): [string, string] {
  let h = 0;
  for (const ch of colorKey) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PRINT_COLORS[h % PRINT_COLORS.length];
}

const EXAM_STYLE = { block: 'border-amber-400 bg-amber-100 text-amber-950 dark:border-amber-500/60 dark:bg-amber-500/25 dark:text-amber-50', dot: 'bg-amber-400' };
/** A séance that covers only part of the selected period (typical-week view). */
const PARTIAL_STYLE = { block: 'border-amber-400 bg-amber-100 text-amber-950 dark:border-amber-500/60 dark:bg-amber-500/25 dark:text-amber-50', dot: 'bg-amber-400' };
const CANCELLED_STYLE = { block: 'border-surface-300 bg-surface-100 text-surface-500 dark:border-surface-600 dark:bg-surface-800 dark:text-surface-400', dot: 'bg-surface-400' };

function styleOf(item: CalItem) {
  if (item.cancelled) return CANCELLED_STYLE;
  if (item.kind === 'exam') return EXAM_STYLE;
  if (item.note) return PARTIAL_STYLE;
  let h = 0;
  for (const ch of item.colorKey) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return SUBJECT_STYLES[h % SUBJECT_STYLES.length];
}

const toMin = (t: string) => {
  const [h, m] = String(t).slice(0, 5).split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};
const fmtMin = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
/** Monday-first weekday label (a key) of a YYYY-MM-DD. */
const dayLabelOf = (date: string) => {
  const js = new Date(`${date}T00:00:00`).getDay();
  return DAY_LABELS[js === 0 ? 6 : js - 1];
};

function readStorage(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function writeStorage(key: string, value: string | null) {
  try { value === null ? localStorage.removeItem(key) : localStorage.setItem(key, value); } catch { /* private mode / blocked */ }
}

/**
 * Side-by-side placement for overlapping items on one day (the "all classes"
 * view has many). Items are grouped into clusters of transitive overlap; each
 * takes the first lane free at its start, and every member of a cluster
 * shares the cluster's lane count so widths line up.
 */
function placeItems(items: CalItem[]): Placed[] {
  const sorted = [...items].sort((a, b) => a.start - b.start || b.end - a.end);
  const out: Placed[] = [];
  let cluster: Placed[] = [];
  let laneEnds: number[] = [];
  let clusterEnd = -1;
  const flush = () => {
    const lanes = laneEnds.length || 1;
    for (const p of cluster) p.lanes = lanes;
    out.push(...cluster);
    cluster = [];
    laneEnds = [];
  };
  for (const it of sorted) {
    if (it.start >= clusterEnd) flush();
    let lane = laneEnds.findIndex((end) => end <= it.start);
    if (lane === -1) { lane = laneEnds.length; laneEnds.push(it.end); } else laneEnds[lane] = it.end;
    cluster.push({ ...it, lane, lanes: 1 });
    clusterEnd = Math.max(clusterEnd, it.end);
  }
  flush();
  return out;
}

export function TimetablePage() {
  const { t, plural, lang } = useI18n();
  const moduleTitle = useModuleLabel('timetable');
  const { user } = useAuth();
  const learner = user?.role === 'Student' || user?.role === 'Parent';
  // Staff pick a class FIRST (feedback #455): the whole school's week is a wall
  // of overlapping blocks, not a timetable. A Teacher keeps the direct view — the
  // gateway scopes it to their own classes, which is exactly their week.
  const mustPickClass = !learner && user?.role !== 'Teacher';
  const mayEdit = useStaffWrite('timetabling');
  const { academicYearId } = useAcademicYear();
  const { branding } = useBranding();

  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [classeId, setClasseId] = useState('');
  // A PERIOD (Date début → Date fin), feedback #482. One week or less is the dated
  // calendar; several weeks is ONE typical week, as in Planning.
  const [period, setPeriod] = useState<[string, string]>(() => weekPeriod(todayIso(), false));
  const [periodStart, periodEnd] = period;
  const multiWeek = weeksOfPeriod(periodStart, periodEnd).length > 1;
  const [weekend, setWeekend] = useState(false);
  const [view, setView] = useState<ViewMode>(() => {
    const stored = readStorage(VIEW_KEY);
    if (stored === 'grid' || stored === 'agenda') return stored;
    return typeof window !== 'undefined' && window.matchMedia?.('(max-width: 767px)').matches ? 'agenda' : 'grid';
  });
  const [week, setWeek] = useState<PlanningWeek | null>(null);
  const [exams, setExams] = useState<Exam[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<CalItem | null>(null);
  const [now, setNow] = useState(() => new Date());

  const chooseView = (v: ViewMode) => { setView(v); writeStorage(VIEW_KEY, v); };
  const chooseClass = useCallback((id: string) => { setClasseId(id); writeStorage(CLASS_KEY, id || null); }, []);

  // The class list follows the header year; the remembered class survives a
  // year switch only if it exists in that year.
  useEffect(() => {
    if (learner) return;
    let cancelled = false;
    apiListClasses(academicYearId)
      .then((list) => {
        if (cancelled) return;
        setClasses(list);
        const remembered = readStorage(CLASS_KEY) ?? '';
        setClasseId(remembered && list.some((c) => String(c.id) === remembered) ? remembered : '');
      })
      .catch(() => { if (!cancelled) setClasses([]); });
    return () => { cancelled = true; };
  }, [academicYearId, learner]);

  useEffect(() => {
    if (!academicYearId || (mustPickClass && !classeId)) {
      setWeek(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    const filters = { academicYearId, ...(classeId ? { classeId } : {}) };
    const load: Promise<PlanningWeek> = multiWeek
      ? apiListSeances(filters).then((all) => {
          // Several weeks → ONE typical week: the séances running somewhere in the period.
          const monday = weeksOfPeriod(periodStart, periodEnd)[0];
          const running = all.filter((x) => runsInPeriod(x, periodStart, periodEnd));
          const count = weekend ? 7 : 5;
          const typicalDays = Array.from({ length: count }, (_, i) => {
            const date = shiftDays(monday, i);
            return {
              date,
              dayOfWeek: i + 1,
              holiday: null,
              occurrences: running.filter((x) => x.dayOfWeek === i + 1).map((x) => ({ seance: x, date, cancelled: false, cancelReason: null })),
            };
          });
          return { weekStart: monday, weekEnd: shiftDays(monday, count - 1), isoWeek: 0, weekParity: 'even' as const, days: typicalDays };
        })
      : apiPlanningWeek(periodStart, filters, weekend).then((w) => ({ ...w, days: w.days.filter((d) => d.date >= periodStart && d.date <= periodEnd) }));
    load
      .then((w) => { if (!cancelled) setWeek(w); })
      .catch((e) => { if (!cancelled) setError((e as Error).message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [academicYearId, periodStart, periodEnd, multiWeek, classeId, weekend, mustPickClass]);

  // Exams follow the week the planning feed resolved (its real Monday..end),
  // not the raw picked date, so the two can never cover different days.
  const weekFrom = week?.weekStart;
  const weekTo = week?.weekEnd;
  useEffect(() => {
    // Exams are dated: a typical week has none.
    if (!weekFrom || !weekTo || multiWeek) { setExams([]); return; }
    let cancelled = false;
    apiListExams({ ...(classeId ? { classId: classeId } : {}), from: weekFrom, to: weekTo }, academicYearId)
      .then((list) => { if (!cancelled) setExams(list.filter((e) => !/cancel|annul/i.test(e.status ?? ''))); })
      .catch(() => { if (!cancelled) setExams([]); });
    return () => { cancelled = true; };
  }, [weekFrom, weekTo, multiWeek, classeId, academicYearId]);

  // ← / → move the period by its own length when focus is not in a control.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (detail) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || target?.isContentEditable) return;
      const move = (dir: 1 | -1) => setPeriod(([a, b]) => {
        const span = Math.round((new Date(`${b}T00:00:00Z`).getTime() - new Date(`${a}T00:00:00Z`).getTime()) / 86_400_000) + 1;
        return [shiftDays(a, dir * span), shiftDays(b, dir * span)];
      });
      if (e.key === 'ArrowLeft') move(-1);
      else if (e.key === 'ArrowRight') move(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [detail]);

  // The "now" line moves once a minute.
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(id);
  }, []);

  const today = todayIso();
  const nowMin = now.getHours() * 60 + now.getMinutes();

  /** Everything on the calendar, per day, in one shape. */
  const itemsByDate = useMemo(() => {
    const map = new Map<string, CalItem[]>();
    const add = (it: CalItem) => map.set(it.date, [...(map.get(it.date) ?? []), it]);
    for (const day of week?.days ?? []) {
      for (const occ of day.occurrences) {
        const s = occ.seance;
        add({
          key: `s-${s.id}-${occ.date}`,
          kind: 'seance',
          date: occ.date,
          start: toMin(s.startTime),
          end: toMin(s.endTime),
          title: s.matiereName ?? t('Unknown subject'),
          teacher: s.professeurName,
          room: s.salleName,
          online: s.online,
          klass: s.classeName,
          cancelled: occ.cancelled,
          colorKey: s.matiereId ?? s.matiereLabel ?? 'custom',
          note: multiWeek ? periodNote(s, periodStart, periodEnd) : null,
          typical: multiWeek,
          occurrence: occ,
        });
      }
    }
    for (const e of exams) {
      add({
        key: `e-${e.id}`,
        kind: 'exam',
        date: String(e.date).slice(0, 10),
        start: toMin(e.startTime),
        end: Math.max(toMin(e.endTime), toMin(e.startTime) + 30),
        title: e.courseName ?? e.name,
        teacher: e.teacherName,
        room: e.roomName ?? e.room,
        klass: e.className,
        cancelled: false,
        colorKey: e.courseId ?? e.name,
        exam: e,
      });
    }
    return map;
  }, [week, exams, t, multiWeek, periodStart, periodEnd]);

  const days = useMemo(() => week?.days ?? [], [week]);
  const allItems = useMemo(() => days.flatMap((d) => itemsByDate.get(d.date) ?? []), [days, itemsByDate]);
  const sessionCount = allItems.filter((i) => i.kind === 'seance').length;
  const examCount = allItems.filter((i) => i.kind === 'exam').length;

  // The grid spans 08:00–18:00, stretched to whatever lies outside.
  const [gridStart, gridEnd] = useMemo(() => {
    let s = DEFAULT_START;
    let e = DEFAULT_END;
    for (const it of allItems) {
      s = Math.min(s, Math.floor(it.start / 60) * 60);
      e = Math.max(e, Math.ceil(it.end / 60) * 60);
    }
    return [s, e];
  }, [allItems]);
  const hours = useMemo(() => Array.from({ length: (gridEnd - gridStart) / 60 }, (_, i) => gridStart + i * 60), [gridStart, gridEnd]);
  const gridHeight = ((gridEnd - gridStart) / 60) * HOUR_PX;
  const yOf = (min: number) => ((min - gridStart) / 60) * HOUR_PX;

  /** Subjects seen this week, for the legend (in order of first appearance). */
  const legend = useMemo(() => {
    const seen = new Map<string, { title: string; dot: string }>();
    for (const it of allItems) {
      if (it.kind !== 'seance' || it.cancelled || seen.has(it.colorKey)) continue;
      seen.set(it.colorKey, { title: it.title, dot: styleOf(it).dot });
    }
    return [...seen.values()];
  }, [allItems]);

  /** Placed per day once; also tells whether the grid is still readable. */
  const placedByDate = useMemo(() => new Map(days.map((d) => [d.date, placeItems(itemsByDate.get(d.date) ?? [])])), [days, itemsByDate]);
  const tooDense = [...placedByDate.values()].some((list) => list.some((p) => p.lanes > MAX_LANES));

  const classOptions = useMemo(() => classes.map((c) => ({ id: String(c.id), label: c.name, hint: c.program_name ?? null })), [classes]);
  const className = classes.find((c) => String(c.id) === classeId)?.name ?? null;
  const periodText = t('Period: from {from} to {to}', { from: longDate(periodStart), to: longDate(periodEnd) });
  /** Typical-week days carry stand-in dates, so "today" and real dates must not be shown. */
  const isTodayDay = (date: string) => !multiWeek && date === today;

  /** A print-friendly copy in its own window: the school posts a class's week on a wall. */
  const printWeek = () => {
    if (!week) return;
    const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));
    /*
     * The printout is the calendar (feedback #454 → #457 → #461: no platform
     * name) on a fixed 08:00–22:00 time axis with a labelled line every hour,
     * one column per day, each subject in the colour it has on screen with
     * teacher and room. Feedback #482 added the one thing it lacked: a title
     * line naming the CLASS and the PERIOD, a light-grey column header, and —
     * because paper has no hover — a note listing any séance that covers only
     * part of the period.
     */
    const title = className ?? (learner ? t('My timetable') : t('All classes'));
    const PX = 40; // px per hour: 14 hours + the title still fill one A4 landscape page
    const partial = allItems.filter((i) => i.note);
    // The school's logo, top-left (feedback #484). Only a data: or http(s) URL goes into the markup.
    const logo = branding?.logoUrl && /^(data:image\/|https?:\/\/|\/)/i.test(branding.logoUrl) ? branding.logoUrl : null;
    const bodyH = ((gridEnd - gridStart) / 60) * PX;
    const y = (min: number) => ((min - gridStart) / 60) * PX;
    const hourLabels = hours.concat(gridEnd).map((h) => `<div class="hl" style="top:${y(h)}px">${fmtMin(h)}</div>`).join('');
    const hourLines = hours.concat(gridEnd).map((h) => `<div class="line" style="top:${y(h)}px"></div>`).join('');
    const col = (d: (typeof days)[number]) => {
      if (d.holiday) return `<div class="day">${hourLines}<div class="holiday">${esc(d.holiday.title)}</div></div>`;
      const blocks = (placedByDate.get(d.date) ?? []).map((it) => {
        const w = 100 / it.lanes;
        const h = Math.max(18, y(it.end) - y(it.start) - 2);
        const [fill, accent] = it.kind === 'exam' || it.note ? ['#fef3c7', '#b45309'] : it.cancelled ? ['#f1f5f9', '#94a3b8'] : printColorOf(it.colorKey);
        return `<div class="item${it.cancelled ? ' cancelled' : ''}" style="top:${y(it.start) + 1}px;height:${h}px;left:calc(${it.lane * w}% + 2px);width:calc(${w}% - 4px);background:${fill};border-color:${accent}">
          <div class="time">${fmtMin(it.start)}–${fmtMin(it.end)}${it.kind === 'exam' ? ` <span class="tag">${esc(t('Exam'))}</span>` : ''}${it.cancelled ? ` <span class="tag grey">${esc(t('Cancelled'))}</span>` : ''}</div>
          <div class="title">${esc(it.title)}</div>
          ${it.teacher ? `<div class="meta">${esc(it.teacher)}</div>` : ''}${it.room ? `<div class="meta">${esc(it.online ? it.room : t('Room {room}', { room: it.room }))}</div>` : ''}${!className && it.klass ? `<div class="meta">${esc(it.klass)}</div>` : ''}
        </div>`;
      }).join('');
      return `<div class="day">${hourLines}${blocks}</div>`;
    };
    const html = `<!doctype html><html lang="${lang}" dir="${dirOf(lang)}"><head><meta charset="utf-8"><title>${esc(t('Timetable — {name}', { name: title }))}</title><style>
      *{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
      body{font-family:system-ui,-apple-system,'Segoe UI',sans-serif;margin:0;color:#0f172a}
      .grid{display:grid;grid-template-columns:54px repeat(${days.length},1fr);border:1px solid #94a3b8;border-radius:6px;overflow:hidden}
      .doc-head{display:flex;align-items:center;gap:12px;margin:0 0 6px}.doc-logo{max-height:48px;max-width:150px;object-fit:contain}
      .doc-title{font-size:15px;font-weight:700;margin:0 0 1px}.doc-period{font-size:11.5px;color:#334155;margin:0}
      .head{background:#e5e7eb;color:#111827;font-weight:700;font-size:12px;text-align:center;padding:6px 2px;border-left:1px solid #cbd5e1}
      .head:first-child{border-left:0}.head small{display:block;font-weight:400;color:#475569}
      .notes{margin:6px 0 0;padding:0;list-style:none;font-size:10px;color:#334155}.notes li{margin:1px 0}.notes b{color:#92400e}
      .axis,.day{position:relative;height:${bodyH}px}
      .axis{background:#f1f5f9}
      .day{border-left:1px solid #cbd5e1}
      .hl{position:absolute;right:6px;transform:translateY(-50%);font-size:10.5px;font-weight:700;color:#334155;background:#f1f5f9;padding:0 2px}
      .hl:first-child{transform:none}.hl:last-child{transform:translateY(-100%)}
      .line{position:absolute;left:0;right:0;border-top:1px solid #e2e8f0}
      .item{position:absolute;overflow:hidden;border:1px solid;border-left-width:4px;border-radius:4px;padding:3px 5px;font-size:9.5px;line-height:1.25}
      .item .time{font-weight:700;color:#334155}.item .title{font-weight:700;font-size:10.5px}.item .meta{color:#334155}
      .item.cancelled{color:#64748b;text-decoration:line-through}
      .tag{font-size:8px;text-transform:uppercase;border:1px solid #b45309;border-radius:3px;padding:0 3px;color:#92400e;text-decoration:none;display:inline-block}
      .tag.grey{border-color:#94a3b8;color:#475569}
      .holiday{position:absolute;inset:6px;display:flex;align-items:center;justify-content:center;text-align:center;font-style:italic;color:#92400e;background:#fffbeb;border:1px dashed #d97706;border-radius:4px}
      @page{size:A4 landscape;margin:9mm}
    </style></head><body>
      <div class="doc-head">
        ${logo ? `<img class="doc-logo" src="${esc(logo)}" alt="">` : ''}
        <div><p class="doc-title">${esc(t('Timetable — {name}', { name: title }))}</p>
        <p class="doc-period">${esc(periodText)}${multiWeek ? ` · ${esc(t('Typical week'))}` : ''}</p></div>
      </div>
      <div class="grid">
        <div class="head">${esc(t('Time'))}</div>${days.map((d) => `<div class="head">${esc(t(DAY_LABELS[d.dayOfWeek - 1]))}${multiWeek ? '' : `<small>${shortDate(d.date)}</small>`}</div>`).join('')}
        <div class="axis">${hourLabels}</div>${days.map(col).join('')}
      </div>
      ${partial.length ? `<ul class="notes">${partial.map((i) => `<li><b>${esc(i.title)}</b> (${esc(t(dayLabelOf(i.date)))} ${fmtMin(i.start)}–${fmtMin(i.end)}) — ${esc(i.note ?? '')}</li>`).join('')}</ul>` : ''}
    </body></html>`;
    const w = window.open('', '_blank', 'width=1100,height=750');
    if (!w) { setError(t('The browser blocked the print window. Allow pop-ups for this site and try again.')); return; }
    w.document.write(html);
    w.document.close();
    w.focus();
    // Print once the logo has loaded (or after 2.5 s): printing a half-loaded image drops it.
    const imgs = Array.from(w.document.images);
    const loaded = Promise.all(imgs.map((img) => (img.complete ? Promise.resolve() : new Promise<void>((done) => { img.onload = () => done(); img.onerror = () => done(); }))));
    void Promise.race([loaded, new Promise((done) => setTimeout(done, 2500))]).then(() => setTimeout(() => w.print(), 200));
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{moduleTitle}</h1>
          <p className="text-sm text-surface-500">{learner ? t('Your weekly schedule.') : t('Pick a class to see its week. Sessions and exams are shown together.')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn-secondary" onClick={printWeek} disabled={!week}>
            <Printer size={15} /> {t('Print')}
          </button>
          {mayEdit && (
            <Link to="/dashboard/planning" className="btn-secondary">
              <Pencil size={15} /> {t('Edit sessions in Planning')}
            </Link>
          )}
        </div>
      </div>

      {/* ----------------------------------------------------------- toolbar */}
      <div className="card p-4">
        <div className="flex flex-wrap items-end gap-4">
          {!learner && (
            <div className="w-full sm:w-80">
              <EntityPicker label={t('Class')} options={classOptions} value={classeId} onChange={chooseClass} placeholder={mustPickClass ? t('Choose a class…') : t('All classes')} emptyText={t('No class')} />
            </div>
          )}
          <PeriodPicker start={periodStart} end={periodEnd} weekend={weekend} today={today} onChange={(a, b) => setPeriod([a, b])} />
          <label className="flex items-center gap-1.5 pb-2 text-sm text-surface-600 dark:text-surface-400">
            <input
              type="checkbox"
              checked={weekend}
              onChange={(e) => {
                const on = e.target.checked;
                setWeekend(on);
                // A period that is exactly one working week follows the toggle.
                const [a, b] = weekPeriod(periodStart, !on);
                if (periodStart === a && periodEnd === b) setPeriod(weekPeriod(periodStart, on));
              }}
            />
            {t('Show weekend')}
          </label>
          <div className="ml-auto flex items-center gap-3 pb-1">
            {week && (
              <span className="text-sm text-surface-500">
                {loading && <Loader2 size={13} className="mr-1 inline animate-spin" />}
                {plural(sessionCount, { one: '{count} session', other: '{count} sessions' })}
                {examCount > 0 && <> · {plural(examCount, { one: '{count} exam', other: '{count} exams' })}</>}
              </span>
            )}
            <div className="inline-flex rounded-lg border border-surface-200 p-0.5 dark:border-surface-700" role="group" aria-label={t('Layout')}>
              {(['grid', 'agenda'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => chooseView(v)}
                  aria-pressed={view === v}
                  title={v === 'grid' ? t('Time grid') : t('List by day')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                    view === v ? 'bg-brand-600 text-white' : 'text-surface-600 hover:bg-surface-100 dark:text-surface-300 dark:hover:bg-surface-800'
                  }`}
                >
                  {v === 'grid' ? <LayoutGrid size={14} /> : <List size={14} />}
                  <span className="hidden sm:inline">{v === 'grid' ? t('Grid') : t('List')}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}

      {!academicYearId ? (
        <div className="card flex flex-col items-center gap-2 py-16 text-center">
          <CalendarClock size={26} className="text-surface-400" />
          <p className="text-sm text-surface-500">{t('Select an academic year in the header to see the timetable.')}</p>
        </div>
      ) : mustPickClass && !classeId ? (
        <div className="card flex flex-col items-center gap-3 py-14 text-center">
          <span className="grid h-12 w-12 place-items-center rounded-full bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-300">
            <CalendarClock size={24} />
          </span>
          <div>
            <p className="font-semibold">{t('Choose a class')}</p>
            <p className="mt-1 text-sm text-surface-500">{t('Select the class whose timetable you want to see.')}</p>
          </div>
          <div className="w-full max-w-md text-left">
            <EntityPicker label={t('Class')} options={classOptions} value={classeId} onChange={chooseClass} placeholder={t('Choose a class…')} emptyText={t('No class')} autoFocus />
          </div>
        </div>
      ) : loading && !week ? (
        <div className="flex items-center justify-center gap-2 py-16 text-surface-500">
          <Loader2 size={18} className="animate-spin" /> {t('Loading…')}
        </div>
      ) : week ? (
        <div className={'space-y-3 transition-opacity ' + (loading ? 'opacity-60' : '')}>
          {/* Class and period (feedback #482) — on screen as on the printout. */}
          <div className="px-1">
            <p className="text-base font-semibold">{className ? t('Timetable — {name}', { name: className }) : t('Timetable')}</p>
            <p className="text-sm text-surface-600 dark:text-surface-400">
              {periodText}{multiWeek ? ` · ${t('Typical week')}` : ''}
            </p>
          </div>
          {allItems.length === 0 && !days.some((d) => d.holiday) && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-surface-300 px-4 py-3 text-sm text-surface-600 dark:border-surface-700 dark:text-surface-400">
              <span className="flex items-center gap-2">
                <CalendarClock size={16} className="text-surface-400" />
                {className ? t('No session or exam in this period for {name}.', { name: className }) : t('No session or exam in this period.')}
              </span>
              {mayEdit && <Link to="/dashboard/planning" className="font-semibold text-brand-600 hover:underline">{t('Plan sessions')}</Link>}
            </div>
          )}

          {view === 'grid' && tooDense ? (
            <div className="card flex flex-col items-center gap-2 py-14 text-center">
              <LayoutGrid size={26} className="text-surface-400" />
              <p className="text-sm font-semibold">{t('Pick a class to see the grid')}</p>
              <p className="max-w-md text-sm text-surface-500">{t('Too many sessions this week to draw every class side by side. Pick a class above, or switch to the list.')}</p>
              <button type="button" className="btn-secondary mt-1" onClick={() => chooseView('agenda')}>
                <List size={15} /> {t('Show the list')}
              </button>
            </div>
          ) : view === 'grid' ? (
            <div className="card overflow-x-auto p-0">
              <div className="min-w-[46rem]">
                {/* day headers */}
                <div className="grid border-b border-surface-200 bg-surface-200/70 dark:border-surface-800 dark:bg-surface-800" style={{ gridTemplateColumns: `3.5rem repeat(${days.length}, minmax(0, 1fr))` }}>
                  <div />
                  {days.map((d) => (
                    <div key={d.date} className={'border-l border-surface-300/70 px-2 py-2 text-center dark:border-surface-700 ' + (isTodayDay(d.date) ? 'bg-brand-100 dark:bg-brand-500/20' : '')}>
                      <p className={'text-sm font-semibold ' + (isTodayDay(d.date) ? 'text-brand-700 dark:text-brand-300' : 'text-surface-800 dark:text-surface-100')}>{t(DAY_LABELS[d.dayOfWeek - 1])}</p>
                      {!multiWeek && <p className="text-xs text-surface-500">{shortDate(d.date)}</p>}
                    </div>
                  ))}
                </div>
                {/* body */}
                <div className="grid" style={{ gridTemplateColumns: `3.5rem repeat(${days.length}, minmax(0, 1fr))`, height: gridHeight }}>
                  <div className="relative">
                    {hours.map((h) => (
                      <span key={h} className="absolute right-1.5 -translate-y-1/2 text-[11px] text-surface-400" style={{ top: yOf(h) }}>
                        {h === gridStart ? '' : fmtMin(h)}
                      </span>
                    ))}
                  </div>
                  {days.map((d) => {
                    const placed = placedByDate.get(d.date) ?? [];
                    const isToday = isTodayDay(d.date);
                    return (
                      <div key={d.date} className={'relative border-l border-surface-200 dark:border-surface-800 ' + (isToday ? 'bg-brand-50/40 dark:bg-brand-500/5' : '')}>
                        {hours.map((h) => (
                          <div key={h} className="absolute inset-x-0 border-t border-surface-100 dark:border-surface-800/70" style={{ top: yOf(h) }} />
                        ))}
                        {d.holiday && (
                          <div className="absolute inset-1 flex flex-col items-center justify-center rounded-lg border border-dashed border-amber-300 bg-amber-50/80 p-3 text-center text-xs dark:border-amber-500/40 dark:bg-amber-500/10">
                            <PartyPopper size={18} className="mb-1 text-amber-600 dark:text-amber-400" />
                            <p className="font-medium text-amber-800 dark:text-amber-200">{d.holiday.title}</p>
                            <p className="mt-0.5 text-amber-700 dark:text-amber-300">{t('No lessons')}</p>
                          </div>
                        )}
                        {placed.map((it) => {
                          const style = styleOf(it);
                          const width = 100 / it.lanes;
                          const tall = it.end - it.start >= 75;
                          return (
                            <button
                              key={it.key}
                              type="button"
                              onClick={() => setDetail(it)}
                              title={`${fmtMin(it.start)}–${fmtMin(it.end)} ${it.title}${it.teacher ? ` · ${it.teacher}` : ''}${it.room ? ` · ${it.room}` : ''}${it.note ? `\n${it.note}` : ''}`}
                              className={`absolute overflow-hidden rounded-md border px-1.5 py-1 text-left text-[11px] leading-tight shadow-sm transition hover:z-10 hover:shadow-md focus:z-10 focus:outline-none focus:ring-2 focus:ring-brand-500 ${style.block}`}
                              style={{
                                top: yOf(it.start) + 1,
                                height: Math.max(22, yOf(it.end) - yOf(it.start) - 2),
                                left: `calc(${it.lane * width}% + 3px)`,
                                width: `calc(${width}% - 6px)`,
                              }}
                            >
                              <p className="flex items-center gap-1 truncate font-semibold">
                                {it.kind === 'exam' && <ClipboardCheck size={11} className="shrink-0" />}
                                <span className={it.cancelled ? 'line-through' : ''}>{it.title}</span>
                              </p>
                              <p className="truncate opacity-80">
                                {fmtMin(it.start)}–{fmtMin(it.end)}
                                {it.kind === 'exam' ? ` · ${t('Exam')}` : ''}
                                {it.cancelled ? ` · ${t('Cancelled')}` : ''}
                              </p>
                              {tall && (it.teacher || it.room) && (
                                <p className="truncate opacity-80">{[it.teacher, it.room].filter(Boolean).join(' · ')}</p>
                              )}
                              {tall && !className && it.klass && <p className="truncate opacity-80">{it.klass}</p>}
                              {it.note && <p className="truncate font-semibold">{t('Limited period')}</p>}
                            </button>
                          );
                        })}
                        {isToday && nowMin >= gridStart && nowMin <= gridEnd && (
                          <div className="pointer-events-none absolute inset-x-0 z-20 border-t-2 border-red-500" style={{ top: yOf(nowMin) }}>
                            <span className="absolute -left-1 -top-[5px] h-2 w-2 rounded-full bg-red-500" />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {days.map((d) => {
                const list = [...(itemsByDate.get(d.date) ?? [])].sort((a, b) => a.start - b.start);
                const isToday = isTodayDay(d.date);
                return (
                  <div key={d.date} className={'card-tight overflow-hidden p-0 ' + (isToday ? 'ring-1 ring-brand-500' : '')}>
                    <div className={'flex items-baseline gap-2 border-b border-surface-200 px-4 py-2 dark:border-surface-800 ' + (isToday ? 'bg-brand-50 dark:bg-brand-500/10' : '')}>
                      <span className={'text-sm font-semibold ' + (isToday ? 'text-brand-700 dark:text-brand-300' : '')}>{t(DAY_LABELS[d.dayOfWeek - 1])}</span>
                      {!multiWeek && <span className="text-xs text-surface-500">{longDate(d.date)}</span>}
                      {isToday && <span className="ml-auto rounded bg-brand-600 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-white">{t('Today')}</span>}
                    </div>
                    {d.holiday ? (
                      <p className="flex items-center gap-2 px-4 py-3 text-sm text-amber-800 dark:text-amber-200">
                        <PartyPopper size={15} /> {d.holiday.title} — {t('No lessons')}
                      </p>
                    ) : list.length === 0 ? (
                      <p className="px-4 py-3 text-sm text-surface-400">{t('Nothing scheduled.')}</p>
                    ) : (
                      <ul className="divide-y divide-surface-100 dark:divide-surface-800">
                        {list.map((it) => {
                          const style = styleOf(it);
                          return (
                            <li key={it.key}>
                              <button type="button" onClick={() => setDetail(it)} className="flex w-full items-stretch gap-3 px-4 py-2 text-left hover:bg-surface-50 dark:hover:bg-surface-800/60">
                                <span className={`w-1 shrink-0 rounded-full ${style.dot}`} />
                                <span className="w-24 shrink-0 pt-0.5 text-sm font-semibold tabular-nums">{fmtMin(it.start)}–{fmtMin(it.end)}</span>
                                <span className="min-w-0 flex-1">
                                  <span className={'flex items-center gap-1.5 text-sm font-medium ' + (it.cancelled ? 'text-surface-500 line-through' : '')}>
                                    {it.title}
                                    {it.kind === 'exam' && <span className="rounded bg-amber-200 px-1 py-0.5 text-[10px] font-semibold uppercase text-amber-900 dark:bg-amber-500/30 dark:text-amber-100">{t('Exam')}</span>}
                                    {it.cancelled && <span className="rounded bg-surface-200 px-1 py-0.5 text-[10px] font-semibold uppercase text-surface-700 dark:bg-surface-700 dark:text-surface-300">{t('Cancelled')}</span>}
                                    {it.note && <span className="rounded bg-amber-200 px-1 py-0.5 text-[10px] font-semibold uppercase text-amber-900 dark:bg-amber-500/30 dark:text-amber-100" title={it.note}>{t('Limited period')}</span>}
                                  </span>
                                  <span className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-surface-500">
                                    {it.teacher && <span className="inline-flex items-center gap-1"><User size={11} />{it.teacher}</span>}
                                    {it.room && <span className="inline-flex items-center gap-1"><DoorOpen size={11} />{it.room}</span>}
                                    {!className && it.klass && <span className="inline-flex items-center gap-1"><GraduationCap size={11} />{it.klass}</span>}
                                  </span>
                                </span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {(legend.length > 0 || examCount > 0 || allItems.some((i) => i.note)) && !(view === 'grid' && tooDense) && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-1 text-xs text-surface-600 dark:text-surface-400">
              {legend.slice(0, LEGEND_MAX).map((l) => (
                <span key={l.title} className="inline-flex items-center gap-1.5"><span className={`h-2.5 w-2.5 rounded-sm ${l.dot}`} />{l.title}</span>
              ))}
              {legend.length > LEGEND_MAX && <span className="text-surface-400">+{legend.length - LEGEND_MAX}</span>}
              {examCount > 0 && <span className="inline-flex items-center gap-1.5"><span className={`h-2.5 w-2.5 rounded-sm ${EXAM_STYLE.dot}`} />{t('Exam')}</span>}
              {allItems.some((i) => i.note) && <span className="inline-flex items-center gap-1.5"><span className={`h-2.5 w-2.5 rounded-sm ${PARTIAL_STYLE.dot}`} />{t('Only part of the period — hover for the dates')}</span>}
              {allItems.some((i) => i.cancelled) && <span className="inline-flex items-center gap-1.5"><span className={`h-2.5 w-2.5 rounded-sm ${CANCELLED_STYLE.dot}`} />{t('Cancelled')}</span>}
            </div>
          )}
        </div>
      ) : null}

      {detail && <DetailModal item={detail} onClose={() => setDetail(null)} />}
    </div>
  );
}

/** Everything about one session or exam — the grid blocks only have room for a line or two. */
function DetailModal({ item, onClose }: { item: CalItem; onClose: () => void }) {
  const { t } = useI18n();
  const s = item.occurrence?.seance;
  const e = item.exam;
  const rows: Array<[string, string | null | undefined]> = [
    [item.typical ? t('Day') : t('Date'), item.typical ? t(dayLabelOf(item.date)) : `${t(dayLabelOf(item.date))} ${longDate(item.date)}`],
    [t('Time'), `${fmtMin(item.start)} – ${fmtMin(item.end)}`],
    [t('Teacher'), item.teacher],
    [t('Class'), item.klass],
    [t('Room'), item.room],
  ];
  if (s) {
    if (s.weekParity !== 'all') rows.push([t('Weeks'), t(PARITY_LABELS[s.weekParity])]);
    if (item.note) rows.push([t('Period'), item.note]);
    if (s.validFrom || s.validTo) rows.push([t('Valid'), `${s.validFrom ? longDate(s.validFrom) : '…'} → ${s.validTo ? longDate(s.validTo) : '…'}`]);
    if (s.notes && !s.notes.startsWith('[DEMO]')) rows.push([t('Notes'), s.notes]);
    if (item.occurrence?.cancelled) rows.push([t('Cancelled'), item.occurrence.cancelReason || t('This date is cancelled.')]);
  }
  if (e) {
    if (e.name && e.name !== item.title) rows.push([t('Exam'), e.name]);
    if (e.session) rows.push([t('Exam session'), EXAM_SESSION_LABELS[e.session] ? t(EXAM_SESSION_LABELS[e.session]) : e.session]);
    if (e.semester) rows.push([t('Semester'), e.semester]);
    if (e.coefficient) rows.push([t('Coefficient'), String(e.coefficient)]);
    if (e.invigilatorNames?.length) rows.push([t('Invigilators'), e.invigilatorNames.join(', ')]);
    if (e.status) rows.push([t('Status'), EXAM_STATUS_LABELS[e.status] ? t(EXAM_STATUS_LABELS[e.status]) : e.status]);
    if (e.description) rows.push([t('Description'), e.description]);
  }
  return (
    <Modal
      onClose={onClose}
      title={
        <span className="flex items-center gap-2">
          {item.kind === 'exam' ? <ClipboardCheck size={18} className="text-amber-600" /> : <Clock size={18} className="text-brand-600" />}
          {item.title}
        </span>
      }
      description={item.kind === 'exam' ? t('Exam') : t('Session')}
      footer={
        <button type="button" className="btn-secondary" onClick={onClose}>
          <XCircle size={15} /> {t('Close')}
        </button>
      }
    >
      <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-2 text-sm">
        {rows.filter(([, v]) => v).map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-surface-500">{k}</dt>
            <dd className="text-surface-900 dark:text-surface-100">{v}</dd>
          </div>
        ))}
      </dl>
    </Modal>
  );
}
