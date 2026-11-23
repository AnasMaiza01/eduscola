import { ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import type {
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

/** Same list the gateway accepts (contracts/health-internship.ts); larger files are refused server-side at 3 MB. */
export const HEALTH_DOCUMENT_ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp,.heic,.doc,.docx,.odt';
export const HEALTH_DOCUMENT_MAX_BYTES = 3 * 1024 * 1024;
