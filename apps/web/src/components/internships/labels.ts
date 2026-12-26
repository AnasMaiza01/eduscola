import type { BadgeTone } from '../ui/Badge';
import type { StageAction, StagePeriod, StageStatus, StageType } from '../../api';
import { msg, translate } from '../../i18n/runtime';
import type { TranslationKey } from '../../i18n';

/**
 * Everything the internship screens show that is not data. The API sends stable codes (a
 * status, an action, a period) and English error text; each is turned into words here through
 * an explicit table. An unknown code or message is shown as is rather than hidden.
 */

type T = (key: TranslationKey, params?: Record<string, string | number>) => string;

export const STATUS_LABEL: Record<StageStatus, TranslationKey> = {
  draft: msg('stage::Draft'),
  submitted: msg('stage::Submitted'),
  returned: msg('stage::To correct'),
  validated: msg('stage::Validated'),
  completed: msg('stage::Completed'),
  rejected: msg('stage::Rejected'),
  cancelled: msg('stage::Cancelled'),
};

export const STATUS_TONE: Record<StageStatus, BadgeTone> = {
  draft: 'neutral',
  submitted: 'warning',
  returned: 'warning',
  validated: 'info',
  completed: 'success',
  rejected: 'danger',
  cancelled: 'neutral',
};

export const statusText = (t: T, s: StageStatus | string): string =>
  STATUS_LABEL[s as StageStatus] ? t(STATUS_LABEL[s as StageStatus]) : s;

export const ACTION_LABEL: Record<StageAction, TranslationKey> = {
  submit: msg('stage::Send my request'),
  withdraw: msg('stage::Withdraw'),
  validate: msg('stage::Validate'),
  return: msg('stage::Send back for correction'),
  reject: msg('stage::Reject'),
  cancel: msg('stage::Cancel the internship'),
  complete: msg('stage::Close the internship file'),
  reopen: msg('stage::Reopen'),
};

/** History lines: what happened, by code (status moves reuse the action words). */
export const LOG_LABEL: Record<string, TranslationKey> = {
  create: msg('stage::Request created'),
  submit: msg('stage::Request sent'),
  withdraw: msg('stage::Withdrawn by the student'),
  validate: msg('stage::Validated by the office'),
  return: msg('stage::Sent back for correction'),
  reject: msg('stage::Rejected by the office'),
  cancel: msg('stage::Cancelled by the office'),
  complete: msg('stage::Internship file closed'),
  reopen: msg('stage::Reopened'),
  defence: msg('stage::Defence or grade updated'),
  company_link: msg('stage::Link sent to the company supervisor'),
  company_confirmed: msg('stage::Confirmed by the company supervisor'),
  company_evaluated: msg('stage::Evaluated by the company supervisor'),
};

export const PERIOD_LABEL: Record<StagePeriod, TranslationKey> = {
  summer: msg('stage::Summer'),
  s1: msg('stage::Semester 1'),
  s2: msg('stage::Semester 2'),
  year: msg('stage::Full year'),
};

/** "1st year", "2nd year", "3rd year" … */
export function yearText(t: T, year: number): string {
  if (year === 1) return t('stage::1st year');
  if (year === 2) return t('stage::2nd year');
  if (year === 3) return t('stage::3rd year');
  return t('stage::Year {n}', { n: year });
}

/** "1 month", "4–6 months", "At least 1 month" — null when the type sets no duration. */
export function durationText(t: T, ty: Pick<StageType, 'minMonths' | 'maxMonths'>): string | null {
  const min = ty.minMonths ?? null;
  const max = ty.maxMonths ?? null;
  if (min != null && max != null) return min === max ? t('stage::{n} month(s)', { n: min }) : t('stage::{min} to {max} months', { min, max });
  if (min != null && min > 0) return t('stage::At least {n} month(s)', { n: min });
  if (max != null && max > 0) return t('stage::At most {n} month(s)', { n: max });
  return null;
}

/** "Ingénieur", "ingenieur" → "ingenieur" (mirrors plugins/internships/src/services/path.ts). */
export const normalizeCycle = (s: string | null | undefined): string =>
  String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();

// --- the duration rule (mirrors stagePeriodIssue in contracts/internship.ts) -------

function addMonths(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate();
  dt.setUTCDate(Math.min(d, last));
  return dt.toISOString().slice(0, 10);
}
function addDays(iso: string, n: number): string {
  const dt = new Date(`${iso}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}
export function periodIssue(t: T, start: string, end: string, ty: Pick<StageType, 'minMonths' | 'maxMonths'>): string | null {
  if (!start || !end) return null;
  if (end < start) return t('stage::The end date is before the start date.');
  if (ty.minMonths && end < addDays(addMonths(start, ty.minMonths), -1)) return t('stage::This internship lasts at least {n} month(s).', { n: ty.minMonths });
  if (ty.maxMonths && end > addMonths(start, ty.maxMonths)) return t('stage::This internship lasts at most {n} month(s).', { n: ty.maxMonths });
  return null;
}

// --- server messages → words ----------------------------------------------------------

const MISSING: Array<[RegExp, TranslationKey]> = [
  [/the internship agreement/, msg('stage::the internship agreement')],
  [/the company supervisor/, msg('stage::the company supervisor')],
  [/the academic supervisor/, msg('stage::the academic supervisor')],
  [/the final grade/, msg('stage::the final grade')],
];

/**
 * The API's English error → the interface language, for the messages this module produces.
 * Anything else (a network failure already translated, an unexpected message) is shown as is.
 */
export function explainStageError(message: string): string {
  const m = String(message ?? '');
  const opens = /opens in year (\d+)/.exec(m);
  if (opens) return translate('stage::This internship opens in year {n} of your studies.', { n: Number(opens[1]) });
  if (/belongs to the .* cycle/.test(m)) return translate('stage::This internship belongs to another cycle.');
  if (/already have an internship of this type/.test(m)) return translate('stage::You already have an internship of this type.');
  if (/can no longer be edited/.test(m)) return translate('stage::This internship can no longer be changed.');
  if (/at least (\d+) month/.test(m)) return translate('stage::This internship lasts at least {n} month(s).', { n: Number(/at least (\d+)/.exec(m)![1]) });
  if (/at most (\d+) month/.test(m)) return translate('stage::This internship lasts at most {n} month(s).', { n: Number(/at most (\d+)/.exec(m)![1]) });
  if (/^missing: /.test(m)) {
    const parts = MISSING.filter(([re]) => re.test(m)).map(([, k]) => translate(k));
    if (parts.length) return translate('stage::Still missing: {list}.', { list: parts.join(', ') });
  }
  const tooBig = /file is larger than (\d+) MB/.exec(m);
  if (tooBig) return translate('stage::The file is larger than {n} MB.', { n: Number(tooBig[1]) });
  if (/a reason is required/.test(m)) return translate('stage::Give the reason.');
  if (/is not possible on a /.test(m)) return translate('stage::This action is no longer possible: the internship’s status has changed. Refresh the page.');
  if (/internship type is not open/.test(m)) return translate('stage::This internship type is not open to requests.');
  if (/minimum duration is longer/.test(m)) return translate('stage::The minimum duration is longer than the maximum.');
  if (/end date is before the start date/.test(m)) return translate('stage::The end date is before the start date.');
  if (/company link is sent once/.test(m)) return translate('stage::The link is sent once the internship is validated.');
  if (/must be validated before it is graded/.test(m)) return translate('stage::The grade is entered once the internship is validated.');
  if (/has no defence/.test(m)) return translate('stage::This internship has no defence.');
  if (/too many uploads/.test(m)) return translate('stage::Too many uploads in a row. Try again in a minute.');
  if (/refused by the antivirus/.test(m)) return translate('stage::This file was refused by the antivirus.');
  if (/antivirus could not check/.test(m)) return translate('stage::The file could not be checked. Try again later.');
  if (/the file could not be read/.test(m)) return translate('stage::The file cannot be read. Choose another one.');
  if (/the file name ends in/.test(m)) return translate('stage::The file’s extension does not match its content. Rename it or choose the right file.');
  if (/only the academic supervisor or/.test(m)) return translate('stage::Only the academic supervisor or the internship office can comment on the journal.');
  if (/only (the|a) student or the internship office/.test(m)) return translate('stage::You are not allowed to change this internship.');
  if (/only the internship office may/.test(m)) return translate('stage::Only the internship office can do this.');
  if (/only the student/.test(m)) return translate('stage::Only the student can do this.');
  if (/^internship not found$/.test(m)) return translate('stage::This internship was not found.');
  if (/^no \w+ has been uploaded$|^unknown file$/.test(m)) return translate('stage::No file has been uploaded yet.');
  if (/code must be 2/.test(m)) return translate('stage::The code is 2 to 40 characters: lowercase letters, digits or dashes.');
  if (/defence date is invalid/.test(m)) return translate('stage::The defence date is not valid.');
  if (/choose another company to merge/.test(m)) return translate('stage::Choose another company to merge into.');
  if (/company name is invalid/.test(m)) return translate('stage::The company name is not valid.');
  if (/no student record in this academic year/.test(m)) return translate('stage::You are not enrolled in this academic year. Choose another year in the academic year list, or contact the administration.');
  if (/internships module is not enabled/.test(m)) return translate('stage::The internships module is not enabled for your school.');
  if (/unsupported file type — allowed: PDF$/.test(m)) return translate('stage::Send a PDF.');
  if (/unsupported file type — allowed: PDF, DOCX$/.test(m)) return translate('stage::Send a PDF or a Word document.');
  if (/final documents are handed in once/.test(m)) return translate('stage::The final documents are handed in while the internship is under way.');
  if (/unsupported file type/.test(m)) return translate('stage::Send a PDF, a Word document or a photo (JPG, PNG).');
  if (/this week already has an entry/.test(m)) return translate('stage::This week already has an entry.');
  if (/journal opens once/.test(m)) return translate('stage::The journal opens once the internship is validated.');
  if (/already used by internships/.test(m)) return translate('stage::This type is used by internships: deactivate it instead.');
  if (/type with this code already exists/.test(m)) return translate('stage::A type with this code already exists.');
  if (/company with this name already exists/.test(m)) return translate('stage::Another company already has this name: merge the two instead.');
  if (/named by internships/.test(m)) return translate('stage::Internships name this company: merge it into another one instead.');
  if (/names the company exactly/.test(m)) return translate('stage::This internship uses the company’s own name: rename the company or correct the internship instead.');
  if (/company not found/.test(m)) return translate('stage::This company no longer exists.');
  if (/e-mail is invalid/.test(m)) return translate('stage::The e-mail address is not valid.');
  if (/phone is invalid/.test(m)) return translate('stage::The phone number is not valid.');
  if (/not a teacher of this school/.test(m)) return translate('stage::Choose the academic supervisor from the list.');
  if (/invalid or expired link/.test(m)) return translate('This link is not valid or has expired.');
  if (/evaluation has already been sent/.test(m)) return translate('stage::The evaluation has already been sent.');
  return m;
}

export function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      resolve(result.includes(',') ? result.split(',')[1] : result);
    };
    reader.onerror = () => reject(new Error(translate('Failed to read file')));
    reader.readAsDataURL(file);
  });
}
