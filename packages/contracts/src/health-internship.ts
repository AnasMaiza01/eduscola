import { z } from 'zod';

export const HEALTH_HOSPITAL_TYPES = ['CHU', 'CHR', 'Clinique', 'Hopital local', 'Centre de sante', 'Autre'] as const;
export type HealthHospitalType = (typeof HEALTH_HOSPITAL_TYPES)[number];

const HealthDocumentUrlSchema = z.string().trim().url().refine((value) => {
  const protocol = new URL(value).protocol;
  return protocol === 'http:' || protocol === 'https:';
}, 'document URL must use HTTP or HTTPS');

const HealthDateSchema = z.string().trim().refine((value) => {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed);
}, 'date must be a valid ISO-8601 or YYYY-MM-DD value');

export const HEALTH_APPROVAL_DOCUMENT_MIME_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  odt: 'application/vnd.oasis.opendocument.text',
  rtf: 'application/rtf',
  txt: 'text/plain',
  csv: 'text/csv',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odp: 'application/vnd.oasis.opendocument.presentation',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  bmp: 'image/bmp',
  heic: 'image/heic',
  heif: 'image/heif',
};

export function healthApprovalDocumentMimeType(filename: string): string | undefined {
  const extension = filename.split('.').pop()?.toLowerCase() ?? '';
  return HEALTH_APPROVAL_DOCUMENT_MIME_TYPES[extension];
}

/** Scanned conventions are often several MB: same 10 MB ceiling as an internship agreement (feedback #49). */
export const HEALTH_APPROVAL_DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;

export const HealthApprovalDocumentSchema = z.object({
  filename: z.string().trim().min(1).max(255)
    .refine((value) => !/[\\/\u0000-\u001f]/.test(value), 'filename is invalid')
    .refine((value) => healthApprovalDocumentMimeType(value) !== undefined, 'document type is not supported'),
  dataBase64: z.string().min(1, 'document file is empty')
    .max(Math.ceil(HEALTH_APPROVAL_DOCUMENT_MAX_BYTES / 3) * 4, 'document file is larger than 10MB')
    .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'document data must be base64'),
});

export const HealthDepartmentInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  nameAr: z.string().trim().max(120).nullable().optional(),
  chefDeServiceName: z.string().trim().max(160).nullable().optional(),
  maxQuota: z.number().int().min(0).max(100_000).default(0),
});

export const CreateHealthHospitalSchema = z.object({
  nameFr: z.string().trim().min(1).max(180),
  nameAr: z.string().trim().max(180).nullable().optional(),
  type: z.enum(HEALTH_HOSPITAL_TYPES),
  region: z.string().trim().min(1).max(120),
  address: z.string().trim().max(500).nullable().optional(),
  imageUrl: HealthDocumentUrlSchema.nullable().optional(),
  conventionDocUrl: HealthDocumentUrlSchema.nullable().optional(),
  encadrantName: z.string().trim().max(160).nullable().optional(),
  encadrantEmail: z.string().trim().email().max(254).nullable().optional(),
  encadrantPhone: z.string().trim().max(50).nullable().optional(),
  departments: z.array(HealthDepartmentInputSchema).max(100).default([]),
});

export const UpdateHealthHospitalSchema = z.object({
  nameFr: z.string().trim().min(1).max(180).optional(),
  nameAr: z.string().trim().max(180).nullable().optional(),
  type: z.enum(HEALTH_HOSPITAL_TYPES).optional(),
  region: z.string().trim().min(1).max(120).optional(),
  address: z.string().trim().max(500).nullable().optional(),
  imageUrl: HealthDocumentUrlSchema.nullable().optional(),
  conventionDocUrl: HealthDocumentUrlSchema.nullable().optional(),
  encadrantName: z.string().trim().max(160).nullable().optional(),
  encadrantEmail: z.string().trim().email().max(254).nullable().optional(),
  encadrantPhone: z.string().trim().max(50).nullable().optional(),
}).refine((value) => Object.values(value).some((item) => item !== undefined), {
  message: 'at least one field is required',
});

export const UpdateHealthDepartmentSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  nameAr: z.string().trim().max(120).nullable().optional(),
  chefDeServiceName: z.string().trim().max(160).nullable().optional(),
  maxQuota: z.number().int().min(0).max(100_000).optional(),
  isChefApproved: z.boolean().optional(),
  /** Locked: `maxQuota` is refused until the department is unlocked (iteam-sante #54). */
  placesLocked: z.boolean().optional(),
}).refine((value) => Object.values(value).some((item) => item !== undefined), {
  message: 'at least one field is required',
});

export const UpdateStudentHealthClearanceSchema = z.object({
  hasRcInsurance: z.boolean().optional(),
  rcPolicyNumber: z.string().trim().max(120).nullable().optional(),
  rcDocUrl: HealthDocumentUrlSchema.nullable().optional(),
  rcExpiresAt: HealthDateSchema.nullable().optional(),
  hasVaccinationClearance: z.boolean().optional(),
  medicalFitnessDocUrl: HealthDocumentUrlSchema.nullable().optional(),
  isVerified: z.boolean().optional(),
}).refine((value) => Object.values(value).some((item) => item !== undefined), {
  message: 'at least one field is required',
});

export interface HealthDepartment {
  id: string;
  hospitalId: string;
  name: string;
  nameAr: string | null;
  chefDeServiceName: string | null;
  maxQuota: number;
  currentEnrolled: number;
  isChefApproved: boolean;
  placesLocked: boolean;
  authorizationDocFilename: string | null;
  isAvailableForApply?: boolean;
  missingClearances?: string[];
  /** Staff only: a student's listing never carries the supervisors. */
  supervisors?: HealthDepartmentSupervisor[];
}

/**
 * One supervision line of a department, as the hospital's allocation sheet prints
 * it: who supervises, how to reach them, and for which class and period.
 */
export interface HealthDepartmentSupervisor {
  id: string;
  departmentId: string;
  name: string;
  phones: string[];
  classLabel: string | null;
  startDate: string | null;
  endDate: string | null;
  schedule: string | null;
  note: string | null;
}

export interface HealthHospital {
  id: string;
  imageUrl: string | null;
  nameFr: string;
  nameAr: string | null;
  type: HealthHospitalType;
  region: string;
  address: string | null;
  conventionDocUrl: string | null;
  conventionDocFilename: string | null;
  encadrantName: string | null;
  encadrantEmail: string | null;
  encadrantPhone: string | null;
  isInstitutionallyApproved: boolean;
  departments: HealthDepartment[];
}

export interface StudentHealthClearance {
  studentId: string;
  hasRcInsurance: boolean;
  rcPolicyNumber: string | null;
  rcDocUrl: string | null;
  rcExpiresAt: string | null;
  hasVaccinationClearance: boolean;
  medicalFitnessDocUrl: string | null;
  isVerified: boolean;
}

export interface HealthApplicationEligibility {
  isEligible: boolean;
  missingClearances: string[];
}

// ---------------------------------------------------------------------------
// Dossier sanitaire (uploaded proofs), placements, carnet d'évaluation, suivi
// ---------------------------------------------------------------------------

/** The three proofs a student files; the health file is verifiable only when all are present. */
export const HEALTH_CLEARANCE_DOCUMENT_KINDS = ['rc_insurance', 'vaccination', 'medical_fitness'] as const;
export type HealthClearanceDocumentKind = (typeof HEALTH_CLEARANCE_DOCUMENT_KINDS)[number];

/** `draft` = nothing sent for review yet; `rejected` carries the reviewer's note. */
export const HEALTH_CLEARANCE_STATUSES = ['draft', 'submitted', 'verified', 'rejected'] as const;
export type HealthClearanceStatus = (typeof HEALTH_CLEARANCE_STATUSES)[number];

/** What the student may write on their own file: never a verification flag. */
export const SubmitHealthClearanceSchema = z.object({
  rcPolicyNumber: z.string().trim().max(120).nullable().optional(),
  rcExpiresAt: HealthDateSchema.nullable().optional(),
});

export const ReviewHealthClearanceSchema = z.object({
  decision: z.enum(['verify', 'reject']),
  note: z.string().trim().max(1000).nullable().optional(),
});

export interface HealthClearanceDocument {
  kind: HealthClearanceDocumentKind;
  filename: string;
  sizeBytes: number;
  uploadedAt: string;
}

export interface HealthClearanceFile {
  studentId: string;
  studentName: string | null;
  status: HealthClearanceStatus;
  rcPolicyNumber: string | null;
  rcExpiresAt: string | null;
  reviewNote: string | null;
  submittedAt: string | null;
  verifiedAt: string | null;
  documents: HealthClearanceDocument[];
  /** Why the file cannot be sent for review / verified yet (stable codes, translated by the client). */
  missing: HealthClearanceMissing[];
}

export const HEALTH_CLEARANCE_MISSING = [
  'rc_policy_number', 'rc_expiry', 'rc_expired', 'rc_insurance', 'vaccination', 'medical_fitness',
] as const;
export type HealthClearanceMissing = (typeof HEALTH_CLEARANCE_MISSING)[number];

/**
 * `pending` and `accepted` are the ACTIVE states: a student holds at most one
 * active placement, and only `accepted` occupies a place of the department quota.
 */
export const HEALTH_PLACEMENT_STATUSES = ['pending', 'accepted', 'refused', 'cancelled', 'completed'] as const;
export type HealthPlacementStatus = (typeof HEALTH_PLACEMENT_STATUSES)[number];

const HealthDayOnlySchema = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be YYYY-MM-DD')
  .refine((value) => Number.isFinite(Date.parse(value)), 'date is invalid');

const HealthIdSchema = z.string().trim().regex(/^\d{1,18}$/, 'id is invalid');

const supervisorFields = {
  name: z.string().trim().min(1).max(160),
  phones: z.array(z.string().trim().min(1).max(50)).max(5),
  classLabel: z.string().trim().max(160).nullable(),
  startDate: HealthDayOnlySchema.nullable(),
  endDate: HealthDayOnlySchema.nullable(),
  schedule: z.string().trim().max(160).nullable(),
  note: z.string().trim().max(500).nullable(),
};
const supervisorPeriodInOrder = (v: { startDate?: string | null; endDate?: string | null }) =>
  !v.startDate || !v.endDate || v.startDate <= v.endDate;

export const CreateHealthDepartmentSupervisorSchema = z.object({
  name: supervisorFields.name,
  phones: supervisorFields.phones.default([]),
  classLabel: supervisorFields.classLabel.optional(),
  startDate: supervisorFields.startDate.optional(),
  endDate: supervisorFields.endDate.optional(),
  schedule: supervisorFields.schedule.optional(),
  note: supervisorFields.note.optional(),
}).refine(supervisorPeriodInOrder, { message: 'end date must not be before the start date' });

export const UpdateHealthDepartmentSupervisorSchema = z.object({
  name: supervisorFields.name.optional(),
  phones: supervisorFields.phones.optional(),
  classLabel: supervisorFields.classLabel.optional(),
  startDate: supervisorFields.startDate.optional(),
  endDate: supervisorFields.endDate.optional(),
  schedule: supervisorFields.schedule.optional(),
  note: supervisorFields.note.optional(),
}).refine((v) => Object.values(v).some((item) => item !== undefined), { message: 'at least one field is required' });

export const ApplyHealthPlacementSchema = z.object({
  hospitalId: HealthIdSchema,
  departmentId: HealthIdSchema,
  motivation: z.string().trim().max(2000).nullable().optional(),
});

/** The office places a student itself (feedback #52); the student's id comes from the staff route only. */
export const AssignHealthPlacementSchema = z.object({
  studentId: z.string().trim().min(1).max(64),
  hospitalId: HealthIdSchema,
  departmentId: HealthIdSchema,
  note: z.string().trim().max(1000).nullable().optional(),
  startDate: HealthDayOnlySchema.nullable().optional(),
  endDate: HealthDayOnlySchema.nullable().optional(),
}).refine((v) => !v.startDate || !v.endDate || v.startDate <= v.endDate, { message: 'end date must not be before the start date' });

const AssignStudentsSchema = z.object({
  studentIds: z.array(z.string().trim().min(1).max(64)).min(1).max(100),
  hospitalId: HealthIdSchema,
  departmentId: HealthIdSchema,
  note: z.string().trim().max(1000).nullable().optional(),
  startDate: HealthDayOnlySchema.nullable().optional(),
  endDate: HealthDayOnlySchema.nullable().optional(),
}).refine((v) => !v.startDate || !v.endDate || v.startDate <= v.endDate, { message: 'end date must not be before the start date' });

export const PreviewHealthPlacementSchema = AssignStudentsSchema;

export const AssignManyHealthPlacementsSchema = AssignStudentsSchema.and(z.object({
  requestId: z.string().uuid(),
}));

export const DecideHealthPlacementSchema = z.object({
  decision: z.enum(['accept', 'refuse']),
  note: z.string().trim().max(1000).nullable().optional(),
  startDate: HealthDayOnlySchema.nullable().optional(),
  endDate: HealthDayOnlySchema.nullable().optional(),
}).refine((v) => !v.startDate || !v.endDate || v.startDate <= v.endDate, { message: 'end date must not be before the start date' });

export const UpdateHealthPlacementSchema = z.object({
  startDate: HealthDayOnlySchema.nullable().optional(),
  endDate: HealthDayOnlySchema.nullable().optional(),
  status: z.enum(['completed', 'cancelled']).optional(),
}).refine((v) => Object.values(v).some((item) => item !== undefined), { message: 'at least one field is required' })
  .refine((v) => !v.startDate || !v.endDate || v.startDate <= v.endDate, { message: 'end date must not be before the start date' });

export interface HealthPlacementEvaluationSummary {
  status: HealthEvaluationStatus;
  total: number;
  maxTotal: number;
  submittedAt: string | null;
}

export interface HealthPlacement {
  id: string;
  studentId: string;
  studentName: string | null;
  hospitalId: string;
  hospitalName: string | null;
  departmentId: string;
  departmentName: string | null;
  status: HealthPlacementStatus;
  motivation: string | null;
  decisionNote: string | null;
  startDate: string | null;
  endDate: string | null;
  createdAt: string;
  decidedAt: string | null;
  /** Staff views only. */
  evaluation?: HealthPlacementEvaluationSummary | null;
  followUpCount?: number;
  lastFollowUpOn?: string | null;
  alerts?: HealthPlacementAlert[];
}

/** Facts, not thresholds: each one is true or false for a placement today. */
export const HEALTH_PLACEMENT_ALERTS = ['dates_missing', 'no_follow_up', 'evaluation_missing', 'insurance_expires_before_end'] as const;
export type HealthPlacementAlert = (typeof HEALTH_PLACEMENT_ALERTS)[number];

// --- Carnet d'évaluation: the grid is the school's configuration -------------

export const HealthEvaluationCriterionInputSchema = z.object({
  label: z.string().trim().min(1).max(200),
  description: z.string().trim().max(1000).nullable().optional(),
  maxPoints: z.number().min(0.5).max(1000).multipleOf(0.5),
  position: z.number().int().min(0).max(10_000).optional(),
});

export const UpdateHealthEvaluationCriterionSchema = z.object({
  label: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().max(1000).nullable().optional(),
  maxPoints: z.number().min(0.5).max(1000).multipleOf(0.5).optional(),
  position: z.number().int().min(0).max(10_000).optional(),
  isActive: z.boolean().optional(),
}).refine((v) => Object.values(v).some((item) => item !== undefined), { message: 'at least one field is required' });

export interface HealthEvaluationCriterion {
  id: string;
  label: string;
  description: string | null;
  maxPoints: number;
  position: number;
  isActive: boolean;
}

export const HEALTH_EVALUATION_STATUSES = ['draft', 'submitted'] as const;
export type HealthEvaluationStatus = (typeof HEALTH_EVALUATION_STATUSES)[number];

export const SaveHealthEvaluationSchema = z.object({
  scores: z.array(z.object({
    criterionId: HealthIdSchema,
    points: z.number().min(0).max(1000).multipleOf(0.25),
  })).max(200),
  comment: z.string().trim().max(4000).nullable().optional(),
  evaluatorName: z.string().trim().max(160).nullable().optional(),
  submit: z.boolean().optional(),
});

export interface HealthEvaluationScore {
  criterionId: string;
  label: string;
  description: string | null;
  maxPoints: number;
  /** null = not scored yet. */
  points: number | null;
}

export interface HealthEvaluation {
  placementId: string;
  status: HealthEvaluationStatus;
  comment: string | null;
  evaluatorName: string | null;
  /** Who wrote the stored version: the hospital supervisor through a link, or school staff. */
  evaluatorRole: 'supervisor' | 'staff' | null;
  total: number;
  maxTotal: number;
  submittedAt: string | null;
  scores: HealthEvaluationScore[];
}

export const CreateHealthEvaluationLinkSchema = z.object({
  email: z.string().trim().email().max(254).nullable().optional(),
});

/** What a supervisor's link shows: the placement it was minted for and nothing else about the student. */
export interface HealthEvaluationLinkPreview {
  studentName: string | null;
  hospitalName: string | null;
  departmentName: string | null;
  startDate: string | null;
  endDate: string | null;
  evaluation: HealthEvaluation;
}

// --- Suivi pédagogique -------------------------------------------------------

export const HEALTH_FOLLOW_UP_KINDS = ['visit', 'call', 'incident', 'remark'] as const;
export type HealthFollowUpKind = (typeof HEALTH_FOLLOW_UP_KINDS)[number];

export const CreateHealthFollowUpSchema = z.object({
  kind: z.enum(HEALTH_FOLLOW_UP_KINDS),
  occurredOn: HealthDayOnlySchema,
  note: z.string().trim().min(1).max(4000),
});

export interface HealthFollowUpEntry {
  id: string;
  placementId: string;
  kind: HealthFollowUpKind;
  occurredOn: string;
  note: string;
  authorName: string | null;
  createdAt: string;
}
