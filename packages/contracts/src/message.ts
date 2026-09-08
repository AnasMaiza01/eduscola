import { z } from 'zod';

/**
 * Messages contracts — internal user-to-user mail (inbox/sent, threads via
 * parentMessageId, per-side read/star/archive/delete flags, small inline
 * attachments stored as data URIs in JSONB). Users are identified by their
 * login EMAIL (like the portals) — no user↔profile DB link, no cross-plugin FK.
 * Isolation is by SCHEMA: rows live in t_<tenant>.messages__message.
 */

export const MessageAttachmentSchema = z.object({
  name: z.string().min(1).max(200),
  type: z.string().max(100).default('application/octet-stream'),
  size: z.number().int().nonnegative(),
  dataUri: z.string().min(1),
});
export type MessageAttachment = z.infer<typeof MessageAttachmentSchema>;

/** Keep inline attachments small — they travel through JSON bodies and JSONB. */
export const MAX_MESSAGE_ATTACHMENT_BYTES = 512 * 1024; // per attachment
export const MAX_MESSAGE_ATTACHMENTS = 3;

export const SendMessageSchema = z.object({
  recipientEmail: z.string().email(),
  recipientName: z.string().min(1).optional(),
  subject: z.string().min(1).max(300),
  body: z.string().min(1).max(20000),
  parentMessageId: z.string().min(1).optional(),
  attachments: z.array(MessageAttachmentSchema).max(MAX_MESSAGE_ATTACHMENTS).optional(),
});
export type SendMessageDto = z.infer<typeof SendMessageSchema>;

export interface MessageResponse {
  id: string;
  senderEmail: string;
  senderName: string | null;
  recipientEmail: string;
  recipientName: string | null;
  subject: string;
  body: string;
  parentMessageId: string | null;
  attachments: MessageAttachment[];
  isRead: boolean;
  starred: boolean; // for the CALLER's side (sender or recipient)
  archived: boolean; // for the CALLER's side
  createdAt: string;
  /**
   * Set when this row is one recipient's copy of a message sent to a whole
   * audience. `audienceLabel` is what the sender picked ("Classe ALG101"), and
   * `recipientCount` is only populated in the SENT list, where the batch is
   * collapsed to one entry — a recipient sees an ordinary message and has no
   * business learning who else received it.
   */
  audienceLabel: string | null;
  recipientCount?: number;
}

/**
 * Who a staff message can be addressed to, beyond one person.
 *
 * A school's announcements are audience-shaped ("all parents of this class"),
 * and a mailbox that only accepts one recipient forces staff out to WhatsApp.
 * Each of these resolves to a concrete list of member emails at send time; the
 * message itself stays ordinary mail, one copy per recipient (see
 * `sendToMany`), so it remains a record rather than a broadcast channel.
 */
export const MESSAGE_AUDIENCE_KINDS = [
  'class',
  'class-parents',
  'program',
  'program-parents',
  'all-teachers',
  'all-students',
  'all-parents',
] as const;
export type MessageAudienceKind = (typeof MESSAGE_AUDIENCE_KINDS)[number];

/** Audiences that name a specific class/programme, and so require `id`. */
export const TARGETED_AUDIENCE_KINDS: readonly MessageAudienceKind[] = ['class', 'class-parents', 'program', 'program-parents'];

/**
 * Upper bound on one send.
 *
 * Every delivered message emits `messages.message.sent`, which NotificationsService
 * turns into an email — so an uncapped fan-out to iteam_university's ~2 000
 * students is ~2 000 emails from one click. The cap keeps a mistake survivable;
 * genuinely larger sends should go through the BullMQ email queue rather than
 * this path, and the endpoint says so instead of silently truncating.
 */
export const MAX_AUDIENCE_RECIPIENTS = 500;

export const SendToAudienceSchema = z.object({
  audienceKind: z.enum(MESSAGE_AUDIENCE_KINDS),
  /** Class or programme id — required for the targeted kinds, ignored otherwise. */
  audienceId: z.string().min(1).optional(),
  subject: z.string().min(1).max(300),
  body: z.string().min(1).max(20000),
  attachments: z.array(MessageAttachmentSchema).max(MAX_MESSAGE_ATTACHMENTS).optional(),
});
export type SendToAudienceDto = z.infer<typeof SendToAudienceSchema>;

/** What the compose screen offers the CALLER — already filtered to what they may address. */
export interface MessageAudienceOption {
  kind: MessageAudienceKind;
  id: string | null;
  label: string;
}

export interface AudienceSendResult {
  batchId: string;
  audienceLabel: string;
  recipientCount: number;
}

/** An entry in the compose-recipient directory (aggregated over the bus). */
export interface MessageDirectoryEntry {
  email: string;
  name: string;
  kind: 'teacher' | 'student' | 'parent';
}
