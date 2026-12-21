import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Building2,
  CalendarDays,
  Check,
  ChevronRight,
  FileText,
  GraduationCap,
  Handshake,
  Home,
  Info,
  Languages,
  Layers,
  LayoutGrid,
  LogIn,
  Mail,
  MonitorPlay,
  PlayCircle,
  Repeat,
  ShieldCheck,
  Sparkles,
  Star,
  type LucideIcon,
} from 'lucide-react';
import { IntervalToggle, PlanPrice, registerPath, usePublicPricing } from '../../components/marketing/Pricing';
import { msg, useI18n, type TranslationKey } from '../../i18n';
import {
  AUDIENCES,
  LIVE_MODULE_COUNT,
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
import { BTN_OUTLINE, CARD, H2, MORE_LINK, SECTION, SectionHead } from './ui';
import { FaqStructuredData } from '../../components/StructuredData';

/**
 * The home page's sections, in the order and at the sizes of the 2026-11-27
 * design (new_design/*.html): the main column (challenges → benefits, modules,
 * the EduScola difference, migration, institution types, trust, offers) and the
 * right-hand sidebar (site map, platform accesses).
 *
 * Content lives in ./content.ts. Nothing here is hidden until a script runs, so the
 * prerendered page carries all of it.
 */

// ── Challenges → benefits ────────────────────────────────────────────────────
function VersusItem({ item, tone }: { item: Item; tone: 'red' | 'green' }) {
  const { t } = useI18n();
  const Icon = item.icon;
  return (
    <li className={'flex items-stretch overflow-hidden rounded-[10px] ' + (tone === 'red' ? 'bg-[#fff6f7]' : 'bg-[#f1faf5]')}>
      <span className={'grid w-16 shrink-0 place-items-center ' + (tone === 'red' ? 'bg-[#fdeef0] text-[#e8384f]' : 'bg-[#e9f8f0] text-[#17a567]')}>
        <Icon size={26} strokeWidth={1.9} aria-hidden="true" />
      </span>
      <div className="px-3 py-[7px]">
        <h3 className="font-display text-[0.9rem] font-semibold leading-tight text-navy-900">{t(item.title)}</h3>
        <p className="mt-0.5 text-xs leading-snug text-navy-700">{t(item.body)}</p>
      </div>
    </li>
  );
}

export function Versus() {
  const { t, rich } = useI18n();
  return (
    <section id="solution" className={`${SECTION} grid grid-cols-1 items-start gap-3 md:grid-cols-[minmax(0,1fr)_56px_minmax(0,1.1fr)]`}>
      <div>
        <h2 className={`${H2} mb-3 md:min-h-[26px] md:text-[1.3rem]`}>{t('The challenges institutions face today')}</h2>
        <ul className="flex flex-col gap-2">
          {CHALLENGES.map((c) => (
            <VersusItem key={c.title} item={c} tone="red" />
          ))}
        </ul>
      </div>
      <div aria-hidden="true" className="mx-auto my-1 grid h-[38px] w-[38px] rotate-90 place-items-center rounded-full bg-brand-50 text-brand-600 md:mt-[130px] md:rotate-0">
        <ArrowRight size={20} />
      </div>
      <div>
        <h2 className={`${H2} mb-3 md:min-h-[26px] md:text-[1.3rem]`}>
          {rich('With <accent>EduScola</accent>, you get', { accent: (c) => <span className="text-brand-600">{c}</span> })}
        </h2>
        <ul className="flex flex-col gap-2">
          {BENEFITS.map((b) => (
            <VersusItem key={b.title} item={b} tone="green" />
          ))}
        </ul>
      </div>
    </section>
  );
}

// ── Modules ──────────────────────────────────────────────────────────────────
const TONE: Record<Tone, { tile: string; icon: string }> = {
  green: { tile: 'border-[#d5f0e2] bg-[#f0faf5]', icon: 'text-[#17a567]' },
  cyan: { tile: 'border-[#cbedf4] bg-[#ecf9fb]', icon: 'text-accent-600' },
  brand: { tile: 'border-[#d6e6fd] bg-[#eef5ff]', icon: 'text-brand-600' },
  orange: { tile: 'border-[#fde6c8] bg-[#fff7ee]', icon: 'text-[#f08a24]' },
  red: { tile: 'border-[#fbd9de] bg-[#fff4f5]', icon: 'text-[#e8384f]' },
};

export function Modules() {
  const { t } = useI18n();
  return (
    <section id="modules" className={SECTION}>
      <SectionHead
        title={t('Complete functional coverage')}
        lead={t('{count} operational modules to run all of your activities.', { count: LIVE_MODULE_COUNT })}
        more={
          <Link to="/modules" className={MORE_LINK}>
            {t('Discover all the modules')} <ArrowRight size={14} aria-hidden="true" />
          </Link>
        }
      />
      <ul className="grid grid-cols-2 gap-[9px] min-[461px]:grid-cols-4 xl:grid-cols-8">
        {MODULES.map((m) => {
          const Icon = m.icon;
          return (
            <li key={m.label} className="min-w-0">
              <Link
                to="/modules"
                className={`flex h-full flex-col items-center gap-1.5 rounded-[10px] border px-1 pb-[7px] pt-2.5 text-center text-[0.68rem] font-medium leading-tight text-navy-900 transition hover:-translate-y-0.5 hover:shadow-[0_2px_10px_rgba(30,37,80,0.06)] ${TONE[m.tone].tile}`}
              >
                <Icon size={22} strokeWidth={1.8} className={TONE[m.tone].icon} aria-hidden="true" />
                {t(m.label)}
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ── Who it is for ────────────────────────────────────────────────────────────
/**
 * The eight publics of cahier des charges §5, each with what it expects and its
 * priority message. Not drawn in the mock-up; laid out in its module-tile idiom
 * (white cards, an icon, two short lines) so it reads as part of the same page.
 */
export function Roles() {
  const { t } = useI18n();
  return (
    <section id="publics" className={SECTION}>
      <SectionHead
        title={t('What each role gets out of it')}
        more={
          <Link to="/solution" className={MORE_LINK}>
            {t('Discover the solution')} <ArrowRight size={14} aria-hidden="true" />
          </Link>
        }
      />
      <ul className="grid grid-cols-1 gap-[9px] min-[461px]:grid-cols-2 xl:grid-cols-4">
        {AUDIENCES.map((a) => {
          const Icon = a.icon;
          return (
            <li key={a.title} className={`${CARD} flex gap-2.5 px-3 py-2.5`}>
              <Icon size={20} strokeWidth={1.8} className="mt-0.5 shrink-0 text-brand-600" aria-hidden="true" />
              <div className="min-w-0">
                <h3 className="font-display text-[0.8125rem] font-semibold leading-tight text-navy-900">{t(a.title)}</h3>
                <p className="text-[0.66rem] text-navy-500">{t(a.expects)}</p>
                <p className="mt-1 text-[0.72rem] font-medium leading-snug text-brand-600">{t(a.message)}</p>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ── The EduScola difference ──────────────────────────────────────────────────
export function Difference() {
  const { t } = useI18n();
  return (
    <section id="ia-qualite" className={`${SECTION} grid grid-cols-1 items-stretch gap-3 md:grid-cols-3 xl:grid-cols-[minmax(0,0.95fr)_repeat(3,minmax(0,1fr))]`}>
      <h2 className={`${H2} self-center md:col-span-3 md:text-[1.3rem] xl:col-span-1`}>
        {t('The EduScola difference: intelligence at the service of quality and competencies')}
      </h2>
      {DIFFERENCE.map((d) => {
        const Icon = d.icon;
        return (
          <article key={d.title} className={`${CARD} px-3 py-2.5`}>
            <h3 className="mb-2 flex items-center gap-2 font-display text-[0.8125rem] font-semibold text-navy-900">
              <Icon size={18} className="shrink-0 text-brand-600" aria-hidden="true" /> {t(d.title)}
            </h3>
            <ul>
              {d.points.map((p) => (
                <li key={p} className="flex items-start gap-[7px] py-[2.5px] text-[0.72rem] text-navy-700">
                  <Check size={12} strokeWidth={2.5} className="mt-[3px] shrink-0 text-navy-900" aria-hidden="true" /> {t(p)}
                </li>
              ))}
            </ul>
          </article>
        );
      })}
    </section>
  );
}

// ── Migration ────────────────────────────────────────────────────────────────
export function Migration() {
  const { t } = useI18n();
  return (
    <section id="migration" className={SECTION}>
      <SectionHead title={t('A secure, controlled migration')} lead={t('Join EduScola with complete peace of mind, supported from start to finish.')} />
      <ol className="flex flex-col items-stretch gap-1.5 md:flex-row">
        {MIGRATION_STEPS.map((step, i) => (
          <li key={step} className="flex min-w-0 flex-1 flex-col items-stretch gap-1.5 md:flex-row md:items-center">
            {i > 0 && <ChevronRight size={15} className="mx-auto shrink-0 rotate-90 text-brand-600 md:rotate-0" aria-hidden="true" />}
            <Link to="/migration" className={`${CARD} flex min-w-0 flex-1 items-center gap-[9px] px-2 py-2.5 transition hover:border-brand-200 md:h-full`}>
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand-600 font-display text-xs font-semibold text-white ring-4 ring-brand-50">
                {i + 1}
              </span>
              <span className="font-display text-xs font-semibold leading-tight text-navy-900 [overflow-wrap:anywhere]">{t(step)}</span>
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}

// ── Institution types ────────────────────────────────────────────────────────
export function Institutions() {
  const { t } = useI18n();
  return (
    <section id="etablissements" className={SECTION}>
      <SectionHead title={t('A solution suited to your type of institution')} />
      <ul className={`grid grid-cols-2 overflow-hidden sm:grid-cols-5 ${CARD}`}>
        {INSTITUTION_TYPES.map((it) => {
          const Icon = it.icon;
          return (
            <li
              key={it.label}
              className="-mb-px -me-px flex flex-col items-center gap-1.5 border-b border-e border-navy-100 px-1.5 py-3 text-center text-xs font-medium leading-tight text-navy-900"
            >
              <Icon size={28} strokeWidth={1.6} className="text-brand-600" aria-hidden="true" />
              <span className="text-balance">{t(it.label)}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ── Trust ────────────────────────────────────────────────────────────────────
/**
 * The design's « Ils font confiance à EduScola » block: three figures and a
 * testimonial. None of its figures (establishments, users, satisfaction) and no
 * testimonial is authorised or measured, so the SAME layout carries what is true:
 * three facts of the product, and — in the testimonial's card — the invitation to
 * the pilot programme. Put real figures and a signed quote here when they exist.
 */
const FACTS: { icon: LucideIcon; value: string; label: TranslationKey }[] = [
  { icon: LayoutGrid, value: String(LIVE_MODULE_COUNT), label: msg('operational modules') },
  { icon: Languages, value: '2', label: msg('interface languages') },
  { icon: ShieldCheck, value: '1', label: msg('isolated space per institution') },
];

export function Trust() {
  const { t } = useI18n();
  return (
    <section id="confiance" className={`${SECTION} grid grid-cols-1 items-start gap-[22px] md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]`}>
      <div>
        <h2 className={H2}>{t('Become a partner institution')}</h2>
        <p className="mt-1 text-[0.8125rem] text-navy-600">{t('No reference is published yet: the first institutions are joining through the pilot programme.')}</p>
        <div className="mt-3.5 grid grid-cols-1 gap-3 min-[461px]:grid-cols-3">
          {FACTS.map((f) => (
            <div key={f.label} className={`${CARD} px-2 py-2.5 text-center`}>
              <p className="flex items-center justify-center gap-2 font-display text-[1.375rem] font-semibold leading-tight text-brand-600">
                <f.icon size={20} className="text-accent-600" aria-hidden="true" />
                {f.value}
              </p>
              <p className="text-[0.72rem] text-navy-700">{t(f.label)}</p>
            </div>
          ))}
        </div>
      </div>
      <div className={`${CARD} px-4 py-3`}>
        <p className="inline-flex items-center gap-1.5 rounded-md bg-brand-50 px-2 py-0.5 text-[0.68rem] font-semibold text-brand-600">
          <Handshake size={12} aria-hidden="true" /> {t('Pilot programme')}
        </p>
        <p className="mt-2 text-[0.78rem] leading-relaxed text-navy-900">
          {t('We are looking for institutions willing to take part in the first deployment phases of EduScola and to contribute to how it evolves. You get close support throughout, and a say in building the platform around what your establishment actually needs.')}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Link to="/demo" className={BTN_OUTLINE}>
            {t('Become a partner institution')}
          </Link>
          <Link to="/partenaires" className={BTN_OUTLINE}>
            {t('How partnerships work')}
          </Link>
        </div>
      </div>
    </section>
  );
}

// ── Offers ───────────────────────────────────────────────────────────────────
export function Offers() {
  const { t } = useI18n();
  const { plans, interval, setInterval } = usePublicPricing();
  return (
    // `pricing` is the old anchor: links already published point at /#pricing.
    <section id="offres" className={SECTION}>
      <span id="pricing" className="block scroll-mt-20" aria-hidden="true" />
      <SectionHead
        title={t('Offers suited to your needs')}
        lead={t('A flexible, scalable and supported SaaS model.')}
        more={
          <Link to="/offres" className={MORE_LINK}>
            {t('Compare the offers')} <ArrowRight size={14} aria-hidden="true" />
          </Link>
        }
      />
      <div className="mb-4 flex justify-center">
        <IntervalToggle value={interval} onChange={setInterval} />
      </div>
      <div className="mt-1.5 grid grid-cols-1 gap-[22px] md:grid-cols-3 md:gap-4">
        {PLANS.map((p) => {
          const Icon = p.icon;
          return (
            <article
              key={p.name}
              className={
                'relative flex flex-col rounded-xl bg-white px-[18px] pb-3.5 pt-4 ' +
                (p.highlight ? 'border-[1.5px] border-brand-600 shadow-[0_6px_20px_rgb(var(--brand-600)/0.12)]' : 'border border-navy-100')
              }
            >
              {p.highlight && (
                <span className="absolute -top-[11px] start-1/2 inline-flex -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-full bg-brand-600 px-3 py-[3px] text-[0.66rem] font-semibold text-white rtl:translate-x-1/2">
                  <Star size={10} className="fill-[#ffd24a] text-[#ffd24a]" aria-hidden="true" /> {t('Recommended')}
                </span>
              )}
              <header className="mb-3 flex items-center gap-3">
                <Icon size={24} strokeWidth={1.7} className="shrink-0 text-brand-600" aria-hidden="true" />
                <div>
                  <h3 className="font-display text-[1.03rem] font-semibold leading-tight text-navy-900">{t(p.name)}</h3>
                  <p className="text-[0.68rem] text-brand-600">{t(p.audience)}</p>
                </div>
              </header>
              <PlanPrice plans={plans} tier={p.tier} interval={interval} className="mb-2 font-display text-[0.95rem] font-semibold leading-tight text-navy-900" />
              <ul className="mb-3 flex-1">
                {p.features.map((f) => (
                  <li key={f} className="flex items-start gap-2 py-[2.5px] text-xs text-navy-900">
                    <Check size={13} strokeWidth={2.5} className="mt-0.5 shrink-0 text-brand-600" aria-hidden="true" /> {t(f)}
                  </li>
                ))}
              </ul>
              <Link
                to={registerPath(p.tier, interval)}
                className={
                  'mx-auto inline-flex min-w-[62%] items-center justify-center rounded-[7px] px-3.5 py-[7px] font-display text-[0.72rem] font-semibold transition ' +
                  (p.highlight ? 'bg-brand-600 text-white shadow-[0_4px_12px_rgb(var(--brand-600)/0.28)] hover:bg-brand-700' : 'border border-navy-900 bg-white text-navy-900 hover:bg-brand-50')
                }
              >
                {t('Choose this plan')}
              </Link>
            </article>
          );
        })}
      </div>
    </section>
  );
}

// ── FAQ ──────────────────────────────────────────────────────────────────────
/**
 * Not in the design, kept on purpose: it is the page's answer-engine block, and
 * FAQPage structured data is declared HERE and only here, from the very list that
 * is rendered. Native <details>: works without scripts, and the answers are in the
 * HTML whether or not they are open.
 */
export function Faq() {
  const { t } = useI18n();
  return (
    <section id="faq" className={SECTION}>
      <FaqStructuredData items={FAQS.map((f) => ({ question: t(f.q), answer: t(f.a) }))} />
      <SectionHead title={t('Questions, answered')} lead={t('Questions institutions ask before choosing an educational ERP')} />
      <div className={`divide-y divide-navy-100 ${CARD} px-4`}>
        {FAQS.map((f) => (
          <details key={f.q} className="group">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-2.5 text-start [&::-webkit-details-marker]:hidden">
              <h3 className="font-display text-[0.8125rem] font-semibold text-navy-900">{t(f.q)}</h3>
              <span
                aria-hidden="true"
                className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand-50 text-base text-brand-600 transition group-open:rotate-45 group-open:bg-brand-600 group-open:text-white"
              >
                +
              </span>
            </summary>
            <p className="pb-3 text-[0.78rem] leading-relaxed text-navy-700">{t(f.a)}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

// ── Closing band ─────────────────────────────────────────────────────────────
export function ClosingCall() {
  const { t } = useI18n();
  return (
    <section
      id="contact"
      className="site-dark cv-auto relative isolate mb-0 flex scroll-mt-20 flex-col items-start gap-6 overflow-hidden rounded-[14px] bg-[linear-gradient(100deg,#072f73_0%,#0a66e0_55%,#0b4fb0_100%)] p-[22px] text-white md:flex-row md:items-center md:px-[34px]"
    >
      <Building2 aria-hidden="true" strokeWidth={1} className="pointer-events-none absolute -end-6 top-1/2 -z-10 h-[150%] w-auto -translate-y-1/2 text-white opacity-[0.16]" />
      <div className="flex-1">
        <h2 className={`${H2} text-white`}>{t('Ready to transform the way your institution is run?')}</h2>
        <p className="mt-1.5 max-w-[470px] text-[0.8125rem] text-white/90">
          {t('Choose a plan, pay online and your workspace is ready in minutes. A demonstration stays available if you prefer to see it first.')}
        </p>
      </div>
      <div className="flex flex-wrap gap-3.5">
        <Link to="/register" className="inline-flex items-center gap-2 rounded-[9px] bg-white px-5 py-3 font-display text-[0.8125rem] font-semibold text-brand-600 transition hover:bg-brand-50">
          <Building2 size={15} aria-hidden="true" /> {t('Create your institution')}
        </Link>
        <Link to="/demo" className="inline-flex items-center gap-2 rounded-[9px] border-[1.5px] border-white/75 px-5 py-3 font-display text-[0.8125rem] font-semibold text-white transition hover:bg-white/10">
          <CalendarDays size={15} aria-hidden="true" /> {t('Request a demonstration')}
        </Link>
        <Link to="/explorer" className="inline-flex items-center gap-2 rounded-[9px] border-[1.5px] border-white/75 px-5 py-3 font-display text-[0.8125rem] font-semibold text-white transition hover:bg-white/10">
          <PlayCircle size={15} aria-hidden="true" /> {t('Explore the platform')}
        </Link>
      </div>
    </section>
  );
}

// ── Sidebar ──────────────────────────────────────────────────────────────────
/**
 * The design's right-hand column. Its first box, « Arborescence du site vitrine »,
 * becomes the site map it draws — every entry a real page (the mock-up's
 * sub-entries for pages that do not exist yet are left out). Its last two boxes
 * (« Éléments clés de la conception », « Charte graphique ») are notes about the
 * design itself, not content for visitors, and are not rendered.
 */
const TREE: { to: string; icon: LucideIcon; label: TranslationKey; children?: { to: string; label: TranslationKey }[] }[] = [
  { to: '/', icon: Home, label: msg('Home') },
  { to: '/solution', icon: Layers, label: msg('The EduScola solution'), children: [{ to: '/explorer', label: msg('Explore the platform') }] },
  { to: '/modules', icon: LayoutGrid, label: msg('Modules ({count})') },
  { to: '/intelligence-qualite-competences', icon: Sparkles, label: msg('AI & Quality') },
  { to: '/migration', icon: Repeat, label: msg('Migration & integration') },
  { to: '/offres', icon: FileText, label: msg('Offers & business model') },
  { to: '/partenaires', icon: Handshake, label: msg('Partners & references') },
  { to: '/ressources', icon: MonitorPlay, label: msg('Resources'), children: [{ to: '/blog', label: msg('Blog (articles)') }] },
  { to: '/a-propos', icon: Info, label: msg('About Neivos'), children: [{ to: '/mentions-legales', label: msg('Legal information') }] },
  { to: '/contact', icon: Mail, label: msg('Contact / Demonstration') },
];

const SIDE = 'rounded-[14px] border border-navy-100 bg-white px-3.5 py-4 shadow-[0_2px_10px_rgba(30,37,80,0.06)]';
const SIDE_H = 'mb-3 font-display text-[1.03rem] font-semibold tracking-[-0.01em] text-navy-900';

export function Sidebar() {
  const { t } = useI18n();
  const domain = (import.meta.env.VITE_PUBLIC_DOMAIN as string | undefined)?.trim();
  return (
    // `lg:self-start`: the aside is only as tall as its cards, so the main
    // column's lower sections (LandingPage, WIDE_FROM_HERE) can run under it.
    <aside className="cv-auto grid grid-cols-1 content-start gap-[18px] md:grid-cols-2 lg:flex lg:flex-col lg:self-start">
      <nav className={SIDE} aria-label={t('Site map')}>
        <h2 className={SIDE_H}>{t('Site map')}</h2>
        <ul>
          {TREE.map((n, i) => (
            <li key={n.to} className="mb-[5px]">
              <Link
                to={n.to}
                aria-current={i === 0 ? 'page' : undefined}
                className={
                  'flex items-center gap-3 rounded-[7px] px-2 py-[5px] font-display text-[0.78rem] font-semibold transition ' +
                  (i === 0 ? 'bg-brand-50 text-brand-600 shadow-[inset_3px_0_0_rgb(var(--brand-600))]' : 'text-navy-900 hover:bg-brand-50')
                }
              >
                <n.icon size={17} className="shrink-0 text-brand-600" aria-hidden="true" />
                {t(n.label, { count: LIVE_MODULE_COUNT })}
              </Link>
              {n.children && (
                <ul className="mb-1.5 ms-[50px] mt-0.5 border-s border-[#cfd3e6]">
                  {n.children.map((c) => (
                    <li key={c.to} className="relative py-[1.5px] ps-3.5 text-[0.72rem] text-navy-700 before:absolute before:start-0 before:top-1/2 before:w-[9px] before:border-t before:border-[#cfd3e6] before:content-['']">
                      <Link to={c.to} className="hover:text-brand-600">
                        {t(c.label)}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      </nav>

      <div id="acces" className="scroll-mt-20">
        <h2 className={`${SIDE_H} px-1.5`}>{t('Platform access')}</h2>
        <div className="mb-3 flex gap-3 rounded-xl bg-gradient-to-br from-brand-600 to-brand-400 px-3.5 pb-4 pt-3.5 text-white">
          <GraduationCap size={30} strokeWidth={1.6} className="mt-2.5 shrink-0" aria-hidden="true" />
          <div>
            <h3 className="font-display text-[0.85rem] font-semibold text-white">{t('Access to EduScola (ERP)')}</h3>
            <p className="mb-3 mt-1 text-[0.68rem] leading-snug text-white/90">{t('Students, teachers, administration and management of the institutions')}</p>
            <Link to="/acceder" className="inline-flex items-center gap-1.5 rounded-md bg-white px-3.5 py-[5px] font-display text-[0.68rem] font-semibold text-navy-900 transition hover:bg-brand-50">
              {t('Sign in')} <LogIn size={12} aria-hidden="true" />
            </Link>
          </div>
        </div>
        <div className="site-dark flex gap-3 rounded-xl bg-gradient-to-br from-navy-900 to-[#13306b] px-3.5 pb-4 pt-3.5 text-white">
          <ShieldCheck size={30} strokeWidth={1.6} className="mt-2.5 shrink-0" aria-hidden="true" />
          <div>
            <h3 className="font-display text-[0.85rem] font-semibold text-white">{t('Neivos administration')}</h3>
            <p className="mb-3 mt-1 text-[0.68rem] leading-snug text-white/90">{t('Management of the platform, the institutions and the subscriptions')}</p>
            {/* The back office lives on admin.<domain>; without a public domain (local
                development) there is no address to give, so no button. */}
            {domain && (
              <a href={`https://admin.${domain}`} rel="nofollow" className="inline-flex items-center gap-1.5 rounded-md bg-white px-3.5 py-[5px] font-display text-[0.68rem] font-semibold text-navy-900 transition hover:bg-brand-50">
                {t('Restricted access')} <ArrowRight size={12} aria-hidden="true" />
              </a>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
}
