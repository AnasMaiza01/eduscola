import { useCallback, useRef, useState } from 'react';

/**
 * Bounded undo/redo for timetable edits.
 *
 * Every entry carries its own `undo`/`redo` closures rather than a snapshot of
 * the grid: the timetable is server-owned, so "undo" has to be a real inverse
 * REQUEST (delete what we created, re-create what we deleted, patch back what we
 * moved), not a local state rollback that would silently diverge from the DB.
 *
 * ## Why the id boxes
 *
 * Undoing a DELETE cannot restore the original row — `createSlot` inserts a new
 * one with a new BIGSERIAL id. Any *earlier* history entry that still referred
 * to the old id would then act on a row that no longer exists (404). So ids are
 * never captured directly in the closures; entries close over a shared mutable
 * box obtained from `boxFor(id)`, and a re-create calls `rebind(box, newId)` so
 * every entry in that slot's lineage follows it to the new id.
 *
 * The stack is capped (default 10, per spec). Overflowing entries are dropped
 * from the OLD end — the far past is the least likely to be undone, and keeping
 * the boxes alive costs nothing.
 */

export interface SlotIdBox {
  id: string;
}

export interface HistoryEntry {
  /** Human label, shown in the undo/redo tooltips. */
  label: string;
  undo: () => Promise<void>;
  redo: () => Promise<void>;
}

export interface TimetableHistory {
  record: (entry: HistoryEntry) => void;
  undo: () => Promise<string | null>;
  redo: () => Promise<string | null>;
  canUndo: boolean;
  canRedo: boolean;
  /** Label of the action that undo/redo would apply next (for tooltips). */
  undoLabel: string | null;
  redoLabel: string | null;
  boxFor: (id: string) => SlotIdBox;
  rebind: (box: SlotIdBox, newId: string) => void;
  clear: () => void;
}

export function useTimetableHistory(max = 10): TimetableHistory {
  const [past, setPast] = useState<HistoryEntry[]>([]);
  const [future, setFuture] = useState<HistoryEntry[]>([]);
  const boxes = useRef(new Map<string, SlotIdBox>());

  const boxFor = useCallback((id: string): SlotIdBox => {
    const existing = boxes.current.get(id);
    if (existing) return existing;
    const box = { id };
    boxes.current.set(id, box);
    return box;
  }, []);

  /**
   * Point a lineage at its new row. The box is ALSO registered under the new id
   * so a later `boxFor(newId)` — e.g. the user drags the restored slot — returns
   * this same box instead of starting a second, divergent lineage.
   */
  const rebind = useCallback((box: SlotIdBox, newId: string) => {
    box.id = newId;
    boxes.current.set(newId, box);
  }, []);

  const record = useCallback(
    (entry: HistoryEntry) => {
      setPast((p) => [...p, entry].slice(-max));
      setFuture([]); // a new action invalidates the redo branch
    },
    [max],
  );

  /**
   * Run the inverse FIRST and only move the entry between stacks once it
   * resolves — if the server refuses (the slot's old position is now occupied by
   * something else), the stacks stay put and the caller surfaces the error, so
   * undo stays truthful about what actually happened.
   */
  const undo = useCallback(async (): Promise<string | null> => {
    const entry = past[past.length - 1];
    if (!entry) return null;
    await entry.undo();
    setPast((p) => p.slice(0, -1));
    setFuture((f) => [entry, ...f]);
    return entry.label;
  }, [past]);

  const redo = useCallback(async (): Promise<string | null> => {
    const entry = future[0];
    if (!entry) return null;
    await entry.redo();
    setFuture((f) => f.slice(1));
    setPast((p) => [...p, entry].slice(-max));
    return entry.label;
  }, [future, max]);

  const clear = useCallback(() => {
    setPast([]);
    setFuture([]);
    boxes.current.clear();
  }, []);

  return {
    record,
    undo,
    redo,
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    undoLabel: past.length ? past[past.length - 1].label : null,
    redoLabel: future.length ? future[0].label : null,
    boxFor,
    rebind,
    clear,
  };
}
