import { z } from 'zod';
import { blankToUndefined } from './zod-optional-id';

/**
 * Contact / inquiry contracts. The public marketing site submits inquiries
 * (no auth, via the tenant's X-Tenant-Code); admins triage them in an inbox.
 */

export const CONTACT_STATUSES = ['new', 'read', 'replied'] as const;
export type ContactStatus = (typeof CONTACT_STATUSES)[number];

export const CreateContactInquirySchema = blankToUndefined(
  z.object({
  name: z.string().min(1),
  email: z.string().email(),
  phone: z.string().min(1).optional(),
  subject: z.string().min(1).optional(),
  message: z.string().min(1),
}),
);
export type CreateContactInquiryDto = z.infer<typeof CreateContactInquirySchema>;

export const UpdateContactInquirySchema = z
  .object({
    status: z.enum(CONTACT_STATUSES).optional(),
    reply: z.string().min(1).nullable().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'at least one field is required' });
export type UpdateContactInquiryDto = z.infer<typeof UpdateContactInquirySchema>;

export interface ContactInquiryResponse {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  subject: string | null;
  message: string;
  status: ContactStatus;
  reply: string | null;
  createdAt: string;
  updatedAt: string;
}
