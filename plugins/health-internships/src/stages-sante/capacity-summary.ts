import { PluginRegistration } from '@eduscola/contracts';
import { RegionCap, SeatDepartment, summarizeSeats } from './capacity';

/**
 * Dashboard figures. Department rows are few (a school has tens of services);
 * placement totals are counted in SQL and never loaded into the process.
 * The academic year is intentionally not a filter: placements have no year column.
 */
export function registerCapacity(reg: PluginRegistration): void {
  reg.onRequest('capacity.summary', 1, async (_payload, ctx) => {
    const departments = await ctx.db.query<{
      region: string;
      has_convention: boolean;
      chef_approved: boolean;
      has_authorization: boolean;
      max_quota: number;
      current_enrolled: number;
    }>(
      `SELECT h.region,
              (h.convention_doc_data IS NOT NULL) AS has_convention,
              d.is_chef_approved AS chef_approved,
              (d.authorization_doc_data IS NOT NULL) AS has_authorization,
              d.max_quota, d.current_enrolled
         FROM health_internships__hospital h
         JOIN health_internships__hospital_department d ON d.hospital_id = h.id`,
    );
    const caps = await ctx.db.query<{ region: string; max_quota: number }>(
      `SELECT region, max_quota FROM health_internships__drs_region_quotas`,
    );
    const counts = await ctx.db.query<{ status: string; n: number }>(
      `SELECT status, COUNT(*)::int AS n
         FROM health_internships__placement
        WHERE status IN ('accepted', 'pending')
        GROUP BY status`,
    );
    const configured = ctx.configuration.regionalQuotas;
    const legacy = configured && typeof configured === 'object' && !Array.isArray(configured) ? configured : {};
    const capRows: RegionCap[] = caps.map((row) => ({ region: row.region, maxQuota: Number(row.max_quota) }));
    for (const [region, maxQuota] of Object.entries(legacy)) {
      if (typeof maxQuota === 'number' && Number.isSafeInteger(maxQuota) && maxQuota >= 0 && !capRows.some((row) => row.region === region)) {
        capRows.push({ region, maxQuota });
      }
    }
    const seats: SeatDepartment[] = departments.map((row) => ({
      region: row.region,
      hasConvention: row.has_convention,
      chefApproved: row.chef_approved,
      hasAuthorization: row.has_authorization,
      maxQuota: Number(row.max_quota),
      currentEnrolled: Number(row.current_enrolled),
    }));
    const accepted = counts.find((row) => row.status === 'accepted')?.n ?? 0;
    const pending = counts.find((row) => row.status === 'pending')?.n ?? 0;
    return { summary: summarizeSeats(seats, capRows, { accepted: Number(accepted), pending: Number(pending) }) };
  });
}
