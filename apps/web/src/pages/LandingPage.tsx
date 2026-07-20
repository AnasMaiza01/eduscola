import { Suspense, lazy, useEffect, useState, Component, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  BookOpen,
  ClipboardCheck,
  BarChart3,
  MessageSquare,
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
        title="eduscola — Teaching and learning, beautifully organized"
        description="The all-in-one learning management system: courses, students, admissions, and analytics in one platform."
        url="/"
      />
      <MarketingNav />
      <main>
        <Hero />
        <Features />
        <FeaturedPrograms />
        <HowItWorks />
        <Audiences />
        <About />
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
            <Button size="sm">Create institution</Button>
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
                <Button className="w-full">Create institution</Button>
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
          <Badge className="mb-5">The all-in-one learning management system</Badge>
          <h1 className="text-4xl font-semibold tracking-tight text-surface-900 sm:text-5xl lg:text-6xl">
            Teaching and learning,{' '}
            <span className="bg-gradient-to-r from-brand-600 to-accent-500 bg-clip-text text-transparent">
              beautifully organized
            </span>
          </h1>
          <p className="mt-5 max-w-lg text-lg text-surface-500">
            EduScola brings courses, students and teachers together in one place — build lessons, set
            assignments, grade work and track progress, all from a single platform.
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <Link to="/register" className="block">
              <Button size="lg" className="w-full sm:w-auto">
                Create institution <ArrowRight className="h-4 w-4" />
              </Button>
            </Link>
            <a href="#pricing" className="block">
              <Button size="lg" variant="outline" className="w-full sm:w-auto">
                Start free trial
              </Button>
            </a>
          </div>
          <p className="mt-4 text-sm text-surface-400">No credit card required · 14-day trial</p>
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

// ── Features ────────────────────────────────────────────────────────────────
const FEATURES = [
  {
    icon: BookOpen,
    title: 'Course builder',
    body: 'Create courses with modules, lessons, videos and files. Reorder with drag-and-drop and publish when you’re ready.',
  },
  {
    icon: ClipboardCheck,
    title: 'Assignments & quizzes',
    body: 'Set assignments, auto-graded quizzes and deadlines. Students submit online and you grade it all in one place.',
  },
  {
    icon: BarChart3,
    title: 'Progress & analytics',
    body: 'See who’s on track at a glance — completion, grades and engagement, per student and per course.',
  },
  {
    icon: MessageSquare,
    title: 'Discussions & messaging',
    body: 'Announcements, threaded discussions and direct messages keep your whole class connected.',
  },
  {
    icon: CalendarDays,
    title: 'Calendar & deadlines',
    body: 'A shared calendar syncs classes, due dates and events so nothing slips through the cracks.',
  },
  {
    icon: Users,
    title: 'Roles for everyone',
    body: 'Teachers, students and admins each get the right tools — and the right level of access.',
  },
];

function Features() {
  return (
    <section id="features" className="mx-auto max-w-6xl px-4 py-16 sm:py-20 lg:px-6">
      <SectionHeading
        eyebrow="Features"
        title="Everything your classroom needs"
        subtitle="One focused platform for courses, assignments, grading and communication."
      />
      <div className="mt-10 grid gap-5 sm:mt-12 sm:grid-cols-2 lg:grid-cols-3">
        {FEATURES.map((f, i) => (
          <motion.div key={f.title} {...fadeUp} transition={{ duration: 0.5, delay: i * 0.04 }}>
            <div className="card h-full transition hover:shadow-elevated">
              <span className="grid h-11 w-11 place-items-center rounded-lg bg-brand-50 text-brand-600">
                <f.icon className="h-5 w-5" />
              </span>
              <h3 className="mt-4 text-base font-semibold text-surface-900">{f.title}</h3>
              <p className="mt-2 text-sm text-surface-500">{f.body}</p>
            </div>
          </motion.div>
        ))}
      </div>
    </section>
  );
}

// ── How it works ────────────────────────────────────────────────────────────
const HOW_STEPS = [
  {
    n: '01',
    t: 'Set up your school',
    b: 'Create your workspace, add your logo and colours, and you’re ready to go in minutes.',
  },
  {
    n: '02',
    t: 'Build courses & enroll',
    b: 'Add courses and lessons, then invite teachers and students to join your classes.',
  },
  {
    n: '03',
    t: 'Teach, track & grade',
    b: 'Run your classes, collect assignments, grade work and watch progress in real time.',
  },
];

function HowItWorks() {
  return (
    <section id="how" className="bg-surface-50/60 py-16 sm:py-20">
      <div className="mx-auto max-w-6xl px-4 lg:px-6">
        <SectionHeading eyebrow="How it works" title="From sign-up to first class in minutes" />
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
    <section className="mx-auto max-w-6xl px-4 py-16 sm:py-20 lg:px-6">
      <SectionHeading
        eyebrow="Made for the whole classroom"
        title="One platform, the right tools for everyone"
        subtitle="Teachers, students and administrators each get an experience built around what they actually do."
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
const PLANS: {
  name: string;
  amount: number | null;
  period: string | null;
  cta: string;
  highlight: boolean;
  features: string[];
}[] = [
  {
    name: 'Starter',
    amount: 0,
    period: '/ 14-day trial',
    cta: 'Start trial',
    highlight: false,
    features: ['Up to 25 students', 'Unlimited courses', 'Assignments & quizzes', 'Community support'],
  },
  {
    name: 'Professional',
    amount: 499,
    period: '/ month',
    cta: 'Start trial',
    highlight: true,
    features: [
      'Up to 1,000 students',
      'Custom domain & branding',
      'Progress analytics & reports',
      'Priority support',
    ],
  },
  {
    name: 'Enterprise',
    amount: null,
    period: null,
    cta: 'Contact sales',
    highlight: false,
    features: ['Unlimited students', 'SSO / SAML sign-in', 'Advanced analytics', 'SLA & dedicated support'],
  },
];

function Pricing() {
  return (
    <section id="pricing" className="bg-surface-50/60 py-16 sm:py-20">
      <div className="mx-auto max-w-6xl px-4 lg:px-6">
        <SectionHeading
          eyebrow="Pricing"
          title="Simple pricing that grows with you"
          subtitle="Start free. Upgrade when your classes do."
        />
        <div className="mt-10 grid gap-6 sm:mt-12 lg:grid-cols-3">
          {PLANS.map((p) => (
            <motion.div key={p.name} {...fadeUp}>
              <div className={`card flex h-full flex-col ${p.highlight ? 'ring-2 ring-brand-500 shadow-glow' : ''}`}>
                {p.highlight && <Badge className="mb-3 w-fit">Most popular</Badge>}
                <h3 className="text-base font-semibold text-surface-900">{p.name}</h3>
                <div className="mt-3 flex items-baseline gap-1">
                  <span className="text-3xl font-semibold text-surface-900">
                    {p.amount === null ? 'Custom' : `${p.amount} DT`}
                  </span>
                  {p.period && <span className="text-sm text-surface-400">{p.period}</span>}
                </div>
                <ul className="mt-5 flex-1 space-y-3">
                  {p.features.map((f) => (
                    <li key={f} className="flex items-center gap-2 text-sm text-surface-600">
                      <Check className="h-4 w-4 text-brand-500" /> {f}
                    </li>
                  ))}
                </ul>
                <Link to="/register" className="mt-6">
                  <Button className="w-full" variant={p.highlight ? 'primary' : 'outline'}>
                    {p.cta}
                  </Button>
                </Link>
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
          <h2 className="text-3xl font-semibold tracking-tight">Bring your classroom online</h2>
          <p className="mx-auto mt-3 max-w-xl text-white/80">
            Set up your school, add your first course and invite your students — all in a single afternoon.
          </p>
          <div className="mt-7 flex flex-col justify-center gap-3 sm:flex-row">
            <Link to="/register" className="block">
              <Button size="lg" className="w-full bg-white text-brand-700 hover:bg-white/90 sm:w-auto">
                Get started
              </Button>
            </Link>
            <a href={`mailto:${CONTACT_EMAIL}`} className="block">
              <Button
                size="lg"
                variant="outline"
                className="w-full border-white/40 bg-transparent text-white hover:bg-white/10 sm:w-auto"
              >
                Talk to us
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
          <p className="mt-3 text-sm text-surface-500">
            The learning management system that brings courses, students and teachers together in one place.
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
      <div className="border-t border-surface-200 px-4 py-6 text-center text-xs text-surface-400">
        © {new Date().getFullYear()} EduScola. All rights reserved.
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
