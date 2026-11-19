import { ReactNode, createContext, useContext, useEffect, useRef, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { Building2, LayoutDashboard, Users, MessageSquareWarning, ScrollText, Activity, LogOut, FileEdit, BarChart3, ShieldCheck, Inbox, CreditCard } from 'lucide-react';
import { api, clearSession, getAdminEmail } from './api';
import { AssistantWidget } from './AssistantWidget';
import { NeivosLogo, NEIVOS_URL } from './components/NeivosLogo';

const NAV = [
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/tenants', label: 'Clients', icon: Building2 },
  { to: '/users', label: 'Users', icon: Users },
  { to: '/leads', label: 'Leads', icon: Inbox },
  // Organizations create themselves; only the PLAN they pay for is reviewed here.
  { to: '/plan-requests', label: 'Plan Requests', icon: CreditCard },
  { to: '/feedback', label: 'Feedback', icon: MessageSquareWarning },
  // Site content and analytics (CDC §10 and §16). §9 places both in the Neivos
  // administration space; what an operator can actually reach is decided
  // server-side by their administration profile.
  { to: '/cms', label: 'Site Content', icon: FileEdit },
  { to: '/analytics', label: 'Site Analytics', icon: BarChart3 },
  { to: '/audit', label: 'Audit Log', icon: ScrollText },
  { to: '/health', label: 'System Health', icon: Activity },
  { to: '/security', label: 'Security', icon: ShieldCheck },
];

/** Work waiting for an operator, keyed by the nav route that handles it. A key is
 *  absent when its count could not be read (e.g. the admin profile has no access). */
export type PendingCounts = Partial<Record<'/plan-requests' | '/leads' | '/feedback', number>>;
const PendingContext = createContext<PendingCounts>({});
export const usePendingCounts = () => useContext(PendingContext);

const REFRESH_MS = 60_000;

/** Counts via the existing list endpoints (limit=1: only `total` is read). Each
 *  call fails on its own; a failure just leaves that badge out. */
function useFetchPending(): PendingCounts {
  const [counts, setCounts] = useState<PendingCounts>({});
  const { pathname } = useLocation();
  useEffect(() => {
    let live = true;
    const set = (k: keyof PendingCounts) => (n: number) => live && setCounts((c) => ({ ...c, [k]: n }));
    const run = () => {
      if (document.hidden) return;
      api.get<{ total: number }>('/admin/subscription-requests?status=pending&limit=1').then((r) => set('/plan-requests')(r.total), () => {});
      api.get<{ total: number }>('/admin/leads?status=new&limit=1').then((r) => set('/leads')(r.total), () => {});
      api.get<{ total: number }>('/admin/feedback?status=pending&limit=1&offset=0').then((r) => set('/feedback')(r.total), () => {});
    };
    run(); // also on every navigation, so handling an item updates its badge
    const t = setInterval(run, REFRESH_MS);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [pathname]);
  return counts;
}

export function Layout({ children }: { children: ReactNode }) {
  const pending = useFetchPending();
  const navigate = useNavigate();
  const email = getAdminEmail();
  const [confirmLogout, setConfirmLogout] = useState(false);
  return (
    <div className="flex min-h-full">
      <aside className="flex w-60 shrink-0 flex-col border-r border-surface-200 bg-white">
        <div className="border-b border-surface-200 px-5 py-4">
          <div className="flex items-center gap-3">
            <img src="/assets/images/svg/eduscola_logo_img.svg" alt="EduScola" className="h-9 w-auto" draggable={false} />
            <div className="leading-tight">
              <div className="text-sm font-bold text-surface-900">EduScola</div>
              <div className="text-xs text-surface-500">Platform Admin</div>
            </div>
          </div>
          {/* Co-branding, same wording as the public site's header badge. This is
              the platform OWNER's console, so the Neivos mark belongs at the top
              of it rather than only in a footer. */}
          <a
            href={NEIVOS_URL}
            target="_blank"
            rel="noreferrer noopener"
            className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-surface-200 px-2.5 py-1 text-[11px] font-medium text-surface-500 transition hover:border-brand-200 hover:text-surface-700"
          >
            <NeivosLogo wordmark={false} markClassName="h-3.5 w-3.5" />
            by Neivos Groupe
          </a>
        </div>
        <nav className="flex-1 space-y-1 p-3">
          {NAV.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition ' +
                (isActive
                  ? 'bg-brand-50 text-brand-700'
                  : 'text-surface-600 hover:bg-surface-100 hover:text-surface-900')
              }
            >
              <Icon size={18} /> {label}
              {(pending as Record<string, number | undefined>)[to] ? (
                <span
                  className="ml-auto rounded-full bg-brand-600 px-2 py-0.5 text-[11px] font-bold leading-none text-white"
                  aria-label={`${(pending as Record<string, number>)[to]} pending`}
                >
                  {(pending as Record<string, number>)[to]}
                </span>
              ) : null}
            </NavLink>
          ))}
        </nav>
        <div className="border-t border-surface-200 p-3">
          <div className="truncate px-2 pb-2 text-xs text-surface-500" title={email ?? ''}>
            {email}
          </div>
          <button className="btn-secondary w-full justify-center" onClick={() => setConfirmLogout(true)}>
            <LogOut size={16} /> Sign out
          </button>
          {/* Same declaration the two public footers carry, worded identically so
              the three cannot drift apart. */}
          <p className="mt-3 px-2 text-[11px] leading-snug text-surface-400">
            EduScola is an enterprise product designed and engineered by{' '}
            <a
              href={NEIVOS_URL}
              target="_blank"
              rel="noreferrer noopener"
              className="font-semibold text-surface-500 underline-offset-2 hover:text-brand-600 hover:underline"
            >
              Neivos Groupe
            </a>
            .
          </p>
        </div>
      </aside>
      <main className="flex-1 overflow-x-hidden">
        {/* pb-28 reserves an empty strip at the bottom of every page so the
            floating assistant launcher (fixed bottom-6, ~80px tall) never
            overlaps page content when scrolled to the end. */}
        <div className="mx-auto max-w-6xl px-6 pt-8 pb-28">
          <PendingContext.Provider value={pending}>{children}</PendingContext.Provider>
        </div>
      </main>
      <AssistantWidget />

      {confirmLogout && (
        <Modal title="Sign out" onClose={() => setConfirmLogout(false)}>
          <p className="text-sm text-surface-600">
            Are you sure you want to sign out{email ? ` as ${email}` : ''}?
          </p>
          <div className="mt-5 flex justify-end gap-2">
            <button className="btn-secondary" onClick={() => setConfirmLogout(false)}>
              Cancel
            </button>
            <button
              className="btn-danger"
              onClick={() => {
                clearSession();
                navigate('/login', { replace: true });
              }}
            >
              <LogOut size={16} /> Sign out
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold text-surface-900">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-surface-500">{subtitle}</p>}
      </div>
      {actions}
    </div>
  );
}

export function Spinner({ label = 'Loading…' }: { label?: string }) {
  return <div className="py-12 text-center text-sm text-surface-500">{label}</div>;
}

export function ErrorNote({ message }: { message: string }) {
  return <div className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{message}</div>;
}

/**
 * A tenant's white-label logo (a `data:` URI — see `TenantResponse.logoUrl`),
 * on a white chip so a mark with a transparent or dark background stays
 * legible against the surrounding page — same reasoning as the tenant app's
 * own sidebar (apps/web/src/shell/AppShell.tsx). Falls back to a generic
 * building icon for a tenant that hasn't uploaded one yet.
 */
export function TenantLogo({ logoUrl, name, size = 8 }: { logoUrl: string | null; name: string; size?: number }) {
  const px = size * 4; // Tailwind's h-8/w-8 spacing scale
  return logoUrl ? (
    <span
      className="grid shrink-0 place-items-center overflow-hidden rounded-lg border border-surface-200 bg-white"
      style={{ height: px, width: px }}
    >
      <img src={logoUrl} alt={name} className="h-full w-full object-contain p-0.5" draggable={false} />
    </span>
  ) : (
    <span
      className="grid shrink-0 place-items-center rounded-lg bg-surface-100 text-surface-400"
      style={{ height: px, width: px }}
    >
      <Building2 size={Math.round(px * 0.55)} />
    </span>
  );
}

export function TierBadge({ tier }: { tier: string }) {
  const map: Record<string, string> = {
    starter: 'bg-surface-100 text-surface-600',
    professional: 'bg-brand-50 text-brand-700',
    enterprise: 'bg-accent-50 text-accent-700',
  };
  return (
    <span className={'rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ' + (map[tier] ?? map.starter)}>
      {tier}
    </span>
  );
}

export function StatusBadge({
  suspended,
  status,
  daysRemaining,
}: {
  suspended: boolean;
  /** Tenant lifecycle (0035); passed by the tenants table. When absent, the
   *  component falls back to the suspension-only behavior (users, tenant detail). */
  status?: 'active' | 'suspended' | 'deleted_pending' | 'deleted_expired';
  daysRemaining?: number | null;
}) {
  if (status === 'deleted_expired') {
    return (
      <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-semibold text-red-800">
        Deleted (expired)
      </span>
    );
  }
  if (status === 'deleted_pending') {
    const days = typeof daysRemaining === 'number' ? daysRemaining : null;
    return (
      <span className="rounded-full bg-orange-100 px-2.5 py-0.5 text-xs font-semibold text-orange-800">
        Deleted{days !== null ? ` (${days} day${days === 1 ? '' : 's'} left)` : ''}
      </span>
    );
  }
  return suspended ? (
    <span className="rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-700">Suspended</span>
  ) : (
    <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">Active</span>
  );
}

export function Modal({
  title,
  children,
  onClose,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div
        className={
          'max-h-[90vh] w-full overflow-y-auto rounded-2xl bg-white p-6 shadow-elevated ' + (wide ? 'max-w-2xl' : 'max-w-md')
        }
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="mb-4 text-lg font-bold text-surface-900">{title}</h2>
        {children}
      </div>
    </div>
  );
}

/**
 * Debounces a search box: returns the value to query with, which trails `value`
 * by `ms`. `onSettle` runs in the same tick the debounced value changes, so a
 * caller can reset its page offset without triggering a second request.
 */
export function useDebounced(value: string, onSettle?: () => void, ms = 300): string {
  const [settled, setSettled] = useState(value);
  const cb = useRef(onSettle);
  cb.current = onSettle;
  useEffect(() => {
    if (value === settled) return;
    const t = setTimeout(() => {
      setSettled(value);
      cb.current?.();
    }, ms);
    return () => clearTimeout(t);
  }, [value, settled, ms]);
  return settled;
}

/**
 * Confirmation dialog for a destructive or hard-to-undo action — the app's own
 * replacement for window.confirm. `onConfirm` may throw: the message is shown in
 * the dialog, which stays open so the action can be retried or cancelled.
 */
export function ConfirmModal({
  title,
  message,
  confirmLabel,
  danger = true,
  onConfirm,
  onClose,
}: {
  title: string;
  message: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title={title} onClose={busy ? () => {} : onClose}>
      <p className="mb-4 text-sm text-surface-600">{message}</p>
      {error && <div className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
      <div className="flex justify-end gap-2">
        <button className="btn-secondary" disabled={busy} onClick={onClose}>Cancel</button>
        <button
          className={danger ? 'btn-danger' : 'btn-primary'}
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              await onConfirm();
              onClose();
            } catch (e) {
              setError((e as Error).message);
              setBusy(false);
            }
          }}
        >
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

/** A school's code as people see and type it (hyphens). The id/code stays underscore internally. */
export function schoolCode(code: string): string {
  return code.replace(/_/g, '-');
}

export function fmtDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}
