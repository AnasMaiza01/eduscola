import {
  INTERNSHIP_DEFENSE_TRANSITIONS,
  INTERNSHIP_DOCUMENT_REVIEW_TRANSITIONS,
  INTERNSHIP_PV_TRANSITIONS,
  PvGradeMode,
  PvGridCriterion,
  InternshipDefenseStatus,
  InternshipDocumentReviewStatus,
  PfeBlockerCode,
  PvJuryRole,
  InternshipPvStatus,
  SUPERVISION_REQUEST_TRANSITIONS,
  SupervisionRequestStatus,
} from '@eduscola/contracts';

/**
 * The PFE workflow's hard business rules, pure (no I/O) so they are unit-tested
 * in isolation (pfe-rules.test.ts). The plugin calls these inside its
 * transactions; the gateway never re-implements them.
 */

// --- period ---------------------------------------------------------------------

const parseDate = (s: string): Date => new Date(`${s}T00:00:00Z`);
const iso = (d: Date): string => d.toISOString().slice(0, 10);

/** `start` + n calendar months, clamped to the last day of the target month (31 Jan + 1 = 28/29 Feb). */
export function addMonths(start: string, months: number): string {
  const d = parseDate(start);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return iso(new Date(Date.UTC(y, m, Math.min(d.getUTCDate(), lastDay))));
}
const minusOneDay = (s: string): string => iso(new Date(parseDate(s).getTime() - 86_400_000));

/**
 * A stage of N months starting on `start` ends on start + N months − 1 day
 * (1 Feb → 31 May is exactly 4 months, both days inclusive). The period is valid
 * when its length lies within [min, max] months.
 */
export function checkPeriod(start: string, end: string, bounds: { min: number; max: number }): 'period_order' | 'period_too_short' | 'period_too_long' | null {
  if (end < start) return 'period_order';
  if (end < minusOneDay(addMonths(start, bounds.min))) return 'period_too_short';
  if (end > minusOneDay(addMonths(start, bounds.max))) return 'period_too_long';
  return null;
}

/** The type's own bounds win; each side falls back to the tenant setting on its own. */
export function effectiveDuration(type: { minMonths: number | null; maxMonths: number | null }, fallback: { min: number; max: number }): { min: number; max: number } {
  return { min: type.minMonths ?? fallback.min, max: type.maxMonths ?? fallback.max };
}

export const PERIOD_MESSAGES: Record<NonNullable<ReturnType<typeof checkPeriod>>, (b: { min: number; max: number }) => string> = {
  period_order: () => 'endDate must be on or after startDate',
  period_too_short: (b) => `the internship period must last at least ${b.min} months`,
  period_too_long: (b) => `the internship period must last at most ${b.max} months`,
};

// --- quota -------------------------------------------------------------------------

export function effectiveQuota(override: number | null | undefined, tenantDefault: number): number {
  return override ?? tenantDefault;
}

/** May one more student be assigned to a teacher who already supervises `active`? */
export function quotaAllows(active: number, quota: number): boolean {
  return active < quota;
}

// --- sub-workflow graphs -----------------------------------------------------------

export const canReviewDocument = (from: InternshipDocumentReviewStatus, to: InternshipDocumentReviewStatus) =>
  INTERNSHIP_DOCUMENT_REVIEW_TRANSITIONS[from].includes(to);
export const canMoveSupervisionRequest = (from: SupervisionRequestStatus, to: SupervisionRequestStatus) =>
  SUPERVISION_REQUEST_TRANSITIONS[from].includes(to);
export const canMoveDefense = (from: InternshipDefenseStatus, to: InternshipDefenseStatus) =>
  INTERNSHIP_DEFENSE_TRANSITIONS[from].includes(to);
export const canMovePv = (from: InternshipPvStatus, to: InternshipPvStatus) => INTERNSHIP_PV_TRANSITIONS[from].includes(to);

// --- documents -------------------------------------------------------------------

export interface ReviewableDoc { kind: string; reviewStatus: InternshipDocumentReviewStatus }

/**
 * Per required kind, from the CURRENT versions only (the plugin leaves out every
 * superseded version): validated if one is validated, else pending if one waits,
 * else rejected / missing. Replacing a validated document therefore un-validates
 * its kind until the new version is reviewed.
 */
export function documentReviewState(required: string[], docs: ReviewableDoc[]) {
  const validated: string[] = [];
  const pending: string[] = [];
  const rejected: string[] = [];
  const missing: string[] = [];
  for (const kind of required) {
    const mine = docs.filter((d) => d.kind === kind);
    if (mine.some((d) => d.reviewStatus === 'validated')) validated.push(kind);
    else if (mine.some((d) => d.reviewStatus === 'pending')) pending.push(kind);
    else if (mine.length) rejected.push(kind);
    else missing.push(kind);
  }
  return { validated, pending, rejected, missing, allValidated: required.length > 0 && validated.length === required.length };
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

// --- gates ----------------------------------------------------------------------------

/**
 * The optional mid-term defense: progress AT LEAST the threshold and, when the
 * school requires it, the company's authorization.
 */
export function midTermGate(progressPct: number | null, thresholdPct: number, companyAuthorized: boolean, authorizationRequired = true): PfeBlockerCode[] {
  const missing: PfeBlockerCode[] = [];
  // The threshold is a MINIMUM (feedback #650: « 60 % minimum »): exactly at it, the defense opens.
  if (progressPct === null || progressPct < thresholdPct) missing.push('progress_below_threshold');
  if (authorizationRequired && !companyAuthorized) missing.push('company_authorization');
  return missing;
}

/** The final report cannot be filed before the company has authorized it (when the school requires it). */
export function finalReportAllowed(companyAuthorized: boolean, authorizationRequired = true): boolean {
  return !authorizationRequired || companyAuthorized;
}

// --- assignment letter ---------------------------------------------------------------

/**
 * What the assignment letter needs now: `issue` the first one, `regenerate` a
 * new version (a validated document was replaced since), or nothing. Only ever
 * once every required document's CURRENT version is validated.
 */
export function letterAction(f: {
  enabled: boolean;
  status: string;
  requiredCount: number;
  allValidated: boolean;
  hasLetter: boolean;
  needsRegeneration: boolean;
}): 'issue' | 'regenerate' | 'none' {
  if (!f.enabled || f.requiredCount === 0 || !f.allValidated) return 'none';
  if (['draft', 'rejected', 'cancelled'].includes(f.status)) return 'none';
  if (!f.hasLetter) return 'issue';
  return f.needsRegeneration ? 'regenerate' : 'none';
}

// --- jury PV ----------------------------------------------------------------------------

export interface PvRow { teacherId: string; role: PvJuryRole; grade: number | null; submitted?: boolean }

/** A jury member edits ONLY their own row, never after handing it in, and nobody edits anything once the PV is locked. */
export function pvRowEditable(status: InternshipPvStatus, rows: PvRow[], actorTeacherId: string | null): boolean {
  if (status === 'locked' || !actorTeacherId) return false;
  const mine = rows.find((r) => r.teacherId === actorTeacherId);
  return !!mine && !mine.submitted;
}

export function pvMissingRoles(rows: PvRow[], required: PvJuryRole[]): PvJuryRole[] {
  return required.filter((role) => !rows.some((r) => r.role === role));
}

/** Every member has SUBMITTED a grade (a draft does not count). */
export function pvAllGraded(rows: PvRow[]): boolean {
  return rows.length > 0 && rows.every((r) => r.grade !== null && r.submitted !== false);
}

/**
 * A member's grade from the grid: each criterion normalised to its max, weighted,
 * brought back to 20. The technical grade is the technical criterion on 20.
 * Throws on a missing / unknown / out-of-range score so a half-filled line is never saved.
 */
export function pvRowGrade(grid: PvGridCriterion[], scores: Record<string, number>): { grade: number; technicalGrade: number } {
  const known = new Set(grid.map((c) => c.code));
  for (const k of Object.keys(scores)) if (!known.has(k)) throw new Error(`unknown grid criterion: ${k}`);
  let sum = 0;
  let weights = 0;
  let technical = 0;
  for (const c of grid) {
    const v = scores[c.code];
    if (typeof v !== 'number' || Number.isNaN(v)) throw new Error(`a score is required for: ${c.code}`);
    if (v < 0 || v > c.max) throw new Error(`the score for ${c.code} must be between 0 and ${c.max}`);
    sum += (v / c.max) * c.weight;
    weights += c.weight;
    if (c.technical) technical = (20 * v) / c.max;
  }
  return { grade: round2((20 * sum) / weights), technicalGrade: round2(technical) };
}

/** A one-criterion grid may still take a plain grade on 20 (older clients): spread onto that criterion. */
export function scoresFromGrade(grid: PvGridCriterion[], grade: number): Record<string, number> {
  if (grid.length !== 1) throw new Error('this grid has several criteria: a score is required for each');
  return { [grid[0].code]: round2((grade * grid[0].max) / 20) };
}

export function aggregateGrades(values: number[], mode: PvGradeMode): number | null {
  if (!values.length) return null;
  if (mode === 'median') {
    const v = [...values].sort((a, b) => a - b);
    const mid = Math.floor(v.length / 2);
    return round2(v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2);
  }
  return round2(values.reduce((s, x) => s + x, 0) / values.length);
}

/** The final grade, by the school's method. Null until every member has submitted. */
export function pvFinalGrade(rows: PvRow[], mode: PvGradeMode): number | null {
  if (!pvAllGraded(rows)) return null;
  return aggregateGrades(rows.map((r) => r.grade as number), mode);
}

/** May an Admin validate (lock) the PV now? Returns the reason it may not, or null. */
export function pvLockBlocker(status: InternshipPvStatus, rows: PvRow[], required: PvJuryRole[], minJurors = 1): string | null {
  if (status === 'locked') return 'the PV is already locked';
  if (rows.length < minJurors) return `the jury is incomplete: at least ${minJurors} members are required`;
  const missing = pvMissingRoles(rows, required);
  if (missing.length) return `the jury is incomplete: missing ${missing.join(', ')}`;
  if (!pvAllGraded(rows)) return 'every jury member must submit a grade before the PV can be validated';
  return null;
}

/**
 * What one viewer may see of the jury's lines. Staff see everything. A jury
 * member sees their own line, and the others only once they submitted theirs (so
 * nobody grades to match a colleague). The student and the company see grades
 * only once the PV is locked.
 */
export function pvRowVisible(
  viewer: { kind: 'staff' | 'jury' | 'other'; teacherId?: string | null },
  status: InternshipPvStatus,
  row: { teacherId: string },
  rows: PvRow[],
): boolean {
  if (viewer.kind === 'staff') return true;
  if (viewer.kind === 'jury') {
    if (row.teacherId === viewer.teacherId) return true;
    if (status === 'locked') return true;
    return !!rows.find((r) => r.teacherId === viewer.teacherId)?.submitted;
  }
  return status === 'locked';
}

// --- phase ------------------------------------------------------------------------------

/** Where a PFE dossier stands, for display (1 documents → 5 closing). */
export function computePfePhase(f: {
  status: string;
  documentsAllValidated: boolean;
  letterIssued: boolean;
  letterEnabled: boolean;
  supervisorAssigned: boolean;
}): 1 | 2 | 3 | 4 | 5 {
  if (['completed', 'evaluated', 'closed'].includes(f.status)) return 5;
  if (f.status === 'in-progress' || f.status === 'suspended') return 4;
  if (!f.documentsAllValidated || (f.letterEnabled && !f.letterIssued)) return 1;
  if (['draft', 'submitted', 'under_review', 'rejected'].includes(f.status)) return 2;
  if (!f.supervisorAssigned) return 3;
  return 4;
}
