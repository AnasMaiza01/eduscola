import type { MarksGridModule } from './marks-grid';

/**
 * The two relevés de notes (user request 2026-12-03): the MAIN session's and the RESIT session's, each
 * its own document, never a mix of both. Pure rules (no I/O) so a suite can pin every scenario.
 *
 *  - session principale: the main examination's marks and average only. The « Rattrapage » column,
 *    « Note finale » (the whole « S. de Rattrapage » block) and MOY_RATT are left EMPTY (and locked: nothing to type there).
 *  - session rattrapage, student ADMITTED (the jury's final decision): the resit's marks and the resit
 *    average (MOY_RATT) AND the main session's average (MOY_ANN) — the annual-average box has both cells
 *    (2026-12-03: a student with a resit average necessarily has a main one).
 *  - session rattrapage, student NOT admitted (failed it, or never sat it): the resit fields stay EMPTY and
 *    locked — no retake mark, no resit average — and MOY_ANN keeps the main session's average.
 */
export type ReleveSession = 'principale' | 'rattrapage';

/** Anything but an explicit `rattrapage` is the main session. */
export function parseReleveSession(value: unknown): ReleveSession {
  return value === 'rattrapage' ? 'rattrapage' : 'principale';
}

/** Placeholders (upper-cased) that print the resit session's own figures — the ones locked while empty. */
export const RESIT_PLACEHOLDERS: ReadonlySet<string> = new Set(['MOY_RATT', 'MOY_RATTRAPAGE', 'MOYENNE_RATTRAPAGE', 'RESITAVERAGE']);

export const isResitPlaceholder = (placeholder: string): boolean => RESIT_PLACEHOLDERS.has(placeholder.trim().toUpperCase());

/** Coefficient-weighted mean of one mark of each subject of the grid (no coefficient = 1); null with none. */
export function gridAverage(grid: MarksGridModule[], markOf: (subject: MarksGridModule['subjects'][number]) => string): number | null {
  let sum = 0;
  let den = 0;
  for (const subject of grid.flatMap((m) => m.subjects)) {
    const mark = markOf(subject);
    const value = mark !== '' ? Number(mark) : NaN;
    const weight = subject.coefficient !== '' ? Number(subject.coefficient) : 1;
    if (!Number.isFinite(value) || !(weight > 0)) continue;
    sum += value * weight;
    den += weight;
  }
  return den > 0 ? Math.round((sum / den) * 100) / 100 : null;
}

/**
 * The general average a relevé prints under its marks grid: the coefficient-weighted mean of the
 * subjects' final marks (« Note finale », else the session-principale average), a subject with no
 * coefficient weighing 1 — the PV's rule. The transcript snapshot's own figure is the mean of every raw
 * mark of a class (CC, exam and resit rows alike), which is not an average a school recognises once the
 * class holds several subjects. Null when the grid has no mark.
 */
export function gridOverallAverage(grid: MarksGridModule[]): number | null {
  return gridAverage(grid, (subject) => (subject.final !== '' ? subject.final : subject.average));
}

/** True when the student has a retake mark in the grid (they sat the resit). */
export function satResit(grid: MarksGridModule[]): boolean {
  return grid.some((m) => m.subjects.some((x) => x.rattrapage !== ''));
}

/**
 * The grid as the MAIN session saw it: the whole « S. de Rattrapage » block — « Rattrapage » AND « Note finale »
 * — is empty (feedback #729); the general average and the module averages read the « Moyenne » column.
 */
export function mainSessionGrid(grid: MarksGridModule[]): MarksGridModule[] {
  return grid.map((m) => ({
    ...m,
    subjects: m.subjects.map((x) => (x.rattrapage === '' && x.final === '' ? x : { ...x, rattrapage: '', final: '' })),
  }));
}

/**
 * « Modules non validés » (placeholder NB, feedback #729): how many modules of the grid — the school's
 * « Modules » are the programme's UE — average under 10 on the marks the relevé prints (the resit's
 * « Note finale » where there is one, else the « Moyenne »). A module with no mark is not counted; null
 * when the grid has no module with a mark, so the field is left for the office to type.
 */
export function modulesNotValidated(grid: MarksGridModule[]): number | null {
  const averages = grid
    .filter((m) => m.moduleName !== '')
    .map((m) => gridAverage([m], (subject) => (subject.final !== '' ? subject.final : subject.average)))
    .filter((v): v is number => v !== null);
  return averages.length ? averages.filter((v) => v < 10).length : null;
}

export interface ReleveView {
  /** The marks grid to print for this session. */
  grid: MarksGridModule[];
  /** MOY_ANN: '' = printed empty on purpose, null = unknown. */
  main: unknown;
  /** MOY_RATT: '' = printed empty on purpose, null = unknown. */
  resit: number | '' | null;
  /** The resit fields are empty by rule: the form shows them read-only and a typed value is refused. */
  resitLocked: boolean;
}

/**
 * What one session's relevé prints. `finalDecision` is asked only for the resit relevé of a student who sat
 * the resit (the jury's final decision, resit included).
 */
export async function releveForSession(
  grid: MarksGridModule[],
  session: ReleveSession,
  snapshotAverage: unknown,
  finalDecision: () => Promise<string | null>,
): Promise<ReleveView> {
  // Nothing known about the marks: the snapshot's figure, nothing to lock.
  if (gridOverallAverage(grid) === null) return { grid, main: snapshotAverage ?? null, resit: null, resitLocked: false };
  const mainGrid = mainSessionGrid(grid);
  const mainView: ReleveView = { grid: mainGrid, main: gridOverallAverage(mainGrid), resit: '', resitLocked: true };
  if (session === 'principale' || !satResit(grid)) return mainView;
  if ((await finalDecision()) !== 'admis') return mainView;
  return { grid, main: mainView.main, resit: gridOverallAverage(grid), resitLocked: false };
}
