import {
  PluginModule,
  PluginRegistration,
  MaterialResponse,
  MaterialKind,
  UploadMaterialSchema,
  CreateMaterialPostSchema,
  MAX_MATERIAL_BYTES,
} from '@eduscola/contracts';

/**
 * Course materials — teacher-uploaded files AND text posts attached to a
 * course (iteam/Audexy "Documents de cours" parity, plus a lightweight
 * announcement feed so a teacher can share something without a file).
 *
 * One table, one row per material or post (`kind`). The file itself is BYTEA
 * exactly like the documents plugin's `documents__student_document` (base64
 * across the bus — the outbox is JSONB, no binary); a post has no `data`/
 * `original_name`, only `content`. `uploaded_by` is the uploading/posting
 * teacher's login EMAIL. Isolation is by SCHEMA: rows live in
 * t_<tenant>.materials__material.
 *
 * The plugin validates the course exists over the bus (courses.getById) but
 * stores no course join: `course_id` is a plain text reference. Read/write
 * authority (teacher teaches the course, student is a member) is enforced by
 * the gateway's ScopeService, not here.
 */

interface MaterialRow {
  id: string;
  course_id: string;
  class_id: string | null;
  kind: MaterialKind;
  title: string;
  description: string | null;
  content: string | null;
  original_name: string | null;
  mime_type: string | null;
  size_bytes: number;
  uploaded_by: string | null;
  created_at: string;
}

const COLUMNS = `id, course_id, class_id, kind, title, description, content, original_name, mime_type, size_bytes, uploaded_by, created_at`;

const toMaterial = (r: MaterialRow): MaterialResponse => ({
  id: r.id,
  courseId: r.course_id,
  classId: r.class_id,
  kind: r.kind,
  title: r.title,
  description: r.description,
  content: r.content,
  originalName: r.original_name,
  mimeType: r.mime_type,
  sizeBytes: r.size_bytes,
  uploadedBy: r.uploaded_by,
  createdAt: r.created_at,
});

const materials: PluginModule = {
  manifest: {
    id: 'materials',
    name: 'Course Materials',
    version: '0.1.0',
    dependencies: [],
    data: { namespace: 'materials' },
    publishes: [
      { type: 'materials.material.uploaded', version: 1 },
      { type: 'materials.post.created', version: 1 },
      { type: 'materials.material.deleted', version: 1 },
    ],
    subscribes: [],
    rpc: [
      { operation: 'upload', version: 1 },
      { operation: 'post', version: 1 },
      { operation: 'list', version: 1 },
      { operation: 'getFile', version: 1 },
      { operation: 'get', version: 1 },
      { operation: 'delete', version: 1 },
    ],
    entitlement: 'course-materials',
    migrations: [
      {
        id: '0001_material',
        up: `
          CREATE TABLE IF NOT EXISTS materials__material (
            id            BIGSERIAL PRIMARY KEY,
            course_id     TEXT NOT NULL,
            title         TEXT NOT NULL,
            description   TEXT,
            original_name TEXT NOT NULL,
            mime_type     TEXT,
            size_bytes    INTEGER NOT NULL DEFAULT 0,
            uploaded_by   TEXT,
            data          BYTEA NOT NULL,
            created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE INDEX IF NOT EXISTS materials__material_course_idx ON materials__material (course_id, created_at DESC);`,
        down: 'DROP TABLE IF EXISTS materials__material;',
      },
      {
        /**
         * Which CLASS a file was uploaded for.
         *
         * The same course is taught to several classes, each by the teacher
         * assigned to it in `classes__class_course_teacher` — so handouts
         * belong to a (class, course) pair, not to the course alone. Nullable
         * and additive: every existing row stays course-wide and keeps showing
         * up for every class taking that course, which is exactly what it was
         * before this column existed.
         */
        id: '0002_material_class',
        up: `
          ALTER TABLE materials__material ADD COLUMN IF NOT EXISTS class_id TEXT;
          CREATE INDEX IF NOT EXISTS materials__material_class_idx
            ON materials__material (class_id, course_id, created_at DESC);`,
        down: `
          DROP INDEX IF EXISTS materials__material_class_idx;
          ALTER TABLE materials__material DROP COLUMN IF EXISTS class_id;`,
      },
      {
        /**
         * Text posts — a teacher announcement with no attached file, living in
         * the same feed as uploaded files (`kind` discriminates the row).
         * `data`/`original_name` are only meaningful for kind='file', so both
         * are relaxed to nullable rather than adding a second table for what
         * is otherwise identical (course/class scoping, ordering, delete).
         */
        id: '0003_material_post',
        up: `
          ALTER TABLE materials__material ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'file';
          ALTER TABLE materials__material ADD COLUMN IF NOT EXISTS content TEXT;
          ALTER TABLE materials__material ALTER COLUMN data DROP NOT NULL;
          ALTER TABLE materials__material ALTER COLUMN original_name DROP NOT NULL;`,
        down: `
          ALTER TABLE materials__material DROP COLUMN IF EXISTS content;
          ALTER TABLE materials__material DROP COLUMN IF EXISTS kind;`,
      },
    ],
  },

  register(reg: PluginRegistration): void {
    reg.onRequest('upload', 1, async (payload, ctx) => {
      const parsed = UploadMaterialSchema.safeParse(payload);
      if (!parsed.success) throw new Error('courseId, title, originalName and data are required');
      const p = parsed.data;
      const course = await ctx.request('courses', 'getById', 1, { id: p.courseId });
      if (!course.ok || !(course.payload as { course?: unknown } | undefined)?.course) throw new Error('course not found');
      const uploadedBy = String((payload as { uploadedBy?: unknown }).uploadedBy ?? '').trim() || null;
      const base64 = p.data.replace(/\s+/g, '');
      const buf = Buffer.from(base64, 'base64');
      if (!buf.length) throw new Error('data does not contain any file bytes');
      if (buf.length > MAX_MATERIAL_BYTES) throw new Error('file is larger than 5MB');
      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO materials__material (course_id, class_id, title, description, original_name, mime_type, size_bytes, uploaded_by, data)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
          [p.courseId, p.classId ?? null, p.title.trim().slice(0, 200), p.description?.trim()?.slice(0, 2000) ?? null, p.originalName.slice(0, 255), p.mimeType ?? null, buf.length, uploadedBy, buf],
        );
        t.emit('materials.material.uploaded', 1, { id: rows[0].id, courseId: p.courseId, classId: p.classId ?? null, title: p.title.trim().slice(0, 200) });
        return rows[0].id;
      });
      ctx.logger.info('material uploaded', { id, courseId: p.courseId, bytes: buf.length });
      const row = (await ctx.db.query<MaterialRow>(`SELECT ${COLUMNS} FROM materials__material WHERE id = $1`, [id]))[0];
      return { material: toMaterial(row) };
    });

    reg.onRequest('post', 1, async (payload, ctx) => {
      const parsed = CreateMaterialPostSchema.safeParse(payload);
      if (!parsed.success) throw new Error('courseId, title and content are required');
      const p = parsed.data;
      const course = await ctx.request('courses', 'getById', 1, { id: p.courseId });
      if (!course.ok || !(course.payload as { course?: unknown } | undefined)?.course) throw new Error('course not found');
      const postedBy = String((payload as { uploadedBy?: unknown }).uploadedBy ?? '').trim() || null;
      const id = await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `INSERT INTO materials__material (course_id, class_id, kind, title, content, uploaded_by)
           VALUES ($1,$2,'post',$3,$4,$5) RETURNING id`,
          [p.courseId, p.classId ?? null, p.title.trim().slice(0, 200), p.content.trim().slice(0, 5000), postedBy],
        );
        t.emit('materials.post.created', 1, { id: rows[0].id, courseId: p.courseId, classId: p.classId ?? null, title: p.title.trim().slice(0, 200) });
        return rows[0].id;
      });
      ctx.logger.info('course post created', { id, courseId: p.courseId });
      const row = (await ctx.db.query<MaterialRow>(`SELECT ${COLUMNS} FROM materials__material WHERE id = $1`, [id]))[0];
      return { material: toMaterial(row) };
    });

    // Metadata only — the file bytes are fetched on demand via getFile.
    reg.onRequest('list', 1, async (payload, ctx) => {
      const courseId = String((payload as { courseId?: unknown }).courseId ?? '').trim();
      if (!courseId) throw new Error('courseId is required');
      const classId = String((payload as { classId?: unknown }).classId ?? '').trim();
      /*
       * With a class: that class's own files PLUS the course-wide ones
       * (class_id IS NULL) — every file uploaded before this column existed is
       * course-wide, so scoping strictly would empty every class's Fichiers
       * tab on the day this shipped. Without a class: the whole course, which
       * is what the course page has always shown.
       */
      const rows = classId
        ? await ctx.db.query<MaterialRow>(
            `SELECT ${COLUMNS} FROM materials__material
              WHERE course_id = $1 AND (class_id = $2 OR class_id IS NULL) ORDER BY id DESC`,
            [courseId, classId],
          )
        : await ctx.db.query<MaterialRow>(
            `SELECT ${COLUMNS} FROM materials__material WHERE course_id = $1 ORDER BY id DESC`,
            [courseId],
          );
      return { materials: rows.map(toMaterial) };
    });

    // Metadata for ANY kind (file or post). getFile refuses posts (they have no
    // bytes), which made a post impossible to delete: the gateway's delete
    // route needed the row's course to authorise and got "not found" instead.
    reg.onRequest('get', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const row = (await ctx.db.query<MaterialRow>(`SELECT ${COLUMNS} FROM materials__material WHERE id = $1`, [id]))[0];
      if (!row) throw new Error('material not found');
      return { material: toMaterial(row) };
    });

    reg.onRequest('getFile', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const row = (await ctx.db.query<MaterialRow & { data: Buffer | null }>(
        `SELECT ${COLUMNS}, data FROM materials__material WHERE id = $1`,
        [id],
      ))[0];
      if (!row || row.kind !== 'file' || !row.data) throw new Error('material not found');
      return { material: { ...toMaterial(row), dataBase64: row.data.toString('base64') } };
    });

    reg.onRequest('delete', 1, async (payload, ctx) => {
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>('DELETE FROM materials__material WHERE id = $1 RETURNING id', [id]);
        if (!rows[0]) throw new Error('material not found');
        t.emit('materials.material.deleted', 1, { id });
      });
      return { id, deleted: true };
    });
  },
};

export default materials;
