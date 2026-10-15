import type { Seance } from '../../api';
import { longDate, shiftDays } from './constants';

/** ISO weekday (1 = Monday … 7 = Sunday) of a YYYY-MM-DD. */
function isoDow(date: string): number {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

/** First and last date in [start, end] (inclusive) falling on `dow`, or null when the period has none. */
export function dowBounds(start: string, end: string, dow: number): [string, string] | null {
  let first: string | null = null;
  for (let i = 0; i < 7; i++) {
    const d = shiftDays(start, i);
    if (d > end) return null;
    if (isoDow(d) === dow) { first = d; break; }
  }
  if (!first) return null;
  let last = first;
  for (let i = 0; i < 7; i++) {
    const d = shiftDays(end, -i);
    if (d < first) break;
    if (isoDow(d) === dow) { last = d; break; }
  }
  return [first, last];
}

/**
 * Whether a séance actually runs on some date of the period: its window must
 * contain at least one date of its weekday inside it.
 */
export function runsInPeriod(s: Seance, start: string, end: string): boolean {
  const b = dowBounds(start, end, s.dayOfWeek);
  if (!b) return false;
  return (!s.validFrom || s.validFrom <= b[1]) && (!s.validTo || s.validTo >= b[0]);
}

/**
 * Why a séance is drawn differently in the "semaine type" view (feedback #476,
 * #478): it does not run on every one of its weekdays in the period. Judged on
 * the séance's OWN weekday, not the raw period bounds — a séance valid until
 * Saturday 20/12 is not "partial" in a period ending Sunday 21/12, it has no
 * lesson on that Sunday. null = it covers the whole period.
 */
export function periodNote(s: Seance, start: string, end: string): string | null {
  const b = dowBounds(start, end, s.dayOfWeek);
  if (!b) return null;
  const from = s.validFrom;
  const to = s.validTo;
  if ((!from || from <= b[0]) && (!to || to >= b[1])) return null;
  if (from && to) return from === to ? `Séance unique : le ${longDate(from)}` : `Séance valable uniquement du ${longDate(from)} au ${longDate(to)}`;
  if (from) return `Séance valable uniquement à partir du ${longDate(from)}`;
  return `Séance valable uniquement jusqu'au ${longDate(to as string)}`;
}
