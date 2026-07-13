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
}

/** An entry in the compose-recipient directory (aggregated over the bus). */
export interface MessageDirectoryEntry {
  email: string;
  name: string;
  kind: 'teacher' | 'student' | 'parent';
}
