import { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check } from 'lucide-react';
import { MarketingLayout } from '../MarketingLayout';
import { Seo } from '../Seo';
import { BreadcrumbStructuredData } from '../StructuredData';
import { useI18n } from '../../i18n';

/**
 * Shared furniture for the public content pages required by cahier des charges
 * §6 (Solution, Modules, Intelligence/Quality/Competencies, Migration, Partners,
 * Offers, Resources, About Neivos).
 *
 * Eight pages with the same skeleton is eight chances for them to drift apart —
 * different heading levels, different spacing, one that forgets the closing
 * call-to-action §7 asks for on every page. So the skeleton lives here once and
 * each page supplies only its content.
 *
 * Every text prop arrives ALREADY translated: the page passes `t('…')`, these
 * components never translate a prop. The legal pages are the deliberate
 * exception (French literals, see LegalNoticePage.tsx).
 */

export function MarketingPage({
  title,
  eyebrow,
  intro,
  seoTitle,
  seoDescription,
  url,
  children,
  cta = true,
}: {
  title: string;
  eyebrow?: string;
  intro: string;
  seoTitle?: string;
  seoDescription: string;
  url: string;
  children: ReactNode;
  /** §7 asks every page to end on a demonstration call. Off only where it would be absurd. */
  cta?: boolean;
}) {
  return (
    <MarketingLayout>
      <Seo title={seoTitle ?? title} description={seoDescription} url={url} />
      {/* §15 breadcrumbs. The trail matches the visible §6 menu position, so
          the markup and the navigation cannot disagree. */}
      <BreadcrumbStructuredData trail={[{ name: title, path: url }]} />
      <div className="border-b border-surface-200 bg-gradient-to-b from-brand-50/60 to-transparent dark:border-surface-800 dark:from-brand-500/5">
        <div className="mx-auto max-w-4xl px-4 py-16 text-center">
          {eyebrow && (
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-brand-600 dark:text-brand-400">{eyebrow}</p>
          )}
          {/* text-balance / text-pretty for the same reason as the homepage hero:
              these strings are longer in French, and an unbalanced centred
              heading with one orphaned word reads as a layout bug. */}
          <h1 className="mt-3 text-balance text-4xl font-bold tracking-tight sm:text-5xl">{title}</h1>
          <p className="mx-auto mt-4 max-w-2xl text-pretty text-lg text-surface-500 dark:text-surface-400">{intro}</p>
        </div>
      </div>
      <div className="mx-auto max-w-5xl px-4 py-14">{children}</div>
      {cta && <ClosingCta />}
    </MarketingLayout>
  );
}

/** The closing call at the foot of each page: register first, the §7 demonstration second. */
export function ClosingCta({ title, body }: { title?: string; body?: string }) {
  const { t } = useI18n();
  return (
    <div className="border-t border-surface-200 bg-surface-50 dark:border-surface-800 dark:bg-surface-900/50">
      <div className="mx-auto max-w-3xl px-4 py-14 text-center">
        <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">{title ?? t('Open your institution on EduScola')}</h2>
        <p className="mx-auto mt-3 max-w-xl text-surface-500 dark:text-surface-400">
          {body ??
            t('Choose a plan, pay online and your workspace is ready in minutes. A demonstration stays available if you prefer to see it first.')}
        </p>
        <div className="mt-7 flex flex-col justify-center gap-3 sm:flex-row">
          <Link to="/register" className="btn-primary justify-center">
            {t('Create your institution')}
            <ArrowRight size={16} className="ms-1.5" />
          </Link>
          <Link
            to="/demo"
            className="inline-flex items-center justify-center rounded-lg border border-surface-300 px-5 py-2.5 text-sm font-medium transition hover:bg-white dark:border-surface-700 dark:hover:bg-surface-800"
          >
            {t('Request a demonstration')}
          </Link>
        </div>
      </div>
    </div>
  );
}

export function Section({
  title,
  lead,
  children,
  id,
}: {
  title: string;
  lead?: string;
  children: ReactNode;
  id?: string;
}) {
  return (
    <section id={id} className="mb-14 scroll-mt-20 last:mb-0">
      <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">{title}</h2>
      {lead && <p className="mt-3 max-w-3xl text-surface-500 dark:text-surface-400">{lead}</p>}
      <div className="mt-6">{children}</div>
    </section>
  );
}

export function CardGrid({ children, cols = 3 }: { children: ReactNode; cols?: 2 | 3 | 4 }) {
  const c = { 2: 'sm:grid-cols-2', 3: 'sm:grid-cols-2 lg:grid-cols-3', 4: 'sm:grid-cols-2 lg:grid-cols-4' }[cols];
  return <div className={`grid gap-5 ${c}`}>{children}</div>;
}

export function InfoCard({
  title,
  body,
  icon,
  footer,
}: {
  title: string;
  body: string;
  icon?: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="card h-full">
      {icon && (
        <span className="grid h-10 w-10 place-items-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-300">
          {icon}
        </span>
      )}
      <h3 className={`text-base font-semibold ${icon ? 'mt-3' : ''}`}>{title}</h3>
      <p className="mt-2 text-sm text-surface-500 dark:text-surface-400">{body}</p>
      {footer && <div className="mt-3">{footer}</div>}
    </div>
  );
}

export function CheckList({ items }: { items: string[] }) {
  return (
    <ul className="space-y-2">
      {items.map((i) => (
        <li key={i} className="flex items-start gap-2.5 text-sm text-surface-600 dark:text-surface-300">
          <Check size={16} className="mt-0.5 shrink-0 text-brand-600 dark:text-brand-400" />
          <span>{i}</span>
        </li>
      ))}
    </ul>
  );
}

/** A numbered process step — used by the migration journey and the how-it-works flows. */
export function Step({ n, title, body }: { n: number; title: string; body: string }) {
  return (
    <div className="flex gap-4">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-brand-600 text-sm font-semibold text-white">
        {n}
      </span>
      <div>
        <h3 className="text-base font-semibold">{title}</h3>
        <p className="mt-1 text-sm text-surface-500 dark:text-surface-400">{body}</p>
      </div>
    </div>
  );
}

/**
 * A placeholder shown where content genuinely does not exist yet, instead of
 * inventing it. Used by the Partners page (no authorised logos), the Resources
 * page (no guides published) and any module without a capture.
 *
 * The site has already had one round of fabricated content removed; an obviously
 * empty section is a smaller problem than a plausible fiction, and it is the
 * kind of gap that gets filled precisely because it is visible.
 */
export function NotYetAvailable({ title, body }: { title: string; body: string }) {
  return (
    <div className="rounded-xl border border-dashed border-surface-300 bg-surface-50/60 p-6 text-center dark:border-surface-700 dark:bg-surface-900/40">
      <p className="text-sm font-semibold text-surface-700 dark:text-surface-200">{title}</p>
      <p className="mx-auto mt-1.5 max-w-xl text-sm text-surface-500 dark:text-surface-400">{body}</p>
    </div>
  );
}
