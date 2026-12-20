import { msg, useI18n, type TranslationKey } from '../i18n';
import type { RegistrationInterval, RegistrationPlanPrice, RegistrationTier } from '../api';

const TIERS: { tier: RegistrationTier; label: TranslationKey }[] = [
  { tier: 'starter', label: msg('Starter') },
  { tier: 'professional', label: msg('Professional') },
  { tier: 'enterprise', label: msg('Entreprise') },
];

/**
 * Plan choice for the paid registration. Amounts come from the server, which
 * reads them from the Stripe prices; nothing here is sent back but the tier
 * and the interval.
 */
export function RegistrationPlanPicker({
  plans,
  tier,
  interval,
  onChange,
}: {
  plans: RegistrationPlanPrice[];
  tier: RegistrationTier;
  interval: RegistrationInterval;
  onChange: (tier: RegistrationTier, interval: RegistrationInterval) => void;
}) {
  const { t, formatCurrency, formatNumber } = useI18n();
  const priceOf = (tr: RegistrationTier, iv: RegistrationInterval) => plans.find((p) => p.tier === tr && p.interval === iv);

  return (
    <div className="space-y-4">
      <div role="radiogroup" aria-label={t('Billing period')} className="inline-flex rounded-lg bg-surface-100 p-1 dark:bg-surface-800">
        {(['month', 'year'] as const).map((iv) => (
          <button
            key={iv}
            type="button"
            role="radio"
            aria-checked={interval === iv}
            onClick={() => onChange(tier, iv)}
            className={[
              'rounded-md px-3 py-1.5 text-sm font-medium transition',
              interval === iv
                ? 'bg-white text-surface-900 shadow-sm dark:bg-surface-700 dark:text-white'
                : 'text-surface-500 hover:text-surface-700 dark:text-surface-400',
            ].join(' ')}
          >
            {iv === 'month' ? t('Monthly') : t('Annual')}
          </button>
        ))}
      </div>

      <div role="radiogroup" aria-label={t('Plan')} className="grid gap-3">
        {TIERS.map(({ tier: tr, label }) => {
          const price = priceOf(tr, interval);
          const available = price?.available === true;
          const selected = tier === tr;
          return (
            <button
              key={tr}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={!available}
              onClick={() => onChange(tr, interval)}
              className={[
                'flex items-start justify-between gap-4 rounded-xl border p-4 text-start transition',
                selected
                  ? 'border-brand-500 bg-brand-50 ring-2 ring-brand-500/30 dark:bg-brand-500/10'
                  : 'border-surface-200 hover:border-surface-300 dark:border-surface-700',
                available ? '' : 'cursor-not-allowed opacity-50',
              ].join(' ')}
            >
              <span>
                <span className="block font-semibold text-surface-900 dark:text-white">{t(label)}</span>
                <span className="mt-1 block text-xs text-surface-500 dark:text-surface-400">
                  {price?.maxStudents == null
                    ? t('Unlimited students')
                    : t('Up to {count} students', { count: formatNumber(price.maxStudents) })}
                </span>
                <span className="block text-xs text-surface-500 dark:text-surface-400">
                  {t('Unlimited teachers, classes and administrators')}
                </span>
              </span>
              <span className="shrink-0 text-end">
                {available && price?.amount != null && price.currency ? (
                  <>
                    <span className="block font-semibold text-surface-900 dark:text-white">
                      {formatCurrency(price.amount / 100, price.currency.toUpperCase())}
                    </span>
                    <span className="block text-xs text-surface-500">{interval === 'month' ? t('per month') : t('per year')}</span>
                  </>
                ) : (
                  <span className="text-xs text-surface-500">{available ? t('Price shown at payment') : t('Not available')}</span>
                )}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
