import { useMemo } from 'react';
import { Check, X, Loader2, Sparkles, Crown, Rocket } from 'lucide-react';
import { useSubscription } from '../subscription';
import { SubscriptionTier } from '../api';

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

export function SubscriptionPage() {
  const { subscription, usage, loading } = useSubscription();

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
          <button
            className="btn-primary"
            onClick={() => alert('Contact support to upgrade your subscription.')}
            disabled={subscription.tier === 'enterprise'}
          >
            {subscription.tier === 'enterprise' ? 'Top tier' : 'Upgrade'}
          </button>
          <p className="mt-1 text-xs text-surface-400">Contact support to change your plan.</p>
        </div>
      </div>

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
