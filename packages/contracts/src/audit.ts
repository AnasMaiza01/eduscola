import { z } from 'zod';

/**
 * Audit contracts — the audit trail (who did what to which entity, recorded
 * automatically by a gateway interceptor on mutating requests) and client/server
 * error logs (iteam/Audexy parity). Recording is FIRE-AND-FORGET from the
 * gateway: a failed audit write must never affect the user's request.
 * Isolation is by SCHEMA: rows live in t_<tenant>.audit__*.
 */

export const RecordAuditSchema = z.object({
  userEmail: z.string().min(1).optional(),
  action: z.string().min(1), // e.g. 'create' | 'update' | 'delete' | 'POST /x'
  entityType: z.string().min(1), // e.g. 'students'
  entityId: z.string().optional(),
  details: z.record(z.unknown()).optional(),
  ip: z.string().optional(),
});
export type RecordAuditDto = z.infer<typeof RecordAuditSchema>;

export interface AuditLogResponse {
  id: string;
  userEmail: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  details: Record<string, unknown> | null;
  ip: string | null;
  createdAt: string;
}

export const ERROR_SEVERITIES = ['error', 'warning', 'info'] as const;
export type ErrorSeverity = (typeof ERROR_SEVERITIES)[number];

export const ReportErrorSchema = z.object({
  message: z.string().min(1).max(2000),
  stack: z.string().max(10000).optional(),
  url: z.string().max(500).optional(),
  severity: z.enum(ERROR_SEVERITIES).default('error'),
  userEmail: z.string().optional(),
});
export type ReportErrorDto = z.infer<typeof ReportErrorSchema>;

export interface ErrorLogResponse {
  id: string;
  message: string;
  stack: string | null;
  url: string | null;
  severity: ErrorSeverity;
  userEmail: string | null;
  createdAt: string;
}
