import {
  CreateHealthDepartmentSupervisorSchema,
  HealthDepartmentSupervisor,
  PluginRegistration,
  UpdateHealthDepartmentSupervisorSchema,
  decryptField,
  encryptField,
} from '@eduscola/contracts';
import { idOf } from '../shared';

/**
 * Supervisors (encadrants) of a hospital department: one line per supervisor,
 * class and period, as the hospital's allocation sheet prints it. A department
 * may have several (two groups in the same service, or one per class).
 *
 * The table names its department by plain id, with NO foreign key, for the same
 * reason as the placements of 0006 (the Prisma twin is filtered table by table):
 * deleting a department or a hospital removes its supervisors in code
 * (`deleteSupervisorsOf`). Name and phones are personal data of people outside
 * the school, so they are stored encrypted and never returned to a student.
 */
export const MIGRATION_0007_DEPARTMENT_SUPERVISORS = `
  CREATE TABLE IF NOT EXISTS health_internships__department_supervisor (
    id BIGSERIAL PRIMARY KEY,
    hospital_id BIGINT NOT NULL,
    department_id BIGINT NOT NULL,
    name TEXT NOT NULL,
    phones TEXT,
    class_label TEXT,
    start_date DATE,
    end_date DATE,
    schedule TEXT,
    note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS health_internships__department_supervisor_department_idx
    ON health_internships__department_supervisor(department_id);
`;

interface Query {
  query<T>(sql: string, params?: unknown[]): Promise<T[]>;
}

interface SupervisorRow {
  id: string;
  department_id: string;
  name: string;
  phones: string | null;
  class_label: string | null;
  start_date: string | null;
  end_date: string | null;
  schedule: string | null;
  note: string | null;
}

const SUPERVISOR_COLUMNS = `id, department_id, name, phones, class_label,
  to_char(start_date, 'YYYY-MM-DD') AS start_date, to_char(end_date, 'YYYY-MM-DD') AS end_date, schedule, note`;

function phonesOf(stored: string | null): string[] {
  const raw = decryptField(stored);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function supervisorResponse(row: SupervisorRow): HealthDepartmentSupervisor {
  return {
    id: String(row.id),
    departmentId: String(row.department_id),
    name: decryptField(row.name) ?? '',
    phones: phonesOf(row.phones),
    classLabel: row.class_label,
    startDate: row.start_date,
    endDate: row.end_date,
    schedule: row.schedule,
    note: row.note,
  };
}

const storedPhones = (phones: string[]): string | null =>
  phones.length ? encryptField(JSON.stringify(phones)) ?? null : null;

/** Supervisors by department id, in the order they were entered. `hospitalId` narrows the read to one hospital. */
export async function supervisorsByDepartment(
  db: Query,
  hospitalId?: string,
): Promise<Map<string, HealthDepartmentSupervisor[]>> {
  const rows = hospitalId === undefined
    ? await db.query<SupervisorRow>(
        `SELECT ${SUPERVISOR_COLUMNS} FROM health_internships__department_supervisor ORDER BY start_date NULLS LAST, id`,
      )
    : await db.query<SupervisorRow>(
        `SELECT ${SUPERVISOR_COLUMNS} FROM health_internships__department_supervisor
          WHERE hospital_id = $1 ORDER BY start_date NULLS LAST, id`,
        [hospitalId],
      );
  const byDepartment = new Map<string, HealthDepartmentSupervisor[]>();
  for (const row of rows) {
    const supervisor = supervisorResponse(row);
    const list = byDepartment.get(supervisor.departmentId) ?? [];
    list.push(supervisor);
    byDepartment.set(supervisor.departmentId, list);
  }
  return byDepartment;
}

/** Called in the transaction that deletes a hospital (no `departmentId`) or one of its departments. */
export async function deleteSupervisorsOf(tx: Query, hospitalId: string, departmentId?: string): Promise<void> {
  if (departmentId === undefined) {
    await tx.query('DELETE FROM health_internships__department_supervisor WHERE hospital_id = $1', [hospitalId]);
  } else {
    await tx.query(
      'DELETE FROM health_internships__department_supervisor WHERE hospital_id = $1 AND department_id = $2',
      [hospitalId, departmentId],
    );
  }
}

async function readSupervisor(db: Query, id: string): Promise<HealthDepartmentSupervisor | null> {
  const rows = await db.query<SupervisorRow>(
    `SELECT ${SUPERVISOR_COLUMNS} FROM health_internships__department_supervisor WHERE id = $1`,
    [id],
  );
  return rows[0] ? supervisorResponse(rows[0]) : null;
}

export function registerEncadrants(reg: PluginRegistration): void {
  reg.onRequest('supervisors.create', 1, async (payload, ctx) => {
    const input = (payload ?? {}) as Record<string, unknown>;
    const hospitalId = idOf(input.hospitalId, 'hospital');
    const departmentId = idOf(input.departmentId, 'department');
    const parsed = CreateHealthDepartmentSupervisorSchema.safeParse(input);
    if (!parsed.success) throw new Error('supervisor name is required and its period must be valid');
    const supervisor = parsed.data;
    const id = await ctx.tx(async (tx) => {
      // Locks the department so it cannot be deleted while its supervisor is being written.
      const departments = await tx.query<{ id: string }>(
        `SELECT id FROM health_internships__hospital_department WHERE hospital_id = $1 AND id = $2 FOR UPDATE`,
        [hospitalId, departmentId],
      );
      if (!departments.length) throw new Error('department not found');
      const rows = await tx.query<{ id: string }>(
        `INSERT INTO health_internships__department_supervisor
           (hospital_id, department_id, name, phones, class_label, start_date, end_date, schedule, note)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [
          hospitalId, departmentId, encryptField(supervisor.name), storedPhones(supervisor.phones),
          supervisor.classLabel || null, supervisor.startDate ?? null, supervisor.endDate ?? null,
          supervisor.schedule || null, supervisor.note || null,
        ],
      );
      return rows[0].id;
    });
    return { supervisor: await readSupervisor(ctx.db, id) };
  });

  reg.onRequest('supervisors.update', 1, async (payload, ctx) => {
    const input = (payload ?? {}) as Record<string, unknown>;
    const hospitalId = idOf(input.hospitalId, 'hospital');
    const departmentId = idOf(input.departmentId, 'department');
    const supervisorId = idOf(input.supervisorId, 'supervisor');
    const parsed = UpdateHealthDepartmentSupervisorSchema.safeParse(input);
    if (!parsed.success) throw new Error('valid supervisor fields are required');
    const patch = parsed.data;
    const columns: Array<[string, unknown]> = [];
    if (patch.name !== undefined) columns.push(['name', encryptField(patch.name)]);
    if (patch.phones !== undefined) columns.push(['phones', storedPhones(patch.phones)]);
    if (patch.classLabel !== undefined) columns.push(['class_label', patch.classLabel || null]);
    if (patch.startDate !== undefined) columns.push(['start_date', patch.startDate]);
    if (patch.endDate !== undefined) columns.push(['end_date', patch.endDate]);
    if (patch.schedule !== undefined) columns.push(['schedule', patch.schedule || null]);
    if (patch.note !== undefined) columns.push(['note', patch.note || null]);
    const params: unknown[] = [hospitalId, departmentId, supervisorId];
    const assignments = columns.map(([column, value]) => {
      params.push(value);
      return `${column} = $${params.length}`;
    });
    await ctx.tx(async (tx) => {
      const rows = await tx.query<{ start_date: string | null; end_date: string | null }>(
        `UPDATE health_internships__department_supervisor
            SET ${assignments.join(', ')}, updated_at = now()
          WHERE hospital_id = $1 AND department_id = $2 AND id = $3
          RETURNING to_char(start_date, 'YYYY-MM-DD') AS start_date, to_char(end_date, 'YYYY-MM-DD') AS end_date`,
        params,
      );
      if (!rows.length) throw new Error('supervisor not found');
      // A patch may move one bound only: the stored pair is what must stay in order.
      const { start_date: start, end_date: end } = rows[0];
      if (start && end && start > end) throw new Error('supervisor period is invalid: it ends before it starts');
    });
    return { supervisor: await readSupervisor(ctx.db, supervisorId) };
  });

  reg.onRequest('supervisors.delete', 1, async (payload, ctx) => {
    const input = (payload ?? {}) as Record<string, unknown>;
    const rows = await ctx.db.query<{ id: string }>(
      `DELETE FROM health_internships__department_supervisor
        WHERE hospital_id = $1 AND department_id = $2 AND id = $3 RETURNING id`,
      [idOf(input.hospitalId, 'hospital'), idOf(input.departmentId, 'department'), idOf(input.supervisorId, 'supervisor')],
    );
    if (!rows.length) throw new Error('supervisor not found');
    return { deleted: true };
  });
}
