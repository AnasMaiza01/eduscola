import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  LmsMappingResponse,
  LmsPendingUser,
  LmsSyncStatus,
  UpsertLmsMappingSchema,
  LmsCourseMappingResponse,
  LmsPendingCourse,
  UpsertLmsCourseMappingSchema,
  LmsEnrollmentMappingResponse,
  LmsEnrollmentRole,
  LmsSyncLogResponse,
  LmsSyncLogType,
  LmsSyncLogAction,
  LmsSyncLogStatus,
  LmsGradeSyncResponse,
  LmsDashboardResponse,
} from '@eduscola/contracts';

/**
 * LMS (Moodle) — local↔Moodle user mappings + sync state (iteam/Audexy parity).
 *
 * The plugin is DATA ONLY: which local users map to which Moodle accounts and
 * whether they're synced. The network calls to the Moodle web services happen
 * in the GATEWAY (LmsController) when MOODLE_URL / MOODLE_WS_TOKEN are set —
 * so this plugin works identically with or without a live Moodle.
 * pendingUsers aggregates teachers + students over the bus and subtracts the
 * already-mapped emails. Isolation is by SCHEMA: t_<tenant>.lms__user_mapping.
 */

interface MappingRow {
  id: string;
  local_email: string;
  role: 'teacher' | 'student';
  moodle_user_id: string | null;
  moodle_username: string | null;
  sync_status: LmsSyncStatus;
  synced_at: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
}

const toMapping = (r: MappingRow): LmsMappingResponse => ({
  id: r.id,
  localEmail: r.local_email,
  role: r.role,
  moodleUserId: r.moodle_user_id,
  moodleUsername: r.moodle_username,
  syncStatus: r.sync_status,
  syncedAt: r.synced_at,
  error: r.error,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

interface CourseMappingRow {
  id: string;
  class_id: string;
  moodle_course_id: string | null;
  shortname: string | null;
  fullname: string | null;
  sync_status: LmsSyncStatus;
  synced_at: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
}

interface EnrollmentMappingRow {
  id: string;
  class_id: string;
  local_email: string;
  moodle_course_id: string | null;
  moodle_user_id: string | null;
  role: LmsEnrollmentRole;
  sync_status: LmsSyncStatus;
  synced_at: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
}

interface SyncLogRow {
  id: string;
  type: LmsSyncLogType;
  action: LmsSyncLogAction;
  status: LmsSyncLogStatus;
  details: Record<string, unknown> | null;
  error: string | null;
  created_at: string;
}

interface GradeSyncRow {
  id: string;
  class_id: string;
  local_email: string;
  moodle_grade_item_id: string;
  item_name: string | null;
  value: number;
  grade_id: string | null;
  synced_at: string;
}

const toSyncLog = (r: SyncLogRow): LmsSyncLogResponse => ({
  id: r.id,
  type: r.type,
  action: r.action,
  status: r.status,
  details: r.details,
  error: r.error,
  createdAt: r.created_at,
});

const toGradeSync = (r: GradeSyncRow): LmsGradeSyncResponse => ({
  id: r.id,
  classId: r.class_id,
  localEmail: r.local_email,
  moodleGradeItemId: r.moodle_grade_item_id,
  itemName: r.item_name,
  value: r.value,
  gradeId: r.grade_id,
  syncedAt: r.synced_at,
});

const lms: PluginModule = {
  manifest: {
    id: 'lms',
    name: 'LMS Integration',
    version: '0.1.0',
    dependencies: [],
    data: { namespace: 'lms' },
    publishes: [
      { type: 'lms.mapping.created', version: 1 },
      { type: 'lms.mapping.synced', version: 1 },
      { type: 'lms.course-mapping.created', version: 1 },
      { type: 'lms.course-mapping.synced', version: 1 },
      { type: 'lms.enrollment.synced', version: 1 },
      { type: 'lms.grade.synced', version: 1 },
    ],
    subscribes: [],
    rpc: [
      { operation: 'upsertMapping', version: 1 },
      { operation: 'listMappings', version: 1 },
      { operation: 'getByEmail', version: 1 },
      { operation: 'markSynced', version: 1 },
      { operation: 'markFailed', version: 1 },
      { operation: 'deleteMapping', version: 1 },
      { operation: 'pendingUsers', version: 1 },
      { operation: 'upsertCourseMapping', version: 1 },
      { operation: 'listCourseMappings', version: 1 },
      { operation: 'markCourseSynced', version: 1 },
      { operation: 'markCourseFailed', version: 1 },
      { operation: 'deleteCourseMapping', version: 1 },
      { operation: 'pendingCourses', version: 1 },
      { operation: 'upsertEnrollmentMapping', version: 1 },
      { operation: 'listEnrollmentMappings', version: 1 },
      { operation: 'markEnrollmentSynced', version: 1 },
      { operation: 'markEnrollmentFailed', version: 1 },
      { operation: 'pendingEnrollments', version: 1 },
      { operation: 'appendSyncLog', version: 1 },
      { operation: 'listSyncLogs', version: 1 },
      { operation: 'getGradeSync', version: 1 },
      { operation: 'recordGradeSync', version: 1 },
      { operation: 'listGradeSyncs', version: 1 },
      { operation: 'getDashboardStats', version: 1 },
    ],
    entitlement: 'lms',
    migrations: [
      {
        id: '0001_lms_mapping',
        up: `
          CREATE TABLE IF NOT EXISTS lms__user_mapping (
            id              BIGSERIAL PRIMARY KEY,
            local_email     TEXT NOT NULL,
            role            TEXT NOT NULL,
            moodle_user_id  TEXT,
            moodle_username TEXT,
            sync_status     TEXT NOT NULL DEFAULT 'pending',
            synced_at       TIMESTAMPTZ,
            error           TEXT,
            created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
            UNIQUE (local_email)
          );`,
        down: 'DROP TABLE IF EXISTS lms__user_mapping;',
      },
      {
        // Classes (not the curriculum-catalogue `courses` plugin) are the
        // syncable unit — a class already has a teacher, a date range and a
        // roster (classes.getStudents), exactly what a Moodle course needs.
        id: '0002_lms_course_mapping',
        up: `
          CREATE TABLE IF NOT EXISTS lms__course_mapping (
            id               BIGSERIAL PRIMARY KEY,
            class_id         TEXT NOT NULL,
            moodle_course_id TEXT,
            shortname        TEXT,
            fullname         TEXT,
            sync_status      TEXT NOT NULL DEFAULT 'pending',
            synced_at        TIMESTAMPTZ,
            error            TEXT,
            created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
            UNIQUE (class_id)
          );`,
        down: 'DROP TABLE IF EXISTS lms__course_mapping;',
      },
      {
        id: '0003_lms_enrollment_mapping',
        up: `
          CREATE TABLE IF NOT EXISTS lms__enrollment_mapping (
            id               BIGSERIAL PRIMARY KEY,
            class_id         TEXT NOT NULL,
            local_email      TEXT NOT NULL,
            moodle_course_id TEXT,
            moodle_user_id   TEXT,
            role             TEXT NOT NULL DEFAULT 'student',
            sync_status      TEXT NOT NULL DEFAULT 'pending',
            synced_at        TIMESTAMPTZ,
            error            TEXT,
            created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
            UNIQUE (class_id, local_email)
          );`,
        down: 'DROP TABLE IF EXISTS lms__enrollment_mapping;',
      },
      {
        // A durable history of every sync attempt (user/course/enrollment/
        // grade) — replaces the old single-overwritable `error` column as the
        // audit trail the Administration tab's "sync logs" view needs.
        id: '0004_lms_sync_log',
        up: `
          CREATE TABLE IF NOT EXISTS lms__sync_log (
            id         BIGSERIAL PRIMARY KEY,
            type       TEXT NOT NULL,
            action     TEXT NOT NULL,
            status     TEXT NOT NULL,
            details    JSONB,
            error      TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE INDEX IF NOT EXISTS idx_lms__sync_log_created ON lms__sync_log (created_at DESC);`,
        down: 'DROP TABLE IF EXISTS lms__sync_log;',
      },
      {
        // Makes grade-sync-back idempotent: re-running "sync grades" must not
        // create a duplicate EduScola grade row for a Moodle grade item
        // already imported for that student.
        id: '0005_lms_grade_sync',
        up: `
          CREATE TABLE IF NOT EXISTS lms__grade_sync (
            id                   BIGSERIAL PRIMARY KEY,
            class_id             TEXT NOT NULL,
            local_email          TEXT NOT NULL,
            moodle_grade_item_id TEXT NOT NULL,
            item_name            TEXT,
            value                NUMERIC NOT NULL,
            grade_id             TEXT,
            synced_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
            UNIQUE (class_id, local_email, moodle_grade_item_id)
          );`,
        down: 'DROP TABLE IF EXISTS lms__grade_sync;',
      },
    ],
  },

  register(reg: PluginRegistration): void {
    const fetchRow = async (ctx: PluginExecutionContext, id: string): Promise<MappingRow | null> =>
      (await ctx.db.query<MappingRow>('SELECT * FROM lms__user_mapping WHERE id = $1', [id]))[0] ?? null;

    reg.onRequest('upsertMapping', 1, async (payload, ctx) => {
      const parsed = UpsertLmsMappingSchema.safeParse(payload);
      if (!parsed.success) throw new Error('localEmail and role (teacher|student) are required');
      const p = parsed.data;
      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO lms__user_mapping (local_email, role, moodle_user_id, moodle_username, sync_status)
           VALUES ($1,$2,$3,$4, CASE WHEN $3::text IS NULL THEN 'pending' ELSE 'synced' END)
           ON CONFLICT (local_email) DO UPDATE
             SET role = EXCLUDED.role,
                 moodle_user_id = COALESCE(EXCLUDED.moodle_user_id, lms__user_mapping.moodle_user_id),
                 moodle_username = COALESCE(EXCLUDED.moodle_username, lms__user_mapping.moodle_username),
                 updated_at = now()
           RETURNING id`,
          [p.localEmail.toLowerCase(), p.role, p.moodleUserId ?? null, p.moodleUsername ?? null],
        );
        t.emit('lms.mapping.created', 1, { id: rows[0].id, localEmail: p.localEmail.toLowerCase() });
        return rows[0].id;
      });
      return { mapping: toMapping((await fetchRow(ctx, id))!) };
    });

    reg.onRequest('listMappings', 1, async (payload, ctx) => {
      const status = String((payload as { status?: unknown }).status ?? '').trim();
      const rows = status
        ? await ctx.db.query<MappingRow>('SELECT * FROM lms__user_mapping WHERE sync_status = $1 ORDER BY id DESC', [status])
        : await ctx.db.query<MappingRow>('SELECT * FROM lms__user_mapping ORDER BY id DESC');
      return { mappings: rows.map(toMapping) };
    });

    reg.onRequest('getByEmail', 1, async (payload, ctx) => {
      const email = String((payload as { email?: unknown }).email ?? '').trim().toLowerCase();
      if (!email) throw new Error('email is required');
      const rows = await ctx.db.query<MappingRow>('SELECT * FROM lms__user_mapping WHERE local_email = $1', [email]);
      return { mapping: rows[0] ? toMapping(rows[0]) : null };
    });

    reg.onRequest('markSynced', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      const moodleUserId = String((payload as { moodleUserId?: unknown }).moodleUserId ?? '').trim();
      const moodleUsername = String((payload as { moodleUsername?: unknown }).moodleUsername ?? '').trim() || null;
      if (!id || !moodleUserId) throw new Error('id and moodleUserId are required');
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE lms__user_mapping
              SET moodle_user_id = $2, moodle_username = COALESCE($3, moodle_username),
                  sync_status = 'synced', synced_at = now(), error = NULL, updated_at = now()
            WHERE id = $1 RETURNING id`,
          [id, moodleUserId, moodleUsername],
        );
        if (!rows[0]) throw new Error('mapping not found');
        t.emit('lms.mapping.synced', 1, { id, moodleUserId });
      });
      return { mapping: toMapping((await fetchRow(ctx, id))!) };
    });

    reg.onRequest('markFailed', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      const error = String((payload as { error?: unknown }).error ?? 'sync failed');
      if (!id) throw new Error('id is required');
      const rows = await ctx.db.query<{ id: string }>(
        `UPDATE lms__user_mapping SET sync_status = 'failed', error = $2, updated_at = now() WHERE id = $1 RETURNING id`,
        [id, error],
      );
      if (!rows[0]) throw new Error('mapping not found');
      return { mapping: toMapping((await fetchRow(ctx, id))!) };
    });

    reg.onRequest('deleteMapping', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const rows = await ctx.db.query<{ id: string }>('DELETE FROM lms__user_mapping WHERE id = $1 RETURNING id', [id]);
      if (!rows[0]) throw new Error('mapping not found');
      return { id, deleted: true };
    });

    // Teachers + students (over the bus) with no SYNCED mapping yet — a
    // 'failed' row surfaces here too, so "Sync all" naturally retries it
    // instead of silently dropping out of the pending list forever.
    reg.onRequest('pendingUsers', 1, async (_payload, ctx) => {
      const mapped = new Set(
        (await ctx.db.query<{ local_email: string }>(`SELECT local_email FROM lms__user_mapping WHERE sync_status = 'synced'`)).map((r) => r.local_email),
      );
      const pending: LmsPendingUser[] = [];
      const pull = async (plugin: string, key: string, kind: 'teacher' | 'student') => {
        const res = await ctx.request(plugin, 'list', 1, {});
        if (!res.ok) return;
        for (const row of ((res.payload as Record<string, Array<{ name?: string; email?: string }>>)[key] ?? [])) {
          const email = String(row.email ?? '').toLowerCase();
          if (email && !mapped.has(email)) pending.push({ email, name: row.name ?? email, kind });
        }
      };
      await pull('teachers', 'teachers', 'teacher');
      await pull('students', 'students', 'student');
      return { pending };
    });

    // ------------------------------------------------- Course mappings ------

    const fetchCourseRow = async (ctx: PluginExecutionContext, id: string): Promise<CourseMappingRow | null> =>
      (await ctx.db.query<CourseMappingRow>('SELECT * FROM lms__course_mapping WHERE id = $1', [id]))[0] ?? null;

    const resolveCourseMappings = async (ctx: PluginExecutionContext, rows: CourseMappingRow[]): Promise<LmsCourseMappingResponse[]> => {
      const namesById = new Map<string, string>();
      for (const classId of new Set(rows.map((r) => r.class_id))) {
        const res = await ctx.request('classes', 'getById', 1, { id: classId });
        if (res.ok) {
          const cls = (res.payload as { class?: { name?: string } }).class;
          if (cls?.name) namesById.set(classId, cls.name);
        }
      }
      return rows.map((r) => ({
        id: r.id,
        classId: r.class_id,
        className: namesById.get(r.class_id) ?? null,
        moodleCourseId: r.moodle_course_id,
        shortname: r.shortname,
        fullname: r.fullname,
        syncStatus: r.sync_status,
        syncedAt: r.synced_at,
        error: r.error,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));
    };

    reg.onRequest('upsertCourseMapping', 1, async (payload, ctx) => {
      const parsed = UpsertLmsCourseMappingSchema.safeParse(payload);
      if (!parsed.success) throw new Error('classId is required');
      const p = parsed.data;
      const clsRes = await ctx.request('classes', 'getById', 1, { id: p.classId });
      if (!clsRes.ok || !(clsRes.payload as { class?: unknown }).class) throw new Error('class not found');
      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO lms__course_mapping (class_id, moodle_course_id, shortname, fullname, sync_status)
           VALUES ($1,$2,$3,$4, CASE WHEN $2::text IS NULL THEN 'pending' ELSE 'synced' END)
           ON CONFLICT (class_id) DO UPDATE
             SET moodle_course_id = COALESCE(EXCLUDED.moodle_course_id, lms__course_mapping.moodle_course_id),
                 shortname = COALESCE(EXCLUDED.shortname, lms__course_mapping.shortname),
                 fullname = COALESCE(EXCLUDED.fullname, lms__course_mapping.fullname),
                 updated_at = now()
           RETURNING id`,
          [p.classId, p.moodleCourseId ?? null, p.shortname ?? null, p.fullname ?? null],
        );
        t.emit('lms.course-mapping.created', 1, { id: rows[0].id, classId: p.classId });
        return rows[0].id;
      });
      return { courseMapping: (await resolveCourseMappings(ctx, [(await fetchCourseRow(ctx, id))!]))[0] };
    });

    reg.onRequest('listCourseMappings', 1, async (payload, ctx) => {
      const status = String((payload as { status?: unknown })?.status ?? '').trim();
      const rows = status
        ? await ctx.db.query<CourseMappingRow>('SELECT * FROM lms__course_mapping WHERE sync_status = $1 ORDER BY id DESC', [status])
        : await ctx.db.query<CourseMappingRow>('SELECT * FROM lms__course_mapping ORDER BY id DESC');
      return { courseMappings: await resolveCourseMappings(ctx, rows) };
    });

    reg.onRequest('markCourseSynced', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      const moodleCourseId = String((payload as { moodleCourseId?: unknown }).moodleCourseId ?? '').trim();
      const shortname = String((payload as { shortname?: unknown }).shortname ?? '').trim() || null;
      const fullname = String((payload as { fullname?: unknown }).fullname ?? '').trim() || null;
      if (!id || !moodleCourseId) throw new Error('id and moodleCourseId are required');
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE lms__course_mapping
              SET moodle_course_id = $2, shortname = COALESCE($3, shortname), fullname = COALESCE($4, fullname),
                  sync_status = 'synced', synced_at = now(), error = NULL, updated_at = now()
            WHERE id = $1 RETURNING id`,
          [id, moodleCourseId, shortname, fullname],
        );
        if (!rows[0]) throw new Error('course mapping not found');
        t.emit('lms.course-mapping.synced', 1, { id, moodleCourseId });
      });
      return { courseMapping: (await resolveCourseMappings(ctx, [(await fetchCourseRow(ctx, id))!]))[0] };
    });

    reg.onRequest('markCourseFailed', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      const error = String((payload as { error?: unknown }).error ?? 'sync failed');
      if (!id) throw new Error('id is required');
      const rows = await ctx.db.query<{ id: string }>(
        `UPDATE lms__course_mapping SET sync_status = 'failed', error = $2, updated_at = now() WHERE id = $1 RETURNING id`,
        [id, error],
      );
      if (!rows[0]) throw new Error('course mapping not found');
      return { courseMapping: (await resolveCourseMappings(ctx, [(await fetchCourseRow(ctx, id))!]))[0] };
    });

    reg.onRequest('deleteCourseMapping', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const rows = await ctx.db.query<{ id: string }>('DELETE FROM lms__course_mapping WHERE id = $1 RETURNING id', [id]);
      if (!rows[0]) throw new Error('course mapping not found');
      return { id, deleted: true };
    });

    // Classes with no SYNCED course mapping yet (same retry-friendly rule as pendingUsers).
    reg.onRequest('pendingCourses', 1, async (_payload, ctx) => {
      const mapped = new Set(
        (await ctx.db.query<{ class_id: string }>(`SELECT class_id FROM lms__course_mapping WHERE sync_status = 'synced'`)).map((r) => r.class_id),
      );
      const res = await ctx.request('classes', 'list', 1, {});
      const pending: LmsPendingCourse[] = [];
      if (res.ok) {
        for (const cls of ((res.payload as { classes?: Array<{ id: string; name?: string }> }).classes ?? [])) {
          if (!mapped.has(String(cls.id))) pending.push({ classId: String(cls.id), className: cls.name ?? String(cls.id) });
        }
      }
      return { pending };
    });

    // ---------------------------------------------- Enrollment mappings -----

    const fetchEnrollmentRow = async (ctx: PluginExecutionContext, id: string): Promise<EnrollmentMappingRow | null> =>
      (await ctx.db.query<EnrollmentMappingRow>('SELECT * FROM lms__enrollment_mapping WHERE id = $1', [id]))[0] ?? null;

    const toEnrollmentMapping = (r: EnrollmentMappingRow): LmsEnrollmentMappingResponse => ({
      id: r.id,
      classId: r.class_id,
      localEmail: r.local_email,
      moodleCourseId: r.moodle_course_id ?? '',
      moodleUserId: r.moodle_user_id,
      role: r.role,
      syncStatus: r.sync_status,
      syncedAt: r.synced_at,
      error: r.error,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    });

    reg.onRequest('upsertEnrollmentMapping', 1, async (payload, ctx) => {
      const p = payload as { classId?: unknown; localEmail?: unknown; role?: unknown; moodleCourseId?: unknown; moodleUserId?: unknown };
      const classId = String(p.classId ?? '').trim();
      const localEmail = String(p.localEmail ?? '').trim().toLowerCase();
      const role = (String(p.role ?? 'student').trim() || 'student') as LmsEnrollmentRole;
      if (!classId || !localEmail) throw new Error('classId and localEmail are required');
      const moodleCourseId = String(p.moodleCourseId ?? '').trim() || null;
      const moodleUserId = String(p.moodleUserId ?? '').trim() || null;
      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO lms__enrollment_mapping (class_id, local_email, role, moodle_course_id, moodle_user_id, sync_status)
           VALUES ($1,$2,$3,$4,$5, CASE WHEN $5::text IS NULL THEN 'pending' ELSE 'synced' END)
           ON CONFLICT (class_id, local_email) DO UPDATE
             SET role = EXCLUDED.role,
                 moodle_course_id = COALESCE(EXCLUDED.moodle_course_id, lms__enrollment_mapping.moodle_course_id),
                 moodle_user_id = COALESCE(EXCLUDED.moodle_user_id, lms__enrollment_mapping.moodle_user_id),
                 updated_at = now()
           RETURNING id`,
          [classId, localEmail, role, moodleCourseId, moodleUserId],
        );
        return rows[0].id;
      });
      return { enrollmentMapping: toEnrollmentMapping((await fetchEnrollmentRow(ctx, id))!) };
    });

    reg.onRequest('listEnrollmentMappings', 1, async (payload, ctx) => {
      const p = (payload ?? {}) as { classId?: unknown; status?: unknown };
      const where: string[] = [];
      const params: unknown[] = [];
      if (p.classId != null && String(p.classId).trim()) { params.push(String(p.classId).trim()); where.push(`class_id = $${params.length}`); }
      if (typeof p.status === 'string' && p.status.trim()) { params.push(p.status.trim()); where.push(`sync_status = $${params.length}`); }
      const sql = `SELECT * FROM lms__enrollment_mapping ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC`;
      const rows = await ctx.db.query<EnrollmentMappingRow>(sql, params);
      return { enrollmentMappings: rows.map(toEnrollmentMapping) };
    });

    reg.onRequest('markEnrollmentSynced', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      const moodleUserId = String((payload as { moodleUserId?: unknown }).moodleUserId ?? '').trim() || null;
      if (!id) throw new Error('id is required');
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE lms__enrollment_mapping
              SET sync_status = 'synced', moodle_user_id = COALESCE($2, moodle_user_id), synced_at = now(), error = NULL, updated_at = now()
            WHERE id = $1 RETURNING id`,
          [id, moodleUserId],
        );
        if (!rows[0]) throw new Error('enrollment mapping not found');
        t.emit('lms.enrollment.synced', 1, { id });
      });
      return { enrollmentMapping: toEnrollmentMapping((await fetchEnrollmentRow(ctx, id))!) };
    });

    reg.onRequest('markEnrollmentFailed', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      const error = String((payload as { error?: unknown }).error ?? 'sync failed');
      if (!id) throw new Error('id is required');
      const rows = await ctx.db.query<{ id: string }>(
        `UPDATE lms__enrollment_mapping SET sync_status = 'failed', error = $2, updated_at = now() WHERE id = $1 RETURNING id`,
        [id, error],
      );
      if (!rows[0]) throw new Error('enrollment mapping not found');
      return { enrollmentMapping: toEnrollmentMapping((await fetchEnrollmentRow(ctx, id))!) };
    });

    // The roster of a class (students + its teacher) not yet SYNCED for that class.
    reg.onRequest('pendingEnrollments', 1, async (payload, ctx) => {
      const classId = String((payload as { classId?: unknown })?.classId ?? '').trim();
      if (!classId) throw new Error('classId is required');
      const already = new Set(
        (await ctx.db.query<{ local_email: string }>(
          `SELECT local_email FROM lms__enrollment_mapping WHERE class_id = $1 AND sync_status = 'synced'`,
          [classId],
        )).map((r) => r.local_email),
      );
      const candidates: Array<{ email: string; name: string; role: LmsEnrollmentRole }> = [];
      const rosterRes = await ctx.request('classes', 'getStudents', 1, { id: classId });
      if (rosterRes.ok) {
        for (const s of ((rosterRes.payload as { students?: Array<{ email?: string; name?: string }> }).students ?? [])) {
          const email = String(s.email ?? '').toLowerCase();
          if (email && !already.has(email)) candidates.push({ email, name: s.name ?? email, role: 'student' });
        }
      }
      const clsRes = await ctx.request('classes', 'getById', 1, { id: classId });
      if (clsRes.ok) {
        const teacherId = (clsRes.payload as { class?: { teacher_id?: string } }).class?.teacher_id;
        if (teacherId) {
          const tRes = await ctx.request('teachers', 'getById', 1, { id: teacherId });
          const teacher = tRes.ok ? (tRes.payload as { teacher?: { email?: string; name?: string } }).teacher : null;
          const email = String(teacher?.email ?? '').toLowerCase();
          if (email && !already.has(email)) candidates.push({ email, name: teacher?.name ?? email, role: 'editingteacher' });
        }
      }
      return { pending: candidates };
    });

    // --------------------------------------------------------- Sync log -----

    reg.onRequest('appendSyncLog', 1, async (payload, ctx) => {
      const p = payload as { type?: unknown; action?: unknown; status?: unknown; details?: unknown; error?: unknown };
      const type = String(p.type ?? '').trim();
      const action = String(p.action ?? '').trim();
      const status = String(p.status ?? '').trim();
      if (!type || !action || !status) throw new Error('type, action and status are required');
      const rows = await ctx.db.query<{ id: string }>(
        `INSERT INTO lms__sync_log (type, action, status, details, error) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [type, action, status, p.details ? JSON.stringify(p.details) : null, p.error ? String(p.error) : null],
      );
      return { id: rows[0].id };
    });

    reg.onRequest('listSyncLogs', 1, async (payload, ctx) => {
      const p = (payload ?? {}) as { type?: unknown; status?: unknown; limit?: unknown };
      const where: string[] = [];
      const params: unknown[] = [];
      if (typeof p.type === 'string' && p.type.trim()) { params.push(p.type.trim()); where.push(`type = $${params.length}`); }
      if (typeof p.status === 'string' && p.status.trim()) { params.push(p.status.trim()); where.push(`status = $${params.length}`); }
      const limit = Math.min(200, Math.max(1, Number(p.limit) || 50));
      params.push(limit);
      const sql = `SELECT * FROM lms__sync_log ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC LIMIT $${params.length}`;
      const rows = await ctx.db.query<SyncLogRow>(sql, params);
      return { logs: rows.map(toSyncLog) };
    });

    // -------------------------------------------------------- Grade sync ----

    reg.onRequest('getGradeSync', 1, async (payload, ctx) => {
      const p = payload as { classId?: unknown; localEmail?: unknown; moodleGradeItemId?: unknown };
      const classId = String(p.classId ?? '').trim();
      const localEmail = String(p.localEmail ?? '').trim().toLowerCase();
      const moodleGradeItemId = String(p.moodleGradeItemId ?? '').trim();
      if (!classId || !localEmail || !moodleGradeItemId) throw new Error('classId, localEmail and moodleGradeItemId are required');
      const rows = await ctx.db.query<GradeSyncRow>(
        `SELECT * FROM lms__grade_sync WHERE class_id = $1 AND local_email = $2 AND moodle_grade_item_id = $3`,
        [classId, localEmail, moodleGradeItemId],
      );
      return { gradeSync: rows[0] ? toGradeSync(rows[0]) : null };
    });

    reg.onRequest('recordGradeSync', 1, async (payload, ctx) => {
      const p = payload as { classId?: unknown; localEmail?: unknown; moodleGradeItemId?: unknown; itemName?: unknown; value?: unknown; gradeId?: unknown };
      const classId = String(p.classId ?? '').trim();
      const localEmail = String(p.localEmail ?? '').trim().toLowerCase();
      const moodleGradeItemId = String(p.moodleGradeItemId ?? '').trim();
      const value = Number(p.value);
      if (!classId || !localEmail || !moodleGradeItemId || !Number.isFinite(value)) {
        throw new Error('classId, localEmail, moodleGradeItemId and a numeric value are required');
      }
      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO lms__grade_sync (class_id, local_email, moodle_grade_item_id, item_name, value, grade_id)
           VALUES ($1,$2,$3,$4,$5,$6)
           ON CONFLICT (class_id, local_email, moodle_grade_item_id) DO UPDATE
             SET value = EXCLUDED.value, item_name = COALESCE(EXCLUDED.item_name, lms__grade_sync.item_name),
                 grade_id = COALESCE(EXCLUDED.grade_id, lms__grade_sync.grade_id), synced_at = now()
           RETURNING id`,
          [classId, localEmail, moodleGradeItemId, p.itemName ? String(p.itemName) : null, value, p.gradeId ? String(p.gradeId) : null],
        );
        t.emit('lms.grade.synced', 1, { classId, localEmail, moodleGradeItemId });
        return rows[0].id;
      });
      const row = (await ctx.db.query<GradeSyncRow>(`SELECT * FROM lms__grade_sync WHERE id = $1`, [id]))[0];
      return { gradeSync: toGradeSync(row) };
    });

    reg.onRequest('listGradeSyncs', 1, async (payload, ctx) => {
      const classId = String((payload as { classId?: unknown })?.classId ?? '').trim();
      const rows = classId
        ? await ctx.db.query<GradeSyncRow>(`SELECT * FROM lms__grade_sync WHERE class_id = $1 ORDER BY synced_at DESC`, [classId])
        : await ctx.db.query<GradeSyncRow>(`SELECT * FROM lms__grade_sync ORDER BY synced_at DESC LIMIT 100`);
      return { gradeSyncs: rows.map(toGradeSync) };
    });

    // --------------------------------------------------------- Dashboard ----

    reg.onRequest('getDashboardStats', 1, async (_payload, ctx) => {
      const countBy = async (table: string) => {
        const rows = await ctx.db.query<{ total: number; synced: number; pending: number; failed: number }>(
          `SELECT count(*)::int AS total,
                  count(*) FILTER (WHERE sync_status = 'synced')::int AS synced,
                  count(*) FILTER (WHERE sync_status = 'pending')::int AS pending,
                  count(*) FILTER (WHERE sync_status = 'failed')::int AS failed
             FROM ${table}`,
        );
        const r = rows[0];
        return { total: r?.total ?? 0, synced: r?.synced ?? 0, pending: r?.pending ?? 0, failed: r?.failed ?? 0 };
      };
      const users = await countBy('lms__user_mapping');
      const courses = await countBy('lms__course_mapping');
      const enrollments = await countBy('lms__enrollment_mapping');
      const gradeRows = await ctx.db.query<{ count: number }>(`SELECT count(*)::int AS count FROM lms__grade_sync`);
      const recentRows = await ctx.db.query<SyncLogRow>(`SELECT * FROM lms__sync_log ORDER BY created_at DESC LIMIT 10`);
      const dashboard: LmsDashboardResponse = {
        configured: false, // the gateway overwrites this — the plugin has no env access
        users,
        courses,
        enrollments,
        gradesSynced: gradeRows[0]?.count ?? 0,
        recentLogs: recentRows.map(toSyncLog),
      };
      return { dashboard };
    });
  },
};

export default lms;
