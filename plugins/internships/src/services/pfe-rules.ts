import {
  INTERNSHIP_DEFENSE_TRANSITIONS,
  INTERNSHIP_DOCUMENT_REVIEW_TRANSITIONS,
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

// --- documents -------------------------------------------------------------------

export interface ReviewableDoc { kind: string; reviewStatus: InternshipDocumentReviewStatus }

/** Per required kind: validated if ANY version is validated, else pending if one waits, else rejected / missing. */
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

// --- progress ----------------------------------------------------------------------

export interface ProgressMilestone { id: string; weight: number }
export interface ProgressEntry { date: string; status: string; milestoneIds: string[] }

/**
 * Progress = Σ weight of milestones reached ÷ Σ weight of all milestones. A
 * milestone is reached the first time a VALIDATED journal entry reports it; an
 * entry still waiting or sent back counts for nothing. No milestones → null
 * (there is nothing to measure against, so nothing that depends on progress opens).
 */
export function computeProgress(milestones: ProgressMilestone[], entries: ProgressEntry[]) {
  const total = milestones.reduce((s, m) => s + m.weight, 0);
  const weightOf = new Map(milestones.map((m) => [m.id, m.weight]));
  const reachedOn = new Map<string, string>();
  const series: Array<{ date: string; pct: number }> = [];
  let reachedWeight = 0;
  for (const e of [...entries].filter((x) => x.status === 'approved').sort((a, b) => a.date.localeCompare(b.date))) {
    for (const id of e.milestoneIds) {
      if (!weightOf.has(id) || reachedOn.has(id)) continue;
      reachedOn.set(id, e.date);
      reachedWeight += weightOf.get(id)!;
    }
    if (total > 0) {
      const pct = round2((100 * reachedWeight) / total);
      if (series.length && series[series.length - 1].date === e.date) series[series.length - 1].pct = pct;
      else series.push({ date: e.date, pct });
    }
  }
  return { pct: total > 0 ? round2((100 * reachedWeight) / total) : null, totalWeight: total, reachedWeight, reachedOn, series };
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

// --- gates ----------------------------------------------------------------------------

/** The optional mid-term defense: progress STRICTLY above the threshold AND the company's authorization. */
export function midTermGate(progressPct: number | null, thresholdPct: number, companyAuthorized: boolean): PfeBlockerCode[] {
  const missing: PfeBlockerCode[] = [];
  if (progressPct === null || !(progressPct > thresholdPct)) missing.push('progress_below_threshold');
  if (!companyAuthorized) missing.push('company_authorization');
  return missing;
}

/** The final report cannot be filed before the company has authorized it. */
export function finalReportAllowed(companyAuthorized: boolean): boolean {
  return companyAuthorized;
}

// --- jury PV ----------------------------------------------------------------------------

export interface PvRow { teacherId: string; role: PvJuryRole; grade: number | null }

/** A jury member edits ONLY their own row, and nobody edits anything once the PV is locked. */
export function pvRowEditable(status: InternshipPvStatus, rows: PvRow[], actorTeacherId: string | null): boolean {
  if (status === 'locked' || !actorTeacherId) return false;
  return rows.some((r) => r.teacherId === actorTeacherId);
}

export function pvMissingRoles(rows: PvRow[], required: PvJuryRole[]): PvJuryRole[] {
  return required.filter((role) => !rows.some((r) => r.role === role));
}

export function pvAllGraded(rows: PvRow[]): boolean {
  return rows.length > 0 && rows.every((r) => r.grade !== null);
}

/** The final grade: the mean of the jury's grades, two decimals. Null until every member has graded. */
export function pvFinalGrade(rows: PvRow[], mode: 'mean'): number | null {
  if (!pvAllGraded(rows)) return null;
  if (mode === 'mean') return round2(rows.reduce((s, r) => s + (r.grade as number), 0) / rows.length);
  return null;
}

/** May an Admin lock the PV now? Returns the reason it may not, or null. */
export function pvLockBlocker(status: InternshipPvStatus, rows: PvRow[], required: PvJuryRole[]): string | null {
  if (status === 'locked') return 'the PV is already locked';
  const missing = pvMissingRoles(rows, required);
  if (missing.length) return `the jury is incomplete: missing ${missing.join(', ')}`;
  if (!pvAllGraded(rows)) return 'every jury member must enter a grade before the PV can be locked';
  return null;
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
