import { createContext, useCallback, useContext, useEffect, useState, ReactNode } from 'react';
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';
import { useI18n } from './i18n';

/**
 * Tiny dependency-free toast system (matches the app's home-grown context style,
 * like i18n). `useToast()` returns `toast(message, kind?)`; a viewport renders a
 * stack of auto-dismissing, dismissible cards in the top-right. Mounted once at
 * the app root so any page can give quick success/error feedback on an action.
 */

type ToastKind = 'success' | 'error' | 'info';
interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
}

interface ToastContextValue {
  toast: (message: string, kind?: ToastKind) => void;
}
const ToastContext = createContext<ToastContextValue | null>(null);

let counter = 0;

const META: Record<ToastKind, { icon: typeof Info; ring: string; accent: string }> = {
  success: { icon: CheckCircle2, ring: 'border-emerald-200 dark:border-emerald-500/30', accent: 'text-emerald-500' },
  error: { icon: AlertCircle, ring: 'border-red-200 dark:border-red-500/30', accent: 'text-red-500' },
  info: { icon: Info, ring: 'border-brand-200 dark:border-brand-500/30', accent: 'text-brand-600 dark:text-brand-400' },
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const remove = useCallback((id: number) => setItems((t) => t.filter((x) => x.id !== id)), []);
  const toast = useCallback((message: string, kind: ToastKind = 'success') => {
    const id = ++counter;
    setItems((t) => [...t, { id, kind, message }]);
  }, []);

  return (
    <ToastContext.Provider value={{ toast }}>
      {children}
      <div className="pointer-events-none fixed right-4 top-4 z-[100] flex w-[92vw] max-w-sm flex-col gap-2">
        {items.map((t) => (
          <ToastCard key={t.id} item={t} onClose={() => remove(t.id)} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function ToastCard({ item, onClose }: { item: ToastItem; onClose: () => void }) {
  const { icon: Icon, ring, accent } = META[item.kind];
  const { t } = useI18n();
  useEffect(() => {
    const id = setTimeout(onClose, 4000);
    return () => clearTimeout(id);
  }, [onClose]);
  return (
    <div
      role="status"
      className={
        'pointer-events-auto flex items-start gap-3 rounded-xl border bg-white px-4 py-3 shadow-elevated ' +
        'motion-safe:animate-[toastIn_.18s_ease-out] dark:bg-surface-900 ' +
        ring
      }
    >
      <Icon size={18} className={'mt-0.5 shrink-0 ' + accent} />
      <p className="min-w-0 flex-1 text-sm text-surface-700 dark:text-surface-200">{item.message}</p>
      <button onClick={onClose} className="shrink-0 text-surface-400 transition hover:text-surface-600 dark:hover:text-surface-200" aria-label={t('Dismiss')}>
        <X size={15} />
      </button>
    </div>
  );
}

export function useToast(): (message: string, kind?: ToastKind) => void {
  const ctx = useContext(ToastContext);
  // i18n-ignore: a programming error, never shown to a user
  if (!ctx) throw new Error('useToast must be used inside <ToastProvider>');
  return ctx.toast;
}
