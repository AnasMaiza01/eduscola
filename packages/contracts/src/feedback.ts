import { z } from 'zod';

/**
 * Feedback contracts — in-app user feedback (bug reports, feature requests,
 * improvements) captured by the dashboard widget, optionally with a screenshot
 * (stored as a data URI, like tenant branding). Feedback flows through a fix
 * lifecycle driven by the ai-fixer plugin:
 *   pending → analyzing → fixing → resolved | failed
 */

export const FEEDBACK_TYPES = ['bug', 'feature', 'improvement'] as const;
export type FeedbackType = (typeof FEEDBACK_TYPES)[number];

export const FEEDBACK_STATUSES = ['pending', 'analyzing', 'fixing', 'resolved', 'failed'] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

export const CreateFeedbackSchema = z.object({
  type: z.enum(FEEDBACK_TYPES),
  description: z.string().min(1).max(10_000),
  pageUrl: z.string().min(1).max(2_000).optional(),
  /** Screenshot as a data URI (data:image/...;base64,...) — capped at ~2MB. */
  screenshotUrl: z.string().min(1).max(2_000_000).optional(),
});
export type CreateFeedbackDto = z.infer<typeof CreateFeedbackSchema>;

export const UpdateFeedbackStatusSchema = z.object({
  status: z.enum(FEEDBACK_STATUSES),
  resolutionLog: z.string().max(100_000).nullable().optional(),
});
export type UpdateFeedbackStatusDto = z.infer<typeof UpdateFeedbackStatusSchema>;

export interface FeedbackResponse {
  id: string;
  userId: string | null;
  tenantId: string;
  type: FeedbackType;
  description: string;
  pageUrl: string | null;
  screenshotUrl: string | null;
  status: FeedbackStatus;
  resolutionLog: string | null;
  createdAt: string;
  updatedAt: string;
}
