import { ReactNode } from 'react';
import { Loader2, Minus, Plus } from 'lucide-react';
import type {
  HealthDepartment,
  HealthHospital,
  HealthPlacement,
  HealthClearanceDocumentKind,
  HealthClearanceMissing,
  HealthClearanceStatus,
  HealthFollowUpKind,
  HealthPlacementAlert,
  HealthPlacementStatus,
} from '../../api';
import { msg, useI18n, type TranslationKey } from '../../i18n';
import { translate } from '../../i18n/runtime';
import { useAuth } from '../../auth';

/** Labels of stored enum values: looked up, never passed to t() as free text. */
export const PLACEMENT_STATUS_LABEL: Record<HealthPlacementStatus, TranslationKey> = {
  pending: msg('Awaiting decision'),
  accepted: msg('Accepted'),
  refused: msg('Refused'),
  cancelled: msg('Placement cancelled'),
  completed: msg('Completed'),
};
export const CLEARANCE_STATUS_LABEL: Record<HealthClearanceStatus, TranslationKey> = {
  draft: msg('Not sent yet'),
  submitted: msg('Awaiting verification'),
  verified: msg('Verified'),
  rejected: msg('Sent back'),
};
export const CLEARANCE_DOCUMENT_LABEL: Record<HealthClearanceDocumentKind, TranslationKey> = {
  rc_insurance: msg('Civil liability insurance certificate'),
  vaccination: msg('Vaccination record'),
  medical_fitness: msg('Medical fitness certificate'),
};
export const CLEARANCE_MISSING_LABEL: Record<HealthClearanceMissing, TranslationKey> = {
  rc_policy_number: msg('Insurance policy number missing'),
  rc_expiry: msg('Insurance expiry date missing'),
  rc_expired: msg('The insurance has expired'),
  rc_insurance: msg('Insurance certificate missing'),
  vaccination: msg('Vaccination record missing'),
  medical_fitness: msg('Medical fitness certificate missing'),
};
export const PLACEMENT_ALERT_LABEL: Record<HealthPlacementAlert, TranslationKey> = {
  dates_missing: msg('Placement dates not set'),
  no_follow_up: msg('No follow-up entry yet'),
  evaluation_missing: msg('Placement ended without an evaluation'),
  insurance_expires_before_end: msg('Insurance expires before the end of the placement'),
};
export const FOLLOW_UP_KIND_LABEL: Record<HealthFollowUpKind, TranslationKey> = {
  visit: msg('Visit'),
  call: msg('Call'),
  incident: msg('Incident'),
  remark: msg('Remark'),
};

const TONES = {
  active: 'bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300',
  good: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300',
  wait: 'bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300',
  bad: 'bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300',
  idle: 'bg-surface-100 text-surface-600 dark:bg-surface-800 dark:text-surface-300',
} as const;

export function Pill({ tone, children }: { tone: keyof typeof TONES; children: ReactNode }) {
  return <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${TONES[tone]}`}>{children}</span>;
}

export function PlacementStatusPill({ status }: { status: HealthPlacementStatus }) {
  const { t } = useI18n();
  const tone = status === 'accepted' || status === 'completed' ? 'good' : status === 'pending' ? 'wait' : status === 'refused' ? 'bad' : 'idle';
  return <Pill tone={tone}>{t(PLACEMENT_STATUS_LABEL[status])}</Pill>;
}

export function ClearanceStatusPill({ status }: { status: HealthClearanceStatus }) {
  const { t } = useI18n();
  const tone = status === 'verified' ? 'good' : status === 'submitted' ? 'wait' : status === 'rejected' ? 'bad' : 'idle';
  return <Pill tone={tone}>{t(CLEARANCE_STATUS_LABEL[status])}</Pill>;
}

export function ErrorNote({ children }: { children: ReactNode }) {
  return <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{children}</p>;
}

export function LoadingCard() {
  const { t } = useI18n();
  return <div className="card flex items-center justify-center gap-2 py-12 text-surface-500"><Loader2 size={18} className="animate-spin" /> {t('Loading…')}</div>;
}

export function EmptyCard({ children }: { children: ReactNode }) {
  return <div className="card py-10 text-center text-sm text-surface-500">{children}</div>;
}

export function useIsHealthStaff(): boolean {
  const { user } = useAuth();
  return user?.role === 'Admin' || user?.role === 'Manager';
}

export function readFileInput(file: File): Promise<{ filename: string; dataBase64: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      resolve({ filename: file.name, dataBase64: result.includes(',') ? result.split(',')[1] : result });
    };
    reader.onerror = () => reject(new Error(translate(msg('Failed to read file'))));
    reader.readAsDataURL(file);
  });
}

/** Label of a clearance the server reports as missing (its wording is French and fixed). */
export function clearanceLabel(item: string): TranslationKey {
  if (item.includes('Convention Hospitalière')) return msg('Hospital framework convention missing');
  if (item.includes('Accord Chef de Service')) return msg('Head of department approval pending');
  if (item.includes('Quota DRS')) return msg('DRS regional quota missing or exceeded');
  return msg('Department quota reached');
}

/** The refusals staff meet while setting places, uploading or assigning, in the user's language. */
export function healthErrorText(error: unknown): string {
  const message = (error as Error).message;
  const unset = /^DRS regional quota for (.+) must be configured/.exec(message);
  if (unset) return translate(msg('Set the DRS regional cap of {region} first (section “1. Regional caps” above).'), { region: unset[1] });
  const over = /^department quotas exceed the DRS regional quota for (.+) \((\d+)\/(\d+)\)/.exec(message);
  if (over) {
    return translate(msg('This exceeds the DRS regional cap of {region}: {used} places assigned out of {cap}.'), { region: over[1], used: over[2], cap: over[3] });
  }
  const gates = /^application is invalid: (.+)$/.exec(message);
  if (gates) return gates[1].split('; ').map((item) => translate(clearanceLabel(item))).join(' · ');
  if (message.includes('active application already exists')) return translate(msg('This student already holds a place or has an application in progress.'));
  if (message.includes('department quota is reached')) return translate(msg('Department quota reached'));
  if (message.includes('students already hold a place')) return translate(msg('The number of places cannot go below the students who already hold one.'));
  if (message.includes('confirmation was already used')) return translate(msg('This confirmation was already used for a different selection. Start again.'));
  if (message.includes('quota is locked')) return translate(msg('The number of places is locked. Unlock it first.'));
  if (message.includes('larger than 10MB')) return translate(msg('This file is larger than 10 MB.'));
  if (message.includes('type is not supported')) return translate(msg('This file type is not accepted.'));
  return message;
}

/** Number of places: − / + around a field that can still be typed in. The caller saves. */
export function PlacesInput({ value, onChange, label, disabled }: { value: string; onChange: (value: string) => void; label: string; disabled?: boolean }) {
  const { t } = useI18n();
  const current = /^\d+$/.test(value) ? Number(value) : 0;
  const button = 'grid w-10 place-items-center text-surface-600 hover:bg-surface-100 disabled:cursor-not-allowed disabled:opacity-40 dark:text-surface-300 dark:hover:bg-surface-800';
  return (
    <span className="inline-flex h-10 overflow-hidden rounded-lg border border-surface-300 bg-white focus-within:ring-2 focus-within:ring-brand-500 dark:border-surface-700 dark:bg-surface-900">
      <button type="button" className={button} disabled={disabled || current <= 0} onClick={() => onChange(String(current - 1))} aria-label={`${t('One place fewer')}: ${label}`}>
        <Minus size={15} />
      </button>
      <input
        className="w-16 border-x border-surface-300 bg-transparent text-center text-base font-semibold tabular-nums outline-none dark:border-surface-700"
        type="text"
        inputMode="numeric"
        value={value}
        disabled={disabled}
        onFocus={(event) => event.target.select()}
        onChange={(event) => onChange(event.target.value.replace(/\D/g, '').slice(0, 6))}
        aria-label={label}
      />
      <button type="button" className={button} disabled={disabled} onClick={() => onChange(String(current + 1))} aria-label={`${t('One place more')}: ${label}`}>
        <Plus size={15} />
      </button>
    </span>
  );
}

/** Same list the gateway accepts (contracts/health-internship.ts); larger files are refused server-side at 3 MB. */
export const HEALTH_DOCUMENT_ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp,.heic,.doc,.docx,.odt';
export const HEALTH_DOCUMENT_MAX_BYTES = 3 * 1024 * 1024;

/** Conventions and authorizations are often long scans (feedback #49); same ceiling as HEALTH_APPROVAL_DOCUMENT_MAX_BYTES. */
export const HEALTH_APPROVAL_ACCEPT = '.pdf,.doc,.docx,.odt,.rtf,.txt,.csv,.xls,.xlsx,.ods,.ppt,.pptx,.odp,.jpg,.jpeg,.png,.gif,.webp,.tif,.tiff,.bmp,.heic,.heif';
const HEALTH_APPROVAL_MAX_BYTES = 10 * 1024 * 1024;

/** Reads an approval document, refusing at once what the server would refuse after a long upload. */
export async function approvalDocumentInput(file: File): Promise<{ filename: string; dataBase64: string }> {
  const extension = `.${file.name.split('.').pop()?.toLowerCase() ?? ''}`;
  if (!HEALTH_APPROVAL_ACCEPT.split(',').includes(extension)) throw new Error(translate(msg('This file type is not accepted.')));
  if (file.size > HEALTH_APPROVAL_MAX_BYTES) throw new Error(translate(msg('This file is larger than 10 MB.')));
  if (file.size === 0) throw new Error(translate(msg('This file is empty.')));
  return readFileInput(file);
}

/** Local calendar day, the unit placement dates are stored in. */
export function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/** Why a department cannot take a student now. Empty = bookable. */
export type DepartmentBlock = 'convention' | 'authorization' | 'regional_unset' | 'regional' | 'full';
export const DEPARTMENT_BLOCK_LABEL: Record<DepartmentBlock, TranslationKey> = {
  convention: msg('Missing convention'),
  authorization: msg('Missing authorization'),
  regional_unset: msg('Regional cap not set'),
  regional: msg('Regional limit reached'),
  full: msg('Full'),
};

/**
 * The server's own gates (`missingClearances`, the list a booking is refused with).
 * The fields are only read when a listing carries no gate list.
 */
export function departmentBlocks(hospital: HealthHospital, department: HealthDepartment): DepartmentBlock[] {
  const missing = department.missingClearances;
  if (!missing) {
    return [
      ...(hospital.conventionDocFilename ? [] : ['convention' as const]),
      ...(department.isChefApproved && department.authorizationDocFilename ? [] : ['authorization' as const]),
      ...(department.currentEnrolled < department.maxQuota ? [] : ['full' as const]),
    ];
  }
  const blocks: DepartmentBlock[] = [];
  for (const item of missing) {
    if (item.includes('Convention Hospitalière')) blocks.push('convention');
    else if (item.includes('Accord Chef de Service')) blocks.push('authorization');
    else if (item.includes('non configuré')) blocks.push('regional_unset');
    else if (item.includes('Quota DRS')) blocks.push('regional');
    else blocks.push('full');
  }
  return blocks;
}

/** Places a student can take now: free seats of a department with no blocking reason. */
export function bookablePlaces(hospital: HealthHospital, department: HealthDepartment): number {
  return departmentBlocks(hospital, department).length ? 0 : Math.max(0, department.maxQuota - department.currentEnrolled);
}

export function AvailabilityPills({ blocks }: { blocks: DepartmentBlock[] }) {
  const { t } = useI18n();
  if (!blocks.length) return <Pill tone="good">{t('Available')}</Pill>;
  return (
    <span className="inline-flex flex-wrap gap-1">
      {blocks.map((block) => <Pill key={block} tone={block === 'full' ? 'wait' : 'bad'}>{t(DEPARTMENT_BLOCK_LABEL[block])}</Pill>)}
    </span>
  );
}

/** Where a placement stands today. Derived from its status and dates; nothing is stored. */
export type PlacementPhase = 'pending' | 'scheduled' | 'in_progress' | 'to_close' | 'completed' | 'cancelled' | 'refused';
export const PLACEMENT_PHASE_LABEL: Record<PlacementPhase, TranslationKey> = {
  pending: msg('Awaiting decision'),
  scheduled: msg('Scheduled'),
  in_progress: msg('In progress'),
  to_close: msg('To close'),
  completed: msg('Completed'),
  cancelled: msg('Placement cancelled'),
  refused: msg('Refused'),
};
export function placementPhase(placement: HealthPlacement, today: string): PlacementPhase {
  if (placement.status !== 'accepted') return placement.status;
  if (placement.endDate && placement.endDate < today) return 'to_close';
  if (placement.startDate && placement.startDate <= today) return 'in_progress';
  return 'scheduled';
}
export function PlacementPhasePill({ phase }: { phase: PlacementPhase }) {
  const { t } = useI18n();
  const tone = phase === 'in_progress' ? 'active' : phase === 'scheduled' || phase === 'completed' ? 'good' : phase === 'pending' || phase === 'to_close' ? 'wait' : 'bad';
  return <Pill tone={tone}>{t(PLACEMENT_PHASE_LABEL[phase])}</Pill>;
}

/** Occupancy bar: decorative, the figures are always written next to it. */
export function OccupancyBar({ value, max, className = 'w-24' }: { value: number; max: number; className?: string }) {
  const ratio = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <span className={`inline-block h-1.5 overflow-hidden rounded-full bg-surface-200 align-middle dark:bg-surface-700 ${className}`} aria-hidden="true">
      <span className={`block h-full rounded-full ${ratio >= 100 ? 'bg-amber-500' : 'bg-brand-600'}`} style={{ width: `${ratio}%` }} />
    </span>
  );
}

/** A titled panel of the module: compact card with an icon heading and an optional action. */
export function Panel({ icon, title, action, children, className = '' }: { icon?: ReactNode; title: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-surface-200 bg-white p-4 dark:border-surface-800 dark:bg-surface-900 ${className}`}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-base font-semibold"><span className="text-brand-600" aria-hidden="true">{icon}</span>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function placementPeriod(placement: HealthPlacement, formatDate: (value: string) => string): string | null {
  if (placement.startDate && placement.endDate) return `${formatDate(placement.startDate)} – ${formatDate(placement.endDate)}`;
  if (placement.startDate) return formatDate(placement.startDate);
  return null;
}
