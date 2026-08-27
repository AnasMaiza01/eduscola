import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { modalHost } from './ui/Modal';
import { LogOut, X } from 'lucide-react';
import { useI18n } from '../i18n';

/**
 * Confirmation dialog shown before signing out (opened from the header Logout
 * button), so a stray click doesn't drop the session. Matches the app's modal
 * style (dark-mode aware, backdrop click cancels) and is fully i18n'd.
 */
export function LogoutConfirmModal({ onCancel, onConfirm }: { onCancel: () => void; onConfirm: () => void }) {
  const { t } = useI18n();

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  return createPortal(
    // data-no-translate: every string here already comes from the validated FR
    // map via t(). Now that dialogs sit inside a translation root, without this
    // the auto-translator would re-translate text that is already French.
    // Modals that mix t() with literal English are deliberately NOT excluded —
    // there the auto-translator is what makes the English half work.
    <div data-no-translate className="fixed inset-0 z-[60] grid place-items-center overflow-auto bg-black/60 p-4 backdrop-blur-sm" onMouseDown={onCancel}>
      <div
        className="w-full max-w-sm overflow-hidden rounded-2xl border border-surface-200 bg-white shadow-elevated dark:border-surface-700 dark:bg-surface-900"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-surface-200 px-4 py-3 dark:border-surface-700">
          <div className="flex items-center gap-2 font-semibold"><LogOut size={18} /> {t('Logout')}</div>
          <button onClick={onCancel} className="text-surface-400 hover:text-surface-600" aria-label="Close"><X size={18} /></button>
        </div>
        <div className="p-5">
          <p className="text-sm text-surface-600 dark:text-surface-300">{t('Are you sure you want to sign out?')}</p>
          <div className="mt-5 flex justify-end gap-2">
            <button onClick={onCancel} className="btn-secondary">{t('Cancel')}</button>
            <button
              onClick={onConfirm}
              className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-red-700"
            >
              <LogOut size={16} /> {t('Logout')}
            </button>
          </div>
        </div>
      </div>
    </div>,
    modalHost(),
  );
}
