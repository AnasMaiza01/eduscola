import { useEffect, useRef, useState } from 'react';

export type FloatingWidgetId = 'feedback' | 'assistant' | 'dev-editor' | 'dev-chat';

const EVENT = 'eduscola:floating-widget-toggle';

interface Detail {
  id: FloatingWidgetId;
  open: boolean;
}

/**
 * Which widgets are open right now. The event alone is not enough: the AI
 * assistant can MOUNT already open (remembered as a docked column), and its
 * announcement fires before widgets rendered after it in AppShell subscribe,
 * so the problem-report button stayed on top of the open sidebar (feedback
 * #676). A widget that subscribes late reads this instead.
 */
const openNow = new Set<FloatingWidgetId>();

function announce(id: FloatingWidgetId, open: boolean) {
  if (open) openNow.add(id);
  else openNow.delete(id);
  window.dispatchEvent(new CustomEvent<Detail>(EVENT, { detail: { id, open } }));
}

/**
 * The app's floating corner widgets (problem report, AI assistant, and in
 * dev, the Dev Editor + dev chat) all stack in the same bottom-right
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
    announce(id, open);
  }, [id, open]);

  // An unmounted widget (e.g. the assistant once the plan loses `ai`) must not
  // keep the others hidden.
  useEffect(() => () => { if (openNow.has(id)) announce(id, false); }, [id]);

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
    // Catch up on whatever opened before this listener existed.
    for (const other of openNow) if (other !== id) openElsewhere.current.add(other);
    setOthersOpen(openElsewhere.current.size > 0);
    return () => window.removeEventListener(EVENT, handler);
  }, [id, setOpen]);

  return othersOpen;
}
