import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Loader2, GraduationCap, Users, Clock, BookMarked, ArrowLeft, ArrowRight } from 'lucide-react';
import { apiGetProgramByCode, Program } from '../../api';
import { MarketingLayout } from '../../components/MarketingLayout';
import { Seo } from '../../components/Seo';

/** PUBLIC /programs/:code — a single program's detail page (SEO-optimized). */
export function ProgramDetailPage() {
  const { code = '' } = useParams();
  const [program, setProgram] = useState<Program | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    apiGetProgramByCode(code)
      .then((p) => alive && setProgram(p))
      .catch((e) => alive && setError((e as Error).message))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [code]);

  return (
    <MarketingLayout>
      {program ? (
        <Seo
          title={program.name}
          description={program.description ?? `Learn about the ${program.name} program at eduscola.`}
          url={`/programs/${program.code}`}
        />
      ) : (
        <Seo title="Program" url={`/programs/${code}`} noindex />
      )}

      <div className="mx-auto max-w-4xl px-4 py-10">
        <Link to="/programs" className="inline-flex items-center gap-1.5 text-sm font-medium text-surface-500 hover:text-surface-900 dark:hover:text-white">
          <ArrowLeft size={15} /> All programs
        </Link>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-24 text-surface-500">
            <Loader2 size={20} className="animate-spin" /> Loading…
          </div>
        ) : error || !program ? (
          <div className="flex flex-col items-center gap-3 py-24 text-center">
            <GraduationCap size={32} className="text-surface-400" />
            <h1 className="text-xl font-bold">Program not found</h1>
            <p className="text-surface-500">{error ?? 'This program may have been removed.'}</p>
            <Link to="/programs" className="btn-primary mt-2">Browse programs</Link>
          </div>
        ) : (
          <article className="mt-6">
            <div className="flex items-center gap-4">
              <div className="grid h-16 w-16 place-items-center rounded-2xl bg-brand-600 text-white">
                <GraduationCap size={30} />
              </div>
              <div>
                <span className="rounded-full bg-surface-100 px-2.5 py-1 font-mono text-xs uppercase tracking-wide text-surface-500 dark:bg-surface-800">{program.code}</span>
                <h1 className="mt-2 text-3xl font-bold tracking-tight">{program.name}</h1>
              </div>
            </div>

            <div className="mt-8 grid gap-4 sm:grid-cols-3">
              <Stat icon={<Clock size={18} />} label="Duration" value={`${program.durationYears} year${program.durationYears > 1 ? 's' : ''}`} />
              <Stat icon={<Users size={18} />} label="Enrolled students" value={String(program.studentCount)} />
              <Stat icon={<BookMarked size={18} />} label="Courses" value={String(program.courseCount)} />
            </div>

            <div className="prose mt-8 max-w-none dark:prose-invert">
              <h2 className="text-xl font-semibold">About this program</h2>
              <p className="whitespace-pre-line text-surface-600 dark:text-surface-300">
                {program.description || 'Full program details are coming soon. Reach out to our admissions team to learn more about the curriculum, entry requirements, and career outcomes.'}
              </p>
            </div>

            <div className="mt-10 flex flex-wrap gap-3 rounded-2xl border border-surface-200 bg-surface-50 p-6 dark:border-surface-800 dark:bg-surface-900/40">
              <div className="flex-1">
                <h3 className="text-lg font-semibold">Ready to join {program.name}?</h3>
                <p className="mt-1 text-sm text-surface-500">Start your application today — it only takes a few minutes.</p>
              </div>
              <Link to={`/apply?program=${encodeURIComponent(program.code)}`} className="btn-primary self-center">
                Apply Now <ArrowRight size={16} className="ml-1.5" />
              </Link>
            </div>
          </article>
        )}
      </div>
    </MarketingLayout>
  );
}

function Stat({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="rounded-xl border border-surface-200 bg-white p-4 dark:border-surface-800 dark:bg-surface-900">
      <div className="flex items-center gap-2 text-surface-400">{icon}<span className="text-xs font-medium uppercase tracking-wide">{label}</span></div>
      <p className="mt-1.5 text-2xl font-bold tracking-tight">{value}</p>
    </div>
  );
}
