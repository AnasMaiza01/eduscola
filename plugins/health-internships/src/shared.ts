import { PluginExecutionContext, PluginTransaction, decryptField } from '@eduscola/contracts';

export interface Actor {
  id: string | null;
  name: string | null;
}

/** The acting user, as stamped by the gateway from the verified session. */
export function actorOf(payload: unknown): Actor {
  const raw = (payload as { actor?: { id?: unknown; name?: unknown } } | null)?.actor;
  return {
    id: typeof raw?.id === 'string' && raw.id ? raw.id : null,
    name: typeof raw?.name === 'string' && raw.name ? raw.name : null,
  };
}

export function idOf(value: unknown, what: string): string {
  const id = String(value ?? '').trim();
  if (!/^\d{1,18}$/.test(id)) throw new Error(`${what} id is required`);
  return id;
}

export function studentIdOf(value: unknown): string {
  const id = String(value ?? '').trim();
  if (!id || id.length > 64) throw new Error('student id is required');
  return id;
}

/** Display names of students, best-effort: a students outage leaves names empty, never fails the read. */
export async function studentNames(ctx: PluginExecutionContext, ids: string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return names;
  const res = await ctx.request('students', 'getBasics', 1, { ids: unique });
  if (!res.ok) return names;
  const students = ((res.payload as { students?: unknown } | undefined)?.students ?? []) as Array<Record<string, unknown>>;
  for (const student of students) {
    const full = [student.first_name, student.last_name]
      .map((part) => (typeof part === 'string' ? decryptField(part) ?? '' : ''))
      .join(' ').trim();
    const name = (typeof student.name === 'string' ? decryptField(student.name) ?? '' : '').trim() || full;
    if (name) names.set(String(student.id), name);
  }
  return names;
}

/**
 * Serialises changes to one region's opened-place cap.
 * Callers that also lock department rows must lock those rows first.
 * `updateDepartment` and `reserveSeats` both use that order.
 */
export async function lockRegionalQuota(tx: PluginTransaction, tenantId: string, region: string): Promise<void> {
  await tx.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [
    tenantId, `health-internships:regional-quota:${region}`,
  ]);
}

/** Serialises every change of one student's placements (no partial unique index to lean on). */
export async function lockStudent(tx: PluginTransaction, tenantId: string, studentId: string): Promise<void> {
  await tx.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [
    tenantId, `health-internships:student:${studentId}`,
  ]);
}

export function documentBuffer(dataBase64: string): Buffer {
  const buffer = Buffer.from(dataBase64, 'base64');
  if (!buffer.length || buffer.toString('base64') !== dataBase64) throw new Error('document data is invalid');
  if (buffer.length > 3 * 1024 * 1024) throw new Error('document file is invalid: larger than 3MB');
  return buffer;
}

export const num = (value: unknown): number => Number(value ?? 0);
