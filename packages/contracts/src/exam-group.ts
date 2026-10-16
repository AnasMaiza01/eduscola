import { z } from 'zod';

/**
 * Affectations de groupes (feedback #505): an evaluation (label, type, period) for one class,
 * split into N groups — each with its students and a room. Distinct from the per-exam seating
 * plan: this one says WHICH students sit WHERE for an evaluation period, before individual
 * exams are scheduled.
 */
export const GROUP_ASSIGNMENT_KINDS = ['ds', 'exam', 'retake', 'other'] as const;
export type GroupAssignmentKind = (typeof GROUP_ASSIGNMENT_KINDS)[number];

const dateText = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'dates are YYYY-MM-DD');

export const CreateGroupAssignmentSchema = z.object({
  label: z.string().trim().min(1),
  kind: z.enum(GROUP_ASSIGNMENT_KINDS).default('exam'),
  startDate: dateText.optional(),
  endDate: dateText.optional(),
  classId: z.string().min(1),
  groupCount: z.number().int().min(1).max(40),
  academicYearId: z.string().min(1).optional(),
});
export type CreateGroupAssignmentDto = z.infer<typeof CreateGroupAssignmentSchema>;

export const UpdateGroupAssignmentSchema = z
  .object({
    id: z.string().min(1),
    label: z.string().trim().min(1).optional(),
    kind: z.enum(GROUP_ASSIGNMENT_KINDS).optional(),
    startDate: dateText.nullable().optional(),
    endDate: dateText.nullable().optional(),
  })
  .refine((v) => v.label !== undefined || v.kind !== undefined || v.startDate !== undefined || v.endDate !== undefined, {
    message: 'at least one field is required',
  });
export type UpdateGroupAssignmentDto = z.infer<typeof UpdateGroupAssignmentSchema>;

export const ResplitGroupAssignmentSchema = z.object({ id: z.string().min(1), groupCount: z.number().int().min(1).max(40) });
export const SetGroupRoomSchema = z.object({ id: z.string().min(1), groupId: z.string().min(1), roomId: z.string().min(1).nullable() });
export const MoveGroupStudentSchema = z.object({ id: z.string().min(1), studentId: z.string().min(1), groupId: z.string().min(1) });

export interface GroupAssignmentStudent {
  studentId: string;
  studentName: string | null;
}

export interface GroupAssignmentGroup {
  id: string;
  /** 1-based, the "Groupe N" of the screen. */
  position: number;
  roomId: string | null;
  roomName: string | null;
  roomCapacity: number | null;
  /** The group holds more students than its room has seats. */
  overCapacity: boolean;
  students: GroupAssignmentStudent[];
}

export interface GroupAssignmentSummary {
  id: string;
  label: string;
  kind: GroupAssignmentKind;
  startDate: string | null;
  endDate: string | null;
  classId: string;
  className: string | null;
  academicYearId: string | null;
  groupCount: number;
  studentCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface GroupAssignmentResponse extends Omit<GroupAssignmentSummary, 'groupCount' | 'studentCount'> {
  groups: GroupAssignmentGroup[];
}
