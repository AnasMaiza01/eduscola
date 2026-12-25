import { ReactNode } from 'react';
import { Stethoscope } from 'lucide-react';
import { useI18n } from '../../i18n';

/** Frame of the clinical internships module. Tabs live in the page, not here. */
export function HealthPluginLayout({ children, subtitle }: { children: ReactNode; subtitle?: string }) {
  const { t } = useI18n();
  return (
    <div className="mx-auto max-w-7xl space-y-4">
      <header>
        <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight"><Stethoscope size={22} className="text-brand-600" aria-hidden="true" />{t('Clinical Internships')}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-surface-500">{subtitle}</p>}
      </header>
      {children}
    </div>
  );
}
