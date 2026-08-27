import type { SeanceConflictKind } from '../../api';

/**
 * Shared labels for the Planning surface.
 *
 * `DAY_LABELS` is indexed by `dayOfWeek - 1` — a séance's dayOfWeek is
 * 1 = Monday … 7 = Sunday, unlike the timetable module's 0-6 slots.
 */
export const DAY_LABELS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'] as const;

export const PARITY_LABELS: Record<'all' | 'even' | 'odd', string> = {
  all: 'Toutes les semaines',
  even: 'Semaines paires',
  odd: 'Semaines impaires',
};

/** Short form for the grid chips, where "Toutes les semaines" is the silent default. */
export const PARITY_BADGES: Record<'all' | 'even' | 'odd', string | null> = {
  all: null,
  even: 'Paires',
  odd: 'Impaires',
};

export const CONFLICT_LABELS: Record<SeanceConflictKind, string> = {
  professeur: 'Professeur déjà occupé',
  classe: 'Classe déjà en cours',
  salle: 'Salle déjà réservée',
};

/** Format a YYYY-MM-DD as "15/09". */
export function shortDate(date: string): string {
  const [, m, d] = date.split('-');
  return `${d}/${m}`;
}

/** Format a YYYY-MM-DD as "15/09/2026". */
export function longDate(date: string): string {
  const [y, m, d] = date.split('-');
  return `${d}/${m}/${y}`;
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
