import { ReactNode } from 'react';
import { SiteStructuredData } from './StructuredData';
import { SiteHeader } from './marketing/SiteHeader';
import { SiteFooter } from './marketing/SiteFooter';

/**
 * Public marketing chrome — the shared header and footer around every public page
 * except the home page, which composes the same two components itself.
 */

export function MarketingLayout({ children }: { children: ReactNode }) {
  return (
    <div className="site-ui flex min-h-full flex-col bg-white dark:bg-surface-950">
      {/* §15 structured data: Organization + SoftwareApplication, once per page,
          from the one layout every public page uses. */}
      <SiteStructuredData />
      <SiteHeader />
      <main id="main" className="flex-1">{children}</main>
      <SiteFooter />
    </div>
  );
}
