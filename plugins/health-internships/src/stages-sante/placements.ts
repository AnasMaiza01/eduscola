import {
  AssignHealthPlacementSchema,
  AssignManyHealthPlacementsSchema,
  ApplyHealthPlacementSchema,
  PreviewHealthPlacementSchema,
  DecideHealthPlacementSchema,
  HEALTH_PLACEMENT_STATUSES,
  HealthPlacement,
  HealthPlacementAlert,
  HealthPlacementStatus,
  PluginExecutionContext,
  PluginRegistration,
  PluginTransaction,
  UpdateHealthPlacementSchema,
} from '@eduscola/contracts';
import { actorOf, idOf, lockRegionalQuota, lockStudent, num, studentIdOf, studentNames } from '../shared';
import { checkDepartmentAvailability } from './availability';

/**
 * A placement is one student's place in one hospital department.
 * Since feedback #45 (2026-11-27, owner's decision) a student TAKES a free
 * place directly: `placements.apply` creates the placement `accepted` and
 * takes the place in the same transaction, behind the same gates as before
 * (convention, head-of-department approval, department quota, DRS quota).
 * `pending` remains for requests made before that, decided by staff.
 * pending → accepted | refused | cancelled, accepted → completed | cancelled.
 * Only `accepted` holds a place of the department quota (`current_enrolled`),
 * and every move in or out of it changes that counter in the same transaction.
 */

export interface PlacementRow {
  id: string;
  student_id: string;
  hospital_id: string;
  department_id: string;
  hospital_name: string | null;
  department_name: string | null;
  status: string;
  motivation: string | null;
  decision_note: string | null;
  start_date: string | null;
  end_date: string | null;
  created_at: Date | string;
  decided_at: Date | string | null;
}

interface StaffPlacementRow extends PlacementRow {
  evaluation_status: string | null;
  evaluation_submitted_at: Date | string | null;
  evaluation_total: string | number | null;
  evaluation_max_total: string | number | null;
  follow_up_count: string | number;
  last_follow_up_on: string | null;
  rc_expires_on: string | null;
}

export const PLACEMENT_COLUMNS = `p.id, p.student_id, p.hospital_id, p.department_id, p.hospital_name, p.department_name,
  p.status, p.motivation, p.decision_note,
  to_char(p.start_date, 'YYYY-MM-DD') AS start_date, to_char(p.end_date, 'YYYY-MM-DD') AS end_date,
  p.created_at, p.decided_at`;

const statusOf = (value: string): HealthPlacementStatus =>
  (HEALTH_PLACEMENT_STATUSES as readonly string[]).includes(value) ? (value as HealthPlacementStatus) : 'pending';

export function placementResponse(row: PlacementRow, studentName: string | null): HealthPlacement {
  return {
    id: String(row.id),
    studentId: row.student_id,
    studentName,
    hospitalId: String(row.hospital_id),
    hospitalName: row.hospital_name,
    departmentId: String(row.department_id),
    departmentName: row.department_name,
    status: statusOf(row.status),
    motivation: row.motivation,
    decisionNote: row.decision_note,
    startDate: row.start_date,
    endDate: row.end_date,
    createdAt: new Date(row.created_at).toISOString(),
    decidedAt: row.decided_at ? new Date(row.decided_at).toISOString() : null,
  };
}

/** A placement the carnet and the suivi may hang off: it took place, or is taking place. */
export async function activePlacement(
  db: Pick<PluginTransaction, 'query'>,
  placementId: string,
): Promise<PlacementRow> {
  const rows = await db.query<PlacementRow>(
    `SELECT ${PLACEMENT_COLUMNS} FROM health_internships__placement p WHERE p.id = $1`,
    [placementId],
  );
  if (!rows[0]) throw new Error('placement not found');
  if (rows[0].status !== 'accepted' && rows[0].status !== 'completed') {
    throw new Error('placement is invalid for this action: it has not been accepted');
  }
  return rows[0];
}

function alertsOf(row: StaffPlacementRow, today: string): HealthPlacementAlert[] {
  const alerts: HealthPlacementAlert[] = [];
  const accepted = row.status === 'accepted';
  if (accepted && (!row.start_date || !row.end_date)) alerts.push('dates_missing');
  if (accepted && num(row.follow_up_count) === 0) alerts.push('no_follow_up');
  if ((accepted || row.status === 'completed') && row.end_date && row.end_date < today && row.evaluation_status !== 'submitted') {
    alerts.push('evaluation_missing');
  }
  if (accepted && row.end_date && row.rc_expires_on && row.rc_expires_on < row.end_date) alerts.push('insurance_expires_before_end');
  return alerts;
}

async function readPlacement(ctx: PluginExecutionContext, id: string): Promise<HealthPlacement> {
  const rows = await ctx.db.query<PlacementRow>(
    `SELECT ${PLACEMENT_COLUMNS} FROM health_internships__placement p WHERE p.id = $1`,
    [id],
  );
  if (!rows[0]) throw new Error('placement not found');
  const names = await studentNames(ctx, [rows[0].student_id]);
  return placementResponse(rows[0], names.get(rows[0].student_id) ?? null);
}

interface PlaceRequest {
  studentId: string;
  hospitalId: string;
  departmentId: string;
  motivation?: string | null;
  note?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  decidedBy?: string | null;
  /** The office placed the student (they did not take the place themselves): they are told. */
  byOffice?: boolean;
}

/** Tell the student what the office did with their placement (never sent for the student's own moves). */
function announce(
  tx: PluginTransaction,
  action: 'assigned' | 'accepted' | 'refused' | 'cancelled' | 'dates',
  p: { id: string; studentId: string; hospitalName: string | null; departmentName: string | null; startDate?: string | null; endDate?: string | null; reason?: string | null },
): void {
  tx.emit('health-internships.placement.changed', 1, {
    action, id: p.id, studentId: p.studentId, hospitalName: p.hospitalName, departmentName: p.departmentName,
    startDate: p.startDate || null, endDate: p.endDate || null, reason: p.reason || null,
  });
}

/** Puts one student in a department. Bulk confirmation uses `reserveSeats` directly. */
async function takePlace(ctx: PluginExecutionContext, request: PlaceRequest): Promise<string> {
  const ids = await ctx.tx(async (tx) => reserveSeats(ctx, tx, [request]));
  return ids[0];
}

/**
 * Takes one or more seats in a single department.
 * Lock order, shared with department updates: department and hospital rows,
 * then the regional advisory lock, then each student advisory lock in id order.
 * The seat counter is checked again after those locks. A preview is never enough.
 */
async function reserveSeats(
  ctx: PluginExecutionContext,
  tx: PluginTransaction,
  requests: PlaceRequest[],
): Promise<string[]> {
  if (!requests.length) throw new Error('assignment is invalid: at least one student is required');
  const hospitalId = requests[0].hospitalId;
  const departmentId = requests[0].departmentId;
  if (requests.some((request) => request.hospitalId !== hospitalId || request.departmentId !== departmentId)) {
    throw new Error('assignment is invalid: one department per confirmation');
  }
  const studentIds = requests.map((request) => request.studentId);
  if (new Set(studentIds).size !== studentIds.length) {
    throw new Error('assignment is invalid: the same student is selected twice');
  }
  const locked = await tx.query<{ region: string; hospital_name: string; department_name: string }>(
    `SELECT h.region, h.name_fr AS hospital_name, d.name AS department_name
       FROM health_internships__hospital_department d
       JOIN health_internships__hospital h ON h.id = d.hospital_id
      WHERE d.id = $1 AND h.id = $2
      FOR UPDATE OF d, h`,
    [departmentId, hospitalId],
  );
  if (!locked[0]) throw new Error('department not found');
  await lockRegionalQuota(tx, ctx.tenantId, locked[0].region);
  const eligibility = await checkDepartmentAvailability(
    { db: tx, configuration: ctx.configuration },
    requests[0].studentId,
    hospitalId,
    departmentId,
  );
  if (!eligibility.isEligible) {
    throw new Error(`application is invalid: ${eligibility.missingClearances.join('; ')}`);
  }
  const ordered = [...requests].sort((a, b) => a.studentId < b.studentId ? -1 : a.studentId > b.studentId ? 1 : 0);
  for (const request of ordered) {
    await lockStudent(tx, ctx.tenantId, request.studentId);
    const active = await tx.query(
      `SELECT 1 FROM health_internships__placement WHERE student_id = $1 AND status IN ('pending', 'accepted') LIMIT 1`,
      [request.studentId],
    );
    if (active.length) throw new Error(`an active application already exists for this student (${request.studentId})`);
  }
  const taken = await tx.query(
    `UPDATE health_internships__hospital_department
        SET current_enrolled = current_enrolled + $3, updated_at = now()
      WHERE id = $1 AND hospital_id = $2 AND current_enrolled + $3 <= max_quota
      RETURNING id`,
    [departmentId, hospitalId, requests.length],
  );
  if (!taken.length) throw new Error('department quota is reached');
  const ids: string[] = [];
  for (const request of requests) {
    const rows = await tx.query<{ id: string }>(
      `INSERT INTO health_internships__placement
         (student_id, hospital_id, department_id, hospital_name, department_name, motivation, status,
          decided_at, decided_by, decision_note, start_date, end_date)
       VALUES ($1, $2, $3, $4, $5, $6, 'accepted', now(), $7, $8, $9::date, $10::date) RETURNING id`,
      [
        request.studentId, hospitalId, departmentId, locked[0].hospital_name, locked[0].department_name,
        request.motivation ?? null, request.decidedBy ?? null, request.note ?? null,
        request.startDate ?? null, request.endDate ?? null,
      ],
    );
    const id = String(rows[0].id);
    ids.push(id);
    if (request.byOffice) {
      announce(tx, 'assigned', {
        id, studentId: request.studentId, hospitalName: locked[0].hospital_name, departmentName: locked[0].department_name,
        startDate: request.startDate, endDate: request.endDate,
      });
    }
  }
  return ids;
}

export function registerPlacements(reg: PluginRegistration): void {
  reg.onRequest('placements.apply', 1, async (payload, ctx) => {
    const input = (payload ?? {}) as Record<string, unknown>;
    const studentId = studentIdOf(input.studentId);
    const parsed = ApplyHealthPlacementSchema.safeParse(input);
    if (!parsed.success) throw new Error('hospital and department are required');
    const { hospitalId, departmentId } = parsed.data;
    const id = await takePlace(ctx, { studentId, hospitalId, departmentId, motivation: parsed.data.motivation || null });
    ctx.logger.info('health placement taken', { id, studentId, departmentId });
    return { placement: await readPlacement(ctx, id) };
  });

  // The office places a student in any hospital's department (feedback #52),
  // behind the same gates and the same place counter as a student's own choice.
  reg.onRequest('placements.assign', 1, async (payload, ctx) => {
    const parsed = AssignHealthPlacementSchema.safeParse(payload ?? {});
    if (!parsed.success) throw new Error(`assignment is invalid: ${parsed.error.issues[0]?.message ?? 'check the fields'}`);
    const input = parsed.data;
    const found = await ctx.request('students', 'getBasics', 1, { ids: [input.studentId] });
    if (!found.ok) throw new Error('students are unavailable, try again');
    const students = ((found.payload as { students?: unknown } | undefined)?.students ?? []) as Array<{ id?: unknown }>;
    if (!students.some((student) => String(student.id) === input.studentId)) throw new Error('student not found');
    const id = await takePlace(ctx, { ...input, note: input.note || null, decidedBy: actorOf(payload).id, byOffice: true });
    ctx.logger.info('health placement assigned', { id, studentId: input.studentId, departmentId: input.departmentId });
    return { placement: await readPlacement(ctx, id) };
  });

  reg.onRequest('placements.preview', 1, async (payload, ctx) => {
    const parsed = PreviewHealthPlacementSchema.safeParse(payload ?? {});
    if (!parsed.success) throw new Error(`assignment is invalid: ${parsed.error.issues[0]?.message ?? 'check the fields'}`);
    const input = parsed.data;
    const eligibility = await checkDepartmentAvailability(ctx, input.studentIds[0], input.hospitalId, input.departmentId);
    const seat = await ctx.db.query<{ free: number }>(
      `SELECT GREATEST(d.max_quota - d.current_enrolled, 0)::int AS free
         FROM health_internships__hospital_department d
        WHERE d.id = $1 AND d.hospital_id = $2`,
      [input.departmentId, input.hospitalId],
    );
    if (!seat.length) throw new Error('department not found');
    const conflicts = await ctx.db.query<{ student_id: string }>(
      `SELECT student_id FROM health_internships__placement
        WHERE student_id = ANY($1::text[]) AND status IN ('pending', 'accepted')`,
      [input.studentIds],
    );
    const blockers = [...eligibility.missingClearances];
    if (eligibility.isEligible && seat[0].free < input.studentIds.length) blockers.push('Quota du service atteint');
    return {
      preview: {
        studentCount: input.studentIds.length,
        freeSeats: seat[0].free,
        eligible: blockers.length === 0 && conflicts.length === 0,
        blockers,
        conflicts: conflicts.map((row) => row.student_id),
        occupancyCounting: 'accepted_seat' as const,
        informational: true,
      },
    };
  });

  // One confirmation, one transaction. A repeated requestId returns the same placements.
  reg.onRequest('placements.assignMany', 1, async (payload, ctx) => {
    const parsed = AssignManyHealthPlacementsSchema.safeParse(payload ?? {});
    if (!parsed.success) throw new Error(`assignment is invalid: ${parsed.error.issues[0]?.message ?? 'check the fields'}`);
    const input = parsed.data;
    const unique = [...new Set(input.studentIds)];
    if (unique.length !== input.studentIds.length) throw new Error('assignment is invalid: the same student is selected twice');
    const found = await ctx.request('students', 'getBasics', 1, { ids: unique });
    if (!found.ok) throw new Error('students are unavailable, try again');
    const students = ((found.payload as { students?: unknown } | undefined)?.students ?? []) as Array<{ id?: unknown }>;
    const known = new Set(students.map((student) => String(student.id)));
    if (unique.some((id) => !known.has(id))) throw new Error('student not found');
    const fingerprint = `${input.hospitalId}|${input.departmentId}|${input.startDate ?? ''}|${input.endDate ?? ''}|${[...unique].sort().join(',')}`;
    const actor = actorOf(payload).id;
    const result = await ctx.tx(async (tx) => {
      const claimed = await tx.query<{ id: string }>(
        `INSERT INTO health_internships__assign_batch (id, fingerprint)
         VALUES ($1, $2)
         ON CONFLICT (id) DO NOTHING
         RETURNING id`,
        [input.requestId, fingerprint],
      );
      if (!claimed.length) {
        const existing = await tx.query<{ fingerprint: string; placement_ids: string }>(
          `SELECT fingerprint, placement_ids FROM health_internships__assign_batch WHERE id = $1`,
          [input.requestId],
        );
        if (!existing[0] || existing[0].fingerprint !== fingerprint) {
          throw new Error('assignment is invalid: this confirmation was already used');
        }
        return { ids: JSON.parse(existing[0].placement_ids) as string[], replayed: true };
      }
      const created = await reserveSeats(ctx, tx, unique.map((studentId) => ({
        studentId,
        hospitalId: input.hospitalId,
        departmentId: input.departmentId,
        note: input.note || null,
        startDate: input.startDate ?? null,
        endDate: input.endDate ?? null,
        decidedBy: actor,
        byOffice: true,
      })));
      await tx.query(
        `UPDATE health_internships__assign_batch SET placement_ids = $2 WHERE id = $1`,
        [input.requestId, JSON.stringify(created)],
      );
      return { ids: created, replayed: false };
    });
    const placements = [];
    for (const id of result.ids) placements.push(await readPlacement(ctx, id));
    ctx.logger.info('health placements assigned', { count: result.ids.length, departmentId: input.departmentId, replayed: result.replayed });
    return { placements, idempotent: result.replayed };
  });

  reg.onRequest('placements.mine', 1, async (payload, ctx) => {
    const studentId = studentIdOf((payload as { studentId?: unknown }).studentId);
    const rows = await ctx.db.query<PlacementRow>(
      `SELECT ${PLACEMENT_COLUMNS} FROM health_internships__placement p WHERE p.student_id = $1 ORDER BY p.created_at DESC`,
      [studentId],
    );
    return { placements: rows.map((row) => placementResponse(row, null)) };
  });

  reg.onRequest('placements.cancelMine', 1, async (payload, ctx) => {
    const input = (payload ?? {}) as Record<string, unknown>;
    const studentId = studentIdOf(input.studentId);
    const id = idOf(input.id, 'placement');
    // A student gives back a place they took themselves, until the stage
    // starts; from the first day only the school can end it.
    await ctx.tx(async (tx) => {
      const rows = await tx.query<{ department_id: string; status: string; started: boolean }>(
        `SELECT department_id, status, (start_date IS NOT NULL AND start_date <= CURRENT_DATE) AS started
           FROM health_internships__placement
          WHERE id = $1 AND student_id = $2 AND status IN ('pending', 'accepted') FOR UPDATE`,
        [id, studentId],
      );
      const placement = rows[0];
      if (!placement) throw new Error('placement not found among your active placements');
      if (placement.status === 'accepted') {
        if (placement.started) throw new Error('placement is invalid for this action: the stage has started, ask the school');
        await tx.query(
          `UPDATE health_internships__hospital_department
              SET current_enrolled = GREATEST(current_enrolled - 1, 0), updated_at = now()
            WHERE id = $1`,
          [placement.department_id],
        );
      }
      await tx.query(`UPDATE health_internships__placement SET status = 'cancelled', updated_at = now() WHERE id = $1`, [id]);
    });
    return { placement: await readPlacement(ctx, id) };
  });

  reg.onRequest('placements.list', 1, async (_payload, ctx) => {
    const rows = await ctx.db.query<StaffPlacementRow>(
      `SELECT ${PLACEMENT_COLUMNS},
              e.status AS evaluation_status, e.submitted_at AS evaluation_submitted_at,
              (SELECT SUM(s.points) FROM health_internships__evaluation_score s WHERE s.evaluation_id = e.id) AS evaluation_total,
              (SELECT SUM(s.max_points) FROM health_internships__evaluation_score s WHERE s.evaluation_id = e.id) AS evaluation_max_total,
              (SELECT COUNT(*) FROM health_internships__followup_entry f WHERE f.placement_id = p.id) AS follow_up_count,
              (SELECT to_char(MAX(f.occurred_on), 'YYYY-MM-DD') FROM health_internships__followup_entry f WHERE f.placement_id = p.id) AS last_follow_up_on,
              (SELECT to_char(c.rc_expires_at, 'YYYY-MM-DD') FROM health_internships__student_clearance c WHERE c.student_id = p.student_id) AS rc_expires_on
         FROM health_internships__placement p
         LEFT JOIN health_internships__evaluation e ON e.placement_id = p.id
        ORDER BY (p.status = 'pending') DESC, p.created_at DESC`,
    );
    const names = await studentNames(ctx, rows.map((row) => row.student_id));
    const today = new Date().toISOString().slice(0, 10);
    return {
      placements: rows.map((row): HealthPlacement => ({
        ...placementResponse(row, names.get(row.student_id) ?? null),
        evaluation: row.evaluation_status
          ? {
              status: row.evaluation_status === 'submitted' ? 'submitted' : 'draft',
              total: num(row.evaluation_total),
              maxTotal: num(row.evaluation_max_total),
              submittedAt: row.evaluation_submitted_at ? new Date(row.evaluation_submitted_at).toISOString() : null,
            }
          : null,
        followUpCount: num(row.follow_up_count),
        lastFollowUpOn: row.last_follow_up_on,
        alerts: alertsOf(row, today),
      })),
    };
  });

  reg.onRequest('placements.decide', 1, async (payload, ctx) => {
    const input = (payload ?? {}) as Record<string, unknown>;
    const id = idOf(input.id, 'placement');
    const parsed = DecideHealthPlacementSchema.safeParse(input);
    if (!parsed.success) throw new Error(`decision is invalid: ${parsed.error.issues[0]?.message ?? 'check the fields'}`);
    const decision = parsed.data;
    const actor = actorOf(payload);
    if (decision.decision === 'refuse' && !decision.note) throw new Error('a reason is required to refuse an application');

    await ctx.tx(async (tx) => {
      const rows = await tx.query<{ student_id: string; hospital_id: string; department_id: string; status: string; hospital_name: string | null; department_name: string | null }>(
        `SELECT student_id, hospital_id, department_id, status, hospital_name, department_name
           FROM health_internships__placement WHERE id = $1 FOR UPDATE`,
        [id],
      );
      const placement = rows[0];
      if (!placement) throw new Error('placement not found');
      const told = { id, studentId: placement.student_id, hospitalName: placement.hospital_name, departmentName: placement.department_name };
      if (placement.status !== 'pending') throw new Error('placement is invalid for this action: it is no longer pending');
      if (decision.decision === 'refuse') {
        await tx.query(
          `UPDATE health_internships__placement
              SET status = 'refused', decision_note = $2, decided_by = $3, decided_at = now(), updated_at = now()
            WHERE id = $1`,
          [id, decision.note, actor.id],
        );
        announce(tx, 'refused', { ...told, reason: decision.note });
        return;
      }
      // The gates may have closed since the student applied (file expired, agreement withdrawn, last place taken).
      const eligibility = await checkDepartmentAvailability(
        { db: tx, configuration: ctx.configuration },
        placement.student_id, String(placement.hospital_id), String(placement.department_id),
      );
      if (!eligibility.isEligible) {
        throw new Error(`placement is invalid for acceptance: ${eligibility.missingClearances.join('; ')}`);
      }
      const taken = await tx.query(
        `UPDATE health_internships__hospital_department
            SET current_enrolled = current_enrolled + 1, updated_at = now()
          WHERE id = $1 AND hospital_id = $2 AND current_enrolled < max_quota RETURNING id`,
        [placement.department_id, placement.hospital_id],
      );
      if (!taken.length) throw new Error('department quota is reached');
      await tx.query(
        `UPDATE health_internships__placement
            SET status = 'accepted', decision_note = $2, decided_by = $3, decided_at = now(),
                start_date = $4::date, end_date = $5::date, updated_at = now()
          WHERE id = $1`,
        [id, decision.note || null, actor.id, decision.startDate || null, decision.endDate || null],
      );
      announce(tx, 'accepted', { ...told, startDate: decision.startDate, endDate: decision.endDate });
    });
    ctx.logger.info('health placement decided', { id, decision: decision.decision });
    return { placement: await readPlacement(ctx, id) };
  });

  reg.onRequest('placements.update', 1, async (payload, ctx) => {
    const input = (payload ?? {}) as Record<string, unknown>;
    const id = idOf(input.id, 'placement');
    const parsed = UpdateHealthPlacementSchema.safeParse(input);
    if (!parsed.success) throw new Error(`placement fields are invalid: ${parsed.error.issues[0]?.message ?? 'check the fields'}`);
    const patch = parsed.data;

    await ctx.tx(async (tx) => {
      const rows = await tx.query<{ student_id: string; hospital_name: string | null; department_name: string | null; department_id: string; status: string; start_date: string | null; end_date: string | null }>(
        `SELECT student_id, hospital_name, department_name, department_id, status, to_char(start_date, 'YYYY-MM-DD') AS start_date, to_char(end_date, 'YYYY-MM-DD') AS end_date
           FROM health_internships__placement WHERE id = $1 FOR UPDATE`,
        [id],
      );
      const placement = rows[0];
      if (!placement) throw new Error('placement not found');
      if (placement.status !== 'pending' && placement.status !== 'accepted') {
        throw new Error('placement is invalid for this action: it is closed');
      }
      if (patch.status === 'completed' && placement.status !== 'accepted') {
        throw new Error('placement is invalid for this action: only an accepted placement can be completed');
      }
      const start = patch.startDate === undefined ? placement.start_date : patch.startDate;
      const end = patch.endDate === undefined ? placement.end_date : patch.endDate;
      if (start && end && start > end) throw new Error('placement dates are invalid: the end is before the start');
      if (patch.status && placement.status === 'accepted') {
        await tx.query(
          `UPDATE health_internships__hospital_department
              SET current_enrolled = GREATEST(current_enrolled - 1, 0), updated_at = now()
            WHERE id = $1`,
          [placement.department_id],
        );
      }
      await tx.query(
        `UPDATE health_internships__placement
            SET start_date = $2::date, end_date = $3::date, status = COALESCE($4, status), updated_at = now()
          WHERE id = $1`,
        [id, start, end, patch.status ?? null],
      );
      const told = { id, studentId: placement.student_id, hospitalName: placement.hospital_name, departmentName: placement.department_name, startDate: start, endDate: end };
      if (patch.status === 'cancelled') announce(tx, 'cancelled', told);
      else if (!patch.status && (start || end) && ((start || null) !== placement.start_date || (end || null) !== placement.end_date)) announce(tx, 'dates', told);
    });
    return { placement: await readPlacement(ctx, id) };
  });
}
