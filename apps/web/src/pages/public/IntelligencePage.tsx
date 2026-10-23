import { AlertTriangle, Brain, Target, BadgeCheck } from 'lucide-react';
import { MarketingPage, Section, CardGrid, InfoCard, CheckList } from '../../components/marketing/PageShell';
import { useI18n } from '../../i18n';

/**
 * PUBLIC /intelligence-qualite-competences — "Page Intelligence éducative,
 * qualité et compétences" (cahier des charges §7). The differentiators page.
 *
 * §7 gives three sub-sections with their required bullet lists, and then one
 * instruction that governs the whole page:
 *
 *   «Le site devra préciser que les résultats de l'IA constituent une aide à
 *    l'analyse et restent soumis à la validation des responsables compétents.»
 *
 * That caveat is rendered as a prominent banner INSIDE the intelligence section
 * rather than as small print at the foot of the page, and §4's «formulation
 * recommandée» is used verbatim for the quality claim — EduScola *assists* an
 * institution's quality process, it does not replace quality experts or
 * pedagogical managers. Both are compliance requirements, not stylistic choices;
 * do not soften them into marketing language.
 */
export function IntelligencePage() {
  const { t } = useI18n();
  return (
    <MarketingPage
      eyebrow={t('Differentiators')}
      title={t('Educational intelligence, quality and competencies')}
      intro={t("Three capabilities that separate an educational ERP from a school administration tool: a competency approach that is actually operated, a quality system aligned with ISO 21001, and analysis over the institution's own data.")}
      seoTitle={t('Educational intelligence, quality and competencies')}
      seoDescription={t('Competency frameworks, ISO 21001 quality management and educational intelligence in EduScola, with AI results positioned as decision support subject to validation.')}
      url="/intelligence-qualite-competences"
    >
      <Section
        title={t('The competency approach')}
        lead={t('A competency framework is easy to write and hard to run. The difference is whether competencies are attached to the teaching that develops them and assessed alongside the marks.')}
      >
        <div className="grid gap-6 lg:grid-cols-[1fr_1fr]">
          <CheckList
            items={[
              t('Competency reference frameworks maintained by the institution'),
              t('Mapping between competencies and programmes'),
              t('Association of competencies with teaching units'),
              t('Assessment by competency, alongside conventional marks'),
              t('Attainment tracking per student, with the gaps made visible'),
            ]}
          />
          <InfoCard
            icon={<Target size={18} />}
            title={t('Why it matters at accreditation')}
            body={t('An assessor does not ask whether you have a framework: they ask for evidence that a named student attained a named competency through a named teaching unit. That chain is the thing most institutions cannot produce, and it is what this module records as a by-product of normal assessment.')}
          />
        </div>
      </Section>

      <Section
        title={t('Quality and ISO 21001')}
        lead={t('Quality follow-up usually gets assembled in the fortnight before an audit, from documents scattered across services. It works, once, and then has to be done again.')}
      >
        <div className="grid gap-6 lg:grid-cols-[1fr_1fr]">
          <CheckList
            items={[
              t('Tracking of quality objectives'),
              t('Documentary management'),
              t('Quality indicators and their history'),
              t('Preparation of internal audits'),
              t('Follow-up of non-conformities'),
              t('Improvement plans with a history of actions taken'),
            ]}
          />
          <InfoCard
            icon={<BadgeCheck size={18} />}
            title={t('What EduScola claims, precisely')}
            body={t('EduScola assists institutions in structuring their documentation, monitoring indicators, identifying gaps and preparing their quality process in accordance with ISO 21001. It does not certify an institution, and it does not replace quality experts or pedagogical managers.')}
          />
        </div>
      </Section>

      <Section
        title={t('Educational intelligence')}
        lead={t("Analysis runs over the institution's own records (its marks, its attendance, its cohorts) rather than over a general model of what students elsewhere do.")}
      >
        <CardGrid cols={3}>
          <InfoCard
            icon={<Brain size={18} />}
            title={t('Performance analysis')}
            body={t('Academic results examined by cohort, module and period, with the comparisons a coordinator would otherwise build by hand.')}
          />
          <InfoCard
            icon={<Brain size={18} />}
            title={t('Trends and risk')}
            body={t('Identification of trends across periods, and detection of situations that resemble those which previously ended in failure or withdrawal.')}
          />
          <InfoCard
            icon={<Brain size={18} />}
            title={t('Recommended actions')}
            body={t("Suggested interventions and an assistant that answers questions about the institution's own data, as support for a decision, never as the decision.")}
          />
        </CardGrid>

        {/* §7, verbatim requirement. Deliberately prominent and deliberately
            phrased as a limit on the product rather than a feature of it. */}
        <div className="mt-6 flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-5 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
          <AlertTriangle size={20} className="mt-0.5 shrink-0" />
          <div>
            <p className="font-semibold">{t('Results are an aid to analysis, not a decision')}</p>
            <p className="mt-1">
              {t('Everything produced by the educational-intelligence module (analyses, risk detection and recommendations) constitutes decision support and remains subject to validation by the responsible staff of the institution. No academic, disciplinary or administrative decision is taken automatically, and no recommendation is applied without a human acting on it.')}
            </p>
          </div>
        </div>
      </Section>
    </MarketingPage>
  );
}
