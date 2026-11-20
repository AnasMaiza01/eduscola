import { useEffect, useState } from 'react';
import { Award, BarChart3, BookMarked, CalendarCheck, Download, Globe2, Loader2, UserPlus } from 'lucide-react';
import { ResponsiveContainer, PieChart, Pie, Cell, Tooltip, BarChart, Bar, XAxis, YAxis, CartesianGrid } from 'recharts';
import { apiGetAnalytics, apiExportAnalyticsCsv, Analytics } from '../../api';
import { useAcademicYear } from '../../academic-year';
import { useI18n, type Lang } from '../../i18n';
import { formatDate } from '../../i18n/runtime';
import { nationalityLabel } from '../../utils/nationalities';
import { useToast } from '../../toast';
import { ChartCard, ChartPlaceholder } from '../ui/ChartCard';
import { useChartColors } from '../../utils/statsFormat';

/**
 * The Admin dashboard's charts, split out of DashboardPage so that Recharts (≈350 kB minified,
 * its own chunk) is fetched only when an Admin dashboard actually mounts them. Before, every
 * role's dashboard — Teacher, Student, Parent, Manager, none of which draws a chart — paid
 * for it on each sign-in. DashboardPage lazy-loads this module.
 */


/** Student nationality breakdown as a pie chart + legend. Empty when the tenant hasn't recorded nationalities. */
export function NationalityChart({ data, loading }: { data: Array<{ nationality: string; count: number }> | null; loading: boolean }) {
  const { t } = useI18n();
  // The shared chart palette (brand first, then the theme's other series colours), so the
  // pie follows the school's colours instead of carrying hex values of its own.
  const chart = useChartColors();
  const NATIONALITY_COLORS = [...chart.palette, chart.negative];
  const total = data?.reduce((s, d) => s + d.count, 0) ?? 0;
  // A list nationality is shown in the interface language; the stored value stays the key.
  const rows = data?.map((d) => ({ ...d, label: nationalityLabel(d.nationality) })) ?? null;
  return (
    <div className="card">
      <p className="mb-3 flex items-center gap-1.5 text-sm font-medium text-surface-700 dark:text-surface-300">
        <Globe2 size={16} /> {t('Student nationality')}
      </p>
      {loading ? (
        <div className="grid h-[200px] place-items-center"><Loader2 size={20} className="animate-spin text-surface-400" /></div>
      ) : !rows || total === 0 ? (
        <div className="grid h-[200px] place-items-center text-sm text-surface-400">{t('No data yet')}</div>
      ) : (
        <div className="flex items-center gap-4">
          <ResponsiveContainer width="55%" height={200}>
            <PieChart>
              <Pie data={rows} dataKey="count" nameKey="label" innerRadius={45} outerRadius={80} paddingAngle={2}>
                {rows.map((d, i) => (<Cell key={d.nationality} fill={NATIONALITY_COLORS[i % NATIONALITY_COLORS.length]} />))}
              </Pie>
              <Tooltip />
            </PieChart>
          </ResponsiveContainer>
          <ul className="max-h-[200px] flex-1 space-y-1.5 overflow-y-auto text-sm">
            {rows.slice(0, 8).map((d, i) => (
              <li key={d.nationality} className="flex items-center gap-2">
                <span className="h-3 w-3 shrink-0 rounded-sm" style={{ background: NATIONALITY_COLORS[i % NATIONALITY_COLORS.length] }} />
                <span className="truncate font-medium">{d.label}</span>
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
export function EnrolmentsByProgram({ data, loading }: { data: Array<{ programId: string; programName: string; count: number }> | null; loading: boolean }) {
  const { t } = useI18n();
  const chart = useChartColors();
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
            <Bar dataKey="count" fill={chart.primary} radius={[0, 4, 4, 0]} />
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
function monthTick(month: string, lang: Lang): string {
  const [y, m] = month.split('-').map(Number);
  if (!y || !m) return month;
  return formatDate(new Date(y, m - 1, 1), { month: 'short', year: '2-digit' }, lang);
}


export function AnalyticsSection() {
  const { t, lang } = useI18n();
  const chart = useChartColors();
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
          title={data && data.grades.averageGrade ? t('Grade distribution · avg {average}', { average: data.grades.averageGrade }) : t('Grade distribution')}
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
          title={data && byClass.length ? t('Attendance · {rate}% overall', { rate: Math.round(data.attendance.overallRate * 100) }) : t('Attendance')}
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
                <Bar dataKey="count" fill={chart.secondary} radius={[4, 4, 0, 0]} name={t('Students')} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </ChartCard>
      </div>
    </section>
  );
}
