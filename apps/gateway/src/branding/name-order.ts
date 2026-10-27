import { StudentNameOrder } from '@eduscola/contracts';
import { CoreClient } from '../core-client.service';

/**
 * The school's Admin-set name order (Settings → tenants.student_name_order), for the people lists the plugins
 * sort in SQL. Best-effort: an unreadable tenant falls back to the default, surname first.
 */
export async function tenantNameOrder(core: CoreClient, tenantId: string): Promise<StudentNameOrder> {
  const tenant = await core.getTenant(tenantId).catch(() => null);
  return (tenant as { student_name_order?: string } | null)?.student_name_order === 'first' ? 'first' : 'last';
}
