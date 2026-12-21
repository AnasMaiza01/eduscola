import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Building2,
  ArrowRight,
  Bell,
  BookMarked,
  BookOpen,
  Briefcase,
  CalendarClock,
  CalendarCog,
  CalendarDays,
  CalendarRange,
  Check,
  ChevronRight,
  ClipboardCheck,
  ClipboardList,
  Clock,
  GraduationCap,
  Layers,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  Moon,
  Newspaper,
  PlayCircle,
  TrendingUp,
  UserPlus,
  UserRound,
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
          {/*
           * WIDE_FROM_HERE: the sidebar ends beside the modules (~750 px tall
           * against a ~4500 px main column), which left an empty 290 px column
           * beside everything below. From here on the sections also take the
           * sidebar's column (its width + the 24 px gap). The aside is
           * `lg:self-start`, so nothing overlaps it here.
           */}
          <div className="lg:-me-[284px] xl:-me-[314px]">
            <Roles />
            <Difference />
            <Migration />
            <Institutions />
            <Trust />
            <Offers />
            <LatestPosts />
            <Faq />
            <ClosingCall />
          </div>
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
        {/* The cahier des charges' own slogan (on its cover; Annexe A "Identité"). */}
        <p className="mt-2.5 text-balance font-display text-[0.95rem] font-medium text-brand-600">
          {t('More than an ERP, an intelligent assistant for education')}
        </p>
        <p className="mb-[18px] mt-3 max-w-[470px] text-[0.9rem] text-navy-700">
          {t('Student administration, teaching, online course materials, quality (ISO 21001), the competency-based approach (APC) and decision support, in an ERP designed for performance and employability.')}
        </p>
        <div className="flex flex-wrap gap-2.5">
          <Link to="/register" className={BTN_PRIMARY}>
            <Building2 size={15} aria-hidden="true" /> {t('Create your institution')}
          </Link>
          <Link to="/demo" className={BTN_OUTLINE}>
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
 * The design's device illustration: a laptop showing the Admin dashboard and a
 * phone showing a student's home, drawn in markup (no image to download, sharp at
 * any size). It MIRRORS THE REAL SCREENS — keep it in step with them:
 *   - the rail and its groups: shell/AppShell.tsx (light rail, collapsible
 *     uppercase group headings, active pill with the accent bar);
 *   - the header: school badge, academic-year selector, language, then icons;
 *   - the Admin home: pages/DashboardPage.tsx (greeting + clock, the five stat
 *     tiles, University Calendar, Enrolments by program);
 *   - the student home on a phone: StudentHeader + Today's Classes.
 * It is an ILLUSTRATION — hidden from assistive technology, its sample figures are
 * not claims — and everything in it scales with the laptop's width (`em` units on
 * a container-relative font size), so it shrinks as one piece.
 */
type RailItem = { icon: LucideIcon; label: TranslationKey; active?: boolean };
const RAIL: { group: { icon: LucideIcon; label: TranslationKey } | null; items: RailItem[] }[] = [
  { group: null, items: [{ icon: LayoutDashboard, label: msg('Dashboard'), active: true }] },
  {
    group: { icon: GraduationCap, label: msg('Academics') },
    items: [
      { icon: Layers, label: msg('Academics') },
      { icon: BookMarked, label: msg('Pédagogiques') },
      { icon: GraduationCap, label: msg('Scolarité') },
      { icon: UserPlus, label: msg('Admissions') },
      { icon: Briefcase, label: msg('Internships') },
      { icon: ClipboardList, label: msg('Grades') },
      { icon: ClipboardCheck, label: msg('Evaluations') },
    ],
  },
  {
    group: { icon: CalendarDays, label: msg('Planning') },
    items: [
      { icon: CalendarCog, label: msg('Planning') },
      { icon: CalendarClock, label: msg('Timetable') },
    ],
  },
  { group: { icon: Wallet, label: msg('Finance') }, items: [{ icon: Wallet, label: msg('Finance') }] },
];
const TILES: { icon: LucideIcon; label: TranslationKey; value: string; tone: string }[] = [
  { icon: Users, label: msg('Students'), value: '1 248', tone: 'bg-brand-50 text-brand-600' },
  { icon: BookOpen, label: msg('Teachers'), value: '86', tone: 'bg-accent-50 text-accent-600' },
  { icon: CalendarDays, label: msg('Classes'), value: '42', tone: 'bg-emerald-50 text-emerald-600' },
  { icon: TrendingUp, label: msg('Success rate'), value: '78%', tone: 'bg-violet-50 text-violet-600' },
  { icon: Mail, label: msg('Unread messages'), value: '5', tone: 'bg-amber-50 text-amber-600' },
];
const EVENT_KIND = {
  exam: { label: msg('Exam'), dot: 'bg-violet-500', chip: 'bg-violet-50 text-violet-700' },
  event: { label: msg('Event'), dot: 'bg-navy-500', chip: 'bg-navy-50 text-navy-700' },
  announcement: { label: msg('Announcement'), dot: 'bg-amber-500', chip: 'bg-amber-50 text-amber-700' },
} satisfies Record<string, { label: TranslationKey; dot: string; chip: string }>;
const EVENTS: { kind: keyof typeof EVENT_KIND; title: TranslationKey; when: TranslationKey }[] = [
  { kind: 'exam', title: msg('Mid-term exams'), when: msg('Dec 14 · 09:00') },
  { kind: 'event', title: msg('Teaching council'), when: msg('Dec 17 · 14:30') },
  { kind: 'announcement', title: msg('Re-enrolment opens'), when: msg('Jan 5') },
  { kind: 'event', title: msg('Graduation ceremony'), when: msg('Jan 23 · 17:00') },
];
const PROGRAMS: { name: TranslationKey; share: number }[] = [
  { name: msg('Computer science'), share: 92 },
  { name: msg('Management'), share: 74 },
  { name: msg('Health'), share: 58 },
  { name: msg('Law'), share: 37 },
];
const STUDENT_LINKS: { icon: LucideIcon; label: TranslationKey }[] = [
  { icon: BookMarked, label: msg('My Courses') },
  { icon: CalendarClock, label: msg('My Schedule') },
  { icon: ClipboardList, label: msg('My Grades') },
  { icon: Wallet, label: msg('My Payments') },
  { icon: Mail, label: msg('Messages') },
];
const TODAY: { time: string; course: TranslationKey; room: string }[] = [
  { time: '08:30', course: msg('Databases'), room: 'B12' },
  { time: '10:30', course: msg('Algorithms'), room: 'A04' },
];

function Devices() {
  const { t, rich, lang } = useI18n();
  return (
    <div aria-hidden="true" className="relative mx-auto w-full max-w-xl select-none pb-[26px] pe-[46px] [container-type:inline-size] md:max-w-none">
      {/* 1em = 1.9 % of the illustration's width: every size below is in em. */}
      <div className="text-[1.9cqw] leading-tight">
        <div className="flex aspect-[16/10.2] overflow-hidden rounded-t-[1.4em] border-[0.8em] border-[#1b1e2e] bg-surface-50">
          {/* The rail: light, the tenant's colour as a soft wash (AppShell). */}
          <div className="flex w-[23%] shrink-0 flex-col gap-[0.2em] overflow-hidden border-e border-navy-100 bg-gradient-to-b from-brand-50/70 via-white to-white px-[0.5em] py-[0.8em] text-[0.72em] text-navy-600">
            <div className="mb-[0.8em] ms-[0.4em] flex items-center gap-[0.4em] font-display text-[1.25em] font-semibold text-navy-900">
              <img src="/brand/eduscola-mark.webp" alt="" width={301} height={301} className="h-[1.3em] w-[1.3em]" />
              <span translate="no">
                Edu<span className="text-brand-600">Scola</span>
              </span>
            </div>
            {RAIL.map((sec, i) => (
              <div key={i} className="flex flex-col gap-[0.15em]">
                {sec.group && (
                  <span className="mt-[0.5em] flex items-center gap-[0.45em] px-[0.6em] py-[0.2em] text-[0.78em] font-semibold uppercase tracking-wide text-navy-400">
                    <sec.group.icon className="h-[1.1em] w-[1.1em] shrink-0" />
                    <span className="flex-1 truncate">{t(sec.group.label)}</span>
                    <ChevronRight className="h-[1.1em] w-[1.1em] shrink-0 rotate-90" />
                  </span>
                )}
                {sec.items.map((it) => (
                  <span
                    key={it.label}
                    className={
                      'flex items-center gap-[0.6em] overflow-hidden whitespace-nowrap rounded-[0.6em] px-[0.6em] py-[0.42em] font-medium ' +
                      (it.active ? 'bg-brand-50 text-brand-700 shadow-[inset_0.22em_0_0_0_rgb(var(--accent-500))] ring-1 ring-brand-100' : '')
                    }
                  >
                    <it.icon className={'h-[1.2em] w-[1.2em] shrink-0 ' + (it.active ? 'text-accent-600' : 'text-navy-400')} />
                    <span className="truncate">{t(it.label)}</span>
                  </span>
                ))}
              </div>
            ))}
          </div>

          <div className="flex min-w-0 flex-1 flex-col">
            {/* Header: school, academic year and language, then the icons. */}
            <div className="flex items-center justify-between gap-[0.6em] border-b border-navy-100 bg-white px-[0.9em] py-[0.45em] text-[0.62em] text-navy-500">
              <span className="flex min-w-0 items-center gap-[0.5em]">
                {t('School')}
                <span className="truncate rounded-[0.4em] bg-brand-50 px-[0.6em] py-[0.15em] font-semibold text-brand-700">{t('Your institution')}</span>
              </span>
              <span className="flex shrink-0 items-center gap-[0.8em]">
                <span className="rounded-[0.4em] border border-navy-100 px-[0.5em] py-[0.15em]">2026–2027 ▾</span>
                <span className="uppercase">{lang}</span>
                <span className="h-[1.3em] w-px bg-brand-200" />
                <Bell className="h-[1.3em] w-[1.3em]" />
                <Moon className="h-[1.3em] w-[1.3em]" />
                <UserRound className="h-[1.3em] w-[1.3em]" />
                <LogOut className="h-[1.3em] w-[1.3em]" />
              </span>
            </div>

            <div className="flex min-h-0 flex-1 flex-col gap-[0.55em] px-[0.9em] py-[0.7em]">
              <div className="flex items-center justify-between rounded-[0.6em] border border-navy-100 bg-white px-[0.8em] py-[0.55em]">
                <div className="min-w-0">
                  <p className="font-display text-[1.05em] font-bold text-navy-900">{t('Good morning')} 👋</p>
                  <p className="truncate text-[0.62em] text-navy-500">
                    {rich('You are signed in to <b>{school}</b>.', { b: (c) => <span className="font-medium text-navy-700">{c}</span>, school: t('Your institution') })}
                  </p>
                </div>
                <div className="text-end">
                  <p className="font-mono text-[1.15em] font-bold tabular-nums text-brand-700">09:41:27</p>
                </div>
              </div>

              <div className="grid grid-cols-5 gap-[0.45em]">
                {TILES.map((k) => (
                  <div key={k.label} className="flex min-w-0 items-center gap-[0.45em] rounded-[0.55em] border border-navy-100 bg-white px-[0.45em] py-[0.45em]">
                    <span className={'grid h-[1.9em] w-[1.9em] shrink-0 place-items-center rounded-[0.45em] ' + k.tone}>
                      <k.icon className="h-[1.05em] w-[1.05em]" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-[0.52em] leading-tight text-navy-500">{t(k.label)}</span>
                      <span className="block font-display text-[1em] font-bold leading-tight tabular-nums text-navy-900">{k.value}</span>
                    </span>
                  </div>
                ))}
              </div>

              <div className="grid min-h-0 flex-1 grid-cols-2 gap-[0.5em]">
                <div className="flex min-h-0 flex-col overflow-hidden rounded-[0.55em] border border-navy-100 bg-white px-[0.7em] py-[0.5em]">
                  <span className="mb-[0.3em] flex items-center justify-between text-[0.66em] font-medium text-navy-700">
                    <span className="flex items-center gap-[0.4em]">
                      <CalendarRange className="h-[1.2em] w-[1.2em]" /> {t('University Calendar')}
                    </span>
                    <span className="text-[0.9em] text-brand-600">{t('View all')}</span>
                  </span>
                  {EVENTS.map((e, i) => {
                    const kind = EVENT_KIND[e.kind];
                    return (
                      <span key={e.title} className={'flex items-center gap-[0.5em] py-[0.38em] ' + (i > 0 ? 'border-t border-navy-100' : '')}>
                        <span className={'h-[0.5em] w-[0.5em] shrink-0 rounded-full ' + kind.dot} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[0.6em] font-medium text-navy-700">{t(e.title)}</span>
                          <span className="block truncate text-[0.52em] text-navy-400">{t(e.when)}</span>
                        </span>
                        <span className={'shrink-0 rounded-[0.35em] px-[0.5em] py-[0.15em] text-[0.45em] font-semibold uppercase tracking-wide ' + kind.chip}>{t(kind.label)}</span>
                      </span>
                    );
                  })}
                </div>
                <div className="flex min-h-0 flex-col overflow-hidden rounded-[0.55em] border border-navy-100 bg-white px-[0.7em] py-[0.5em]">
                  <span className="mb-[0.5em] flex items-center gap-[0.4em] text-[0.66em] font-medium text-navy-700">
                    <BookMarked className="h-[1.2em] w-[1.2em]" /> {t('Enrolments by program')}
                  </span>
                  <div className="flex flex-col gap-[0.7em] border-s border-navy-100 py-[0.3em] ms-[33%]">
                    {PROGRAMS.map((p) => (
                      <span key={p.name} className="relative flex items-center">
                        <span className="absolute end-full me-[0.6em] w-[9em] truncate text-end text-[0.52em] text-navy-500">{t(p.name)}</span>
                        <span className="h-[1.1em] rounded-e-[0.25em] bg-brand-600" style={{ width: `${p.share}%` }} />
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
        <div className="relative -mx-[3%] h-[1.3em] rounded-b-[1.6em] bg-gradient-to-b from-[#d9dce6] to-[#a9adbb]">
          <span className="absolute start-1/2 top-0 h-[0.45em] w-[8em] -translate-x-1/2 rounded-b-[0.7em] bg-[#8f93a3] rtl:translate-x-1/2" />
        </div>

        {/* The phone: the same web app, a student's home. */}
        <div className="absolute bottom-0 end-0 flex aspect-[9/17] w-[23%] flex-col overflow-hidden rounded-[1.9em] border-[0.6em] border-[#1b1e2e] bg-surface-50 shadow-[0_12px_28px_rgb(11_31_68/0.25)]">
          <span className="absolute start-1/2 top-[0.45em] z-10 h-[0.45em] w-[28%] -translate-x-1/2 rounded-full bg-[#1b1e2e] rtl:translate-x-1/2" />
          <div className="flex items-center gap-[0.5em] border-b border-navy-100 bg-white px-[0.7em] pb-[0.45em] pt-[1.4em] text-navy-500">
            <Menu className="h-[1em] w-[1em] shrink-0" />
            <img src="/brand/eduscola-mark.webp" alt="" width={301} height={301} className="h-[1.1em] w-[1.1em]" />
            <span className="flex-1" />
            <Bell className="h-[0.9em] w-[0.9em] shrink-0" />
            <UserRound className="h-[0.9em] w-[0.9em] shrink-0" />
          </div>
          <div className="flex flex-col gap-[0.45em] px-[0.55em] py-[0.55em]">
            <div className="rounded-[0.55em] border border-navy-100 bg-white px-[0.55em] py-[0.5em]">
              <p className="font-display text-[0.72em] font-bold text-navy-900">{t('Good morning')} 👋</p>
              <p className="font-mono text-[0.68em] font-bold tabular-nums text-brand-700">09:41</p>
              <div className="mt-[0.4em] flex flex-wrap gap-[0.25em] border-t border-navy-100 pt-[0.4em]">
                {STUDENT_LINKS.map((l) => (
                  <span key={l.label} className="flex items-center gap-[0.3em] rounded-[0.35em] border border-navy-100 px-[0.4em] py-[0.25em] text-[0.42em] font-medium text-navy-700">
                    <l.icon className="h-[1.2em] w-[1.2em] text-brand-600" />
                    {t(l.label)}
                  </span>
                ))}
              </div>
            </div>
            <div className="rounded-[0.55em] border border-navy-100 bg-white px-[0.55em] py-[0.45em]">
              <p className="mb-[0.25em] flex items-center gap-[0.3em] text-[0.5em] font-medium text-navy-700">
                <Clock className="h-[1.2em] w-[1.2em]" /> {t("Today's Classes")}
              </p>
              {TODAY.map((c, i) => (
                <p key={c.time} className={'flex items-center gap-[0.5em] py-[0.3em] text-[0.45em] ' + (i > 0 ? 'border-t border-navy-100' : '')}>
                  <span className="font-mono font-semibold text-brand-700">{c.time}</span>
                  <span className="min-w-0 flex-1 truncate text-navy-700">{t(c.course)}</span>
                  <span className="text-navy-400">{c.room}</span>
                </p>
              ))}
            </div>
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
