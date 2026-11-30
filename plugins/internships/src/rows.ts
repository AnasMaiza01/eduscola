import type { InternshipStatus } from '@eduscola/contracts';

/** Raw rows of internships__internship / internships__type, shared by index.ts and pfe.ts. */
export interface InternshipRow {
  id: string;
  student_id: string;
  supervisor_teacher_id: string | null;
  professional_supervisor_name: string | null;
  professional_supervisor_email: string | null;
  professional_supervisor_phone: string | null;
  supervisors_validated: boolean;
  company: string;
  company_id: string | null;
  offer_id: string | null;
  type_id: string | null;
  defense_date: string | null;
  defense_location: string | null;
  defense_jury: string | null;
  subject: string;
  description: string | null;
  skills: string | null;
  start_date: string;
  end_date: string;
  compensation: number | null;
  status: InternshipStatus;
  report_submitted: boolean;
  report_filename: string | null;
  report_file_size: number | null;
  report_uploaded_at: string | null;
  evaluation_grade: number | null;
  validated: boolean;
  speciality: string | null;
  company_supervisor_first_name: string | null;
  company_supervisor_last_name: string | null;
  company_contact_position: string | null;
  company_supervisor_user_id: string | null;
  company_authorized: boolean;
  company_authorized_at: string | null;
  letter_needs_regeneration?: boolean;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface TypeRow {
  id: string;
  code: string;
  label: string;
  description: string | null;
  is_diploma: boolean;
  requires_convention: boolean;
  requires_academic_supervisor: boolean;
  requires_company_supervisor: boolean;
  requires_logbook: boolean;
  requires_report: boolean;
  requires_defense: boolean;
  min_weeks: number | null;
  min_hours: number | null;
  required_documents: string[] | null;
  completion_documents: string[] | null;
  pfe_workflow: boolean;
  nature: string | null;
  min_months: number | null;
  max_months: number | null;
  legal_reference: string | null;
  program_id: string | null;
  cycle: string | null;
  study_year: number | null;
  period: string | null;
  is_active: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}
