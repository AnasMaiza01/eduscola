import { useEffect, useRef, useState } from 'react';

export type FloatingWidgetId = 'feedback' | 'assistant' | 'dev-editor' | 'dev-chat';

const EVENT = 'eduscola:floating-widget-toggle';

interface Detail {
  id: FloatingWidgetId;
  open: boolean;
  /** Open as a column of the page layout (the assistant on desktop), not a
   *  panel over the corner. */
  docked: boolean;
  /** This widget moves beside a docked column instead of yielding to it (the
   *  problem-report button, feedback #678): the two then leave each other
   *  alone, so a problem can be reported with the assistant open. */
  besideDocked: boolean;
}

/**
 * Which widgets are open right now, and whether each is docked. The event
 * alone is not enough: the AI assistant can MOUNT already open (remembered as
 * a docked column), and its announcement fires before widgets rendered after
 * it in AppShell subscribe, so the problem-report button stayed on top of the
 * open sidebar (feedback #676). A widget that subscribes late reads this instead.
 */
const openNow = new Map<FloatingWidgetId, { docked: boolean; besideDocked: boolean }>();

function announce(id: FloatingWidgetId, open: boolean, docked: boolean, besideDocked: boolean) {
  if (open) openNow.set(id, { docked, besideDocked });
  else openNow.delete(id);
  window.dispatchEvent(new CustomEvent<Detail>(EVENT, { detail: { id, open, docked: open && docked, besideDocked } }));
}

/**
 * The app's floating corner widgets (problem report, AI assistant, and in
 * dev, the Dev Editor + dev chat) all stack in the same bottom-right
 * corner. Opening one announces it here so every other widget closes its own
 * panel and hides its launcher — otherwise an open panel (up to h-[32rem])
 * covers the buttons stacked above it, or two panels end up open at once.
 * The one exception: a DOCKED column and a widget that sits `besideDocked`
 * ignore each other (see `Detail`).
 */
export function useFloatingWidgetCoordination(
  id: FloatingWidgetId,
  open: boolean,
  setOpen: (open: boolean) => void,
  { docked = false, besideDocked = false }: { docked?: boolean; besideDocked?: boolean } = {},
): boolean {
  const [othersOpen, setOthersOpen] = useState(false);
  const openElsewhere = useRef<Set<FloatingWidgetId>>(new Set());
  const self = useRef({ docked, besideDocked });
  self.current = { docked, besideDocked };
  const unaffected = (other: { docked: boolean; besideDocked: boolean }) =>
    (other.docked && self.current.besideDocked) || (self.current.docked && other.besideDocked);

  useEffect(() => {
    announce(id, open, docked, besideDocked);
  }, [id, open, docked, besideDocked]);

  // An unmounted widget (e.g. the assistant once the plan loses `ai`) must not
  // keep the others hidden.
  useEffect(() => () => { if (openNow.has(id)) announce(id, false, false, false); }, [id]);

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<Detail>).detail;
      if (detail.id === id) return;
      if (detail.open && !unaffected(detail)) {
        openElsewhere.current.add(detail.id);
        setOpen(false);
      } else {
        openElsewhere.current.delete(detail.id);
      }
      setOthersOpen(openElsewhere.current.size > 0);
    };
    window.addEventListener(EVENT, handler);
    // Catch up on whatever opened before this listener existed.
    for (const [other, state] of openNow) if (other !== id && !unaffected(state)) openElsewhere.current.add(other);
    setOthersOpen(openElsewhere.current.size > 0);
    return () => window.removeEventListener(EVENT, handler);
  }, [id, setOpen]);

  return othersOpen;
}

/** Whether a widget is open as a docked column right now (the problem-report
 *  button moves to the column's left edge instead of hiding — feedback #678). */
export function useDockedWidgetOpen(): boolean {
  const docked = () => [...openNow.values()].some((w) => w.docked);
  const [value, setValue] = useState(docked);
  useEffect(() => {
    const handler = () => setValue(docked());
    window.addEventListener(EVENT, handler);
    handler();
    return () => window.removeEventListener(EVENT, handler);
  }, []);
  return value;
}
