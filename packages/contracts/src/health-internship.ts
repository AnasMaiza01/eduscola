import { z } from 'zod';

export const HEALTH_HOSPITAL_TYPES = ['CHU', 'CHR', 'Clinique'] as const;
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

export const HealthApprovalDocumentSchema = z.object({
  filename: z.string().trim().min(1).max(255)
    .refine((value) => !/[\\/\u0000-\u001f]/.test(value), 'filename is invalid')
    .refine((value) => healthApprovalDocumentMimeType(value) !== undefined, 'document type is not supported'),
  dataBase64: z.string().min(1).max(4_194_304).regex(/^[A-Za-z0-9+/]+={0,2}$/, 'document data must be base64'),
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
  authorizationDocFilename: string | null;
  isAvailableForApply?: boolean;
  missingClearances?: string[];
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
