import { Link } from 'react-router-dom';
import { Building2, Compass, Mail, ShieldCheck, Users } from 'lucide-react';
import { MarketingPage, Section, CardGrid, InfoCard, NotYetAvailable } from '../../components/marketing/PageShell';
import { LEGAL, legalComplete, legalValue } from '../../legal-entity';
import { CONTACT_EMAIL } from '../../components/ContactSection';
import { useI18n } from '../../i18n';

/**
 * PUBLIC /a-propos — "Page À propos de Neivos" (cahier des charges §7).
 *
 * §7 opens this page with a «Distinction obligatoire»:
 *
 *   «EduScola est le produit. Neivos est la société éditrice, gestionnaire et
 *    responsable de son exploitation.»
 *
 * That distinction is the first thing on the page, stated in those terms, and
 * §7's «formulation proposée» is used almost verbatim in the opening paragraph.
 * It is also what §18 criterion 2 tests («Neivos clairement identifié comme
 * éditeur et gestionnaire») — so this page, not the footer line, is what carries
 * that criterion.
 *
 * The founding team and the company history are NOT invented. Neivos has not
 * supplied them, so those sections render an explicit placeholder rather than
 * generic filler about passion for education. Registration details come from
 * legal-entity.ts, the same single source the legal notice reads.
 */
export function AboutPage() {
  const { t, rich } = useI18n();
  return (
    <MarketingPage
      eyebrow={t('The publisher')}
      title={t('About Neivos')}
      intro={t('EduScola is a solution developed and operated by Neivos, a French technology company specialising in digital solutions for education and institutional management.')}
      seoTitle={t('About Neivos')}
      seoDescription={t('Neivos is the company that publishes, operates and is responsible for EduScola: a technology company specialising in digital solutions for education and institutional management.')}
      url="/a-propos"
    >
      {/* The §7 mandatory distinction, first and unmissable. */}
      <div className="mb-12 rounded-2xl border border-brand-200 bg-brand-50/60 p-6 dark:border-brand-500/30 dark:bg-brand-500/5">
        <h2 className="text-lg font-bold tracking-tight">{t('EduScola is the product. Neivos is the company behind it.')}</h2>
        <p className="mt-2 text-sm text-surface-600 dark:text-surface-300">
          {t('Neivos is a French company that publishes EduScola, operates it, and is responsible for its exploitation: the contracts, the hosting, the security of the data it holds and the support institutions receive. When you subscribe to EduScola, your counterparty is Neivos.')}
        </p>
      </div>

      <Section
        title={t('Mission and vision')}
        lead={t('Educational institutions are asked to account for more every year (results, attendance, competencies, quality, employability) using tools designed for none of it.')}
      >
        {/* The mission in one sentence, stated before the three cards break it
            down. Same wording as the homepage's About section. */}
        <p className="mb-6 rounded-2xl border border-brand-200 bg-brand-50/50 p-6 text-lg text-surface-700 dark:border-brand-500/30 dark:bg-brand-500/5 dark:text-surface-200">
          {t('Simplify the daily running of institutions, so that their teams can devote more of their time to teaching.')}
        </p>
        <CardGrid cols={3}>
          <InfoCard
            icon={<Compass size={18} />}
            title={t('Mission')}
            body={t('Give educational institutions a single system in which the academic, administrative, financial and quality realities of the establishment are the same record, so that reporting is a consequence of running the institution rather than a separate exercise.')}
          />
          <InfoCard
            icon={<Building2 size={18} />}
            title={t('Vision')}
            body={t('An educational ERP built for how institutions in this region actually operate (multi-site, multi-programme, with juries, deliberation, competency frameworks and accreditation obligations) rather than a foreign product adapted afterwards.')}
          />
          <InfoCard
            icon={<ShieldCheck size={18} />}
            title={t('Commitments')}
            body={t("Each institution's data stays isolated in its own space, is never used to train anything, and is never shared with another establishment. Analysis produced by the platform is decision support and remains subject to validation by the institution's own staff.")}
          />
        </CardGrid>
      </Section>

      <Section title={t('History')}>
        <NotYetAvailable
          title={t('The company history is not published here yet')}
          body={t('Neivos has not yet supplied the dates and milestones for this section. Rather than fill it with a generic founding narrative, it stays empty until there is a factual account to publish.')}
        />
      </Section>

      <Section
        title={t('Founding team and expertise')}
        lead={t('§7 asks this page to present the founding team and its areas of expertise.')}
      >
        <NotYetAvailable
          title={t('Team profiles are not published here yet')}
          body={t('Names, roles and biographies will be published once Neivos supplies them and the individuals concerned have agreed to appear. Inventing plausible profiles (the same fault as an invented testimonial) is not an option, so the section waits.')}
        />
      </Section>

      <Section
        title={t('Partners and engagements')}
        lead={t('Institutions, academic and technology partners, research laboratories and quality experts.')}
      >
        <div className="card">
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-300">
              <Users size={18} />
            </span>
            <div>
              <p className="text-sm text-surface-600 dark:text-surface-300">
                {t('No partner or reference institution is named publicly without its written authorisation, and no logo is published without permission to use the mark.')}
              </p>
              <Link
                to="/partenaires"
                className="mt-3 inline-block text-sm font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400"
              >
                {t('See the partners page')}
              </Link>
            </div>
          </div>
        </div>
      </Section>

      <Section title={t('Legal and commercial contact')}>
        <div className="grid gap-5 sm:grid-cols-2">
          <div className="card">
            <h3 className="flex items-center gap-2 text-base font-semibold">
              <Mail size={16} className="text-brand-600" /> {t('Commercial')}
            </h3>
            <p className="mt-2 text-sm text-surface-500 dark:text-surface-400">
              {t('For a demonstration, a proposal or a question about a deployment:')}
            </p>
            <a
              href={`mailto:${CONTACT_EMAIL}`}
              className="mt-2 inline-block text-sm font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400"
              translate="no"
            >
              {CONTACT_EMAIL}
            </a>
            <div className="mt-4">
              <Link to="/register" className="btn-primary">
                {t('Create your institution')}
              </Link>
              <Link to="/demo" className="ms-4 text-sm font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400">
                {t('Request a demonstration')}
              </Link>
            </div>
          </div>
          <div className="card">
            <h3 className="text-base font-semibold">{t('Company details')}</h3>
            <dl className="mt-3 space-y-1.5 text-sm">
              <Row k={t('Company')} v={LEGAL.companyName} />
              <Row k={t('Legal form')} v={legalValue(LEGAL.legalForm)} />
              <Row k={t('Registration')} v={legalValue(LEGAL.registration)} />
              <Row k={t('Registered office')} v={legalValue(LEGAL.address)} />
            </dl>
            {!legalComplete() && (
              <p className="mt-3 text-xs text-amber-600 dark:text-amber-400">
                {rich(
                  'Entries marked <mark>[à compléter]</mark> have not been supplied by the publisher yet and are deliberately left blank rather than approximated.',
                  { mark: (c) => <span className="font-medium" translate="no">{c}</span> },
                )}
              </p>
            )}
            <Link
              to="/mentions-legales"
              className="mt-4 inline-block text-sm font-medium text-brand-600 hover:text-brand-700 dark:text-brand-400"
            >
              {t('Full legal notice')}
            </Link>
          </div>
        </div>
      </Section>
    </MarketingPage>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex flex-wrap justify-between gap-2">
      <dt className="text-surface-400">{k}</dt>
      {/* The value is the publisher's legal identity (data), or the deliberate `[à compléter]` marker. */}
      <dd className={v === '[à compléter]' ? 'font-medium text-amber-600 dark:text-amber-400' : 'font-medium'} translate="no">
        {v}
      </dd>
    </div>
  );
}
