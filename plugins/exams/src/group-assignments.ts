import {
  PluginRegistration,
  PluginExecutionContext,
  CreateGroupAssignmentSchema,
  UpdateGroupAssignmentSchema,
  ResplitGroupAssignmentSchema,
  SetGroupRoomSchema,
  MoveGroupStudentSchema,
  GroupAssignmentGroup,
  GroupAssignmentResponse,
  GroupAssignmentSummary,
} from '@eduscola/contracts';

/**
 * Affectations de groupes (feedback #505): an evaluation (label, type, period) for one class,
 * split into N groups, each with its students and a room. Cross-module references are plain
 * TEXT ids (class, student, room, year) resolved over the bus, like the rest of this plugin.
 */

export const GROUP_ASSIGNMENT_RPC = [
  'listGroupAssignments',
  'getGroupAssignment',
  'createGroupAssignment',
  'updateGroupAssignment',
  'resplitGroupAssignment',
  'setGroupRoom',
  'moveGroupStudent',
  'deleteGroupAssignment',
].map((operation) => ({ operation, version: 1 }));

export const GROUP_ASSIGNMENT_MIGRATION = {
  id: '0005_group_assignment',
  up: `
    CREATE TABLE IF NOT EXISTS exams__group_assignment (
      id               BIGSERIAL PRIMARY KEY,
      label            TEXT NOT NULL,
      kind             TEXT NOT NULL DEFAULT 'exam',
      start_date       DATE,
      end_date         DATE,
      class_id         TEXT NOT NULL,
      academic_year_id TEXT,
      created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS exams__group_assignment_group (
      id            BIGSERIAL PRIMARY KEY,
      assignment_id BIGINT NOT NULL REFERENCES exams__group_assignment(id) ON DELETE CASCADE,
      position      INTEGER NOT NULL,
      room_id       TEXT,
      UNIQUE (assignment_id, position)
    );
    CREATE TABLE IF NOT EXISTS exams__group_assignment_member (
      assignment_id BIGINT NOT NULL REFERENCES exams__group_assignment(id) ON DELETE CASCADE,
      group_id      BIGINT NOT NULL REFERENCES exams__group_assignment_group(id) ON DELETE CASCADE,
      student_id    TEXT NOT NULL,
      PRIMARY KEY (assignment_id, student_id)
    );`,
  down: `
    DROP TABLE IF EXISTS exams__group_assignment_member;
    DROP TABLE IF EXISTS exams__group_assignment_group;
    DROP TABLE IF EXISTS exams__group_assignment;`,
};

interface AssignmentRow {
  id: string;
  label: string;
  kind: string;
  start_date: string | null;
  end_date: string | null;
  class_id: string;
  academic_year_id: string | null;
  created_at: string;
  updated_at: string;
}
const COLS = `id, label, kind, start_date::text AS start_date, end_date::text AS end_date, class_id, academic_year_id, created_at, updated_at`;

const idOf = (payload: unknown): string => {
  const id = String((payload as { id?: unknown })?.id ?? '').trim();
  if (!id) throw new Error('id is required');
  return id;
};

/** The class's students, alphabetical (French collation) — the order the groups are cut in. */
async function loadRoster(ctx: PluginExecutionContext, classId: string): Promise<Array<{ id: string; name: string }>> {
  const rosterRes = await ctx.request('classes', 'getStudents', 1, { id: classId });
  const ids = rosterRes.ok ? (((rosterRes.payload as { students?: Array<{ id: string }> }).students) ?? []).map((s) => String(s.id)) : [];
  if (!ids.length) return [];
  const names = await studentNames(ctx);
  return ids
    .map((id) => ({ id, name: names.get(id) ?? '' }))
    .sort((a, b) => a.name.localeCompare(b.name, 'fr') || a.id.localeCompare(b.id));
}

async function studentNames(ctx: PluginExecutionContext): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const res = await ctx.request('students', 'list', 1, {});
  if (res.ok) for (const s of ((res.payload as { students?: Array<{ id: string; name: string }> }).students ?? [])) names.set(String(s.id), s.name);
  return names;
}

/** Cut `n` students into `g` contiguous blocks of near-equal size (the first `n % g` blocks get one more). */
function blockSizes(n: number, g: number): number[] {
  const base = Math.floor(n / g);
  const extra = n % g;
  return Array.from({ length: g }, (_, i) => base + (i < extra ? 1 : 0));
}

function checkPeriod(start: string | null | undefined, end: string | null | undefined): void {
  if (start && end && end < start) throw new Error('endDate must not be before startDate');
}

export function registerGroupAssignments(reg: PluginRegistration): void {
  const fetchRow = (ctx: PluginExecutionContext, id: string) =>
    ctx.db.query<AssignmentRow>(`SELECT ${COLS} FROM exams__group_assignment WHERE id = $1`, [id]).then((r) => r[0] ?? null);

  async function className(ctx: PluginExecutionContext, classId: string): Promise<string | null> {
    const res = await ctx.request('classes', 'getById', 1, { id: classId });
    return res.ok ? ((res.payload as { class?: { name?: string } }).class?.name ?? null) : null;
  }

  async function toSummary(ctx: PluginExecutionContext, r: AssignmentRow, counts: { groups: number; students: number }, classNames: Map<string, string | null>): Promise<GroupAssignmentSummary> {
    if (!classNames.has(r.class_id)) classNames.set(r.class_id, await className(ctx, r.class_id));
    return {
      id: r.id,
      label: r.label,
      kind: r.kind as GroupAssignmentSummary['kind'],
      startDate: r.start_date,
      endDate: r.end_date,
      classId: r.class_id,
      className: classNames.get(r.class_id) ?? null,
      academicYearId: r.academic_year_id,
      groupCount: counts.groups,
      studentCount: counts.students,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  async function load(ctx: PluginExecutionContext, id: string): Promise<GroupAssignmentResponse | null> {
    const row = await fetchRow(ctx, id);
    if (!row) return null;
    const groups = await ctx.db.query<{ id: string; position: number; room_id: string | null }>(
      'SELECT id, position::int AS position, room_id FROM exams__group_assignment_group WHERE assignment_id = $1 ORDER BY position',
      [id],
    );
    const members = await ctx.db.query<{ group_id: string; student_id: string }>(
      'SELECT group_id, student_id FROM exams__group_assignment_member WHERE assignment_id = $1',
      [id],
    );
    const names = members.length ? await studentNames(ctx) : new Map<string, string>();
    const rooms = new Map<string, { name: string | null; capacity: number | null }>();
    for (const rid of new Set(groups.map((g) => g.room_id).filter((x): x is string => !!x))) {
      const res = await ctx.request('scheduling', 'getRoom', 1, { id: rid });
      const room = res.ok ? (res.payload as { room?: { name?: string; capacity?: number } }).room : null;
      rooms.set(rid, { name: room?.name ?? null, capacity: room?.capacity != null ? Number(room.capacity) : null });
    }
    const outGroups: GroupAssignmentGroup[] = groups.map((g) => {
      const students = members
        .filter((m) => String(m.group_id) === String(g.id))
        .map((m) => ({ studentId: String(m.student_id), studentName: names.get(String(m.student_id)) ?? null }))
        .sort((a, b) => (a.studentName ?? '').localeCompare(b.studentName ?? '', 'fr'));
      const room = g.room_id ? rooms.get(g.room_id) : undefined;
      return {
        id: String(g.id),
        position: g.position,
        roomId: g.room_id,
        roomName: room?.name ?? null,
        roomCapacity: room?.capacity ?? null,
        overCapacity: room?.capacity != null && room.capacity > 0 && students.length > room.capacity,
        students,
      };
    });
    const summary = await toSummary(ctx, row, { groups: groups.length, students: members.length }, new Map());
    const { groupCount: _g, studentCount: _s, ...base } = summary;
    return { ...base, groups: outGroups };
  }

  /** (Re)cut `roster` into groups already created for the assignment, in alphabetical blocks. */
  async function fillGroups(
    t: { query<T>(sql: string, params?: unknown[]): Promise<T[]> },
    assignmentId: string,
    groupIds: string[],
    roster: Array<{ id: string }>,
  ): Promise<void> {
    const sizes = blockSizes(roster.length, groupIds.length);
    let at = 0;
    for (let i = 0; i < groupIds.length; i++) {
      for (const s of roster.slice(at, at + sizes[i])) {
        await t.query('INSERT INTO exams__group_assignment_member (assignment_id, group_id, student_id) VALUES ($1,$2,$3)', [assignmentId, groupIds[i], s.id]);
      }
      at += sizes[i];
    }
  }

  reg.onRequest('createGroupAssignment', 1, async (payload, ctx) => {
    const parsed = CreateGroupAssignmentSchema.safeParse(payload);
    if (!parsed.success) throw new Error('label, classId and a number of groups between 1 and 40 are required');
    const p = parsed.data;
    checkPeriod(p.startDate, p.endDate);
    const roster = await loadRoster(ctx, p.classId);
    if (!roster.length) throw new Error('the class has no enrolled students');
    if (p.groupCount > roster.length) throw new Error(`there are only ${roster.length} students for ${p.groupCount} groups`);
    const id = await ctx.tx(async (t) => {
      const rows = await t.query<{ id: string }>(
        `INSERT INTO exams__group_assignment (label, kind, start_date, end_date, class_id, academic_year_id)
         VALUES ($1,$2,$3::date,$4::date,$5,$6) RETURNING id`,
        [p.label, p.kind, p.startDate ?? null, p.endDate ?? null, p.classId, p.academicYearId ?? null],
      );
      const groupIds: string[] = [];
      for (let pos = 1; pos <= p.groupCount; pos++) {
        const g = await t.query<{ id: string }>('INSERT INTO exams__group_assignment_group (assignment_id, position) VALUES ($1,$2) RETURNING id', [rows[0].id, pos]);
        groupIds.push(String(g[0].id));
      }
      await fillGroups(t, rows[0].id, groupIds, roster);
      t.emit('exams.group.assigned', 1, { assignmentId: String(rows[0].id) });
      return rows[0].id;
    });
    ctx.logger.info('group assignment created', { id, groups: p.groupCount, students: roster.length });
    return { assignment: await load(ctx, id) };
  });

  reg.onRequest('listGroupAssignments', 1, async (payload, ctx) => {
    const f = (payload ?? {}) as { classId?: unknown; academicYearId?: unknown };
    const params: unknown[] = [];
    const where: string[] = [];
    if (f.classId) { params.push(String(f.classId)); where.push(`class_id = $${params.length}`); }
    if (f.academicYearId) { params.push(String(f.academicYearId)); where.push(`academic_year_id = $${params.length}`); }
    const rows = await ctx.db.query<AssignmentRow & { groups: number; students: number }>(
      `SELECT ${COLS},
              (SELECT COUNT(*)::int FROM exams__group_assignment_group g WHERE g.assignment_id = a.id) AS groups,
              (SELECT COUNT(*)::int FROM exams__group_assignment_member m WHERE m.assignment_id = a.id) AS students
         FROM exams__group_assignment a
         ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
        ORDER BY COALESCE(start_date, created_at::date) DESC, id DESC`,
      params,
    );
    const names = new Map<string, string | null>();
    const assignments: GroupAssignmentSummary[] = [];
    for (const r of rows) assignments.push(await toSummary(ctx, r, { groups: r.groups, students: r.students }, names));
    return { assignments };
  });

  reg.onRequest('getGroupAssignment', 1, async (payload, ctx) => {
    const a = await load(ctx, idOf(payload));
    if (!a) throw new Error('group assignment not found');
    return { assignment: a };
  });

  reg.onRequest('updateGroupAssignment', 1, async (payload, ctx) => {
    const parsed = UpdateGroupAssignmentSchema.safeParse(payload);
    if (!parsed.success) throw new Error('at least one field is required');
    const p = parsed.data;
    const cur = await fetchRow(ctx, p.id);
    if (!cur) throw new Error('group assignment not found');
    checkPeriod(p.startDate !== undefined ? p.startDate : cur.start_date, p.endDate !== undefined ? p.endDate : cur.end_date);
    await ctx.tx(async (t) => {
      await t.query(
        `UPDATE exams__group_assignment
            SET label = COALESCE($2, label),
                kind = COALESCE($3, kind),
                start_date = CASE WHEN $4::boolean THEN $5::date ELSE start_date END,
                end_date = CASE WHEN $6::boolean THEN $7::date ELSE end_date END,
                updated_at = now()
          WHERE id = $1`,
        [p.id, p.label ?? null, p.kind ?? null, p.startDate !== undefined, p.startDate ?? null, p.endDate !== undefined, p.endDate ?? null],
      );
    });
    return { assignment: await load(ctx, p.id) };
  });

  // "Saisie nombre des groupes": re-cut the class into a new number of groups. Rooms stay with their
  // group NUMBER where that number still exists; students are re-split alphabetically from the
  // class's current roster (so late enrolments are picked up).
  reg.onRequest('resplitGroupAssignment', 1, async (payload, ctx) => {
    const parsed = ResplitGroupAssignmentSchema.safeParse(payload);
    if (!parsed.success) throw new Error('id and a number of groups between 1 and 40 are required');
    const { id, groupCount } = parsed.data;
    const row = await fetchRow(ctx, id);
    if (!row) throw new Error('group assignment not found');
    const roster = await loadRoster(ctx, row.class_id);
    if (!roster.length) throw new Error('the class has no enrolled students');
    if (groupCount > roster.length) throw new Error(`there are only ${roster.length} students for ${groupCount} groups`);
    const rooms = new Map<number, string | null>(
      (await ctx.db.query<{ position: number; room_id: string | null }>('SELECT position::int AS position, room_id FROM exams__group_assignment_group WHERE assignment_id = $1', [id]))
        .map((g) => [g.position, g.room_id]),
    );
    await ctx.tx(async (t) => {
      await t.query('DELETE FROM exams__group_assignment_member WHERE assignment_id = $1', [id]);
      await t.query('DELETE FROM exams__group_assignment_group WHERE assignment_id = $1', [id]);
      const groupIds: string[] = [];
      for (let pos = 1; pos <= groupCount; pos++) {
        const g = await t.query<{ id: string }>(
          'INSERT INTO exams__group_assignment_group (assignment_id, position, room_id) VALUES ($1,$2,$3) RETURNING id',
          [id, pos, rooms.get(pos) ?? null],
        );
        groupIds.push(String(g[0].id));
      }
      await fillGroups(t, id, groupIds, roster);
      await t.query('UPDATE exams__group_assignment SET updated_at = now() WHERE id = $1', [id]);
      t.emit('exams.group.assigned', 1, { assignmentId: id });
    });
    return { assignment: await load(ctx, id) };
  });

  reg.onRequest('setGroupRoom', 1, async (payload, ctx) => {
    const parsed = SetGroupRoomSchema.safeParse(payload);
    if (!parsed.success) throw new Error('id and groupId are required');
    const { id, groupId, roomId } = parsed.data;
    if (roomId) {
      const res = await ctx.request('scheduling', 'getRoom', 1, { id: roomId });
      if (!res.ok || !(res.payload as { room?: unknown }).room) throw new Error('room not found');
    }
    await ctx.tx(async (t) => {
      const rows = await t.query<{ id: string }>(
        'UPDATE exams__group_assignment_group SET room_id = $3 WHERE id = $2 AND assignment_id = $1 RETURNING id',
        [id, groupId, roomId],
      );
      if (!rows[0]) throw new Error('group not found');
      await t.query('UPDATE exams__group_assignment SET updated_at = now() WHERE id = $1', [id]);
      t.emit('exams.group.assigned', 1, { assignmentId: id, groupId });
    });
    return { assignment: await load(ctx, id) };
  });

  reg.onRequest('moveGroupStudent', 1, async (payload, ctx) => {
    const parsed = MoveGroupStudentSchema.safeParse(payload);
    if (!parsed.success) throw new Error('id, studentId and groupId are required');
    const { id, studentId, groupId } = parsed.data;
    await ctx.tx(async (t) => {
      const group = await t.query<{ id: string }>('SELECT id FROM exams__group_assignment_group WHERE id = $2 AND assignment_id = $1', [id, groupId]);
      if (!group[0]) throw new Error('group not found');
      const moved = await t.query<{ student_id: string }>(
        'UPDATE exams__group_assignment_member SET group_id = $3 WHERE assignment_id = $1 AND student_id = $2 RETURNING student_id',
        [id, studentId, groupId],
      );
      if (!moved[0]) throw new Error('student not found in this assignment');
      await t.query('UPDATE exams__group_assignment SET updated_at = now() WHERE id = $1', [id]);
      t.emit('exams.group.assigned', 1, { assignmentId: id, studentId });
    });
    return { assignment: await load(ctx, id) };
  });

  reg.onRequest('deleteGroupAssignment', 1, async (payload, ctx) => {
    const id = idOf(payload);
    await ctx.tx(async (t) => {
      const rows = await t.query<{ id: string }>('DELETE FROM exams__group_assignment WHERE id = $1 RETURNING id', [id]);
      if (!rows[0]) throw new Error('group assignment not found');
    });
    ctx.logger.info('group assignment deleted', { id });
    return { id, deleted: true };
  });
}
