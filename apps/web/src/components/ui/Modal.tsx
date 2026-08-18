import { ReactNode, useCallback, useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { twMerge } from 'tailwind-merge';

/**
 * The one modal.
 *
 * There were 27 byte-identical copies of a local `Overlay` helper across the
 * pages, plus 59 hand-written overlay divs in four styles. Three defects were
 * baked into nearly all of them:
 *
 *  1. Only 6 of 59 had a max height, so any modal taller than the viewport —
 *     the student form, the timetable slot editor, the fee editor — put its
 *     Save button below the fold with no way to scroll to it. On a laptop in
 *     a browser with devtools open, several were simply uncompletable.
 *  2. Only 5 closed on Escape.
 *  3. None had `role="dialog"`/`aria-modal`, none moved focus into the dialog,
 *     and none restored focus on close, so keyboard and screen-reader users
 *     were left behind the backdrop interacting with the page underneath.
 *
 * Backdrop-click-to-close is preserved deliberately: the Playwright suite
 * closes modals that way (`closeOverlay` in tests/utils/ui.ts), and changing
 * it would break every spec that opens one.
 */

const SIZES = {
  sm: 'max-w-sm',
  md: 'max-w-lg',
  lg: 'max-w-2xl',
  xl: 'max-w-4xl',
} as const;

export type ModalSize = keyof typeof SIZES;

export function Modal({
  onClose,
  title,
  description,
  size = 'md',
  /** Footer actions; rendered right-aligned under a divider. */
  footer,
  /** Render the panel as a <form> so Enter submits — the common case. */
  onSubmit,
  className = '',
  children,
}: {
  onClose: () => void;
  title?: ReactNode;
  description?: ReactNode;
  size?: ModalSize;
  footer?: ReactNode;
  onSubmit?: (e: React.FormEvent) => void;
  className?: string;
  children: ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  // Whatever had focus when the modal opened, so it can be handed back.
  const returnFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    returnFocusRef.current = document.activeElement as HTMLElement | null;
    // Focus the first control inside the panel, falling back to the panel.
    const panel = panelRef.current;
    const first = panel?.querySelector<HTMLElement>(
      'input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
    );
    (first ?? panel)?.focus();
    // Lock the page behind the modal so the backdrop does not scroll.
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
      returnFocusRef.current?.focus?.();
    };
  }, []);

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key !== 'Tab') return;
      // Minimal focus trap: cycle within the panel rather than escaping to the
      // page behind the backdrop.
      const focusable = panelRef.current?.querySelectorAll<HTMLElement>(
        'input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
      );
      if (!focusable || focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    },
    [onClose],
  );

  const Panel = onSubmit ? 'form' : 'div';

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/40 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={onKeyDown}
      role="presentation"
    >
      <Panel
        ref={panelRef as never}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : undefined}
        tabIndex={-1}
        onSubmit={onSubmit}
        // max-h + inner scroll is the fix for the 53 unscrollable modals.
        className={twMerge(
          'flex max-h-[calc(100vh-2rem)] w-full flex-col rounded-xl bg-white shadow-xl outline-none dark:bg-surface-900',
          SIZES[size],
          className,
        )}
      >
        {(title || description) && (
          <div className="flex items-start justify-between gap-4 border-b border-surface-100 px-6 py-4 dark:border-surface-800">
            <div className="min-w-0">
              {title && <h2 className="text-lg font-semibold tracking-tight">{title}</h2>}
              {description && <p className="mt-0.5 text-sm text-surface-500">{description}</p>}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="btn-icon -mr-1 shrink-0"
            >
              <X size={18} />
            </button>
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer && (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-surface-100 px-6 py-4 dark:border-surface-800">
            {footer}
          </div>
        )}
      </Panel>
    </div>
  );
}

/**
 * Drop-in replacement for the 27 byte-identical local `Overlay` helpers.
 *
 * Deliberately keeps the exact `{ children, onClose }` signature and the exact
 * `fixed inset-0 z-50 …` overlay classes, so swapping a local definition for
 * this import is a one-line change per file and the Playwright suite — which
 * scopes locators to `div.fixed.inset-0.z-50` and dismisses modals by clicking
 * the backdrop — keeps passing untouched.
 *
 * What it adds to all ~70 modals built on it, none of which had any of it:
 *   • Escape closes (previously not one modal in the app responded to Escape)
 *   • the page behind stops scrolling under the backdrop
 *   • `role="dialog"` + `aria-modal`, and focus moves into the panel and is
 *     handed back on close
 *   • a scroll path: the panel is capped at the viewport height and scrolls
 *     internally, instead of pushing its Save button off-screen where a laptop
 *     user simply could not reach it
 *
 * New code should prefer `<Modal>` above, which also owns the header/footer
 * chrome; this exists so the existing 70 get fixed without 70 rewrites.
 */
export function Overlay({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    returnFocusRef.current = document.activeElement as HTMLElement | null;
    const first = panelRef.current?.querySelector<HTMLElement>(
      'input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
    );
    (first ?? panelRef.current)?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
      returnFocusRef.current?.focus?.();
    };
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/40 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="presentation"
    >
      {/* The height cap lives on this wrapper rather than on the caller's panel,
          so every existing panel keeps its own width/padding/rounding while
          gaining an internal scroll region.

          It carries the same guarded close handler as the backdrop: being
          `w-full` it now covers the gutter either side of the panel, and
          without this a click there would land on the wrapper and do nothing —
          silently narrowing click-to-dismiss to the p-4 border. */}
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
        className="flex max-h-[calc(100vh-2rem)] w-full justify-center overflow-y-auto outline-none"
      >
        {children}
      </div>
    </div>
  );
}

/**
 * Confirmation for a destructive action. Several delete buttons fired straight
 * through with no confirmation at all; others used `window.confirm`, which is
 * unstyled, unthemed and blocks the event loop.
 */
export function ConfirmModal({
  title = 'Are you sure?',
  description,
  confirmLabel = 'Delete',
  cancelLabel = 'Cancel',
  destructive = true,
  busy = false,
  onConfirm,
  onClose,
}: {
  title?: ReactNode;
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Modal
      onClose={onClose}
      title={title}
      size="sm"
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={destructive ? 'btn-danger' : 'btn-primary'}
            onClick={onConfirm}
            disabled={busy}
          >
            {busy ? 'Working…' : confirmLabel}
          </button>
        </>
      }
    >
      <p className="text-sm text-surface-600 dark:text-surface-300">
        {description ?? 'This action cannot be undone.'}
      </p>
    </Modal>
  );
}
