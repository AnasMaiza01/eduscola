import { z } from 'zod';

/**
 * Feedback contracts — in-app PROBLEM REPORTS: an end user tells the school /
 * platform team that something is broken or wrong, optionally with a screenshot
 * (stored as a data URI, like tenant branding). This is deliberately NOT a
 * "change the app" request channel — types are bug/display/other, and only
 * genuine bug reports are ever eligible for the ai-fixer pipeline (feature or
 * redesign requests are out of scope; see SECURITY.md). Lifecycle:
 *   pending → analyzing → fixing → resolved | failed
 */

// Problem-report categories only. No "feature"/"improvement": end users report
// issues, they do not request modifications to the system.
export const FEEDBACK_TYPES = ['bug', 'display', 'other'] as const;
export type FeedbackType = (typeof FEEDBACK_TYPES)[number];

export const FEEDBACK_STATUSES = ['pending', 'analyzing', 'fixing', 'resolved', 'failed'] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

/**
 * `failed` is the closed, "won't fix" state: a rejected report, or one the fixer gave up on.
 * A resolved report cannot be rejected, and a rejected one is reopened (pending or queued)
 * before anything else happens to it. Every other move stays free: the watcher, the scripts
 * and the backoffice rely on it.
 */
export function canMoveFeedback(from: FeedbackStatus, to: FeedbackStatus): boolean {
  if (from === to) return true;
  if (to === 'failed') return from !== 'resolved';
  if (from === 'failed') return to === 'pending' || to === 'analyzing';
  return true;
}

/**
 * A screenshot MUST be an inline base64 image data URI — never an external URL
 * or a file path. This is a security boundary, not a convenience: the value is
 * both rendered as an <img src> in the admin console AND handed to the AI-Fixer
 * agent, so allowing arbitrary strings would enable SSRF-on-render and
 * file-path / prompt injection into the agent. (See SECURITY.md.)
 */
export const SCREENSHOT_DATA_URI = /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;

/** Reject control chars (except tab/newline/CR) — they are only useful for spoofing prompt/log boundaries. */
const NO_CONTROL_CHARS = (s: string) => {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    // allow tab(9), LF(10), CR(13); reject other C0 controls, DEL(127) and C1 (128-159)
    if ((c < 32 && c !== 9 && c !== 10 && c !== 13) || (c >= 127 && c <= 159)) return false;
  }
  return true;
};

export const CreateFeedbackSchema = z.object({
  type: z.enum(FEEDBACK_TYPES),
  // Human bug/feature text only. Capped tighter than before and control-char
  // free — this is untrusted input to the AI-Fixer agent.
  description: z
    .string()
    .trim()
    .min(1)
    .max(5_000)
    .refine(NO_CONTROL_CHARS, { message: 'description contains control characters' }),
  // Context only: a same-origin root-relative path (e.g. /dashboard/students).
  // No scheme, host, or whitespace — it is interpolated into the agent prompt.
  pageUrl: z
    .string()
    .trim()
    .max(2_000)
    .regex(/^\/[^\s]*$/, { message: 'pageUrl must be a root-relative path (e.g. /dashboard/students)' })
    .optional(),
  // Inline image data URI only (~2MB cap). Anything else is rejected outright.
  screenshotUrl: z
    .string()
    .trim()
    .max(2_000_000)
    .regex(SCREENSHOT_DATA_URI, { message: 'screenshotUrl must be an inline image data URI' })
    .optional(),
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
