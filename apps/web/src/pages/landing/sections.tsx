import { KeyboardEvent, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check, Handshake, Minus, Sparkles } from 'lucide-react';
import { useI18n } from '../../i18n';
import { ContactSection } from '../../components/ContactSection';
import {
  AUDIENCES,
  DEFINITION_FACTS,
  DIAGRAM_OWN,
  DIAGRAM_TENANTS,
  FAQS,
  HOW_STEPS,
  INSTITUTION_TYPES,
  MIGRATION_STEPS,
  MODULE_GROUPS,
  PLANS,
  PROBLEMS,
  ROADMAP_MODULE,
  SECURITY,
  TENANCY,
  TOUR,
  USE_CASE_AFTER,
  USE_CASE_BEFORE,
  type ModuleGroup,
} from './content';
import { BrowserFrame, SectionHead, Shot, WRAP } from './ui';
import { FaqStructuredData } from '../../components/StructuredData';

/**
 * The home page's sections below the hero, in reading order. Each one has a
 * different job and, on purpose, a different composition: a definition, a numbered
 * list, a comparison, a tour, grouped panels, a role switcher, a diagram… A page of
 * identical card grids is what this replaced.
 *
 * Content lives in ./content.ts. Nothing here is hidden until a script runs: the
 * reveal is CSS-only (index.css `.reveal`), and the panels a visitor has not
 * selected are in the HTML with `hidden`, so the prerendered page carries all of it.
 */

/** Arrow-key movement inside a tablist (the roving-tabindex pattern). */
function useTabKeys(count: number, active: number, select: (i: number) => void) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? count - 1 : step ? (active + step + count) % count : -1;
    if (next < 0) return;
    e.preventDefault();
    select(next);
    refs.current[next]?.focus();
  };
  return { refs, onKeyDown };
}

// ── What is EduScola? ────────────────────────────────────────────────────────
/**
 * The page's definition. Written to be lifted whole: a question as the heading, the
 * answer as the first sentence under it, then four facts each of which stands on its
 * own. This is what an answer engine quotes, so it says ERP, says who it is for, and
 * names the publisher.
 */
export function Definition() {
  const { t } = useI18n();
  return (
    <section id="what-is-eduscola" className="scroll-mt-20 py-20 sm:py-28">
      <div className={`${WRAP} grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:gap-20`}>
        <div className="reveal">
          <p className="site-eyebrow">{t('In one sentence')}</p>
          <h2 className="mt-3 text-3xl font-semibold tracking-[-0.02em] sm:text-4xl">{t('What is EduScola?')}</h2>
          <p className="mt-6 text-pretty text-2xl font-medium leading-snug tracking-[-0.01em] text-navy-900 sm:text-[1.75rem]">
            {t('EduScola is a SaaS educational ERP for higher education and vocational training institutions. It brings academic, pedagogical, administrative, financial and decision-making management into one platform.')}
          </p>
          <Link to="/solution" className="mt-8 inline-flex items-center gap-1.5 font-semibold text-brand-700 hover:text-brand-800">
            {t('Discover the solution')} <ArrowRight size={18} aria-hidden="true" />
          </Link>
        </div>
        <dl className="reveal divide-y divide-navy-100 border-y border-navy-100">
          {DEFINITION_FACTS.map((f) => (
            <div key={f.term} className="grid grid-cols-1 gap-1 py-5 sm:grid-cols-[11rem_1fr] sm:gap-6">
              <dt className="text-sm font-semibold text-navy-900">{t(f.term)}</dt>
              <dd className="text-navy-600">{t(f.answer)}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

// ── The institutions' problems (§7 Zone 3) ───────────────────────────────────
export function Problems() {
  const { t } = useI18n();
  return (
    <section id="problems" className="site-dark scroll-mt-20 bg-navy-950 py-20 text-white sm:py-28">
      <div className={`${WRAP} grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] lg:gap-20`}>
        <SectionHead
          className="lg:sticky lg:top-28 lg:self-start"
          eyebrow={t('The starting point')}
          title={t('What institutions tell us')}
          lead={t('Seven problems, in almost every conversation. They are symptoms of one cause: the information lives in as many places as there are services.')}
        />
        <ol className="divide-y divide-white/10 border-y border-white/10">
          {PROBLEMS.map((p, i) => (
            <li key={p} className="reveal flex items-baseline gap-5 py-5 sm:gap-8 sm:py-6">
              <span className="font-mono text-sm tabular-nums text-brand-400" aria-hidden="true">
                {String(i + 1).padStart(2, '0')}
              </span>
              <span className="text-lg text-navy-50 sm:text-xl">{t(p)}</span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

// ── What changes (the outcomes) ──────────────────────────────────────────────
/** AN ILLUSTRATION, NOT A CASE STUDY — the lead says so, and no figure is reported. */
export function Outcomes() {
  const { t, rich } = useI18n();
  return (
    <section id="outcomes" className="scroll-mt-20 py-20 sm:py-28">
      <div className={WRAP}>
        <SectionHead
          align="center"
          eyebrow={t('Use case')}
          title={t('What changes, concretely')}
          lead={t('An illustrative example of a situation institutions describe to us. It is not a customer case study and reports no measured result.')}
        />
        <div className="reveal mt-12 overflow-hidden rounded-3xl ring-1 ring-navy-100 lg:grid lg:grid-cols-2">
          <div className="bg-navy-50 p-8 sm:p-12">
            <p className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-xs font-semibold text-navy-600 ring-1 ring-navy-100">
              <Sparkles size={13} aria-hidden="true" /> {t('Example: a training centre')}
            </p>
            <h3 className="mt-6 text-sm font-semibold uppercase tracking-[0.14em] text-navy-500">{t('Before')}</h3>
            <ul className="mt-5 space-y-4">
              {USE_CASE_BEFORE.map((b) => (
                <li key={b} className="flex items-start gap-3 text-navy-600">
                  <Minus size={18} className="mt-1 shrink-0 text-navy-400" aria-hidden="true" /> {t(b)}
                </li>
              ))}
            </ul>
          </div>
          <div className="site-dark relative isolate overflow-hidden bg-navy-950 p-8 text-white sm:p-12">
            <div
              aria-hidden="true"
              className="absolute -end-24 -top-24 -z-10 h-72 w-72 rounded-full bg-brand-500/25 blur-3xl"
            />
            <h3 className="text-sm font-semibold uppercase tracking-[0.14em] text-brand-400 lg:mt-[3.25rem]">{t('With EduScola')}</h3>
            <ul className="mt-5 space-y-4">
              {USE_CASE_AFTER.map((b) => (
                <li key={b} className="flex items-start gap-3 text-lg text-navy-50">
                  <Check size={20} className="mt-1 shrink-0 text-brand-400" aria-hidden="true" /> {t(b)}
                </li>
              ))}
            </ul>
          </div>
        </div>
        <p className="reveal mx-auto mt-8 max-w-3xl text-center text-navy-600">
          {rich(
            '<strong>Intended outcome:</strong> management centralised in one place, and a clearer view of what is actually happening in the institution.',
            { strong: (c) => <strong className="font-semibold text-navy-900">{c}</strong> },
          )}
        </p>
      </div>
    </section>
  );
}

// ── Product tour ─────────────────────────────────────────────────────────────
/**
 * The product itself, large. Six stops, each a real capture of the running
 * application. The list of stops (title + what it does) is always in the page; only
 * the picture changes with the selection.
 */
export function ProductTour() {
  const { t } = useI18n();
  const [active, setActive] = useState(0);
  const id = useId();
  const { refs, onKeyDown } = useTabKeys(TOUR.length, active, setActive);
  const stop = TOUR[active];
  return (
    <section id="in-action" className="scroll-mt-20 bg-navy-50 py-20 sm:py-28">
      <div className={WRAP}>
        <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <SectionHead
            eyebrow={t('See it working')}
            title={t('Discover EduScola in action')}
            lead={t('One platform to centralise the academic, administrative and financial management of your institution.')}
          />
          <Link to="/explorer" className="site-btn-secondary shrink-0 self-start lg:self-auto">
            {t('Explore the platform')} <ArrowRight size={18} aria-hidden="true" />
          </Link>
        </div>

        <div className="mt-12 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,21rem)_minmax(0,1fr)] lg:gap-10">
          <div
            role="tablist"
            aria-label={t('Product tour')}
            aria-orientation="vertical"
            onKeyDown={onKeyDown}
            className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-1 lg:mx-0 lg:flex-col lg:gap-1 lg:overflow-visible lg:px-0 lg:pb-0"
          >
            {TOUR.map((s, i) => {
              const on = i === active;
              return (
                <button
                  key={s.shot}
                  ref={(el) => (refs.current[i] = el)}
                  type="button"
                  role="tab"
                  id={`${id}-tab-${i}`}
                  aria-selected={on}
                  aria-controls={`${id}-panel`}
                  tabIndex={on ? 0 : -1}
                  onClick={() => setActive(i)}
                  className={
                    'group shrink-0 rounded-full px-4 py-2.5 text-start transition lg:rounded-2xl lg:px-5 lg:py-4 ' +
                    (on
                      ? 'bg-navy-950 text-white lg:bg-white lg:text-navy-900 lg:shadow-[0_0_0_1px_rgb(13_24_38/0.06),0_12px_30px_-12px_rgb(13_24_38/0.25)]'
                      : 'bg-white text-navy-700 ring-1 ring-navy-100 hover:text-navy-900 lg:bg-transparent lg:ring-0 lg:hover:bg-white/60')
                  }
                >
                  <span className="flex items-center gap-2.5 text-sm font-semibold lg:text-base">
                    <s.icon
                      size={18}
                      aria-hidden="true"
                      className={on ? 'text-brand-400 lg:text-brand-600' : 'text-navy-400 group-hover:text-navy-600'}
                    />
                    {t(s.title)}
                  </span>
                  <span className={'mt-1.5 hidden text-sm leading-relaxed lg:block ' + (on ? 'text-navy-600' : 'text-navy-500')}>
                    {t(s.body)}
                  </span>
                </button>
              );
            })}
          </div>

          <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${active}`} className="min-w-0">
            <BrowserFrame>
              {/* `key` restarts the fade when the stop changes; the first capture is
                  below the fold, so all of them are lazy. */}
              <div key={stop.shot} className="motion-safe:animate-fade-up">
                <Shot
                  name={stop.shot}
                  alt={t('Screenshot of the {module} screen in EduScola', { module: t(stop.title) })}
                  sizes="(min-width: 1280px) 860px, (min-width: 1024px) 64vw, 92vw"
                />
              </div>
            </BrowserFrame>
            <p className="mt-4 text-sm text-navy-600 lg:hidden">{t(stop.body)}</p>
            <p className="mt-4 text-sm text-navy-500">{t('Screenshots taken from the running application, with fictional data.')}</p>
          </div>
        </div>
      </div>
    </section>
  );
}

// ── Modules ──────────────────────────────────────────────────────────────────
function GroupPanel({ group, tone, className = '' }: { group: ModuleGroup; tone: 'dark' | 'light' | 'mint' | 'plain'; className?: string }) {
  const { t } = useI18n();
  const dark = tone === 'dark';
  const surface = {
    dark: 'site-dark bg-navy-950 text-white',
    light: 'bg-navy-50',
    mint: 'bg-brand-50',
    plain: 'bg-white ring-1 ring-navy-100',
  }[tone];
  return (
    <article className={`reveal flex flex-col overflow-hidden rounded-3xl ${surface} ${className}`}>
      <div className="p-8 sm:p-10">
        <h3 className="text-xl font-semibold tracking-[-0.01em] sm:text-2xl">{t(group.title)}</h3>
        <ul className={'mt-7 grid grid-cols-1 gap-x-10 gap-y-6 ' + (group.modules.length > 2 ? 'sm:grid-cols-2' : '')}>
          {group.modules.map((m) => (
            <li key={m.title} className="flex gap-3.5">
              <m.icon size={20} aria-hidden="true" className={'mt-0.5 shrink-0 ' + (dark ? 'text-brand-400' : 'text-brand-600')} />
              <div>
                <h4 className="font-semibold">{t(m.title)}</h4>
                <p className={'mt-1 text-sm leading-relaxed ' + (dark ? 'text-navy-300' : 'text-navy-600')}>{t(m.body)}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>
      {group.shot && (
        // The capture bleeds off the panel's bottom edge: it is there to show the
        // module exists, the product tour above is where it is read.
        <div className="mt-auto px-8 sm:px-10">
          <div className={'overflow-hidden rounded-t-xl ' + (dark ? 'ring-1 ring-white/10' : 'ring-1 ring-navy-100')}>
            <div className="max-h-52 overflow-hidden sm:max-h-64">
              <Shot
                name={group.shot}
                alt={t('Screenshot of the {module} screen in EduScola', { module: t(group.title) })}
                sizes="(min-width: 1024px) 640px, 90vw"
              />
            </div>
          </div>
        </div>
      )}
    </article>
  );
}

export function Modules() {
  const { t } = useI18n();
  const [academics, finance, teaching, quality] = MODULE_GROUPS;
  return (
    <section id="features" className="scroll-mt-20 py-20 sm:py-28">
      <div className={WRAP}>
        <SectionHead
          eyebrow={t('Platform modules')}
          title={t('Everything your institution runs on')}
          lead={t('Fourteen integrated modules in production, from admissions to accreditation, each institution with its own structure and data. Module availability depends on the chosen offer.')}
        />
        <div className="mt-12 grid gap-5 lg:grid-cols-12">
          <GroupPanel group={academics} tone="dark" className="lg:col-span-7" />
          <GroupPanel group={finance} tone="light" className="lg:col-span-5" />
          <GroupPanel group={teaching} tone="mint" className="lg:col-span-5" />
          <GroupPanel group={quality} tone="plain" className="lg:col-span-7" />
        </div>
        {/* NO CODE EXISTS for this module: it is flagged, set apart, and never counted. */}
        <div className="reveal mt-5 flex flex-col gap-3 rounded-2xl border border-dashed border-navy-200 px-6 py-5 sm:flex-row sm:items-center sm:gap-5">
          <span className="inline-flex w-fit shrink-0 items-center rounded-full bg-navy-100 px-3 py-1 text-xs font-semibold text-navy-700">
            {t('On the roadmap')}
          </span>
          <p className="text-sm text-navy-600">
            <strong className="font-semibold text-navy-900">{t(ROADMAP_MODULE.title)}</strong>
            <span aria-hidden="true"> · </span>
            {t(ROADMAP_MODULE.body)}
          </p>
        </div>
        <div className="reveal mt-8 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <p className="max-w-3xl text-sm text-navy-600">
            {t('Plus admissions, internal messaging, bulk data import and a complete audit trail. Admissions is part of the Institutional offer; messaging, import and the audit trail are available on every offer.')}
          </p>
          <Link to="/modules" className="inline-flex shrink-0 items-center gap-1.5 font-semibold text-brand-700 hover:text-brand-800">
            {t('See every module in detail')} <ArrowRight size={18} aria-hidden="true" />
          </Link>
        </div>
      </div>
    </section>
  );
}

// ── What each role gets (§5: the eight publics) ──────────────────────────────
export function Roles() {
  const { t } = useI18n();
  const [active, setActive] = useState(0);
  const id = useId();
  const { refs, onKeyDown } = useTabKeys(AUDIENCES.length, active, setActive);
  return (
    <section id="solutions" className="scroll-mt-20 bg-brand-50 py-20 sm:py-28">
      <div className={WRAP}>
        <SectionHead
          align="center"
          eyebrow={t('Solutions')}
          title={t('What each role gets out of it')}
          lead={t('An educational ERP is bought by management, configured by IT, and lived in by everyone else. Each of these publics has a different first question: these are the answers.')}
        />
        <div
          role="tablist"
          aria-label={t('Choose a role')}
          onKeyDown={onKeyDown}
          className="reveal -mx-5 mt-10 flex gap-2 overflow-x-auto px-5 pb-1 lg:mx-0 lg:flex-wrap lg:justify-center lg:overflow-visible lg:px-0"
        >
          {AUDIENCES.map((a, i) => {
            const on = i === active;
            return (
              <button
                key={a.title}
                ref={(el) => (refs.current[i] = el)}
                type="button"
                role="tab"
                id={`${id}-tab-${i}`}
                aria-selected={on}
                aria-controls={`${id}-panel-${i}`}
                tabIndex={on ? 0 : -1}
                onClick={() => setActive(i)}
                className={
                  'inline-flex shrink-0 items-center gap-2 rounded-full px-4 py-2.5 text-sm font-semibold transition ' +
                  (on ? 'bg-navy-950 text-white' : 'bg-white text-navy-700 ring-1 ring-brand-200 hover:text-navy-950 hover:ring-brand-300')
                }
              >
                <a.icon size={16} aria-hidden="true" className={on ? 'text-brand-400' : 'text-brand-600'} />
                {t(a.title)}
              </button>
            );
          })}
        </div>
        {/* Every panel is in the HTML (the unselected ones `hidden`), so a reader
            without scripts — a crawler, the prerendered page — gets all eight. */}
        {AUDIENCES.map((a, i) => (
          <div
            key={a.title}
            role="tabpanel"
            id={`${id}-panel-${i}`}
            aria-labelledby={`${id}-tab-${i}`}
            hidden={i !== active}
            className="mt-8 rounded-3xl bg-white p-8 shadow-[0_0_0_1px_rgb(var(--brand-200)/0.7),0_24px_48px_-28px_rgb(13_24_38/0.3)] sm:p-12"
          >
            <div className="grid grid-cols-1 gap-10 lg:grid-cols-2 lg:gap-16">
              <div>
                <p className="text-sm font-semibold uppercase tracking-[0.14em] text-navy-500">{t(a.expects)}</p>
                <h3 className="mt-3 text-balance text-3xl font-semibold leading-tight tracking-[-0.02em] sm:text-4xl">{t(a.message)}</h3>
                <p className="mt-4 inline-flex items-center gap-2 text-sm font-medium text-brand-700">
                  <a.icon size={16} aria-hidden="true" /> {t(a.title)}
                </p>
              </div>
              <ul className="divide-y divide-navy-100 self-center border-y border-navy-100">
                {a.points.map((p) => (
                  <li key={p} className="flex items-start gap-3.5 py-4 text-navy-700">
                    <Check size={20} className="mt-0.5 shrink-0 text-brand-600" aria-hidden="true" /> {t(p)}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

// ── Architecture and isolation ───────────────────────────────────────────────
/**
 * How the platform is actually built, as a diagram: several institutions, each with
 * its own schema, branding and roles, on one set of services. The three "tenants"
 * are kinds of institution with example hostnames — not customers.
 */
function IsolationDiagram() {
  const { t } = useI18n();
  return (
    <figure className="reveal">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {DIAGRAM_TENANTS.map((tenant) => (
          <div key={tenant.host} className="rounded-2xl bg-white/[0.04] p-5 ring-1 ring-white/10">
            <p className="text-sm font-semibold text-white">{t(tenant.label)}</p>
            <p className="mt-1 truncate font-mono text-xs text-brand-400" translate="no">
              {tenant.host}
            </p>
            <ul className="mt-4 space-y-2">
              {DIAGRAM_OWN.map((o) => (
                <li key={o} className="flex items-center gap-2 text-xs text-navy-200">
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand-500" aria-hidden="true" /> {t(o)}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      {/* Three connectors down to the shared platform. */}
      <div className="hidden grid-cols-3 sm:grid" aria-hidden="true">
        {DIAGRAM_TENANTS.map((tenant) => (
          <span key={tenant.host} className="mx-auto h-6 w-px bg-gradient-to-b from-white/20 to-brand-500" />
        ))}
      </div>
      <div className="mt-3 rounded-2xl bg-brand-500 px-5 py-4 text-center text-sm font-semibold text-navy-950 sm:mt-0">
        {t('One platform: gateway, services and message bus')}
      </div>
      <figcaption className="mt-4 text-xs text-navy-400">
        {t('Illustration: each institution has its own subdomain, database schema, branding and roles.')}
      </figcaption>
    </figure>
  );
}

export function Platform() {
  const { t } = useI18n();
  return (
    <section id="multitenancy" className="site-dark relative isolate scroll-mt-20 overflow-hidden bg-navy-950 py-20 text-white sm:py-28">
      <div aria-hidden="true" className="absolute -start-40 top-0 -z-10 h-96 w-96 rounded-full bg-brand-500/15 blur-3xl" />
      <div className={WRAP}>
        <div className="grid grid-cols-1 gap-12 lg:grid-cols-2 lg:items-center lg:gap-20">
          <SectionHead
            eyebrow={t('Built for multi-tenancy')}
            title={t('Designed for scale & isolation')}
            lead={t('One platform serving many institutions, each in its own fully isolated space, never sharing data.')}
          />
          <IsolationDiagram />
        </div>
        <dl className="mt-16 grid grid-cols-1 gap-10 border-t border-white/10 pt-12 md:grid-cols-3">
          {TENANCY.map((f) => (
            <div key={f.title} className="reveal">
              <dt className="flex items-center gap-3 text-lg font-semibold">
                <f.icon size={20} className="text-brand-400" aria-hidden="true" /> {t(f.title)}
              </dt>
              <dd className="mt-3 text-sm leading-relaxed text-navy-300">{t(f.body)}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

// ── Who it is for, and how an institution starts ─────────────────────────────
export function Institutions() {
  const { t } = useI18n();
  return (
    <section id="institutions" className="scroll-mt-20 py-20 sm:py-28">
      <div className={`${WRAP} grid grid-cols-1 gap-14 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:gap-20`}>
        <div>
          <SectionHead
            eyebrow={t('Who it is built for')}
            title={t('A platform designed for different kinds of institution')}
            lead={t('The five profiles below are examples of the establishments EduScola is designed for. They are not customers, and no institution is named on this site without its written authorisation.')}
          />
          <ul className="mt-10 divide-y divide-navy-100 border-y border-navy-100">
            {INSTITUTION_TYPES.map((it) => (
              <li key={it.title} className="reveal flex gap-5 py-6">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-brand-50 text-brand-700">
                  <it.icon size={20} aria-hidden="true" />
                </span>
                <div>
                  <h3 className="font-semibold">{t(it.title)}</h3>
                  <p className="mt-1 text-sm leading-relaxed text-navy-600">{t(it.body)}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <aside id="how" className="reveal scroll-mt-28 rounded-3xl bg-navy-50 p-8 sm:p-10 lg:sticky lg:top-28 lg:self-start">
          <p className="site-eyebrow">{t('How it works')}</p>
          <h3 className="mt-3 text-2xl font-semibold tracking-[-0.01em]">{t('From sign-up to a live workspace in minutes')}</h3>
          <p className="mt-3 text-navy-600">{t('Self-service onboarding: no deployment, no infrastructure, no waiting on IT.')}</p>
          <ol className="mt-8 space-y-7">
            {HOW_STEPS.map((s, i) => (
              <li key={s.title} className="flex gap-4">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-navy-950 font-mono text-sm text-brand-400" aria-hidden="true">
                  {i + 1}
                </span>
                <div>
                  <h4 className="font-semibold">{t(s.title)}</h4>
                  <p className="mt-1 text-sm leading-relaxed text-navy-600">{t(s.body)}</p>
                </div>
              </li>
            ))}
          </ol>
          <Link to="/register" className="site-btn-primary mt-9 w-full sm:w-auto">
            {t('Start Your Institution')} <ArrowRight size={18} aria-hidden="true" />
          </Link>
        </aside>
      </div>
    </section>
  );
}

// ── Phones and tablets ───────────────────────────────────────────────────────
/**
 * What is true today: the web application is responsive. There is no installable
 * or app-store application on this branch, and the section says so rather than
 * implying one. The two pictures are captures of the running application at a
 * phone's viewport (scripts/capture-screenshots.mjs, MOBILE_SHOTS).
 */
function Phone({ name, alt, className = '' }: { name: string; alt: string; className?: string }) {
  return (
    <div className={`w-[46%] max-w-[15rem] overflow-hidden rounded-[1.75rem] bg-navy-950 p-1.5 shadow-[0_30px_60px_-25px_rgb(13_24_38/0.5)] ring-1 ring-navy-900 ${className}`}>
      <picture>
        <source type="image/webp" srcSet={`/screenshots/${name}.webp`} />
        <img
          src={`/screenshots/${name}.png`}
          alt={alt}
          width={780}
          height={1688}
          loading="lazy"
          decoding="async"
          className="block h-auto w-full rounded-[1.4rem]"
        />
      </picture>
    </div>
  );
}

export function Mobile() {
  const { t } = useI18n();
  return (
    <section id="mobile" className="scroll-mt-20 overflow-hidden bg-navy-50 py-20 sm:py-28">
      <div className={`${WRAP} grid grid-cols-1 items-center gap-14 lg:grid-cols-2 lg:gap-20`}>
        <div>
          <SectionHead
            eyebrow={t('On every screen')}
            title={t('The same platform on a phone')}
            lead={t('The interface adapts to phones and tablets: students check their timetable, marks and attendance, teachers take the roll, and parents follow their children, from the browser, with nothing to install.')}
          />
          <p className="reveal mt-6 max-w-xl border-s-2 border-brand-500 ps-4 text-sm text-navy-600">
            {t('EduScola is a responsive web application; there is no app-store application to date.')}
          </p>
        </div>
        <div className="reveal flex items-start justify-center gap-5 sm:gap-8">
          <Phone name="mobile-dashboard" alt={t('The EduScola dashboard on a phone screen')} />
          <Phone name="mobile-students" alt={t('The EduScola student register on a phone screen')} className="mt-12" />
        </div>
      </div>
    </section>
  );
}

// ── Security ─────────────────────────────────────────────────────────────────
export function Security() {
  const { t } = useI18n();
  return (
    <section id="security" className="scroll-mt-20 py-20 sm:py-28">
      <div className={`${WRAP} grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] lg:gap-20`}>
        <div className="lg:sticky lg:top-28 lg:self-start">
          <SectionHead
            eyebrow={t('Trust')}
            title={t('Security and data protection')}
            lead={t('What the platform does with the data an institution entrusts to it, described precisely.')}
          />
          {/* The honest counterweight to a security section: what is NOT claimed. */}
          <p className="reveal mt-8 rounded-2xl bg-navy-50 p-5 text-sm leading-relaxed text-navy-600">
            {t('EduScola claims no security certification and publishes no availability figure it does not measure. What is described here is what the platform implements, and it can be reviewed in detail with your technical teams.')}
          </p>
        </div>
        <dl className="grid grid-cols-1 gap-x-12 sm:grid-cols-2">
          {SECURITY.map((s) => (
            <div key={s.title} className="reveal border-t border-navy-100 py-7">
              <dt className="flex items-center gap-3 font-semibold">
                <s.icon size={20} className="text-brand-600" aria-hidden="true" /> {t(s.title)}
              </dt>
              <dd className="mt-2.5 text-sm leading-relaxed text-navy-600">{t(s.body)}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

// ── Migration (§7 Zone 7) ────────────────────────────────────────────────────
export function Migration() {
  const { t } = useI18n();
  return (
    <section id="migration" className="scroll-mt-20 bg-brand-50 py-20 sm:py-28">
      <div className={`${WRAP} grid grid-cols-1 gap-12 lg:grid-cols-2 lg:items-center lg:gap-20`}>
        <div className="reveal">
          <p className="site-eyebrow">{t('Migration')}</p>
          <h2 className="mt-3 text-balance text-3xl font-semibold leading-[1.1] tracking-[-0.02em] sm:text-4xl">
            {t('Your existing data should not become an obstacle to your digital transformation')}
          </h2>
          <p className="mt-5 text-lg leading-relaxed text-navy-600">
            {t('Migration is treated as a project with its own stages and its own acceptance, not as a data load performed the weekend before go-live. The previous system stays available until your teams have validated the result.')}
          </p>
          <Link to="/migration" className="mt-7 inline-flex items-center gap-1.5 font-semibold text-brand-700 hover:text-brand-800">
            {t('See the migration journey')} <ArrowRight size={18} aria-hidden="true" />
          </Link>
        </div>
        <ol className="reveal grid grid-cols-1 gap-px overflow-hidden rounded-3xl bg-brand-200 ring-1 ring-brand-200 sm:grid-cols-2">
          {MIGRATION_STEPS.map((step, i) => (
            <li key={step} className="flex items-center gap-4 bg-white px-6 py-5">
              <span className="font-mono text-sm tabular-nums text-brand-700" aria-hidden="true">
                {String(i + 1).padStart(2, '0')}
              </span>
              <span className="font-medium">{t(step)}</span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

// ── Offers ───────────────────────────────────────────────────────────────────
export function Offers() {
  const { t } = useI18n();
  return (
    <section id="pricing" className="scroll-mt-20 py-20 sm:py-28">
      <div className={WRAP}>
        <SectionHead
          align="center"
          eyebrow={t('Offers')}
          title={t('An offer for every size of institution')}
          lead={t('Three levels of coverage, from a single structure to a multi-site group. Pricing is established with you and communicated on quote.')}
        />
        <div className="mt-12 grid grid-cols-1 gap-5 lg:grid-cols-3">
          {PLANS.map((p) => (
            <article
              key={p.name}
              className={
                'reveal flex flex-col rounded-3xl p-8 sm:p-10 ' +
                (p.highlight ? 'site-dark bg-navy-950 text-white' : 'bg-white ring-1 ring-navy-100')
              }
            >
              <h3 className="text-xl font-semibold">{t(p.name)}</h3>
              <p className={'mt-1 text-sm ' + (p.highlight ? 'text-navy-300' : 'text-navy-600')}>{t(p.audience)}</p>
              <p className={'mt-6 text-3xl font-semibold tracking-[-0.02em] ' + (p.highlight ? 'text-brand-400' : 'text-navy-900')}>
                {t('On quote')}
              </p>
              <ul className={'mt-7 flex-1 space-y-3.5 border-t pt-7 text-sm ' + (p.highlight ? 'border-white/10 text-navy-100' : 'border-navy-100 text-navy-700')}>
                {p.features.map((f) => (
                  <li key={f} className="flex items-start gap-3">
                    <Check size={18} className={'mt-0.5 shrink-0 ' + (p.highlight ? 'text-brand-400' : 'text-brand-600')} aria-hidden="true" /> {t(f)}
                  </li>
                ))}
              </ul>
              <Link to={p.to} className={(p.highlight ? 'site-btn-on-dark' : 'site-btn-secondary') + ' mt-9 w-full'}>
                {t(p.cta)}
              </Link>
            </article>
          ))}
        </div>
        <p className="reveal mx-auto mt-8 max-w-3xl text-center text-sm text-navy-600">
          {t('Implementation, support and specific developments are quoted separately. Contact us for a proposal tailored to your institution.')}
        </p>
      </div>
    </section>
  );
}

// ── FAQ ──────────────────────────────────────────────────────────────────────
/**
 * Native <details>: works without scripts, is keyboard-operable for free, and the
 * answers are in the HTML whether or not they are open. FAQPage structured data is
 * declared HERE and only here, from the very list that is rendered.
 */
export function Faq() {
  const { t } = useI18n();
  return (
    <section id="faq" className="scroll-mt-20 bg-navy-50 py-20 sm:py-28">
      <FaqStructuredData items={FAQS.map((f) => ({ question: t(f.q), answer: t(f.a) }))} />
      <div className={`${WRAP} grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] lg:gap-20`}>
        <SectionHead
          className="lg:sticky lg:top-28 lg:self-start"
          eyebrow={t('FAQ')}
          title={t('Questions, answered')}
          lead={t('Questions institutions ask before choosing an educational ERP')}
        />
        <div className="divide-y divide-navy-200 border-y border-navy-200">
          {FAQS.map((f, i) => (
            <details key={f.q} className="group" open={i === 0}>
              <summary className="flex cursor-pointer list-none items-center justify-between gap-6 py-5 text-start text-lg font-semibold [&::-webkit-details-marker]:hidden">
                <h3 className="text-lg font-semibold">{t(f.q)}</h3>
                <span
                  aria-hidden="true"
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white text-xl font-normal text-navy-600 ring-1 ring-navy-200 transition group-open:rotate-45 group-open:bg-navy-950 group-open:text-white"
                >
                  +
                </span>
              </summary>
              <p className="max-w-2xl pb-6 leading-relaxed text-navy-600">{t(f.a)}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

// ── Pilot programme, references, about ───────────────────────────────────────
/**
 * §7 Zone 8 asks for references and partners. None is authorised for publication,
 * so the zone says exactly that instead of showing placeholder logos — and offers
 * what does exist: the pilot programme, and who is behind the product.
 */
export function Partners() {
  const { t } = useI18n();
  return (
    <section id="pilot" className="scroll-mt-20 py-20 sm:py-28">
      <div className={`${WRAP} grid gap-5 lg:grid-cols-12`}>
        <div className="reveal rounded-3xl bg-brand-50 p-8 sm:p-12 lg:col-span-7">
          <p className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-xs font-semibold text-brand-700 ring-1 ring-brand-200">
            <Handshake size={13} aria-hidden="true" /> {t('Pilot programme')}
          </p>
          <h2 className="mt-5 text-balance text-3xl font-semibold leading-[1.1] tracking-[-0.02em] sm:text-4xl">{t('Become a partner institution')}</h2>
          <p className="mt-5 max-w-2xl text-lg leading-relaxed text-navy-600">
            {t('We are looking for institutions willing to take part in the first deployment phases of EduScola and to contribute to how it evolves. You get close support throughout, and a say in building the platform around what your establishment actually needs.')}
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <Link to="/demo" className="site-btn-primary">
              {t('Become a partner institution')} <ArrowRight size={18} aria-hidden="true" />
            </Link>
            <Link to="/partenaires" className="site-btn-secondary">
              {t('How partnerships work')}
            </Link>
          </div>
        </div>

        <div className="flex flex-col gap-5 lg:col-span-5">
          <div id="about" className="reveal flex-1 scroll-mt-28 rounded-3xl bg-white p-8 ring-1 ring-navy-100 sm:p-10">
            <p className="site-eyebrow">{t('About us')}</p>
            <h2 className="mt-3 text-xl font-semibold tracking-[-0.01em]">{t('Built in Tunisia, for schools everywhere')}</h2>
            <p className="mt-3 text-navy-600">
              {t('Simplify the daily running of institutions, so that their teams can devote more of their time to teaching.')}
            </p>
            <Link to="/a-propos" className="mt-5 inline-flex items-center gap-1.5 font-semibold text-brand-700 hover:text-brand-800">
              {t('About Neivos')} <ArrowRight size={18} aria-hidden="true" />
            </Link>
          </div>
          <div className="reveal rounded-3xl border border-dashed border-navy-200 p-8 sm:p-10">
            <h2 className="font-semibold">{t('References and partners')}</h2>
            <p className="mt-2 text-sm leading-relaxed text-navy-600">
              {t('No reference is published yet. Rather than fill this section with placeholder logos, it stays empty until there is something real to put in it.')}
            </p>
            <Link to="/partenaires" className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold text-brand-700 hover:text-brand-800">
              {t('About our partnerships')} <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}

// ── Contact ──────────────────────────────────────────────────────────────────
// The same ContactSection the /contact route renders, so the published address and
// the form stay in one place.
export function Contact() {
  return (
    <section id="contact" className="scroll-mt-20 border-t border-navy-100 py-20 sm:py-28">
      <div className="mx-auto max-w-7xl lg:px-4">
        <ContactSection />
      </div>
    </section>
  );
}

// ── Closing call ─────────────────────────────────────────────────────────────
export function ClosingCall() {
  const { t } = useI18n();
  return (
    <section className="px-5 pb-20 sm:pb-28 lg:px-8">
      <div className="site-dark reveal relative isolate mx-auto max-w-7xl overflow-hidden rounded-[2rem] bg-navy-950 px-6 py-16 text-center text-white sm:px-12 sm:py-24">
        <div aria-hidden="true" className="absolute inset-0 -z-10">
          <div className="absolute -bottom-40 start-1/2 h-[28rem] w-[56rem] -translate-x-1/2 rounded-full bg-brand-500/30 blur-3xl rtl:translate-x-1/2" />
          <div className="bg-grid absolute inset-0 opacity-[0.07] [mask-image:radial-gradient(closest-side,black,transparent)]" />
        </div>
        {/* The mark alone: on navy the navy wordmark would disappear. Decorative here. */}
        <img src="/brand/eduscola-mark.svg" alt="" width={412} height={359} loading="lazy" decoding="async" className="mx-auto h-14 w-auto" />
        <h2 className="mx-auto mt-8 max-w-3xl text-balance text-4xl font-semibold leading-[1.05] tracking-[-0.03em] sm:text-5xl lg:text-6xl">
          {t('Launch your institution on EduScola')}
        </h2>
        <p className="mx-auto mt-6 max-w-2xl text-pretty text-lg text-navy-200">
          {t('Create your tenant, brand it as your own and start managing students, in a single afternoon, with your data fully isolated from every other institution on the platform.')}
        </p>
        <div className="mt-10 flex flex-col justify-center gap-3 sm:flex-row">
          <Link to="/demo" className="site-btn-on-dark">
            {t('Request a demonstration')} <ArrowRight size={18} aria-hidden="true" />
          </Link>
          <Link to="/register" className="site-btn-ghost-on-dark">
            {t('Start Your Institution')}
          </Link>
        </div>
      </div>
    </section>
  );
}
