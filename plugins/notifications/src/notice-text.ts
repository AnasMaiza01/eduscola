/**
 * English wording of the student notices, stored with each one.
 *
 * The web app does not show it: it writes the sentence itself, in the reader's language, from
 * `kind` + `data` (apps/web/src/utils/notificationText.ts, to keep in step with this file).
 * Clients that do not do that yet show this text.
 */
export type NoticeData = Record<string, string | number | boolean | null | undefined>;

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const s = (v: unknown) => String(v ?? '');
/** '2026-10-01' → '01/10/2026'. */
const day = (v: unknown) => s(v).split('-').reverse().join('/');
const period = (d: NoticeData) => (d.endDate && d.endDate !== d.date ? `From ${day(d.date)} to ${day(d.endDate)}.` : `${day(d.date)}.`);
const room = (d: NoticeData) => (d.room ? `Room: ${s(d.room)}.` : '');
const lines = (...parts: string[]) => parts.filter(Boolean).join(' ');

/** `many` = several unread notices of the same subject shown as one; `{count}` stays in the text. */
export function noticeText(kind: string, d: NoticeData, many = false): { title: string; message: string } {
  switch (kind) {
    case 'exam.changed':
      return { title: `Exam changed: ${s(d.name)}`, message: lines(`It is now on ${day(d.date)}, from ${s(d.start)} to ${s(d.end)}.`, room(d)) };
    case 'exam.cancelled':
      return { title: `Exam cancelled: ${s(d.name)}`, message: `It was planned on ${day(d.date)} at ${s(d.start)}.` };
    case 'exam.seat':
      return { title: `Your seat for ${s(d.name)}`, message: lines(`Seat ${s(d.seat)}, on ${day(d.date)} at ${s(d.start)}.`, room(d)) };
    case 'exam.group':
      return { title: `Your group for ${s(d.name)}`, message: lines(`You are in group ${s(d.group)}.`, d.date ? period(d) : '', room(d)) };
    case 'session.cancelled':
      return { title: `Class cancelled: ${s(d.subject)}`, message: lines(`There is no class on ${day(d.date)} at ${s(d.start)}.`, d.reason ? `Reason: ${s(d.reason)}` : '') };
    case 'session.restored':
      return { title: `Class back on: ${s(d.subject)}`, message: `The class on ${day(d.date)} at ${s(d.start)} takes place after all.` };
    case 'session.changed':
      if (many) return { title: 'Your timetable changed', message: '{count} changes. Check your timetable.' };
      return { title: `Timetable changed: ${s(d.subject)}`, message: lines(`The class is now on ${DAYS[Number(d.weekday) - 1] ?? ''} from ${s(d.start)} to ${s(d.end)}.`, d.online ? 'It is online.' : room(d)) };
    case 'session.removed':
      if (many) return { title: 'Your timetable changed', message: '{count} changes. Check your timetable.' };
      return { title: `Class removed: ${s(d.subject)}`, message: 'It is no longer in your timetable.' };
    case 'jury.published':
      return { title: 'Jury decisions published', message: 'The jury has published its decisions for your class.' };
    case 'complaint.answered':
      return {
        title: `Your complaint: ${s(d.subject)}`,
        message: lines(d.status === 'resolved' ? 'It is resolved.' : d.status === 'in_progress' ? 'It is being handled.' : '', d.reply ? `Answer: ${s(d.reply)}` : ''),
      };
    case 'request.answered':
      return {
        title: d.status === 'approved' ? 'Your request was approved' : d.status === 'rejected' ? 'Your request was declined' : 'Your request was answered',
        message: d.reply ? `Answer: ${s(d.reply)}` : '',
      };
    case 'clinical.placement': {
      const title = {
        assigned: 'You have a clinical placement', accepted: 'Clinical placement accepted', refused: 'Clinical placement refused',
        cancelled: 'Clinical placement cancelled', dates: 'Clinical placement: new dates',
      }[s(d.action)] ?? 'Clinical placement';
      const dates = d.date && d.endDate ? period(d) : d.date ? `It starts on ${day(d.date)}.` : '';
      return { title, message: lines(`${[d.hospital, d.department].filter(Boolean).join(', ')}.`, d.action === 'cancelled' || d.action === 'refused' ? '' : dates, d.reason ? `Reason: ${s(d.reason)}` : '') };
    }
    case 'clinical.file':
      return d.approved
        ? { title: 'Health file approved', message: 'You can now take a clinical placement.' }
        : { title: 'Health file to correct', message: 'Open your file to see what is missing.' };
    case 'payment.due-soon':
      return { title: 'Payment due soon', message: `${s(d.amount)} DT to pay by ${day(d.date)}.` };
    case 'payment.overdue':
      return { title: 'Payment overdue', message: `${s(d.amount)} DT was due on ${day(d.date)}.` };
    case 'payment.received':
      return { title: 'Payment received', message: `We recorded your payment of ${s(d.amount)} DT.` };
    case 'invoice.issued':
      return { title: 'New invoice', message: `Invoice ${s(d.number)} is ready.` };
    case 'scholarship.changed':
      return {
        title: d.action === 'granted' ? 'Scholarship granted' : d.action === 'removed' ? 'Scholarship removed' : 'Scholarship updated',
        message: 'Check your payments for the new balance.',
      };
    case 'grade.changed':
      return { title: 'Your grades changed', message: many ? '{count} changes since your results were published.' : 'One of your published grades was changed.' };
    case 'material.added':
      if (many) return { title: `New course documents: ${s(d.course)}`, message: '{count} new documents.' };
      return { title: `New in ${s(d.course)}`, message: s(d.name) };
    case 'class.changed':
      return { title: 'You changed class', message: `You are now in ${s(d.name)}.` };
    case 'internship.supervisor':
      return { title: 'Your internship supervisor', message: `${s(d.name)} is your academic supervisor.` };
    case 'internship.defence':
      return { title: 'Internship defence scheduled', message: lines(d.start ? `It is on ${day(d.date)} at ${s(d.start)}.` : `On ${day(d.date)}.`, room(d)) };
    case 'calendar.changed':
      if (many) return { title: 'The school calendar changed', message: '{count} changes in the calendar.' };
      return {
        title: d.action === 'removed' ? `Cancelled: ${s(d.name)}` : d.action === 'moved' ? `New date: ${s(d.name)}` : `In the calendar: ${s(d.name)}`,
        message: d.action === 'removed' ? 'It is no longer in the school calendar.' : period(d),
      };
    default:
      return { title: kind, message: '' };
  }
}
