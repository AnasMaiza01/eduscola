import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { ArrowRight, Newspaper } from 'lucide-react';
import { NeivosLogo } from '../components/NeivosLogo';
import { Seo } from '../components/Seo';
import { SiteHeader } from '../components/marketing/SiteHeader';
import { SiteFooter } from '../components/marketing/SiteFooter';
import { SiteStructuredData } from '../components/StructuredData';
import { ProgramCard } from '../components/ProgramCard';
import { apiGetPrograms, apiGetBlogPosts, Program, BlogPost } from '../api';
import { useI18n } from '../i18n';
import { BrowserFrame, SectionHead, Shot, WRAP } from './landing/ui';
import {
  ClosingCall,
  Contact,
  Definition,
  Faq,
  Institutions,
  Migration,
  Mobile,
  Modules,
  Offers,
  Outcomes,
  Partners,
  Platform,
  Problems,
  ProductTour,
  Roles,
  Security,
} from './landing/sections';

/**
 * The public home page (route "/"), no sign-in required.
 *
 * ONE ARGUMENT, TOLD IN ORDER: what EduScola is (hero, definition) → the problem an
 * institution recognises → what changes → the product itself → what it is made of →
 * what each role gets → how it is built and kept apart → who it is for and how they
 * start → phones → security → migration → offers → questions → next step.
 *
 * Layout is in ./landing/sections.tsx, content in ./landing/content.ts (read the
 * honesty rules at its top before changing a claim), colour in the design tokens
 * (index.css). The page is prerendered at build time (scripts/prerender.mjs), so
 * everything a crawler should read must be in the DOM without interaction: nothing
 * here is revealed by a script.
 *
 * Positioning mirrors index.html: EduScola is an educational ERP, never "an LMS"
 * or a generic "platform".
 */
export function LandingPage() {
  useHashScroll();
  const { t } = useI18n();
  return (
    <div className="site-ui min-h-full bg-white text-navy-900">
      <Seo
        title={t('EduScola: Educational ERP for higher education and vocational training')}
        description={t('EduScola is a SaaS educational ERP that centralises student administration, teaching, online learning, quality, competencies and decision support. Each institution has a fully isolated environment, its own visual identity and its own dedicated subdomain.')}
        url="/"
      />
      {/* The two files the first screen cannot paint without: the site's typeface and
          the hero capture (the page's largest element). Declared here, not in
          index.html, because that shell is also the application's. */}
      <Helmet>
        <link rel="preload" as="font" type="font/woff2" href="/fonts/Geist-latin.woff2" crossOrigin="anonymous" />
        <link
          rel="preload"
          as="image"
          type="image/webp"
          href="/screenshots/dashboard.webp"
          imageSrcSet="/screenshots/dashboard-720.webp 720w, /screenshots/dashboard.webp 1440w"
          imageSizes={HERO_SIZES}
        />
      </Helmet>
      <SiteStructuredData />
      <SiteHeader />
      <main id="main">
        <Hero />
        <Definition />
        <Problems />
        <Outcomes />
        <ProductTour />
        <Modules />
        <Roles />
        <Platform />
        <Institutions />
        <Mobile />
        <Security />
        <Migration />
        <Offers />
        <Faq />
        <Partners />
        <FeaturedPrograms />
        <LatestPosts />
        <Contact />
        <ClosingCall />
      </main>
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
const HERO_SIZES = '(min-width: 1280px) 1120px, 92vw';

/**
 * What it is, who it is for, and the product itself — in that order, on one screen.
 *
 * The title and the paragraph are the cahier des charges' own (§7 Zone 2), close to
 * verbatim. The buttons are the three it names, in its order of prominence (§6: the
 * demonstration must be more visible than any sign-in), plus the interface tour.
 *
 * THE CENTREPIECE IS THE PRODUCT: a capture of the running dashboard, not artwork.
 * It replaced a three.js "network" animation that said nothing about an ERP and
 * cost a 600 kB chunk to say it.
 *
 * TYPE SIZE IS SET BY THE FRENCH (the default language, §12), which runs ~40 %
 * longer than the English: «Pilotez votre établissement avec une plateforme
 * éducative unifiée». `text-balance` evens the lines out.
 */
function Hero() {
  const { t, rich } = useI18n();
  return (
    <section className="relative isolate overflow-hidden">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10">
        <div className="absolute inset-x-0 top-0 h-[44rem] bg-[radial-gradient(70rem_30rem_at_50%_-6rem,rgb(var(--brand-200)/0.6),transparent_70%)]" />
        <div className="bg-grid absolute inset-x-0 top-0 h-[36rem] opacity-60 [mask-image:linear-gradient(to_bottom,black,transparent)]" />
      </div>

      <div className={`${WRAP} pb-16 pt-14 sm:pb-24 sm:pt-20 lg:pt-24`}>
        <div className="mx-auto max-w-5xl text-center">
          <p className="inline-flex items-center gap-2 rounded-full bg-white px-3.5 py-1.5 text-[0.8rem] font-semibold text-navy-700 shadow-sm ring-1 ring-navy-100">
            <span className="h-1.5 w-1.5 rounded-full bg-brand-500" aria-hidden="true" />
            {t('Educational ERP · Higher education and vocational training')}
          </p>
          <h1 className="mt-7 text-balance text-[2.5rem] font-semibold leading-[1.04] tracking-[-0.035em] text-navy-950 sm:text-6xl lg:text-[4.5rem]">
            {rich('Run your institution on <accent>one unified educational platform</accent>', {
              // Gradient text is large display type only: its lightest stop (teal-600)
              // is 3.7:1 on white, which passes for large text and would not for body.
              accent: (c) => (
                <span className="bg-gradient-to-r from-brand-700 via-brand-600 to-accent-600 bg-clip-text text-transparent">{c}</span>
              ),
            })}
          </h1>
          <p className="mx-auto mt-7 max-w-3xl text-pretty text-lg leading-relaxed text-navy-600 sm:text-xl">
            {t('EduScola brings student administration, teaching, online learning, quality, competencies and decision support together in an ERP designed for higher education and vocational training.')}
          </p>
          <div className="mt-10 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <Link to="/demo" className="site-btn-primary w-full sm:w-auto">
              {t('Request a demonstration')} <ArrowRight size={18} aria-hidden="true" />
            </Link>
            <Link to="/explorer" className="site-btn-secondary w-full sm:w-auto">
              {t('Explore the platform')}
            </Link>
          </div>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-x-6 gap-y-1 text-sm font-medium">
            <Link to="/solution" className="py-2 text-navy-600 underline-offset-4 hover:text-navy-950 hover:underline">
              {t('Discover the solution')}
            </Link>
            <Link to="/acceder" className="py-2 text-navy-600 underline-offset-4 hover:text-navy-950 hover:underline">
              {t('Sign in to EduScola')}
            </Link>
          </div>
          <p className="mt-6 text-sm text-navy-500">
            {t('Higher education and vocational training · One isolated space per institution · 14 modules in production')}
          </p>
        </div>

        <div className="relative mx-auto mt-14 max-w-6xl sm:mt-20">
          <div aria-hidden="true" className="absolute -inset-x-10 -bottom-10 top-10 -z-10 rounded-[3rem] bg-gradient-to-b from-brand-400/40 via-accent-400/20 to-transparent blur-3xl" />
          <BrowserFrame>
            <Shot
              name="dashboard"
              eager
              alt={t('The EduScola dashboard: enrolment, attendance, results and revenue on one screen')}
              sizes={HERO_SIZES}
            />
          </BrowserFrame>
        </div>

        {/* The cahier des charges' own slogan (on its cover; Annexe A "Identité"),
            and who builds the product — the hand-over from the picture to the page. */}
        <div className="mx-auto mt-14 max-w-3xl text-center sm:mt-20">
          <p className="text-balance text-2xl font-medium tracking-[-0.01em] text-navy-900 sm:text-3xl">
            {t('More than an ERP, an intelligent assistant for education')}
          </p>
          <p className="mt-4 inline-flex items-center gap-2 text-sm text-navy-500">
            <NeivosLogo wordmark={false} markClassName="h-4 w-4" /> {t('Engineered by Neivos Groupe')}
          </p>
        </div>
      </div>
    </section>
  );
}

// ── Featured programs (live from the API) ────────────────────────────────────
// Both API-driven sections render NOTHING until they have something to show, which
// keeps the page clean where there is no public catalogue or no published post.
function FeaturedPrograms() {
  const { t } = useI18n();
  const [programs, setPrograms] = useState<Program[]>([]);

  useEffect(() => {
    let alive = true;
    apiGetPrograms()
      .then((p) => alive && setPrograms(p.slice(0, 4)))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  if (programs.length === 0) return null;

  return (
    <section className="border-t border-navy-100 py-20 sm:py-28">
      <div className={WRAP}>
        <div className="flex items-end justify-between gap-4">
          <SectionHead title={t('Explore our programs')} lead={t('Find the academic track that fits your goals.')} />
          <Link to="/programs" className="hidden shrink-0 items-center gap-1.5 font-semibold text-brand-700 hover:text-brand-800 sm:inline-flex">
            {t('View all')} <ArrowRight size={18} aria-hidden="true" />
          </Link>
        </div>
        <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {programs.map((p) => (
            <ProgramCard key={p.id} program={p} />
          ))}
        </div>
        <div className="mt-8 text-center sm:hidden">
          <Link to="/programs" className="inline-flex items-center gap-1.5 font-semibold text-brand-700">
            {t('View all programs')} <ArrowRight size={18} aria-hidden="true" />
          </Link>
        </div>
      </div>
    </section>
  );
}

// ── Latest blog posts (live from the API) ────────────────────────────────────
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
    <section className="border-t border-navy-100 py-20 sm:py-28">
      <div className={WRAP}>
        <div className="flex items-end justify-between gap-4">
          <SectionHead title={t('From our blog')} lead={t('News, stories, and updates from our community.')} />
          <Link to="/blog" className="hidden shrink-0 items-center gap-1.5 font-semibold text-brand-700 hover:text-brand-800 sm:inline-flex">
            {t('Read more')} <ArrowRight size={18} aria-hidden="true" />
          </Link>
        </div>
        <div className="mt-10 grid gap-8 md:grid-cols-3">
          {posts.map((post) => (
            <Link key={post.id} to={`/blog/${post.slug}`} className="group flex flex-col">
              {post.coverImage ? (
                <img src={post.coverImage} alt="" loading="lazy" decoding="async" className="aspect-[16/10] w-full rounded-2xl object-cover" />
              ) : (
                <div className="grid aspect-[16/10] w-full place-items-center rounded-2xl bg-navy-950 text-brand-400">
                  <Newspaper size={32} aria-hidden="true" />
                </div>
              )}
              {post.publishedAt && (
                <span className="mt-5 text-xs text-navy-500">
                  {formatDate(post.publishedAt, { year: 'numeric', month: 'long', day: 'numeric' })}
                </span>
              )}
              <h3 className="mt-1.5 text-lg font-semibold leading-snug tracking-[-0.01em] group-hover:text-brand-700">{post.title}</h3>
              {post.excerpt && <p className="mt-2 line-clamp-2 text-sm text-navy-600">{post.excerpt}</p>}
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}
