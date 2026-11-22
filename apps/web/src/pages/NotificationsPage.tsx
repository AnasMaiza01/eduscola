import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, CheckCheck, FileSpreadsheet, FileText, GraduationCap, Loader2, Megaphone, Send, TrendingUp, Wallet } from 'lucide-react';
import {
  apiBroadcastNotification,
  apiMarkAllNotificationsRead,
  apiMarkNotificationRead,
  apiPortalNotifications,
  PortalNotification,
  PortalRole,
} from '../api';
import { useAuth } from '../auth';
import { useI18n } from '../i18n';

/**
 * In-app notifications — one feed (`notifications__notification`, `kind`
 * discriminated), rendered as TWO sidebar destinations per the role-dashboard
 * spec: `/dashboard/notifications` ("Notifications/Alertes" — exam schedules,
 * payment reminders, absence alerts) and `/dashboard/announcements` ("Annonces
 * générales" — Admin/Manager broadcasts, `kind === 'announcement'`). Same portal
 * fetch for both; the split is a client-side filter on `kind`, so no backend
 * change was needed. Rows navigate to their linked module when clicked;
 * read/unread + mark-all-read are self-service. Admins/Managers have no portal
 * identity — instead they see the announcement composer on the Annonces view
 * (a broadcast reaches every user of the tenant, all portal roles).
 */

const kindIcon = (kind: string) => {
  if (kind === 'exam.scheduled') return { icon: <FileSpreadsheet size={18} />, cls: 'bg-violet-50 text-violet-600 dark:bg-violet-500/10' };
  if (kind === 'results.published') return { icon: <TrendingUp size={18} />, cls: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10' };
  if (kind === 'payment.due' || kind === 'teacher-payment.due') return { icon: <Wallet size={18} />, cls: 'bg-amber-50 text-amber-600 dark:bg-amber-500/10' };
  if (kind === 'document.status' || kind === 'document.request') return { icon: <FileText size={18} />, cls: 'bg-brand-50 text-brand-600 dark:bg-brand-500/10' };
  if (kind === 'attendance.warning') return { icon: <GraduationCap size={18} />, cls: 'bg-red-50 text-red-600 dark:bg-red-500/10' };
  return { icon: <Megaphone size={18} />, cls: 'bg-brand-50 text-brand-600 dark:bg-brand-500/10' };
};

const portalForRole = (role: string | null | undefined): PortalRole | null =>
  role === 'Teacher' ? 'teacher' : role === 'Student' ? 'student' : role === 'Parent' ? 'parent' : null;

/** Admin/Manager announcement composer — broadcasts a system announcement to every tenant user. */
function AnnouncementComposer() {
  const { t } = useI18n();
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [link, setLink] = useState('');
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setSending(true);
    setFeedback(null);
    try {
      await apiBroadcastNotification({
        title: title.trim(),
        message: message.trim() || undefined,
        link: link.trim() || undefined,
      });
      setFeedback({ ok: true, text: t('Announcement sent to all users.') });
      setTitle('');
      setMessage('');
      setLink('');
    } catch (err) {
      setFeedback({ ok: false, text: (err as Error).message });
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="card mb-6 px-4 py-4">
      <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-surface-700 dark:text-surface-300">
        <Megaphone size={16} className="text-brand-600" /> {t('Send an announcement')}
      </div>
      <form onSubmit={send} className="space-y-3">
        <input
          className="field w-full"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={t('Announcement title')}
          maxLength={200}
          required
        />
        <textarea
          className="field w-full"
          rows={3}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder={t('Message (optional)')}
          maxLength={2000}
        />
        <input
          className="field w-full"
          value={link}
          onChange={(e) => setLink(e.target.value)}
          placeholder={t('Link (optional route, e.g. /dashboard)')}
          maxLength={500}
        />
        <div className="flex items-center justify-between">
          <p className="text-xs text-surface-400">{t('Every user of the institution receives it as an in-app notification.')}</p>
          <button
            type="submit"
            disabled={sending || !title.trim()}
            className="flex items-center gap-1.5 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-40"
          >
            {sending ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />} {t('Broadcast')}
          </button>
        </div>
        {feedback && (
          <p className={`text-sm ${feedback.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600'}`}>{feedback.text}</p>
        )}
      </form>
    </div>
  );
}

function NotificationsFeed({ mode }: { mode: 'alerts' | 'announcements' }) {
  const { user } = useAuth();
  const { t, formatDateTime } = useI18n();
  const navigate = useNavigate();
  const portal = portalForRole(user?.role);
  const isStaff = user?.role === 'Admin' || user?.role === 'Manager';
  const [items, setItems] = useState<PortalNotification[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!portal) {
      setItems([]);
      return;
    }
    apiPortalNotifications(portal)
      .then((r) => setItems(r.notifications.filter((n) => (mode === 'announcements' ? n.kind === 'announcement' : n.kind !== 'announcement'))))
      .catch((e) => {
        setError((e as Error).message);
        setItems([]);
      });
  }, [portal, mode]);

  useEffect(() => { load(); }, [load]);

  const open = async (n: PortalNotification) => {
    if (!n.read && portal) {
      await apiMarkNotificationRead(portal, n.id).catch(() => undefined);
      window.dispatchEvent(new Event('notifications:changed'));
      setItems((prev) => (prev ?? []).map((x) => (x.id === n.id ? { ...x, read: true } : x)));
    }
    if (n.link) navigate(n.link);
  };
  const markAll = async () => {
    if (!portal) return;
    await apiMarkAllNotificationsRead(portal).catch(() => undefined);
    window.dispatchEvent(new Event('notifications:changed'));
    setItems((prev) => (prev ?? []).map((x) => ({ ...x, read: true })));
  };

  const heading = mode === 'announcements' ? t('Announcements') : t('Notifications');
  // The composer belongs on the Annonces view — broadcasting IS creating an
  // announcement, so that's where a staff caller would look for it.
  const showComposer = isStaff && mode === 'announcements';

  if (!portal) {
    return (
      <div className="mx-auto max-w-3xl">
        <h1 className="mb-4 text-2xl font-bold tracking-tight">{heading}</h1>
        {showComposer && <AnnouncementComposer />}
        <div className="card flex flex-col items-center gap-2 px-4 py-10 text-center text-sm text-surface-400">
          <Bell size={22} />
          <p>{t('Notifications are available to Teacher, Student and Parent accounts.')}</p>
        </div>
      </div>
    );
  }

  const unread = (items ?? []).filter((n) => !n.read).length;

  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-2xl font-bold tracking-tight">{heading}</h1>
        {unread > 0 && (
          <button
            onClick={markAll}
            className="flex items-center gap-1.5 rounded-lg border border-surface-200 px-3 py-1.5 text-sm font-medium text-surface-600 hover:border-brand-300 hover:text-brand-700 dark:border-surface-700 dark:text-surface-300 dark:hover:border-brand-500/40 dark:hover:text-brand-300"
          >
            <CheckCheck size={15} /> {t('Mark all read')}
          </button>
        )}
      </div>
      {showComposer && <AnnouncementComposer />}

      {items === null ? (
        <div className="card grid place-items-center py-16 text-surface-400"><Loader2 size={22} className="animate-spin" /></div>
      ) : error ? (
        <div className="card px-4 py-8 text-center text-sm text-red-600">{error}</div>
      ) : items.length === 0 ? (
        <div className="card flex flex-col items-center gap-2 px-4 py-12 text-center text-sm text-surface-400">
          <Bell size={22} />
          <p>{mode === 'announcements' ? t('No announcements yet.') : t('No notifications yet.')}</p>
        </div>
      ) : (
        <div className="space-y-2">
          {items.map((n) => {
            const { icon, cls } = kindIcon(n.kind);
            return (
              <button
                key={n.id}
                onClick={() => open(n)}
                className={`card flex w-full items-center gap-4 px-4 py-3 text-left transition hover:border-brand-300 ${n.read ? '' : 'border-brand-300 dark:border-brand-500/40'}`}
              >
                <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-lg ${cls}`}>{icon}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-surface-700 dark:text-surface-300">{n.title}</span>
                  {n.message && <span className="mt-0.5 block text-sm text-surface-500">{n.message}</span>}
                  <span className="mt-1 block text-xs text-surface-400">{formatDateTime(n.createdAt)}</span>
                </span>
                {!n.read && <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-brand-600" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** /dashboard/notifications — exam schedules, payment reminders, absence alerts. */
export function NotificationsPage() {
  return <NotificationsFeed mode="alerts" />;
}

/** /dashboard/announcements — institution-wide broadcasts ("Annonces générales"). */
export function AnnouncementsPage() {
  return <NotificationsFeed mode="announcements" />;
}
