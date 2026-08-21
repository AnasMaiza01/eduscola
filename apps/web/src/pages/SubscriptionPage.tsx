import { useEffect, useMemo, useState, FormEvent } from 'react';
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
} from '../api';
import { Modal } from '../components/ui/Modal';

/** All feature keys, grouped, with human labels — for the checklist. */
const FEATURE_LABELS: Array<{ key: string; label: string }> = [
  { key: 'students', label: 'Students' },
  { key: 'teachers', label: 'Teachers' },
  { key: 'courses', label: 'Courses' },
  { key: 'classes', label: 'Classes' },
  { key: 'grades', label: 'Grades' },
  { key: 'exams', label: 'Exams' },
  { key: 'attendance', label: 'Attendance' },
  { key: 'transcripts', label: 'Transcripts' },
  { key: 'programs', label: 'Programs' },
  { key: 'modules', label: 'Modules' },
  { key: 'student-payments', label: 'Student Payments' },
  { key: 'teacher-payments', label: 'Teacher Payments' },
  { key: 'admissions', label: 'Admissions' },
  { key: 'timetabling', label: 'Timetabling' },
  { key: 'teacher-portal', label: 'Teacher Portal' },
  { key: 'student-portal', label: 'Student Portal' },
  { key: 'parent-portal', label: 'Parent Portal' },
  { key: 'ai', label: 'AI Assistant' },
  { key: 'iso', label: 'ISO 21001' },
  { key: 'competency', label: 'Competency Management' },
];

const TIER_META: Record<SubscriptionTier, { label: string; icon: React.ReactNode; blurb: string; ring: string }> = {
  starter: { label: 'Starter', icon: <Rocket size={20} />, blurb: 'Core academic management', ring: 'ring-surface-300 dark:ring-surface-700' },
  professional: { label: 'Professional', icon: <Sparkles size={20} />, blurb: 'Grades, exams, attendance & finance', ring: 'ring-brand-400' },
  enterprise: { label: 'Enterprise', icon: <Crown size={20} />, blurb: 'Everything, unlimited', ring: 'ring-amber-400' },
};

const TIER_ORDER: SubscriptionTier[] = ['starter', 'professional', 'enterprise'];

export function SubscriptionPage() {
  const { subscription, usage, loading } = useSubscription();
  const { user } = useAuth();
  const toast = useToast();
  // Only an Admin may file a plan request — and only an Admin may READ the
  // history, so a non-admin must not fire the fetch at all or the page paints a
  // permissions error over a screen they were legitimately sent to.
  const isAdmin = user?.role === 'Admin';
  const [requests, setRequests] = useState<SubscriptionRequest[]>([]);
  const [asking, setAsking] = useState(false);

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

  const pending = requests.find((r) => r.status === 'pending') ?? null;
  // The most recent answered request, so an approval or a rejection note is
  // visible once rather than silently vanishing.
  const lastAnswered = requests.find((r) => r.status === 'approved' || r.status === 'rejected') ?? null;

  async function withdraw(id: string) {
    try {
      await apiCancelSubscriptionRequest(id);
      setRequests(await apiListSubscriptionRequests());
      toast('Request withdrawn.', 'success');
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
        <div className="card flex items-center justify-center gap-2 py-16 text-surface-500"><Loader2 size={18} className="animate-spin" /> Loading subscription…</div>
      </div>
    );
  }

  const meta = TIER_META[subscription.tier];

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Subscription</h1>
        <p className="mt-1 text-surface-500">Your current plan, usage, and the features it unlocks.</p>
      </div>

      {/* Current tier */}
      <div className={`card flex flex-wrap items-center justify-between gap-4 ring-1 ${meta.ring}`}>
        <div className="flex items-center gap-3">
          <div className="grid h-12 w-12 place-items-center rounded-xl bg-brand-600 text-white">{meta.icon}</div>
          <div>
            <p className="text-sm text-surface-500">Current plan</p>
            <p className="text-xl font-bold tracking-tight">{meta.label}</p>
            <p className="text-sm text-surface-500">{meta.blurb}</p>
          </div>
        </div>
        <div className="text-right">
          {/* Changing the plan is a request, not a switch: the platform team
              reviews it. Creating an organization needs nobody's approval —
              this is the one thing that does, because it is what costs money. */}
          {pending ? (
            <div className="flex flex-col items-end gap-1">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 text-sm font-medium text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
                <Clock size={14} /> {TIER_META[pending.requestedTier].label} requested
              </span>
              <button className="text-xs text-surface-400 underline hover:text-surface-600" onClick={() => withdraw(pending.id)}>
                Withdraw request
              </button>
            </div>
          ) : (
            <>
              <button className="btn-primary" onClick={() => setAsking(true)} disabled={!isAdmin}>
                Request a plan change
              </button>
              <p className="mt-1 text-xs text-surface-400">
                {isAdmin ? 'Reviewed by the platform team.' : 'Your administrator can request a change.'}
              </p>
            </>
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
              ? `Your move to ${TIER_META[lastAnswered.requestedTier].label} was approved.`
              : `Your request for ${TIER_META[lastAnswered.requestedTier].label} was declined.`}
          </p>
          {lastAnswered.reviewNote && (
            <p className="mt-1 text-sm text-surface-500">{lastAnswered.reviewNote}</p>
          )}
        </div>
      )}

      {asking && (
        <PlanRequestModal
          current={subscription.tier}
          onClose={() => setAsking(false)}
          onSubmitted={async () => {
            setAsking(false);
            setRequests(await apiListSubscriptionRequests().catch(() => []));
            toast('Request sent to the platform team.', 'success');
          }}
        />
      )}

      {/* Usage */}
      <div className="card">
        <h2 className="mb-4 text-lg font-semibold">Usage</h2>
        <div className="grid gap-5 sm:grid-cols-3">
          <UsageBar label="Students" used={usage?.studentCount ?? 0} max={usage?.maxStudents ?? subscription.limits.maxStudents} />
          <UsageBar label="Teachers" used={usage?.teacherCount ?? 0} max={usage?.maxTeachers ?? subscription.limits.maxTeachers} />
          <UsageBar label="Classes" used={usage?.classCount ?? 0} max={usage?.maxClasses ?? subscription.limits.maxClasses} />
        </div>
      </div>

      {/* Features */}
      <div className="card">
        <h2 className="mb-4 text-lg font-semibold">Features</h2>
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
                {f.label}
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
 * A DOWNGRADE is offered as well as an upgrade. It reads like something a
 * school should just be allowed to do, but dropping a tier resets the usage
 * caps — a tenant already over the lower tier's limits would land in a state
 * its own data violates — so it goes through the same review.
 */
function PlanRequestModal({
  current,
  onClose,
  onSubmitted,
}: {
  current: SubscriptionTier;
  onClose: () => void;
  onSubmitted: () => void | Promise<void>;
}) {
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
      title="Request a plan change"
      description="The platform team reviews the request and applies the plan on approval."
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={saving || tier === current}>
            {saving ? <Loader2 size={16} className="animate-spin" /> : null}
            {saving ? 'Sending…' : 'Send request'}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">Plan</label>
          <select className="field" value={tier} onChange={(e) => setTier(e.target.value as SubscriptionTier)}>
            {TIER_ORDER.map((t) => (
              <option key={t} value={t} disabled={t === current}>
                {TIER_META[t].label}
                {t === current ? ' — current plan' : ''}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium text-surface-700 dark:text-surface-300">
            Anything we should know? <span className="font-normal text-surface-400">(optional)</span>
          </label>
          <textarea
            className="field"
            rows={4}
            maxLength={2000}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="How many students you expect, when you need it, questions about pricing…"
          />
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
      </div>
    </Modal>
  );
}

function UsageBar({ label, used, max }: { label: string; used: number; max: number | null }) {
  const unlimited = max === null;
  const pct = unlimited || max === 0 ? 0 : Math.min(100, Math.round((used / max) * 100));
  const tone = pct >= 100 ? 'bg-red-500' : pct >= 80 ? 'bg-amber-500' : 'bg-brand-500';
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between">
        <span className="text-sm font-medium text-surface-700 dark:text-surface-300">{label}</span>
        <span className="text-sm text-surface-500">{used}{unlimited ? '' : ` / ${max}`}{unlimited && <span className="ml-1 text-xs text-emerald-600 dark:text-emerald-400">Unlimited</span>}</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-surface-100 dark:bg-surface-800">
        <div className={`h-full rounded-full ${unlimited ? 'bg-emerald-400' : tone}`} style={{ width: unlimited ? '100%' : `${pct}%` }} />
      </div>
    </div>
  );
}
