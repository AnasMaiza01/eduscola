import type { TimetableSlot } from '../api';

/**
 * Client-side conflict PREDICTION for the timetable builder.
 *
 * This exists purely so the grid can turn a drop zone red *while the pointer is
 * still moving* — an HTTP round-trip per `dragover` is not an option. It mirrors
 * `findConflicts` in plugins/scheduling: overlap on the same day (touching is
 * NOT a conflict), same class OR same room OR same teacher, with even/odd weeks
 * never meeting.
 *
 * It is ADVISORY and deliberately never authoritative:
 *
 *  - it matches teachers by NAME, because `TimetableSlot` carries `teacherName`
 *    and not `teacherId` — two teachers sharing a name would over-report;
 *  - it only sees the slots currently LOADED, so in a filtered view ("by class")
 *    it under-reports conflicts against classes that were filtered out.
 *
 * Both are safe because every drop re-checks against the server
 * (`apiCheckConflicts`) before writing, and the server refuses a real conflict
 * regardless. The prediction only decides what colour the cell is.
 */

export type ConflictReason = 'class' | 'room' | 'teacher';

export interface Candidate {
  classId: string;
  roomId?: string | null;
  teacherName?: string | null;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  weekParity?: 'all' | 'even' | 'odd';
}

/** Half-open overlap: 09:00–10:00 and 10:00–11:00 are adjacent, not clashing. */
export function overlaps(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return aStart < bEnd && aEnd > bStart;
}

/** Do these two week-parities ever fall in the same physical week? */
export function parityMeets(a: 'all' | 'even' | 'odd' = 'all', b: 'all' | 'even' | 'odd' = 'all'): boolean {
  return a === 'all' || b === 'all' || a === b;
}

/** Why do these two clash? Class identity wins, then room, then teacher. */
export function conflictReason(cand: Candidate, slot: TimetableSlot): ConflictReason | null {
  if (String(slot.classId) === String(cand.classId)) return 'class';
  if (cand.roomId && slot.roomId && String(slot.roomId) === String(cand.roomId)) return 'room';
  if (cand.teacherName && slot.teacherName && slot.teacherName === cand.teacherName) return 'teacher';
  return null;
}

/** Slots the candidate would clash with. `excludeId` omits the slot being moved. */
export function predictConflicts(cand: Candidate, slots: TimetableSlot[], excludeId?: string): TimetableSlot[] {
  return slots.filter((s) => {
    if (excludeId && String(s.id) === String(excludeId)) return false;
    if (s.dayOfWeek !== cand.dayOfWeek) return false;
    if (!overlaps(cand.startTime, cand.endTime, s.startTime, s.endTime)) return false;
    if (!parityMeets(cand.weekParity, s.weekParity)) return false;
    return conflictReason(cand, s) !== null;
  });
}

/**
 * Ids of slots that already clash with another slot in the CURRENT grid.
 *
 * The server refuses to create a conflict, so this is normally empty — but
 * imported data, direct DB writes and slots created before a class changed
 * teacher can all leave one behind, and a builder that silently renders an
 * impossible timetable is worse than one that flags it.
 */
export function existingConflictIds(slots: TimetableSlot[]): Set<string> {
  const flagged = new Set<string>();
  for (let i = 0; i < slots.length; i++) {
    for (let j = i + 1; j < slots.length; j++) {
      const a = slots[i];
      const b = slots[j];
      if (a.dayOfWeek !== b.dayOfWeek) continue;
      if (!overlaps(a.startTime, a.endTime, b.startTime, b.endTime)) continue;
      if (!parityMeets(a.weekParity, b.weekParity)) continue;
      if (conflictReason({ classId: a.classId, roomId: a.roomId, teacherName: a.teacherName, dayOfWeek: a.dayOfWeek, startTime: a.startTime, endTime: a.endTime, weekParity: a.weekParity }, b)) {
        flagged.add(String(a.id));
        flagged.add(String(b.id));
      }
    }
  }
  return flagged;
}

const REASON_LABEL: Record<ConflictReason, string> = {
  class: 'same class',
  room: 'same room',
  teacher: 'same teacher',
};

export function reasonLabel(r: ConflictReason): string {
  return REASON_LABEL[r];
}
