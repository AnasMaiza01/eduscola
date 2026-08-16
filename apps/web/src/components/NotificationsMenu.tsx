import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Banknote, CheckCircle2, Inbox, Loader2, Mail, Wallet } from 'lucide-react';
import { apiInbox, Message } from '../api';

/**
 * Header "Alerts" menu + dropdown. Distinct from NotificationBell (portal
 * academic notifications — exam scheduled, results published, etc.): this one
 * is unread internal messages plus (when the tenant has those features)
 * overdue student payments and pending teacher payments. Both used to render
 * as an identical bell icon side by side in the header with no way to tell
 * them apart at a glance — reported as "2 notifications buttons" — so this one
 * uses a different icon/label. Each row navigates to the relevant page.
 * Closes on outside-click, Escape, or navigation.
 */
export function NotificationsMenu({
  unreadCount,
  overdue,
  pendingTeacher,
  showPayments,
  showTeacherPay,
}: {
  unreadCount: number;
  overdue: number;
  pendingTeacher: number;
  showPayments: boolean;
  showTeacherPay: boolean;
}) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Message[] | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  const paymentAlert = showPayments && overdue > 0;
  const teacherPayAlert = showTeacherPay && pendingTeacher > 0;
  const total = unreadCount + (paymentAlert ? 1 : 0) + (teacherPayAlert ? 1 : 0);

  // Lazily load recent unread messages the first time the menu opens (and when
  // something signals a change while it's open).
  useEffect(() => {
    if (!open) return;
    let alive = true;
    const load = () =>
      apiInbox('inbox')
        .then((all) => alive && setMessages(all.filter((m) => !m.isRead).slice(0, 6)))
        .catch(() => alive && setMessages([]));
    load();
    window.addEventListener('messages:changed', load);
    return () => {
      alive = false;
      window.removeEventListener('messages:changed', load);
    };
  }, [open]);

  // Close on outside-click / Escape.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const go = (path: string) => {
    setOpen(false);
    navigate(path);
  };

  const relTime = (iso: string): string => {
    const diff = Date.now() - new Date(iso).getTime();
    const m = Math.round(diff / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return `${m}m ago`;
    const h = Math.round(m / 60);
    if (h < 24) return `${h}h ago`;
    return `${Math.round(h / 24)}d ago`;
  };

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((v) => !v)}
        className="relative grid h-9 w-9 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
        title="Alerts"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <Inbox size={18} />
        {total > 0 && (
          <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white">
            {total > 9 ? '9+' : total}
          </span>
        )}
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 z-50 mt-2 w-80 overflow-hidden rounded-xl border border-surface-200 bg-white shadow-elevated dark:border-surface-700 dark:bg-surface-900"
        >
          <div className="flex items-center justify-between border-b border-surface-100 px-4 py-2.5 dark:border-surface-800">
            <p className="text-sm font-semibold">Alerts</p>
            {total > 0 && <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">{total} new</span>}
          </div>

          <div className="max-h-96 overflow-y-auto">
            {/* Finance alerts first — they're time-sensitive. */}
            {paymentAlert && (
              <button onClick={() => go('/dashboard/payments')} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-surface-50 dark:hover:bg-surface-800/60">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-red-50 text-red-600 dark:bg-red-500/10"><Wallet size={16} /></span>
                <span className="min-w-0 flex-1 text-sm">
                  <span className="font-medium">{overdue} payment{overdue === 1 ? '' : 's'} overdue</span>
                  <span className="block text-xs text-surface-400">Review student payments</span>
                </span>
              </button>
            )}
            {teacherPayAlert && (
              <button onClick={() => go('/dashboard/teacher-payments')} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-surface-50 dark:hover:bg-surface-800/60">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-amber-50 text-amber-600 dark:bg-amber-500/10"><Banknote size={16} /></span>
                <span className="min-w-0 flex-1 text-sm">
                  <span className="font-medium">{pendingTeacher} teacher payment{pendingTeacher === 1 ? '' : 's'} pending</span>
                  <span className="block text-xs text-surface-400">Review teacher pay</span>
                </span>
              </button>
            )}

            {/* Unread messages. */}
            {messages === null && unreadCount > 0 ? (
              <div className="grid place-items-center py-6 text-surface-400"><Loader2 size={18} className="animate-spin" /></div>
            ) : (
              (messages ?? []).map((m) => (
                <button key={m.id} onClick={() => go('/dashboard/messages')} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-surface-50 dark:hover:bg-surface-800/60">
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-500/10"><Mail size={16} /></span>
                  <span className="min-w-0 flex-1 text-sm">
                    <span className="block truncate font-medium">{m.senderName ?? m.senderEmail}</span>
                    <span className="block truncate text-xs text-surface-500">{m.subject}</span>
                  </span>
                  <span className="shrink-0 text-[11px] text-surface-400">{relTime(m.createdAt)}</span>
                </button>
              ))
            )}

            {/* Empty state — nothing pending and no unread messages loaded. */}
            {total === 0 && (messages === null || messages.length === 0) && (
              <div className="flex flex-col items-center gap-2 px-4 py-8 text-center text-sm text-surface-400">
                <CheckCircle2 size={22} className="text-emerald-400" />
                You&apos;re all caught up
              </div>
            )}
          </div>

          <button onClick={() => go('/dashboard/messages')} className="w-full border-t border-surface-100 py-2.5 text-center text-xs font-medium text-brand-600 hover:bg-surface-50 dark:border-surface-800 dark:text-brand-300 dark:hover:bg-surface-800/60">
            View all messages
          </button>
        </div>
      )}
    </div>
  );
}
