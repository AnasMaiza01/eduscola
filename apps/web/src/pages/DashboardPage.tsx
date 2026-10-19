import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { modalHost } from '../components/ui/Modal';
import { useNavigate } from 'react-router-dom';
import {
  Users, BookOpen, CalendarDays, Mail, ClipboardList, CalendarClock,
  BookMarked, FileSignature, Wallet, CalendarRange, ChevronLeft, ChevronRight,
  GraduationCap, CalendarCheck, Heart, FileSpreadsheet, Briefcase,
  TrendingUp, Globe2, Send, X, Loader2, CheckCircle2, Clock, CalendarOff,
  CreditCard, Banknote, UserPlus, BarChart3, Download, Award,
} from 'lucide-react';
import { ResponsiveContainer, PieChart, Pie, Cell, Tooltip, BarChart, Bar, XAxis, YAxis, CartesianGrid } from 'recharts';
import {
  apiAuthMe, apiUnreadCount, AuthMeResponse,
  apiGetClassStudents, apiStudentClasses, apiStudentGrades, apiStudentAttendance,
  apiStudentSchedule, apiInbox, Grade, AttendanceSession, Message,
  apiParentPortalChildren, weightedAverage,
  apiTeacherDashboard, apiParentDashboard,
  apiMyInternships,
  apiGetDashboardStats, apiGetDashboardUpcomingEvents, DashboardStats, DashboardUpcomingEvent,
  apiListExams, apiListClasses, apiSendConvocation, Exam, ClassItem, ConvocationTarget, SendConvocationResult,
  apiPaymentSummary, apiExpenseSummary, apiCashBalance, apiListStudents, apiInternshipStats,
  apiGetAnalytics, apiExportAnalyticsCsv, Analytics,
} from '../api';
import { useAuth } from '../auth';
import { useSubscription } from '../subscription';
import { useAcademicYear } from '../academic-year';
import { useI18n } from '../i18n';
import { useToast } from '../toast';
import { Skeleton } from '../components/Skeleton';
import { money } from '../utils/format';
import { ChartCard, ChartPlaceholder } from '../components/ui/ChartCard';

/** BCP-47 locale for date/time formatting, following the app language. */
const localeFor = (lang: string) => (lang === 'fr' ? 'fr-FR' : 'en-US');

/** Amounts are tracked in Tunisian dinar (matches PaymentsPage/TeacherPaymentsPage). */

/**
 * The dashboard: an at-a-glance home. A greeting + live clock, quick-stat tiles
 * (students / teachers / classes / unread messages), a mini month calendar, and
 * quick-action shortcuts to the most-used pages. All data comes from sources
 * available on every subscription tier (the subscription usage snapshot + the
 * unread-messages count), so it works for Starter tenants too.
 */

function greetingKey(hour: number): string {
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

/** Live greeting + clock — updates every second, purely client-side. */
function GreetingClock({ name, school }: { name: string | null; school: string | undefined }) {
  const { t, lang } = useI18n();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  const locale = localeFor(lang);
  const time = now.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const date = now.toLocaleDateString(locale, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  return (
    <div className="card flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">
          {t(greetingKey(now.getHours()))}{name ? `, ${name}` : ''} 👋
        </h1>
        <p className="mt-1 text-sm text-surface-500">
          {t('You are signed in to')} <span className="font-medium text-surface-700 dark:text-surface-300">{school ?? '—'}</span>.
        </p>
      </div>
      <div className="text-left sm:text-right">
        <p className="font-mono text-3xl font-bold tabular-nums tracking-tight text-brand-700 dark:text-brand-300">{time}</p>
        <p className="text-xs text-surface-500">{date}</p>
      </div>
    </div>
  );
}

function StatTile({ icon, label, value, tone, onClick, loading }: { icon: React.ReactNode; label: string; value: string | number; tone: string; onClick?: () => void; loading?: boolean }) {
  return (
    <button
      onClick={onClick}
      disabled={!onClick}
      className="card flex min-w-[11rem] flex-none items-center gap-4 text-left transition enabled:hover:-translate-y-0.5 enabled:hover:border-brand-300 enabled:hover:shadow-sm disabled:cursor-default dark:enabled:hover:border-brand-500/40"
    >
      <div className={`grid h-11 w-11 shrink-0 place-items-center rounded-lg ${tone}`}>{icon}</div>
      <div className="min-w-0">
        <p className="truncate text-sm text-surface-500">{label}</p>
        {loading ? <Skeleton className="mt-1 h-7 w-12" /> : <p className="text-2xl font-bold tabular-nums">{value}</p>}
      </div>
    </button>
  );
}

/** Read-only month grid with today highlighted; navigable, with a link to the full calendar. */
function MiniCalendar() {
  const navigate = useNavigate();
  const { t, lang } = useI18n();
  const today = useMemo(() => new Date(), []);
  const [view, setView] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1));

  const year = view.getFullYear();
  const month = view.getMonth();
  const monthLabel = view.toLocaleDateString(localeFor(lang), { month: 'long', year: 'numeric' });
  const weekdays = lang === 'fr' ? ['Lu', 'Ma', 'Me', 'Je', 'Ve', 'Sa', 'Di'] : ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
  // Monday-first weekday index of the 1st, and the number of days in the month.
  const firstWeekday = (new Date(year, month, 1).getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: Array<number | null> = [
    ...Array.from({ length: firstWeekday }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];
  const isToday = (d: number) => d === today.getDate() && month === today.getMonth() && year === today.getFullYear();

  return (
    // self-start: hug the content height instead of stretching to the taller
    // left column (Quick actions + Plan usage), which left a big empty gap.
    <div className="card self-start">
      <div className="mb-3 flex items-center justify-between">
        <p className="flex items-center gap-1.5 text-sm font-medium text-surface-700 dark:text-surface-300">
          <CalendarRange size={16} /> {monthLabel}
        </p>
        <div className="flex items-center gap-1">
          <button onClick={() => setView(new Date(year, month - 1, 1))} className="grid h-7 w-7 place-items-center rounded-md text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800" aria-label={t('Previous month')}>
            <ChevronLeft size={15} />
          </button>
          <button onClick={() => setView(new Date(year, month + 1, 1))} className="grid h-7 w-7 place-items-center rounded-md text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800" aria-label={t('Next month')}>
            <ChevronRight size={15} />
          </button>
        </div>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-xs">
        {weekdays.map((d) => (
          <div key={d} className="py-1 font-medium text-surface-400">{d}</div>
        ))}
        {cells.map((d, i) => (
          <div key={i} className="py-0.5">
            {d !== null && (
              <span className={
                'grid h-7 w-7 mx-auto place-items-center rounded-full ' +
                (isToday(d)
                  ? 'bg-brand-600 font-bold text-white'
                  : 'text-surface-600 dark:text-surface-300')
              }>
                {d}
              </span>
            )}
          </div>
        ))}
      </div>
      <button onClick={() => navigate('/dashboard/calendar')} className="mt-3 w-full rounded-lg border border-surface-200 py-1.5 text-xs font-medium text-surface-600 hover:bg-surface-50 dark:border-surface-700 dark:text-surface-300 dark:hover:bg-surface-800">
        {t('View full calendar')}
      </button>
    </div>
  );
}

function UsageWidget() {
  const { t } = useI18n();
  const { user } = useAuth();
  const { subscription, usage } = useSubscription();
  // Plan usage + tier belong to the subscription, which is Admin-owned — a
  // Manager runs the institution but does not manage the plan.
  if (user?.role !== 'Admin') return null;
  if (!subscription || !usage) return null;
  const rows: Array<{ label: string; used: number; max: number | null }> = [
    { label: 'Students', used: usage.studentCount, max: usage.maxStudents },
    { label: 'Teachers', used: usage.teacherCount, max: usage.maxTeachers },
    { label: 'Classes', used: usage.classCount, max: usage.maxClasses },
  ];
  return (
    <div className="card">
      <div className="mb-3 flex items-center justify-between">
        <p className="text-sm font-medium text-surface-700 dark:text-surface-300">{t('Plan usage')}</p>
        <span className="rounded-md bg-brand-50 px-2 py-0.5 text-xs font-semibold capitalize text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">{subscription.tier}</span>
      </div>
      <div className="space-y-3">
        {rows.map((r) => {
          const unlimited = r.max === null;
          const pct = r.max === null || r.max === 0 ? 0 : Math.min(100, Math.round((r.used / r.max) * 100));
          const tone = pct >= 100 ? 'bg-red-500' : pct >= 80 ? 'bg-amber-500' : 'bg-brand-500';
          return (
            <div key={r.label}>
              <div className="mb-1 flex items-baseline justify-between text-sm">
                <span className="text-surface-600 dark:text-surface-300">{t(r.label)}</span>
                <span className="text-surface-500">{r.used}{unlimited ? '' : ` / ${r.max}`}</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-surface-100 dark:bg-surface-800">
                <div className={`h-full rounded-full ${unlimited ? 'bg-emerald-400' : tone}`} style={{ width: unlimited ? '100%' : `${pct}%` }} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Shortcut buttons to the most-used pages; feature-gated links are hidden when locked. */
function QuickActions() {
  const navigate = useNavigate();
  const { t } = useI18n();
  const { hasFeature } = useSubscription();
  const actions: Array<{ label: string; icon: React.ReactNode; to: string; show?: boolean }> = [
    { label: 'Students', icon: <Users size={18} />, to: '/dashboard/students' },
    { label: 'Teachers', icon: <BookOpen size={18} />, to: '/dashboard/pedagogiques?tab=teachers' },
    { label: 'Academics', icon: <BookMarked size={18} />, to: '/dashboard/academics' },
    { label: 'Classes', icon: <CalendarDays size={18} />, to: '/dashboard/scolarite?tab=classes' },
    { label: 'Grades', icon: <ClipboardList size={18} />, to: '/dashboard/grades', show: hasFeature('grades') },
    { label: 'Planning', icon: <CalendarClock size={18} />, to: '/dashboard/planning', show: hasFeature('timetabling') },
    { label: 'Documents', icon: <FileSignature size={18} />, to: '/dashboard/documents' },
    { label: 'Payments', icon: <Wallet size={18} />, to: '/dashboard/payments', show: hasFeature('student-payments') },
    { label: 'Messages', icon: <Mail size={18} />, to: '/dashboard/messages' },
  ].filter((a) => a.show !== false);

  return (
    <div className="card">
      <p className="mb-3 text-sm font-medium text-surface-700 dark:text-surface-300">{t('Quick actions')}</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {actions.map((a) => (
          <button
            key={a.to}
            onClick={() => navigate(a.to)}
            className="flex items-center gap-2 rounded-lg border border-surface-200 px-3 py-2.5 text-sm font-medium text-surface-700 transition hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700 dark:border-surface-700 dark:text-surface-300 dark:hover:border-brand-500/40 dark:hover:bg-brand-500/10 dark:hover:text-brand-300"
          >
            <span className="text-brand-600 dark:text-brand-400">{a.icon}</span>
            <span className="truncate">{t(a.label)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Admin-only widgets: University Calendar, Student Statistics, Exam Convocations
// ---------------------------------------------------------------------------

const UPCOMING_KIND_META: Record<DashboardUpcomingEvent['kind'], { label: string; dot: string; chip: string }> = {
  event: { label: 'Event', dot: 'bg-sky-500', chip: 'bg-sky-50 text-sky-700 dark:bg-sky-500/10 dark:text-sky-300' },
  exam: { label: 'Exam', dot: 'bg-violet-500', chip: 'bg-violet-50 text-violet-700 dark:bg-violet-500/10 dark:text-violet-300' },
  announcement: { label: 'Announcement', dot: 'bg-amber-500', chip: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300' },
};

/** Merged events/exams/announcements list — color-coded by kind, with a link to the full calendar. */
function CalendarWidget({ events, loading }: { events: DashboardUpcomingEvent[] | null; loading: boolean }) {
  const navigate = useNavigate();
  const { t, lang } = useI18n();
  return (
    <div className="card">
      <div className="mb-3 flex items-center justify-between">
        <p className="flex items-center gap-1.5 text-sm font-medium text-surface-700 dark:text-surface-300">
          <CalendarRange size={16} /> {t('University Calendar')}
        </p>
        <button onClick={() => navigate('/dashboard/planning')} className="text-xs font-medium text-brand-600 hover:underline dark:text-brand-300">{t('View all')}</button>
      </div>
      {loading ? (
        <div className="space-y-2.5">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}</div>
      ) : !events || events.length === 0 ? (
        <p className="py-8 text-center text-sm text-surface-400">{t('Nothing upcoming.')}</p>
      ) : (
        <ul className="divide-y divide-surface-100 dark:divide-surface-800">
          {events.map((e) => {
            const meta = UPCOMING_KIND_META[e.kind];
            return (
              <li key={e.id} className="flex items-center gap-3 py-2.5">
                <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${meta.dot}`} title={t(meta.label)} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-surface-700 dark:text-surface-300">{e.title}</p>
                  <p className="truncate text-xs text-surface-400">
                    {new Date(e.date).toLocaleDateString(localeFor(lang), { month: 'short', day: 'numeric' })}
                    {e.time ? ` · ${e.time}` : ''}
                    {e.meta ? ` · ${e.meta}` : ''}
                  </p>
                </div>
                <span className={`shrink-0 rounded-md px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${meta.chip}`}>{t(meta.label)}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

const NATIONALITY_COLORS = ['#4f46e5', '#06b6d4', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#84cc16'];

/** Student nationality breakdown as a pie chart + legend. Empty when the tenant hasn't recorded nationalities. */
function NationalityChart({ data, loading }: { data: Array<{ nationality: string; count: number }> | null; loading: boolean }) {
  const { t } = useI18n();
  const total = data?.reduce((s, d) => s + d.count, 0) ?? 0;
  return (
    <div className="card">
      <p className="mb-3 flex items-center gap-1.5 text-sm font-medium text-surface-700 dark:text-surface-300">
        <Globe2 size={16} /> {t('Student nationality')}
      </p>
      {loading ? (
        <div className="grid h-[200px] place-items-center"><Loader2 size={20} className="animate-spin text-surface-400" /></div>
      ) : !data || total === 0 ? (
        <div className="grid h-[200px] place-items-center text-sm text-surface-400">{t('No data yet')}</div>
      ) : (
        <div className="flex items-center gap-4">
          <ResponsiveContainer width="55%" height={200}>
            <PieChart>
              <Pie data={data} dataKey="count" nameKey="nationality" innerRadius={45} outerRadius={80} paddingAngle={2}>
                {data.map((d, i) => (<Cell key={d.nationality} fill={NATIONALITY_COLORS[i % NATIONALITY_COLORS.length]} />))}
              </Pie>
              <Tooltip />
            </PieChart>
          </ResponsiveContainer>
          <ul className="max-h-[200px] flex-1 space-y-1.5 overflow-y-auto text-sm">
            {data.slice(0, 8).map((d, i) => (
              <li key={d.nationality} className="flex items-center gap-2">
                <span className="h-3 w-3 shrink-0 rounded-sm" style={{ background: NATIONALITY_COLORS[i % NATIONALITY_COLORS.length] }} />
                <span className="truncate font-medium">{d.nationality}</span>
                <span className="ml-auto shrink-0 text-surface-500">{d.count} ({total ? Math.round((d.count / total) * 100) : 0}%)</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/**
 * Y-axis tick for EnrolmentsByProgram, rendered as plain single-line SVG
 * text instead of Recharts' default (which auto-wraps a label across
 * multiple lines to fit the axis `width`) — with only ~34px between rows,
 * long French program names wrapped into 3-4 lines each and overlapped the
 * neighbouring rows. Truncating to one line avoids that; the full name is
 * still available via the bar's tooltip.
 */
function renderProgramTick(props: any) {
  const { x, y, payload } = props;
  const label = String(payload?.value ?? '');
  const truncated = label.length > 15 ? `${label.slice(0, 14)}…` : label;
  return (
    <text x={x} y={y} dy={4} textAnchor="end" fontSize={11} fill="#94a3b8">
      {truncated}
    </text>
  );
}

/** Enrolments per program, as a horizontal bar chart — the top 6 programs by headcount. */
function EnrolmentsByProgram({ data, loading }: { data: Array<{ programId: string; programName: string; count: number }> | null; loading: boolean }) {
  const { t } = useI18n();
  const top = (data ?? []).slice(0, 6);
  return (
    <div className="card">
      <p className="mb-3 flex items-center gap-1.5 text-sm font-medium text-surface-700 dark:text-surface-300">
        <BookMarked size={16} /> {t('Enrolments by program')}
      </p>
      {loading ? (
        <div className="grid h-[180px] place-items-center"><Loader2 size={20} className="animate-spin text-surface-400" /></div>
      ) : top.length === 0 ? (
        <div className="grid h-[180px] place-items-center text-sm text-surface-400">{t('No data yet')}</div>
      ) : (
        <ResponsiveContainer width="100%" height={Math.max(140, top.length * 34)}>
          <BarChart data={top} layout="vertical" margin={{ top: 4, right: 16, left: 8, bottom: 4 }}>
            <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} stroke="#94a3b8" />
            <YAxis type="category" dataKey="programName" width={110} tick={renderProgramTick} stroke="#94a3b8" />
            <Tooltip />
            <Bar dataKey="count" fill="#4f46e5" radius={[0, 4, 4, 0]} />
          </BarChart>
        </ResponsiveContainer>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Analyses — the three charts that came over from the retired Analytics page.
// Enterprise-only (`ai`), so the CALLER renders this only behind
// hasFeature('ai'): mounting it is what fires GET /analytics, and on any other
// tier that request would 403 on every dashboard load.
// ---------------------------------------------------------------------------

const GRADE_COLORS: Record<string, string> = { A: '#10b981', B: '#84cc16', C: '#f59e0b', D: '#f97316', F: '#ef4444' };

/** '2025-08' → 'août 25' / 'Aug 25', in the UI language. */
function monthTick(month: string, lang: string): string {
  const [y, m] = month.split('-').map(Number);
  if (!y || !m) return month;
  return new Date(y, m - 1, 1).toLocaleDateString(localeFor(lang), { month: 'short', year: '2-digit' });
}


function AnalyticsSection() {
  const { t, lang } = useI18n();
  const toast = useToast();
  const { academicYearId, selected, loaded } = useAcademicYear();
  const [data, setData] = useState<Analytics | null>(null);
  const [failed, setFailed] = useState(false);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    // Wait for the year list: fetching before it loads would compute the whole
    // report twice (once for "active year", once for the selected one).
    if (!loaded) return;
    let cancelled = false;
    setData(null);
    setFailed(false);
    // `cancelled` keeps a slow response for the previous year from overwriting the new one.
    apiGetAnalytics(academicYearId)
      .then((d) => { if (!cancelled) setData(d); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [academicYearId, loaded]);

  async function exportCsv() {
    setExporting(true);
    try {
      await apiExportAnalyticsCsv(academicYearId);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setExporting(false);
    }
  }

  const loading = !data && !failed;
  const pie = data ? (Object.keys(data.grades.distribution) as Array<keyof Analytics['grades']['distribution']>).map((k) => ({ name: k, value: data.grades.distribution[k] })) : [];
  const totalGrades = pie.reduce((s, p) => s + p.value, 0);
  const byClass = data ? data.attendance.byClass.slice(0, 8) : [];
  const newStudents = data?.trends.studentsOverTime ?? [];

  return (
    <section className="space-y-3" aria-labelledby="dashboard-analyses">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* Same key as the sidebar group ("Insights" → "Analyses" in French), so one term names both. */}
        <h2 id="dashboard-analyses" className="flex items-center gap-1.5 text-sm font-semibold text-surface-700 dark:text-surface-300">
          <BarChart3 size={16} /> {t('Insights')}{selected ? ` · ${selected.name}` : ''}
        </h2>
        <button className="btn-secondary px-3 py-1.5 text-xs" onClick={exportCsv} disabled={exporting || !data}>
          {exporting ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />} {t('Export CSV')}
        </button>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <ChartCard
          icon={<Award size={16} />}
          title={`${t('Grade distribution')}${data && data.grades.averageGrade ? ` · ${t('avg')} ${data.grades.averageGrade}` : ''}`}
        >
          {!data || totalGrades === 0 ? <ChartPlaceholder loading={loading} /> : (
            <div className="flex items-center gap-3">
              <ResponsiveContainer width="55%" height={200}>
                <PieChart>
                  <Pie data={pie} dataKey="value" nameKey="name" innerRadius={42} outerRadius={75} paddingAngle={2}>
                    {pie.map((p) => (<Cell key={p.name} fill={GRADE_COLORS[p.name]} />))}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
              <ul className="flex-1 space-y-1.5 text-sm">
                {pie.map((p) => (
                  <li key={p.name} className="flex items-center gap-2">
                    <span className="h-3 w-3 shrink-0 rounded-sm" style={{ background: GRADE_COLORS[p.name] }} />
                    <span className="font-medium">{p.name}</span>
                    <span className="ml-auto whitespace-nowrap text-surface-500">{p.value} ({Math.round((p.value / totalGrades) * 100)}%)</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </ChartCard>

        <ChartCard
          icon={<CalendarCheck size={16} />}
          title={`${t('Attendance')}${data && byClass.length ? ` · ${Math.round(data.attendance.overallRate * 100)}% ${t('overall')}` : ''}`}
        >
          {!data || byClass.length === 0 ? <ChartPlaceholder loading={loading} /> : (
            <div className="space-y-2.5 py-1">
              {byClass.map((c) => (
                <div key={c.className}>
                  <div className="mb-1 flex items-baseline justify-between gap-2 text-sm">
                    <span className="truncate text-surface-600 dark:text-surface-300" title={c.className}>{c.className}</span>
                    <span className="shrink-0 text-surface-500">{Math.round(c.rate * 100)}%</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-surface-100 dark:bg-surface-800">
                    <div className={`h-full rounded-full ${c.rate >= 0.85 ? 'bg-emerald-500' : c.rate >= 0.6 ? 'bg-amber-500' : 'bg-red-500'}`} style={{ width: `${Math.round(c.rate * 100)}%` }} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </ChartCard>

        <ChartCard icon={<UserPlus size={16} />} title={t('New students over time')} className="md:col-span-2 xl:col-span-1">
          {!data || newStudents.length === 0 ? <ChartPlaceholder loading={loading} /> : (
            <ResponsiveContainer width="100%" height={200}>
              <BarChart data={newStudents} margin={{ top: 6, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" strokeOpacity={0.4} />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} stroke="#94a3b8" tickFormatter={(m: string) => monthTick(m, lang)} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} stroke="#94a3b8" />
                <Tooltip labelFormatter={(m) => monthTick(String(m), lang)} />
                <Bar dataKey="count" fill="#06b6d4" radius={[4, 4, 0, 0]} name={t('Students')} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </ChartCard>
      </div>
    </section>
  );
}

const CONVOCATION_TARGET_LABELS: Record<ConvocationTarget, string> = {
  'all-students': 'All students',
  class: 'A specific class',
  'all-teachers': 'All teachers',
  'all-staff': 'Administrative staff',
};

/** Confirm-then-send dialog: pick a target group, edit the pre-filled subject/message, confirm, send. */
function SendConvocationsModal({ exam, academicYearId, onClose }: { exam: Exam; academicYearId?: string; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [target, setTarget] = useState<ConvocationTarget>('class');
  const [classId, setClassId] = useState(exam.classId);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [subject, setSubject] = useState(`Exam convocation — ${exam.name}`);
  const [message, setMessage] = useState(
    [`Exam: ${exam.name}`, `Date: ${exam.date}`, `Time: ${exam.startTime}–${exam.endTime}`, exam.className ? `Class: ${exam.className}` : null, exam.room ? `Room: ${exam.room}` : null]
      .filter((line): line is string => Boolean(line))
      .join('\n'),
  );
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<SendConvocationResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { apiListClasses(academicYearId).then(setClasses).catch(() => undefined); }, [academicYearId]);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  async function send() {
    setSending(true);
    setError(null);
    try {
      const res = await apiSendConvocation({ examId: exam.id, target, classId: target === 'class' ? classId : undefined, subject, message });
      setResult(res);
      toast(t('Convocations sent'), 'success');
    } catch (e) {
      setError((e as Error).message);
      setConfirming(false);
    } finally {
      setSending(false);
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-[60] grid place-items-center overflow-auto bg-black/60 p-4 backdrop-blur-sm" onMouseDown={onClose}>
      <div
        className="w-full max-w-lg overflow-hidden rounded-2xl border border-surface-200 bg-white shadow-elevated dark:border-surface-700 dark:bg-surface-900"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-surface-200 px-4 py-3 dark:border-surface-700">
          <div className="flex items-center gap-2 font-semibold"><Send size={18} /> {t('Send exam convocation')}</div>
          <button onClick={onClose} className="text-surface-400 hover:text-surface-600" aria-label="Close"><X size={18} /></button>
        </div>

        {result ? (
          <div className="flex flex-col items-center gap-3 p-8 text-center">
            <CheckCircle2 size={40} className="text-emerald-500" />
            <p className="text-sm text-surface-600 dark:text-surface-300">
              {t('Sent to')} {result.sent} / {result.recipientCount} {t('recipients')}.{result.failed > 0 ? ` ${result.failed} ${t('failed')}.` : ''}
            </p>
            <button onClick={onClose} className="btn-primary mt-2 justify-center px-6">{t('Done')}</button>
          </div>
        ) : (
          <div className="max-h-[75vh] space-y-4 overflow-y-auto p-4">
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Send to')}</label>
              <select className="field w-full" value={target} onChange={(e) => setTarget(e.target.value as ConvocationTarget)} disabled={confirming}>
                {(Object.keys(CONVOCATION_TARGET_LABELS) as ConvocationTarget[]).map((k) => (<option key={k} value={k}>{t(CONVOCATION_TARGET_LABELS[k])}</option>))}
              </select>
            </div>
            {target === 'class' && (
              <div>
                <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Class')}</label>
                <select className="field w-full" value={classId} onChange={(e) => setClassId(e.target.value)} disabled={confirming}>
                  <option value="">{t('Select a class')}</option>
                  {classes.map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
                </select>
              </div>
            )}
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Subject')}</label>
              <input className="field w-full" value={subject} onChange={(e) => setSubject(e.target.value)} disabled={confirming} />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Message')}</label>
              <textarea className="field w-full" rows={5} value={message} onChange={(e) => setMessage(e.target.value)} disabled={confirming} />
            </div>
            {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
            {confirming ? (
              <div className="rounded-lg bg-amber-50 px-3 py-2.5 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
                {t('This will email')} <strong>{t(CONVOCATION_TARGET_LABELS[target])}</strong>. {t('Continue?')}
                <div className="mt-3 flex justify-end gap-2">
                  <button className="rounded-lg px-3 py-1.5 text-sm font-medium text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={() => setConfirming(false)} disabled={sending}>{t('Cancel')}</button>
                  <button className="btn-primary" onClick={send} disabled={sending}>
                    {sending ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Send size={16} className="mr-1.5" />} {t('Yes, send')}
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex justify-end gap-2 pt-2">
                <button className="rounded-lg px-4 py-2.5 text-sm font-semibold text-surface-600 hover:bg-surface-100 dark:hover:bg-surface-800" onClick={onClose}>{t('Cancel')}</button>
                <button className="btn-primary" onClick={() => setConfirming(true)} disabled={target === 'class' && !classId}>
                  <Send size={16} className="mr-1.5" /> {t('Review & send')}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>,
    modalHost(),
  );
}

/** Upcoming exams with a one-click "Convoke" action per row, targeting students/class/teachers/staff. */
function ExamConvocations() {
  const { academicYearId } = useAcademicYear();
  const navigate = useNavigate();
  const { t } = useI18n();
  const [exams, setExams] = useState<Exam[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState<Exam | null>(null);

  useEffect(() => {
    let alive = true;
    setExams(null);
    const today = new Date().toISOString().slice(0, 10);
    apiListExams({ from: today }, academicYearId)
      .then((rows) => {
        if (!alive) return;
        setExams([...rows].sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime)).slice(0, 8));
        setError(null);
      })
      .catch((e) => { if (alive) { setExams([]); setError((e as Error).message); } });
    return () => { alive = false; };
  }, [academicYearId]);

  // Nothing to convoke right now — an ever-present card reading "No upcoming
  // exams" is dead weight on a dashboard whose whole point is at-a-glance
  // signal (feedback #417, iteam_university: "this section... should be
  // removed"). Unlike the calendar/nationality widgets, this one is legitimately
  // EMPTY MOST OF THE TIME by nature (exam periods are short and infrequent),
  // so collapsing it — rather than a permanent placeholder — is the fix, not a
  // redesign: the table still renders exactly as before the moment there IS an
  // upcoming exam. Stays visible on load (skeleton) and on a fetch error, so a
  // real failure is never silently swallowed as "nothing to show".
  if (exams !== null && exams.length === 0 && !error) return null;

  return (
    <div className="card">
      <div className="mb-3 flex items-center justify-between">
        <p className="flex items-center gap-1.5 text-sm font-medium text-surface-700 dark:text-surface-300">
          <FileSpreadsheet size={16} /> {t('Exam Convocations')}
        </p>
        <button onClick={() => navigate('/dashboard/pedagogiques?tab=exams')} className="text-xs font-medium text-brand-600 hover:underline dark:text-brand-300">{t('View all exams')}</button>
      </div>
      {error && <p className="mb-2 text-sm text-red-600 dark:text-red-400">{error}</p>}
      {exams === null ? (
        <div className="space-y-2">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-11 w-full" />)}</div>
      ) : exams.length === 0 ? (
        <p className="py-8 text-center text-sm text-surface-400">{t('No upcoming exams.')}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-surface-200 text-left text-surface-500 dark:border-surface-800">
                <th className="px-3 py-2 font-medium">{t('Exam')}</th>
                <th className="px-3 py-2 font-medium">{t('Date')}</th>
                <th className="px-3 py-2 font-medium">{t('Time')}</th>
                <th className="px-3 py-2 font-medium">{t('Room')}</th>
                <th className="px-3 py-2 font-medium">{t('Class')}</th>
                <th className="px-3 py-2 font-medium text-right">{t('Actions')}</th>
              </tr>
            </thead>
            <tbody>
              {exams.map((e) => (
                <tr key={e.id} className="border-b border-surface-100 last:border-0 dark:border-surface-800/60">
                  <td className="px-3 py-2 font-medium">{e.name}</td>
                  <td className="px-3 py-2 text-surface-600 dark:text-surface-300">{new Date(e.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</td>
                  <td className="px-3 py-2 text-surface-600 dark:text-surface-300">{e.startTime}–{e.endTime}</td>
                  <td className="px-3 py-2 text-surface-600 dark:text-surface-300">{e.room ?? e.roomName ?? '—'}</td>
                  <td className="px-3 py-2 text-surface-600 dark:text-surface-300">{e.className ?? '—'}</td>
                  <td className="px-3 py-2 text-right">
                    <button
                      onClick={() => setTarget(e)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-surface-200 px-2.5 py-1.5 text-xs font-medium text-surface-700 transition hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700 dark:border-surface-700 dark:text-surface-300 dark:hover:border-brand-500/40 dark:hover:bg-brand-500/10 dark:hover:text-brand-300"
                    >
                      <Send size={13} /> {t('Convoke')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {target && <SendConvocationsModal exam={target} academicYearId={academicYearId} onClose={() => setTarget(null)} />}
    </div>
  );
}

/**
 * The Admin / Manager home: institution-wide counts, plan usage and shortcuts to
 * the management pages. Scoped roles get their OWN dashboard below — showing
 * them tenant-wide totals would both leak institution size and link them to
 * pages their role cannot open.
 */
function AdminDashboard() {
  const { user } = useAuth();
  const { t } = useI18n();
  const { usage, hasFeature, subscription } = useSubscription();
  const { academicYearId } = useAcademicYear();
  const navigate = useNavigate();
  const [identity, setIdentity] = useState<AuthMeResponse | null>(null);
  const [unread, setUnread] = useState<number | null>(null);
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [events, setEvents] = useState<DashboardUpcomingEvent[] | null>(null);

  useEffect(() => {
    apiAuthMe().then(setIdentity).catch(() => undefined);
    apiUnreadCount().then(setUnread).catch(() => undefined);
  }, []);

  useEffect(() => {
    setStats(null);
    setEvents(null);
    apiGetDashboardStats(academicYearId).then(setStats).catch(() => setStats(null));
    apiGetDashboardUpcomingEvents({ academicYearId }).then(setEvents).catch(() => setEvents([]));
  }, [academicYearId]);

  // A friendly display name from the email local-part (no separate profile source).
  const displayName = useMemo(() => {
    const email = identity?.email;
    if (!email) return null;
    return email.split('@')[0].replace(/[._-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  }, [identity]);

  return (
    <div className="space-y-6">
      <GreetingClock name={displayName} school={user?.school} />

      {/*
        auto-fit grid, not a fixed 5-column one and not plain flex-wrap: a
        rigid `lg:grid-cols-5` stretched every tile to an equal fifth of the
        row regardless of its content, so a short tile ("Classes" · "0")
        carried a wide dead strip on the right while a long French label
        ("Taux de réussite", "Messages non lus") ran out of room and got
        truncated in that SAME fifth. Plain flex-wrap fixed the truncation
        but left the opposite problem: at widths where only 4 of the 5 tiles
        fit per row, the 5th wrapped alone at its `min-w-[11rem]` content
        width with a large empty strip beside it. `auto-fit`/`minmax` sizes
        each column to its row's content AND stretches whichever tiles land
        on a shorter last row to fill it — no dead strip, no truncation.
      */}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-4">
        {/*
          NOT `usage.studentCount` — that's the subscription/billing usage
          figure (live, ALL years, checked against the plan's max_students
          cap; UsageWidget below and the limit-enforcement path need exactly
          that and must keep it). This tile sits next to widgets that DO react
          to the header year selector (success rate, nationality chart,
          enrolments by program — all from the same already-year-scoped
          `stats` fetch), so a billing-wide count here read as "year
          switching does nothing for Students" — the actual report was "years
          separation is not applied for students". `stats.enrolments.total`
          is the same non-cancelled-students-in-the-selected-year count the
          chart below it already uses, at no extra request.
        */}
        <StatTile icon={<Users size={22} />} label={t('Students')} value={stats?.enrolments.total ?? '—'} loading={!stats} tone="bg-brand-50 text-brand-600 dark:bg-brand-500/10" onClick={() => navigate('/dashboard/students')} />
        <StatTile icon={<BookOpen size={22} />} label={t('Teachers')} value={usage?.teacherCount ?? '—'} loading={!usage} tone="bg-accent-50 text-accent-600 dark:bg-accent-500/10" onClick={() => navigate('/dashboard/pedagogiques?tab=teachers')} />
        <StatTile icon={<CalendarDays size={22} />} label={t('Classes')} value={usage?.classCount ?? '—'} loading={!usage} tone="bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10" onClick={() => navigate('/dashboard/scolarite?tab=classes')} />
        <StatTile icon={<TrendingUp size={22} />} label={t('Success rate')} value={stats ? `${Math.round(stats.successRate.rate * 100)}%` : '—'} loading={!stats} tone="bg-violet-50 text-violet-600 dark:bg-violet-500/10" onClick={() => navigate('/dashboard/grades')} />
        <StatTile icon={<Mail size={22} />} label={t('Unread messages')} value={unread ?? '—'} loading={unread === null} tone="bg-amber-50 text-amber-600 dark:bg-amber-500/10" onClick={() => navigate('/dashboard/messages')} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <CalendarWidget events={events} loading={events === null} />
        <div className="space-y-4">
          <NationalityChart data={stats?.nationality ?? null} loading={!stats} />
          <EnrolmentsByProgram data={stats?.enrolments.byProgram ?? null} loading={!stats} />
        </div>
      </div>

      {/* Enterprise only — gates the request as well as the render (see
          AnalyticsSection). `subscription` must be LOADED, not just
          hasFeature(): hasFeature() is optimistic (true) until the plan
          arrives, which let a Starter dashboard mount this, fire a 403'ing
          GET /analytics, then unmount it. */}
      {subscription && hasFeature('ai') && <AnalyticsSection />}

      <ExamConvocations />

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <QuickActions />
          <UsageWidget />
        </div>
        <MiniCalendar />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Role dashboards
//
// Every scoped role gets a home built from the PORTAL endpoints, which the
// gateway already filters by identity (ScopeService) — so these widgets cannot
// show another person's data even if the UI asked for it. The portal feature is
// enterprise-gated, so every fetch degrades to "—" rather than throwing.
// ---------------------------------------------------------------------------

/** Shared shell: greeting, the calendar with what is coming up, a row of stat tiles and shortcuts. */
function RoleDashboardShell({
  tiles,
  strip,
  actions,
}: {
  tiles: React.ReactNode;
  strip?: React.ReactNode;
  actions: Array<{ label: string; icon: React.ReactNode; to: string }>;
}) {
  const { user } = useAuth();
  const { t } = useI18n();
  const navigate = useNavigate();
  const [identity, setIdentity] = useState<AuthMeResponse | null>(null);
  useEffect(() => { apiAuthMe().then(setIdentity).catch(() => undefined); }, []);
  const displayName = useMemo(() => {
    const email = identity?.email;
    if (!email) return null;
    return email.split('@')[0].replace(/[._-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  }, [identity]);

  const actionsCard = (
    <div className="card">
      <p className="mb-3 text-sm font-medium text-surface-700 dark:text-surface-300">{t('Quick actions')}</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {actions.map((a) => (
          <button
            key={a.to}
            onClick={() => navigate(a.to)}
            className="flex items-center gap-2 rounded-lg border border-surface-200 px-3 py-2.5 text-sm font-medium text-surface-700 transition hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700 dark:border-surface-700 dark:text-surface-300 dark:hover:border-brand-500/40 dark:hover:bg-brand-500/10 dark:hover:text-brand-300"
          >
            <span className="text-brand-600 dark:text-brand-400">{a.icon}</span>
            <span className="truncate">{t(a.label)}</span>
          </button>
        ))}
      </div>
    </div>
  );

  // The calendar is the first thing under the greeting (feedback #530), beside what is coming up
  // (or, for a role with no upcoming list, beside the shortcuts); the tiles follow.
  return (
    <div className="space-y-6">
      <GreetingClock name={displayName} school={user?.school} />
      <div className="grid gap-4 lg:grid-cols-3">
        <MiniCalendar />
        <div className="lg:col-span-2">{strip ?? actionsCard}</div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{tiles}</div>
      {strip && actionsCard}
    </div>
  );
}

/** Load a scoped portal value, degrading to null when the portal is locked/absent. */
function useScopedValue<T>(load: () => Promise<T>, deps: unknown[] = []): T | null {
  const [value, setValue] = useState<T | null>(null);
  useEffect(() => { load().then(setValue).catch(() => setValue(null)); }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return value;
}

/**
 * "Upcoming" strip fed by the per-role portal dashboard summaries: today's
 * sessions / upcoming timetable slots (teacher), upcoming exams+slots (student),
 * per-child progress (parent). Empty content renders a quiet placeholder — the
 * summary endpoints degrade to empty arrays rather than 500ing when a plugin is
 * absent.
 */
function UpcomingStrip({ title, items }: { title: string; items: Array<{ icon: React.ReactNode; text: string; meta: string; to?: string }> }) {
  const navigate = useNavigate();
  return (
    <div className="card">
      <p className="mb-3 text-sm font-medium text-surface-700 dark:text-surface-300">{title}</p>
      {items.length === 0 ? (
        <p className="text-sm text-surface-400">Nothing upcoming.</p>
      ) : (
        <ul className="divide-y divide-surface-100 dark:divide-surface-800">
          {items.map((it, i) => (
            <li key={i}>
              <button
                onClick={() => it.to && navigate(it.to)}
                disabled={!it.to}
                className={`flex w-full items-center gap-3 py-2.5 text-left ${it.to ? 'cursor-pointer' : 'cursor-default'}`}
              >
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-surface-100 text-surface-500 dark:bg-surface-800">{it.icon}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-surface-700 dark:text-surface-300">{it.text}</span>
                  <span className="block text-xs text-surface-400">{it.meta}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function formatDay(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

const capitalise = (str: string) => str.charAt(0).toUpperCase() + str.slice(1);

/**
 * "Lundi" … "Dimanche" (feedback #531), in the UI language, for a timetable `dayOfWeek`
 * (Monday = 0 … Sunday = 6). Built from a real Monday (2024-01-01) so the names come from Intl
 * rather than a hand-kept list; the index is never shown.
 */
function weekdayName(dayOfWeek: number, lang: string): string {
  if (!Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6) return '—';
  return capitalise(new Date(2024, 0, 1 + dayOfWeek).toLocaleDateString(localeFor(lang), { weekday: 'long' }));
}

/** "Lundi 19 oct." for a dated item — the weekday name leads, then the date. */
function formatDayNamed(iso: string, lang: string): string {
  const d = new Date(iso);
  return `${capitalise(d.toLocaleDateString(localeFor(lang), { weekday: 'long' }))} ${d.toLocaleDateString(localeFor(lang), { day: 'numeric', month: 'short' })}`;
}

/**
 * Manager home: an operational finance/HR view, not the academic one Admin
 * gets (AdminDashboard's success-rate/exam-convocation widgets are outside a
 * Manager's remit). Built entirely from endpoints Manager already has full
 * access to (payments, cash, students, internships) — no new backend surface.
 */
function ManagerDashboard() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const paymentSummary = useScopedValue(() => apiPaymentSummary());
  const expenseSummary = useScopedValue(() => apiExpenseSummary());
  const cashBalance = useScopedValue(() => apiCashBalance());
  const recentStudents = useScopedValue(() => apiListStudents());
  const internshipStats = useScopedValue(() => apiInternshipStats());

  const recentEnrolments = useMemo(() => {
    if (!recentStudents) return [];
    return [...recentStudents]
      .sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? ''))
      .slice(0, 5)
      .map((s) => ({
        icon: <Users size={16} />,
        text: s.name,
        meta: formatDay(s.created_at),
        to: `/dashboard/students/${s.id}`,
      }));
  }, [recentStudents]);

  // "Pending validations" = internships not yet validated (total − validated);
  // InternshipStats has no dedicated field for it.
  const pendingValidations = internshipStats ? Math.max(0, internshipStats.total - internshipStats.validated) : null;

  return (
    <RoleDashboardShell
      tiles={
        <>
          <StatTile icon={<Wallet size={22} />} label={t('Overdue payments')} value={paymentSummary?.overdueCount ?? '—'} loading={paymentSummary === null} tone="bg-red-50 text-red-600 dark:bg-red-500/10" onClick={() => navigate('/dashboard/payments')} />
          <StatTile icon={<CreditCard size={22} />} label={t('Pending expenses')} value={expenseSummary?.pending ?? '—'} loading={expenseSummary === null} tone="bg-amber-50 text-amber-600 dark:bg-amber-500/10" onClick={() => navigate('/dashboard/caisse/expenses')} />
          <StatTile icon={<Banknote size={22} />} label={t('Cash balance')} value={cashBalance ? money(cashBalance.balance) : '—'} loading={cashBalance === null} tone="bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10" onClick={() => navigate('/dashboard/caisse/register')} />
          <StatTile icon={<Users size={22} />} label={t('Students')} value={recentStudents?.length ?? '—'} loading={recentStudents === null} tone="bg-brand-50 text-brand-600 dark:bg-brand-500/10" onClick={() => navigate('/dashboard/scolarite')} />
          <StatTile icon={<Briefcase size={22} />} label={t('Pending internship validations')} value={pendingValidations ?? '—'} loading={internshipStats === null} tone="bg-violet-50 text-violet-600 dark:bg-violet-500/10" onClick={() => navigate('/dashboard/internships')} />
        </>
      }
      strip={<UpcomingStrip title={t('Recent enrolments')} items={recentEnrolments} />}
      actions={[
        { label: 'Students', icon: <Users size={18} />, to: '/dashboard/scolarite' },
        { label: 'Payments', icon: <Wallet size={18} />, to: '/dashboard/payments' },
        { label: 'Expenses', icon: <CreditCard size={18} />, to: '/dashboard/caisse/expenses' },
        { label: 'Admissions', icon: <UserPlus size={18} />, to: '/dashboard/applicants' },
        { label: 'Internships', icon: <Briefcase size={18} />, to: '/dashboard/internships' },
        { label: 'Parents', icon: <Heart size={18} />, to: '/dashboard/scolarite?tab=parents' },
      ]}
    />
  );
}

function TeacherDashboard() {
  const { t, lang } = useI18n();
  const navigate = useNavigate();
  // Classes and students of the HEADER year, from the same scoped endpoints as
  // "Mes classes" / "Mes étudiants" (feedback #457): the portal lists counted
  // every year the teacher ever taught, so the tile said 2 while the page
  // showed 1. Students = distinct ids across the year's class rosters.
  const { academicYearId } = useAcademicYear();
  const classes = useScopedValue(() => apiListClasses(academicYearId), [academicYearId]);
  const students = useScopedValue(async () => {
    const list = await apiListClasses(academicYearId);
    const ids = new Set<string>();
    for (let i = 0; i < list.length; i += 5) {
      const rosters = await Promise.all(list.slice(i, i + 5).map((c) => apiGetClassStudents(String(c.id)).catch(() => [])));
      for (const r of rosters) for (const st of r) ids.add(String(st.id));
    }
    return [...ids];
  }, [academicYearId]);
  // Aggregated summary: today's sessions, upcoming slots, honoraires.
  const summary = useScopedValue(() => apiTeacherDashboard());
  const supervised = useScopedValue(() => apiMyInternships('teacher'));
  const [unread, setUnread] = useState<number | null>(null);
  useEffect(() => { apiUnreadCount().then(setUnread).catch(() => undefined); }, []);

  const strip = useMemo(() => {
    const today = (summary?.todaySessions ?? []).map((s) => ({
      icon: <CalendarCheck size={16} />,
      text: s.courseName ?? s.className ?? `Session #${s.id}`,
      meta: `${formatDayNamed(s.date, lang)} · ${s.presentCount}/${s.presentCount + s.absentCount} present`,
      to: '/dashboard/roll-call' as string | undefined,
    }));
    const slots = (summary?.upcomingSlots ?? []).map((s) => ({
      icon: <CalendarClock size={16} />,
      text: s.courseName ?? s.className ?? `Slot #${s.id}`,
      meta: `${s.specificDate ? formatDayNamed(s.specificDate, lang) : weekdayName(s.dayOfWeek, lang)} · ${s.startTime}–${s.endTime}`,
      to: '/dashboard/timetable' as string | undefined,
    }));
    return [...today, ...slots];
  }, [summary, lang]);

  return (
    <RoleDashboardShell
      tiles={
        <>
          <StatTile icon={<CalendarDays size={22} />} label={t('My classes')} value={classes?.length ?? '—'} loading={classes === null} tone="bg-brand-50 text-brand-600 dark:bg-brand-500/10" onClick={() => navigate('/dashboard/students')} />
          <StatTile icon={<Users size={22} />} label={t('My students')} value={students?.length ?? '—'} loading={students === null} tone="bg-accent-50 text-accent-600 dark:bg-accent-500/10" onClick={() => navigate('/dashboard/students')} />
          <StatTile icon={<ClipboardList size={22} />} label={t('Grades')} value={t('Enter')} tone="bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10" onClick={() => navigate('/dashboard/grades')} />
          <StatTile icon={<Briefcase size={22} />} label={t('Supervised internships')} value={supervised?.length ?? '—'} loading={supervised === null} tone="bg-violet-50 text-violet-600 dark:bg-violet-500/10" />
          <StatTile icon={<Mail size={22} />} label={t('Unread messages')} value={unread ?? '—'} loading={unread === null} tone="bg-amber-50 text-amber-600 dark:bg-amber-500/10" onClick={() => navigate('/dashboard/messages')} />
        </>
      }
      strip={<UpcomingStrip title={t('Today & coming up')} items={strip} />}
      actions={[
        { label: 'My Classes', icon: <GraduationCap size={18} />, to: '/dashboard/students' },
        { label: 'Grades', icon: <ClipboardList size={18} />, to: '/dashboard/grades' },
        { label: 'Roll call', icon: <CalendarCheck size={18} />, to: '/dashboard/roll-call' },
        { label: 'Exams', icon: <FileSpreadsheet size={18} />, to: '/dashboard/exams' },
        { label: 'Timetable', icon: <CalendarClock size={18} />, to: '/dashboard/timetable' },
        { label: 'Messages', icon: <Mail size={18} />, to: '/dashboard/messages' },
      ]}
    />
  );
}

/**
 * Intranet-style greeting header for the Student dashboard: live clock, the
 * student's own class/cohort label (instead of the generic "signed in to
 * <school>" line other roles get — a student already knows their school, not
 * which class they're in), and a row of quick-link buttons to the pages a
 * student actually uses day to day.
 */
function StudentHeader({ name, classLabel, school }: { name: string | null; classLabel: string | null; school: string | undefined }) {
  const { t, lang } = useI18n();
  const navigate = useNavigate();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  const locale = localeFor(lang);
  const time = now.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  const date = now.toLocaleDateString(locale, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  const links: Array<{ label: string; icon: React.ReactNode; to: string }> = [
    { label: 'My Courses', icon: <BookMarked size={16} />, to: '/dashboard/academics' },
    { label: 'My Schedule', icon: <CalendarClock size={16} />, to: '/dashboard/timetable' },
    { label: 'My Grades', icon: <ClipboardList size={16} />, to: '/dashboard/grades' },
    { label: 'My Payments', icon: <Wallet size={16} />, to: '/dashboard/payments' },
    { label: 'Messages', icon: <Mail size={16} />, to: '/dashboard/messages' },
  ];
  return (
    <div className="card">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">
            {t(greetingKey(now.getHours()))}{name ? `, ${name}` : ''} 👋
          </h1>
          <p className="mt-1 truncate text-sm text-surface-500">
            {classLabel ?? <>{t('You are signed in to')} <span className="font-medium text-surface-700 dark:text-surface-300">{school ?? '—'}</span>.</>}
          </p>
        </div>
        <div className="shrink-0 text-left sm:text-right">
          <p className="font-mono text-2xl font-bold tabular-nums tracking-tight text-brand-700 dark:text-brand-300">{time}</p>
          <p className="text-xs text-surface-500">{date}</p>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap gap-2 border-t border-surface-100 pt-4 dark:border-surface-800">
        {links.map((l) => (
          <button
            key={l.to}
            onClick={() => navigate(l.to)}
            className="flex items-center gap-1.5 rounded-lg border border-surface-200 px-3 py-2 text-sm font-medium text-surface-700 transition hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700 dark:border-surface-700 dark:text-surface-300 dark:hover:border-brand-500/40 dark:hover:bg-brand-500/10 dark:hover:text-brand-300"
          >
            <span className="text-brand-600 dark:text-brand-400">{l.icon}</span>
            {t(l.label)}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Today's timetable slots, from the student portal schedule endpoint. */
function TodayScheduleWidget() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const slots = useScopedValue(() => apiStudentSchedule().then((r) => r.slots));
  const today = useMemo(() => {
    if (!slots) return null;
    // TimetableSlot.dayOfWeek is Monday=0…Sunday=6 — the opposite convention
    // from JS Date.getDay() (Sunday=0) — so it needs converting, not comparing directly.
    const todayDow = (new Date().getDay() + 6) % 7;
    return slots.filter((s) => s.dayOfWeek === todayDow).sort((a, b) => a.startTime.localeCompare(b.startTime));
  }, [slots]);
  return (
    <div className="card">
      <div className="mb-3 flex items-center justify-between">
        <p className="flex items-center gap-1.5 text-sm font-medium text-surface-700 dark:text-surface-300">
          <Clock size={16} /> {t("Today's Classes")}
        </p>
        <button onClick={() => navigate('/dashboard/timetable')} className="text-xs font-medium text-brand-600 hover:underline dark:text-brand-300">{t('View all')}</button>
      </div>
      {today === null ? (
        <div className="space-y-2.5">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}</div>
      ) : today.length === 0 ? (
        <p className="py-8 text-center text-sm text-surface-400">{t('No classes today.')}</p>
      ) : (
        <ul className="divide-y divide-surface-100 dark:divide-surface-800">
          {today.map((s) => (
            <li key={s.id} className="flex items-center gap-3 py-2.5">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-500/10"><Clock size={16} /></span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-surface-700 dark:text-surface-300">{s.courseName ?? s.className ?? t('Class')}</p>
                <p className="truncate text-xs text-surface-400">{s.startTime}–{s.endTime}{s.roomName ? ` · ${s.roomName}` : ''}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Last 5 grades, most recent first, with the running weighted average as a subtitle. */
function RecentGradesWidget({ grades }: { grades: Grade[] | null }) {
  const { t, lang } = useI18n();
  const navigate = useNavigate();
  const recent = useMemo(() => (grades ? [...grades].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5) : null), [grades]);
  const average = grades ? weightedAverage(grades) : null;
  return (
    <div className="card">
      <div className="mb-3 flex items-center justify-between">
        <p className="flex items-center gap-1.5 text-sm font-medium text-surface-700 dark:text-surface-300">
          <ClipboardList size={16} /> {t('Recent Grades')}
        </p>
        <button onClick={() => navigate('/dashboard/grades')} className="text-xs font-medium text-brand-600 hover:underline dark:text-brand-300">{t('View all')}</button>
      </div>
      {average !== null && (
        <p className="mb-3 text-xs text-surface-500">{t('Overall average')}: <span className="font-semibold text-surface-700 dark:text-surface-300">{average.toFixed(2)}/20</span></p>
      )}
      {recent === null ? (
        <div className="space-y-2.5">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}</div>
      ) : recent.length === 0 ? (
        <p className="py-8 text-center text-sm text-surface-400">{t('No grades available.')}</p>
      ) : (
        <ul className="divide-y divide-surface-100 dark:divide-surface-800">
          {recent.map((g) => (
            <li key={g.id} className="flex items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-surface-700 dark:text-surface-300">{g.course_name ?? t('Grade')}</p>
                <p className="truncate text-xs text-surface-400">{new Date(g.date).toLocaleDateString(localeFor(lang), { month: 'short', day: 'numeric' })}</p>
              </div>
              <span className="shrink-0 rounded-md bg-accent-50 px-2 py-0.5 text-sm font-semibold text-accent-700 dark:bg-accent-500/10 dark:text-accent-300">{g.value}/20</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Last 5 absence-marked attendance sessions, most recent first. */
function RecentAbsencesWidget({ sessions }: { sessions: AttendanceSession[] | null }) {
  const { t, lang } = useI18n();
  const navigate = useNavigate();
  const absences = useMemo(() => {
    if (!sessions) return null;
    return sessions
      .filter((s) => s.records.some((r) => r.status === 'absent'))
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 5);
  }, [sessions]);
  return (
    <div className="card">
      <div className="mb-3 flex items-center justify-between">
        <p className="flex items-center gap-1.5 text-sm font-medium text-surface-700 dark:text-surface-300">
          <CalendarOff size={16} /> {t('Recent Absences')}
        </p>
        <button onClick={() => navigate('/dashboard/attendance')} className="text-xs font-medium text-brand-600 hover:underline dark:text-brand-300">{t('View all')}</button>
      </div>
      {absences === null ? (
        <div className="space-y-2.5">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}</div>
      ) : absences.length === 0 ? (
        <p className="py-8 text-center text-sm text-surface-400">{t('No absences recorded.')}</p>
      ) : (
        <ul className="divide-y divide-surface-100 dark:divide-surface-800">
          {absences.map((s) => (
            <li key={s.id} className="flex items-center gap-3 py-2.5">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-red-50 text-red-600 dark:bg-red-500/10 dark:text-red-400"><CalendarOff size={16} /></span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-surface-700 dark:text-surface-300">{s.courseName ?? s.className ?? t('Class')}</p>
                <p className="truncate text-xs text-surface-400">{new Date(s.date).toLocaleDateString(localeFor(lang), { month: 'short', day: 'numeric' })}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Unread inbox preview (sender + subject), most recent first. */
function UnreadMessagesWidget() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const messages = useScopedValue<Message[]>(() => apiInbox('inbox'));
  const unread = useMemo(() => (messages ? messages.filter((m) => !m.isRead) : null), [messages]);
  const preview = unread?.slice(0, 3) ?? null;
  return (
    <div className="card">
      <div className="mb-3 flex items-center justify-between">
        <p className="flex items-center gap-1.5 text-sm font-medium text-surface-700 dark:text-surface-300">
          <Mail size={16} /> {t('Unread messages')}
          {unread && unread.length > 0 && (
            <span className="rounded-md bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">{unread.length}</span>
          )}
        </p>
        <button onClick={() => navigate('/dashboard/messages')} className="text-xs font-medium text-brand-600 hover:underline dark:text-brand-300">{t('View all')}</button>
      </div>
      {preview === null ? (
        <div className="space-y-2.5">{Array.from({ length: 2 }).map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}</div>
      ) : preview.length === 0 ? (
        <p className="py-8 text-center text-sm text-surface-400">{t('No unread messages.')}</p>
      ) : (
        <ul className="divide-y divide-surface-100 dark:divide-surface-800">
          {preview.map((m) => (
            <li key={m.id}>
              <button onClick={() => navigate('/dashboard/messages')} className="block w-full py-2.5 text-left">
                <p className="truncate text-sm font-semibold text-surface-700 dark:text-surface-300">{m.senderName ?? m.senderEmail}</p>
                <p className="truncate text-xs text-surface-500">{m.subject}</p>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * The Student home: a modern-intranet layout — a greeting header with the
 * student's class and quick links, followed by a responsive card grid of the
 * four things a student checks most: today's timetable, recent grades,
 * recent absences and unread messages. Each widget fetches its own portal
 * data independently (via useScopedValue, which degrades to null/loading on
 * a locked or absent feature) so one slow or failing widget never blocks
 * the others.
 */
function StudentDashboard() {
  const { user } = useAuth();
  const { academicYearId } = useAcademicYear();
  const [identity, setIdentity] = useState<AuthMeResponse | null>(null);
  useEffect(() => { apiAuthMe().then(setIdentity).catch(() => undefined); }, []);
  const displayName = useMemo(() => {
    const email = identity?.email;
    if (!email) return null;
    return email.split('@')[0].replace(/[._-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  }, [identity]);

  const classes = useScopedValue(() => apiStudentClasses().then((r) => r.classes));
  const grades = useScopedValue(() => apiStudentGrades(academicYearId).then((r) => r.grades), [academicYearId]);
  const sessions = useScopedValue(() => apiStudentAttendance(academicYearId).then((r) => r.sessions), [academicYearId]);
  const classLabel = classes && classes.length > 0 ? classes.map((c) => c.name).join(', ') : null;

  return (
    <div className="space-y-6">
      <StudentHeader name={displayName} classLabel={classLabel} school={user?.school} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <TodayScheduleWidget />
        <RecentGradesWidget grades={grades} />
        <RecentAbsencesWidget sessions={sessions} />
        <UnreadMessagesWidget />
      </div>
    </div>
  );
}

function ParentDashboard() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const children = useScopedValue(() => apiParentPortalChildren().then((r) => r.children));
  // Aggregated summary: per-child progress (grades count, attendance, fees).
  const summary = useScopedValue(() => apiParentDashboard());
  const [unread, setUnread] = useState<number | null>(null);
  useEffect(() => { apiUnreadCount().then(setUnread).catch(() => undefined); }, []);

  const strip = useMemo(() => {
    // Prefer the summary endpoint's progress rows; fall back to the plain
    // child list (name only) when the aggregation isn't available.
    const progress = summary?.children;
    if (progress) {
      return progress.map((c) => ({
        icon: <Heart size={16} />,
        text: c.name,
        meta: [
          c.gradesCount ? `${c.gradesCount} grade(s)` : null,
          c.attendanceRate != null ? `${c.attendanceRate}% attendance` : null,
          c.pendingPaymentsCount ? `${c.pendingPaymentsCount} pending payment(s)` : null,
        ].filter((x): x is string => Boolean(x)).join(' · ') || 'No records yet',
        to: '/dashboard/grades' as string | undefined,
      }));
    }
    return (children ?? []).map((c) => ({
      icon: <Heart size={16} />,
      text: c.name ?? 'Child',
      meta: 'No records yet',
      to: '/dashboard/grades' as string | undefined,
    }));
  }, [summary, children]);

  return (
    <RoleDashboardShell
      tiles={
        <>
          <StatTile icon={<Heart size={22} />} label={t('My children')} value={children?.length ?? '—'} loading={children === null} tone="bg-brand-50 text-brand-600 dark:bg-brand-500/10" onClick={() => navigate('/dashboard/students')} />
          <StatTile icon={<ClipboardList size={22} />} label={t('Grades')} value={t('View')} tone="bg-accent-50 text-accent-600 dark:bg-accent-500/10" onClick={() => navigate('/dashboard/grades')} />
          <StatTile icon={<FileSignature size={22} />} label={t('Documents')} value={t('Sign')} tone="bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10" onClick={() => navigate('/dashboard/documents')} />
          <StatTile icon={<Mail size={22} />} label={t('Unread messages')} value={unread ?? '—'} loading={unread === null} tone="bg-amber-50 text-amber-600 dark:bg-amber-500/10" onClick={() => navigate('/dashboard/messages')} />
        </>
      }
      strip={<UpcomingStrip title={t('My children')} items={strip} />}
      actions={[
        { label: "My Children's Grades", icon: <Heart size={18} />, to: '/dashboard/grades' },
        { label: "My Children's Documents", icon: <FileSignature size={18} />, to: '/dashboard/documents' },
        { label: "My Children's Payments", icon: <Wallet size={18} />, to: '/dashboard/payments' },
        { label: 'Messages', icon: <Mail size={18} />, to: '/dashboard/messages' },
      ]}
    />
  );
}

/**
 * Dashboard router. Admin and Manager share the institution view; Teacher,
 * Student and Parent each get an identity-scoped one. An unknown/absent role
 * falls back to the institution view, which the API filters anyway.
 */
export function DashboardPage() {
  const { user } = useAuth();
  switch (user?.role) {
    case 'Manager': return <ManagerDashboard />;
    case 'Teacher': return <TeacherDashboard />;
    case 'Student': return <StudentDashboard />;
    case 'Parent': return <ParentDashboard />;
    default: return <AdminDashboard />;
  }
}
