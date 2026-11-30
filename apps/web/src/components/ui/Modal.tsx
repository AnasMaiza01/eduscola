import { ReactNode, cloneElement, isValidElement, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { twMerge } from 'tailwind-merge';
import { useI18n } from '../../i18n';

const MODAL_HOST_ID = 'eduscola-modal-host';

/**
 * The body-level element every dialog portals into (created on first use).
 *
 * Why a named host rather than `document.body` directly: ONE known element
 * holds every dialog (it was introduced for the former DOM auto-translator,
 * feedback #411, and is kept as the single place modals live).
 *
 * It stays a direct child of <body>, NOT of <main>: a `position: fixed`
 * backdrop is positioned against the nearest transformed ancestor, and the
 * shell's mobile drawer transforms, which would confine the modal to the
 * content box. That is exactly the bug these portals were introduced to fix.
 * The host itself is an empty unstyled div, so it occupies no layout space.
 */
export function modalHost(): HTMLElement {
  let el = document.getElementById(MODAL_HOST_ID);
  if (!el) {
    el = document.createElement('div');
    el.id = MODAL_HOST_ID;
    document.body.appendChild(el);
  }
  return el;
}

/**
 * Whether a dialog is open right now: a child of `modalHost()` that covers the
 * viewport (every dialog's backdrop is `fixed inset-0`). The host also holds
 * the pickers' and menus' small dropdowns, which are not dialogs, hence the
 * size test rather than "the host has children".
 */
function dialogOpenInHost(host: HTMLElement): boolean {
  return [...host.children].some((el) => {
    const r = el.getBoundingClientRect();
    return r.width >= window.innerWidth * 0.9 && r.height >= window.innerHeight * 0.9;
  });
}

/** Re-renders when a dialog opens or closes (the problem-report button moves
 *  to the top-right corner over an open dialog, feedback #688). */
export function useModalOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const host = modalHost();
    const update = () => setOpen(dialogOpenInHost(host));
    const observer = new MutationObserver(update);
    observer.observe(host, { childList: true });
    update();
    return () => observer.disconnect();
  }, []);
  return open;
}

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
 *
 * **Rendered via `createPortal` into `document.body`, not inline.** Both
 * components used to return their JSX directly into wherever the caller's
 * component tree happened to place them — which meant the backdrop was a
 * plain DOM sibling of whatever else that page renders. Confirmed live: on
 * a page whose content wrapper uses `space-y-*` (a Tailwind sibling-margin
 * utility — `margin-top` on every child but the first), the modal being a
 * non-first child there got a real `margin-top` applied to its own box.
 * `position: fixed` does NOT cancel out margin — `top: 0` positions the
 * MARGIN edge — so a `space-y-6` ancestor silently pushed the fixed backdrop
 * down by 24px, leaving a bare strip of unstyled page at the top of the
 * viewport while the modal was open. This is not a one-page bug: it depends
 * on whatever spacing/layout classes the CALLING page happens to use, so any
 * of the ~70 modals built on this file could hit the same thing depending on
 * where they're opened from. A portal sidesteps the entire category — the
 * backdrop is a child of `<body>`, with no sibling relationship to page
 * content, immune to that page's `space-y-*`, flex `gap`, or (had it existed)
 * a `transform`/`filter`-bearing ancestor trapping `position: fixed` into a
 * local containing block instead of the viewport.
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
  const { t } = useI18n();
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

  return createPortal(
    <div
      className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/60 p-4 backdrop-blur-sm"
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
        // The SPA never wants the browser's own form submission: a handler that forgot
        // preventDefault() reloaded the page mid-request, losing the save and its error (QA C1).
        onSubmit={onSubmit ? (e: React.FormEvent) => { e.preventDefault(); onSubmit(e); } : undefined}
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
              aria-label={t('Close')}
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
    </div>,
    modalHost(),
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

  /*
   * The height cap rides on the CALLER'S PANEL, not on a box around it, so the
   * scrollbar belongs to the dialog and sits inside its rounded edge instead of
   * appearing at the far right of the viewport, visually detached from the
   * thing it scrolls (feedback #2). All 61 call sites pass a plain <div> or
   * <form>, so cloning to merge the class covers every one of them; our classes
   * go FIRST so a panel that sets its own max-height still wins. Anything that
   * is not an element falls back to the wrapper's own cap below rather than
   * losing the scroll altogether.
   */
  const panel = isValidElement<{ className?: string }>(children)
    ? cloneElement(children, {
        className: twMerge('max-h-[calc(100vh-2rem)] overflow-y-auto', children.props.className),
      })
    : children;

  return createPortal(
    <div
      className="fixed inset-0 z-50 grid place-items-center overflow-auto bg-black/60 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="presentation"
    >
      {/* This box holds the dialog semantics and the focus target, and carries
          the same guarded close handler as the backdrop: being `w-full` it
          covers the gutter either side of the panel, and without this a click
          there would land on the wrapper and do nothing — silently narrowing
          click-to-dismiss to the p-4 border.

          `items-start` is load-bearing, not cosmetic. This is a flex ROW, so
          the default `align-items: stretch` would force the panel to this
          box's CAPPED height; the panel's own content then overflowed its box,
          painting past the white background and off the screen, and because a
          flex container's scrollable region is measured from the (stretched)
          item, nothing scrolled — the Save button of any tall dialog was
          unreachable (feedback #1, "Ajouter une filière" on a 522px window).

          The cap and overflow here are now only the FALLBACK for a child that
          is not an element and so could not be cloned; in every real call site
          the panel caps itself (see above) and this never engages. */}
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
        className="flex max-h-[calc(100vh-2rem)] w-full items-start justify-center overflow-y-auto outline-none"
      >
        {panel}
      </div>
    </div>,
    modalHost(),
  );
}

/**
 * Confirmation for a destructive action. Several delete buttons fired straight
 * through with no confirmation at all; others used `window.confirm`, which is
 * unstyled, unthemed and blocks the event loop.
 */
export function ConfirmModal({
  title,
  description,
  confirmLabel,
  cancelLabel,
  destructive = true,
  busy = false,
  onConfirm,
  onClose,
}: {
  /** Already-translated text; defaults to « Are you sure? ». */
  title?: ReactNode;
  /** Already-translated text; defaults to « This action cannot be undone. ». */
  description?: ReactNode;
  /** Already-translated text; defaults to « Delete ». */
  confirmLabel?: string;
  /** Already-translated text; defaults to « Cancel ». */
  cancelLabel?: string;
  destructive?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <Modal
      onClose={onClose}
      title={title ?? t('Are you sure?')}
      size="sm"
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>
            {cancelLabel ?? t('Cancel')}
          </button>
          <button
            type="button"
            className={destructive ? 'btn-danger' : 'btn-primary'}
            onClick={onConfirm}
            disabled={busy}
          >
            {busy ? t('Working…') : confirmLabel ?? t('Delete')}
          </button>
        </>
      }
    >
      <p className="text-sm text-surface-600 dark:text-surface-300">
        {description ?? t('This action cannot be undone.')}
      </p>
    </Modal>
  );
}
