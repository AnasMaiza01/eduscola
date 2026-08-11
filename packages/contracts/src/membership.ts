import { z } from 'zod';
import { TENANT_CODE_RE } from './registration';

/**
 * School memberships (0036) — one account, several schools.
 *
 * Identity in this platform is global (users.email is UNIQUE) because SSO,
 * Microsoft Teams provisioning, password reset and email verification all key
 * off ONE account per person. What used to be singular alongside it was
 * MEMBERSHIP: users.tenant_id bound an account to exactly one school, so the
 * same human could neither own a second school nor be enrolled in one — tenant
 * provisioning refused their email outright.
 *
 * `user_tenants` makes membership a set while leaving identity single. Two
 * consequences shape everything here:
 *
 *  - A ROLE IS PER SCHOOL. The same person can be Admin of one and Teacher at
 *    another, so every membership carries its own role from that school's own
 *    roles table. Never reuse a role id across schools.
 *  - A JWT NAMES ONE SCHOOL. Sessions are single-tenant by design (the
 *    subdomain guard binds a token to its host), so "switching school" mints a
 *    new token rather than widening the current one.
 */

const TENANT_CODE = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(63)
  .regex(TENANT_CODE_RE, 'code must be lowercase letters, digits or underscores, starting with a letter');

/**
 * `POST /auth/switch-school` — re-scope the current session to another school
 * the caller belongs to. Membership and the destination's suspension state are
 * re-checked server-side; this schema only validates the shape of the code.
 */
export const SwitchSchoolSchema = z.object({ tenantCode: TENANT_CODE });
export type SwitchSchoolDto = z.infer<typeof SwitchSchoolSchema>;

/**
 * `POST /users/members` — an Admin enrols an EXISTING account (by email) in
 * their own school with one of their own roles.
 *
 * This is deliberately not "create a user": no password, no name, nothing about
 * the person is touched. Their credentials, profile and other schools stay
 * exactly as they are — the only thing that changes is that they now also
 * belong here. `roleId` is required because an account enrolled with no role
 * can sign in and see nothing, which reads as a broken invitation.
 */
export const AttachMemberSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  roleId: z.string().min(1),
});
export type AttachMemberDto = z.infer<typeof AttachMemberSchema>;

/** One school an account belongs to, as returned by `GET /auth/memberships`. */
export interface MembershipResponse {
  tenantId: string;
  name: string;
  /** Role held IN THAT SCHOOL (null when none was assigned). */
  role: string | null;
  /** users.tenant_id — the school an apex sign-in lands on. */
  isHome: boolean;
  /** False when the school is suspended or soft-deleted: a switch would be refused. */
  available: boolean;
}
