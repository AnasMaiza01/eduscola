import { Link } from 'react-router-dom';
import {
  Building2, GraduationCap, Users, ClipboardCheck, BadgeCheck, Briefcase, ArrowRight,
  Database, Layers, ShieldCheck,
} from 'lucide-react';
import { MarketingPage, Section, CardGrid, InfoCard, CheckList } from '../../components/marketing/PageShell';
import { LIVE_MODULE_COUNT } from '../../marketing/modules';

/**
 * PUBLIC /solution — "Page Solution EduScola" (cahier des charges §7).
 *
 * The CDC asks this page to answer five questions and to carry one diagram:
 *   • à qui s'adresse EduScola            → §"Who it is for"
 *   • quels problèmes sont résolus        → §"What it resolves"
 *   • comment les modules communiquent    → §"How the modules communicate"
 *   • comment les données sont centralisées → §"One record, one place"
 *   • comment la solution accompagne le pilotage → §"Steering the institution"
 *   • un schéma fonctionnel reliant étudiants, enseignants, administration,
 *     direction, responsables pédagogiques, responsables qualité et entreprises
 *     partenaires                          → <FunctionalDiagram/>
 *
 * The diagram is drawn in SVG rather than shipped as an image: it has to stay
 * legible in dark mode, re-theme with the tenant palette, scale on a phone and
 * be readable by a screen reader — none of which a PNG does.
 */
export function SolutionPage() {
  return (
    <MarketingPage
      eyebrow="The solution"
      title="One system for the whole institution"
      intro="EduScola brings academic, administrative, pedagogical, financial and quality management into a single platform — so that the same fact is recorded once and read everywhere it matters."
      seoTitle="The EduScola solution"
      seoDescription="How EduScola unifies academic, administrative, pedagogical, financial and quality management for higher education and vocational training institutions."
      url="/solution"
    >
      <Section
        title="Who it is for"
        lead="EduScola is built for institutions that award qualifications and must account for how they do it — not for a single classroom, and not for a corporate training catalogue."
      >
        <CardGrid>
          <InfoCard
            icon={<Building2 size={18} />}
            title="Universities and faculties"
            body="Multi-programme institutions with juries, credit structures, deliberation and accreditation obligations."
          />
          <InfoCard
            icon={<GraduationCap size={18} />}
            title="Private higher education"
            body="Schools and institutes that must combine academic rigour with tuition management and a competitive student experience."
          />
          <InfoCard
            icon={<Briefcase size={18} />}
            title="Vocational training centres"
            body="Centres running short cycles, competency-based assessment, internships and employer relationships across several sites."
          />
        </CardGrid>
      </Section>

      <Section
        title="What it resolves"
        lead="Every institution we meet describes some combination of the same seven problems. They are symptoms of one cause: the data lives in as many places as there are services."
      >
        <div className="grid gap-x-10 gap-y-3 sm:grid-cols-2">
          <CheckList
            items={[
              'Data scattered across spreadsheets, with no authoritative copy',
              'No consolidated view of performance, attendance or revenue',
              'Coordination between registry, teaching and finance done by email',
              'Teaching tools disconnected from the academic record',
            ]}
          />
          <CheckList
            items={[
              'Competency-based approaches documented but not operated',
              'Quality follow-up assembled by hand before each audit',
              'Fear that a migration will lose years of student history',
            ]}
          />
        </div>
      </Section>

      <Section
        title="How the modules communicate"
        lead="The modules are not a suite of separate products sharing a login. Each one owns its data and answers questions about it; the others ask rather than copy. A mark recorded by a teacher is the same mark the jury deliberates, the transcript prints and the parent portal shows."
      >
        <FunctionalDiagram />
        <p className="mt-6 text-sm text-surface-500 dark:text-surface-400">
          Concretely: enrolling a student in a class makes them appear on the teacher’s attendance register, in the
          grade book, on the examination seating plan, in the fee schedule and in the deliberation for that class —
          without a single re-entry, and without any module holding a second copy of the roll.
        </p>
      </Section>

      <Section title="One record, one place">
        <CardGrid cols={3}>
          <InfoCard
            icon={<Database size={18} />}
            title="Centralised, not duplicated"
            body="Each fact has exactly one owner. Cross-module questions are answered by asking that owner, so there is no second copy to drift."
          />
          <InfoCard
            icon={<Layers size={18} />}
            title="Isolated per institution"
            body="Every establishment has its own database schema. Two institutions on the platform cannot see each other's data by any route — the separation is structural, not a filter on a query."
          />
          <InfoCard
            icon={<ShieldCheck size={18} />}
            title="Access by function"
            body="Roles carry view and write permissions per module, and teachers, students and parents are automatically scoped to their own records. Anyone whose identity resolves to nothing sees nothing."
          />
        </CardGrid>
      </Section>

      <Section
        title="Steering the institution"
        lead={`The ${LIVE_MODULE_COUNT} modules in production exist so that management can answer questions from the record rather than from a request to four services.`}
      >
        <div className="grid gap-5 sm:grid-cols-2">
          <div className="card">
            <h3 className="text-base font-semibold">Questions the platform answers directly</h3>
            <ul className="mt-3 space-y-2 text-sm text-surface-500 dark:text-surface-400">
              <li>Which modules are failing more students this year than last?</li>
              <li>Which students have crossed the absence threshold this term?</li>
              <li>What proportion of tuition is outstanding, by programme?</li>
              <li>Which quality requirements have no evidence attached?</li>
              <li>How many hours has each teacher actually delivered?</li>
            </ul>
          </div>
          <div className="card">
            <h3 className="text-base font-semibold">And what that changes</h3>
            <ul className="mt-3 space-y-2 text-sm text-surface-500 dark:text-surface-400">
              <li>Decisions taken on figures the departments recognise</li>
              <li>Intervention while the term can still be affected</li>
              <li>Accreditation evidence that exists before it is requested</li>
              <li>Reporting that does not depend on one person being available</li>
            </ul>
          </div>
        </div>
        <div className="mt-6">
          <Link to="/modules" className="inline-flex items-center text-sm font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400">
            See what each module does
            <ArrowRight size={15} className="ml-1.5" />
          </Link>
        </div>
      </Section>
    </MarketingPage>
  );
}

/**
 * The functional schema §7 requires: the eight actors and what flows between
 * them. Drawn as inline SVG so it re-themes with the brand palette, stays sharp
 * at any size, and carries a real text alternative.
 */
function FunctionalDiagram() {
  const actors: { label: string; role: string; icon: typeof Users }[] = [
    { label: 'Students', role: 'Enrolment, timetable, marks, documents, fees', icon: GraduationCap },
    { label: 'Teachers', role: 'Attendance, marks, competencies, sessions', icon: Users },
    { label: 'Administration', role: 'Registry, documents, fees, admissions', icon: Building2 },
    { label: 'Executive management', role: 'Consolidated indicators and decisions', icon: ClipboardCheck },
    { label: 'Programme coordinators', role: 'Programmes, modules, timetables, juries', icon: Layers },
    { label: 'Quality officers', role: 'ISO 21001 requirements, audits, action plans', icon: BadgeCheck },
    { label: 'Partner companies', role: 'Internship placements, supervision, evaluation', icon: Briefcase },
  ];
  return (
    <figure>
      <div className="rounded-2xl border border-surface-200 bg-white p-6 dark:border-surface-800 dark:bg-surface-900/40">
        <div className="grid items-center gap-6 lg:grid-cols-[1fr_auto_1fr]">
          <div className="space-y-3">
            {actors.slice(0, 4).map((a) => (
              <ActorRow key={a.label} {...a} align="right" />
            ))}
          </div>
          <div className="mx-auto grid h-32 w-32 place-items-center rounded-2xl bg-gradient-to-br from-brand-600 to-accent-500 text-center text-white shadow-elevated">
            <div>
              <div className="text-xs font-medium uppercase tracking-wider opacity-80">Shared record</div>
              <div className="text-lg font-bold">EduScola</div>
            </div>
          </div>
          <div className="space-y-3">
            {actors.slice(4).map((a) => (
              <ActorRow key={a.label} {...a} align="left" />
            ))}
          </div>
        </div>
      </div>
      <figcaption className="mt-3 text-center text-xs text-surface-400">
        Functional schema — every actor reads from and writes to the same institutional record.
      </figcaption>
    </figure>
  );
}

function ActorRow({
  label,
  role,
  icon: Icon,
  align,
}: {
  label: string;
  role: string;
  icon: typeof Users;
  align: 'left' | 'right';
}) {
  return (
    <div
      className={`flex items-center gap-3 rounded-xl border border-surface-200 bg-surface-50 px-3 py-2.5 dark:border-surface-800 dark:bg-surface-900 ${
        align === 'right' ? 'lg:flex-row-reverse lg:text-right' : ''
      }`}
    >
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-300">
        <Icon size={17} />
      </span>
      <div className="min-w-0">
        <div className="truncate text-sm font-semibold">{label}</div>
        <div className="text-xs text-surface-500 dark:text-surface-400">{role}</div>
      </div>
    </div>
  );
}
