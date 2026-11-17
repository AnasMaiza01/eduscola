// Hand-mirror of checkPeriod() in plugins/internships/src/services/pfe-rules.ts (the SPA does not import contracts).
// UX only: the server remains the gate.
const parse = (s: string): Date => new Date(`${s}T00:00:00Z`);
const iso = (d: Date): string => d.toISOString().slice(0, 10);

function addMonths(start: string, months: number): string {
  const d = parse(start);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return iso(new Date(Date.UTC(y, m, Math.min(d.getUTCDate(), lastDay))));
}
const minusOneDay = (s: string): string => iso(new Date(parse(s).getTime() - 86_400_000));

export function checkPeriod(start: string, end: string, bounds: { min: number; max: number }): 'too_short' | 'too_long' | null {
  if (!start || !end || end < start) return null; // an inverted range has its own message
  if (end < minusOneDay(addMonths(start, bounds.min))) return 'too_short';
  if (end > minusOneDay(addMonths(start, bounds.max))) return 'too_long';
  return null;
}
