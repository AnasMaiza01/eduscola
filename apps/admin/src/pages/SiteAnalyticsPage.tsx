import { useCallback, useEffect, useState } from 'react';
import { Loader2, TrendingUp, Users, MousePointerClick, FileText, Megaphone, Percent } from 'lucide-react';
import { ApiError, SiteAnalyticsSummary, siteAnalytics } from '../api';

/**
 * The §16 dashboard. All six required metrics, plus the supporting detail that
 * makes them actionable.
 *
 *   1. Nombre de visiteurs        → the visitors card
 *   2. Sources d'acquisition      → Acquisition sources
 *   3. Demandes de démonstration  → the demo-requests card
 *   4. Taux de conversion         → the conversion card
 *   5. Pages les plus consultées  → Most viewed pages
 *   6. Campagnes performantes     → Campaigns, ranked by CONVERSIONS not clicks
 *
 * Two deliberate choices worth keeping:
 *
 * Campaigns are ordered by conversions rather than by visitors. A campaign that
 * sends a thousand people who all leave is not a performing campaign, and
 * sorting by traffic is how marketing budgets end up following bounce rates.
 *
 * The empty state SAYS WHY it is empty. Analytics only records when a visitor
 * has accepted cookies — that is what the consent banner promised — so zero
 * visitors on a site with traffic is a consent story, not a broken collector.
 * Someone reading this page needs to know which they are looking at.
 */
/**
 * Today's date in the SERVER's local timezone, as YYYY-MM-DD.
 *
 * NOT `toISOString().slice(0, 10)`, which yields the UTC date. `site_events.created_at`
 * is written by Postgres `now()` and the dashboard query casts the bounds with
 * `$1::date`, both of which resolve in the session timezone — so a UTC "today"
 * silently asks for the wrong day for every operator east of Greenwich between
 * midnight UTC and local midnight. On a UTC+2 host that is a two-hour window
 * each night in which the dashboard reports yesterday's traffic as today's.
 */
function localDay(offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function SiteAnalyticsPage() {
  const today = localDay();
  const monthAgo = localDay(-30);
  const [from, setFrom] = useState(monthAgo);
  const [to, setTo] = useState(today);
  const [summary, setSummary] = useState<SiteAnalyticsSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { summary: s } = await siteAnalytics(from, to);
      setSummary(s);
    } catch (e) {
      setError(e instanceof ApiError && e.status === 403 ? e.message : (e as Error).message);
      setSummary(null);
    } finally {
      setLoading(false);
    }
  }, [from, to]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div>
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-surface-900">Site analytics</h1>
          <p className="mt-1 text-sm text-surface-500">
            Traffic and conversions on the public site. Collected first-party, with no cookie and no IP address stored.
          </p>
        </div>
        <div className="flex items-end gap-2">
          <label className="text-xs font-medium text-surface-500">
            From
            <input type="date" className="field mt-1 py-1.5 text-sm" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="text-xs font-medium text-surface-500">
            To
            <input type="date" className="field mt-1 py-1.5 text-sm" value={to} min={from} max={today} onChange={(e) => setTo(e.target.value)} />
          </label>
        </div>
      </header>

      {error && <p className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {loading && <p className="flex items-center gap-2 text-sm text-surface-400"><Loader2 size={14} className="animate-spin" /> Loading…</p>}

      {summary && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Metric icon={<Users size={18} />} label="Visitors" value={summary.visitors} hint={`${summary.pageViews} page views`} />
            <Metric icon={<MousePointerClick size={18} />} label="Demo requests" value={summary.demoRequests} hint={`${summary.contactRequests} contact messages`} />
            <Metric icon={<Percent size={18} />} label="Conversion rate" value={`${summary.conversionRate}%`} hint="form submissions ÷ visitors" />
            <Metric icon={<TrendingUp size={18} />} label="Abandoned forms" value={summary.formAbandonments} hint="engaged, never submitted" />
          </div>

          {summary.visitors === 0 && (
            <div className="mt-5 rounded-xl border border-dashed border-surface-300 bg-surface-50 p-5 text-sm text-surface-600">
              <p className="font-medium">No events recorded in this period.</p>
              <p className="mt-1 text-surface-500">
                That is not necessarily an absence of traffic. Measurement only runs for visitors who accepted the
                cookie banner — which is the commitment the privacy policy makes — so this figure counts consenting
                visitors, not all of them.
              </p>
            </div>
          )}

          <div className="mt-6 grid gap-5 lg:grid-cols-2">
            <Table
              icon={<Megaphone size={16} />}
              title="Acquisition sources"
              cols={['Source', 'Visitors']}
              rows={summary.sources.map((s) => [s.source, String(s.visitors)])}
              empty="No source recorded."
            />
            <Table
              icon={<FileText size={16} />}
              title="Most viewed pages"
              cols={['Page', 'Views']}
              rows={summary.topPages.map((p) => [p.path, String(p.views)])}
              empty="No page view recorded."
            />
            <Table
              icon={<Megaphone size={16} />}
              title="Campaigns"
              cols={['Campaign', 'Visitors', 'Conversions']}
              rows={summary.campaigns.map((c) => [c.campaign, String(c.visitors), String(c.conversions)])}
              empty="No campaign traffic — no visitor arrived with a utm_campaign parameter."
            />
            <Table
              icon={<Users size={16} />}
              title="Languages and countries"
              cols={['Locale', 'Visitors']}
              rows={[
                ...summary.languages.map((l) => [`lang: ${l.language}`, String(l.visitors)] as [string, string]),
                ...summary.countries.map((c) => [`country: ${c.country}`, String(c.visitors)] as [string, string]),
              ]}
              empty="No locale recorded."
            />
          </div>

          <div className="mt-5">
            <Table
              icon={<TrendingUp size={16} />}
              title="All events"
              cols={['Event', 'Count']}
              rows={summary.events.map((e) => [e.event, String(e.count)])}
              empty="No events."
            />
          </div>
        </>
      )}
    </div>
  );
}

function Metric({ icon, label, value, hint }: { icon: React.ReactNode; label: string; value: string | number; hint?: string }) {
  return (
    <div className="card">
      <div className="flex items-center gap-2 text-surface-500">
        <span className="grid h-8 w-8 place-items-center rounded-lg bg-brand-50 text-brand-600">{icon}</span>
        <span className="text-sm font-medium">{label}</span>
      </div>
      <div className="mt-3 text-3xl font-bold tracking-tight text-surface-900">{value}</div>
      {hint && <div className="mt-1 text-xs text-surface-400">{hint}</div>}
    </div>
  );
}

function Table({
  icon,
  title,
  cols,
  rows,
  empty,
}: {
  icon: React.ReactNode;
  title: string;
  cols: string[];
  rows: [string, ...string[]][] | string[][];
  empty: string;
}) {
  return (
    <div className="card">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-surface-700">{icon} {title}</h2>
      {rows.length === 0 ? (
        <p className="mt-3 text-sm text-surface-400">{empty}</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[20rem] text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wide text-surface-400">
              {cols.map((c) => <th key={c} className="pb-2 font-medium">{c}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-surface-100">
            {rows.map((r, i) => (
              <tr key={i}>
                {r.map((cell, j) => (
                  <td key={j} className={`py-1.5 ${j === 0 ? 'truncate text-surface-700' : 'tabular-nums text-surface-900'}`}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
    </div>
  );
}
