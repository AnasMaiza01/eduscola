import { MarketingLayout } from '../../components/MarketingLayout';
import { Seo } from '../../components/Seo';
import { ContactSection } from '../../components/ContactSection';
import { useI18n } from '../../i18n';

/**
 * PUBLIC /contact — kept as a real route (deep links, SEO, and website.e2e.ts
 * checks the path serves the app shell), but the body is the SAME
 * ContactSection the one-page site renders at #contact, so the form and the
 * published contact details can never diverge.
 */
export function ContactPage() {
  const { t } = useI18n();
  return (
    <MarketingLayout>
      <Seo title={t('Contact')} description={t("Get in touch, we'd love to hear from you.")} url="/contact" />
      <div className="py-16">
        <ContactSection heading="h1" />
      </div>
    </MarketingLayout>
  );
}
