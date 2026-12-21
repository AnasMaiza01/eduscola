import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check, Images, MonitorPlay } from 'lucide-react';
import { MarketingPage, Section } from '../../components/marketing/PageShell';
import { Button } from '../../components/ui/Button';
import { MARKETING_MODULES, MarketingModule } from '../../marketing/modules';
import { useI18n } from '../../i18n';

/**
 * PUBLIC /explorer — "Explorer la plateforme", the hero's secondary call.
 *
 * WHAT THIS IS, AND WHY IT IS NOT A SANDBOX TENANT
 * ------------------------------------------------
 * The obvious version of this page is a link into a live demonstration tenant
 * with published credentials. That is a decision about the running platform,
 * not about the marketing site: an anonymous login published on the open web is
 * a permanent unauthenticated account on production infrastructure, and it is
 * Neivos's call to open one, not a side effect of a copy change. So this page
 * shows the product instead of handing out a key to it.
 *
 * EVERY IMAGE HERE IS A REAL CAPTURE of the running application, produced by
 * scripts/capture-screenshots.mjs against a seeded institution — the same
 * source the /modules page uses. Nothing on this page is a mockup, and a module
 * without a capture is simply absent from the tour rather than illustrated with
 * a neighbour's screen.
 *
 * Copy goes through `t()` (validated French in i18n/locales/fr/marketing.ts),
 * module texts included: they are our catalogue (marketing/modules.ts), not records.
 */

/** The tour: production modules that actually have a capture on disk. */
const TOUR: MarketingModule[] = MARKETING_MODULES.filter((m) => m.status === 'live' && m.screenshot !== null);

export function ExplorePage() {
  const { t } = useI18n();
  const [active, setActive] = useState(TOUR[0]?.key ?? '');
  const current = TOUR.find((m) => m.key === active) ?? TOUR[0];

  return (
    <MarketingPage
      eyebrow={t('Guided tour')}
      title={t('Explore the platform')}
      intro={t('Screen by screen, the interface your teams would work in every day. Every image below is a capture of the running application, not a mockup.')}
      seoTitle={t('Explore the EduScola platform')}
      seoDescription={t('A guided tour of the EduScola interface, module by module, illustrated with real captures of the running application.')}
      url="/explorer"
    >
      <Section
        title={t('Choose a module')}
        lead={t('Pick a module on the left to see the screen it opens on and what can be done from it.')}
      >
        <div className="grid gap-6 lg:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]">
          {/* The picker. A plain scrollable list rather than tabs: fifteen
              modules would either wrap into an unreadable tab bar or force a
              horizontal scroller that hides half of them on a phone. */}
          <nav aria-label={t('Modules')} className="flex gap-2 overflow-x-auto pb-2 lg:flex-col lg:overflow-visible lg:pb-0">
            {TOUR.map((m) => {
              const selected = current?.key === m.key;
              return (
                <button
                  key={m.key}
                  type="button"
                  onClick={() => setActive(m.key)}
                  aria-current={selected ? 'true' : undefined}
                  className={`shrink-0 rounded-lg px-3 py-2 text-start text-sm font-medium transition lg:shrink ${
                    selected
                      ? 'bg-brand-600 text-white'
                      : 'bg-surface-100 text-surface-600 hover:bg-surface-200 dark:bg-surface-800 dark:text-surface-300'
                  }`}
                >
                  {t(m.title)}
                </button>
              );
            })}
          </nav>

          {current && (
            <div>
              <figure className="overflow-hidden rounded-xl border border-surface-200 bg-white dark:border-surface-800 dark:bg-surface-900">
                <Screenshot module={current} />
                <figcaption className="border-t border-surface-200 px-4 py-3 text-xs text-surface-500 dark:border-surface-800 dark:text-surface-400">
                  {t('{module}: captured in the running application.', { module: t(current.title) })}
                </figcaption>
              </figure>
              <p className="mt-4 text-sm text-surface-600 dark:text-surface-300">{t(current.summary)}</p>
              <ul className="mt-4 grid gap-2 sm:grid-cols-2">
                {current.features.map((f) => (
                  <li key={f} className="flex items-start gap-2 text-sm text-surface-600 dark:text-surface-300">
                    <Check size={16} className="mt-0.5 shrink-0 text-brand-600" /> {t(f)}
                  </li>
                ))}
              </ul>
              <Link
                to="/modules"
                className="mt-5 inline-flex items-center text-sm font-semibold text-brand-600 hover:text-brand-700 dark:text-brand-400"
              >
                {t('See this module in detail')} <ArrowRight size={16} className="ms-1.5" />
              </Link>
            </div>
          )}
        </div>
      </Section>

      <Section title={t('Want to try it with your own data?')}>
        <div className="card">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-300">
                <MonitorPlay size={18} />
              </span>
              <p className="text-sm text-surface-600 dark:text-surface-300">
                {t('A demonstration is given live by a person, on the modules that concern your establishment. There is no public test account: an anonymous login published on the open web would be a permanent unauthenticated account on the production platform.')}
              </p>
            </div>
            <Link to="/demo" className="shrink-0">
              <Button size="lg" variant="outline" className="w-full sm:w-auto">
                {t('Request a demonstration')}
              </Button>
            </Link>
          </div>
        </div>
      </Section>

      <Section title={t('Every module, in writing')}>
        <div className="card">
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-300">
              <Images size={18} />
            </span>
            <div>
              <p className="text-sm text-surface-600 dark:text-surface-300">
                {t('The module catalogue lists what each one covers, who uses it, what it changes for the institution, and says plainly which modules are still on the roadmap.')}
              </p>
              <Link
                to="/modules"
                className="mt-3 inline-block text-sm font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400"
              >
                {t('Open the module catalogue')}
              </Link>
            </div>
          </div>
        </div>
      </Section>
    </MarketingPage>
  );
}

/**
 * WebP variants come from scripts/optimize-screenshots.mjs (a `-720` file for
 * small screens plus a full-size one); the PNG is the fallback. Same shape as
 * the /modules page — see its note on why the responsive sources matter here.
 */
function Screenshot({ module: m }: { module: MarketingModule }) {
  const { t } = useI18n();
  const base = (m.screenshot ?? '').replace(/\.png$/, '');
  return (
    <picture>
      <source type="image/webp" media="(max-width: 640px)" srcSet={`/screenshots/${base}-720.webp`} />
      <source type="image/webp" srcSet={`/screenshots/${base}.webp`} />
      <img
        src={`/screenshots/${m.screenshot}`}
        alt={t('The {module} screen of EduScola', { module: t(m.title) })}
        loading="lazy"
        className="w-full"
      />
    </picture>
  );
}
