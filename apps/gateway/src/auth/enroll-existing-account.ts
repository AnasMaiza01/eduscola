import type { CoreClient } from '../core-client.service';

export type PortalRole = 'Student' | 'Teacher' | 'Parent' | 'Company supervisor';

/**
 * A person whose email already has an account at ANOTHER school is not an error when a school adds them: one
 * account may belong to several schools (user_tenants, 0036), each with its own role. This enrols the account
 * here — and deliberately does nothing else:
 *
 *  - NEVER the password. It is one global credential, so letting this school's Admin set it would hand them a
 *    working login for the home school (CLAUDE.md: password-setting stays HOME-school-only). The person signs in
 *    here with the password they already have.
 *  - Never re-roles an account that is already a member here: the role they hold in this school stays as it is.
 *
 * Returns whether a membership was created (false = already a member).
 */
export async function enrolExistingAccount(
  core: CoreClient,
  userId: string,
  tenantId: string,
  roleName: PortalRole,
): Promise<boolean> {
  const memberships = await core.listMemberships(userId);
  if (memberships.some((m) => m.tenant_id === tenantId)) return false;
  // Roles are per school and a school may not have the portal role yet (assignRoleByName silently no-ops without it).
  let role = await core.getRoleByName(tenantId, roleName);
  if (!role) {
    await core.createRole(tenantId, roleName, `${roleName} portal access`);
    role = await core.getRoleByName(tenantId, roleName);
  }
  await core.addMembership(userId, tenantId, role?.id ?? null);
  return true;
}

/** "You were added to <school>" — carries NO credentials: the recipient signs in with the password they already have. */
export async function sendEnrolledEmail(core: CoreClient, email: string, tenantId: string, name: string): Promise<boolean> {
  const tenant = await core.getTenant(tenantId).catch(() => null);
  const school = tenant?.name ?? 'a school';
  const appUrl = process.env.PUBLIC_APP_URL ?? 'http://localhost:5180';
  const subject = `You have been added to ${school}`;
  const text =
    `Hello${name ? ` ${name}` : ''},\n\n` +
    `${school} has added you to its platform. You already have an account, so nothing new was created and ` +
    `your password is unchanged: sign in at ${appUrl} with your existing email and password.`;
  return core.sendMail({ to: email, subject, text, schoolCode: tenantId, lang: 'en' });
}
