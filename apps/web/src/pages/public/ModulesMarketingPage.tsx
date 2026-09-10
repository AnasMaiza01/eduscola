import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ImageOff } from 'lucide-react';
import { MarketingPage } from '../../components/marketing/PageShell';
import { MARKETING_MODULES, MarketingModule, LIVE_MODULE_COUNT } from '../../marketing/modules';

/**
 * PUBLIC /modules — "Page Modules" (cahier des charges §7).
 *
 * §7 requires SIX elements for every module: a short presentation, the users
 * concerned, the main features, the expected benefits, a visual or screenshot,
 * and a call to a demonstration. All six are rendered below for each entry in
 * MARKETING_MODULES, which is where the content lives.
 *
 * Two honesty rules are enforced structurally rather than by good intentions:
 *
 *  1. A module with `status: 'roadmap'` is badged as such and cannot be mistaken
 *     for something you can buy today. §7 forbids presenting anything as
 *     operational before validation.
 *  2. A module with no screenshot says so. The alternative — reusing a
 *     neighbouring module's capture because the grid looks better with a picture
 *     in every cell — would put a screenshot of the wrong feature under the
 *     wrong heading, which is a lie told by layout.
 */
export function ModulesMarketingPage() {
  const roadmapCount = MARKETING_MODULES.length - LIVE_MODULE_COUNT;
  return (
    <MarketingPage
      eyebrow="Functional coverage"
      title="Modules"
      intro={`${LIVE_MODULE_COUNT} modules in production, covering the academic, administrative, pedagogical, financial and quality life of an institution. Availability depends on the offer chosen.`}
      seoTitle="Modules"
      seoDescription="The functional coverage of EduScola: student records, planning, assessment and deliberation, finance, documents, online learning, competencies, quality, internships and administration."
      url="/modules"
    >
      <p className="-mt-4 mb-8 text-sm text-surface-500 dark:text-surface-400">
        {/* Whole sentences, one text node each: the catalogue translator keys on
            a text node's full content, and "{One further module is} announced…"
            was two nodes, neither of which matched anything — the sentence
            stayed English on the French page. */}
        {roadmapCount === 1 && 'One further module is announced on the roadmap and marked as such below: nothing on this page is presented as available before it is.'}
        {roadmapCount > 1 && (
          <>
            {roadmapCount}{' '}
            further modules are announced on the roadmap and marked as such below: nothing on this page is presented as available before it is.
          </>
        )}
      </p>
      <div className="space-y-6">
        {MARKETING_MODULES.map((m) => (
          <ModuleCard key={m.key} module={m} />
        ))}
      </div>
    </MarketingPage>
  );
}

function ModuleCard({ module: m }: { module: MarketingModule }) {
  return (
    <article className="overflow-hidden rounded-2xl border border-surface-200 bg-white dark:border-surface-800 dark:bg-surface-900/40">
      <div className="grid gap-0 lg:grid-cols-[1.15fr_1fr]">
        <div className="p-6 sm:p-7">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-xl font-bold tracking-tight">{m.title}</h2>
            {m.status === 'roadmap' && (
              <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
                On the roadmap
              </span>
            )}
          </div>
          <p className="mt-3 text-sm text-surface-600 dark:text-surface-300">{m.summary}</p>

          <div className="mt-5 grid gap-5 sm:grid-cols-2">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-surface-400">Main features</h3>
              <ul className="mt-2 space-y-1.5 text-sm text-surface-600 dark:text-surface-300">
                {m.features.map((f) => (
                  <li key={f} className="flex gap-2">
                    <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-brand-500" />
                    {f}
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-surface-400">Expected benefits</h3>
              <ul className="mt-2 space-y-1.5 text-sm text-surface-600 dark:text-surface-300">
                {m.benefits.map((b) => (
                  <li key={b} className="flex gap-2">
                    <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-accent-500" />
                    {b}
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="mt-5">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-surface-400">Users concerned</h3>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {m.users.map((u) => (
                <span
                  key={u}
                  className="rounded-full bg-surface-100 px-2.5 py-0.5 text-xs font-medium text-surface-600 dark:bg-surface-800 dark:text-surface-300"
                >
                  {u}
                </span>
              ))}
            </div>
          </div>

          <Link
            to={`/demo?module=${encodeURIComponent(m.key)}`}
            className="mt-6 inline-flex items-center text-sm font-semibold text-brand-600 hover:text-brand-700 dark:text-brand-400"
          >
            See this module in a demonstration
            <ArrowRight size={15} className="ml-1.5" />
          </Link>
        </div>

        <div className="border-t border-surface-200 bg-surface-50 p-4 dark:border-surface-800 dark:bg-surface-900/60 lg:border-l lg:border-t-0">
          <ModuleVisual module={m} />
        </div>
      </div>
    </article>
  );
}

/**
 * The §7 "visuel ou capture d'écran". Real captures come from
 * scripts/capture-screenshots.mjs, which drives the actual application against a
 * seeded demonstration institution — so what is shown is the product, and only
 * the data is fictional.
 *
 * `loading="lazy"` matters here: seventeen full-width screenshots on one page is
 * megabytes, and the reader sees two of them at a time.
 */
function ModuleVisual({ module: m }: { module: MarketingModule }) {
  const [failed, setFailed] = useState(false);
  if (!m.screenshot || failed) {
    return (
      <div className="grid h-full min-h-[220px] place-items-center rounded-xl border border-dashed border-surface-300 p-6 text-center dark:border-surface-700">
        <div>
          <ImageOff size={22} className="mx-auto text-surface-300 dark:text-surface-600" />
          <p className="mt-2 text-xs text-surface-400">
            {m.status === 'roadmap'
              ? 'No screenshot: this module is not in production yet.'
              : 'Screenshot to come for this module.'}
          </p>
        </div>
      </div>
    );
  }
  // WebP variants are produced by scripts/optimize-screenshots.mjs (67 % smaller
  // across the set). The PNG stays as the <img> fallback, so a browser without
  // WebP — and a build where the optimiser did not run — still shows the image.
  const base = m.screenshot.replace(/\.png$/, '');
  return (
    <picture>
      <source type="image/webp" media="(max-width: 640px)" srcSet={`/screenshots/${base}-720.webp`} />
      <source type="image/webp" srcSet={`/screenshots/${base}.webp`} />
      <img
        src={`/screenshots/${m.screenshot}`}
        alt={`${m.title}: screenshot of the EduScola interface`}
        loading="lazy"
        decoding="async"
        width={1440}
        height={900}
        onError={() => setFailed(true)}
        className="h-auto w-full rounded-xl border border-surface-200 shadow-sm dark:border-surface-800"
      />
    </picture>
  );
}
