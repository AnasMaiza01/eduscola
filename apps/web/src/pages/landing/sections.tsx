import { Link } from 'react-router-dom';
import { ArrowRight, Check, ChevronRight, Handshake, LogIn, ShieldCheck, Star } from 'lucide-react';
import { useI18n } from '../../i18n';
import {
  BENEFITS,
  CHALLENGES,
  DIFFERENCE,
  FAQS,
  INSTITUTION_TYPES,
  MIGRATION_STEPS,
  MODULES,
  PLANS,
  type Item,
  type Tone,
} from './content';
import { CARD, MORE_LINK, SectionHead, WRAP } from './ui';
import { FaqStructuredData } from '../../components/StructuredData';

/**
 * The home page's sections below the hero, in the order of the 2026-11-27 design
 * (new_design/*.html): challenges → benefits, the 16 modules, the EduScola
 * difference, migration, institution types, trust, offers, questions, the two
 * accesses, and the closing band. Resources (live blog posts) is in LandingPage.
 *
 * Content lives in ./content.ts. Nothing here is hidden until a script runs: the
 * reveal is CSS-only (index.css `.reveal`), so the prerendered page carries all of it.
 */

const SECTION = 'scroll-mt-24 py-10 sm:py-14';

// ── Challenges → benefits ────────────────────────────────────────────────────
function VersusItem({ item, tone }: { item: Item; tone: 'red' | 'green' }) {
  const { t } = useI18n();
  const Icon = item.icon;
  return (
    <li className={'flex items-stretch overflow-hidden rounded-xl ' + (tone === 'red' ? 'bg-rose-50/70' : 'bg-emerald-50/70')}>
      <span className={'grid w-[4.5rem] shrink-0 place-items-center ' + (tone === 'red' ? 'bg-rose-100 text-rose-600' : 'bg-emerald-100 text-emerald-600')}>
        <Icon size={28} strokeWidth={1.8} aria-hidden="true" />
      </span>
      <div className="px-4 py-3.5">
        <h3 className="text-base font-semibold leading-snug text-navy-900">{t(item.title)}</h3>
        <p className="mt-1 text-sm leading-relaxed text-navy-600">{t(item.body)}</p>
      </div>
    </li>
  );
}

export function Versus() {
  const { t, rich } = useI18n();
  return (
    <section id="solution" className={SECTION}>
      <div className={`${WRAP} grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_3.5rem_minmax(0,1.1fr)]`}>
        <div className="reveal">
          <h2 className="text-balance text-2xl font-semibold leading-tight tracking-[-0.02em] text-navy-900 sm:text-[1.75rem]">
            {t('The challenges institutions face today')}
          </h2>
          <ul className="mt-5 space-y-3">
            {CHALLENGES.map((c) => (
              <VersusItem key={c.title} item={c} tone="red" />
            ))}
          </ul>
        </div>
        <div aria-hidden="true" className="mx-auto grid h-11 w-11 rotate-90 place-items-center rounded-full bg-brand-50 text-brand-600 lg:mt-48 lg:rotate-0">
          <ArrowRight size={22} />
        </div>
        <div className="reveal">
          <h2 className="text-balance text-2xl font-semibold leading-tight tracking-[-0.02em] text-navy-900 sm:text-[1.75rem]">
            {rich('With <accent>EduScola</accent>, you get', { accent: (c) => <span className="text-brand-600">{c}</span> })}
          </h2>
          <ul className="mt-5 space-y-3">
            {BENEFITS.map((b) => (
              <VersusItem key={b.title} item={b} tone="green" />
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

// ── Modules ──────────────────────────────────────────────────────────────────
const TONE: Record<Tone, { tile: string; icon: string }> = {
  green: { tile: 'border-emerald-200 bg-emerald-50', icon: 'text-emerald-600' },
  cyan: { tile: 'border-accent-200 bg-accent-50', icon: 'text-accent-600' },
  brand: { tile: 'border-brand-100 bg-brand-50', icon: 'text-brand-600' },
  orange: { tile: 'border-orange-200 bg-orange-50', icon: 'text-orange-500' },
  red: { tile: 'border-rose-200 bg-rose-50', icon: 'text-rose-500' },
};

export function Modules() {
  const { t } = useI18n();
  return (
    <section id="modules" className={SECTION}>
      <div className={WRAP}>
        <SectionHead
          title={t('Complete functional coverage')}
          lead={t('16 operational modules to run all of your activities.')}
          more={
            <Link to="/modules" className={MORE_LINK}>
              {t('Discover all the modules')} <ArrowRight size={16} aria-hidden="true" />
            </Link>
          }
        />
        <ul className="mt-7 grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-8">
          {MODULES.map((m) => {
            const Icon = m.icon;
            return (
              <li key={m.label} className="reveal">
                <Link
                  to="/modules"
                  className={`flex h-full flex-col items-center gap-2.5 rounded-xl border px-2 py-4 text-center text-[0.8125rem] font-medium leading-tight text-navy-900 transition hover:-translate-y-0.5 hover:shadow-md ${TONE[m.tone].tile}`}
                >
                  <Icon size={28} strokeWidth={1.7} className={TONE[m.tone].icon} aria-hidden="true" />
                  {t(m.label)}
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

// ── The EduScola difference ──────────────────────────────────────────────────
export function Difference() {
  const { t } = useI18n();
  return (
    <section id="ia-qualite" className={`${SECTION} bg-navy-50`}>
      <div className={`${WRAP} grid grid-cols-1 items-stretch gap-4 md:grid-cols-3 xl:grid-cols-[minmax(0,0.95fr)_repeat(3,minmax(0,1fr))]`}>
        <h2 className="reveal self-center text-balance text-2xl font-semibold leading-tight tracking-[-0.02em] text-navy-900 sm:text-[1.75rem] md:col-span-3 xl:col-span-1">
          {t('The EduScola difference: intelligence at the service of quality and competencies')}
        </h2>
        {DIFFERENCE.map((d) => {
          const Icon = d.icon;
          return (
            <article key={d.title} className={`reveal ${CARD} p-5`}>
              <h3 className="flex items-center gap-2.5 text-base font-semibold text-navy-900">
                <Icon size={22} className="shrink-0 text-brand-600" aria-hidden="true" /> {t(d.title)}
              </h3>
              <ul className="mt-4 space-y-2 text-sm text-navy-600">
                {d.points.map((p) => (
                  <li key={p} className="flex items-start gap-2">
                    <Check size={16} strokeWidth={2.5} className="mt-0.5 shrink-0 text-navy-900" aria-hidden="true" /> {t(p)}
                  </li>
                ))}
              </ul>
            </article>
          );
        })}
        <p className="reveal md:col-span-3 xl:col-span-4">
          <Link to="/intelligence-qualite-competences" className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-600 hover:text-brand-700">
            {t('Intelligence, quality & competencies')} <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </p>
      </div>
    </section>
  );
}

// ── Migration ────────────────────────────────────────────────────────────────
export function Migration() {
  const { t } = useI18n();
  return (
    <section id="migration" className={SECTION}>
      <div className={WRAP}>
        <SectionHead
          title={t('A secure, controlled migration')}
          lead={t('Join EduScola with complete peace of mind, supported from start to finish.')}
          more={
            <Link to="/migration" className={MORE_LINK}>
              {t('Migration & integration')} <ArrowRight size={16} aria-hidden="true" />
            </Link>
          }
        />
        <ol className="mt-7 flex flex-col items-stretch gap-2 lg:flex-row">
          {MIGRATION_STEPS.map((step, i) => (
            <li key={step} className="reveal flex flex-1 flex-col items-stretch gap-2 lg:flex-row lg:items-center">
              {i > 0 && <ChevronRight size={18} className="mx-auto shrink-0 rotate-90 text-brand-600 lg:rotate-0" aria-hidden="true" />}
              <div className={`${CARD} flex flex-1 items-center gap-3 px-4 py-4 lg:h-full`}>
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-brand-600 font-display text-sm font-semibold text-white ring-4 ring-brand-50">
                  {i + 1}
                </span>
                <span className="font-display text-sm font-semibold leading-snug text-navy-900">{t(step)}</span>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

// ── Institution types ────────────────────────────────────────────────────────
export function Institutions() {
  const { t } = useI18n();
  return (
    <section id="etablissements" className={SECTION}>
      <div className={WRAP}>
        <SectionHead title={t('A solution suited to your type of institution')} />
        <ul className={`reveal mt-7 grid grid-cols-2 overflow-hidden sm:grid-cols-3 lg:grid-cols-5 ${CARD}`}>
          {INSTITUTION_TYPES.map((it) => {
            const Icon = it.icon;
            return (
              <li
                key={it.label}
                className="-mb-px -me-px flex flex-col items-center gap-2.5 border-b border-e border-navy-100 px-3 py-6 text-center text-sm font-medium leading-snug text-navy-900"
              >
                <Icon size={32} strokeWidth={1.5} className="text-brand-600" aria-hidden="true" />
                <span className="max-w-[11rem] text-balance">{t(it.label)}</span>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

// ── Trust: pilot programme, references, about ────────────────────────────────
/**
 * The design's « Ils font confiance à EduScola » zone shows three figures and a
 * testimonial. None is authorised or measured yet, so the zone says what IS true —
 * the pilot programme, who builds the product — and states that no reference is
 * published. Put real figures and a signed quote here when they exist.
 */
export function Partners() {
  const { t } = useI18n();
  return (
    <section id="confiance" className={`${SECTION} bg-navy-50`}>
      <div className={`${WRAP} grid gap-4 lg:grid-cols-12`}>
        <div className={`reveal ${CARD} p-7 sm:p-9 lg:col-span-7`}>
          <p className="inline-flex items-center gap-1.5 rounded-md bg-brand-50 px-2.5 py-1 text-xs font-semibold text-brand-600">
            <Handshake size={13} aria-hidden="true" /> {t('Pilot programme')}
          </p>
          <h2 className="mt-4 text-balance text-2xl font-semibold leading-tight tracking-[-0.02em] text-navy-900 sm:text-[1.75rem]">{t('Become a partner institution')}</h2>
          <p className="mt-3 max-w-2xl leading-relaxed text-navy-600">
            {t('We are looking for institutions willing to take part in the first deployment phases of EduScola and to contribute to how it evolves. You get close support throughout, and a say in building the platform around what your establishment actually needs.')}
          </p>
          <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <Link to="/demo" className="site-btn-primary">
              {t('Become a partner institution')} <ArrowRight size={18} aria-hidden="true" />
            </Link>
            <Link to="/partenaires" className="site-btn-secondary">
              {t('How partnerships work')}
            </Link>
          </div>
        </div>

        <div className="flex flex-col gap-4 lg:col-span-5">
          <div id="about" className={`reveal flex-1 scroll-mt-28 ${CARD} p-7`}>
            <h2 className="text-lg font-semibold text-navy-900">{t('Built in Tunisia, for schools everywhere')}</h2>
            <p className="mt-2 text-sm leading-relaxed text-navy-600">
              {t('Simplify the daily running of institutions, so that their teams can devote more of their time to teaching.')}
            </p>
            <Link to="/a-propos" className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold text-brand-600 hover:text-brand-700">
              {t('About Neivos')} <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </div>
          <div className="reveal rounded-xl border border-dashed border-navy-200 bg-white/60 p-7">
            <h2 className="font-semibold text-navy-900">{t('References and partners')}</h2>
            <p className="mt-2 text-sm leading-relaxed text-navy-600">
              {t('No reference is published yet. Rather than fill this section with placeholder logos, it stays empty until there is something real to put in it.')}
            </p>
            <Link to="/partenaires" className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-brand-600 hover:text-brand-700">
              {t('About our partnerships')} <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}

// ── Offers ───────────────────────────────────────────────────────────────────
export function Offers() {
  const { t } = useI18n();
  return (
    // `pricing` is the old anchor: links already published point at /#pricing.
    <section id="offres" className={SECTION}>
      <span id="pricing" className="block scroll-mt-24" aria-hidden="true" />
      <div className={WRAP}>
        <SectionHead
          title={t('Offers suited to your needs')}
          lead={t('A flexible, scalable and supported SaaS model.')}
          more={
            <Link to="/offres" className={MORE_LINK}>
              {t('Compare the offers')} <ArrowRight size={16} aria-hidden="true" />
            </Link>
          }
        />
        <div className="mt-9 grid grid-cols-1 gap-6 lg:grid-cols-3 lg:gap-5">
          {PLANS.map((p) => {
            const Icon = p.icon;
            return (
              <article
                key={p.name}
                className={
                  'reveal relative flex flex-col rounded-xl bg-white p-6 ' +
                  (p.highlight ? 'border-[1.5px] border-brand-600 shadow-[0_6px_20px_rgb(var(--brand-600)/0.12)]' : 'border border-navy-100')
                }
              >
                {p.highlight && (
                  <span className="absolute -top-3 start-1/2 inline-flex -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-full bg-brand-600 px-3 py-1 text-xs font-semibold text-white rtl:translate-x-1/2">
                    <Star size={12} className="fill-amber-300 text-amber-300" aria-hidden="true" /> {t('Recommended')}
                  </span>
                )}
                <header className="flex items-center gap-3.5">
                  <Icon size={30} strokeWidth={1.6} className="shrink-0 text-brand-600" aria-hidden="true" />
                  <div>
                    <h3 className="text-xl font-semibold leading-tight text-navy-900">{t(p.name)}</h3>
                    <p className="text-sm text-brand-600">{t(p.audience)}</p>
                  </div>
                </header>
                <ul className="mt-5 flex-1 space-y-2.5 text-sm text-navy-900">
                  {p.features.map((f) => (
                    <li key={f} className="flex items-start gap-2.5">
                      <Check size={17} strokeWidth={2.5} className="mt-0.5 shrink-0 text-brand-600" aria-hidden="true" /> {t(f)}
                    </li>
                  ))}
                </ul>
                <Link to={p.to} className={(p.highlight ? 'site-btn-primary' : 'site-btn-secondary') + ' mt-6 min-h-11 w-full sm:mx-auto sm:w-auto sm:min-w-[62%]'}>
                  {t(p.cta)}
                </Link>
              </article>
            );
          })}
        </div>
        <p className="reveal mx-auto mt-7 max-w-3xl text-center text-sm text-navy-600">
          {t('Implementation, support and specific developments are quoted separately. Contact us for a proposal tailored to your institution.')}
        </p>
      </div>
    </section>
  );
}

// ── FAQ ──────────────────────────────────────────────────────────────────────
/**
 * Not in the design, kept on purpose: it is the page's answer-engine block, and
 * FAQPage structured data is declared HERE and only here, from the very list that
 * is rendered. Native <details>: works without scripts, keyboard-operable for free,
 * and the answers are in the HTML whether or not they are open.
 */
export function Faq() {
  const { t } = useI18n();
  return (
    <section id="faq" className={SECTION}>
      <FaqStructuredData items={FAQS.map((f) => ({ question: t(f.q), answer: t(f.a) }))} />
      <div className={WRAP}>
        <SectionHead title={t('Questions, answered')} lead={t('Questions institutions ask before choosing an educational ERP')} />
        <div className={`mt-7 divide-y divide-navy-100 ${CARD} px-5 sm:px-7`}>
          {FAQS.map((f, i) => (
            <details key={f.q} className="group" open={i === 0}>
              <summary className="flex cursor-pointer list-none items-center justify-between gap-6 py-4 text-start [&::-webkit-details-marker]:hidden">
                <h3 className="text-base font-semibold text-navy-900">{t(f.q)}</h3>
                <span
                  aria-hidden="true"
                  className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-brand-50 text-lg font-normal text-brand-600 transition group-open:rotate-45 group-open:bg-brand-600 group-open:text-white"
                >
                  +
                </span>
              </summary>
              <p className="max-w-3xl pb-5 text-sm leading-relaxed text-navy-600">{t(f.a)}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

// ── The two accesses ─────────────────────────────────────────────────────────
/**
 * « Les accès de la plateforme »: the institutions' own sign-in, and the platform
 * operator's back office. The back office lives on `admin.<domain>`; where no
 * public domain is configured (local development) its card has no button.
 */
export function Access() {
  const { t } = useI18n();
  const domain = (import.meta.env.VITE_PUBLIC_DOMAIN as string | undefined)?.trim();
  return (
    <section id="acces" className={SECTION}>
      <div className={WRAP}>
        <SectionHead title={t('Platform access')} />
        <div className="mt-7 grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="reveal flex gap-4 rounded-xl bg-gradient-to-br from-brand-600 to-brand-400 p-6 text-white">
            <LogIn size={34} strokeWidth={1.6} className="mt-1 shrink-0" aria-hidden="true" />
            <div>
              <h3 className="text-lg font-semibold text-white">{t('Access to EduScola (ERP)')}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-white/90">{t('Students, teachers, administration and management of the institutions')}</p>
              <Link to="/acceder" className="mt-4 inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-white px-4 font-display text-sm font-semibold text-navy-900 transition hover:bg-brand-50">
                {t('Sign in')} <ArrowRight size={16} aria-hidden="true" />
              </Link>
            </div>
          </div>
          <div className="site-dark reveal flex gap-4 rounded-xl bg-gradient-to-br from-navy-900 to-navy-800 p-6 text-white">
            <ShieldCheck size={34} strokeWidth={1.6} className="mt-1 shrink-0" aria-hidden="true" />
            <div>
              <h3 className="text-lg font-semibold text-white">{t('Neivos administration')}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-white/90">{t('Management of the platform, the institutions and the subscriptions')}</p>
              {domain && (
                <a href={`https://admin.${domain}`} rel="nofollow" className="mt-4 inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-white px-4 font-display text-sm font-semibold text-navy-900 transition hover:bg-brand-50">
                  {t('Restricted access')} <ArrowRight size={16} aria-hidden="true" />
                </a>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

// ── Closing band ─────────────────────────────────────────────────────────────
export function ClosingCall() {
  const { t } = useI18n();
  return (
    <section id="contact" className={`${WRAP} scroll-mt-24 pb-14 pt-4 sm:pb-20`}>
      <div className="site-dark reveal relative isolate flex flex-col items-start gap-6 overflow-hidden rounded-2xl bg-[linear-gradient(100deg,#072f73_0%,#0a66e0_55%,#0b4fb0_100%)] px-6 py-9 text-white sm:px-10 lg:flex-row lg:items-center lg:gap-10">
        <div className="flex-1">
          <h2 className="text-balance text-2xl font-semibold leading-tight tracking-[-0.02em] text-white sm:text-[1.75rem]">
            {t('Ready to transform the way your institution is run?')}
          </h2>
          <p className="mt-2.5 max-w-xl text-pretty leading-relaxed text-white/90">
            {t('Talk to our experts and find out how EduScola can meet your academic, quality and performance challenges.')}
          </p>
        </div>
        <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
          <Link to="/demo" className="site-btn-on-dark">
            {t('Request a demonstration')}
          </Link>
          <Link to="/contact" className="site-btn-ghost-on-dark">
            {t('Contact us')}
          </Link>
        </div>
      </div>
    </section>
  );
}
