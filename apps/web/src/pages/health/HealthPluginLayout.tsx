import { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ClipboardList, Hospital, RotateCw, ShieldCheck } from 'lucide-react';
import { msg, useI18n } from '../../i18n';

const FUTURE_TABS = [
  { label: msg('Dossier Sanitaire'), icon: ShieldCheck },
  { label: msg("Carnet d'Évaluation"), icon: ClipboardList },
  { label: msg('Suivi Pédagogique'), icon: RotateCw },
] as const;

export function HealthPluginLayout({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const path = '/dashboard/health-plugin/hospitals';

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <header>
        <h1 className="mt-1 text-2xl font-bold tracking-tight">{t('Health internships')}</h1>
      </header>
      <nav aria-label={t('Health internship modules')} className="flex flex-wrap gap-2 border-b border-surface-200 pb-3 dark:border-surface-800">
        <Link
          to={path}
          aria-current="page"
          className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white"
        >
          <Hospital size={16} /> {t('Health internships')}
        </Link>
        {FUTURE_TABS.map(({ label, icon: Icon }) => (
          <span
            key={label}
            aria-disabled="true"
            title={t('Coming soon')}
            className="inline-flex cursor-not-allowed items-center gap-2 rounded-lg border border-surface-200 px-3 py-2 text-sm text-surface-400 dark:border-surface-800"
          >
            <Icon size={16} /> {t(label)}
            {/* Feedback #33: a greyed tab with only a hover tooltip read as "locked" (and touch has no hover). */}
            <span className="rounded-full bg-surface-100 px-2 py-0.5 text-xs font-medium text-surface-500 dark:bg-surface-800 dark:text-surface-400">
              {t('Coming soon')}
            </span>
          </span>
        ))}
      </nav>
      {children}
    </div>
  );
}
