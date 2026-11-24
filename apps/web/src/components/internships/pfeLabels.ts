import type { PfeBlocker, PvJuryRole } from '../../api';
import { msg, type TranslationKey } from '../../i18n';
import type { useI18n } from '../../i18n';

type T = ReturnType<typeof useI18n>['t'];

/** The five PFE phases, as shown on the stepper. */
export const PFE_PHASE_LABEL: Record<1 | 2 | 3 | 4 | 5, TranslationKey> = {
  1: msg('Documents'),
  2: msg('PFE form'),
  3: msg('stages::Supervision'),
  4: msg('Follow-up'),
  5: msg('Defense'),
};

export const PV_ROLE_LABEL: Record<PvJuryRole, TranslationKey> = {
  president: msg('President'),
  rapporteur: msg('Rapporteur'),
  member: msg('Jury member'),
};

/** Why something is not open yet — codes from the API, words here. */
export function pfeBlockerText(t: T, code: PfeBlocker, thresholdPct: number): string {
  switch (code) {
    case 'progress_below_threshold': return t('progress reaches {pct} %', { pct: thresholdPct });
    case 'company_authorization': return t('the company has given its authorization');
    case 'documents_pending': return t('every document is validated');
    case 'letter_missing': return t('the assignment letter is issued');
    case 'pfe_form_incomplete': return t('the PFE form is complete');
    case 'supervisor_missing': return t('an academic supervisor is assigned');
    case 'pv_incomplete': return t('every jury member has graded');
    case 'not_in_progress': return t('the internship is in progress');
    case 'already_requested': return t('no follow-up defense was requested yet');
    default: return code;
  }
}
