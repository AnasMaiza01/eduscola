import type { JournalDayStatus } from '@eduscola/contracts';

/**
 * Progress of a PFE dossier and the journal calendar — pure (no I/O), unit-tested
 * in progress.test.ts. The plugin feeds it rows; nothing here reads a clock
 * except through the `today` argument, so a test pins every date.
 *
 *   progress = tasks rate × tasks weight + journal rate × journal weight
 *
 * - tasks rate: weight of the tasks the company supervisor VALIDATED ÷ weight of
 *   every task of the specifications (0 when none is planned yet — nothing done);
 * - journal rate: working days of the period that have an entry ÷ working days of
 *   the WHOLE period, so it grows as the stage advances instead of being 100 %
 *   on day one.
 */

const DAY_MS = 86_400_000;
const parse = (s: string): number => Date.parse(`${s.slice(0, 10)}T00:00:00Z`);
const iso = (t: number): string => new Date(t).toISOString().slice(0, 10);
export const round2 = (n: number): number => Math.round(n * 100) / 100;

/** ISO weekday: 1 = Monday … 7 = Sunday. */
export function isoWeekday(date: string): number {
  const d = new Date(parse(date)).getUTCDay();
  return d === 0 ? 7 : d;
}

/** Every working day in [start, end], both inclusive. Capped at ~3 years so a typo cannot loop for ever. */
export function workingDaysBetween(start: string, end: string, workingDays: readonly number[]): string[] {
  const out: string[] = [];
  const from = parse(start);
  const to = parse(end);
  if (Number.isNaN(from) || Number.isNaN(to) || to < from) return out;
  const set = new Set(workingDays);
  for (let t = from, n = 0; t <= to && n < 1100; t += DAY_MS, n++) {
    const day = iso(t);
    if (set.has(isoWeekday(day))) out.push(day);
  }
  return out;
}

export const isWorkingDay = (date: string, workingDays: readonly number[]): boolean => workingDays.includes(isoWeekday(date));

/** The last working day strictly before `today` (what the daily reminder is about), or null within ~2 weeks. */
export function previousWorkingDay(today: string, workingDays: readonly number[]): string | null {
  for (let t = parse(today) - DAY_MS, n = 0; n < 14; t -= DAY_MS, n++) {
    const day = iso(t);
    if (isWorkingDay(day, workingDays)) return day;
  }
  return null;
}

export interface ProgressTask { id: string; weight: number; validatedOn: string | null }
export interface ProgressInput {
  tasks: ProgressTask[];
  /** Dates of the journal entries that count (one per day). */
  entryDates: string[];
  start: string;
  end: string;
  today: string;
  weights: { tasksPct: number; journalPct: number };
  workingDays: readonly number[];
}
export interface ProgressResult {
  pct: number;
  tasksPct: number;
  journalPct: number;
  totalWeight: number;
  reachedWeight: number;
  filledDays: number;
  expectedDays: number;
  series: Array<{ date: string; pct: number }>;
  calendar: Array<{ date: string; status: JournalDayStatus }>;
}

export function computeProgress(input: ProgressInput): ProgressResult {
  const days = workingDaysBetween(input.start, input.end, input.workingDays);
  const daySet = new Set(days);
  const filled = new Set(input.entryDates.map((d) => d.slice(0, 10)).filter((d) => daySet.has(d)));
  const total = input.tasks.reduce((s, t) => s + Math.max(0, t.weight), 0);
  const reached = input.tasks.filter((t) => t.validatedOn).reduce((s, t) => s + Math.max(0, t.weight), 0);

  const rate = (doneWeight: number, filledDays: number) => {
    const tasksPct = total > 0 ? (100 * doneWeight) / total : 0;
    const journalPct = days.length > 0 ? (100 * filledDays) / days.length : 0;
    return {
      tasksPct: round2(tasksPct),
      journalPct: round2(journalPct),
      pct: round2((tasksPct * input.weights.tasksPct + journalPct * input.weights.journalPct) / 100),
    };
  };

  // History: one point per date on which something started to count.
  const changes = new Set<string>([...filled, ...input.tasks.map((t) => t.validatedOn?.slice(0, 10)).filter((d): d is string => !!d)]);
  const series = [...changes].sort().map((date) => {
    const w = input.tasks.filter((t) => t.validatedOn && t.validatedOn.slice(0, 10) <= date).reduce((s, t) => s + Math.max(0, t.weight), 0);
    const f = [...filled].filter((d) => d <= date).length;
    return { date, pct: rate(w, f).pct };
  });

  const calendar = days.map((date) => ({
    date,
    status: (filled.has(date) ? 'filled' : date < input.today ? 'missing' : 'upcoming') as JournalDayStatus,
  }));
  const now = rate(reached, filled.size);
  return { ...now, totalWeight: total, reachedWeight: reached, filledDays: filled.size, expectedDays: days.length, series, calendar };
}

/**
 * For each milestone: the first day a journal entry mentions it (`reportedOn`) and
 * the first day a journal entry the teacher VALIDATED (`status = 'approved'`)
 * covers it (`coveredOn`) — the latter is what the cahier des charges' formula
 * (`milestones_by_journal`) counts as reached. Entries without a date (old
 * weekly logbook rows) are ignored.
 */
export function milestoneCoverage(
  entries: ReadonlyArray<{ date: string | null; status: string; milestoneIds: readonly string[] | null }>,
): { reportedOn: Map<string, string>; coveredOn: Map<string, string> } {
  const reportedOn = new Map<string, string>();
  const coveredOn = new Map<string, string>();
  const dated = entries.filter((e): e is { date: string; status: string; milestoneIds: readonly string[] | null } => !!e.date);
  for (const e of [...dated].sort((a, b) => a.date.localeCompare(b.date))) {
    for (const id of (e.milestoneIds ?? []).map(String)) {
      if (!reportedOn.has(id)) reportedOn.set(id, e.date.slice(0, 10));
      if (e.status === 'approved' && !coveredOn.has(id)) coveredOn.set(id, e.date.slice(0, 10));
    }
  }
  return { reportedOn, coveredOn };
}

/**
 * May the student still change this journal entry? Within `windowHours` of
 * writing it, or while an Admin's unlock runs. An entry sent back for revision
 * stays editable: the supervisor asked for the change.
 */
export function journalEntryEditable(e: {
  createdAt: string | Date;
  now: Date;
  windowHours: number;
  unlockedUntil: string | Date | null;
  status: string;
}): boolean {
  if (e.status === 'approved') return false;
  if (e.status === 'needs_revision') return true;
  if (e.unlockedUntil && new Date(e.unlockedUntil).getTime() > e.now.getTime()) return true;
  return e.now.getTime() - new Date(e.createdAt).getTime() <= e.windowHours * 3_600_000;
}

/** First day the signed evaluation sheet is accepted: the last `windowDays` days of the stage (null = any time). */
export function evaluationSheetOpensOn(endDate: string, windowDays: number): string | null {
  if (!windowDays || windowDays <= 0) return null;
  return iso(parse(endDate) - (windowDays - 1) * DAY_MS);
}
export function evaluationSheetOpen(today: string, endDate: string, windowDays: number): boolean {
  const opens = evaluationSheetOpensOn(endDate, windowDays);
  return opens === null || today >= opens;
}
