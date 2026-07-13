import { Link } from 'react-router-dom';
import { Target, Heart, Sparkles, ShieldCheck, ArrowRight } from 'lucide-react';
import { MarketingLayout } from '../../components/MarketingLayout';
import { Seo } from '../../components/Seo';

const VALUES = [
  { icon: <Target size={22} />, title: 'Purpose-built for schools', body: 'Every feature is designed around how institutions actually run — admissions, academics, and administration in one connected platform.' },
  { icon: <Heart size={22} />, title: 'Student-first', body: 'We measure success by student outcomes. Our tools free educators from busywork so they can focus on teaching.' },
  { icon: <ShieldCheck size={22} />, title: 'Secure &amp; private', body: 'Multi-tenant isolation, role-based access, and data protection are built into the foundation — not bolted on.' },
  { icon: <Sparkles size={22} />, title: 'Always improving', body: 'A modular, plugin-based architecture means new capabilities ship continuously without disrupting your workflow.' },
];

/** PUBLIC /about — the marketing "about us" page. */
export function AboutPage() {
  return (
    <MarketingLayout>
      <Seo title="About" description="Learn about eduscola's mission to modernize how schools run." url="/about" />

      <section className="border-b border-surface-200 bg-surface-50 dark:border-surface-800 dark:bg-surface-900/40">
        <div className="mx-auto max-w-4xl px-4 py-20 text-center">
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">The operating system for modern schools</h1>
          <p className="mx-auto mt-4 max-w-2xl text-lg text-surface-500">
            eduscola brings admissions, academics, and administration together in one place — so your team spends less time on
            paperwork and more time on what matters: students.
          </p>
        </div>
      </section>

      <section className="mx-auto max-w-5xl px-4 py-16">
        <div className="grid gap-6 sm:grid-cols-2">
          {VALUES.map((v) => (
            <div key={v.title} className="rounded-2xl border border-surface-200 bg-white p-6 dark:border-surface-800 dark:bg-surface-900">
              <div className="grid h-12 w-12 place-items-center rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-300">{v.icon}</div>
              <h2 className="mt-4 text-lg font-semibold" dangerouslySetInnerHTML={{ __html: v.title }} />
              <p className="mt-2 text-sm text-surface-500" dangerouslySetInnerHTML={{ __html: v.body }} />
            </div>
          ))}
        </div>

        <div className="mt-14 flex flex-col items-center gap-4 rounded-3xl bg-gradient-to-br from-brand-600 to-brand-800 p-10 text-center text-white">
          <h2 className="text-2xl font-bold tracking-tight">Ready to see eduscola in action?</h2>
          <p className="max-w-lg text-white/80">Explore our programs, read the latest from our community, or start an application today.</p>
          <div className="mt-2 flex flex-wrap justify-center gap-3">
            <Link to="/programs" className="rounded-lg bg-white px-5 py-2.5 text-sm font-semibold text-brand-700 hover:bg-white/90">Browse programs</Link>
            <Link to="/apply" className="inline-flex items-center gap-1.5 rounded-lg border border-white/40 px-5 py-2.5 text-sm font-semibold text-white hover:bg-white/10">
              Apply now <ArrowRight size={16} />
            </Link>
          </div>
        </div>
      </section>
    </MarketingLayout>
  );
}
