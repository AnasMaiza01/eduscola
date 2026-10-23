import { FileSpreadsheet, Database, Server, GraduationCap, Building2, Wallet, Boxes, CheckCircle2, CircleDashed } from 'lucide-react';
import { MarketingPage, Section, CardGrid, InfoCard, Step } from '../../components/marketing/PageShell';
import { msg, useI18n, type TranslationKey } from '../../i18n';

/**
 * PUBLIC /migration — "Page Migration et intégration" (cahier des charges §7).
 *
 * The CDC gives the six-step journey and the seven data sources verbatim, and
 * then imposes the rule that governs the second half of the page:
 *
 *   «Les intégrations réellement disponibles devront être distinguées de celles
 *    prévues dans la feuille de route. Aucune intégration ne devra être
 *    présentée comme opérationnelle avant validation technique.»
 *
 * So INTEGRATIONS below carries an explicit `available` flag and the two groups
 * are rendered under separate headings with different badges. An integration is
 * only marked available if it exists in the product today — Microsoft
 * Teams/Entra, Google sign-in and the CSV/XLSX importer do; everything else is
 * listed honestly
 * as roadmap, because a prospect who plans a migration around an integration
 * that does not exist finds out at the worst possible moment.
 */

const SOURCES: { icon: typeof FileSpreadsheet; label: TranslationKey; note: TranslationKey }[] = [
  { icon: FileSpreadsheet, label: msg('Excel and CSV files'), note: msg('The most common starting point: one file per service, each with its own conventions.') },
  { icon: Database, label: msg('Legacy databases'), note: msg('Direct extraction from an existing schema, mapped onto the target model.') },
  { icon: Server, label: msg('Existing ERP systems'), note: msg('Export-led migration where the incumbent system permits it.') },
  { icon: GraduationCap, label: msg('Learning management systems'), note: msg('Users, courses and enrolments from an existing LMS.') },
  { icon: Building2, label: msg('Student administration software'), note: msg('Registry, enrolment history and academic records.') },
  { icon: Boxes, label: msg('Internal applications'), note: msg('In-house tools built around one service, often undocumented.') },
  { icon: Wallet, label: msg('Financial systems'), note: msg('Fee schedules, payment history and outstanding balances.') },
];

const INTEGRATIONS: { name: TranslationKey; what: TranslationKey; available: boolean }[] = [
  { name: msg('Microsoft Entra ID / Teams'), what: msg('Account provisioning and single sign-on for institutions on Microsoft 365.'), available: true },
  { name: msg('Google Workspace sign-in'), what: msg('Single sign-on for institutions using Google Workspace.'), available: true },
  { name: msg('CSV / XLSX import'), what: msg('Guided import with column detection, for students, teachers and other registries.'), available: true },
  { name: msg('Accounting and payroll systems'), what: msg('Push of fee and payroll data into an external accounting system.'), available: false },
  { name: msg('National student information exchanges'), what: msg('Reporting to ministry or regulator platforms.'), available: false },
  { name: msg('Payment providers'), what: msg('Online tuition payment collected directly through the platform.'), available: false },
];

export function MigrationPage() {
  const { t } = useI18n();
  const live = INTEGRATIONS.filter((i) => i.available);
  const planned = INTEGRATIONS.filter((i) => !i.available);
  return (
    <MarketingPage
      eyebrow={t('Migration and integration')}
      title={t('Your existing data should not block your transformation')}
      intro={t('Years of student history are the reason most institutions postpone changing systems. The migration is therefore treated as a project with its own stages, its own validation and its own reversibility, not as a data load performed the weekend before go-live.')}
      seoTitle={t('Migration and integration')}
      seoDescription={t('How EduScola migrates existing student, academic and financial data: a six-stage journey from diagnosis to support, with a clear separation between available and planned integrations.')}
      url="/migration"
    >
      <Section
        title={t('The migration journey')}
        lead={t('Six stages. The institution validates the result before anything becomes authoritative, and the previous system stays available until it does.')}
      >
        <div className="grid gap-6 sm:grid-cols-2">
          <Step n={1} title={t('Diagnosis')} body={t('Audit of the existing data, applications and constraints: what exists, where it lives, what quality it is in, and what must be preserved for legal or accreditation reasons.')} />
          <Step n={2} title={t('Preparation')} body={t('Cleaning, normalisation and the rules that govern the transfer: how duplicates are resolved, how incomplete records are treated, what is deliberately not migrated.')} />
          <Step n={3} title={t('Pilot migration')} body={t('Import into a test environment, so the result can be examined before any decision is irreversible.')} />
          <Step n={4} title={t('Validation')} body={t('Checks and formal acceptance by the institution. Counts, spot checks against the source, and confirmation by the services that own each dataset.')} />
          <Step n={5} title={t('Switch-over')} body={t('Progressive move into production, service by service or cohort by cohort rather than all at once.')} />
          <Step n={6} title={t('Support')} body={t('Training, support and stabilisation through the first full cycle: the period in which the questions that matter actually arise.')} />
        </div>
      </Section>

      <Section
        title={t('Where the data comes from')}
        lead={t('Institutions rarely have one source. A typical migration draws on four or five of these at once, each maintained by a different service.')}
      >
        <CardGrid cols={3}>
          {SOURCES.map((s) => (
            <InfoCard key={s.label} icon={<s.icon size={18} />} title={t(s.label)} body={t(s.note)} />
          ))}
        </CardGrid>
      </Section>

      <Section
        title={t('Integrations')}
        lead={t('Available today and planned, kept strictly apart. Nothing below is described as operational before it has been validated technically.')}
      >
        <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 size={16} /> {t('Available today')}
        </h3>
        <div className="grid gap-3 sm:grid-cols-2">
          {live.map((i) => (
            <div key={i.name} className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 dark:border-emerald-500/30 dark:bg-emerald-500/5">
              <div className="text-sm font-semibold">{t(i.name)}</div>
              <p className="mt-1 text-sm text-surface-500 dark:text-surface-400">{t(i.what)}</p>
            </div>
          ))}
        </div>

        <h3 className="mb-3 mt-8 flex items-center gap-2 text-sm font-semibold text-surface-500 dark:text-surface-400">
          <CircleDashed size={16} /> {t('On the roadmap, not available today')}
        </h3>
        <div className="grid gap-3 sm:grid-cols-2">
          {planned.map((i) => (
            <div key={i.name} className="rounded-xl border border-dashed border-surface-300 p-4 dark:border-surface-700">
              <div className="text-sm font-semibold text-surface-600 dark:text-surface-300">{t(i.name)}</div>
              <p className="mt-1 text-sm text-surface-500 dark:text-surface-400">{t(i.what)}</p>
            </div>
          ))}
        </div>
        <p className="mt-4 text-sm text-surface-500 dark:text-surface-400">
          {t('If an integration you depend on is in the second list, say so when you request a demonstration. It changes the shape of a deployment plan, and it is better established before a contract than after one.')}
        </p>
      </Section>
    </MarketingPage>
  );
}
