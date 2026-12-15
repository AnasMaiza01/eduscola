import { v4 as uuid } from 'uuid';
import type { CoreClient, UserRecord } from '../core-client.service';

/**
 * One account per school (feedback iteam-sante #57, owner's decision 2026-12-14).
 *
 * The same e-mail may have an account in every school, each with its own password,
 * name and suspension. So an e-mail alone names nobody: look an account up in ONE
 * school (`core.getAccount`), and never tell a school that the address exists in
 * another. `core.listAccountsByEmail` is only for a request that names no school
 * (the main site), and its result is never shown.
 */

/**
 * The account these credentials open. With a school, only that school's account is
 * tried: the password of another school's account opens nothing here. Without one
 * (main site), the first account whose own password matches.
 */
export async function accountForCredentials(
  core: Pick<CoreClient, 'getAccount' | 'listAccountsByEmail'>,
  verify: (hash: string, plain: string) => Promise<boolean>,
  email: string,
  password: string,
  school: string | null,
): Promise<UserRecord | null> {
  const candidates = school ? [await core.getAccount(email, school)] : await core.listAccountsByEmail(email);
  for (const account of candidates) {
    if (account && (await verify(account.password_hash, password))) return account;
  }
  return null;
}

export type PortalRole = 'Student' | 'Teacher' | 'Parent';

/**
 * Give someone a password IN THIS SCHOOL, creating their account here if they have
 * none. `role` applies only to a new account: an existing one is never re-roled, so
 * this cannot make anyone an Admin.
 */
export async function setSchoolPassword(
  core: CoreClient,
  input: { tenantId: string; email: string; passwordHash: string; role: PortalRole; fullName?: string | null },
): Promise<{ userId: string; created: boolean }> {
  const { tenantId, email, passwordHash, role } = input;
  const existing = await core.getAccount(email, tenantId);
  if (existing) {
    await core.updateUserPassword(existing.id, passwordHash);
    return { userId: existing.id, created: false };
  }
  const id = uuid();
  await core.insertUser(id, email, passwordHash, tenantId, input.fullName || null);
  // A school may not have the portal role yet, and assignRoleByName does nothing without it.
  if (!(await core.getRoleByName(tenantId, role))) await core.createRole(tenantId, role, `${role} portal access`);
  await core.assignRoleByName(tenantId, id, role);
  return { userId: id, created: true };
}
