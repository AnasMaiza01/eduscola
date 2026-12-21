import type { PortalNotification } from '../api';
import type { I18n } from '../i18n';
import { msg } from '../i18n/runtime';

const DAYS = [msg('Monday'), msg('Tuesday'), msg('Wednesday'), msg('Thursday'), msg('Friday'), msg('Saturday'), msg('Sunday')];

/**
 * The title and message of a notification, in the reader's language.
 *
 * A notice sent with its facts (`data`) is worded here, by kind; the names, dates and answers inside
 * it are data and stay as they are. A notice without facts, or of a kind this version does not know,
 * shows the text stored with it. Keep in step with plugins/notifications/src/notice-text.ts.
 */
export function notificationText(n: Pick<PortalNotification, 'kind' | 'title' | 'message' | 'data'>, i18n: Pick<I18n, 't' | 'plural' | 'formatDate' | 'formatCurrency'>): { title: string; message: string } {
  const d = n.data;
  if (!d) return { title: n.title, message: n.message };
  const { t, plural, formatDate, formatCurrency } = i18n;
  const s = (k: string) => (d[k] == null ? '' : String(d[k]));
  const date = (k = 'date') => formatDate(s(k));
  const count = Number(d.count ?? 1);
  const lines = (...parts: string[]) => parts.filter(Boolean).join(' ');
  const room = () => (s('room') ? t('notice::Room: {room}.', { room: s('room') }) : '');
  const reason = () => (s('reason') ? t('notice::Reason: {reason}', { reason: s('reason') }) : '');
  const answer = () => (s('reply') ? t('notice::Answer: {reply}', { reply: s('reply') }) : '');
  const period = () => (s('endDate') && s('endDate') !== s('date') ? t('notice::From {start} to {end}.', { start: date(), end: date('endDate') }) : t('On {date}.', { date: date() }));

  switch (n.kind) {
    case 'exam.changed':
      return {
        title: t('Exam changed: {name}', { name: s('name') }),
        message: lines(t('It is now on {date}, from {start} to {end}.', { date: date(), start: s('start'), end: s('end') }), room()),
      };
    case 'exam.cancelled':
      return { title: t('Exam cancelled: {name}', { name: s('name') }), message: t('It was planned on {date} at {start}.', { date: date(), start: s('start') }) };
    case 'exam.seat':
      return { title: t('Your seat for {name}', { name: s('name') }), message: lines(t('Seat {seat}, on {date} at {start}.', { seat: s('seat'), date: date(), start: s('start') }), room()) };
    case 'exam.group':
      return { title: t('Your group for {name}', { name: s('name') }), message: lines(t('You are in group {group}.', { group: s('group') }), s('date') ? period() : '', room()) };
    case 'session.cancelled':
      return { title: t('Class cancelled: {subject}', { subject: s('subject') }), message: lines(t('There is no class on {date} at {start}.', { date: date(), start: s('start') }), reason()) };
    case 'session.restored':
      return { title: t('Class back on: {subject}', { subject: s('subject') }), message: t('The class on {date} at {start} takes place after all.', { date: date(), start: s('start') }) };
    case 'session.changed':
    case 'session.removed': {
      if (count > 1) return { title: t('Your timetable changed'), message: plural(count, { one: '{count} change. Check your timetable.', other: '{count} changes. Check your timetable.' }) };
      if (n.kind === 'session.removed') return { title: t('Class removed: {subject}', { subject: s('subject') }), message: t('It is no longer in your timetable.') };
      const label = DAYS[Number(d.weekday) - 1];
      return {
        title: t('Timetable changed: {subject}', { subject: s('subject') }),
        message: lines(t('New time: {day}, from {start} to {end}.', { day: label ? t(label) : '', start: s('start'), end: s('end') }), d.online ? t('It is online.') : room()),
      };
    }
    case 'jury.published':
      return { title: t('Jury decisions published'), message: t('The jury has published its decisions for your class.') };
    case 'grade.changed':
      return {
        title: t('Your grades changed'),
        message: count > 1
          ? plural(count, { one: '{count} change since your results were published.', other: '{count} changes since your results were published.' })
          : t('One of your published grades was changed.'),
      };
    case 'complaint.answered':
      return {
        title: t('Your complaint: {subject}', { subject: s('subject') }),
        message: lines(d.status === 'resolved' ? t('It is resolved.') : d.status === 'in_progress' ? t('It is being handled.') : '', answer()),
      };
    case 'request.answered':
      return {
        title: d.status === 'approved' ? t('Your request was approved') : d.status === 'rejected' ? t('Your request was declined') : t('Your request was answered'),
        message: answer(),
      };
    case 'clinical.placement': {
      const title = d.action === 'assigned' ? t('You have a clinical placement')
        : d.action === 'accepted' ? t('Clinical placement accepted')
          : d.action === 'refused' ? t('Clinical placement refused')
            : d.action === 'cancelled' ? t('Clinical placement cancelled')
              : t('Clinical placement: new dates');
      const place = [s('hospital'), s('department')].filter(Boolean).join(', ');
      const when = d.action === 'refused' || d.action === 'cancelled' ? '' : s('date') && s('endDate') ? period() : s('date') ? t('It starts on {date}.', { date: date() }) : '';
      return { title, message: lines(place ? `${place}.` : '', when, reason()) };
    }
    case 'clinical.file':
      return d.approved
        ? { title: t('Health file approved'), message: t('You can now take a clinical placement.') }
        : { title: t('Health file to correct'), message: t('Open your file to see what is missing.') };
    case 'payment.due-soon':
      return { title: t('Payment due soon'), message: t('{amount} to pay by {date}.', { amount: formatCurrency(Number(d.amount)), date: date() }) };
    case 'payment.overdue':
      return { title: t('Payment overdue'), message: t('{amount} was due on {date}.', { amount: formatCurrency(Number(d.amount)), date: date() }) };
    case 'payment.received':
      return { title: t('Payment received'), message: t('We recorded your payment of {amount}.', { amount: formatCurrency(Number(d.amount)) }) };
    case 'invoice.issued':
      return { title: t('New invoice'), message: t('Invoice {number} is ready.', { number: s('number') }) };
    case 'scholarship.changed':
      return {
        title: d.action === 'granted' ? t('Scholarship granted') : d.action === 'removed' ? t('Scholarship removed') : t('Scholarship updated'),
        message: t('Check your payments for the new balance.'),
      };
    case 'material.added':
      return count > 1
        ? { title: t('New documents in {course}', { course: s('course') }), message: plural(count, { one: '{count} new document.', other: '{count} new documents.' }) }
        : { title: t('New in {course}', { course: s('course') }), message: s('name') };
    case 'class.changed':
      return { title: t('You changed class'), message: t('You are now in {name}.', { name: s('name') }) };
    case 'internship.supervisor':
      return { title: t('Your internship supervisor'), message: t('{name} is your academic supervisor.', { name: s('name') }) };
    case 'internship.defence':
      return { title: t('Internship defence scheduled'), message: lines(s('start') ? t('It is on {date} at {start}.', { date: date(), start: s('start') }) : t('On {date}.', { date: date() }), room()) };
    case 'calendar.changed':
      if (count > 1) return { title: t('The school calendar changed'), message: plural(count, { one: '{count} change in the calendar.', other: '{count} changes in the calendar.' }) };
      return {
        title: d.action === 'removed' ? t('Event cancelled: {name}', { name: s('name') }) : d.action === 'moved' ? t('New date: {name}', { name: s('name') }) : t('In the calendar: {name}', { name: s('name') }),
        message: d.action === 'removed' ? t('It is no longer in the school calendar.') : period(),
      };
    default:
      return { title: n.title, message: n.message };
  }
}
