import type { SeanceConflictKind } from '../../api';
import { formatDate, msg } from '../../i18n/runtime';
import type { TranslationKey } from '../../i18n/locales/keys';

/**
 * Shared labels for the Planning surface (keys — render them with `t()`).
 *
 * `DAY_LABELS` is indexed by `dayOfWeek - 1` — a séance's dayOfWeek is
 * 1 = Monday … 7 = Sunday, unlike the timetable module's 0-6 slots.
 */
export const DAY_LABELS: readonly TranslationKey[] = [msg('Monday'), msg('Tuesday'), msg('Wednesday'), msg('Thursday'), msg('Friday'), msg('Saturday'), msg('Sunday')];

export const PARITY_LABELS: Record<'all' | 'even' | 'odd', TranslationKey> = {
  all: msg('Every week'),
  even: msg('Even weeks'),
  odd: msg('Odd weeks'),
};

/** Short form for the grid chips, where "Toutes les semaines" is the silent default. */
export const PARITY_BADGES: Record<'all' | 'even' | 'odd', TranslationKey | null> = {
  all: null,
  even: msg('parity::Even'),
  odd: msg('parity::Odd'),
};

export const CONFLICT_LABELS: Record<SeanceConflictKind, TranslationKey> = {
  professeur: msg('Teacher already busy'),
  classe: msg('Class already in session'),
  salle: msg('Room already booked'),
};

/** An exam's session (feedback #506): the first sitting or the retake. Unknown → shown raw. */
export const EXAM_SESSION_LABELS: Record<string, TranslationKey> = {
  normal: msg('Main session'),
  retake: msg('Retake session'),
};

/** What is being sat: a devoir surveillé or an exam. */
export const EXAM_TYPE_LABELS: Record<string, TranslationKey> = {
  ds: msg('exam-type::DS'),
  exam: msg('exam-type::Exam'),
};

/** An exam's status. Unknown → shown raw. */
export const EXAM_STATUS_LABELS: Record<string, TranslationKey> = {
  scheduled: msg('Scheduled'),
  in_progress: msg('In progress'),
  completed: msg('Completed'),
  cancelled: msg('exam::Cancelled'),
};

/** Format a YYYY-MM-DD as "15/09" (in the interface language's order). */
export function shortDate(date: string): string {
  return formatDate(date, { day: '2-digit', month: '2-digit' });
}

/** Format a YYYY-MM-DD as "15/09/2026" (in the interface language's order). */
export function longDate(date: string): string {
  return formatDate(date, { day: '2-digit', month: '2-digit', year: 'numeric' });
}

/** Today as YYYY-MM-DD, in local time (the user's week, not UTC's). */
export function todayIso(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** `date` shifted by whole days, as YYYY-MM-DD. */
export function shiftDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}
