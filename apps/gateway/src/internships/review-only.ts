import { ForbiddenException } from '@nestjs/common';
import { INTERNSHIP_REVIEW_STATUSES } from '@eduscola/contracts';
import { CallerScope } from '../scope/scope.service';

/**
 * While a request awaits validation (submitted / under_review) the internship
 * office only REVIEWS it: what the student declared and the documents the student
 * uploads are the student's to correct, after a "send back for changes"
 * (feedback #644). The web UI hides the controls; these checks are the rule.
 *
 * The messages start with `request under review` so the web maps them to one
 * translated explanation (labels.ts → explainInternshipError).
 */

export function underReview(internship: { status?: unknown }): boolean {
  return (INTERNSHIP_REVIEW_STATUSES as readonly string[]).includes(String(internship.status ?? ''));
}

/** Staff (an unscoped caller) may not add, replace or delete the student's files during validation. */
export function assertStaffMayChangeFiles(scope: CallerScope, internship: { status?: unknown }): void {
  if (!scope.scoped && underReview(internship)) {
    throw new ForbiddenException('request under review: only the student uploads or removes its documents — send it back for changes');
  }
}

function sameValue(a: unknown, b: unknown): boolean {
  const norm = (v: unknown) => (v === undefined || v === null || v === '' ? null : v);
  const x = norm(a);
  const y = norm(b);
  if (x === null || y === null) return x === y;
  if (typeof x === 'number' || typeof y === 'number') return Number(x) === Number(y);
  return JSON.stringify(x) === JSON.stringify(y);
}

/**
 * A staff PATCH during validation: the edit dialog sends every field, so a field
 * is refused only when its value actually CHANGES; unchanged student fields are
 * dropped from the patch. Returns the patch to forward.
 */
export function staffPatchUnderReview(
  body: Record<string, unknown>,
  internship: Record<string, unknown>,
  studentFields: readonly string[],
): Record<string, unknown> {
  const changed = studentFields.filter((k) => body[k] !== undefined && !sameValue(body[k], internship[k]));
  if (changed.length) {
    throw new ForbiddenException(`request under review: only the student corrects ${changed.join(', ')} — send it back for changes`);
  }
  const patch = { ...body };
  for (const k of studentFields) delete patch[k];
  return patch;
}
