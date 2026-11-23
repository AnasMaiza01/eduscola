import { HealthApplicationEligibility, PluginExecutionContext, TenantQuery } from '@eduscola/contracts';

interface DepartmentGateRow {
  region: string;
  has_convention_document: boolean;
  department_hospital_id: string;
  is_chef_approved: boolean;
  has_authorization_document: boolean;
  current_enrolled: number;
  max_quota: number;
  regional_quota_total: number | string;
  regional_quota_cap: number | null;
}

interface StudentClearanceRow {
  is_verified: boolean;
  has_rc_insurance: boolean;
  rc_doc_url: string | null;
  rc_expires_at: string | null;
  has_vaccination_clearance: boolean;
  medical_fitness_doc_url: string | null;
  /** Uploaded proofs (dossier sanitaire); the URL columns are the older, staff-typed form of the same evidence. */
  has_rc_file?: boolean;
  has_medical_file?: boolean;
}

function missingStudentClearances(clearance: StudentClearanceRow | undefined, now: Date): string[] {
  if (!clearance) {
    return [
      'Dossier sanitaire non vérifié',
      'Assurance RC Stage non conforme',
      'Carnet de vaccination / certificat médical manquant',
    ];
  }
  const missing: string[] = [];
  if (!clearance.is_verified) missing.push('Dossier sanitaire non vérifié');
  if (
    !clearance.has_rc_insurance ||
    (!clearance.rc_doc_url && !clearance.has_rc_file) ||
    !clearance.rc_expires_at ||
    new Date(clearance.rc_expires_at).getTime() <= now.getTime()
  ) {
    missing.push('Assurance RC Stage non conforme');
  }
  if (!clearance.has_vaccination_clearance || (!clearance.medical_fitness_doc_url && !clearance.has_medical_file)) {
    missing.push('Carnet de vaccination / certificat médical manquant');
  }
  return missing;
}

/** Evaluates convention-document, departmental, capacity, and student clearance gates. */
export async function checkDepartmentAvailability(
  ctx: { db: Pick<TenantQuery, 'query'>; configuration: PluginExecutionContext['configuration'] },
  studentId: string,
  hospitalId: string,
  departmentId: string,
  now: Date = new Date(),
): Promise<HealthApplicationEligibility> {
  const rows = await ctx.db.query<DepartmentGateRow>(
    `SELECT h.region, (h.convention_doc_data IS NOT NULL) AS has_convention_document,
            d.hospital_id AS department_hospital_id,
            d.is_chef_approved,
            (d.authorization_doc_data IS NOT NULL) AS has_authorization_document,
            d.current_enrolled, d.max_quota,
            (SELECT COALESCE(SUM(d2.max_quota), 0)::BIGINT
               FROM health_internships__hospital h2
               JOIN health_internships__hospital_department d2 ON d2.hospital_id = h2.id
              WHERE h2.region = h.region) AS regional_quota_total,
            q.max_quota AS regional_quota_cap
       FROM health_internships__hospital h
       JOIN health_internships__hospital_department d ON d.hospital_id = h.id
       LEFT JOIN health_internships__drs_region_quotas q ON q.region = h.region
      WHERE h.id = $1 AND d.id = $2`,
    [hospitalId, departmentId],
  );
  const missing: string[] = [];
  const row = rows[0];
  if (
    !row ||
    row.department_hospital_id !== hospitalId ||
    !row.has_convention_document
  ) {
    missing.push('Convention Hospitalière manquante');
  }
  if (!row || !row.is_chef_approved || !row.has_authorization_document) {
    missing.push('Accord Chef de Service en attente');
  }
  if (!row || Number(row.current_enrolled) >= Number(row.max_quota)) {
    missing.push('Quota du service atteint');
  }
  const configured = ctx.configuration.regionalQuotas;
  const legacyRegionalQuota = row && configured && typeof configured === 'object' && !Array.isArray(configured)
    ? Object.entries(configured).find(([region]) => region === row.region)?.[1]
    : undefined;
  const regionalQuota = row?.regional_quota_cap ?? legacyRegionalQuota;
  if (typeof regionalQuota !== 'number' || !Number.isSafeInteger(regionalQuota) || regionalQuota < 0) {
    missing.push('Quota DRS régional non configuré');
  } else if (Number(row?.regional_quota_total ?? 0) > regionalQuota) {
    missing.push('Quota DRS régional dépassé');
  }

  const clearanceRows = studentId
    ? await ctx.db.query<StudentClearanceRow>(
        `SELECT c.is_verified, c.has_rc_insurance, c.rc_doc_url, c.rc_expires_at,
                c.has_vaccination_clearance, c.medical_fitness_doc_url,
                EXISTS (SELECT 1 FROM health_internships__clearance_document f
                         WHERE f.student_id = c.student_id AND f.kind = 'rc_insurance') AS has_rc_file,
                EXISTS (SELECT 1 FROM health_internships__clearance_document f
                         WHERE f.student_id = c.student_id AND f.kind = 'medical_fitness') AS has_medical_file
           FROM health_internships__student_clearance c
          WHERE c.student_id = $1`,
        [studentId],
      )
    : [];
  missing.push(...missingStudentClearances(clearanceRows[0], now));
  return { isEligible: missing.length === 0, missingClearances: missing };
}

export { checkDepartmentAvailability as checkApplicationEligibility };
