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

    // Internships: every note is written in the school's language (its internships mail setting,
    // French unless the school chose English) and carries the reason the office gave — a French
    // interface showing "Internship document rejected" with no reason was QA T1. Nothing here
    // carries a grade or a document's content.
    type Lang = 'fr' | 'en';
    const schoolLang = async (ctx: PluginExecutionContext): Promise<Lang> => {
      const res = await ctx.request('internships', 'pfe.settings.get', 1, {});
      if (!res.ok) return 'fr';
      const lang = (res.payload as { settings?: { mail?: { defaultLang?: unknown } } }).settings?.mail?.defaultLang;
      return lang === 'en' ? 'en' : 'fr';
    };
    type Note = { title: string; message: string };
    const pick = (lang: Lang, fr: Note, en: Note): Note => (lang === 'en' ? en : fr);
    const clip = (v: unknown, n = 300) => String(v ?? '').trim().slice(0, n);
    const withReason = (lang: Lang, base: string, reason: unknown) => {
      const r = clip(reason);
      return r ? `${base} ${lang === 'en' ? 'Reason' : 'Motif'} : ${r}` : base;
    };
    const internshipNote = (
      type: string,
      kind: 'internship.status' | 'internship.reminder',
      text: (p: Record<string, unknown>, lang: Lang) => Note | null,
    ) =>
      reg.onEvent(type, 1, async (payload, ctx) => {
        const p = (payload ?? {}) as Record<string, unknown>;
        const email = await studentEmailById(ctx, String(p.studentId ?? '').trim());
        if (!email) return;
        const note = text(p, await schoolLang(ctx));
        if (!note) return;
        await ctx.tx(async (t) => {
          await insertNotification(t, { userEmail: email, kind, title: note.title, message: note.message, link: '/dashboard/internships' });
        });
      });

    // An internship moves through its lifecycle → tell the student what it means for them.
    // `approved` is skipped: approval always chains straight on to agreement_pending / ready.
    internshipNote('internships.internship.status-changed', 'internship.status', (p, lang) => {
      const to = String(p.to ?? '');
      const r = p.reason;
      switch (to) {
        case 'under_review': return pick(lang, { title: 'Demande de stage en cours d’examen', message: 'Votre demande de stage est en cours d’examen.' }, { title: 'Internship request under review', message: 'Your internship request is being reviewed.' });
        case 'agreement_pending': return pick(lang, { title: 'Demande de stage approuvée', message: 'Votre demande de stage est approuvée. Déposez la convention signée et les documents demandés.' }, { title: 'Internship request approved', message: 'Your internship request was approved. Please upload the signed agreement and any required documents.' });
        case 'ready': return p.from === 'agreement_pending'
          ? pick(lang, { title: 'Dossier de stage complet', message: 'Votre dossier de stage est complet : vous êtes prêt à démarrer.' }, { title: 'Internship paperwork complete', message: 'Your internship paperwork is complete. You are ready to start.' })
          : pick(lang, { title: 'Demande de stage approuvée', message: 'Votre demande de stage est approuvée.' }, { title: 'Internship request approved', message: 'Your internship request was approved.' });
        case 'in-progress': return pick(lang, { title: 'Stage démarré', message: 'Votre stage a démarré.' }, { title: 'Internship started', message: 'Your internship has started.' });
        case 'suspended': return pick(lang, { title: 'Stage suspendu', message: withReason('fr', 'Votre stage a été suspendu.', r) }, { title: 'Internship suspended', message: withReason('en', 'Your internship was suspended.', r) });
        case 'rejected': return pick(lang, { title: 'Demande de stage refusée', message: withReason('fr', 'Votre demande de stage a été refusée.', r) }, { title: 'Internship request declined', message: withReason('en', 'Your internship request was declined.', r) });
        case 'draft': return p.from === 'submitted' || p.from === 'under_review'
          ? pick(lang, { title: 'Demande de stage à corriger', message: withReason('fr', 'Votre demande de stage vous a été renvoyée pour correction.', r) }, { title: 'Internship request sent back', message: withReason('en', 'Your internship request was sent back for changes.', r) })
          : null;
        case 'completed': return pick(lang, { title: 'Stage terminé', message: 'Votre stage est marqué comme terminé.' }, { title: 'Internship completed', message: 'Your internship is marked as completed.' });
        case 'evaluated': return pick(lang, { title: 'Stage évalué', message: 'L’évaluation de votre stage est disponible.' }, { title: 'Internship evaluated', message: 'Your internship evaluation is available.' });
        case 'cancelled': return pick(lang, { title: 'Stage annulé', message: withReason('fr', 'Votre stage a été annulé.', r) }, { title: 'Internship cancelled', message: withReason('en', 'Your internship was cancelled.', r) });
        default: return null;
      }
    });

    // Weekly nudge from the internships sweep: the start is near and paperwork is missing.
    internshipNote('internships.internship.reminder', 'internship.reminder', (p, lang) => {
      const start = String(p.startDate ?? '').slice(0, 10);
      return pick(lang,
        { title: 'Documents de stage manquants', message: start ? `Votre stage commence le ${start} et des documents demandés manquent encore.` : 'Des documents de stage demandés manquent encore.' },
        { title: 'Internship documents missing', message: start ? `Your internship starts on ${start} and some required documents are still missing.` : 'Some required internship documents are still missing.' });
    });

    // Internships — PFE workflow: tell the student about every decision on their dossier.
    internshipNote('internships.document.reviewed', 'internship.status', (p, lang) => {
      const doc = clip(p.kindLabel, 120);
      return p.decision === 'validated'
        ? pick(lang,
          { title: 'Document de stage validé', message: doc ? `Votre document « ${doc} » a été validé.` : 'Un de vos documents de stage a été validé.' },
          { title: 'Internship document validated', message: doc ? `Your document "${doc}" was validated.` : 'One of your internship documents was validated.' })
        : pick(lang,
          { title: 'Document de stage rejeté', message: withReason('fr', doc ? `Votre document « ${doc} » a été rejeté : déposez une nouvelle version.` : 'Un de vos documents de stage a été rejeté : déposez une nouvelle version.', p.reason) },
          { title: 'Internship document rejected', message: withReason('en', doc ? `Your document "${doc}" was rejected: upload a new version.` : 'One of your internship documents was rejected: upload a new version.', p.reason) });
    });
    internshipNote('internships.letter.issued', 'internship.status', (p, lang) =>
      Number(p.version ?? 1) > 1
        ? pick(lang, { title: 'Nouvelle lettre d’affectation', message: 'Une nouvelle version de votre lettre d’affectation est disponible.' }, { title: 'New assignment letter', message: 'A new version of your assignment letter is available.' })
        : pick(lang, { title: 'Lettre d’affectation disponible', message: 'Votre lettre d’affectation est disponible au téléchargement.' }, { title: 'Assignment letter available', message: 'Your assignment letter is available for download.' }));
    internshipNote('internships.supervision.decided', 'internship.status', (p, lang) =>
      p.decision === 'validated'
        ? pick(lang, { title: 'Encadrant académique validé', message: 'Votre encadrant académique a été validé.' }, { title: 'Academic supervisor validated', message: 'Your academic supervisor has been validated.' })
        : pick(lang, { title: 'Demande d’encadrement refusée', message: withReason('fr', 'Une demande d’encadrement pour votre stage a été refusée.', p.reason) }, { title: 'Supervision request declined', message: withReason('en', 'A supervision request for your internship was declined.', p.reason) }));
    internshipNote('internships.defense.decided', 'internship.status', (p, lang) =>
      p.decision === 'accepted'
        ? pick(lang, { title: 'Demande de soutenance acceptée', message: 'Votre demande de soutenance a été acceptée.' }, { title: 'Defense request accepted', message: 'Your defense request was accepted.' })
        : p.decision === 'rejected'
          ? pick(lang, { title: 'Demande de soutenance refusée', message: withReason('fr', 'Votre demande de soutenance a été refusée.', p.reason) }, { title: 'Defense request declined', message: withReason('en', 'Your defense request was declined.', p.reason) })
          : null);
    internshipNote('internships.defense.scheduled', 'internship.status', (p, lang) => {
      const at = p.scheduledAt ? String(p.scheduledAt).slice(0, 16).replace('T', ' ') : '';
      return pick(lang,
        { title: p.kind === 'final' ? 'Soutenance finale programmée' : 'Soutenance de suivi programmée', message: `Votre soutenance est programmée${at ? ` le ${at} (UTC)` : ''}.` },
        { title: p.kind === 'final' ? 'Final defense scheduled' : 'Follow-up defense scheduled', message: `Your defense is scheduled${at ? ` on ${at} (UTC)` : ''}.` });
    });
    internshipNote('internships.pv.locked', 'internship.status', (_p, lang) => pick(lang,
      { title: 'PV de soutenance validé', message: 'Le PV du jury de votre soutenance est validé : votre note finale est disponible.' },
      { title: 'Defense report validated', message: 'The jury report of your defense was validated: your final grade is available.' }));
    internshipNote('internships.task.validated', 'internship.status', (p, lang) =>
      p.validated === true
        ? pick(lang, { title: 'Tâche validée', message: 'Une tâche de votre cahier des charges a été validée.' }, { title: 'Task validated', message: 'A task of your specifications was validated.' })
        : null);
    internshipNote('internships.journal.commented', 'internship.status', (_p, lang) => pick(lang,
      { title: 'Nouveau commentaire sur votre journal', message: 'Un encadrant a commenté une entrée de votre journal.' },
      { title: 'New comment on your journal', message: 'A supervisor commented one of your journal entries.' }));
    internshipNote('internships.journal.reminder', 'internship.reminder', (p, lang) => {
      const day = String(p.day ?? '').slice(0, 10);
      return pick(lang,
        { title: 'Journal de stage manquant', message: `Vous n’avez pas rédigé votre journal de stage pour ${day || 'le dernier jour ouvré'}.` },
        { title: 'Internship journal missing', message: `You have not written your internship journal for ${day || 'the last working day'}.` });
    });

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
