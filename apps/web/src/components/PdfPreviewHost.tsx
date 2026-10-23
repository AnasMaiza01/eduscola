import { useEffect, useRef, useState } from 'react';
import { Download, ExternalLink, Printer } from 'lucide-react';
import { Modal } from './ui/Modal';
import { useI18n } from '../i18n';
import { onPdfPreview, type PdfPreview } from '../utils/pdfPreview';

/**
 * The pop-up every "print / open this document" button shows (see utils/pdfPreview.ts).
 *
 * Production's CSP must allow `blob:` frames (`frame-src 'self' blob:`, nginx snippet
 * eduscola-security-headers.conf): without it the frame stays blank, and Download / "Open in a new
 * tab" are the way out.
 */
export function PdfPreviewHost() {
  const { t } = useI18n();
  const [preview, setPreview] = useState<PdfPreview | null>(null);
  const frameRef = useRef<HTMLIFrameElement | null>(null);

  useEffect(() => onPdfPreview(setPreview), []);

  // Free the PDF once it is replaced or closed — the frame needs the URL for as long as it is shown.
  useEffect(() => {
    if (!preview) return;
    return () => URL.revokeObjectURL(preview.url);
  }, [preview]);

  if (!preview) return null;

  const print = () => {
    try {
      frameRef.current?.contentWindow?.focus();
      frameRef.current?.contentWindow?.print();
    } catch {
      // The frame is not printable from here (blocked or still loading): fall back to the browser's viewer.
      window.open(preview.url, '_blank');
    }
  };

  const download = () => {
    const a = document.createElement('a');
    a.href = preview.url;
    a.download = preview.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  return (
    <Modal
      size="xl"
      title={t('Document preview')}
      description={preview.filename}
      onClose={() => setPreview(null)}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={() => window.open(preview.url, '_blank')}>
            <ExternalLink size={16} /> {t('Open in a new tab')}
          </button>
          <button type="button" className="btn-secondary" onClick={download}>
            <Download size={16} /> {t('Download')}
          </button>
          <button type="button" className="btn-primary" onClick={print}>
            <Printer size={16} /> {t('Print')}
          </button>
        </>
      }
    >
      <iframe ref={frameRef} src={preview.url} title={t('Document preview')} className="h-[70vh] w-full rounded-lg border border-surface-200 dark:border-surface-700" />
    </Modal>
  );
}
