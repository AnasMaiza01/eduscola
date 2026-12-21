import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  PluginTransaction,
  NotificationResponse,
  CreateNotificationSchema,
  NotifyManySchema,
  BroadcastNotificationSchema,
} from '@eduscola/contracts';
import { STUDENT_NOTICE_EVENTS, registerStudentNotices } from './student-notices';

/**
 * Notifications — in-app, per-user, per-tenant alerts (student / teacher /
 * parent portal "Notifier" parity).
 *
 * One table, one row per notification. The recipient is a login EMAIL (the same
 * identity the portals and ScopeService resolve) — no user↔profile DB link, no
 * cross-plugin FK. Notifications are ephemeral by design: no replies, no threads.
 * Isolation is by SCHEMA: rows live in t_<tenant>.notifications__notification.
 *
 * Notifications are created two ways:
 *  - EVENT HOOKS: the plugin subscribes to the domain events other plugins
 *    publish and notifies the affected people (exam created → its class roster,
 *    results published → the class, a recorded student/teacher payment → the
 *    payer, an absent/late attendance record → the student). Hooks are guarded
 *    by the runtime's per-tenant `isEnabled` check and skip unresolvable
 *    recipients — a notification must never break the event that created it. The changes a
 *    STUDENT is told about (exam moved, class cancelled, answer to a request…) are in
 *    student-notices.ts.
 *  - BROADCAST: an Admin/Manager sends a system announcement to every tenant
 *    user (gateway resolves the email list over the bus, then calls `broadcast`).
 */

interface NotificationRow {
  id: string;
  user_email: string;
  kind: string;
  title: string;
  message: string;
  link: string | null;
  read_at: string | null;
  created_at: string;
  data: Record<string, unknown> | null;
}

const COLUMNS = `id, user_email, kind, title, message, link, read_at, created_at, data`;

const toNotification = (r: NotificationRow): NotificationResponse => ({
  id: r.id,
  userEmail: r.user_email,
  kind: r.kind,
  title: r.title,
  message: r.message,
  link: r.link,
  read: r.read_at !== null,
  createdAt: r.created_at,
  data: r.data ?? null,
});

const emailOf = (payload: unknown): string => {
  const email = String((payload as { userEmail?: unknown }).userEmail ?? '').trim().toLowerCase();
  if (!email) throw new Error('userEmail is required');
  return email;
};

/** Create one notification row inside the caller's transaction (used by hooks). */
async function insertNotification(
  t: Pick<PluginTransaction, 'query'>,
  n: { userEmail: string; kind: string; title: string; message: string; link: string | null },
): Promise<void> {
  const userEmail = n.userEmail.trim().toLowerCase();
  await t.query(
    `INSERT INTO notifications__notification (user_email, kind, title, message, link)
     VALUES ($1,$2,$3,$4,$5)`,
    [userEmail, n.kind, n.title, n.message, n.link],
  );
}

/**
 * Resolve a class's roster emails via classes.getStudents (which itself resolves
 * names/emails over the bus from students.list). Best-effort: an unavailable
 * classes/students plugin or an empty roster simply notifies nobody.
 */
async function rosterEmails(ctx: PluginExecutionContext, classId: string): Promise<string[]> {
  if (!classId) return [];
  const res = await ctx.request('classes', 'getStudents', 1, { id: classId });
  if (!res.ok) return [];
  const students = ((res.payload as { students?: Array<{ email?: string | null }> }).students ?? []).filter(
    (s) => typeof s.email === 'string' && s.email.trim(),
  );
  return students.map((s) => (s.email as string).trim().toLowerCase());
}

const studentEmailById = async (ctx: PluginExecutionContext, studentId: string): Promise<string | null> => {
  const res = await ctx.request('students', 'getBasics', 1, { ids: [studentId] });
  if (!res.ok) return null;
  const students = (res.payload as { students?: Array<{ id: string; email?: string | null }> }).students ?? [];
  const match = students.find((s) => String(s.id) === String(studentId));
  return match?.email?.trim().toLowerCase() ?? null;
};

const teacherEmailById = async (ctx: PluginExecutionContext, teacherId: string): Promise<string | null> => {
  const res = await ctx.request('teachers', 'list', 1, {});
  if (!res.ok) return null;
  const teachers = (res.payload as { teachers?: Array<{ id: string; email?: string | null }> }).teachers ?? [];
  const match = teachers.find((t) => String(t.id) === String(teacherId));
  return match?.email?.trim().toLowerCase() ?? null;
};

const notifications: PluginModule = {
  manifest: {
    id: 'notifications',
    name: 'Notifications',
    version: '0.1.0',
    dependencies: [],
    data: { namespace: 'notifications' },
    publishes: [],
    subscribes: [
      'grades.results.published.v1',
      'exams.exam.created.v1',
      'payments.payment.created.v1',
      'teacher-payments.payment.created.v1',
      'attendance.record.updated.v1',
      'internships.stage.status-changed.v1',
      'internships.journal.commented.v1',
      'documents.request.status-changed.v1',
      ...STUDENT_NOTICE_EVENTS,
    ],
    rpc: [
      { operation: 'create', version: 1 },
      { operation: 'notifyMany', version: 1 },
      { operation: 'broadcast', version: 1 },
      { operation: 'list', version: 1 },
      { operation: 'unreadCount', version: 1 },
      { operation: 'markRead', version: 1 },
      { operation: 'markAllRead', version: 1 },
    ],
    entitlement: 'notifications',
    migrations: [
      {
        id: '0001_notification',
        up: `
          CREATE TABLE IF NOT EXISTS notifications__notification (
            id         BIGSERIAL PRIMARY KEY,
            user_email TEXT NOT NULL,
            kind       TEXT NOT NULL DEFAULT 'announcement',
            title      TEXT NOT NULL,
            message    TEXT NOT NULL DEFAULT '',
            link       TEXT,
            read_at    TIMESTAMPTZ,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE INDEX IF NOT EXISTS notifications__notification_user_idx
            ON notifications__notification (user_email, created_at DESC);
          CREATE INDEX IF NOT EXISTS notifications__notification_unread_idx
            ON notifications__notification (user_email) WHERE read_at IS NULL;`,
        down: 'DROP TABLE IF EXISTS notifications__notification;',
      },
      {
        // What the notice is about, apart from its wording: a client writes the sentence in the
        // reader's language from it, and `ref` groups the notices about one subject.
        id: '0002_notification_data',
        up: 'ALTER TABLE notifications__notification ADD COLUMN IF NOT EXISTS data JSONB;',
        down: 'ALTER TABLE notifications__notification DROP COLUMN IF EXISTS data;',
      },
    ],
  },

  register(reg: PluginRegistration): void {
    // --- RPC --------------------------------------------------------------

    // Single create — used by the gateway for targeted (non-broadcast) writes.
    reg.onRequest('create', 1, async (payload, ctx) => {
      const parsed = CreateNotificationSchema.safeParse(payload);
      if (!parsed.success) throw new Error('userEmail, kind and title are required');
      const n = parsed.data;
      const rows = await ctx.db.query<{ id: string }>(
        `INSERT INTO notifications__notification (user_email, kind, title, message, link)
         VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [n.userEmail.trim().toLowerCase(), n.kind, n.title, n.message ?? '', n.link ?? null],
      );
      return { notification: toNotification((await fetchRow(ctx, rows[0].id))!) };
    });

    // Batch create (still an edge for internal tooling; events use hooks).
    reg.onRequest('notifyMany', 1, async (payload, ctx) => {
      const parsed = NotifyManySchema.safeParse(payload);
      if (!parsed.success) throw new Error('entries must be a non-empty array of notifications');
      await ctx.tx(async (t) => {
        for (const entry of parsed.data.entries) {
          await insertNotification(t, {
            userEmail: entry.userEmail,
            kind: entry.kind,
            title: entry.title,
            message: entry.message ?? '',
            link: entry.link ?? null,
          });
        }
      });
      return { count: parsed.data.entries.length };
    });

    // Broadcast a system announcement to a resolved list of user emails.
    reg.onRequest('broadcast', 1, async (payload, ctx) => {
      const parsed = BroadcastNotificationSchema.safeParse(payload);
      if (!parsed.success) throw new Error('title is required');
      const userEmails = (payload as { userEmails?: unknown[] }).userEmails ?? [];
      const emails = [...new Set(userEmails.map((e) => String(e).trim().toLowerCase()).filter(Boolean))];
      if (!emails.length) throw new Error('userEmails must be a non-empty list of emails');
      await ctx.tx(async (t) => {
        for (const email of emails) {
          await insertNotification(t, {
            userEmail: email,
            kind: 'announcement',
            title: parsed.data.title,
            message: parsed.data.message ?? '',
            link: parsed.data.link ?? null,
          });
        }
      });
      return { count: emails.length };
    });

    reg.onRequest('list', 1, async (payload, ctx) => {
      const email = emailOf(payload);
      const limit = Math.min(Math.max(Number((payload as { limit?: unknown }).limit ?? 50), 1), 100);
      const offset = Math.max(Number((payload as { offset?: unknown }).offset ?? 0), 0);
      const total = (
        await ctx.db.query<{ count: string }>(
          `SELECT COUNT(*)::text AS count FROM notifications__notification WHERE user_email = $1`,
          [email],
        )
      )[0].count;
      const rows = await ctx.db.query<NotificationRow>(
        `SELECT ${COLUMNS} FROM notifications__notification
          WHERE user_email = $1
          ORDER BY id DESC
          LIMIT $2 OFFSET $3`,
        [email, limit, offset],
      );
      return { notifications: rows.map(toNotification), total: Number(total) };
    });

    reg.onRequest('unreadCount', 1, async (payload, ctx) => {
      const email = emailOf(payload);
      const rows = await ctx.db.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM notifications__notification
          WHERE user_email = $1 AND read_at IS NULL`,
        [email],
      );
      return { count: Number(rows[0].count) };
    });

    reg.onRequest('markRead', 1, async (payload, ctx) => {
      const email = emailOf(payload);
      const id = String((payload as { id?: unknown }).id ?? '').trim();
      if (!id) throw new Error('id is required');
      const rows = await ctx.db.query<{ id: string }>(
        `UPDATE notifications__notification SET read_at = COALESCE(read_at, now())
          WHERE id = $1 AND user_email = $2 RETURNING id`,
        [id, email],
      );
      if (!rows[0]) throw new Error('notification not found');
      return { id, read: true };
    });

    reg.onRequest('markAllRead', 1, async (payload, ctx) => {
      const email = emailOf(payload);
      const rows = await ctx.db.query<{ id: string }>(
        `UPDATE notifications__notification SET read_at = now()
          WHERE user_email = $1 AND read_at IS NULL
          RETURNING id`,
        [email],
      );
      return { count: rows.length };
    });

    // --- event hooks ------------------------------------------------------

    // A class's results are published → tell every student in the roster.
    reg.onEvent('grades.results.published', 1, async (payload, ctx) => {
      const classId = String((payload as { classId?: unknown }).classId ?? '').trim();
      if ((payload as { published?: unknown }).published !== true) return;
      const emails = await rosterEmails(ctx, classId);
      if (!emails.length) return;
      await ctx.tx(async (t) => {
        for (const email of emails) {
          await insertNotification(t, {
            userEmail: email,
            kind: 'results.published',
            title: 'Results published',
            message: 'Your results for this class have been published.',
            link: '/dashboard/grades',
          });
        }
      });
      ctx.logger.info('results notifications created', { classId, recipients: emails.length });
    });

    // A new exam is scheduled → tell the class.
    reg.onEvent('exams.exam.created', 1, async (payload, ctx) => {
      const classId = String((payload as { classId?: unknown }).classId ?? '').trim();
      const name = String((payload as { name?: unknown }).name ?? 'Exam').trim();
      const emails = await rosterEmails(ctx, classId);
      if (!emails.length) return;
      await ctx.tx(async (t) => {
        for (const email of emails) {
          await insertNotification(t, {
            userEmail: email,
            kind: 'exam.scheduled',
            title: `Exam scheduled: ${name}`,
            message: 'A new exam has been scheduled for one of your classes.',
            link: '/dashboard/exams',
          });
        }
      });
      ctx.logger.info('exam notifications created', { classId, recipients: emails.length });
    });

    // A student payment is recorded → tell the student it is due.
    reg.onEvent('payments.payment.created', 1, async (payload, ctx) => {
      const studentId = String((payload as { studentId?: unknown }).studentId ?? '').trim();
      const amount = String((payload as { amount?: unknown }).amount ?? '').trim();
      const email = await studentEmailById(ctx, studentId);
      if (!email) return;
      await ctx.tx(async (t) => {
        await insertNotification(t, {
          userEmail: email,
          kind: 'payment.due',
          title: 'New payment',
          message: amount ? `A payment of ${amount} has been recorded against your account.` : 'A payment has been recorded against your account.',
          link: '/dashboard/payments',
        });
      });
    });

    // A teacher payment is recorded → tell the teacher.
    reg.onEvent('teacher-payments.payment.created', 1, async (payload, ctx) => {
      const teacherId = String((payload as { teacherId?: unknown }).teacherId ?? '').trim();
      const amount = String((payload as { amount?: unknown }).amount ?? '').trim();
      const email = await teacherEmailById(ctx, teacherId);
      if (!email) return;
      await ctx.tx(async (t) => {
        await insertNotification(t, {
          userEmail: email,
          kind: 'teacher-payment.due',
          title: 'New teacher payment',
          message: amount ? `A payment of ${amount} has been recorded for you.` : 'A payment has been recorded for you.',
          link: null,
        });
      });
    });

    // Internships (rebuilt 2026-11-30): tell the student about every decision on their request,
    // in French (the schools running the module work in French), with the reason the office gave.
    // Nothing here carries a grade or a file's content.
    const clip = (v: unknown, n = 300) => String(v ?? '').trim().slice(0, n);
    const withReason = (base: string, reason: unknown) => {
      const r = clip(reason);
      return r ? `${base} Motif : ${r}` : base;
    };
    const internshipNote = (type: string, text: (p: Record<string, unknown>) => { title: string; message: string } | null) =>
      reg.onEvent(type, 1, async (payload, ctx) => {
        const p = (payload ?? {}) as Record<string, unknown>;
        const email = await studentEmailById(ctx, String(p.studentId ?? '').trim());
        if (!email) return;
        const note = text(p);
        if (!note) return;
        await ctx.tx(async (t) => {
          await insertNotification(t, { userEmail: email, kind: 'internship.status', title: note.title, message: note.message, link: '/dashboard/internships' });
        });
      });

    // Only the OFFICE's moves are notified: the student made their own (submit / withdraw).
    internshipNote('internships.stage.status-changed', (p) => {
      const label = clip(p.typeLabel, 120);
      const of = label ? ` « ${label} »` : '';
      switch (String(p.action ?? '')) {
        case 'validate': return { title: 'Stage validé', message: `Votre demande de stage${of} est validée. Vous pouvez maintenant tenir votre journal de stage.` };
        case 'return': return { title: 'Demande de stage à corriger', message: withReason(`Le service des stages vous demande de corriger votre demande de stage${of}.`, p.reason) };
        case 'reject': return { title: 'Demande de stage refusée', message: withReason(`Votre demande de stage${of} est refusée.`, p.reason) };
        case 'cancel': return { title: 'Stage annulé', message: withReason(`Votre stage${of} est annulé.`, p.reason) };
        case 'complete': return { title: 'Dossier de stage clôturé', message: `Le service des stages a clôturé votre dossier de stage${of}.` };
        default: return null;
      }
    });
    internshipNote('internships.journal.commented', () => ({
      title: 'Nouveau commentaire sur votre journal',
      message: 'Votre encadrant a commenté une entrée de votre journal de stage.',
    }));

    // A document request reaches an outcome → tell the student (feedback #502).
    // `delivered` is not notified: it follows `ready` (the student already knows)
    // and only records the hand-over. A request is always the student's own
    // (a parent's request is filed for their child), so the student is the recipient.
    reg.onEvent('documents.request.status-changed', 1, async (payload, ctx) => {
      const p = (payload ?? {}) as { from?: unknown; to?: unknown; studentId?: unknown; typeName?: unknown };
      if (p.from === p.to) return;
      const name = String(p.typeName ?? '').trim().slice(0, 120);
      const what = name ? `"${name}"` : 'requested';
      const note = p.to === 'ready'
        ? { title: 'Your document is ready', message: `Your ${what} document is ready: you can download it from My documents.` }
        : p.to === 'rejected'
          ? { title: 'Document request declined', message: `Your ${what} document request was declined.` }
          : null;
      if (!note) return;
      const email = await studentEmailById(ctx, String(p.studentId ?? '').trim());
      if (!email) return;
      await ctx.tx(async (t) => {
        await insertNotification(t, { userEmail: email, kind: 'document.status', title: note.title, message: note.message, link: '/dashboard/documents' });
      });
    });

    registerStudentNotices(reg, { roster: rosterEmails, student: studentEmailById });

    // A student's attendance record flips to absent/late → warn the student.
    reg.onEvent('attendance.record.updated', 1, async (payload, ctx) => {
      const status = String((payload as { status?: unknown }).status ?? '').trim().toLowerCase();
      if (status !== 'absent' && status !== 'late') return;
      const studentId = String((payload as { studentId?: unknown }).studentId ?? '').trim();
      const email = await studentEmailById(ctx, studentId);
      if (!email) return;
      await ctx.tx(async (t) => {
        await insertNotification(t, {
          userEmail: email,
          kind: 'attendance.warning',
          title: 'Attendance alert',
          message: 'You were marked absent on a recent session.',
          link: '/dashboard/attendance',
        });
      });
    });
  },
};

async function fetchRow(ctx: PluginExecutionContext, id: string): Promise<NotificationRow | null> {
  return (await ctx.db.query<NotificationRow>(`SELECT ${COLUMNS} FROM notifications__notification WHERE id = $1`, [id]))[0] ?? null;
}

export default notifications;
