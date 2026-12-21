import { z } from 'zod';

/**
 * Notification contracts — in-app, per-user, per-tenant notifications.
 *
 * Notifications are generated two ways:
 *  - automatically by the `notifications` plugin's event hooks (exam scheduled,
 *    results published, payment recorded, attendance warning), and
 *  - by an Admin/Manager broadcast (system announcement) via the gateway.
 *
 * Users are addressed by their login EMAIL (the same identity the portals,
 * ScopeService and the messages plugin resolve), so a notification row is
 * `notifications__notification` inside the tenant schema.
 */

/** What triggered the notification — drives the icon + default title fallback. */
export const NOTIFICATION_KINDS = [
  'exam.scheduled',
  'results.published',
  'payment.due',
  'teacher-payment.due',
  'attendance.warning',
  'announcement',
  // Internships (the plugin's own events use the first two; the gateway notifies staff with the third).
  'internship.status',
  'internship.reminder',
  'internship.update',
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export interface NotificationResponse {
  id: string;
  userEmail: string;
  kind: string;
  title: string;
  message: string;
  /** App route the notification navigates to when clicked (e.g. `/dashboard/grades`). */
  link: string | null;
  read: boolean;
  createdAt: string;
  /**
   * The facts of the notice (names, dates, amounts), for a client that writes the sentence in the
   * reader's language. Null for a notice that is only its text (announcement, older kinds).
   */
  data: Record<string, unknown> | null;
}

export const CreateNotificationSchema = z.object({
  userEmail: z.string().email(),
  kind: z.enum(NOTIFICATION_KINDS),
  title: z.string().min(1).max(200),
  message: z.string().max(2000).optional(),
  link: z.string().max(500).optional(),
});
export type CreateNotificationDto = z.infer<typeof CreateNotificationSchema>;

export const NotifyManySchema = z.object({
  entries: z.array(CreateNotificationSchema).min(1).max(500),
});
export type NotifyManyDto = z.infer<typeof NotifyManySchema>;

export const BroadcastNotificationSchema = z.object({
  title: z.string().min(1).max(200),
  message: z.string().max(2000).optional(),
  link: z.string().max(500).optional(),
});
export type BroadcastNotificationDto = z.infer<typeof BroadcastNotificationSchema>;
