import { useEffect, useMemo, useState, FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Check, X, Loader2, Sparkles, Crown, Rocket, Clock } from 'lucide-react';
import { useSubscription } from '../subscription';
import { useAuth } from '../auth';
import { useToast } from '../toast';
import {
  SubscriptionTier,
  SubscriptionRequest,
  apiListSubscriptionRequests,
  apiRequestSubscriptionChange,
  apiCancelSubscriptionRequest,
  apiStartStripeCheckout,
  apiOpenStripePortal,
} from '../api';
import { Modal } from '../components/ui/Modal';
import { hasPlanOnRequest, planChangeRoute } from '../utils/planChange';
import { useI18n, msg, type TranslationKey } from '../i18n';

/** All feature keys, grouped, with human labels — for the checklist. */
const FEATURE_LABELS: Array<{ key: string; label: TranslationKey }> = [
  { key: 'students', label: msg('Students') },
  { key: 'teachers', label: msg('Teachers') },
  { key: 'courses', label: msg('Courses') },
  { key: 'classes', label: msg('Classes') },
  { key: 'grades', label: msg('Grades') },
  { key: 'exams', label: msg('Exams') },
  { key: 'attendance', label: msg('Attendance') },
  { key: 'transcripts', label: msg('Transcripts') },
  { key: 'programs', label: msg('Programs') },
  { key: 'modules', label: msg('Modules') },
  { key: 'student-payments', label: msg('Student Payments') },
  { key: 'teacher-payments', label: msg('Teacher Payments') },
  { key: 'admissions', label: msg('Admissions') },
  { key: 'timetabling', label: msg('Timetabling') },
  { key: 'teacher-portal', label: msg('Teacher Portal') },
  { key: 'student-portal', label: msg('Student Portal') },
  { key: 'parent-portal', label: msg('Parent Portal') },
  { key: 'ai', label: msg('AI Assistant') },
  { key: 'iso', label: msg('ISO 21001') },
  { key: 'competency', label: msg('Competency Management') },
];

const TIER_META: Record<SubscriptionTier, { label: TranslationKey; icon: React.ReactNode; blurb: TranslationKey; ring: string }> = {
  starter: { label: msg('tier::Starter'), icon: <Rocket size={20} />, blurb: msg('Core academic management'), ring: 'ring-surface-300 dark:ring-surface-700' },
  professional: { label: msg('tier::Professional'), icon: <Sparkles size={20} />, blurb: msg('Grades, exams, attendance & finance'), ring: 'ring-brand-400' },
  enterprise: { label: msg('tier::Enterprise'), icon: <Crown size={20} />, blurb: msg('Everything, unlimited'), ring: 'ring-amber-400' },
};

const TIER_ORDER: SubscriptionTier[] = ['starter', 'professional', 'enterprise'];

/** Mirrors TIER_LIMITS.maxStudents. null = unlimited (enterprise). */
const STUDENT_CAP: Record<SubscriptionTier, number | null> = {
  starter: 200,
  professional: 1000,
  enterprise: null,
};

export function SubscriptionPage() {
  const { subscription, usage, loading } = useSubscription();
  const { user } = useAuth();
  const toast = useToast();
  const { t, formatNumber } = useI18n();
  // Only an Admin may file a plan request — and only an Admin may READ the
  // history, so a non-admin must not fire the fetch at all or the page paints a
  // permissions error over a screen they were legitimately sent to.
  const isAdmin = user?.role === 'Admin';
  const [requests, setRequests] = useState<SubscriptionRequest[]>([]);
  const [asking, setAsking] = useState(false);
  const [paying, setPaying] = useState(false);
  const [params, setParams] = useSearchParams();

  useEffect(() => {
    if (!isAdmin) return;
    let cancelled = false;
    apiListSubscriptionRequests()
      .then((r) => !cancelled && setRequests(r))
      .catch(() => undefined); // a missing history must not break the page
    return () => {
      cancelled = true;
    };
  }, [isAdmin]);

  useEffect(() => {
    const billing = params.get('billing');
    if (billing !== 'success' && billing !== 'cancel') return;
    toast(
      billing === 'success'
        ? t('Payment received. The plan updates when Stripe confirms it.')
        : t('Checkout was cancelled.'),
      billing === 'success' ? 'success' : 'info',
    );
    const next = new URLSearchParams(params);
    next.delete('billing');
    setParams(next, { replace: true });
  }, [params, setParams, t, toast]);

  async function openPortal() {
    try {
      const { url } = await apiOpenStripePortal();
      window.location.assign(url);
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }

  const pending = requests.find((r) => r.status === 'pending') ?? null;
  // The most recent answered request, so an approval or a rejection note is
  // visible once rather than silently vanishing.
  const lastAnswered = requests.find((r) => r.status === 'approved' || r.status === 'rejected') ?? null;

  async function withdraw(id: string) {
    try {
      await apiCancelSubscriptionRequest(id);
      setRequests(await apiListSubscriptionRequests());
      toast(t('Request withdrawn.'), 'success');
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }

  const featureSet = useMemo(() => new Set(subscription?.features ?? []), [subscription]);

  // Available features first, then the ones this plan does not unlock. The sort
  // is STABLE (ES2019+), so within each group the catalogue order is preserved.
  const sortedFeatures = useMemo(
    () =>
      [...FEATURE_LABELS].sort((a, b) => {
        const aOn = featureSet.has(a.key);
        const bOn = featureSet.has(b.key);
        return aOn === bOn ? 0 : aOn ? -1 : 1;
      }),
    [featureSet],
  );

  if (loading || !subscription) {
    return (
      <div className="mx-auto max-w-4xl">
        <div className="card flex items-center justify-center gap-2 py-16 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading subscription…')}</div>
      </div>
    );
  }

  const meta = TIER_META[subscription.tier];
  const route = planChangeRoute(subscription.billing);
  const changePlan = route === 'portal' ? openPortal : () => (route === 'checkout' ? setPaying(true) : setAsking(true));

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t('Subscription')}</h1>
        <p className="mt-1 text-surface-500">{t('Your current plan, usage, and the features it unlocks.')}</p>
      </div>

      {/* Current tier */}
      <div className={`card flex flex-wrap items-center justify-between gap-4 ring-1 ${meta.ring}`}>
        <div className="flex items-center gap-3">
          <div className="grid h-12 w-12 place-items-center rounded-xl bg-brand-600 text-white">{meta.icon}</div>
          <div>
            <p className="text-sm text-surface-500">{t('Current plan')}</p>
            <p className="text-xl font-bold tracking-tight">{t(meta.label)}</p>
            <p className="text-sm text-surface-500">{t(meta.blurb)}</p>
            <p className="text-sm text-surface-500">
              {subscription.limits.maxStudents === null
                ? t('Unlimited students')
                : t('Up to {count} students', { count: formatNumber(subscription.limits.maxStudents ?? 0) })}
            </p>
          </div>
        </div>
        <div className="text-right">
          {/* Where online payment is set up, the plan changes by paying for it and
              nobody reviews it. Otherwise the change is a reviewed request. */}
          {(route !== 'request' || !pending) && (
            <>
              <button className="btn-primary" onClick={changePlan} disabled={!isAdmin}>
                {route === 'request' ? t('Request a plan change') : t('Change plan')}
              </button>
              <p className="mt-1 text-xs text-surface-400">
                {route === 'request'
                  ? isAdmin ? t('Reviewed by the platform team.') : t('Your administrator can request a change.')
                  : isAdmin ? t('Paid online. The plan updates automatically.') : t('Your administrator can change the plan.')}
              </p>
            </>
          )}
          {pending ? (
            <div className={`flex flex-col items-end gap-1 ${route === 'request' ? '' : 'mt-3'}`}>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 text-sm font-medium text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
                <Clock size={14} /> {t('{plan} requested', { plan: t(TIER_META[pending.requestedTier].label) })}
              </span>
              <button className="text-xs text-surface-400 underline hover:text-surface-600" onClick={() => withdraw(pending.id)}>
                {t('Withdraw request')}
              </button>
            </div>
          ) : (
            isAdmin && hasPlanOnRequest(subscription.billing, subscription.tier) && (
              <button className="mt-1 text-xs text-surface-400 underline hover:text-surface-600" onClick={() => setAsking(true)}>
                {t('Ask for a plan that is not sold online')}
              </button>
            )
          )}
        </div>
      </div>

      {/* The answer to the last request. Without this an approval looks like the
          tier changed by itself, and a rejection like nothing ever happened. */}
      {!pending && lastAnswered && (
        <div
          className={`card border-l-4 ${
            lastAnswered.status === 'approved'
              ? 'border-l-emerald-500'
              : 'border-l-rose-500'
          }`}
        >
          <p className="text-sm font-medium">
            {lastAnswered.status === 'approved'
              ? t('Your move to {plan} was approved.', { plan: t(TIER_META[lastAnswered.requestedTier].label) })
              : t('Your request for {plan} was declined.', { plan: t(TIER_META[lastAnswered.requestedTier].label) })}
          </p>
          {lastAnswered.reviewNote && (
            <p className="mt-1 text-sm text-surface-500">{lastAnswered.reviewNote}</p>
          )}
        </div>
      )}

      {isAdmin && subscription.billing?.configured && (
        <div className="card flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="font-medium">{t('Pay with Stripe')}</p>
            <p className="text-sm text-surface-500">
              {t('The amount is the price set in Stripe. Student count is not billed.')}
            </p>
            {subscription.billing.cancelAtPeriodEnd && (
              <p className="mt-1 text-sm text-surface-500">
                {t('This plan ends at the close of the paid period. Existing students stay.')}
              </p>
            )}
            {subscription.billing.status === 'past_due' && (
              <p className="mt-1 text-sm text-amber-700 dark:text-amber-300">{t('Payment is past due.')}</p>
            )}
            {subscription.billing.access === 'grace' && (
              <p className="mt-1 text-sm text-surface-500">
                {t('Paid access continues during the grace period. Academic records stay.')}
              </p>
            )}
            {subscription.billing.access === 'restricted' && (
              <p className="mt-1 text-sm text-surface-500">
                {t('Paid features are paused. Academic records and export stay available.')}
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {route === 'checkout' && (
              <button className="btn-primary" onClick={() => setPaying(true)}>{t('Pay with Stripe')}</button>
            )}
            {subscription.billing.linked && (
              <button className="btn-secondary" onClick={openPortal}>{t('Manage billing')}</button>
            )}
          </div>
        </div>
      )}

      {asking && (
        <PlanRequestModal
          current={subscription.tier}
          studentCount={usage?.studentCount ?? 0}
          onClose={() => setAsking(false)}
          onSubmitted={async () => {
            setAsking(false);
            setRequests(await apiListSubscriptionRequests().catch(() => []));
            toast(t('Request sent to the platform team.'), 'success');
          }}
        />
      )}

      {paying && subscription.billing && (
        <StripeCheckoutModal
          current={subscription.tier}
          studentCount={usage?.studentCount ?? 0}
          prices={subscription.billing.prices}
          onClose={() => setPaying(false)}
        />
      )}

      {/* Usage */}
      <div className="card">
        <h2 className="mb-4 text-lg font-semibold">{t('Usage')}</h2>
        <div className="grid gap-5 sm:grid-cols-3">
          <UsageBar label={t('Students')} used={usage?.studentCount ?? 0} max={usage?.maxStudents ?? subscription.limits.maxStudents} students />
          <UsageBar label={t('Teachers')} used={usage?.teacherCount ?? 0} max={usage?.maxTeachers ?? subscription.limits.maxTeachers} />
          <UsageBar label={t('Classes')} used={usage?.classCount ?? 0} max={usage?.maxClasses ?? subscription.limits.maxClasses} />
        </div>
      </div>

      {/* Features */}
      <div className="card">
        <h2 className="mb-4 text-lg font-semibold">{t('Features')}</h2>
        <ul className="grid gap-2 sm:grid-cols-2">
          {sortedFeatures.map((f) => {
            const on = featureSet.has(f.key);
            return (
              <li key={f.key} className={`flex items-center gap-2 rounded-lg px-3 py-2 text-sm ${on ? 'text-surface-800 dark:text-surface-200' : 'text-surface-400'}`}>
                {on ? (
                  <span className="grid h-5 w-5 place-items-center rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"><Check size={13} /></span>
                ) : (
                  <span className="grid h-5 w-5 place-items-center rounded-full bg-surface-100 text-surface-400 dark:bg-surface-800"><X size={13} /></span>
                )}
                {t(f.label)}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

/**
 * Ask the platform team for a different plan.
 *
 * A DOWNGRADE is offered as well as an upgrade. Dropping a tier resets the
 * usage caps. Students already on the register stay; new ones are refused
 * while the school is over the destination cap. The request is still reviewed.
 */
function PlanRequestModal({
  current,
  studentCount,
  onClose,
  onSubmitted,
}: {
  current: SubscriptionTier;
  studentCount: number;
  onClose: () => void;
  onSubmitted: () => void | Promise<void>;
}) {
  const { t, rich, formatNumber } = useI18n();
  const [tier, setTier] = useState<SubscriptionTier>(
    TIER_ORDER[Math.min(TIER_ORDER.indexOf(current) + 1, TIER_ORDER.length - 1)],
  );
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      await apiRequestSubscriptionChange(tier, message.trim() || undefined);
      await onSubmitted();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  }

  return (
    <Modal
      onClose={onClose}
      onSubmit={onSubmit}
      title={t('Request a plan change')}
      description={t('The platform team reviews the request and applies the plan on approval.')}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>
            {t('Cancel')}
          </button>
          <button type="submit" className="btn-primary" disabled={saving || tier === current}>
            {saving ? <Loader2 size={16} className="animate-spin" /> : null}
            {saving ? t('Sending…') : t('Send request')}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Plan')}</label>
          <select className="field" value={tier} onChange={(e) => setTier(e.target.value as SubscriptionTier)}>
            {TIER_ORDER.map((tr) => (
              <option key={tr} value={tr} disabled={tr === current}>
                {tr === current ? t('{plan} — current plan', { plan: t(TIER_META[tr].label) }) : t(TIER_META[tr].label)}
              </option>
            ))}
          </select>
          <p className="mt-2 text-sm text-surface-500">
            {STUDENT_CAP[tier] === null
              ? t('Unlimited students')
              : t('Up to {count} students', { count: formatNumber(STUDENT_CAP[tier] ?? 0) })}
          </p>
          {STUDENT_CAP[tier] !== null && studentCount > (STUDENT_CAP[tier] ?? 0) && (
            <p className="mt-2 text-sm text-surface-500">
              {t('Existing students stay on the register. You cannot add more until the number is within this plan.')}
            </p>
          )}
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
            {rich('Anything we should know? <muted>(optional)</muted>', { muted: (c) => <span className="font-normal text-surface-400">{c}</span> })}
          </label>
          <textarea
            className="field"
            rows={4}
            maxLength={2000}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder={t('How many students you expect, when you need it, questions about pricing…')}
          />
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
      </div>
    </Modal>
  );
}

function StripeCheckoutModal({
  current,
  studentCount,
  prices,
  onClose,
}: {
  current: SubscriptionTier;
  studentCount: number;
  prices: Record<SubscriptionTier, { month: boolean; year: boolean }>;
  onClose: () => void;
}) {
  const { t, formatNumber } = useI18n();
  const toast = useToast();
  const offered = TIER_ORDER.filter((tier) => prices[tier]?.month || prices[tier]?.year);
  const [tier, setTier] = useState<SubscriptionTier>(offered.find((item) => item !== current) ?? offered[0] ?? current);
  const intervals = (['month', 'year'] as const).filter((interval) => prices[tier]?.[interval]);
  const [interval, setInterval] = useState<'month' | 'year'>(intervals[0] ?? 'month');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cap = STUDENT_CAP[tier];

  useEffect(() => {
    if (!prices[tier]?.[interval]) setInterval(prices[tier]?.month ? 'month' : 'year');
  }, [tier, interval, prices]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const { url } = await apiStartStripeCheckout(tier, interval);
      window.location.assign(url);
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
      toast((err as Error).message, 'error');
    }
  }

  return (
    <Modal
      onClose={onClose}
      onSubmit={onSubmit}
      title={t('Pay with Stripe')}
      description={t('The amount is the price set in Stripe. Student count is not billed.')}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>
            {t('Cancel')}
          </button>
          <button type="submit" className="btn-primary" disabled={saving || offered.length === 0}>
            {saving ? <Loader2 size={16} className="animate-spin" /> : null}
            {saving ? t('Opening Stripe…') : t('Continue to Stripe')}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Plan')}</label>
          <select className="field" value={tier} onChange={(e) => setTier(e.target.value as SubscriptionTier)}>
            {offered.map((item) => (
              <option key={item} value={item}>{t(TIER_META[item].label)}</option>
            ))}
          </select>
          <p className="mt-2 text-sm text-surface-500">
            {cap === null
              ? t('Unlimited students')
              : t('Up to {count} students', { count: formatNumber(cap ?? 0) })}
          </p>
          {cap !== null && studentCount > cap && (
            <p className="mt-2 text-sm text-surface-500">
              {t('Existing students stay on the register. You cannot add more until the number is within this plan.')}
            </p>
          )}
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">{t('Billing period')}</label>
          <div className="flex gap-2">
            {(['month', 'year'] as const).map((item) => (
              <button
                key={item}
                type="button"
                className={item === interval ? 'btn-primary' : 'btn-secondary'}
                disabled={!prices[tier]?.[item]}
                onClick={() => setInterval(item)}
              >
                {item === 'month' ? t('Monthly') : t('Annual')}
              </button>
            ))}
          </div>
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
      </div>
    </Modal>
  );
}

function UsageBar({ label, used, max, students = false }: { label: string; used: number; max: number | null; students?: boolean }) {
  const { t, formatNumber } = useI18n();
  const unlimited = max === null;
  if (students && unlimited) {
    return (
      <div>
        <div className="mb-1.5 flex items-baseline justify-between">
          <span className="text-sm font-medium text-surface-700 dark:text-surface-300">{label}</span>
          <span className="text-sm text-surface-500">{formatNumber(used)}</span>
        </div>
        <p className="text-sm text-emerald-600 dark:text-emerald-400">{t('Unlimited students')}</p>
      </div>
    );
  }
  const pct = unlimited || max === 0 ? 0 : Math.min(100, Math.round((used / max) * 100));
  const tone = pct >= 100 ? 'bg-red-500' : pct >= 80 ? 'bg-amber-500' : 'bg-brand-500';
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between">
        <span className="text-sm font-medium text-surface-700 dark:text-surface-300">{label}</span>
        <span className="text-sm text-surface-500">{used}{unlimited ? '' : ` / ${max}`}{unlimited && <span className="ml-1 text-xs text-emerald-600 dark:text-emerald-400">{t('Unlimited')}</span>}</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-surface-100 dark:bg-surface-800">
        <div className={`h-full rounded-full ${unlimited ? 'bg-emerald-400' : tone}`} style={{ width: unlimited ? '100%' : `${pct}%` }} />
      </div>
    </div>
  );
}
