import { z } from 'zod';

/**
 * LMS contracts — Moodle integration (iteam/Audexy parity), config-driven and
 * fully optional: the plugin owns local↔Moodle user MAPPINGS and their sync
 * state; the actual Moodle web-service calls happen in the GATEWAY (which may
 * reach the network) and only when MOODLE_URL / MOODLE_WS_TOKEN are set.
 * Isolation is by SCHEMA: rows live in t_<tenant>.lms__user_mapping.
 */

export const LMS_SYNC_STATUSES = ['pending', 'synced', 'failed'] as const;
export type LmsSyncStatus = (typeof LMS_SYNC_STATUSES)[number];

export const UpsertLmsMappingSchema = z.object({
  localEmail: z.string().email(),
  role: z.enum(['teacher', 'student']),
  moodleUserId: z.string().optional(),
  moodleUsername: z.string().optional(),
});
export type UpsertLmsMappingDto = z.infer<typeof UpsertLmsMappingSchema>;

export interface LmsMappingResponse {
  id: string;
  localEmail: string;
  role: 'teacher' | 'student';
  moodleUserId: string | null;
  moodleUsername: string | null;
  syncStatus: LmsSyncStatus;
  syncedAt: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

/** A local user (teacher/student) with no Moodle mapping yet. */
export interface LmsPendingUser {
  email: string;
  name: string;
  kind: 'teacher' | 'student';
}
