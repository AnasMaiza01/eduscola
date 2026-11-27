import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BadgeCheck,
  BarChart3,
  Bell,
  BookOpen,
  CalendarDays,
  Check,
  ClipboardList,
  FileText,
  GraduationCap,
  LayoutDashboard,
  Newspaper,
  PlayCircle,
  Settings,
  Target,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { Seo } from '../components/Seo';
import { SiteHeader } from '../components/marketing/SiteHeader';
import { SiteFooter } from '../components/marketing/SiteFooter';
import { SiteStructuredData } from '../components/StructuredData';
import { apiGetBlogPosts, BlogPost } from '../api';
import { msg, useI18n, type TranslationKey } from '../i18n';
import { HERO_CHECKS, LIVE_MODULE_COUNT } from './landing/content';
import { BTN_OUTLINE, BTN_PRIMARY, CARD, MORE_LINK, SECTION, SectionHead } from './landing/ui';
import { ClosingCall, Difference, Faq, Institutions, Migration, Modules, Offers, Roles, Sidebar, Trust, Versus } from './landing/sections';

/**
 * The public home page (route "/"), no sign-in required.
 *
 * IT FOLLOWS THE 2026-11-27 DESIGN (new_design/*.html), as closely as the truth
 * allows: the same dense two-column page on a pale ground — a main column (hero
 * with the device illustration, challenges and benefits, the 16 modules, the
 * EduScola difference, migration, institution types, trust, offers, resources,
 * closing band) and a right-hand sidebar (site map, platform accesses) — at the
 * design's type sizes, Inter for copy and Poppins for headings.
 * Where the mock-up shows proof that does not exist (figures, a testimonial,
 * sample articles, a video), the same place carries something true instead; see
 * each section. The FAQ, absent from the design, is kept for answer engines.
 *
 * Layout is in ./landing/sections.tsx, content in ./landing/content.ts (read the
 * honesty rules at its top before changing a claim), colour in the design tokens
 * (index.css). The page is prerendered at build time (scripts/prerender.mjs), so
 * everything a crawler should read must be in the DOM without interaction.
 *
 * Positioning mirrors index.html: EduScola is an educational ERP, never "an LMS"
 * or a generic "platform".
 */
export function LandingPage() {
  useHashScroll();
  const { t } = useI18n();
  return (
    <div className="site-ui min-h-full bg-navy-50 text-[0.875rem] leading-[1.45] text-navy-700">
      <Seo
        title={t('EduScola: Educational ERP for higher education and vocational training')}
        description={t('EduScola is a SaaS educational ERP that centralises student administration, teaching, online learning, quality, competencies and decision support. Each institution has a fully isolated environment, its own visual identity and its own dedicated subdomain.')}
        url="/"
      />
      <SiteStructuredData />
      <SiteHeader />
      {/* The design's layout: main column + 290 px sidebar, side by side from lg. */}
      <div className="mx-auto grid max-w-[1320px] grid-cols-1 gap-6 px-4 pb-7 pt-[22px] sm:px-7 lg:grid-cols-[minmax(0,1fr)_260px] xl:grid-cols-[minmax(0,1fr)_290px]">
        <main id="main" className="min-w-0">
          <Hero />
          <Versus />
          <Modules />
          <Roles />
          <Difference />
          <Migration />
          <Institutions />
          <Trust />
          <Offers />
          <LatestPosts />
          <Faq />
          <ClosingCall />
        </main>
        <Sidebar />
      </div>
      <SiteFooter />
    </div>
  );
}

/**
 * Scroll the section matching the URL hash into view after the lazy-loaded page
 * has painted. /about and /contact redirect here as /#about and /#contact, and
 * a browser will not scroll to an anchor that did not exist at navigation time.
 */
function useHashScroll(): void {
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (!id) return;
    // Two frames: one for this render, one for the sections below the fold.
    const raf = requestAnimationFrame(() =>
      requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })),
    );
    return () => cancelAnimationFrame(raf);
  }, []);
}

// ── Hero ─────────────────────────────────────────────────────────────────────
/**
 * What it is and who it is for on the left, the product on a laptop and a phone on
 * the right. The demonstration is the filled button (§6: it must be more visible
 * than any sign-in). The design's second button promises a two-minute video; none
 * exists, so it opens the interface tour instead.
 *
 * TYPE SIZE IS SET BY THE FRENCH (the default language, §12), which runs ~40 %
 * longer than the English. `text-balance` evens the lines out.
 */
function Hero() {
  const { t, rich } = useI18n();
  return (
    <section id="accueil" className="mb-[22px] grid scroll-mt-20 grid-cols-1 items-center gap-6 md:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
      <div>
        <p className="mb-3 inline-flex flex-wrap items-center gap-2 rounded-md bg-brand-50 px-2.5 py-1 text-[0.68rem] font-medium text-brand-600">
          {t('SaaS educational ERP')}
          <span className="h-[11px] w-px bg-brand-600/50" aria-hidden="true" />
          {t('Higher education & vocational training')}
        </p>
        <h1 className="text-balance font-display text-[1.75rem] font-semibold leading-[1.14] tracking-[-0.05em] text-navy-900 sm:text-[1.95rem]">
          {rich('Run your institution with a <accent>unified and intelligent</accent> educational platform', {
            accent: (c) => <span className="text-brand-600">{c}</span>,
          })}
        </h1>
        <p className="mb-[18px] mt-3 max-w-[470px] text-[0.9rem] text-navy-700">
          {t('Student administration, teaching, online course materials, quality (ISO 21001), the competency-based approach (APC) and decision support, in an ERP designed for performance and employability.')}
        </p>
        <div className="flex flex-wrap gap-2.5">
          <Link to="/demo" className={BTN_PRIMARY}>
            <CalendarDays size={15} aria-hidden="true" /> {t('Request a demonstration')}
          </Link>
          <Link to="/explorer" className={BTN_OUTLINE}>
            <PlayCircle size={15} aria-hidden="true" /> {t('See EduScola in action')}
          </Link>
        </div>
      </div>

      <Devices />

      <ul className="flex flex-wrap gap-x-[22px] gap-y-2 text-xs text-navy-900 md:col-span-2">
        {HERO_CHECKS.map((c) => (
          <li key={c} className="flex items-center gap-[7px]">
            <span className="grid h-[15px] w-[15px] shrink-0 place-items-center rounded-full bg-brand-600 text-white">
              <Check size={9} strokeWidth={3.5} aria-hidden="true" />
            </span>
            {t(c, { count: LIVE_MODULE_COUNT })}
          </li>
        ))}
      </ul>
    </section>
  );
}

/*
 * The design's device illustration: a laptop showing a dashboard and a phone
 * showing the student space, drawn in markup (no image to download, sharp at any
 * size). It is an ILLUSTRATION — hidden from assistive technology, its figures are
 * not claims — and everything in it scales with the laptop's width (`em` units on
 * a container-relative font size), so it shrinks as one piece.
 */
const SIDE: { icon: LucideIcon; label: TranslationKey }[] = [
  { icon: LayoutDashboard, label: msg('Dashboard') },
  { icon: Users, label: msg('Students') },
  { icon: BookOpen, label: msg('site::Teaching') },
  { icon: CalendarDays, label: msg('Planning') },
  { icon: ClipboardList, label: msg('Exams') },
  { icon: Target, label: msg('Competencies') },
  { icon: BadgeCheck, label: msg('Quality (ISO 21001)') },
  { icon: BarChart3, label: msg('Statistics') },
  { icon: Settings, label: msg('Administration') },
];
const KPIS: { label: TranslationKey; value: string; trend: string }[] = [
  { label: msg('Students'), value: '12 842', trend: '↗ +4,2 %' },
  { label: msg('Teachers'), value: '684', trend: '↗ +2,1 %' },
  { label: msg('Programmes'), value: '56', trend: ' ' },
  { label: msg('Pass rate'), value: '87 %', trend: '↗ +1,8 %' },
];
const EVENTS: { label: TranslationKey; when: TranslationKey }[] = [
  { label: msg('Exams'), when: msg('15 June') },
  { label: msg('Teaching council'), when: msg('22 June') },
  { label: msg('Start of term'), when: msg('2 Sept.') },
];
const PHONE: { icon: LucideIcon; label: TranslationKey }[] = [
  { icon: BookOpen, label: msg('Courses') },
  { icon: GraduationCap, label: msg('Grades') },
  { icon: CalendarDays, label: msg('Planning') },
  { icon: ClipboardList, label: msg('Exams') },
  { icon: Wallet, label: msg('Finance') },
  { icon: FileText, label: msg('Documents') },
];

function Devices() {
  const { t } = useI18n();
  return (
    <div aria-hidden="true" className="relative mx-auto w-full max-w-xl select-none pb-[26px] pe-[46px] [container-type:inline-size] md:max-w-none">
      {/* 1em = 1.9 % of the illustration's width: every size below is in em. */}
      <div className="text-[1.9cqw] leading-tight">
        <div className="flex aspect-[16/10.2] overflow-hidden rounded-t-[1.4em] border-[0.8em] border-[#1b1e2e] bg-navy-950">
          <div className="flex w-[23%] flex-col gap-[0.25em] bg-navy-900 px-[0.6em] py-[0.9em] text-[0.8em] text-navy-200">
            <div className="mb-[0.7em] ms-[0.3em] flex items-center gap-[0.4em] font-display text-[1.2em] font-semibold text-white">
              <img src="/brand/eduscola-mark-dark.webp" alt="" width={301} height={301} className="h-[1.3em] w-[1.3em]" />
              <span translate="no">
                Edu<span className="text-brand-400">Scola</span>
              </span>
            </div>
            {SIDE.map((s, i) => (
              <span key={s.label} className={'flex items-center gap-[0.5em] overflow-hidden whitespace-nowrap rounded-[0.35em] px-[0.5em] py-[0.42em] ' + (i === 0 ? 'bg-brand-600 text-white' : '')}>
                <s.icon className="h-[1.05em] w-[1.05em] shrink-0" aria-hidden="true" />
                {t(s.label)}
              </span>
            ))}
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-[0.6em] bg-navy-50 px-[1em] py-[0.75em]">
            <div className="flex items-center justify-end gap-[0.6em] text-[0.75em] text-navy-500">
              <Bell className="h-[1.2em] w-[1.2em]" aria-hidden="true" /> {t('Director')} ▾ <span className="h-[1.5em] w-[1.5em] rounded-full bg-brand-200" />
            </div>
            <p className="font-display text-[1.1em] font-semibold text-navy-900">{t('Dashboard')}</p>
            <div className="grid grid-cols-4 gap-[0.5em]">
              {KPIS.map((k) => (
                <div key={k.label} className="rounded-[0.45em] border border-navy-100 bg-white px-[0.6em] py-[0.45em]">
                  <span className="block truncate text-[0.68em] text-navy-500">{t(k.label)}</span>
                  <span className="block font-display text-[1.3em] font-semibold leading-snug text-navy-900">{k.value}</span>
                  <span className="block text-[0.62em] text-emerald-600">{k.trend}</span>
                </div>
              ))}
            </div>
            <div className="grid min-h-0 flex-1 grid-cols-[1.25fr_1fr] gap-[0.5em]">
              <div className="flex min-h-0 flex-col rounded-[0.45em] border border-navy-100 bg-white px-[0.6em] py-[0.5em]">
                <span className="mb-[0.3em] text-[0.75em] font-semibold text-navy-900">{t('Enrolment trend')}</span>
                <svg viewBox="0 0 200 80" preserveAspectRatio="none" className="min-h-0 w-full flex-1">
                  <defs>
                    <linearGradient id="lp-area" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0" stopColor="rgb(var(--brand-600))" stopOpacity="0.28" />
                      <stop offset="1" stopColor="rgb(var(--brand-600))" stopOpacity="0" />
                    </linearGradient>
                  </defs>
                  <path d="M0 62 L28 55 L56 58 L84 44 L112 47 L140 31 L168 26 L200 12 L200 80 L0 80 Z" fill="url(#lp-area)" />
                  <path d="M0 62 L28 55 L56 58 L84 44 L112 47 L140 31 L168 26 L200 12" fill="none" stroke="rgb(var(--brand-600))" strokeWidth="2" vectorEffect="non-scaling-stroke" />
                </svg>
              </div>
              <div className="flex min-h-0 flex-col rounded-[0.45em] border border-navy-100 bg-white px-[0.6em] py-[0.5em]">
                <span className="mb-[0.2em] text-[0.75em] font-semibold text-navy-900">{t('Upcoming events')}</span>
                {EVENTS.map((e, i) => (
                  <span key={e.label} className={'flex justify-between gap-[0.5em] py-[0.38em] text-[0.68em] text-navy-600 ' + (i > 0 ? 'border-t border-navy-100' : '')}>
                    <span className="truncate">{t(e.label)}</span>
                    <span className="shrink-0 text-navy-500">{t(e.when)}</span>
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>
        <div className="relative -mx-[3%] h-[1.3em] rounded-b-[1.6em] bg-gradient-to-b from-[#d9dce6] to-[#a9adbb]">
          <span className="absolute start-1/2 top-0 h-[0.45em] w-[8em] -translate-x-1/2 rounded-b-[0.7em] bg-[#8f93a3] rtl:translate-x-1/2" />
        </div>

        <div className="absolute bottom-0 end-0 flex aspect-[9/17] w-[23%] flex-col items-center rounded-[1.9em] border-[0.6em] border-[#1b1e2e] bg-white px-[0.8em] pb-[0.9em] pt-[1.5em] shadow-[0_12px_28px_rgb(11_31_68/0.25)]">
          <span className="absolute start-1/2 top-[0.45em] h-[0.45em] w-[28%] -translate-x-1/2 rounded-full bg-[#1b1e2e] rtl:translate-x-1/2" />
          <div className="mb-[0.9em] mt-[0.4em] flex flex-col items-center font-display text-[0.95em] font-bold tracking-tight">
            <img src="/brand/eduscola-mark.webp" alt="" width={301} height={301} className="h-[2.2em] w-[2.2em]" />
            <span className="text-navy-900" translate="no">
              Edu<span className="text-brand-600">Scola</span>
            </span>
          </div>
          <div className="grid w-full grid-cols-2 gap-[0.55em]">
            {PHONE.map((p) => (
              <span key={p.label} className="flex flex-col items-center gap-[0.25em] overflow-hidden rounded-[0.55em] bg-brand-50 px-[0.2em] pb-[0.4em] pt-[0.6em] text-[0.6em] text-navy-900">
                <p.icon className="h-[2.1em] w-[2.1em] text-navy-900" strokeWidth={1.8} aria-hidden="true" />
                <span className="max-w-full truncate">{t(p.label)}</span>
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Resources: the latest blog posts (live from the API) ─────────────────────
// Renders NOTHING until there is a published post: the design's three sample
// articles are placeholders, and a resources zone with invented titles and dates
// would be exactly the kind of proof this page does not make up.
function LatestPosts() {
  const { t, formatDate } = useI18n();
  const [posts, setPosts] = useState<BlogPost[]>([]);

  useEffect(() => {
    let alive = true;
    apiGetBlogPosts({ limit: 3 })
      .then((p) => alive && setPosts(p.slice(0, 3)))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  if (posts.length === 0) return null;

  return (
    <section id="ressources" className={SECTION}>
      <SectionHead
        title={t('Resources and news')}
        lead={t('Guides, articles and feedback to make a success of your digital transformation.')}
        more={
          <Link to="/blog" className={MORE_LINK}>
            {t('See all articles')} <ArrowRight size={14} aria-hidden="true" />
          </Link>
        }
      />
      <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
        {posts.map((post) => (
          <Link key={post.id} to={`/blog/${post.slug}`} className={`group flex gap-2.5 overflow-hidden transition hover:shadow-[0_2px_10px_rgba(30,37,80,0.06)] ${CARD}`}>
            {post.coverImage ? (
              <img src={post.coverImage} alt="" loading="lazy" decoding="async" className="min-h-[78px] w-[36%] shrink-0 object-cover" />
            ) : (
              <span className="grid min-h-[78px] w-[36%] shrink-0 place-items-center bg-gradient-to-br from-brand-100 to-brand-200 text-brand-600">
                <Newspaper size={26} strokeWidth={1.6} aria-hidden="true" />
              </span>
            )}
            <div className="min-w-0 py-[7px] pe-2">
              <h3 className="line-clamp-3 font-display text-[0.72rem] font-semibold leading-snug text-navy-900 group-hover:text-brand-600">{post.title}</h3>
              {post.publishedAt && (
                <p className="mt-1.5 flex items-center gap-1 text-[0.62rem] text-navy-500">
                  <CalendarDays size={10} aria-hidden="true" />
                  {formatDate(post.publishedAt, { year: 'numeric', month: 'long', day: 'numeric' })}
                </p>
              )}
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}
