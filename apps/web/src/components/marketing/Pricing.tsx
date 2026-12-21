import { useEffect, useState } from 'react';
import { apiRegistrationPlans, type RegistrationInterval, type RegistrationPlanPrice, type RegistrationTier } from '../../api';
import { useI18n } from '../../i18n';

/** The paid registration wizard, with a plan already chosen. RegisterPage reads these two parameters. */
export function registerPath(tier: RegistrationTier, interval: RegistrationInterval): string {
  return `/register?plan=${tier}&interval=${interval}`;
}

/** The public price list: the Stripe prices as the server reads them. `plans` stays null while loading. */
export function usePublicPricing() {
  const [plans, setPlans] = useState<RegistrationPlanPrice[] | null>(null);
  const [interval, setInterval] = useState<RegistrationInterval>('year');
  useEffect(() => {
    let alive = true;
    apiRegistrationPlans()
      .then((res) => alive && setPlans(res.plans))
      .catch(() => alive && setPlans([]));
    return () => {
      alive = false;
    };
  }, []);
  return { plans, interval, setInterval };
}

export function IntervalToggle({ value, onChange }: { value: RegistrationInterval; onChange: (v: RegistrationInterval) => void }) {
  const { t } = useI18n();
  return (
    <div role="radiogroup" aria-label={t('Billing period')} className="inline-flex rounded-lg bg-surface-100 p-1 dark:bg-surface-800">
      {(['month', 'year'] as const).map((iv) => (
        <button
          key={iv}
          type="button"
          role="radio"
          aria-checked={value === iv}
          onClick={() => onChange(iv)}
          className={[
            'rounded-md px-3 py-1.5 text-sm font-medium transition',
            value === iv
              ? 'bg-white text-surface-900 shadow-sm dark:bg-surface-700 dark:text-white'
              : 'text-surface-500 hover:text-surface-700 dark:text-surface-400',
          ].join(' ')}
        >
          {iv === 'month' ? t('Monthly') : t('Annual')}
        </button>
      ))}
    </div>
  );
}

/** One plan's price. No figure is written here: without a Stripe amount it says where the price appears. */
export function PlanPrice({
  plans,
  tier,
  interval,
  className,
}: {
  plans: RegistrationPlanPrice[] | null;
  tier: RegistrationTier;
  interval: RegistrationInterval;
  className: string;
}) {
  const { t, formatCurrency } = useI18n();
  const price = plans?.find((p) => p.tier === tier && p.interval === interval);
  if (plans && (price?.amount == null || !price.currency)) {
    return <p className={className}>{t('Price shown at payment')}</p>;
  }
  return (
    <p className={className} aria-busy={!plans}>
      {price?.amount != null && price.currency ? (
        <>
          {formatCurrency(price.amount / 100, price.currency.toUpperCase())}{' '}
          <span className="text-xs font-normal opacity-70">{interval === 'month' ? t('per month') : t('per year')}</span>
        </>
      ) : (
        '…'
      )}
    </p>
  );
}
