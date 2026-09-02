import { Suspense, lazy, useEffect, useState, Component, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  BookOpen,
  ClipboardCheck,
  BarChart3,
  CalendarDays,
  Users,
  GraduationCap,
  ClipboardList,
  AlertTriangle,
  Check,
  ArrowRight,
  Newspaper,
  Target,
  Heart,
  ShieldCheck,
  Sparkles,
  Building2,
  Palette,
  Rocket,
  Lock,
  Globe,
  Layers,
  LayoutDashboard,
  Wallet,
  FileText,
  FolderOpen,
  MonitorPlay,
  BadgeCheck,
  Brain,
  Briefcase,
  Network,
  Settings,
  PlayCircle,
  KeyRound,
  ListChecks,
  HardDrive,
  Handshake,
  Database,
} from 'lucide-react';
import { ContactSection, CONTACT_EMAIL } from '../components/ContactSection';
import { Logo } from '../components/Logo';
import { NeivosLogo, NEIVOS_URL, NEIVOS_SERVICES_URL } from '../components/NeivosLogo';
import { Button } from '../components/ui/Button';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { Seo } from '../components/Seo';
import { SiteHeader } from '../components/marketing/SiteHeader';
import { FaqStructuredData, SiteStructuredData } from '../components/StructuredData';
import { ProgramCard } from '../components/ProgramCard';
import { apiGetPrograms, apiGetBlogPosts, Program, BlogPost } from '../api';

/**
 * Public marketing landing page (route "/") — no auth required. A faithful
 * reproduction of the original eduscola marketing landing: sticky glass navbar,
 * dotted-grid hero with a live three.js "network" scene and a gradient headline,
 * feature cards, a how-it-works band, audience cards, pricing, testimonials, an
 * FAQ accordion and a gradient CTA. Uses the shared design tokens (brand indigo /
 * accent cyan / surface slate) already in the app.
 */

// Three.js is heavy — lazy load it into its own chunk so only landing visitors pay for it.
const NetworkScene = lazy(() => import('../components/three/NetworkScene'));

const fadeUp = {
  initial: { opacity: 0, y: 16 },
  whileInView: { opacity: 1, y: 0 },
  viewport: { once: true, margin: '-80px' },
  transition: { duration: 0.5 },
} as const;

export function LandingPage() {
  useHashScroll();
  return (
    <div className="min-h-full bg-white text-surface-900">
      {/* Positioning mirrors index.html — EduScola is an ERP, never "an LMS" or
          a generic "platform". These land in <head>, which the auto-translator
          does not touch (it only walks <main>), so they stay French. */}
      <Seo
        title="EduScola — ERP éducatif pour l’enseignement supérieur et la formation professionnelle"
        description="EduScola est un ERP éducatif SaaS qui centralise la scolarité, la pédagogie, l’enseignement en ligne, la qualité, les compétences et l’aide à la décision. Chaque établissement dispose d’un environnement totalement isolé, de sa propre identité visuelle et de son sous-domaine dédié."
        url="/"
      />
      <SiteHeader />
      <main>
        <Hero />
        {/* Proof first: the product itself, straight under the hero. */}
        <InAction />
        {/* §7 zoning order: hero, the institutions' problems, then the solution. */}
        <Problems />
        {/* What it does → who operates it → what kind of establishment it is for
            → what happens to their data. Security sits BEFORE the commercial
            sections on purpose: for an institution it is a precondition, not a
            detail to reassure them with once they are interested. */}
        <Modules />
        <Audiences />
        <InstitutionTypes />
        <Security />
        <MultiTenancy />
        <Stats />
        <NeivosEcosystem />
        <HowItWorks />
        <UseCase />
        <MigrationTeaser />
        <PartnerProgram />
        <References />
        <About />
        <FeaturedPrograms />
        <LatestPosts />
        <Pricing />
        <FAQ />
        <Contact />
        <CTA />
      </main>
      <MarketingFooter />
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

// ── Navbar ──────────────────────────────────────────────────────────────────
// A mix of in-page anchors (marketing sections) and route links (the public
// marketing pages). Items with `to` render as <Link>; `href` as an anchor.
// ── Featured programs (live from the API) ────────────────────────────────────
function FeaturedPrograms() {
  const [programs, setPrograms] = useState<Program[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let alive = true;
    apiGetPrograms()
      .then((p) => alive && setPrograms(p.slice(0, 4)))
      .catch(() => undefined)
      .finally(() => alive && setLoaded(true));
    return () => {
      alive = false;
    };
  }, []);

  // Hide the whole section until we actually have programs to show (keeps the
  // homepage clean on tenants without a public catalogue yet).
  if (!loaded || programs.length === 0) return null;

  return (
    <section className="border-t border-surface-200 bg-surface-50">
      <div className="mx-auto max-w-6xl px-4 py-20 lg:px-6">
        <motion.div {...fadeUp} className="flex items-end justify-between gap-4">
          <div>
            <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">Explore our programs</h2>
            <p className="mt-2 max-w-lg text-surface-500">Find the academic track that fits your goals.</p>
          </div>
          <Link to="/programs" className="hidden shrink-0 items-center gap-1 text-sm font-medium text-brand-600 hover:gap-2 sm:inline-flex">
            View all <ArrowRight className="h-4 w-4" />
          </Link>
        </motion.div>
        <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {programs.map((p) => (
            <ProgramCard key={p.id} program={p} />
          ))}
        </div>
        <div className="mt-8 text-center sm:hidden">
          <Link to="/programs" className="inline-flex items-center gap-1 text-sm font-medium text-brand-600">
            View all programs <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </div>
    </section>
  );
}

// ── Latest blog posts (live from the API) ────────────────────────────────────
function LatestPosts() {
  const [posts, setPosts] = useState<BlogPost[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let alive = true;
    apiGetBlogPosts({ limit: 3 })
      .then((p) => alive && setPosts(p.slice(0, 3)))
      .catch(() => undefined)
      .finally(() => alive && setLoaded(true));
    return () => {
      alive = false;
    };
  }, []);

  if (!loaded || posts.length === 0) return null;

  return (
    <section className="border-t border-surface-200">
      <div className="mx-auto max-w-6xl px-4 py-20 lg:px-6">
        <motion.div {...fadeUp} className="flex items-end justify-between gap-4">
          <div>
            <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">From our blog</h2>
            <p className="mt-2 max-w-lg text-surface-500">News, stories, and updates from our community.</p>
          </div>
          <Link to="/blog" className="hidden shrink-0 items-center gap-1 text-sm font-medium text-brand-600 hover:gap-2 sm:inline-flex">
            Read more <ArrowRight className="h-4 w-4" />
          </Link>
        </motion.div>
        <div className="mt-10 grid gap-8 md:grid-cols-3">
          {posts.map((post) => (
            <Link
              key={post.id}
              to={`/blog/${post.slug}`}
              className="group flex flex-col overflow-hidden rounded-2xl border border-surface-200 bg-white transition hover:border-brand-300 hover:shadow-lg"
            >
              {post.coverImage ? (
                <img src={post.coverImage} alt="" className="h-40 w-full object-cover" />
              ) : (
                <div className="grid h-40 w-full place-items-center bg-gradient-to-br from-brand-500 to-brand-700 text-white/90">
                  <Newspaper className="h-8 w-8" />
                </div>
              )}
              <div className="flex flex-1 flex-col p-5">
                {post.publishedAt && (
                  <span className="text-xs text-surface-400">
                    {new Date(post.publishedAt).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })}
                  </span>
                )}
                <h3 className="mt-1.5 text-lg font-semibold leading-snug tracking-tight">{post.title}</h3>
                {post.excerpt && <p className="mt-2 line-clamp-2 flex-1 text-sm text-surface-500">{post.excerpt}</p>}
                <span className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-brand-600 group-hover:gap-2">
                  Read more <ArrowRight className="h-4 w-4" />
                </span>
              </div>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}

// ── Hero ────────────────────────────────────────────────────────────────────
function Hero() {
  // Only mount the three.js scene on desktop — keeps the heavy chunk off mobile entirely.
  const showScene = useMediaQuery('(min-width: 1024px)');
  return (
    <section className="relative overflow-hidden">
      <div className="bg-grid absolute inset-0 opacity-60" />
      <div className="absolute inset-0 bg-gradient-to-b from-white via-white/60 to-white" />
      <div className="relative mx-auto grid max-w-6xl items-center gap-10 px-4 pb-20 pt-10 lg:grid-cols-2 lg:px-6 lg:pb-28 lg:pt-14">
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6 }}>
          {/* flex-col wrapper so the two pills stack on their own lines rather
              than flowing side by side — both are inline-flex boxes, and inline
              flow wraps only on overflow, not by default. */}
          <div className="mb-5 flex flex-col items-start gap-2.5">
            {/* Co-branding pill, ADDITIVE to the CDC slogan below rather than a
                replacement of it: §7 Zone 2 gives that slogan close to verbatim,
                and this file's own comment on it explains why it stays
                untouched. A standalone span rather than <Badge> — Badge's
                brand-coloured classes are hardcoded in the component, and
                appending overrides via className is a losing fight against
                Tailwind's own class order in the generated stylesheet. Muted
                surface tones keep this pill visually subordinate to the
                product slogan below it. */}
            <span className="inline-flex items-center rounded-full border border-surface-200 bg-white px-2.5 py-1 text-xs font-medium text-surface-600">
              <NeivosLogo wordmark={false} markClassName="mr-1.5 h-3 w-3" /> Engineered by Neivos Groupe
            </span>
            {/* The cahier des charges' own slogan, on the cover of the document
                itself. It was nowhere on the site — which is what the Annexe A
                "Identité" control asks about. */}
            <Badge>
              <Building2 className="mr-1 h-3 w-3" /> More than an ERP, an intelligent assistant for education
            </Badge>
          </div>
          {/* §7 Zone 2 gives a proposed title and body text. Both are used
              close to verbatim: this is the promise the CDC asked the site to
              make, and "One platform, every institution" was a generic SaaS
              line that made no claim about education at all. */}
          {/* SIZING IS SET BY THE FRENCH, NOT THE ENGLISH. The site's default
              language is French (§12) and this heading is ~40 % longer there —
              "Pilotez votre établissement avec une plateforme éducative unifiée"
              against "Run your institution on one unified educational platform".
              The hero column is half of max-w-6xl (~556 px) and does not grow
              past it, so `lg:text-6xl` produced five ragged lines in French.
              52 px fits it in three.

              `text-balance` then evens those lines out instead of leaving a
              single orphaned word on the last one. Unsupported browsers simply
              wrap as before — there is nothing to fall back to. */}
          <h1 className="text-balance text-4xl font-bold leading-[1.06] tracking-tight text-surface-900 sm:text-5xl lg:text-[3.4rem]">
            Run your institution on{' '}
            <span className="bg-gradient-to-r from-brand-600 to-accent-500 bg-clip-text text-transparent">
              one unified educational platform
            </span>
          </h1>
          <p className="mt-6 max-w-xl text-pretty text-lg leading-relaxed text-surface-500">
            EduScola brings student administration, teaching, online learning, quality, competencies and
            decision support together in an ERP designed for higher education and vocational training.
          </p>
          {/* A SEPARATE paragraph, not appended to the sentence above — that one
              is the CDC's own §7 Zone 2 wording and stays verbatim so a future
              edit to it can't silently orphan this addition (or vice versa).
              "Microservices" is the term the codebase's own architecture notes
              already use for the gateway/core split over the internal bus, not
              marketing inflation. */}
          <p className="mt-2 max-w-xl text-pretty text-sm text-surface-400">
            Built on Neivos Groupe's own microservices architecture and AI practice, from the ground up for
            enterprise-scale institutions.
          </p>
          {/* §7 Zone 2 names three buttons, in this order of prominence:
              "Demander une démonstration", "Découvrir la solution",
              "Se connecter à EduScola". §6 adds the navigation rule that the
              demonstration button must be MORE visible than the Neivos
              administration access — hence primary, outline, plain link. */}
          <div className="mt-9 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <Link to="/demo" className="block">
              <Button size="lg" className="w-full sm:w-auto">
                Request a demonstration <ArrowRight className="h-4 w-4" />
              </Button>
            </Link>
            {/* ADDED as the secondary button, ahead of "Découvrir la solution":
                a prospect who wants to see the product should reach the
                interface, not another page of prose. The CDC's third button is
                kept as a plain link so the §6 prominence rule still holds —
                demonstration first, sign-in last. */}
            <Link to="/explorer" className="block">
              <Button size="lg" variant="outline" className="w-full sm:w-auto">
                Explore the platform
              </Button>
            </Link>
            <div className="flex items-center gap-4">
              <Link
                to="/solution"
                className="inline-flex items-center justify-center px-2 py-3 text-sm font-medium text-surface-600 transition hover:text-surface-900"
              >
                Discover the solution
              </Link>
              <Link
                to="/acceder"
                className="inline-flex items-center justify-center px-2 py-3 text-sm font-medium text-surface-600 transition hover:text-surface-900"
              >
                Sign in to EduScola
              </Link>
            </div>
          </div>
          <p className="mt-4 text-sm text-surface-400">
            Higher education and vocational training · One isolated space per institution · 14 modules in production
          </p>
        </motion.div>

        {showScene && (
          <div className="relative h-[480px]">
            {/* The three.js scene needs WebGL; if it's unavailable (or the chunk
                fails to load) fall back to the gradient panel instead of crashing
                the whole page. */}
            <SceneBoundary fallback={<HeroVisualFallback />}>
              <Suspense fallback={<HeroVisualFallback />}>
                <NetworkScene />
              </Suspense>
            </SceneBoundary>
          </div>
        )}
      </div>
    </section>
  );
}

// ── Built for multi-tenancy ──────────────────────────────────────────────────
const TENANCY = [
  {
    icon: Building2,
    title: 'True multi-tenancy',
    body: 'Each institution gets its own database schema and subdomain ({school}.eduscola.net). Complete data isolation — your data stays yours.',
  },
  {
    icon: Palette,
    title: 'White-label ready',
    body: 'Every institution gets custom branding, logos and colours. Your platform, your identity.',
  },
  {
    icon: Rocket,
    title: 'Instant onboarding',
    body: 'Register, set up your institution and start managing students in minutes — no complex deployment required.',
  },
  {
    icon: Lock,
    title: 'Enterprise-grade security',
    body: 'MFA, field-level encryption, SSO and role-based permissions — built for the highest education standards.',
  },
];

/**
 * §7 Zone 3 — «Problématiques des établissements». Seven problems, given
 * verbatim by the cahier des charges. The homepage previously opened on what the
 * product does; §7 asks it to open on what the reader recognises.
 */
const PROBLEMS = [
  'Data scattered across spreadsheets, with no authoritative copy',
  'No visibility on performance or on the risks building up',
  'Coordination between services done by email and corridor',
  'Teaching tools disconnected from the academic record',
  'A competency approach that is documented but not operated',
  'Quality follow-up assembled by hand before each audit',
  'The fear of losing years of data in a migration',
];

function Problems() {
  return (
    <section id="problems" className="scroll-mt-16 border-y border-surface-200 bg-surface-50/70 py-20 sm:py-28">
      <div className="mx-auto max-w-6xl px-4 lg:px-6">
        <SectionHeading
          eyebrow="The starting point"
          title="What institutions tell us"
          subtitle="Seven problems, in almost every conversation. They are symptoms of one cause: the information lives in as many places as there are services."
        />
        <div className="mt-10 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {PROBLEMS.map((p) => (
            <div key={p} className="flex items-start gap-3 rounded-xl border border-surface-200 bg-white p-4">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
              <span className="text-sm text-surface-600">{p}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/** §7 Zone 7 — «Migration», with the message the CDC proposes. */
function MigrationTeaser() {
  return (
    <section className="py-20 sm:py-28">
      <div className="mx-auto max-w-6xl px-4 lg:px-6">
        <div className="rounded-2xl border border-surface-200 bg-gradient-to-br from-brand-50/70 to-white p-8 sm:p-10">
          <div className="grid gap-8 lg:grid-cols-[1.1fr_1fr] lg:items-center">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-brand-600">Migration</p>
              <h2 className="mt-3 text-2xl font-semibold tracking-tight text-surface-900 sm:text-3xl">
                Your existing data should not become an obstacle to your digital transformation
              </h2>
              <p className="mt-4 text-surface-500">
                Migration is treated as a project with its own stages and its own acceptance — not as a data load
                performed the weekend before go-live. The previous system stays available until your teams have
                validated the result.
              </p>
              <Link to="/migration" className="mt-6 inline-flex items-center text-sm font-semibold text-brand-600 hover:text-brand-700">
                See the migration journey <ArrowRight className="ml-1.5 h-4 w-4" />
              </Link>
            </div>
            <ol className="space-y-2.5">
              {['Analysis of the existing data', 'Preparation and cleaning', 'Migration tests', 'Validation by the institution', 'Progressive deployment', 'Training and support'].map((step, i) => (
                <li key={step} className="flex items-center gap-3 rounded-lg bg-white/80 px-3 py-2 text-sm text-surface-600 ring-1 ring-surface-200">
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand-600 text-xs font-semibold text-white">
                    {i + 1}
                  </span>
                  {step}
                </li>
              ))}
            </ol>
          </div>
        </div>
      </div>
    </section>
  );
}

/**
 * §7 Zone 8 — «Références et partenaires».
 *
 * The zone exists, and says plainly that nothing is published yet. §7 forbids
 * publishing a logo without authorisation and §18 criterion 12 forbids
 * fictitious content, so the alternative — a row of grey placeholder logos, or
 * invented institution names — is not available. An empty section that explains
 * itself is the honest form of this zone until Neivos supplies authorisations.
 */
function References() {
  return (
    <section className="border-t border-surface-200 bg-surface-50/70 py-20 sm:py-28">
      <div className="mx-auto max-w-6xl px-4 lg:px-6">
        <SectionHeading
          eyebrow="Proof"
          title="References and partners"
          subtitle="Institutions and partners are named here once they have authorised it in writing."
        />
        <div className="mx-auto mt-10 max-w-2xl rounded-xl border border-dashed border-surface-300 bg-white p-6 text-center">
          <p className="text-sm text-surface-600">
            No reference is published yet. Rather than fill this section with placeholder logos, it stays empty until
            there is something real to put in it.
          </p>
          <Link to="/partenaires" className="mt-4 inline-flex items-center text-sm font-semibold text-brand-600 hover:text-brand-700">
            About our partnerships <ArrowRight className="ml-1.5 h-4 w-4" />
          </Link>
        </div>
      </div>
    </section>
  );
}

function MultiTenancy() {
  return (
    <section id="multitenancy" className="scroll-mt-16 border-y border-surface-200/70 bg-surface-50">
      <div className="mx-auto max-w-6xl px-4 py-20 sm:py-28 lg:px-6">
        <SectionHeading
          eyebrow="Built for multi-tenancy"
          title="Designed for scale & isolation"
          subtitle="One platform serving many institutions — each in its own fully isolated space, never sharing data."
        />
        <div className="mt-12 grid gap-5 sm:mt-14 sm:grid-cols-2 lg:grid-cols-4">
          {TENANCY.map((f, i) => (
            <motion.div key={f.title} {...fadeUp} transition={{ duration: 0.5, delay: i * 0.05 }}>
              <div className="card h-full transition hover:shadow-elevated">
                <span className="grid h-11 w-11 place-items-center rounded-lg bg-gradient-to-br from-brand-500 to-accent-500 text-white">
                  <f.icon className="h-5 w-5" />
                </span>
                <h3 className="mt-4 text-base font-semibold text-surface-900">{f.title}</h3>
                <p className="mt-2 text-sm text-surface-500">{f.body}</p>
              </div>
            </motion.div>
          ))}
        </div>
        <motion.p {...fadeUp} className="mt-10 flex items-center justify-center gap-2 text-center text-sm text-surface-500">
          <Globe className="h-4 w-4 shrink-0 text-brand-500" />
          Designed for universities, faculties, schools and training centers — each fully independent.
        </motion.p>
      </div>
    </section>
  );
}

// ── Stats ────────────────────────────────────────────────────────────────────
// Platform capability figures — verifiable facts about what ships, NOT customer
// counts (we don't publish numbers we can't stand behind).
//
// `value` is NOT always a number, and the isolation stat is why. As "1" it was
// the weakest tile on the page — a lone 1 reads as a shortage next to "14" and
// "ISO 21001", when the point it is making is the opposite: that an
// institution's data sits in a schema of its own and is never co-mingled.
// Stated as a word ("Isolated" → «Isolé») it asserts the property instead of
// counting it.
//
// Copy here stays ENGLISH, like the rest of this file: the public site serves
// French from the validated catalogue in i18n/marketing-fr.ts, keyed on these
// exact English strings. A French literal in this array would leak French into
// the English site AND be unreachable as a catalogue key.
const STATS = [
  {
    icon: Layers,
    value: '14',
    label: 'Integrated modules',
    detail: 'Student records, finance, planning, communication and more',
  },
  {
    icon: Database,
    value: 'Isolated',
    label: 'Per institution',
    detail: 'A dedicated database schema, never shared with another establishment',
  },
  {
    icon: Users,
    value: '5',
    label: 'Built-in roles',
    detail: 'Admin, Manager, Teacher, Parent and Student, customisable screen by screen',
  },
  {
    icon: BadgeCheck,
    value: 'ISO 21001',
    label: 'Quality management ready',
    // Each noun here maps to something the iso-competency plugin actually
    // stores: iso_requirement (clause/title), its `evidence` JSONB, the
    // `audit` table, and the `status` + `kpi` columns. "Improvement plans" was
    // deliberately NOT included — no table, column or handler backs it, and
    // this section is the page's trust signal.
    detail: 'Requirements, supporting evidence, audits and compliance status',
  },
];

function Stats() {
  return (
    <section className="mx-auto max-w-6xl px-4 py-12 lg:px-6">
      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        {STATS.map((s, i) => (
          // The lift lives on the INNER div, not on this one: framer-motion
          // animates the outer element's transform on scroll-in, and a hover
          // translate on the same node fights it.
          <motion.div key={s.label} {...fadeUp} transition={{ duration: 0.5, delay: i * 0.05 }}>
            <div className="card flex h-full flex-col transition duration-300 hover:-translate-y-1 hover:shadow-elevated motion-reduce:transform-none motion-reduce:transition-none">
              <span className="grid h-11 w-11 place-items-center rounded-lg bg-brand-50 text-brand-600">
                <s.icon className="h-5 w-5" />
              </span>
              {/* `text-3xl`, not the 4xl a pure-number row could carry: these
                  values are mixed words and numbers ("Isolated", "ISO 21001"),
                  and the longest of them has to fit a quarter-width card
                  without wrapping mid-word. */}
              <p className="mt-4 text-3xl font-bold tracking-tight text-surface-900">{s.value}</p>
              <p className="mt-1 text-sm font-semibold text-surface-700">{s.label}</p>
              <p className="mt-2 text-sm text-surface-500">{s.detail}</p>
            </div>
          </motion.div>
        ))}
      </div>
    </section>
  );
}

// ── Modules (the functional architecture) ────────────────────────────────────
// Every module the platform ships, plus — clearly flagged — what does not ship
// yet. `roadmap: true` means NO CODE EXISTS for it: it renders an explicit "On
// the roadmap" badge and must never be counted among the delivered modules.
//
// This flag used to read `onRequest` and rendered "Available on request", which
// implied a capability Neivos could deliver on demand. For Alumni that was not
// true — there is no `alumni` plugin in plugins/ at all. The cahier des charges
// requires roadmap items to be distinguished from operational ones (§7, Page
// Migration) and forbids fictitious content outright (§18). Before flipping any
// module to shipped, check that a plugin actually backs it.
//
// `feature: true` is PRESENTATION ONLY — it makes a card span two columns so
// the grid reads as a bento layout rather than fifteen identical boxes. Which
// three carry it is arithmetic, not taste: 15 cards over 3 columns is 5 even
// rows, so every extra column a card takes has to be paid back or the last row
// ends up with a gap in it. Three double-wide cards give 18 column-units = 6
// clean rows. If you add, remove or re-flag a module, re-check that the total
// (cards + one per `feature`) stays divisible by 3.
const MODULES: { icon: typeof Building2; title: string; body: string; roadmap?: boolean; feature?: boolean }[] = [
  {
    icon: LayoutDashboard,
    title: 'Dashboard',
    body: 'A live overview of enrolment, attendance, results and revenue the moment you sign in.',
    feature: true,
  },
  {
    icon: BarChart3,
    title: 'Analytics',
    body: 'Cohort performance, attendance trends and financial reporting across your whole institution.',
  },
  {
    icon: GraduationCap,
    title: 'Student records',
    body: 'Students, teachers, classes and parents — the complete registry, with role-scoped access to every record.',
  },
  {
    icon: BookOpen,
    title: 'Courses & programs',
    body: 'Subjects, modules, programs and credit structures, organised per institution.',
  },
  {
    icon: CalendarDays,
    title: 'Planning',
    body: 'Drag-and-drop timetables with live conflict detection, room allocation and a shared academic calendar.',
  },
  {
    icon: ClipboardCheck,
    title: 'Assessment',
    body: 'Grades, exams with seating plans, attendance, transcripts and full jury deliberations with PV export.',
    feature: true,
  },
  {
    icon: Wallet,
    title: 'Finance',
    body: 'Student payments, invoicing and overdue tracking, plus teacher fees calculated from taught sessions.',
  },
  {
    icon: FileText,
    title: 'Documents',
    body: 'Certificates, attestations and transcripts — requested, approved, e-signed by parents and issued as PDF.',
  },
  {
    icon: FolderOpen,
    title: 'Course materials',
    body: 'Course documents published by the teacher and downloaded by the students enrolled in that course.',
  },
  {
    icon: Target,
    title: 'Competency framework',
    body: 'Reference frameworks, course mapping, competency assessment and per-student progress tracking.',
  },
  {
    icon: BadgeCheck,
    title: 'Quality & accreditation',
    body: 'ISO 21001 requirements, compliance indicators, audits and improvement plans — accreditation-ready.',
  },
  {
    icon: Brain,
    title: 'Educational intelligence',
    body: 'AI over your own data: performance analysis, at-risk student detection and actionable recommendations.',
    feature: true,
  },
  {
    icon: Briefcase,
    title: 'Internships',
    body: 'Internship tracking end to end: company supervisors, student reports and graded evaluations with validation.',
  },
  {
    icon: Network,
    title: 'Alumni & employability',
    body: 'Graduate network, employment surveys and professional insertion statistics.',
    roadmap: true,
  },
  {
    icon: Settings,
    title: 'Administration',
    body: 'Users, roles with granular view/write permissions, institution settings and subscription management.',
  },
];

function Modules() {
  return (
    <section id="features" className="scroll-mt-16 mx-auto max-w-6xl px-4 py-20 sm:py-28 lg:px-6">
      <SectionHeading
        eyebrow="Platform modules"
        title="Everything your institution runs on"
        subtitle="Fourteen integrated modules in production, from admissions to accreditation — each institution with its own structure and data. Module availability depends on the chosen offer."
      />
      <div className="mt-12 grid gap-5 sm:mt-14 sm:grid-cols-2 lg:grid-cols-3">
        {MODULES.map((f, i) => (
          <motion.div
            key={f.title}
            {...fadeUp}
            transition={{ duration: 0.5, delay: (i % 3) * 0.04 }}
            // The bento span, from `lg` up only: at `sm` the grid is two
            // columns, where a two-column card is just a full-width band and
            // the layout stops reading as deliberate.
            className={f.feature ? 'lg:col-span-2' : undefined}
          >
            <div
              className={
                'flex h-full flex-col transition hover:shadow-elevated ' +
                (f.feature
                  ? 'card bg-gradient-to-br from-brand-50/80 via-white to-white ring-1 ring-brand-100'
                  : 'card')
              }
            >
              <div className="flex items-start justify-between gap-2">
                <span
                  className={
                    'grid place-items-center rounded-lg ' +
                    (f.feature
                      ? 'h-12 w-12 bg-gradient-to-br from-brand-500 to-accent-500 text-white shadow-sm'
                      : 'h-11 w-11 bg-brand-50 text-brand-600')
                  }
                >
                  <f.icon className={f.feature ? 'h-6 w-6' : 'h-5 w-5'} />
                </span>
                {f.roadmap && <Badge className="whitespace-nowrap">On the roadmap</Badge>}
              </div>
              <h3 className={'mt-4 font-semibold text-surface-900 ' + (f.feature ? 'text-lg' : 'text-base')}>
                {f.title}
              </h3>
              <p className={'mt-2 text-surface-500 ' + (f.feature ? 'max-w-xl text-base' : 'text-sm')}>{f.body}</p>
            </div>
          </motion.div>
        ))}
      </div>
      <motion.p {...fadeUp} className="mt-8 text-center text-sm text-surface-500">
        Plus admissions, internal messaging, bulk data import and a complete audit trail. Admissions is part of the
        Institutional offer; messaging, import and the audit trail are available on every offer.
      </motion.p>
    </section>
  );
}

// ── Powered by the Neivos ecosystem ──────────────────────────────────────────
// EduScola is Neivos Groupe's own flagship product, not a client build — this
// section says so explicitly and grounds it in things that are actually true of
// the shipped platform (see CLAUDE.md): per-tenant schema isolation, the
// security-hardening pass, the gateway/core split over an internal bus, and the
// AI assistant. No certifications or figures are claimed that Neivos itself
// does not hold — "ISO 21001 ready" (Stats, above) describes what the PRODUCT
// helps a client achieve, not a certification Neivos carries.
const NEIVOS_PILLARS = [
  {
    icon: ShieldCheck,
    title: 'Enterprise infrastructure',
    body: 'Every institution runs in its own isolated database, behind the same security hardening and high-availability practices Neivos Groupe builds for its enterprise clients.',
  },
  {
    icon: Brain,
    title: 'AI intelligence',
    body: "The built-in AI assistant and educational-intelligence modules come out of Neivos Groupe's own AI practice — the same one behind its wider portfolio of AI and digital solutions.",
  },
  {
    icon: Rocket,
    title: 'Scalable architecture',
    body: 'A gateway-and-core services architecture, connected over an internal message bus, lets EduScola grow from a single training center to a multi-campus institution without a rewrite.',
  },
];

function NeivosEcosystem() {
  return (
    <section className="border-y border-surface-200/70 bg-surface-50">
      <div className="mx-auto max-w-6xl px-4 py-20 sm:py-28 lg:px-6">
        <SectionHeading
          eyebrow="Powered by the Neivos ecosystem"
          title="Engineered on Neivos Groupe's enterprise foundation"
          subtitle="EduScola is Neivos Groupe's flagship product — the same infrastructure discipline, AI practice and architecture the group brings to every enterprise engagement."
        />
        <div className="mt-12 grid gap-5 sm:mt-14 sm:grid-cols-3">
          {NEIVOS_PILLARS.map((p, i) => (
            <motion.div key={p.title} {...fadeUp} transition={{ duration: 0.5, delay: i * 0.05 }}>
              <div className="card h-full transition hover:shadow-elevated">
                <span className="grid h-11 w-11 place-items-center rounded-lg bg-gradient-to-br from-brand-500 to-accent-500 text-white">
                  <p.icon className="h-5 w-5" />
                </span>
                <h3 className="mt-4 text-base font-semibold text-surface-900">{p.title}</h3>
                <p className="mt-2 text-sm text-surface-500">{p.body}</p>
              </div>
            </motion.div>
          ))}
        </div>
        <motion.p {...fadeUp} className="mt-10 flex items-center justify-center gap-2 text-center text-sm text-surface-500">
          <NeivosLogo wordmark={false} markClassName="h-4 w-4 shrink-0" />
          Learn more about{' '}
          <a
            href={NEIVOS_URL}
            target="_blank"
            rel="noreferrer noopener"
            className="font-medium text-brand-600 hover:text-brand-700 hover:underline"
          >
            Neivos Groupe
          </a>
          .
        </motion.p>
      </div>
    </section>
  );
}

// ── How it works ────────────────────────────────────────────────────────────
const HOW_STEPS = [
  {
    n: '01',
    t: 'Register your institution',
    b: 'Sign up and your workspace is provisioned automatically — its own database schema, its own subdomain, isolated from every other institution.',
  },
  {
    n: '02',
    t: 'Customise branding & invite users',
    b: 'Add your logo and colours, then invite admins, teachers, students and parents — each with exactly the permissions their role needs.',
  },
  {
    n: '03',
    t: 'Run your educational activities',
    b: 'Admissions, academics, planning, assessment, finance and accreditation — all from your own space, from day one.',
  },
];

function HowItWorks() {
  return (
    <section id="how" className="scroll-mt-16 bg-surface-50/60 py-20 sm:py-28">
      <div className="mx-auto max-w-6xl px-4 lg:px-6">
        <SectionHeading
          eyebrow="How it works"
          title="From sign-up to a live workspace in minutes"
          subtitle="Self-service onboarding — no deployment, no infrastructure, no waiting on IT."
        />
        <div className="mt-10 grid gap-6 sm:mt-12 md:grid-cols-3">
          {HOW_STEPS.map((s, i) => (
            <motion.div key={s.n} {...fadeUp} transition={{ duration: 0.5, delay: i * 0.06 }}>
              <div className="card h-full">
                <span className="font-mono text-sm text-brand-500">{s.n}</span>
                <h3 className="mt-3 text-base font-semibold text-surface-900">{s.t}</h3>
                <p className="mt-2 text-sm text-surface-500">{s.b}</p>
              </div>
            </motion.div>
          ))}
        </div>
      </div>
    </section>
  );
}

// ── Audiences ───────────────────────────────────────────────────────────────
/**
 * The eight publics of cahier des charges §5, each with its «attente principale»
 * and its «message prioritaire» — the CDC gives both, in a table, and the site
 * previously addressed only three of them (teachers, students, administrators).
 *
 * The five that were missing are the ones who actually sign the contract:
 * executive management, academic management, the registrar, the quality officer,
 * the IT manager and the finance officer. Selling an educational ERP to teachers
 * and students while saying nothing to the people who decide is the single
 * clearest way the old page revealed it had been written for a different product.
 *
 * `expects` is the CDC's «attente principale»; `message` is its «message
 * prioritaire», kept close to the wording the CDC proposes. Students are
 * deliberately last: §5 notes they are important USERS but not the commercial
 * target of the site — while still needing an obvious route to their space.
 */
const AUDIENCES: { icon: typeof GraduationCap; title: string; expects: string; message: string; points: string[] }[] = [
  {
    icon: Building2,
    title: 'Executive management',
    expects: 'Consolidated vision and steering',
    message: 'Decide on reliable data',
    points: [
      'One current picture of enrolment, results, attendance and revenue',
      'Indicators consolidated across programmes, sites and academic years',
      'Evidence ready for boards, ministries and accreditation bodies',
    ],
  },
  {
    icon: Layers,
    title: 'Academic management',
    expects: 'Pedagogical coordination',
    message: 'Unify programmes, assessment and competencies',
    points: [
      'Programmes, modules and credit structures held in one place',
      'Grading rules applied consistently, per programme and per class',
      'Competency frameworks mapped onto the teaching that develops them',
    ],
  },
  {
    icon: ClipboardList,
    title: 'Registrar',
    expects: 'Smooth day-to-day operations',
    message: 'Cut duplicate entry and manual work',
    points: [
      'One student record instead of a copy per service',
      'Timetables built by drag and drop, with conflicts refused',
      'Certificates and attestations issued from a tracked request',
    ],
  },
  {
    icon: BadgeCheck,
    title: 'Quality officer',
    expects: 'Traceability and improvement',
    message: 'Structure quality follow-up and action plans',
    points: [
      'ISO 21001 requirements with their compliance state and evidence',
      'Internal audit preparation and non-conformity tracking',
      'Improvement plans with owners, dates and a history of actions',
    ],
  },
  {
    icon: ShieldCheck,
    title: 'IT management',
    expects: 'Security and integration',
    message: 'Migrate and connect without disruption',
    points: [
      'A staged migration validated by the institution before switch-over',
      'Single sign-on and Microsoft 365 account provisioning',
      'Per-institution data isolation, encryption at rest and a full audit trail',
    ],
  },
  {
    icon: Wallet,
    title: 'Finance',
    expects: 'Control of the flows',
    message: 'Connect financial management to academic life',
    points: [
      'Fees, instalments and outstanding balances per student and programme',
      'Receipts issued and recorded against the student file',
      'Teacher fees computed from the sessions actually delivered',
    ],
  },
  {
    icon: GraduationCap,
    title: 'Teachers',
    expects: 'Useful teaching tools',
    message: 'Plan, assess and follow attainment',
    points: [
      'Attendance and marks entered once, in the session',
      'Competency assessment alongside conventional grading',
      'Taught hours recorded automatically from the session clock',
    ],
  },
  {
    icon: BookOpen,
    title: 'Students and parents',
    expects: 'Centralised access',
    message: 'Timetable, results, documents and fees in one place',
    points: [
      'Timetable, marks and attendance from any device',
      'Documents requested and tracked without queuing at a counter',
      'Parents see their own children — and only their own children',
    ],
  },
];

function Audiences() {
  return (
    <section id="solutions" className="scroll-mt-16 mx-auto max-w-6xl px-4 py-20 sm:py-28 lg:px-6">
      <SectionHeading
        eyebrow="Solutions"
        title="What each role gets out of it"
        subtitle="An educational ERP is bought by management, configured by IT, and lived in by everyone else. Each of these publics has a different first question — these are the answers."
      />
      <div className="mt-10 grid gap-6 sm:mt-12 md:grid-cols-2 lg:grid-cols-4">
        {AUDIENCES.map((a, i) => (
          <motion.div key={a.title} {...fadeUp} transition={{ duration: 0.5, delay: (i % 4) * 0.05 }}>
            <div className="card h-full">
              <span className="grid h-11 w-11 place-items-center rounded-lg bg-brand-50 text-brand-600">
                <a.icon className="h-5 w-5" />
              </span>
              <h3 className="mt-4 text-base font-semibold text-surface-900">{a.title}</h3>
              <p className="mt-1 text-xs font-medium uppercase tracking-wide text-surface-400">{a.expects}</p>
              <p className="mt-2 text-sm font-medium text-brand-700">{a.message}</p>
              <ul className="mt-4 space-y-2.5">
                {a.points.map((p) => (
                  <li key={p} className="flex items-start gap-2.5 text-sm text-surface-600">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-brand-500" /> {p}
                  </li>
                ))}
              </ul>
            </div>
          </motion.div>
        ))}
      </div>
    </section>
  );
}

/*
 * ── Pricing ─────────────────────────────────────────────────────────────────
 * Every figure here must be TRUE OF THE SHIPPED PRODUCT.
 *
 * This block previously advertised "Free — for 14 days · Up to 25 students" and
 * "499 DT / month". Neither was backed by anything: there is no trial mechanism
 * and no billing integration anywhere in the codebase, and the real starter cap
 * is 200 students, not 25. Publishing prices and limits the platform cannot
 * honour is precisely the "contenu fictif" the cahier des charges rejects (§18),
 * and §7 explicitly allows prices to be "communiqués sur devis selon la
 * politique commerciale de Neivos" — which is what we do until Neivos validates
 * a public price list AND a billing flow exists to charge it.
 *
 * The three offers mirror the CDC §7 table (Essentielle / Professionnelle /
 * Institutionnelle). The bullets are derived from the REAL tier definitions in
 * packages/contracts/src/subscription.ts — TIER_LIMITS for the caps and
 * FEATURES_MAP for the capabilities. If you change a tier there, change it here.
 * Do not add a bullet that no feature key backs, and do not state a support or
 * SLA commitment until Neivos has validated it commercially.
 */
const PLANS: {
  name: string;
  audience: string;
  price: string;
  period: string | null;
  cta: string;
  to?: string;
  href?: string;
  highlight: boolean;
  features: string[];
}[] = [
  {
    name: 'Essential',
    audience: 'Small structures',
    price: 'Sur devis',
    period: null,
    cta: 'Start Your Institution',
    to: '/register',
    highlight: false,
    features: [
      'Up to 200 students, 20 teachers, 50 classes',
      'Students, teachers, courses and classes',
      'Programs and modules',
      'Your own subdomain and custom branding',
    ],
  },
  {
    name: 'Professional',
    audience: 'Structured institutions',
    price: 'Sur devis',
    period: null,
    cta: 'Request a proposal',
    href: '#contact',
    highlight: true,
    features: [
      'Up to 1,000 students, 100 teachers, 500 classes',
      'Grades, exams, attendance and transcripts',
      'Programs, modules and student payments',
    ],
  },
  {
    name: 'Institutional',
    audience: 'Large structures and groups',
    price: 'Sur devis',
    period: null,
    cta: 'Request a proposal',
    href: '#contact',
    highlight: false,
    features: [
      'Unlimited students, teachers and classes',
      'Teacher, student and parent spaces',
      'Timetabling, admissions, internships and documents',
      'Quality (ISO 21001), competencies and educational intelligence',
      'Microsoft Teams integration, SSO and MFA',
    ],
  },
];

function Pricing() {
  return (
    <section id="pricing" className="bg-surface-50/60 py-20 sm:py-28">
      <div className="mx-auto max-w-6xl px-4 lg:px-6">
        <SectionHeading
          eyebrow="Offers"
          title="An offer for every size of institution"
          subtitle="Three levels of coverage, from a single structure to a multi-site group. Pricing is established with you and communicated on quote."
        />
        <div className="mt-10 grid gap-6 sm:mt-12 lg:grid-cols-3">
          {PLANS.map((p) => (
            <motion.div key={p.name} {...fadeUp}>
              <div className={`card flex h-full flex-col ${p.highlight ? 'ring-2 ring-brand-500 shadow-glow' : ''}`}>
                {p.highlight && <Badge className="mb-3 w-fit">Most popular</Badge>}
                <h3 className="text-base font-semibold text-surface-900">{p.name}</h3>
                <p className="mt-1 text-sm text-surface-500">{p.audience}</p>
                <div className="mt-3 flex items-baseline gap-1">
                  <span className="text-3xl font-semibold text-surface-900">{p.price}</span>
                  {p.period && <span className="text-sm text-surface-400">{p.period}</span>}
                </div>
                <ul className="mt-5 flex-1 space-y-3">
                  {p.features.map((f) => (
                    <li key={f} className="flex items-center gap-2 text-sm text-surface-600">
                      <Check className="h-4 w-4 text-brand-500" /> {f}
                    </li>
                  ))}
                </ul>
                {p.to ? (
                  <Link to={p.to} className="mt-6">
                    <Button className="w-full" variant={p.highlight ? 'primary' : 'outline'}>
                      {p.cta}
                    </Button>
                  </Link>
                ) : (
                  <a href={p.href} className="mt-6">
                    <Button className="w-full" variant={p.highlight ? 'primary' : 'outline'}>
                      {p.cta}
                    </Button>
                  </a>
                )}
              </div>
            </motion.div>
          ))}
        </div>
        <motion.p {...fadeUp} className="mt-8 text-center text-sm text-surface-500">
          Implementation, support and specific developments are quoted separately. Contact us for a proposal tailored
          to your institution.
        </motion.p>
      </div>
    </section>
  );
}

/*
 * ── Testimonials ────────────────────────────────────────────────────────────
 * REMOVED, deliberately. This section used to render three invented quotes
 * attributed to invented people ("Dr. Amel B. · Dean of Studies", "Marc L. ·
 * Lecturer", "Sofia R. · Head of E-Learning"). Fabricated proof is exactly what
 * the cahier des charges rejects — §18 ("Aucun ancien nom de produit ou contenu
 * fictif ne subsiste") and §7 Zone 8, which requires "témoignages validés" and
 * states that no logo may be published without authorisation.
 *
 * To restore this section: Neivos supplies real, written-consent testimonials
 * (institution, person, role, quote) — then it comes back as a CMS-managed
 * collection, not a hardcoded array. Do NOT reintroduce placeholder quotes.
 */

// ── FAQ ─────────────────────────────────────────────────────────────────────
const FAQS = [
  {
    q: 'How isolated is each institution’s data?',
    a: 'Completely. Every institution gets its own database schema and a dedicated subdomain — data is never shared or co-mingled between institutions, and every request is scoped by role on top of that.',
  },
  {
    q: 'Can several institutions really run on the same platform?',
    a: 'Yes — that is the core design. Universities, faculties, schools and training centers each run in their own fully independent space, with their own branding, users, roles and data, all on one platform.',
  },
  {
    q: 'How long does onboarding take?',
    a: 'Minutes. Registration provisions your workspace automatically — schema, modules and default roles included. There is no deployment step and nothing to install.',
  },
  {
    q: 'Can I bring my existing courses?',
    a: 'Yes. Build courses from scratch or import your materials — PDFs, slides and videos — into modules and lessons.',
  },
  {
    q: 'Does it work on phones and tablets?',
    a: 'Yes. EduScola is fully responsive, so students and teachers can learn and teach from any device.',
  },
  {
    q: 'How does grading work?',
    a: 'Set assignments and quizzes with due dates. Students submit online, you grade and give feedback in one place, and grades roll up automatically.',
  },
  {
    q: 'How does billing work?',
    a: 'Plans are based on the number of active students. Start on a free trial and upgrade in-product whenever you’re ready.',
  },
];

function FAQ() {
  return (
    <section id="faq" className="bg-surface-50/60 py-20 sm:py-28">
      <div className="mx-auto max-w-3xl px-4 lg:px-6">
        <SectionHeading eyebrow="FAQ" title="Questions, answered" />
        {/* §15 structured data: a FAQPage is declared ONLY here, where the
            questions and answers are genuinely rendered on the page. */}
        <FaqStructuredData items={FAQS.map((f) => ({ question: f.q, answer: f.a }))} />
        <div className="mt-10 divide-y divide-surface-200 overflow-hidden rounded-xl border border-surface-200 bg-white">
          {FAQS.map((f) => (
            <details key={f.q} className="group p-5">
              <summary className="flex cursor-pointer list-none items-center justify-between text-sm font-medium text-surface-900">
                {f.q}
                <span className="text-surface-400 transition group-open:rotate-45">+</span>
              </summary>
              <p className="mt-3 text-sm text-surface-500">{f.a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

// ── CTA ─────────────────────────────────────────────────────────────────────
// ── About ───────────────────────────────────────────────────────────────────
// Folded in from the old /about route so the story lives on the one page.
// Copy stays ENGLISH — autotranslate renders French and restores English from
// the DOM, so a French literal here would make English unreachable.
const VALUES = [
  {
    icon: <Target size={22} />,
    title: 'Purpose-built for schools',
    body: 'Every feature is designed around how institutions actually run — admissions, academics, and administration in one connected platform.',
  },
  {
    icon: <Heart size={22} />,
    title: 'Student-first',
    body: 'We measure success by student outcomes. Our tools free educators from busywork so they can focus on teaching.',
  },
  {
    icon: <ShieldCheck size={22} />,
    title: 'Secure and private',
    body: 'Complete isolation between institutions, role-based access, and data protection are built into the foundation — not bolted on.',
  },
  {
    icon: <Sparkles size={22} />,
    title: 'Always improving',
    body: 'A modular, plugin-based architecture means new capabilities ship continuously without disrupting your workflow.',
  },
];

function About() {
  return (
    <section id="about" className="scroll-mt-16 border-y border-surface-200/70 bg-surface-50">
      <div className="mx-auto max-w-6xl px-4 py-20 sm:py-28 lg:px-6">
        <SectionHeading
          eyebrow="About us"
          title="Built in Tunisia, for schools everywhere"
          subtitle="EduScola brings admissions, academics, and administration together in one place — so your team spends less time on paperwork and more time on students."
        />
        {/* The mission in one sentence — the line to remember if a visitor reads
            nothing else here. Same wording as the /a-propos page, deliberately. */}
        <motion.p
          {...fadeUp}
          className="mx-auto mt-10 max-w-3xl rounded-2xl border border-brand-200 bg-white p-6 text-center text-lg text-surface-700"
        >
          Simplify the daily running of institutions, so that their teams can devote more of their time to teaching.
        </motion.p>
        <div className="mt-12 grid gap-6 sm:grid-cols-2">
          {VALUES.map((v) => (
            <motion.div key={v.title} {...fadeUp} className="rounded-2xl border border-surface-200 bg-white p-6">
              <div className="grid h-12 w-12 place-items-center rounded-xl bg-brand-50 text-brand-600">{v.icon}</div>
              <h3 className="mt-4 text-lg font-semibold">{v.title}</h3>
              <p className="mt-2 text-sm text-surface-500">{v.body}</p>
            </motion.div>
          ))}
        </div>
      </div>
    </section>
  );
}

// ── Contact ─────────────────────────────────────────────────────────────────
// The same ContactSection the /contact route renders, so the published address
// and the form stay in one place.
function Contact() {
  return (
    <section id="contact" className="scroll-mt-16 bg-white">
      <div className="mx-auto max-w-6xl px-4 py-20 sm:py-28 lg:px-6">
        <ContactSection />
      </div>
    </section>
  );
}

function CTA() {
  return (
    <section className="mx-auto max-w-6xl px-4 py-20 sm:py-28 lg:px-6">
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-brand-600 to-accent-600 px-6 py-12 text-center text-white sm:px-8 sm:py-14">
        <div className="bg-grid absolute inset-0 opacity-20" />
        <div className="relative">
          <h2 className="text-3xl font-semibold tracking-tight">Launch your institution on EduScola</h2>
          <p className="mx-auto mt-3 max-w-xl text-white/80">
            Create your tenant, brand it as your own and start managing students — in a single afternoon, with your
            data fully isolated from every other institution on the platform.
          </p>
          <div className="mt-7 flex flex-col justify-center gap-3 sm:flex-row">
            <Link to="/register" className="block">
              <Button size="lg" className="w-full bg-white text-brand-700 hover:bg-white/90 sm:w-auto">
                Start Your Institution
              </Button>
            </Link>
            <a href="#contact" className="block">
              <Button
                size="lg"
                variant="outline"
                className="w-full border-white/40 bg-transparent text-white hover:bg-white/10 sm:w-auto"
              >
                Request a Demo
              </Button>
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}

// ── EduScola in action (the walkthrough) ─────────────────────────────────────
/**
 * §7 Zone 3, «Découvrez EduScola en action». The most persuasive thing this
 * site can show an institution is the product itself.
 *
 * THERE IS NO RECORDED WALKTHROUGH YET and this section does not pretend
 * otherwise: `demoVideo()` returns null until a real capture exists, and the
 * fallback offers what genuinely does exist — the interface tour built from the
 * screenshots `scripts/capture-screenshots.mjs` takes of the running product,
 * and a demonstration given live by a person. Record the video, return its file
 * from `demoVideo()`, and the player replaces the fallback with no other edit.
 *
 * An embedded stock video, or a player over a "coming soon" poster, would be
 * the same fault as an invented testimonial: proof that isn't.
 */
interface DemoVideo {
  /** Public path or URL of the recorded walkthrough. */
  src: string;
  /** Still frame shown before playback. */
  poster: string;
  /** Running time, as displayed to the visitor. */
  length: string;
}

function demoVideo(): DemoVideo | null {
  return null;
}

function InAction() {
  const video = demoVideo();
  return (
    <section id="in-action" className="scroll-mt-16 border-y border-surface-200/70 bg-surface-50">
      <div className="mx-auto max-w-6xl px-4 py-20 sm:py-28 lg:px-6">
        <SectionHeading
          eyebrow="See it working"
          title="Discover EduScola in action"
          subtitle="One platform to centralise the academic, administrative and financial management of your institution."
        />
        <motion.div
          {...fadeUp}
          className="mx-auto mt-10 max-w-4xl overflow-hidden rounded-2xl border border-surface-200 bg-white shadow-elevated"
        >
          {video ? (
            <video className="aspect-video w-full bg-surface-900" controls preload="none" poster={video.poster} src={video.src} />
          ) : (
            <picture>
              <source type="image/webp" srcSet="/screenshots/dashboard.webp" />
              <img
                src="/screenshots/dashboard.png"
                alt="The EduScola dashboard, captured in the running application"
                loading="lazy"
                className="w-full border-b border-surface-200"
              />
            </picture>
          )}
          <div className="p-6 text-center">
            <p className="mx-auto max-w-2xl text-sm text-surface-500">
              {/* Two separate text nodes on purpose: the catalogue translates a
                  whole text node, so a template literal carrying the running
                  time would be untranslatable as a single string. */}
              {video ? (
                <>Guided walkthrough of the platform — {video.length}</>
              ) : (
                'The recorded walkthrough is being produced. Until it is published, the interface tour below is made of screenshots taken from the running application, and a demonstration is given live by a person — no slideware.'
              )}
            </p>
            <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
              <Link to="/explorer" className="block">
                <Button size="lg" className="w-full sm:w-auto">
                  <PlayCircle className="h-4 w-4" /> Explore the platform
                </Button>
              </Link>
              <Link to="/demo" className="block">
                <Button size="lg" variant="outline" className="w-full sm:w-auto">
                  Request a demonstration
                </Button>
              </Link>
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  );
}

// ── Institution types ────────────────────────────────────────────────────────
// EXAMPLES OF INSTITUTION TYPES, NOT A CUSTOMER LIST. The distinction is the
// whole point of the section and is stated on the page itself: naming an
// institution here would require its written authorisation (see References).
const INSTITUTION_TYPES = [
  {
    icon: GraduationCap,
    title: 'Universities and higher education schools',
    body: 'Several faculties or specialities, juries and deliberation, transcripts and accreditation obligations.',
  },
  {
    icon: Building2,
    title: 'Private institutions',
    body: 'Enrolment, tuition and instalments followed alongside the academic record rather than in a separate ledger.',
  },
  {
    icon: MonitorPlay,
    title: 'IT training centres',
    body: 'Short cohorts starting all year, trainers paid by delivered session, and course documents shared with each cohort.',
  },
  {
    icon: Briefcase,
    title: 'Vocational training centres',
    body: 'Competency frameworks, internships in companies and the paperwork each of them produces.',
  },
  {
    icon: Network,
    title: 'Training organisations',
    body: 'Several sites and programmes under one roof, each needing its own planning, attendance and reporting.',
  },
];

function InstitutionTypes() {
  return (
    <section id="institutions" className="scroll-mt-16 mx-auto max-w-6xl px-4 py-20 sm:py-28 lg:px-6">
      <SectionHeading
        eyebrow="Who it is built for"
        title="A platform designed for different kinds of institution"
        subtitle="The five profiles below are examples of the establishments EduScola is designed for. They are not customers, and no institution is named on this site without its written authorisation."
      />
      <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {INSTITUTION_TYPES.map((t, i) => (
          <motion.div key={t.title} {...fadeUp} transition={{ duration: 0.5, delay: i * 0.05 }}>
            <div className="card h-full transition hover:shadow-elevated">
              <span className="grid h-11 w-11 place-items-center rounded-lg bg-brand-50 text-brand-600">
                <t.icon className="h-5 w-5" />
              </span>
              <h3 className="mt-4 text-base font-semibold text-surface-900">{t.title}</h3>
              <p className="mt-2 text-sm text-surface-500">{t.body}</p>
            </div>
          </motion.div>
        ))}
      </div>
    </section>
  );
}

// ── Security and data protection ─────────────────────────────────────────────
// EVERY CARD DESCRIBES SOMETHING THE PLATFORM ACTUALLY IMPLEMENTS, and says
// only what it does. No certification is claimed, because none has been
// obtained; there is no "bank-level security" and no "100 % secure", because
// neither means anything. Before adding a card here, check the code:
//   access control   → the role permission matrix + FeatureGuard
//   isolation        → one Postgres schema per institution (t_<tenant>)
//   authentication   → Argon2 hashing, signed sessions with expiry, optional MFA
//   data protection  → field-level encryption of personal data at rest
//   traceability     → the audit trail module, plus platform-side audit records
//   backups          → scripts/backup.sh (pg_dump, daily/weekly/monthly rotation)
const SECURITY = [
  {
    icon: KeyRound,
    title: 'Access control',
    body: 'Each user holds only the permissions their role requires. Roles are defined by the institution, screen by screen, in viewing and in writing.',
  },
  {
    icon: Building2,
    title: 'Institution isolation',
    body: 'Each institution keeps its data in its own database schema. One establishment never reads another’s records.',
  },
  {
    icon: Lock,
    title: 'Secure authentication',
    body: 'Passwords are hashed, sessions expire, and two-factor authentication can be required. Single sign-on is available where the institution already uses it.',
  },
  {
    icon: ShieldCheck,
    title: 'Data protection',
    body: 'Personal information is handled with protection mechanisms appropriate to its sensitivity, including encryption of the most sensitive fields.',
  },
  {
    icon: ListChecks,
    title: 'Traceability',
    body: 'Significant operations are recorded so they can be reviewed afterwards — who changed what, and when.',
  },
  {
    icon: HardDrive,
    title: 'Backups',
    body: 'A backup strategy with regular rotation protects against data loss, and restoration is part of the operating procedure.',
  },
];

function Security() {
  return (
    <section id="security" className="scroll-mt-16 border-y border-surface-200/70 bg-surface-50">
      <div className="mx-auto max-w-6xl px-4 py-20 sm:py-28 lg:px-6">
        <SectionHeading
          eyebrow="Trust"
          title="Security and data protection"
          subtitle="What the platform does with the data an institution entrusts to it, described precisely."
        />
        <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {SECURITY.map((s, i) => (
            <motion.div key={s.title} {...fadeUp} transition={{ duration: 0.5, delay: i * 0.05 }}>
              <div className="card h-full">
                <span className="grid h-11 w-11 place-items-center rounded-lg bg-white text-brand-600 ring-1 ring-surface-200">
                  <s.icon className="h-5 w-5" />
                </span>
                <h3 className="mt-4 text-base font-semibold text-surface-900">{s.title}</h3>
                <p className="mt-2 text-sm text-surface-500">{s.body}</p>
              </div>
            </motion.div>
          ))}
        </div>
        {/* The honest counterweight to a security section: what is NOT claimed. */}
        <motion.p {...fadeUp} className="mx-auto mt-8 max-w-3xl text-center text-sm text-surface-500">
          EduScola claims no security certification and publishes no availability figure it does not measure. What is
          described here is what the platform implements, and it can be reviewed in detail with your technical teams.
        </motion.p>
      </div>
    </section>
  );
}

// ── Use case ─────────────────────────────────────────────────────────────────
// AN ILLUSTRATION, NOT A CASE STUDY. It describes a situation institutions
// describe to us, not a named customer and not a measured result — hence
// "intended outcome" rather than a percentage nobody can check. The day a real
// institution agrees to be written up, that becomes a different section with a
// name on it.
const USE_CASE_BEFORE = [
  'Spreadsheets passed between services, each with its own version',
  'Paper files for enrolment, attendance and justifications',
  'Instant messaging for anything urgent, with no trace afterwards',
  'Separate tools for marks, timetables and payments',
];
const USE_CASE_AFTER = [
  'Students, classes and programmes in one record',
  'Attendance and marks entered where they are produced',
  'Timetables built with conflicts detected as you go',
  'Tuition, instalments and receipts against the same student file',
  'Reports read from the data instead of rebuilt from it',
];

function UseCase() {
  return (
    <section className="mx-auto max-w-6xl px-4 py-20 sm:py-28 lg:px-6">
      <SectionHeading
        eyebrow="Use case"
        title="What changes, concretely"
        subtitle="An illustrative example of a situation institutions describe to us. It is not a customer case study and reports no measured result."
      />
      <div className="mt-10 rounded-2xl border border-surface-200 bg-white p-6 sm:p-8">
        <Badge>
          <Sparkles className="mr-1 h-3 w-3" /> Example: a training centre
        </Badge>
        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-surface-200 bg-surface-50 p-5">
            <h3 className="text-sm font-semibold uppercase tracking-wide text-surface-500">Before</h3>
            <ul className="mt-3 space-y-2">
              {USE_CASE_BEFORE.map((b) => (
                <li key={b} className="flex items-start gap-2 text-sm text-surface-600">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" /> {b}
                </li>
              ))}
            </ul>
          </div>
          <div className="rounded-xl border border-brand-200 bg-brand-50/50 p-5">
            <h3 className="text-sm font-semibold uppercase tracking-wide text-brand-700">With EduScola</h3>
            <ul className="mt-3 space-y-2">
              {USE_CASE_AFTER.map((b) => (
                <li key={b} className="flex items-start gap-2 text-sm text-surface-600">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" /> {b}
                </li>
              ))}
            </ul>
          </div>
        </div>
        <p className="mt-6 text-sm text-surface-500">
          <span className="font-semibold text-surface-900">Intended outcome:</span> management centralised in one
          place, and a clearer view of what is actually happening in the institution.
        </p>
      </div>
    </section>
  );
}

// ── Pilot institutions ───────────────────────────────────────────────────────
function PartnerProgram() {
  return (
    <section id="pilot" className="scroll-mt-16 border-y border-surface-200/70 bg-surface-50">
      <div className="mx-auto max-w-4xl px-4 py-16 text-center sm:py-20 lg:px-6">
        <Badge>
          <Handshake className="mr-1 h-3 w-3" /> Pilot programme
        </Badge>
        <h2 className="mt-4 text-3xl font-semibold tracking-tight text-surface-900">Become a partner institution</h2>
        <p className="mx-auto mt-4 max-w-2xl text-surface-500">
          We are looking for institutions willing to take part in the first deployment phases of EduScola and to
          contribute to how it evolves. You get close support throughout, and a say in building the platform around
          what your establishment actually needs.
        </p>
        <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
          <Link to="/demo" className="block">
            <Button size="lg" className="w-full sm:w-auto">
              Become a partner institution <ArrowRight className="h-4 w-4" />
            </Button>
          </Link>
          <Link to="/partenaires" className="block">
            <Button size="lg" variant="outline" className="w-full sm:w-auto">
              How partnerships work
            </Button>
          </Link>
        </div>
      </div>
    </section>
  );
}

// ── Footer ──────────────────────────────────────────────────────────────────
// Every entry resolves to something real: an in-page anchor, a route, or a
// mailto. The previous version rendered all twelve as href="#" dead links —
// don't reintroduce a link here without a destination that exists.
const FOOTER_COLS: { title: string; links: { label: string; to?: string; href?: string }[] }[] = [
  {
    title: 'Product',
    links: [
      { label: 'Solution', to: '/solution' },
      { label: 'Modules', to: '/modules' },
      { label: 'Intelligence, quality & competencies', to: '/intelligence-qualite-competences' },
      { label: 'Migration & integration', to: '/migration' },
      { label: 'Offers', to: '/offres' },
      { label: 'FAQ', href: '#faq' },
    ],
  },
  {
    title: 'Company',
    links: [
      { label: 'About Neivos', to: '/a-propos' },
      { label: 'Partners & references', to: '/partenaires' },
      { label: 'Resources', to: '/ressources' },
      { label: 'Blog', to: '/blog' },
      { label: 'Contact', href: '#contact' },
    ],
  },
  {
    title: 'Get started',
    links: [
      { label: 'Request a demonstration', to: '/demo' },
      { label: 'Sign in', to: '/acceder' },
      { label: 'Apply now', to: '/apply' },
      { label: 'Create institution', to: '/register' },
      { label: CONTACT_EMAIL, href: `mailto:${CONTACT_EMAIL}` },
    ],
  },
  // Legal notices are a §11 requirement and must be reachable from every page.
  // Titles stay French: these pages are published in French and are not
  // auto-translated (see LegalNoticePage.tsx).
  {
    title: 'Legal',
    links: [
      { label: 'Mentions légales', to: '/mentions-legales' },
      { label: 'Politique de confidentialité', to: '/confidentialite' },
      { label: 'Conditions générales', to: '/conditions-generales' },
      { label: 'Politique de cookies', to: '/politique-cookies' },
    ],
  },
];

function MarketingFooter() {
  return (
    <footer className="border-t border-surface-200 bg-surface-50">
      {/* The homepage uses its own chrome rather than MarketingLayout, so the
          site-wide Organization + SoftwareApplication graph is emitted here. */}
      <SiteStructuredData />
      <div className="mx-auto max-w-6xl px-4 py-12 lg:grid lg:grid-cols-4 lg:gap-8 lg:px-6">
        <div className="max-w-xs">
          <Logo />
          {/* Same positioning as <head>: ERP first. The footer sits OUTSIDE
              <main>, so the auto-translator never reaches it — keep it in the
              surrounding language (English) rather than mixing. */}
          <p className="mt-3 text-sm font-medium text-surface-700">
            EduScola — Educational ERP for higher education and vocational training
          </p>
          <p className="mt-2 text-sm text-surface-500">
            One secure, isolated space per institution: your own data, your own branding, your own subdomain — for
            universities, faculties, schools and training centers.
          </p>
        </div>
        <div className="mt-10 grid grid-cols-2 gap-8 sm:grid-cols-3 lg:col-span-3 lg:mt-0">
          {FOOTER_COLS.map((col) => (
            <div key={col.title}>
              <p className="text-sm font-semibold text-surface-900">{col.title}</p>
              <ul className="mt-3 space-y-1">
                {col.links.map((l) => (
                  <li key={l.label}>
                    {l.to ? (
                      <Link to={l.to} className="inline-block py-1 text-sm text-surface-500 hover:text-surface-900">
                        {l.label}
                      </Link>
                    ) : (
                      <a href={l.href} className="inline-block py-1 text-sm text-surface-500 hover:text-surface-900">
                        {l.label}
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
      {/* Explicit Neivos declaration, ABOVE the copyright bar rather than
          folded into it — a one-line credit in an 11px row is easy to miss,
          and this is the positioning statement the site exists to make. */}
      <div className="border-t border-surface-200">
        <div className="mx-auto max-w-6xl px-4 pt-8 lg:px-6">
          <div className="flex flex-col items-center gap-4 rounded-xl border border-surface-200 bg-white px-6 py-5 text-center sm:flex-row sm:justify-between sm:text-left">
            <div className="flex items-center gap-3">
              <NeivosLogo wordmark={false} markClassName="h-8 w-8" />
              <p className="text-sm text-surface-600">
                EduScola is an enterprise product designed and engineered by{' '}
                <a
                  href={NEIVOS_URL}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="font-semibold text-surface-900 underline-offset-2 hover:text-brand-600 hover:underline"
                >
                  Neivos Groupe
                </a>
                .
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-4 text-sm font-medium">
              <a
                href={NEIVOS_URL}
                target="_blank"
                rel="noreferrer noopener"
                className="text-surface-600 transition hover:text-brand-600"
              >
                neivos-group.com
              </a>
              <span aria-hidden="true" className="text-surface-300">
                ·
              </span>
              <a
                href={NEIVOS_SERVICES_URL}
                target="_blank"
                rel="noreferrer noopener"
                className="text-surface-600 transition hover:text-brand-600"
              >
                Neivos services
              </a>
            </div>
          </div>
        </div>
        <div className="mx-auto flex max-w-6xl flex-col items-center gap-3 px-4 py-6 text-xs text-surface-400 sm:flex-row sm:justify-between lg:px-6">
          <p>© 2025 EduScola. All rights reserved.</p>
          <p>Engineered in Tunisia</p>
        </div>
      </div>
    </footer>
  );
}

// ── Shared ──────────────────────────────────────────────────────────────────
/** The gradient stand-in shown while the 3D scene loads, or if WebGL is unavailable. */
function HeroVisualFallback() {
  return (
    <div className="h-full w-full animate-pulse rounded-2xl bg-gradient-to-br from-brand-100 to-accent-500/10" />
  );
}

/** Catches a WebGL/render failure in the three.js scene so it never blanks the page. */
class SceneBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function Badge({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={`inline-flex items-center rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700 ring-1 ring-inset ring-brand-600/20 ${className}`}
    >
      {children}
    </span>
  );
}

function SectionHeading({ eyebrow, title, subtitle }: { eyebrow: string; title: string; subtitle?: ReactNode }) {
  return (
    <motion.div {...fadeUp} className="mx-auto max-w-2xl text-center">
      <p className="text-sm font-semibold uppercase tracking-[0.14em] text-brand-600">{eyebrow}</p>
      <h2 className="mt-3 text-3xl font-bold tracking-tight text-surface-900 sm:text-4xl">{title}</h2>
      {subtitle && <p className="mt-4 text-lg leading-relaxed text-surface-500">{subtitle}</p>}
    </motion.div>
  );
}
