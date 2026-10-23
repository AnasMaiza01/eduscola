import { useEffect, useState } from 'react';
import { Loader2, Search, GraduationCap } from 'lucide-react';
import { apiGetPrograms, Program } from '../../api';
import { MarketingLayout } from '../../components/MarketingLayout';
import { ProgramCard } from '../../components/ProgramCard';
import { Seo } from '../../components/Seo';
import { useI18n } from '../../i18n';

/** PUBLIC /programs — the marketing listing of all academic programs. */
export function ProgramsPublicPage() {
  const { t } = useI18n();
  const [programs, setPrograms] = useState<Program[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    apiGetPrograms()
      .then((p) => alive && (setPrograms(p), setError(null)))
      .catch((e) => {
        if (!alive) return;
        // On the apex origin there is no institution to read from, and the
        // gateway says so ("unable to resolve institution — send an
        // X-Tenant-Code header…"). That is an empty catalogue for a visitor,
        // not an error to print verbatim on a public page.
        const msg = (e as Error).message;
        if (/unable to resolve institution/i.test(msg)) { setError(null); return; }
        setError(msg);
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, []);

  const q = search.trim().toLowerCase();
  const filtered = q ? programs.filter((p) => p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q)) : programs;

  return (
    <MarketingLayout>
      <Seo title={t('Programs')} description={t('Explore our academic programs and find the track that fits your goals.')} url="/programs" />

      <section className="border-b border-surface-200 bg-surface-50 dark:border-surface-800 dark:bg-surface-900/40">
        <div className="mx-auto max-w-6xl px-4 py-16 text-center">
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{t('Our Programs')}</h1>
          <p className="mx-auto mt-3 max-w-xl text-surface-500">{t("Discover academic tracks designed to prepare you for what's next. Search below to find the right fit.")}</p>
          <div className="mx-auto mt-6 flex max-w-md items-center gap-2 rounded-xl border border-surface-200 bg-white px-3 py-2.5 dark:border-surface-800 dark:bg-surface-900">
            <Search size={16} className="text-surface-400" />
            <input
              className="w-full border-0 bg-transparent text-sm focus:outline-none focus:ring-0"
              placeholder={t('Search programs by name or code…')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-14">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-20 text-surface-500">
            <Loader2 size={20} className="animate-spin" /> {t('Loading programs…')}
          </div>
        ) : error ? (
          <p className="rounded-lg bg-red-50 px-4 py-3 text-center text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center gap-3 py-20 text-center text-surface-500">
            <GraduationCap size={32} className="text-surface-400" />
            <p>{q ? t('No programs match your search.') : t('No programs are published yet. Check back soon!')}</p>
          </div>
        ) : (
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {filtered.map((p) => (
              <ProgramCard key={p.id} program={p} />
            ))}
          </div>
        )}
      </section>
    </MarketingLayout>
  );
}
