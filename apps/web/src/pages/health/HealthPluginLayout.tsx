import { ReactNode } from 'react';
import { useI18n } from '../../i18n';

/**
 * Frame of the health internships module. It had a tab strip (Dossier sanitaire,
 * Carnet d'évaluation, Suivi pédagogique); the school removed those pages
 * (feedback #38, #39), so only the hospitals remain and no tab strip is drawn.
 */
export function HealthPluginLayout({ children, subtitle }: { children: ReactNode; subtitle?: string }) {
  const { t } = useI18n();
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <header>
        <h1 className="mt-1 text-2xl font-bold tracking-tight">{t('Health internships')}</h1>
        {subtitle && <p className="mt-1 text-sm text-surface-500">{subtitle}</p>}
      </header>
      {children}
    </div>
  );
}
