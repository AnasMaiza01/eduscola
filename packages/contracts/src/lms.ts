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

// --- course mapping -----------------------------------------------------------

/**
 * A local `classes__class` row mirrored as a Moodle course. Classes (not the
 * curriculum-catalogue `courses` plugin) are the syncable unit: a class
 * already has a teacher, a date range and a roster (classes.getStudents) —
 * exactly what a Moodle course instance needs.
 */
export const UpsertLmsCourseMappingSchema = z.object({
  classId: z.string().min(1),
  moodleCourseId: z.string().optional(),
  shortname: z.string().optional(),
  fullname: z.string().optional(),
});
export type UpsertLmsCourseMappingDto = z.infer<typeof UpsertLmsCourseMappingSchema>;

export interface LmsCourseMappingResponse {
  id: string;
  classId: string;
  className: string | null;
  moodleCourseId: string | null;
  shortname: string | null;
  fullname: string | null;
  syncStatus: LmsSyncStatus;
  syncedAt: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LmsPendingCourse {
  classId: string;
  className: string;
}

// --- enrollment mapping ---------------------------------------------------------

export const LMS_ENROLLMENT_ROLES = ['student', 'teacher', 'editingteacher'] as const;
export type LmsEnrollmentRole = (typeof LMS_ENROLLMENT_ROLES)[number];

export interface LmsEnrollmentMappingResponse {
  id: string;
  classId: string;
  localEmail: string;
  moodleCourseId: string;
  moodleUserId: string | null;
  role: LmsEnrollmentRole;
  syncStatus: LmsSyncStatus;
  syncedAt: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

// --- sync log ---------------------------------------------------------------

export const LMS_SYNC_LOG_TYPES = ['user', 'course', 'enrollment', 'grade'] as const;
export type LmsSyncLogType = (typeof LMS_SYNC_LOG_TYPES)[number];
export const LMS_SYNC_LOG_ACTIONS = ['create', 'update', 'delete', 'sync'] as const;
export type LmsSyncLogAction = (typeof LMS_SYNC_LOG_ACTIONS)[number];
export const LMS_SYNC_LOG_STATUSES = ['success', 'failed'] as const;
export type LmsSyncLogStatus = (typeof LMS_SYNC_LOG_STATUSES)[number];

export interface LmsSyncLogResponse {
  id: string;
  type: LmsSyncLogType;
  action: LmsSyncLogAction;
  status: LmsSyncLogStatus;
  details: Record<string, unknown> | null;
  error: string | null;
  createdAt: string;
}

// --- grade sync ---------------------------------------------------------------

export interface LmsGradeSyncResponse {
  id: string;
  classId: string;
  localEmail: string;
  moodleGradeItemId: string;
  itemName: string | null;
  value: number;
  gradeId: string | null;
  syncedAt: string;
}

// --- dashboard --------------------------------------------------------------

export interface LmsDashboardResponse {
  configured: boolean;
  users: { total: number; synced: number; pending: number; failed: number };
  courses: { total: number; synced: number; pending: number; failed: number };
  enrollments: { total: number; synced: number; pending: number; failed: number };
  gradesSynced: number;
  recentLogs: LmsSyncLogResponse[];
}
