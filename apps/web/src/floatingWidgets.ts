import { useEffect, useRef, useState } from 'react';

export type FloatingWidgetId = 'feedback' | 'assistant' | 'dev-editor' | 'mistral';

const EVENT = 'eduscola:floating-widget-toggle';

interface Detail {
  id: FloatingWidgetId;
  open: boolean;
}

/**
 * The app's floating corner widgets (problem report, AI assistant, and in
 * dev, the Dev Editor + Mistral chat) all stack in the same bottom-right
 * corner. Opening one announces it here so every other widget closes its own
 * panel and hides its launcher — otherwise an open panel (up to h-[32rem])
 * covers the buttons stacked above it, or two panels end up open at once.
 */
export function useFloatingWidgetCoordination(
  id: FloatingWidgetId,
  open: boolean,
  setOpen: (open: boolean) => void,
): boolean {
  const [othersOpen, setOthersOpen] = useState(false);
  const openElsewhere = useRef<Set<FloatingWidgetId>>(new Set());

  useEffect(() => {
    window.dispatchEvent(new CustomEvent<Detail>(EVENT, { detail: { id, open } }));
  }, [id, open]);

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<Detail>).detail;
      if (detail.id === id) return;
      if (detail.open) {
        openElsewhere.current.add(detail.id);
        setOpen(false);
      } else {
        openElsewhere.current.delete(detail.id);
      }
      setOthersOpen(openElsewhere.current.size > 0);
    };
    window.addEventListener(EVENT, handler);
    return () => window.removeEventListener(EVENT, handler);
  }, [id, setOpen]);

  return othersOpen;
}
