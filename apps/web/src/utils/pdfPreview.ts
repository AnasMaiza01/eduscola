/**
 * Hand-off between `apiOpenDocumentPdf` (api.ts, no React) and the dialog that shows the PDF
 * (`PdfPreviewHost`, mounted once in the dashboard shell). A print button therefore opens a pop-up
 * over the page instead of navigating away to a new tab (feedback #567).
 */
export interface PdfPreview {
  /** Object URL of the rendered PDF; the host revokes it when the dialog closes. */
  url: string;
  filename: string;
}

type Listener = (preview: PdfPreview) => void;

let listener: Listener | null = null;

/** The host registers itself on mount and returns its unregister function. */
export function onPdfPreview(fn: Listener): () => void {
  listener = fn;
  return () => {
    if (listener === fn) listener = null;
  };
}

/** `false` when no host is mounted (a surface outside the dashboard shell): the caller must fall back. */
export function showPdfPreview(preview: PdfPreview): boolean {
  if (!listener) return false;
  listener(preview);
  return true;
}
