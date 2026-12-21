import type { ReactNode } from 'react';
import { Award, BookOpen, CalendarDays, FileSpreadsheet, FileText, GraduationCap, Hospital, Megaphone, MessageSquareReply, TrendingUp, Users, Wallet } from 'lucide-react';

const VIOLET = 'bg-violet-50 text-violet-600 dark:bg-violet-500/10';
const GREEN = 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10';
const AMBER = 'bg-amber-50 text-amber-600 dark:bg-amber-500/10';
const RED = 'bg-red-50 text-red-600 dark:bg-red-500/10';
const BRAND = 'bg-brand-50 text-brand-600 dark:bg-brand-500/10';

/** Icon and colours of a notification kind (the header bell and the notifications page). */
export function notificationIcon(kind: string, size: number): { icon: ReactNode; cls: string } {
  if (kind === 'attendance.warning') return { icon: <GraduationCap size={size} />, cls: RED };
  if (kind === 'exam.cancelled') return { icon: <FileSpreadsheet size={size} />, cls: RED };
  if (kind === 'session.cancelled' || kind === 'session.removed') return { icon: <CalendarDays size={size} />, cls: RED };
  if (kind === 'payment.overdue') return { icon: <Wallet size={size} />, cls: RED };
  if (kind === 'payment.received') return { icon: <Wallet size={size} />, cls: GREEN };
  if (kind.startsWith('exam.')) return { icon: <FileSpreadsheet size={size} />, cls: VIOLET };
  if (kind.startsWith('session.') || kind === 'calendar.changed') return { icon: <CalendarDays size={size} />, cls: VIOLET };
  if (kind === 'results.published' || kind === 'grade.changed') return { icon: <TrendingUp size={size} />, cls: GREEN };
  if (kind === 'jury.published' || kind === 'scholarship.changed') return { icon: <Award size={size} />, cls: GREEN };
  if (kind.startsWith('payment.') || kind === 'teacher-payment.due' || kind === 'invoice.issued') return { icon: <Wallet size={size} />, cls: AMBER };
  if (kind.startsWith('document.')) return { icon: <FileText size={size} />, cls: BRAND };
  if (kind === 'material.added') return { icon: <BookOpen size={size} />, cls: BRAND };
  if (kind === 'complaint.answered' || kind === 'request.answered') return { icon: <MessageSquareReply size={size} />, cls: BRAND };
  if (kind.startsWith('clinical.')) return { icon: <Hospital size={size} />, cls: BRAND };
  if (kind === 'class.changed' || kind === 'internship.supervisor') return { icon: <Users size={size} />, cls: BRAND };
  return { icon: <Megaphone size={size} />, cls: BRAND };
}
