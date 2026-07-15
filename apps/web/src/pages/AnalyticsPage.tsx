import { useEffect, useState } from 'react';
import { Loader2, Download, Users, GraduationCap, CalendarDays, BookMarked, Wallet, AlertTriangle } from 'lucide-react';
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, LineChart, Line, PieChart, Pie, Cell, CartesianGrid,
} from 'recharts';
import { apiGetAnalytics, apiExportAnalyticsCsv, Analytics } from '../api';
import { useI18n } from '../i18n';

const money = (n: number) => `${n.toLocaleString(undefined, { maximumFractionDigits: 0 })} DT`;
const GRADE_COLORS: Record<string, string> = { A: '#10b981', B: '#84cc16', C: '#f59e0b', D: '#f97316', F: '#ef4444' };

export function AnalyticsPage() {
  const { t } = useI18n();
  const [data, setData] = useState<Analytics | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  useEffect(() => { apiGetAnalytics().then(setData).catch((e) => setError((e as Error).message)); }, []);

  async function exportCsv() {
    setExporting(true);
    try { await apiExportAnalyticsCsv(); } catch (e) { setError((e as Error).message); } finally { setExporting(false); }
  }

  if (error) return <div className="mx-auto max-w-4xl"><div className="card text-center text-sm text-red-600 dark:text-red-400">{error}</div></div>;
  if (!data) return <div className="mx-auto max-w-5xl"><div className="card flex items-center justify-center gap-2 py-16 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading analytics…')}</div></div>;

  const pie = (Object.keys(data.grades.distribution) as Array<keyof typeof data.grades.distribution>).map((k) => ({ name: k, value: data.grades.distribution[k] }));
  const totalGrades = pie.reduce((s, p) => s + p.value, 0);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t('Analytics')}</h1>
          <p className="mt-1 text-surface-500">{t('Key metrics and trends across your institution.')}</p>
        </div>
        <button className="btn-primary" onClick={exportCsv} disabled={exporting}>
          {exporting ? <Loader2 size={16} className="mr-1.5 animate-spin" /> : <Download size={16} className="mr-1.5" />} {t('Export CSV')}
        </button>
      </div>

      {/* Summary cards */}
      <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
        <SummaryCard icon={<Users size={18} />} label={t('Students')} value={data.summary.totalStudents} />
        <SummaryCard icon={<GraduationCap size={18} />} label={t('Teachers')} value={data.summary.totalTeachers} />
        <SummaryCard icon={<CalendarDays size={18} />} label={t('Classes')} value={data.summary.totalClasses} />
        <SummaryCard icon={<BookMarked size={18} />} label={t('Courses')} value={data.summary.totalCourses} />
        <SummaryCard icon={<Wallet size={18} />} label={t('Payments')} value={data.summary.totalPayments} />
        <SummaryCard icon={<AlertTriangle size={18} />} label={t('Overdue')} value={data.summary.totalOverduePayments} tone="text-red-600 dark:text-red-400" />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Payments over time */}
        <Card title={t('Payments over time')}>
          {data.trends.paymentsOverTime.length === 0 ? <Empty /> : (
            <ResponsiveContainer width="100%" height={220}>
              <LineChart data={data.trends.paymentsOverTime} margin={{ top: 6, right: 12, left: -8, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" strokeOpacity={0.4} />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} stroke="#94a3b8" />
                <YAxis tick={{ fontSize: 11 }} stroke="#94a3b8" />
                <Tooltip formatter={(v: number) => money(v)} />
                <Line type="monotone" dataKey="amount" stroke="#4f46e5" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          )}
        </Card>

        {/* Students over time */}
        <Card title={t('New students over time')}>
          {data.trends.studentsOverTime.length === 0 ? <Empty /> : (
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={data.trends.studentsOverTime} margin={{ top: 6, right: 12, left: -8, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" strokeOpacity={0.4} />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} stroke="#94a3b8" />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} stroke="#94a3b8" />
                <Tooltip />
                <Bar dataKey="count" fill="#06b6d4" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </Card>

        {/* Grade distribution */}
        <Card title={`${t('Grade distribution')}${data.grades.averageGrade ? ` · ${t('avg')} ${data.grades.averageGrade}` : ''}`}>
          {totalGrades === 0 ? <Empty /> : (
            <div className="flex items-center gap-4">
              <ResponsiveContainer width="60%" height={200}>
                <PieChart>
                  <Pie data={pie} dataKey="value" nameKey="name" innerRadius={45} outerRadius={80} paddingAngle={2}>
                    {pie.map((p) => (<Cell key={p.name} fill={GRADE_COLORS[p.name]} />))}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
              <ul className="space-y-1.5 text-sm">
                {pie.map((p) => (
                  <li key={p.name} className="flex items-center gap-2">
                    <span className="h-3 w-3 rounded-sm" style={{ background: GRADE_COLORS[p.name] }} />
                    <span className="font-medium">{p.name}</span>
                    <span className="text-surface-500">{p.value} ({totalGrades ? Math.round((p.value / totalGrades) * 100) : 0}%)</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>

        {/* Attendance rates */}
        <Card title={`${t('Attendance')} · ${Math.round(data.attendance.overallRate * 100)}% ${t('overall')}`}>
          {data.attendance.byClass.length === 0 ? <Empty /> : (
            <div className="space-y-3 py-2">
              {data.attendance.byClass.slice(0, 8).map((c) => (
                <div key={c.className}>
                  <div className="mb-1 flex items-baseline justify-between text-sm">
                    <span className="truncate text-surface-600 dark:text-surface-300">{c.className}</span>
                    <span className="text-surface-500">{Math.round(c.rate * 100)}%</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-surface-100 dark:bg-surface-800">
                    <div className={`h-full rounded-full ${c.rate >= 0.85 ? 'bg-emerald-500' : c.rate >= 0.6 ? 'bg-amber-500' : 'bg-red-500'}`} style={{ width: `${Math.round(c.rate * 100)}%` }} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Finance summary */}
      <Card title={t('Finance')}>
        <div className="grid gap-4 sm:grid-cols-3">
          <FinanceStat label={t('Collected')} value={money(data.finance.totalCollected)} tone="text-emerald-600 dark:text-emerald-400" />
          <FinanceStat label={t('Outstanding')} value={money(data.finance.totalDue)} tone="text-amber-600 dark:text-amber-400" />
          <FinanceStat label={t('Overdue payments')} value={String(data.finance.overdueCount)} tone="text-red-600 dark:text-red-400" />
        </div>
      </Card>
    </div>
  );
}

function SummaryCard({ icon, label, value, tone }: { icon: React.ReactNode; label: string; value: number; tone?: string }) {
  return (
    <div className="card">
      <div className="mb-1 flex items-center gap-1.5 text-surface-400">{icon}<span className="text-xs font-medium text-surface-500">{label}</span></div>
      <p className={`text-2xl font-bold ${tone ?? ''}`}>{value}</p>
    </div>
  );
}
function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="card">
      <h2 className="mb-3 text-sm font-semibold text-surface-700 dark:text-surface-300">{title}</h2>
      {children}
    </div>
  );
}
function FinanceStat({ label, value, tone }: { label: string; value: string; tone: string }) {
  return (
    <div className="rounded-lg bg-surface-50 p-4 dark:bg-surface-800/50">
      <p className="text-sm text-surface-500">{label}</p>
      <p className={`mt-1 text-2xl font-bold ${tone}`}>{value}</p>
    </div>
  );
}
function Empty() {
  const { t } = useI18n();
  return <div className="grid h-[200px] place-items-center text-sm text-surface-400">{t('No data yet')}</div>;
}
