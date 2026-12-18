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

/**
 * Evaluates the convention-document, departmental and capacity gates.
 *
 * The student's dossier sanitaire is NOT a gate any more (feedback #38, owner's
 * decision 2026-11-26): the school does not collect it, so requiring a verified
 * one would block every application. Its tables and routes stay, unused by the UI.
 * `_studentId` and `_now` stay in the signature for the callers (and the student gate, should it return).
 */
export async function checkDepartmentAvailability(
  ctx: { db: Pick<TenantQuery, 'query'>; configuration: PluginExecutionContext['configuration'] },
  _studentId: string,
  hospitalId: string,
  departmentId: string,
  _now: Date = new Date(),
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
  const row = rows[0];
  const configured = ctx.configuration.regionalQuotas;
  const legacyRegionalQuota = row && configured && typeof configured === 'object' && !Array.isArray(configured)
    ? Object.entries(configured).find(([region]) => region === row.region)?.[1]
    : undefined;
  const gate = row
    ? { ...row, regional_quota_cap: row.regional_quota_cap ?? (typeof legacyRegionalQuota === 'number' ? legacyRegionalQuota : null) }
    : undefined;
  const missing = checkDepartmentAvailabilityFromRow(gate, hospitalId);
  return { isEligible: missing.length === 0, missingClearances: missing };
}

interface ListedGateRow {
  id: string;
  hospital_id: string;
  region: string;
  has_convention_document: boolean;
  is_chef_approved: boolean;
  has_authorization_document: boolean;
  current_enrolled: number;
  max_quota: number;
  regional_quota_total: number | string;
  regional_quota_cap: number | null;
}

/**
 * Same gates as `checkDepartmentAvailability`, one query for the whole catalogue.
 * The student listing used to run the single-department query once per service.
 */
export async function clearancesByDepartment(
  ctx: { db: Pick<TenantQuery, 'query'>; configuration: PluginExecutionContext['configuration'] },
): Promise<Map<string, string[]>> {
  const rows = await ctx.db.query<ListedGateRow>(
    `SELECT d.id, d.hospital_id, h.region,
            (h.convention_doc_data IS NOT NULL) AS has_convention_document,
            d.is_chef_approved,
            (d.authorization_doc_data IS NOT NULL) AS has_authorization_document,
            d.current_enrolled, d.max_quota,
            SUM(d.max_quota) OVER (PARTITION BY h.region) AS regional_quota_total,
            q.max_quota AS regional_quota_cap
       FROM health_internships__hospital h
       JOIN health_internships__hospital_department d ON d.hospital_id = h.id
       LEFT JOIN health_internships__drs_region_quotas q ON q.region = h.region`,
  );
  const configured = ctx.configuration.regionalQuotas;
  const legacy: Record<string, unknown> = configured && typeof configured === 'object' && !Array.isArray(configured)
    ? configured as Record<string, unknown>
    : {};
  const result = new Map<string, string[]>();
  for (const row of rows) {
    const legacyCap = legacy[row.region];
    const missing = checkDepartmentAvailabilityFromRow({
      region: row.region,
      has_convention_document: row.has_convention_document,
      department_hospital_id: row.hospital_id,
      is_chef_approved: row.is_chef_approved,
      has_authorization_document: row.has_authorization_document,
      current_enrolled: row.current_enrolled,
      max_quota: row.max_quota,
      regional_quota_total: row.regional_quota_total,
      regional_quota_cap: row.regional_quota_cap ?? (typeof legacyCap === 'number' ? legacyCap : null),
    }, row.hospital_id);
    result.set(String(row.id), missing);
  }
  return result;
}

function checkDepartmentAvailabilityFromRow(row: DepartmentGateRow | undefined, hospitalId: string): string[] {
  const missing: string[] = [];
  if (!row || row.department_hospital_id !== hospitalId || !row.has_convention_document) {
    missing.push('Convention Hospitalière manquante');
  }
  if (!row || !row.is_chef_approved || !row.has_authorization_document) {
    missing.push('Accord Chef de Service en attente');
  }
  if (!row || Number(row.current_enrolled) >= Number(row.max_quota)) {
    missing.push('Quota du service atteint');
  }
  const regionalQuota = row?.regional_quota_cap;
  if (typeof regionalQuota !== 'number' || !Number.isSafeInteger(regionalQuota) || regionalQuota < 0) {
    missing.push('Quota DRS régional non configuré');
  } else if (Number(row?.regional_quota_total ?? 0) > regionalQuota) {
    missing.push('Quota DRS régional dépassé');
  }
  return missing;
}

export { checkDepartmentAvailability as checkApplicationEligibility };
