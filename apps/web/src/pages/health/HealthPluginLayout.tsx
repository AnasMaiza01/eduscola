import { ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { ClipboardList, Hospital, RotateCw, ShieldCheck } from 'lucide-react';
import { msg, useI18n } from '../../i18n';

const TABS = [
  { to: '/dashboard/health-plugin/hospitals', label: msg('Health internships'), icon: Hospital },
  { to: '/dashboard/health-plugin/health-file', label: msg('Dossier Sanitaire'), icon: ShieldCheck },
  { to: '/dashboard/health-plugin/evaluations', label: msg("Carnet d'Évaluation"), icon: ClipboardList },
  { to: '/dashboard/health-plugin/follow-up', label: msg('Suivi Pédagogique'), icon: RotateCw },
] as const;

export function HealthPluginLayout({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <header>
        <h1 className="mt-1 text-2xl font-bold tracking-tight">{t('Health internships')}</h1>
      </header>
      <nav aria-label={t('Health internship modules')} className="flex flex-wrap gap-2 border-b border-surface-200 pb-3 dark:border-surface-800">
        {TABS.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            className={({ isActive }) =>
              `inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition ${
                isActive
                  ? 'bg-brand-600 text-white'
                  : 'border border-surface-200 text-surface-700 hover:bg-surface-50 dark:border-surface-800 dark:text-surface-200 dark:hover:bg-surface-800'
              }`
            }
          >
            <Icon size={16} /> {t(label)}
          </NavLink>
        ))}
      </nav>
      {children}
    </div>
  );
}
