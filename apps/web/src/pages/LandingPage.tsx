import { Suspense, lazy, useEffect, useState, Component, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  BookOpen,
  ClipboardCheck,
  BarChart3,
  CalendarDays,
  Users,
  GraduationCap,
  Award,
  Check,
  ArrowRight,
  Menu,
  X,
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
  MonitorPlay,
  BadgeCheck,
  Brain,
  Briefcase,
  Network,
  Settings,
} from 'lucide-react';
import { ContactSection, CONTACT_EMAIL } from '../components/ContactSection';
import { Logo } from '../components/Logo';
import { Button } from '../components/ui/Button';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { Seo } from '../components/Seo';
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
      <Seo
        title="EduScola — The Multi-Tenant Educational Platform"
        description="One platform, many institutions. Universities, faculties, schools and training centers each get a fully isolated environment, custom branding and a dedicated subdomain — with 15 integrated modules from admissions to accreditation."
        url="/"
      />
      <MarketingNav />
      <main>
        <Hero />
        <MultiTenancy />
        <Stats />
        <Modules />
        <HowItWorks />
        <Audiences />
        <About />
        <FeaturedPrograms />
        <LatestPosts />
        <Pricing />
        <Testimonials />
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
const NAV: { to?: string; href?: string; label: string }[] = [
  { href: '#features', label: 'Features' },
  { href: '#solutions', label: 'Solutions' },
  { href: '#how', label: 'How it works' },
  { href: '#pricing', label: 'Pricing' },
  { href: '#about', label: 'About' },
  { href: '#contact', label: 'Contact' },
  { to: '/apply', label: 'Apply' },
];

function MarketingNav() {
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <header className="sticky top-0 z-40 border-b border-surface-200/70 bg-white/80 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 lg:px-6">
        <Logo />
        <nav className="hidden items-center gap-7 md:flex">
          <Link to="/" className="text-sm text-surface-600 hover:text-surface-900">Home</Link>
          {NAV.map((n) =>
            n.to ? (
              <Link key={n.label} to={n.to} className="text-sm text-surface-600 hover:text-surface-900">
                {n.label}
              </Link>
            ) : (
              <a key={n.label} href={n.href} className="text-sm text-surface-600 hover:text-surface-900">
                {n.label}
              </a>
            ),
          )}
        </nav>
        <div className="flex items-center gap-2 sm:gap-3">
          <Link to="/login" className="hidden md:block">
            <Button variant="ghost" size="sm">
              Sign in
            </Button>
          </Link>
          <Link to="/register" className="hidden md:block">
            <Button size="sm" className="whitespace-nowrap">
              Start Your Institution
            </Button>
          </Link>
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            aria-label="Menu"
            aria-expanded={menuOpen}
            className="rounded-md p-2 text-surface-600 hover:bg-surface-100 md:hidden"
          >
            {menuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      <AnimatePresence>
        {menuOpen && (
          <motion.div
            key="mobile-menu"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.22, ease: 'easeOut' }}
            className="overflow-hidden border-t border-surface-200 bg-white md:hidden"
          >
            <nav className="mx-auto max-w-6xl space-y-1 px-4 py-3">
              {NAV.map((n) =>
                n.to ? (
                  <Link
                    key={n.label}
                    to={n.to}
                    onClick={() => setMenuOpen(false)}
                    className="block rounded-lg px-3 py-2.5 text-sm font-medium text-surface-700 hover:bg-surface-100"
                  >
                    {n.label}
                  </Link>
                ) : (
                  <a
                    key={n.label}
                    href={n.href}
                    onClick={() => setMenuOpen(false)}
                    className="block rounded-lg px-3 py-2.5 text-sm font-medium text-surface-700 hover:bg-surface-100"
                  >
                    {n.label}
                  </a>
                ),
              )}
              <div className="my-2 h-px bg-surface-200" />
              <Link to="/login" className="block" onClick={() => setMenuOpen(false)}>
                <Button variant="outline" className="w-full">
                  Sign in
                </Button>
              </Link>
              <Link to="/register" className="block pt-1" onClick={() => setMenuOpen(false)}>
                <Button className="w-full">Start Your Institution</Button>
              </Link>
            </nav>
          </motion.div>
        )}
      </AnimatePresence>
    </header>
  );
}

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
          <Badge className="mb-5">
            <Building2 className="mr-1 h-3 w-3" /> Multi-tenant by design
          </Badge>
          <h1 className="text-4xl font-semibold tracking-tight text-surface-900 sm:text-5xl lg:text-6xl">
            One platform,{' '}
            <span className="bg-gradient-to-r from-brand-600 to-accent-500 bg-clip-text text-transparent">
              every institution
            </span>
          </h1>
          <p className="mt-5 max-w-xl text-lg text-surface-500">
            EduScola is a multi-tenant educational platform. Universities, faculties, schools and training centers
            each run in a <strong className="font-semibold text-surface-700">fully isolated space</strong> — own
            database schema, own branding, own subdomain — with 15 integrated modules from admissions to
            accreditation.
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <Link to="/register" className="block">
              <Button size="lg" className="w-full sm:w-auto">
                Start Your Institution <ArrowRight className="h-4 w-4" />
              </Button>
            </Link>
            <a href="#contact" className="block">
              <Button size="lg" variant="outline" className="w-full sm:w-auto">
                Request a Demo
              </Button>
            </a>
          </div>
          <p className="mt-4 text-sm text-surface-400">
            Self-service onboarding · Your tenant is live in minutes · No infrastructure to deploy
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
    body: 'Each institution gets its own database schema and subdomain ({school}.eduscola.com). Complete data isolation — your data stays yours.',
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

function MultiTenancy() {
  return (
    <section id="multitenancy" className="scroll-mt-16 border-y border-surface-200/70 bg-surface-50">
      <div className="mx-auto max-w-6xl px-4 py-16 sm:py-20 lg:px-6">
        <SectionHeading
          eyebrow="Built for multi-tenancy"
          title="Designed for scale & isolation"
          subtitle="One platform serving many institutions — each in its own fully isolated space, never sharing data."
        />
        <div className="mt-10 grid gap-5 sm:mt-12 sm:grid-cols-2 lg:grid-cols-4">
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
const STATS = [
  { icon: Layers, value: '15', label: 'Integrated modules' },
  { icon: Building2, value: '1', label: 'Isolated schema per institution' },
  { icon: Users, value: '5', label: 'Built-in roles, fully customisable' },
  { icon: ShieldCheck, value: 'ISO 21001', label: 'Quality management ready' },
];

function Stats() {
  return (
    <section className="mx-auto max-w-6xl px-4 py-12 lg:px-6">
      <div className="grid gap-6 rounded-2xl border border-surface-200 bg-white p-8 sm:grid-cols-2 lg:grid-cols-4">
        {STATS.map((s, i) => (
          <motion.div key={s.label} {...fadeUp} transition={{ duration: 0.5, delay: i * 0.05 }} className="text-center">
            <s.icon className="mx-auto h-5 w-5 text-brand-500" />
            <p className="mt-2 text-2xl font-semibold tracking-tight text-surface-900">{s.value}</p>
            <p className="mt-1 text-sm text-surface-500">{s.label}</p>
          </motion.div>
        ))}
      </div>
    </section>
  );
}

// ── Modules (the functional architecture) ────────────────────────────────────
// Every module the platform ships. `onRequest: true` marks a capability we
// deliver as part of an engagement rather than self-serve from the tier — it is
// surfaced as "Available on request", never as an unbuilt "coming soon".
const MODULES: { icon: typeof Building2; title: string; body: string; onRequest?: boolean }[] = [
  {
    icon: LayoutDashboard,
    title: 'Dashboard',
    body: 'A live overview of enrolment, attendance, results and revenue the moment you sign in.',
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
    icon: MonitorPlay,
    title: 'E-learning',
    body: 'Moodle integration that synchronises users, courses and enrolments with your institution.',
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
    onRequest: true,
  },
  {
    icon: Settings,
    title: 'Administration',
    body: 'Users, roles with granular view/write permissions, institution settings and subscription management.',
  },
];

function Modules() {
  return (
    <section id="features" className="scroll-mt-16 mx-auto max-w-6xl px-4 py-16 sm:py-20 lg:px-6">
      <SectionHeading
        eyebrow="Platform modules"
        title="Everything your institution runs on"
        subtitle="Fifteen integrated modules, from admissions to accreditation — available to every institution on the platform, each with its own structure and data."
      />
      <div className="mt-10 grid gap-5 sm:mt-12 sm:grid-cols-2 lg:grid-cols-3">
        {MODULES.map((f, i) => (
          <motion.div key={f.title} {...fadeUp} transition={{ duration: 0.5, delay: (i % 3) * 0.04 }}>
            <div className="card h-full transition hover:shadow-elevated">
              <div className="flex items-start justify-between gap-2">
                <span className="grid h-11 w-11 place-items-center rounded-lg bg-brand-50 text-brand-600">
                  <f.icon className="h-5 w-5" />
                </span>
                {f.onRequest && <Badge className="whitespace-nowrap">Available on request</Badge>}
              </div>
              <h3 className="mt-4 text-base font-semibold text-surface-900">{f.title}</h3>
              <p className="mt-2 text-sm text-surface-500">{f.body}</p>
            </div>
          </motion.div>
        ))}
      </div>
      <motion.p {...fadeUp} className="mt-8 text-center text-sm text-surface-500">
        Plus admissions, internal messaging, bulk data import and a complete audit trail — included on every plan.
      </motion.p>
    </section>
  );
}

// ── How it works ────────────────────────────────────────────────────────────
const HOW_STEPS = [
  {
    n: '01',
    t: 'Register your institution',
    b: 'Sign up and your tenant is provisioned automatically — its own database schema, its own subdomain, isolated from every other institution.',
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
    <section id="how" className="scroll-mt-16 bg-surface-50/60 py-16 sm:py-20">
      <div className="mx-auto max-w-6xl px-4 lg:px-6">
        <SectionHeading
          eyebrow="How it works"
          title="From sign-up to a live tenant in minutes"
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
const AUDIENCES = [
  {
    icon: GraduationCap,
    title: 'For teachers',
    points: [
      'Build courses once, reuse them every term',
      'Grade assignments and quizzes faster',
      'Spot students who need a hand early',
    ],
  },
  {
    icon: BookOpen,
    title: 'For students',
    points: [
      'Lessons, assignments and grades in one place',
      'Clear deadlines and instant feedback',
      'Learn from any device, anywhere',
    ],
  },
  {
    icon: Award,
    title: 'For administrators',
    points: [
      'Manage people, courses and roles centrally',
      'Brand the workspace to your institution',
      'See engagement across departments',
    ],
  },
];

function Audiences() {
  return (
    <section id="solutions" className="scroll-mt-16 mx-auto max-w-6xl px-4 py-16 sm:py-20 lg:px-6">
      <SectionHeading
        eyebrow="Solutions"
        title="One platform, the right tools for every role"
        subtitle="Teachers, students, parents and administrators each get an experience built around what they actually do — scoped so they only ever see their own institution's data."
      />
      <div className="mt-10 grid gap-6 sm:mt-12 md:grid-cols-3">
        {AUDIENCES.map((a, i) => (
          <motion.div key={a.title} {...fadeUp} transition={{ duration: 0.5, delay: i * 0.05 }}>
            <div className="card h-full">
              <span className="grid h-11 w-11 place-items-center rounded-lg bg-brand-50 text-brand-600">
                <a.icon className="h-5 w-5" />
              </span>
              <h3 className="mt-4 text-base font-semibold text-surface-900">{a.title}</h3>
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

// ── Pricing ─────────────────────────────────────────────────────────────────
// Three distinct tiers. `price` is the rendered label (not a number) so the free
// tier reads "Free" rather than "0 DT". Each plan points at the action its CTA
// promises: self-serve tiers to /register, Enterprise to the contact section.
const PLANS: {
  name: string;
  price: string;
  period: string | null;
  cta: string;
  to?: string;
  href?: string;
  highlight: boolean;
  features: string[];
}[] = [
  {
    name: 'Free Trial',
    price: 'Free',
    period: 'for 14 days',
    cta: 'Start Your Institution',
    to: '/register',
    highlight: false,
    features: [
      'Up to 25 students',
      'Admissions & student records',
      'Courses, planning & grading',
      'Email support',
    ],
  },
  {
    name: 'Professional',
    price: '499 DT',
    period: '/ month',
    cta: 'Start Your Institution',
    to: '/register',
    highlight: true,
    features: [
      'Up to 1,000 students',
      'Custom domain & white-label branding',
      'Analytics, reports & PDF documents',
      'Priority support',
    ],
  },
  {
    name: 'Enterprise',
    price: 'Custom',
    period: null,
    cta: 'Request a Demo',
    href: '#contact',
    highlight: false,
    features: [
      'Unlimited students',
      'SSO / SAML sign-in & MFA',
      'Moodle & Microsoft Teams integration',
      'SLA & dedicated support',
    ],
  },
];

function Pricing() {
  return (
    <section id="pricing" className="bg-surface-50/60 py-16 sm:py-20">
      <div className="mx-auto max-w-6xl px-4 lg:px-6">
        <SectionHeading
          eyebrow="Pricing"
          title="Simple pricing that grows with you"
          subtitle="Start free for 14 days. Upgrade when your institution grows."
        />
        <div className="mt-10 grid gap-6 sm:mt-12 lg:grid-cols-3">
          {PLANS.map((p) => (
            <motion.div key={p.name} {...fadeUp}>
              <div className={`card flex h-full flex-col ${p.highlight ? 'ring-2 ring-brand-500 shadow-glow' : ''}`}>
                {p.highlight && <Badge className="mb-3 w-fit">Most popular</Badge>}
                <h3 className="text-base font-semibold text-surface-900">{p.name}</h3>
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
      </div>
    </section>
  );
}

// ── Testimonials ────────────────────────────────────────────────────────────
const TESTIMONIALS = [
  {
    q: 'Setting up our courses took an afternoon, and grading finally lives in one place.',
    a: 'Dr. Amel B.',
    r: 'Dean of Studies',
  },
  {
    q: 'My students actually use it. Lessons, assignments and feedback all sit together.',
    a: 'Marc L.',
    r: 'Lecturer',
  },
  {
    q: 'Clean, fast and easy to roll out across every department. Our teachers love it.',
    a: 'Sofia R.',
    r: 'Head of E-Learning',
  },
];

function Testimonials() {
  return (
    <section className="mx-auto max-w-6xl px-4 py-16 sm:py-20 lg:px-6">
      <SectionHeading eyebrow="Testimonials" title="Loved by teachers and students alike" />
      <div className="mt-10 grid gap-6 sm:mt-12 md:grid-cols-3">
        {TESTIMONIALS.map((tm, i) => (
          <motion.figure key={tm.a} {...fadeUp} transition={{ duration: 0.5, delay: i * 0.05 }} className="card">
            <blockquote className="text-sm text-surface-700">“{tm.q}”</blockquote>
            <figcaption className="mt-4 text-sm">
              <span className="font-semibold text-surface-900">{tm.a}</span>
              <span className="text-surface-400"> · {tm.r}</span>
            </figcaption>
          </motion.figure>
        ))}
      </div>
    </section>
  );
}

// ── FAQ ─────────────────────────────────────────────────────────────────────
const FAQS = [
  {
    q: 'How isolated is each institution’s data?',
    a: 'Completely. Every institution (tenant) gets its own database schema and a dedicated subdomain — data is never shared or co-mingled between institutions, and every request is scoped by role on top of that.',
  },
  {
    q: 'Can several institutions really run on the same platform?',
    a: 'Yes — that is the core design. Universities, faculties, schools and training centers each run in their own fully independent space, with their own branding, users, roles and data, all on one platform.',
  },
  {
    q: 'How long does onboarding take?',
    a: 'Minutes. Registration provisions your tenant automatically — schema, modules and default roles included. There is no deployment step and nothing to install.',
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
    <section id="faq" className="bg-surface-50/60 py-16 sm:py-20">
      <div className="mx-auto max-w-3xl px-4 lg:px-6">
        <SectionHeading eyebrow="FAQ" title="Questions, answered" />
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
    body: 'Multi-tenant isolation, role-based access, and data protection are built into the foundation — not bolted on.',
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
      <div className="mx-auto max-w-6xl px-4 py-16 sm:py-20 lg:px-6">
        <SectionHeading
          eyebrow="About us"
          title="Built in Tunisia, for schools everywhere"
          subtitle="EduScola brings admissions, academics, and administration together in one place — so your team spends less time on paperwork and more time on students."
        />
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
      <div className="mx-auto max-w-6xl px-4 py-16 sm:py-20 lg:px-6">
        <ContactSection />
      </div>
    </section>
  );
}

function CTA() {
  return (
    <section className="mx-auto max-w-6xl px-4 py-16 sm:py-20 lg:px-6">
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

// ── Footer ──────────────────────────────────────────────────────────────────
// Every entry resolves to something real: an in-page anchor, a route, or a
// mailto. The previous version rendered all twelve as href="#" dead links —
// don't reintroduce a link here without a destination that exists.
const FOOTER_COLS: { title: string; links: { label: string; to?: string; href?: string }[] }[] = [
  {
    title: 'Product',
    links: [
      { label: 'Features', href: '#features' },
      { label: 'Solutions', href: '#solutions' },
      { label: 'Multi-tenancy', href: '#multitenancy' },
      { label: 'How it works', href: '#how' },
      { label: 'Pricing', href: '#pricing' },
      { label: 'FAQ', href: '#faq' },
    ],
  },
  {
    title: 'Company',
    links: [
      { label: 'About', href: '#about' },
      { label: 'Blog', to: '/blog' },
      { label: 'Programs', to: '/programs' },
      { label: 'Contact', href: '#contact' },
    ],
  },
  {
    title: 'Get started',
    links: [
      { label: 'Apply now', to: '/apply' },
      { label: 'Create institution', to: '/register' },
      { label: 'Sign in', to: '/login' },
      { label: CONTACT_EMAIL, href: `mailto:${CONTACT_EMAIL}` },
    ],
  },
];

function MarketingFooter() {
  return (
    <footer className="border-t border-surface-200 bg-surface-50">
      <div className="mx-auto max-w-6xl px-4 py-12 lg:grid lg:grid-cols-4 lg:gap-8 lg:px-6">
        <div className="max-w-xs">
          <Logo />
          <p className="mt-3 text-sm font-medium text-surface-700">EduScola — The Multi-Tenant Educational Platform</p>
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
      <div className="border-t border-surface-200">
        <div className="mx-auto flex max-w-6xl flex-col items-center gap-3 px-4 py-6 text-xs text-surface-400 sm:flex-row sm:justify-between lg:px-6">
          <p>© {new Date().getFullYear()} EduScola. All rights reserved.</p>
          <p className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-surface-500">
            <span>
              A product of{' '}
              <a
                href="https://neivos-group.com/"
                target="_blank"
                rel="noreferrer noopener"
                className="font-medium text-surface-700 underline-offset-2 hover:text-brand-600 hover:underline"
              >
                Neivos
              </a>
            </span>
            <span aria-hidden="true" className="text-surface-300">
              ·
            </span>
            <span>Engineered in Tunisia</span>
          </p>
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
      <p className="text-sm font-semibold uppercase tracking-wider text-brand-600">{eyebrow}</p>
      <h2 className="mt-2 text-3xl font-semibold tracking-tight text-surface-900">{title}</h2>
      {subtitle && <p className="mt-3 text-surface-500">{subtitle}</p>}
    </motion.div>
  );
}
