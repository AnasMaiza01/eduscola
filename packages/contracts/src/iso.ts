import { z } from 'zod';
import { blankToUndefined } from './zod-optional-id';

/**
 * ISO 21001 & Competency contracts. One plugin owns four aggregates: ISO
 * requirements, internal audits, competencies (+ course mapping), and student
 * competency assessments. courseId/studentId/assessedBy are cross-plugin
 * references stored as plain strings (NO DB FK); their display names are
 * resolved over the bus. Enterprise-gated (@Feature('iso')).
 */

// --- ISO requirements -------------------------------------------------------

export const ISO_REQUIREMENT_STATUSES = ['draft', 'implemented', 'under-review', 'compliant', 'non-compliant'] as const;
export type IsoRequirementStatus = (typeof ISO_REQUIREMENT_STATUSES)[number];

/** ISO clause reference, e.g. "4.1" or "5.2.1". */
const clauseRegex = /^\d+(\.\d+)*$/;

export const CreateIsoRequirementSchema = blankToUndefined(
  z.object({
  clause: z.string().regex(clauseRegex, 'clause must look like "4.1" or "5.2.1"'),
  title: z.string().min(1),
  description: z.string().min(1).optional(),
  status: z.enum(ISO_REQUIREMENT_STATUSES).default('draft'),
  evidence: z.array(z.string().min(1)).optional(),
  kpi: z.string().min(1).optional(),
}),
);
export type CreateIsoRequirementDto = z.infer<typeof CreateIsoRequirementSchema>;

export const UpdateIsoRequirementSchema = z
  .object({
    clause: z.string().regex(clauseRegex, 'clause must look like "4.1" or "5.2.1"').optional(),
    title: z.string().min(1).optional(),
    description: z.string().min(1).nullable().optional(),
    status: z.enum(ISO_REQUIREMENT_STATUSES).optional(),
    evidence: z.array(z.string().min(1)).optional(),
    kpi: z.string().min(1).nullable().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'at least one field is required' });
export type UpdateIsoRequirementDto = z.infer<typeof UpdateIsoRequirementSchema>;

export interface IsoRequirementResponse {
  id: string;
  clause: string;
  title: string;
  description: string | null;
  status: IsoRequirementStatus;
  evidence: string[];
  kpi: string | null;
  createdAt: string;
  updatedAt: string;
}

export const GetIsoRequirementsSchema = z.object({
  clause: z.string().optional(),
  status: z.enum(ISO_REQUIREMENT_STATUSES).optional(),
  limit: z.number().int().positive().optional(),
  offset: z.number().int().nonnegative().optional(),
});
export type GetIsoRequirementsDto = z.infer<typeof GetIsoRequirementsSchema>;

export interface IsoComplianceSummaryResponse {
  total: number;
  compliant: number;
  nonCompliant: number;
  inProgress: number;
  percentage: number; // 0..100, compliant / total
}

export const AddEvidenceSchema = z.object({ evidence: z.string().min(1) });
export type AddEvidenceDto = z.infer<typeof AddEvidenceSchema>;

// --- internal audits --------------------------------------------------------

export const AUDIT_STATUSES = ['scheduled', 'in-progress', 'completed'] as const;
export type AuditStatus = (typeof AUDIT_STATUSES)[number];

export const CreateAuditSchema = z.object({
  title: z.string().min(1),
  date: z.string().min(1),
  scope: z.string().min(1),
  findings: z.string().min(1).optional(),
  status: z.enum(AUDIT_STATUSES).default('scheduled'),
  correctiveActions: z.array(z.string().min(1)).optional(),
});
export type CreateAuditDto = z.infer<typeof CreateAuditSchema>;

export const UpdateAuditSchema = z
  .object({
    title: z.string().min(1).optional(),
    date: z.string().min(1).optional(),
    scope: z.string().min(1).optional(),
    findings: z.string().min(1).nullable().optional(),
    status: z.enum(AUDIT_STATUSES).optional(),
    correctiveActions: z.array(z.string().min(1)).optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'at least one field is required' });
export type UpdateAuditDto = z.infer<typeof UpdateAuditSchema>;

export const CompleteAuditSchema = z.object({
  findings: z.string().min(1).optional(),
  correctiveActions: z.array(z.string().min(1)).optional(),
});
export type CompleteAuditDto = z.infer<typeof CompleteAuditSchema>;

export interface AuditResponse {
  id: string;
  title: string;
  date: string;
  scope: string;
  findings: string | null;
  status: AuditStatus;
  correctiveActions: string[];
  createdAt: string;
  updatedAt: string;
}

// --- competencies -----------------------------------------------------------

export const COMPETENCY_LEVELS = ['beginner', 'intermediate', 'advanced', 'expert'] as const;
export type CompetencyLevel = (typeof COMPETENCY_LEVELS)[number];

export const CreateCompetencySchema = blankToUndefined(
  z.object({
  code: z.string().min(1),
  name: z.string().min(1),
  description: z.string().min(1).optional(),
  level: z.enum(COMPETENCY_LEVELS).optional(),
  category: z.string().min(1).optional(),
}),
);
export type CreateCompetencyDto = z.infer<typeof CreateCompetencySchema>;

export const UpdateCompetencySchema = z
  .object({
    code: z.string().min(1).optional(),
    name: z.string().min(1).optional(),
    description: z.string().min(1).nullable().optional(),
    level: z.enum(COMPETENCY_LEVELS).nullable().optional(),
    category: z.string().min(1).nullable().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'at least one field is required' });
export type UpdateCompetencyDto = z.infer<typeof UpdateCompetencySchema>;

export interface CompetencyResponse {
  id: string;
  code: string;
  name: string;
  description: string | null;
  level: CompetencyLevel | null;
  category: string | null;
  courseCount: number;
  createdAt: string;
  updatedAt: string;
}

export const MapCompetencyToCourseSchema = z.object({
  courseId: z.string().min(1),
  weight: z.number().optional(),
});
export type MapCompetencyToCourseDto = z.infer<typeof MapCompetencyToCourseSchema>;

/** A course mapped to a competency (courseName resolved over the bus). */
export interface MappedCourse {
  courseId: string;
  courseName: string | null;
  weight: number | null;
}

// --- student competency assessment ------------------------------------------

export const STUDENT_COMPETENCY_LEVELS = ['not-assessed', 'beginner', 'intermediate', 'advanced', 'expert'] as const;
export type StudentCompetencyLevel = (typeof STUDENT_COMPETENCY_LEVELS)[number];

export const AssessStudentCompetencySchema = z.object({
  studentId: z.string().min(1),
  competencyId: z.string().min(1),
  level: z.enum(STUDENT_COMPETENCY_LEVELS),
  assessedBy: z.string().min(1).optional(),
  notes: z.string().min(1).optional(),
});
export type AssessStudentCompetencyDto = z.infer<typeof AssessStudentCompetencySchema>;

export interface StudentCompetencyResponse {
  studentId: string;
  studentName: string | null;
  competencyId: string;
  competencyName: string | null;
  level: StudentCompetencyLevel;
  notes: string | null;
  assessedBy: string | null; // resolved teacher name
  assessedAt: string;
}
