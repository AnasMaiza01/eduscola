import { z } from 'zod';
import { blankToUndefined } from './zod-optional-id';

/**
 * Complaints (Réclamations, Pédagogiques) — a student raises an issue about a
 * course/teacher/general matter; staff (Admin/Manager/Teacher) respond and
 * resolve it. Distinct from the Scolarité `students__student_request` queue
 * (leave/document/change/other, Admin-only): a complaint's audience includes
 * Teachers, who don't hold the 'students' write feature by default, so this
 * is its own small plugin rather than overloading that one's permission model.
 */

export const COMPLAINT_TYPES = ['course', 'teacher', 'facility', 'other'] as const;
export type ComplaintType = (typeof COMPLAINT_TYPES)[number];

/**
 * Who a complaint is addressed to: the administration / scolarité office, or the
 * service pédagogique. Defaults to 'pedagogique' — what every complaint was
 * before the recipient existed, since they all came through Pédagogiques.
 */
export const COMPLAINT_RECIPIENTS = ['administration', 'pedagogique'] as const;
export type ComplaintRecipient = (typeof COMPLAINT_RECIPIENTS)[number];

export const COMPLAINT_STATUSES = ['open', 'in_progress', 'resolved'] as const;
export type ComplaintStatus = (typeof COMPLAINT_STATUSES)[number];

export const CreateComplaintSchema = blankToUndefined(
  z.object({
  studentId: z.string().min(1),
  type: z.enum(COMPLAINT_TYPES),
  subject: z.string().min(1).max(200),
  message: z.string().min(1).max(5000),
  courseId: z.string().min(1).optional(),
  teacherId: z.string().min(1).optional(),
  recipient: z.enum(COMPLAINT_RECIPIENTS).optional(),
}),
);
export type CreateComplaintDto = z.infer<typeof CreateComplaintSchema>;

export const UpdateComplaintSchema = z
  .object({
    status: z.enum(COMPLAINT_STATUSES).optional(),
    response: z.string().min(1).max(5000).nullable().optional(),
    respondedBy: z.string().min(1).nullable().optional(),
    recipient: z.enum(COMPLAINT_RECIPIENTS).optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'at least one field is required' });
export type UpdateComplaintDto = z.infer<typeof UpdateComplaintSchema>;

export const GetComplaintsSchema = z.object({
  status: z.enum(COMPLAINT_STATUSES).optional(),
  studentId: z.string().min(1).optional(),
  type: z.enum(COMPLAINT_TYPES).optional(),
  recipient: z.enum(COMPLAINT_RECIPIENTS).optional(),
});
export type GetComplaintsDto = z.infer<typeof GetComplaintsSchema>;

export interface ComplaintResponse {
  id: string;
  studentId: string;
  studentName: string | null;
  type: ComplaintType;
  subject: string;
  message: string;
  courseId: string | null;
  courseName: string | null;
  teacherId: string | null;
  teacherName: string | null;
  recipient: ComplaintRecipient;
  status: ComplaintStatus;
  response: string | null;
  respondedBy: string | null;
  createdAt: string;
  updatedAt: string;
}
