import { ReactNode } from 'react';
import { useI18n } from '../../i18n';

/** Frame of the clinical internships module. Tabs live in the page, not here. */
export function HealthPluginLayout({ children, subtitle }: { children: ReactNode; subtitle?: string }) {
  const { t } = useI18n();
  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <header>
        <h1 className="text-xl font-bold tracking-tight">{t('Clinical Internships')}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-surface-500">{subtitle}</p>}
      </header>
      {children}
    </div>
  );
}
