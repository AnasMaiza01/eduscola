import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  PluginTransaction,
  NotificationResponse,
  CreateNotificationSchema,
  NotifyManySchema,
  BroadcastNotificationSchema,
  NOTIFICATION_CREATED_EVENT,
} from '@eduscola/contracts';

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
 *    recipients — a notification must never break the event that created it.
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
}

const COLUMNS = `id, user_email, kind, title, message, link, read_at, created_at`;

const toNotification = (r: NotificationRow): NotificationResponse => ({
  id: r.id,
  userEmail: r.user_email,
  kind: r.kind,
  title: r.title,
  message: r.message,
  link: r.link,
  read: r.read_at !== null,
  createdAt: r.created_at,
});

const emailOf = (payload: unknown): string => {
  const email = String((payload as { userEmail?: unknown }).userEmail ?? '').trim().toLowerCase();
  if (!email) throw new Error('userEmail is required');
  return email;
};

/** Create one notification row inside the caller's transaction (used by hooks). */
async function insertNotification(
  t: Pick<PluginTransaction, 'query' | 'emit'>,
  n: { userEmail: string; kind: string; title: string; message: string; link: string | null },
): Promise<void> {
  const userEmail = n.userEmail.trim().toLowerCase();
  await t.query(
    `INSERT INTO notifications__notification (user_email, kind, title, message, link)
     VALUES ($1,$2,$3,$4,$5)`,
    [userEmail, n.kind, n.title, n.message, n.link],
  );
  // Announced in the same commit as the row (outbox), so the platform can ring the
  // person's installed app. WHO and WHERE only — never the title or the message:
  // a push crosses a third party and lands on a lock screen.
  t.emit(NOTIFICATION_CREATED_EVENT, 1, { userEmail, kind: n.kind, link: n.link });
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
    publishes: [{ type: NOTIFICATION_CREATED_EVENT, version: 1 }],
    subscribes: [
      'grades.results.published.v1',
      'exams.exam.created.v1',
      'payments.payment.created.v1',
      'teacher-payments.payment.created.v1',
      'attendance.record.updated.v1',
      'internships.internship.status-changed.v1',
      'internships.internship.reminder.v1',
      'internships.document.reviewed.v1',
      'internships.letter.issued.v1',
      'internships.supervision.decided.v1',
      'internships.defense.decided.v1',
      'internships.defense.scheduled.v1',
      'internships.pv.locked.v1',
      'internships.task.validated.v1',
      'internships.journal.reminder.v1',
      'internships.journal.commented.v1',
      'documents.request.status-changed.v1',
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
      await ctx.publish(NOTIFICATION_CREATED_EVENT, 1, { userEmail: n.userEmail.trim().toLowerCase(), kind: n.kind, link: n.link ?? null });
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

    // An internship moves through its lifecycle → tell the student what it means for them.
    // `approved` is skipped: approval always chains straight on to agreement_pending / ready.
    reg.onEvent('internships.internship.status-changed', 1, async (payload, ctx) => {
      const p = payload as { studentId?: unknown; from?: unknown; to?: unknown };
      const to = String(p.to ?? '');
      const messages: Record<string, { title: string; message: string }> = {
        under_review: { title: 'Internship request under review', message: 'Your internship request is being reviewed.' },
        agreement_pending: { title: 'Internship request approved', message: 'Your internship request was approved. Please upload the signed agreement and any required documents.' },
        ready: p.from === 'agreement_pending'
          ? { title: 'Internship paperwork complete', message: 'Your internship paperwork is complete. You are ready to start.' }
          : { title: 'Internship request approved', message: 'Your internship request was approved.' },
        'in-progress': { title: 'Internship started', message: 'Your internship has started.' },
        suspended: { title: 'Internship suspended', message: 'Your internship was suspended.' },
        rejected: { title: 'Internship request declined', message: 'Your internship request was declined.' },
        draft: { title: 'Internship request sent back', message: 'Your internship request was sent back for changes.' },
        completed: { title: 'Internship completed', message: 'Your internship is marked as completed.' },
        evaluated: { title: 'Internship evaluated', message: 'Your internship evaluation is available.' },
        cancelled: { title: 'Internship cancelled', message: 'Your internship was cancelled.' },
      };
      const note = messages[to];
      if (!note) return;
      const email = await studentEmailById(ctx, String(p.studentId ?? '').trim());
      if (!email) return;
      await ctx.tx(async (t) => {
        await insertNotification(t, { userEmail: email, kind: 'internship.status', title: note.title, message: note.message, link: '/dashboard/internships' });
      });
    });

    // Weekly nudge from the internships sweep: the start is near and paperwork is missing.
    reg.onEvent('internships.internship.reminder', 1, async (payload, ctx) => {
      const p = payload as { studentId?: unknown; startDate?: unknown };
      const email = await studentEmailById(ctx, String(p.studentId ?? '').trim());
      if (!email) return;
      const start = String(p.startDate ?? '').slice(0, 10);
      await ctx.tx(async (t) => {
        await insertNotification(t, {
          userEmail: email,
          kind: 'internship.reminder',
          title: 'Internship documents missing',
          message: start ? `Your internship starts on ${start} and some required documents are still missing.` : 'Some required internship documents are still missing.',
          link: '/dashboard/internships',
        });
      });
    });

    // Internships — PFE workflow: tell the student about every decision on their dossier.
    // Stored in English like every other notification (the platform does not localise bodies);
    // the SPA words the kind. Nothing here carries a grade or a document's content.
    const internshipNote = (
      type: string,
      kind: 'internship.status' | 'internship.reminder',
      text: (p: Record<string, unknown>) => { title: string; message: string } | null,
    ) =>
      reg.onEvent(type, 1, async (payload, ctx) => {
        const p = (payload ?? {}) as Record<string, unknown>;
        const note = text(p);
        if (!note) return;
        const email = await studentEmailById(ctx, String(p.studentId ?? '').trim());
        if (!email) return;
        await ctx.tx(async (t) => {
          await insertNotification(t, { userEmail: email, kind, title: note.title, message: note.message, link: '/dashboard/internships' });
        });
      });
    internshipNote('internships.document.reviewed', 'internship.status', (p) =>
      p.decision === 'validated'
        ? { title: 'Internship document validated', message: 'One of your internship documents was validated.' }
        : { title: 'Internship document rejected', message: 'One of your internship documents was rejected: see the reason and upload a new version.' });
    internshipNote('internships.letter.issued', 'internship.status', (p) =>
      Number(p.version ?? 1) > 1
        ? { title: 'New assignment letter', message: 'A new version of your assignment letter is available.' }
        : { title: 'Assignment letter available', message: 'Your assignment letter is available for download.' });
    internshipNote('internships.supervision.decided', 'internship.status', (p) =>
      p.decision === 'validated'
        ? { title: 'Academic supervisor validated', message: 'Your academic supervisor has been validated.' }
        : { title: 'Supervision request declined', message: 'A supervision request for your internship was declined.' });
    internshipNote('internships.defense.decided', 'internship.status', (p) =>
      p.decision === 'accepted'
        ? { title: 'Defense request accepted', message: 'Your defense request was accepted.' }
        : p.decision === 'rejected'
          ? { title: 'Defense request declined', message: 'Your defense request was declined: see the reason in your internship.' }
          : null);
    internshipNote('internships.defense.scheduled', 'internship.status', (p) => ({
      title: p.kind === 'final' ? 'Final defense scheduled' : 'Follow-up defense scheduled',
      message: `Your defense is scheduled${p.scheduledAt ? ` on ${String(p.scheduledAt).slice(0, 16).replace('T', ' ')} (UTC)` : ''}.`,
    }));
    internshipNote('internships.pv.locked', 'internship.status', () => ({ title: 'Defense report validated', message: 'The jury report of your defense was validated: your final grade is available.' }));
    internshipNote('internships.task.validated', 'internship.status', (p) =>
      p.validated === true ? { title: 'Task validated', message: 'Your company supervisor validated a task of your specifications.' } : null);
    internshipNote('internships.journal.commented', 'internship.status', () => ({ title: 'New comment on your journal', message: 'A supervisor commented one of your journal entries.' }));
    internshipNote('internships.journal.reminder', 'internship.reminder', (p) => ({
      title: 'Internship journal missing',
      message: `You have not written your internship journal for ${String(p.day ?? '').slice(0, 10) || 'the last working day'}.`,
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
