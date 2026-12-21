import type { PluginExecutionContext, PluginRegistration } from '@eduscola/contracts';
import { noticeText, type NoticeData } from './notice-text';

/**
 * What a student is told when someone else changes something that concerns them.
 *
 * Every handler here is a subscriber: it runs after the change is saved and can never undo it.
 * Two rules keep the bell readable:
 *  - an unread notice about the SAME subject (`ref`) is replaced, not stacked: an exam moved
 *    three times shows its last date, and thirty changed marks show as one line with a count;
 *  - what is already over is not announced (a past exam or class, a closed timetable period).
 */

/** The events this file listens to; the manifest declares them. */
export const STUDENT_NOTICE_EVENTS = [
  'exams.exam.updated.v1',
  'exams.exam.deleted.v1',
  'exams.seating.generated.v1',
  'exams.group.assigned.v1',
  'planning.seance.updated.v1',
  'planning.seance.deleted.v1',
  'planning.seance-occurrence.cancelled.v1',
  'planning.seance-occurrence.restored.v1',
  'deliberation.pv.status-changed.v1',
  'complaints.complaint.updated.v1',
  'students.request.updated.v1',
  'students.student.class-changed.v1',
  'health-internships.placement.changed.v1',
  'health-internships.clearance.reviewed.v1',
  'payments.payment.due-soon.v1',
  'payments.payment.overdue.v1',
  'payments.payment.marked-paid.v1',
  'payments.receipt.recorded.v1',
  'payments.invoice.created.v1',
  'payments.invoice.updated.v1',
  'payments.scholarship.set.v1',
  'payments.scholarship.removed.v1',
  'grades.grade.created.v1',
  'grades.grade.updated.v1',
  'grades.grade.deleted.v1',
  'materials.material.uploaded.v1',
  'materials.post.created.v1',
  'internships.stage.supervisor-assigned.v1',
  'internships.stage.defence-set.v1',
  'scheduling.calendar-event.created.v1',
  'scheduling.calendar-event.updated.v1',
  'scheduling.calendar-event.deleted.v1',
];

type Payload = Record<string, unknown>;

interface Notice {
  kind: string;
  /** The subject: an unread notice with the same ref is replaced by this one. */
  ref: string;
  link: string | null;
  data: NoticeData;
  /** Count the replaced ones and say so ("3 changes") instead of showing only the last. */
  grouped?: boolean;
  /** Tell a person once, ever, about this ref (a daily check repeats itself). */
  once?: boolean;
}

const str = (v: unknown): string => String(v ?? '').trim();
const clip = (v: unknown, n = 300): string => str(v).slice(0, n);
const today = (): string => new Date().toISOString().slice(0, 10);

const HEALTH_LINK = '/dashboard/health-plugin/hospitals';

export interface Recipients {
  /** E-mails of a class's students. */
  roster(ctx: PluginExecutionContext, classId: string): Promise<string[]>;
  /** One student's e-mail. */
  student(ctx: PluginExecutionContext, studentId: string): Promise<string | null>;
}

async function ask<T>(ctx: PluginExecutionContext, plugin: string, operation: string, payload: Payload, key: string): Promise<T | null> {
  const res = await ctx.request(plugin, operation, 1, payload);
  return res.ok ? (((res.payload ?? {}) as Payload)[key] as T | undefined) ?? null : null;
}

/** One row per recipient, replacing their unread notice about the same subject. */
async function send(ctx: PluginExecutionContext, recipients: Array<string | null>, n: Notice): Promise<void> {
  const emails = [...new Set(recipients.map((e) => str(e).toLowerCase()).filter(Boolean))];
  if (!emails.length) return;
  const one = noticeText(n.kind, n.data);
  const many = n.grouped ? noticeText(n.kind, n.data, true) : one;
  const data = JSON.stringify({ ...n.data, ref: n.ref });
  await ctx.tx(async (t) => {
    // Two events about one subject may arrive together: the second must see the first one's row.
    await t.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`notice:${ctx.tenantId}:${n.ref}`]);
    await t.query(
      `WITH person AS (
         SELECT e AS email FROM unnest($1::text[]) AS e
          WHERE NOT ($9::boolean AND EXISTS (
            SELECT 1 FROM notifications__notification x WHERE x.user_email = e AND x.data->>'ref' = $2))
       ), replaced AS (
         DELETE FROM notifications__notification
          WHERE user_email IN (SELECT email FROM person) AND read_at IS NULL AND data->>'ref' = $2
          RETURNING user_email, COALESCE((data->>'count')::int, 1) AS n
       ), counted AS (
         SELECT p.email, CASE WHEN $10::boolean THEN 1 + COALESCE((SELECT SUM(r.n) FROM replaced r WHERE r.user_email = p.email), 0) ELSE 1 END::int AS n
           FROM person p
       )
       INSERT INTO notifications__notification (user_email, kind, title, message, link, data)
       SELECT email, $3,
              left(CASE WHEN n > 1 THEN replace($6::text, '{count}', n::text) ELSE $4::text END, 200),
              left(CASE WHEN n > 1 THEN replace($7::text, '{count}', n::text) ELSE $5::text END, 2000),
              $8, $11::jsonb || jsonb_build_object('count', n)
         FROM counted`,
      [emails, n.ref, n.kind, one.title, one.message, many.title, many.message, n.link, n.once === true, n.grouped === true, data],
    );
  });
  ctx.logger.info('student notices created', { kind: n.kind, recipients: emails.length });
}

export function registerStudentNotices(reg: PluginRegistration, to: Recipients): void {
  const on = (type: string, handler: (p: Payload, ctx: PluginExecutionContext) => Promise<void>) =>
    reg.onEvent(type, 1, async (payload, ctx) => handler((payload ?? {}) as Payload, ctx));

  // --- exams ------------------------------------------------------------------------------------

  const examCancelled = (id: string, e: { name: unknown; date: unknown; start: unknown }): Notice => ({
    kind: 'exam.cancelled', ref: `exam:${id}`, link: '/dashboard/exams', data: { name: clip(e.name, 120), date: str(e.date), start: str(e.start) },
  });

  on('exams.exam.updated', async (p, ctx) => {
    if (!p.moved && !p.cancelled && !p.reinstated) return;
    const id = str(p.id);
    const exam = await ask<Payload>(ctx, 'exams', 'getById', { id }, 'exam');
    if (!exam || str(exam.date) < today()) return;
    const classId = str(p.classId);
    const previous = str(p.previousClassId);
    const cancelled = examCancelled(id, { name: exam.name, date: exam.date, start: exam.startTime });
    // Given to another class: for the first one it no longer takes place.
    if (previous && previous !== classId && !p.reinstated) await send(ctx, await to.roster(ctx, previous), cancelled);
    if (p.cancelled) return send(ctx, await to.roster(ctx, classId), cancelled);
    if (exam.status === 'cancelled') return;
    await send(ctx, await to.roster(ctx, classId), {
      kind: 'exam.changed', ref: `exam:${id}`, link: '/dashboard/exams',
      data: { name: clip(exam.name, 120), date: str(exam.date), start: str(exam.startTime), end: str(exam.endTime), room: clip(exam.roomName ?? exam.room, 80) || null },
    });
  });

  on('exams.exam.deleted', async (p, ctx) => {
    if (str(p.date) < today() || p.status !== 'scheduled') return;
    await send(ctx, await to.roster(ctx, str(p.classId)), examCancelled(str(p.id), { name: p.name, date: p.date, start: p.startTime }));
  });

  on('exams.seating.generated', async (p, ctx) => {
    const examId = str(p.examId);
    const exam = await ask<Payload>(ctx, 'exams', 'getById', { id: examId }, 'exam');
    if (!exam || exam.status === 'cancelled' || str(exam.date) < today()) return;
    const seats = (await ask<Array<{ studentId?: unknown; seatNumber?: unknown }>>(ctx, 'exams', 'getSeating', { examId }, 'seating')) ?? [];
    const emails = await emailsOf(ctx, seats.map((x) => str(x.studentId)));
    for (const seat of seats) {
      await send(ctx, [emails.get(str(seat.studentId)) ?? null], {
        kind: 'exam.seat', ref: `seat:${examId}`, link: '/dashboard/exams',
        data: { name: clip(exam.name, 120), seat: Number(seat.seatNumber), date: str(exam.date), start: str(exam.startTime), room: clip(exam.roomName ?? exam.room, 80) || null },
      });
    }
  });

  on('exams.group.assigned', async (p, ctx) => {
    const id = str(p.assignmentId);
    type Group = { id: string; position: number; roomName: string | null; students: Array<{ studentId: string }> };
    const a = await ask<{ label: string; startDate: string | null; endDate: string | null; groups: Group[] }>(ctx, 'exams', 'getGroupAssignment', { id }, 'assignment');
    if (!a) return;
    const last = a.endDate ?? a.startDate;
    if (last && last < today()) return;
    for (const g of a.groups) {
      if (p.groupId && str(p.groupId) !== g.id) continue;
      const ids = g.students.map((x) => x.studentId).filter((x) => !p.studentId || x === str(p.studentId));
      if (!ids.length) continue;
      const emails = await emailsOf(ctx, ids);
      await send(ctx, [...emails.values()], {
        kind: 'exam.group', ref: `group:${id}`, link: '/dashboard/exams',
        data: { name: clip(a.label, 120), group: g.position, date: a.startDate, endDate: a.endDate, room: clip(g.roomName, 80) || null },
      });
    }
  });

  // --- timetable --------------------------------------------------------------------------------

  const seanceOf = (ctx: PluginExecutionContext, id: string) => ask<Payload>(ctx, 'planning', 'getSeance', { id }, 'seance');

  on('planning.seance.updated', async (p, ctx) => {
    if (!p.visible) return;
    const s = await seanceOf(ctx, str(p.id));
    if (!s || (s.validTo && str(s.validTo) < today())) return;
    const subject = clip(s.matiereName, 120);
    const previous = str(p.previousClasseId);
    if (previous && previous !== str(p.classeId)) {
      await send(ctx, await to.roster(ctx, previous), { kind: 'session.removed', ref: `timetable:${previous}`, link: '/dashboard/timetable', grouped: true, data: { subject } });
    }
    await send(ctx, await to.roster(ctx, str(p.classeId)), {
      kind: 'session.changed', ref: `timetable:${str(p.classeId)}`, link: '/dashboard/timetable', grouped: true,
      data: { subject, weekday: Number(s.dayOfWeek), start: str(s.startTime), end: str(s.endTime), online: s.online === true, room: clip(s.salleName, 80) || null },
    });
  });

  on('planning.seance.deleted', async (p, ctx) => {
    if (p.validTo && str(p.validTo) < today()) return;
    const course = p.matiereLabel || !p.matiereId ? null : await ask<Payload>(ctx, 'courses', 'getById', { id: str(p.matiereId) }, 'course');
    await send(ctx, await to.roster(ctx, str(p.classeId)), {
      kind: 'session.removed', ref: `timetable:${str(p.classeId)}`, link: '/dashboard/timetable', grouped: true,
      data: { subject: clip(p.matiereLabel ?? course?.name, 120) },
    });
  });

  on('planning.seance-occurrence.cancelled', async (p, ctx) => {
    const s = str(p.date) < today() ? null : await seanceOf(ctx, str(p.seanceId));
    if (!s) return;
    await send(ctx, await to.roster(ctx, str(s.classeId)), {
      kind: 'session.cancelled', ref: `session:${str(p.seanceId)}:${str(p.date)}`, link: '/dashboard/timetable',
      data: { subject: clip(s.matiereName, 120), date: str(p.date), start: str(s.startTime), reason: clip(p.reason) || null },
    });
  });

  on('planning.seance-occurrence.restored', async (p, ctx) => {
    const s = !p.wasCancelled || str(p.date) < today() ? null : await seanceOf(ctx, str(p.seanceId));
    if (!s) return;
    await send(ctx, await to.roster(ctx, str(s.classeId)), {
      kind: 'session.restored', ref: `session:${str(p.seanceId)}:${str(p.date)}`, link: '/dashboard/timetable',
      data: { subject: clip(s.matiereName, 120), date: str(p.date), start: str(s.startTime) },
    });
  });

  // --- results ----------------------------------------------------------------------------------

  on('deliberation.pv.status-changed', async (p, ctx) => {
    if (p.status !== 'published') return; // the steps before are the jury's own
    await send(ctx, await to.roster(ctx, str(p.classId)), { kind: 'jury.published', ref: `jury:${str(p.id)}`, link: '/dashboard/grades', data: {} });
  });

  const gradeChanged = async (p: Payload, ctx: PluginExecutionContext) => {
    if (!p.published || p.changed === false) return; // an unpublished mark is not the student's to see
    // Never the mark itself, nor whose hand changed it: the grades page shows it.
    await send(ctx, [await to.student(ctx, str(p.studentId))], {
      kind: 'grade.changed', ref: `grades:${str(p.classId)}:${str(p.studentId)}`, link: '/dashboard/grades', grouped: true, data: {},
    });
  };
  on('grades.grade.created', gradeChanged);
  on('grades.grade.updated', gradeChanged);
  on('grades.grade.deleted', gradeChanged);

  // --- complaints and requests ------------------------------------------------------------------
  // Students have no page that lists these, so the notice carries the answer itself.

  on('complaints.complaint.updated', async (p, ctx) => {
    if (!p.answered && !p.statusChanged) return;
    const c = await ask<Payload>(ctx, 'complaints', 'getById', { id: str(p.id) }, 'complaint');
    if (!c || (c.status === 'open' && !p.answered)) return;
    await send(ctx, [await to.student(ctx, str(p.studentId))], {
      kind: 'complaint.answered', ref: `complaint:${str(p.id)}`, link: null,
      data: { subject: clip(c.subject, 120), status: str(c.status), reply: clip(c.response, 1500) || null },
    });
  });

  on('students.request.updated', async (p, ctx) => {
    if (!p.answered && !p.statusChanged) return;
    const list = (await ask<Payload[]>(ctx, 'students', 'listRequests', { studentId: str(p.studentId) }, 'requests')) ?? [];
    const r = list.find((x) => str(x.id) === str(p.id));
    if (!r || (r.status === 'pending' && !p.answered)) return;
    await send(ctx, [await to.student(ctx, str(p.studentId))], {
      kind: 'request.answered', ref: `request:${str(p.id)}`, link: null,
      data: { status: str(r.status), reply: clip(r.adminResponse, 1500) || null },
    });
  });

  // --- hospital internships ---------------------------------------------------------------------

  on('health-internships.placement.changed', async (p, ctx) => {
    await send(ctx, [await to.student(ctx, str(p.studentId))], {
      kind: 'clinical.placement', ref: `placement:${str(p.id)}`, link: HEALTH_LINK,
      data: {
        action: str(p.action), hospital: clip(p.hospitalName, 120), department: clip(p.departmentName, 120),
        date: str(p.startDate) || null, endDate: str(p.endDate) || null, reason: clip(p.reason) || null,
      },
    });
  });

  on('health-internships.clearance.reviewed', async (p, ctx) => {
    await send(ctx, [await to.student(ctx, str(p.studentId))], {
      kind: 'clinical.file', ref: `health-file:${str(p.studentId)}`, link: HEALTH_LINK, data: { approved: p.decision === 'verify' },
    });
  });

  // --- fees -------------------------------------------------------------------------------------

  const due = (kind: string) => async (p: Payload, ctx: PluginExecutionContext) => {
    await send(ctx, [await to.student(ctx, str(p.studentId))], {
      kind, ref: `${kind}:${str(p.id)}:${str(p.dueDate)}`, link: '/dashboard/payments', once: true,
      data: { amount: Number(p.amount), date: str(p.dueDate) },
    });
  };
  on('payments.payment.due-soon', due('payment.due-soon'));
  on('payments.payment.overdue', due('payment.overdue'));

  on('payments.receipt.recorded', async (p, ctx) => {
    if (p.direction !== 'in') return;
    await send(ctx, [await to.student(ctx, str(p.studentId))], {
      kind: 'payment.received', ref: `receipt:${str(p.id)}`, link: '/dashboard/payments', data: { amount: Number(p.amount) },
    });
  });
  on('payments.payment.marked-paid', async (p, ctx) => {
    if (!p.settled || p.direction !== 'in') return; // a part payment has no amount to announce here
    await send(ctx, [await to.student(ctx, str(p.studentId))], {
      kind: 'payment.received', ref: `paid:${str(p.id)}`, link: '/dashboard/payments', data: { amount: Number(p.amount) },
    });
  });

  const invoice = async (p: Payload, ctx: PluginExecutionContext) => {
    if (!p.issued) return;
    await send(ctx, [await to.student(ctx, str(p.studentId))], {
      kind: 'invoice.issued', ref: `invoice:${str(p.id)}`, link: '/dashboard/payments', data: { number: str(p.invoiceNumber) },
    });
  };
  on('payments.invoice.created', invoice);
  on('payments.invoice.updated', invoice);

  const scholarship = (action: (p: Payload) => string) => async (p: Payload, ctx: PluginExecutionContext) => {
    await send(ctx, [await to.student(ctx, str(p.studentId))], {
      kind: 'scholarship.changed', ref: `scholarship:${str(p.studentId)}`, link: '/dashboard/payments', data: { action: action(p) },
    });
  };
  on('payments.scholarship.set', scholarship((p) => (p.isNew ? 'granted' : 'updated')));
  on('payments.scholarship.removed', scholarship(() => 'removed'));

  // --- courses, class, internship, calendar -----------------------------------------------------

  const material = async (p: Payload, ctx: PluginExecutionContext) => {
    const courseId = str(p.courseId);
    const classIds = new Set<string>();
    if (p.classId) classIds.add(str(p.classId));
    else {
      // Not limited to one class: every class that follows the subject (the same two sources the
      // gateway uses to decide which subjects a student may open).
      const [assigned, classes] = await Promise.all([
        ask<Array<{ classId?: unknown }>>(ctx, 'classes', 'listCourseTeachers', { courseId }, 'assignments'),
        ask<Array<{ id?: unknown; course_id?: unknown }>>(ctx, 'classes', 'list', {}, 'classes'),
      ]);
      for (const a of assigned ?? []) classIds.add(str(a.classId));
      for (const c of classes ?? []) if (str(c.course_id) === courseId) classIds.add(str(c.id));
    }
    const emails: string[] = [];
    for (const classId of classIds) emails.push(...(await to.roster(ctx, classId)));
    if (!emails.length) return;
    const course = await ask<Payload>(ctx, 'courses', 'getById', { id: courseId }, 'course');
    await send(ctx, emails, {
      kind: 'material.added', ref: `material:${courseId}`, link: '/dashboard/elearning', grouped: true,
      data: { name: clip(p.title, 200), course: clip(course?.name, 120) },
    });
  };
  on('materials.material.uploaded', material);
  on('materials.post.created', material);

  on('students.student.class-changed', async (p, ctx) => {
    const cls = await ask<Payload>(ctx, 'classes', 'getById', { id: str(p.to) }, 'class');
    if (!cls?.name) return;
    await send(ctx, [await to.student(ctx, str(p.studentId))], {
      kind: 'class.changed', ref: `class:${str(p.studentId)}`, link: '/dashboard/timetable', data: { name: clip(cls.name, 120) },
    });
  });

  on('internships.stage.supervisor-assigned', async (p, ctx) => {
    const teacher = await ask<Payload>(ctx, 'teachers', 'getById', { id: str(p.teacherId) }, 'teacher');
    if (!teacher?.name) return;
    await send(ctx, [await to.student(ctx, str(p.studentId))], {
      kind: 'internship.supervisor', ref: `supervisor:${str(p.stageId)}`, link: '/dashboard/internships', data: { name: clip(teacher.name, 120) },
    });
  });

  on('internships.stage.defence-set', async (p, ctx) => {
    if (str(p.date) < today()) return;
    await send(ctx, [await to.student(ctx, str(p.studentId))], {
      kind: 'internship.defence', ref: `defence:${str(p.stageId)}`, link: '/dashboard/internships',
      data: { date: str(p.date), start: str(p.time) === '00:00' ? null : str(p.time), room: clip(p.room, 80) || null },
    });
  });

  const calendar = async (ctx: PluginExecutionContext, action: string, e: { title: unknown; date: unknown; endDate: unknown }) => {
    const endDate = str(e.endDate) || null;
    if ((endDate ?? str(e.date)) < today()) return;
    const students = (await ask<Array<{ email?: string | null }>>(ctx, 'students', 'list', { excludeStatus: 'dropped_out' }, 'students')) ?? [];
    // No page of the student's shows the school calendar: the notice says it all.
    await send(ctx, students.map((x) => x.email ?? null), {
      kind: 'calendar.changed', ref: 'calendar', link: null, grouped: true,
      data: { action, name: clip(e.title, 120), date: str(e.date), endDate },
    });
  };
  on('scheduling.calendar-event.created', (p, ctx) => calendar(ctx, 'added', { title: p.title, date: p.date, endDate: p.endDate }));
  on('scheduling.calendar-event.deleted', (p, ctx) => calendar(ctx, 'removed', { title: p.title, date: p.date, endDate: p.endDate }));
  on('scheduling.calendar-event.updated', async (p, ctx) => {
    if (!p.moved) return;
    const e = await ask<Payload>(ctx, 'scheduling', 'getEvent', { id: str(p.id) }, 'event');
    if (e) await calendar(ctx, 'moved', { title: e.title, date: e.date, endDate: e.endDate });
  });
}

/** Student id → e-mail, in one request. */
async function emailsOf(ctx: PluginExecutionContext, ids: string[]): Promise<Map<string, string>> {
  const rows = (await ask<Array<{ id: unknown; email?: string | null }>>(ctx, 'students', 'getBasics', { ids }, 'students')) ?? [];
  return new Map(rows.filter((r) => str(r.email)).map((r) => [str(r.id), str(r.email).toLowerCase()]));
}
