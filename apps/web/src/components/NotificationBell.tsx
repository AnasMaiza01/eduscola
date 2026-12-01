import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, CheckCheck, CheckCircle2, FileSpreadsheet, FileText, GraduationCap, Loader2, Megaphone, TrendingUp, Wallet } from 'lucide-react';
import { apiMarkAllNotificationsRead, apiMarkNotificationRead, apiPortalNotifications, apiPortalUnreadNotifications, PortalNotification, PortalRole } from '../api';
import { useI18n } from '../i18n';

/**
 * Header bell for the in-app notifications system (portal roles).
 *
 * A separate bell from NotificationsMenu (which is the internal-mail + finance
 * alerts menu): this one lists the per-user notifications the notifications
 * plugin creates (new exam, published results, recorded payment, attendance
 * warning, admin announcement). Clicking an unread row marks it read and, when
 * the notification carries a route, navigates there. Emits `notifications:changed`
 * so the header badge and the notifications page stay in sync.
 */
const kindIcon = (kind: string) => {
  if (kind === 'exam.scheduled') return { icon: <FileSpreadsheet size={16} />, cls: 'bg-violet-50 text-violet-600 dark:bg-violet-500/10' };
  if (kind === 'results.published') return { icon: <TrendingUp size={16} />, cls: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10' };
  if (kind === 'payment.due' || kind === 'teacher-payment.due') return { icon: <Wallet size={16} />, cls: 'bg-amber-50 text-amber-600 dark:bg-amber-500/10' };
  if (kind === 'document.status' || kind === 'document.request') return { icon: <FileText size={16} />, cls: 'bg-brand-50 text-brand-600 dark:bg-brand-500/10' };
  if (kind === 'attendance.warning') return { icon: <GraduationCap size={16} />, cls: 'bg-red-50 text-red-600 dark:bg-red-500/10' };
  return { icon: <Megaphone size={16} />, cls: 'bg-brand-50 text-brand-600 dark:bg-brand-500/10' };
};

export function NotificationBell({ portal }: { portal: PortalRole }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<PortalNotification[] | null>(null);
  const [unread, setUnread] = useState(0);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    const refresh = () => apiPortalUnreadNotifications(portal).then((r) => alive && setUnread(r.count)).catch(() => undefined);
    refresh();
    window.addEventListener('notifications:changed', refresh);
    return () => {
      alive = false;
      window.removeEventListener('notifications:changed', refresh);
    };
  }, [portal]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    const load = () =>
      apiPortalNotifications(portal)
        .then(async (r) => {
          if (!alive) return;
          // Opening the bell is seeing them (feedback #708): the badge clears by itself. The rows
          // keep the unread dots they were loaded with, so this view still shows what was new.
          setItems(r.notifications.slice(0, 6));
          if (r.unread > 0) {
            await apiMarkAllNotificationsRead(portal).catch(() => undefined);
            setUnread(0); // even if the menu was closed meanwhile: the bell itself stays mounted
            window.dispatchEvent(new CustomEvent('notifications:changed', { detail: { source: 'bell' } }));
          } else setUnread(0);
        })
        .catch(() => alive && setItems([]));
    load();
    // Our own "everything is read" event must not reload the list (that would drop the dots).
    const onChanged = (e: Event) => { if ((e as CustomEvent).detail?.source !== 'bell') load(); };
    window.addEventListener('notifications:changed', onChanged);
    return () => {
      alive = false;
      window.removeEventListener('notifications:changed', onChanged);
    };
  }, [open, portal]);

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

  const markRead = async (n: PortalNotification) => {
    if (!n.read) {
      await apiMarkNotificationRead(portal, n.id).catch(() => undefined);
      setUnread((u) => Math.max(0, u - 1));
      window.dispatchEvent(new Event('notifications:changed'));
    }
    setOpen(false);
    if (n.link) navigate(n.link);
  };
  const markAll = async () => {
    await apiMarkAllNotificationsRead(portal).catch(() => undefined);
    setUnread(0);
    window.dispatchEvent(new Event('notifications:changed'));
  };

  const relTime = (iso: string): string => {
    const diff = Date.now() - new Date(iso).getTime();
    const m = Math.round(diff / 60000);
    if (m < 1) return t('now');
    if (m < 60) return t('{count}m', { count: m });
    const h = Math.round(m / 60);
    if (h < 24) return t('{count}h', { count: h });
    return t('{count}d', { count: Math.round(h / 24) });
  };

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((v) => !v)}
        className="relative grid h-9 w-9 place-items-center rounded-lg text-surface-500 hover:bg-surface-100 dark:hover:bg-surface-800"
        title={t('In-app notifications')}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <Bell size={18} />
        {unread > 0 && (
          <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-brand-600 px-1 text-[10px] font-bold text-white">
            {unread > 9 ? '9+' : unread}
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
            {unread > 0 && (
              <button onClick={markAll} className="flex items-center gap-1 text-xs font-medium text-brand-600 hover:text-brand-700 dark:text-brand-300">
                <CheckCheck size={14} /> {t('Mark all read')}
              </button>
            )}
          </div>

          <div className="max-h-96 overflow-y-auto">
            {items === null ? (
              <div className="grid place-items-center py-6 text-surface-400"><Loader2 size={18} className="animate-spin" /></div>
            ) : items.length === 0 ? (
              <div className="flex flex-col items-center gap-2 px-4 py-8 text-center text-sm text-surface-400">
                <CheckCircle2 size={22} className="text-emerald-400" />
                {t('No alerts yet')}
              </div>
            ) : (
              items.map((n) => {
                const { icon, cls } = kindIcon(n.kind);
                return (
                  <button
                    key={n.id}
                    onClick={() => markRead(n)}
                    className={`flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-surface-50 dark:hover:bg-surface-800/60 ${n.read ? 'opacity-60' : ''}`}
                  >
                    <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${cls}`}>{icon}</span>
                    <span className="min-w-0 flex-1 text-sm">
                      <span className="block truncate font-medium">{n.title}</span>
                      {n.message && <span className="block truncate text-xs text-surface-500">{n.message}</span>}
                    </span>
                    {!n.read && <span className="h-2 w-2 shrink-0 rounded-full bg-brand-600" />}
                    <span className="shrink-0 text-[11px] text-surface-400">{relTime(n.createdAt)}</span>
                  </button>
                );
              })
            )}
          </div>

          <button
            onClick={() => { setOpen(false); navigate('/dashboard/notifications'); }}
            className="w-full border-t border-surface-100 py-2.5 text-center text-xs font-medium text-brand-600 hover:bg-surface-50 dark:border-surface-800 dark:text-brand-300 dark:hover:bg-surface-800/60"
          >
            {t('View all alerts')}
          </button>
        </div>
      )}
    </div>
  );
}
