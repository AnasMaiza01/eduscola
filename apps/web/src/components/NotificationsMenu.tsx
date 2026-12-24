import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Banknote, CheckCircle2, Inbox, Loader2, Mail, Wallet, X } from 'lucide-react';
import { apiDeleteMessage, apiInbox, apiMarkMessageRead, Message } from '../api';
import { useAuth } from '../auth';
import { useI18n } from '../i18n';

/**
 * Header "Alerts" menu + dropdown. Distinct from NotificationBell (portal
 * academic notifications — exam scheduled, results published, etc.): this one
 * is unread internal messages plus (when the tenant has those features)
 * overdue student payments and pending teacher payments. Both used to render
 * as an identical bell icon side by side in the header with no way to tell
 * them apart at a glance — reported as "2 notifications buttons" — so this one
 * uses a different icon/label. Closes on outside-click, Escape, or navigation.
 *
 * Message rows mark-as-read on click and carry a per-row delete, mirroring
 * MessagesPage's own `openMessage`/`remove` (feedback #414, iteam_university:
 * "I cannot mark alerts read or delete them, and the red-circle count doesn't
 * disappear" — true before this: a row only NAVIGATED to /dashboard/messages
 * without touching read state, so the badge (driven by `unreadCount`, an
 * AppShell prop refreshed on `messages:changed`) never moved unless the user
 * separately found and reopened that exact message on the Messages page).
 * The payment/teacher-payment rows stay navigate-only on purpose — they are a
 * live COUNT of unresolved records (overdue balances), not individual
 * read/unread items, so there is nothing to "mark read" or delete there; the
 * debt is still owed regardless of whether the alert was glanced at.
 */
export function NotificationsMenu({
  unreadCount,
  overdue,
  pendingTeacher,
  countsReady = false,
  showPayments,
  showTeacherPay,
}: {
  unreadCount: number;
  overdue: number;
  pendingTeacher: number;
  /** Whether the three counts above are real yet, or still their initial zeros. */
  countsReady?: boolean;
  showPayments: boolean;
  showTeacherPay: boolean;
}) {
  const { t, plural } = useI18n();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Message[] | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  const paymentAlert = showPayments && overdue > 0;
  const teacherPayAlert = showTeacherPay && pendingTeacher > 0;
  const total = unreadCount + (paymentAlert ? 1 : 0) + (teacherPayAlert ? 1 : 0);

  /**
   * The red badge disappears once the bell has been opened, and only comes
   * back once there is something genuinely NEW beyond what was already shown
   * — opening the menu is "I've seen what's here right now," not "I've dealt
   * with it" (the items themselves — messages, payment alerts — are
   * unaffected; this only gates the header dot).
   *
   * `seenTotal` is a watermark, not a one-time snapshot: it ratchets DOWN
   * automatically whenever `total` drops (a message gets read/deleted, a
   * payment gets settled), so a later genuine arrival is never masked by a
   * stale higher peak from earlier. It only ratchets UP when the bell is
   * opened. Example: open at total=5 (watermark→5, badge hidden) → two
   * messages get read, total drops to 3 (watermark follows to 3, still
   * hidden) → one new message arrives, total=4 → 4 > 3, badge reappears —
   * correctly flagged as new even though 4 is still below the original 5.
   *
   * PERSISTED to localStorage, because as component state alone it reset to 0
   * on every page load — so the badge came straight back on refresh even
   * though nothing new had arrived, which is exactly what "seen" is supposed
   * to prevent. Keyed by school AND user: a shared browser must not carry one
   * person's (or one school's) watermark over to the next, and the counts
   * differ per school anyway. Every access is wrapped in try/catch — storage
   * throws in private mode / embedded webviews, and a bell that cannot render
   * because it failed to read a cosmetic flag would be a far worse bug than
   * the badge simply reappearing.
   */
  const { user } = useAuth();
  const seenKey = user?.userId ? `eduscola.alerts.seen:${user.tenantId}:${user.userId}` : null;

  const readSeen = useCallback((): number => {
    try {
      const raw = seenKey ? localStorage.getItem(seenKey) : null;
      const n = raw == null ? 0 : Number(raw);
      return Number.isFinite(n) && n >= 0 ? n : 0;
    } catch {
      return 0;
    }
  }, [seenKey]);

  const [seenTotal, setSeenTotal] = useState(readSeen);
  // Re-read when the key resolves or changes (session restored, school switched).
  useEffect(() => { setSeenTotal(readSeen()); }, [readSeen]);

  const rememberSeen = useCallback((n: number) => {
    setSeenTotal(n);
    try {
      if (seenKey) localStorage.setItem(seenKey, String(n));
    } catch {
      /* storage unavailable — the watermark just won't survive this reload */
    }
  }, [seenKey]);

  // Gated on `countsReady`: before the summaries resolve `total` is 0 for
  // everyone, and ratcheting on that zero wiped the stored watermark on every
  // single page load — the badge then reappeared on refresh with nothing new,
  // which is the bug this whole mechanism exists to prevent.
  useEffect(() => {
    if (countsReady && total < seenTotal) rememberSeen(total);
  }, [countsReady, total, seenTotal, rememberSeen]);
  const badgeCount = total > seenTotal ? total : 0;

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

  function openMessage(m: Message) {
    if (!m.isRead) {
      // Recount after the write, not beside it (feedback #748).
      apiMarkMessageRead(m.id)
        .then(() => window.dispatchEvent(new Event('messages:changed')))
        .catch(() => undefined);
      setMessages((list) => (list ?? []).map((x) => (x.id === m.id ? { ...x, isRead: true } : x)));
    }
    go('/dashboard/messages');
  }

  function removeMessage(e: React.MouseEvent, m: Message) {
    e.stopPropagation();
    if (!window.confirm(t('Delete this message from your mailbox?'))) return;
    setMessages((list) => (list ?? []).filter((x) => x.id !== m.id));
    apiDeleteMessage(m.id)
      .then(() => window.dispatchEvent(new Event('messages:changed')))
      .catch(() => undefined);
  }

  const relTime = (iso: string): string => {
    const diff = Date.now() - new Date(iso).getTime();
    const m = Math.round(diff / 60000);
    if (m < 1) return t('just now');
    if (m < 60) return t('{count}m ago', { count: m });
    const h = Math.round(m / 60);
    if (h < 24) return t('{count}h ago', { count: h });
    return t('{count}d ago', { count: Math.round(h / 24) });
  };

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => {
          setOpen((v) => {
            const next = !v;
            if (next) rememberSeen(total);
            return next;
          });
        }}
        className="relative grid h-9 w-9 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
        title={t('Alerts')}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <Inbox size={18} />
        {badgeCount > 0 && (
          <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white">
            {badgeCount > 9 ? '9+' : badgeCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 z-50 mt-2 w-80 overflow-hidden rounded-xl border border-surface-200 bg-white shadow-elevated dark:border-surface-700 dark:bg-surface-900"
        >
          <div className="flex items-center justify-between border-b border-surface-100 px-4 py-2.5 dark:border-surface-800">
            <p className="text-sm font-semibold">{t('Alerts')}</p>
            {/* "new" is only accurate when at least one unread MESSAGE contributes
                to the count — a payment/teacher-pay alert isn't new, it's ongoing
                (feedback #416: an admin with 0 unread messages but overdue
                payments still saw a badge and, reasonably, read "new" as
                "something I haven't seen yet" — a count that can never reach
                zero by reading things needs a label that says so). */}
            {total > 0 && (
              <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">
                {unreadCount > 0 ? plural(total, { one: 'singular::{count} new', other: '{count} new' }) : t('{count} to review', { count: total })}
              </span>
            )}
          </div>

          <div className="max-h-96 overflow-y-auto">
            {/* Finance alerts first — they're time-sensitive. */}
            {paymentAlert && (
              <button onClick={() => go('/dashboard/payments')} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-surface-50 dark:hover:bg-surface-800/60">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-red-50 text-red-600 dark:bg-red-500/10"><Wallet size={16} /></span>
                <span className="min-w-0 flex-1 text-sm">
                  <span className="font-medium">{plural(overdue, { one: '{count} payment overdue', other: '{count} payments overdue' })}</span>
                  <span className="block text-xs text-surface-400">{t('Review student payments — clears once settled, not a message to dismiss')}</span>
                </span>
              </button>
            )}
            {teacherPayAlert && (
              <button onClick={() => go('/dashboard/teacher-payments')} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-surface-50 dark:hover:bg-surface-800/60">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-amber-50 text-amber-600 dark:bg-amber-500/10"><Banknote size={16} /></span>
                <span className="min-w-0 flex-1 text-sm">
                  <span className="font-medium">{plural(pendingTeacher, { one: '{count} teacher payment pending', other: '{count} teacher payments pending' })}</span>
                  <span className="block text-xs text-surface-400">{t('Review teacher pay — clears once settled, not a message to dismiss')}</span>
                </span>
              </button>
            )}

            {/* Unread messages. */}
            {messages === null && unreadCount > 0 ? (
              <div className="grid place-items-center py-6 text-surface-400"><Loader2 size={18} className="animate-spin" /></div>
            ) : (
              (messages ?? []).map((m) => (
                <div key={m.id} className="group flex w-full items-center hover:bg-surface-50 dark:hover:bg-surface-800/60">
                  <button onClick={() => openMessage(m)} className="flex min-w-0 flex-1 items-center gap-3 py-3 pl-4 pr-1 text-left">
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-500/10"><Mail size={16} /></span>
                    <span className="min-w-0 flex-1 text-sm">
                      <span className="flex items-center gap-1.5">
                        {!m.isRead && <span className="h-2 w-2 shrink-0 rounded-full bg-brand-600" />}
                        <span className="truncate font-medium">{m.senderName ?? m.senderEmail}</span>
                      </span>
                      <span className="block truncate text-xs text-surface-500">{m.subject}</span>
                    </span>
                    <span className="shrink-0 text-[11px] text-surface-400">{relTime(m.createdAt)}</span>
                  </button>
                  <button
                    onClick={(e) => removeMessage(e, m)}
                    className="mr-2 shrink-0 rounded p-1.5 text-surface-300 opacity-0 hover:bg-surface-100 hover:text-red-600 group-hover:opacity-100 dark:hover:bg-surface-700"
                    title={t('Delete')}
                    aria-label={t('Delete message')}
                  >
                    <X size={14} />
                  </button>
                </div>
              ))
            )}

            {/* Empty state — nothing pending and no unread messages loaded. */}
            {total === 0 && (messages === null || messages.length === 0) && (
              <div className="flex flex-col items-center gap-2 px-4 py-8 text-center text-sm text-surface-400">
                <CheckCircle2 size={22} className="text-emerald-400" />
                {t('You’re all caught up')}
              </div>
            )}
          </div>

          <button onClick={() => go('/dashboard/messages')} className="w-full border-t border-surface-100 py-2.5 text-center text-xs font-medium text-brand-600 hover:bg-surface-50 dark:border-surface-800 dark:text-brand-300 dark:hover:bg-surface-800/60">
            {t('View all messages')}
          </button>
        </div>
      )}
    </div>
  );
}
