import { Building2, FlaskConical, Handshake, ShieldCheck, Users } from 'lucide-react';
import { MarketingPage, Section, CardGrid, InfoCard, NotYetAvailable } from '../../components/marketing/PageShell';
import { useI18n } from '../../i18n';

/**
 * PUBLIC /partenaires — "Page Partenaires et références" (cahier des charges §7).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *  THIS PAGE PUBLISHES NO REFERENCE THAT HAS NOT BEEN AUTHORISED.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * §7 is explicit: «Aucun logo ne devra être publié sans autorisation.» And §18
 * criterion 12 requires that no fictitious content remain anywhere on the site —
 * the three invented testimonials removed in Phase 0 were exactly this failure.
 *
 * So REFERENCES below is EMPTY, and the page says so, rather than showing
 * plausible institution names or grey placeholder logos that a visitor would
 * read as customers. A reference is added by appending one entry here, and only
 * once the institution has agreed in writing to be named.
 *
 * The page is still worth having empty: it explains what kinds of partner
 * Neivos works with and what a reference entry will contain, which is the
 * information a prospect actually wants at this stage.
 */

interface Reference {
  /** Institution or organisation name, exactly as authorised. */
  name: string;
  /** «type d'établissement» per §7. */
  type: string;
  /** «nature de la collaboration» per §7. */
  collaboration: string;
  /** A validated quotation, or null. NEVER paraphrase or invent one. */
  testimonial: string | null;
  /** Path under /public. Only with written authorisation to publish the mark. */
  logo: string | null;
}

/**
 * Authorised references. Empty until Neivos supplies signed permissions.
 * Adding an entry here is a publication decision, not a content edit.
 */
const REFERENCES: Reference[] = [];

export function PartnersPage() {
  const { t } = useI18n();
  return (
    <MarketingPage
      eyebrow={t('Partners and references')}
      title={t('Who we work with')}
      intro={t('Proof matters more than claims. This page lists the institutions and partners who have agreed to be named, and nothing else.')}
      seoTitle={t('Partners and references')}
      seoDescription={t('Institutions, academic and technology partners, research laboratories and quality experts working with Neivos around EduScola.')}
      url="/partenaires"
    >
      <Section
        title={t('Types of partner')}
        lead={t('Neivos works with five kinds of organisation around EduScola. Each has a different relationship with the product and appears differently on this page.')}
      >
        <CardGrid cols={3}>
          <InfoCard
            icon={<Building2 size={18} />}
            title={t('User and pilot institutions')}
            body={t('Establishments running EduScola in production, and those trialling it on a defined scope before a wider deployment.')}
          />
          <InfoCard
            icon={<Users size={18} />}
            title={t('Academic partners')}
            body={t('Universities, schools and training bodies collaborating on programme structures, competency frameworks and pedagogical practice.')}
          />
          <InfoCard
            icon={<Handshake size={18} />}
            title={t('Technology partners')}
            body={t('Providers whose platforms EduScola integrates with, and integrators who deploy it for their own customers.')}
          />
          <InfoCard
            icon={<FlaskConical size={18} />}
            title={t('Research laboratories')}
            body={t('Teams working with Neivos on educational data analysis and the evaluation of what the intelligence module actually predicts.')}
          />
          <InfoCard
            icon={<ShieldCheck size={18} />}
            title={t('Quality experts and support bodies')}
            body={t('ISO 21001 specialists, accreditation consultants and organisations supporting institutions through certification.')}
          />
        </CardGrid>
      </Section>

      <Section
        title={t('References')}
        lead={t("Each reference below carries the institution's name, its type, the nature of the collaboration and, where the institution has validated one, a quotation in its own words.")}
      >
        {REFERENCES.length === 0 ? (
          <NotYetAvailable
            title={t('No reference is published on this page yet')}
            body={t('Institutions are named here only once they have authorised it in writing, and logos only once permission to publish the mark has been given. Rather than fill this section with placeholder names or unattributed quotations, it stays empty until there is something real to put in it. If you would like to speak to a reference institution about their deployment, ask us and we will arrange an introduction where the institution agrees.')}
          />
        ) : (
          <div className="grid gap-5 sm:grid-cols-2">
            {REFERENCES.map((r) => (
              <ReferenceCard key={r.name} reference={r} />
            ))}
          </div>
        )}
      </Section>

      <Section title={t('Becoming a partner')} lead={t('Two routes, depending on what you bring.')}>
        <div className="grid gap-5 sm:grid-cols-2">
          <div className="card">
            <h3 className="text-base font-semibold">{t('Integrators and technology partners')}</h3>
            <p className="mt-2 text-sm text-surface-500 dark:text-surface-400">
              {t('If you deploy systems for educational institutions, or run a platform that would be more useful connected to the academic record, we are interested in the integration before the commercial arrangement.')}
            </p>
          </div>
          <div className="card">
            <h3 className="text-base font-semibold">{t('Academic and quality partners')}</h3>
            <p className="mt-2 text-sm text-surface-500 dark:text-surface-400">
              {t("Competency frameworks, assessment practice and ISO 21001 are areas where the product improves through contact with people who do the work. Those collaborations are named here with the partner's agreement.")}
            </p>
          </div>
        </div>
      </Section>
    </MarketingPage>
  );
}

/** A reference is the institution's own record (name, type, its words): rendered as authorised, never translated. */
function ReferenceCard({ reference: r }: { reference: Reference }) {
  const { t } = useI18n();
  return (
    <div className="card">
      <div className="flex items-start gap-4">
        {r.logo && <img src={r.logo} alt={t('{name} logo', { name: r.name })} className="h-10 w-auto object-contain" loading="lazy" />}
        <div>
          <h3 className="text-base font-semibold">{r.name}</h3>
          <p className="text-xs text-surface-400">{r.type}</p>
        </div>
      </div>
      <p className="mt-3 text-sm text-surface-500 dark:text-surface-400">{r.collaboration}</p>
      {r.testimonial && (
        <blockquote className="mt-4 border-s-2 border-brand-500 ps-3 text-sm italic text-surface-600 dark:text-surface-300">
          “{r.testimonial}”
        </blockquote>
      )}
    </div>
  );
}
