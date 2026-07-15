import { z } from 'zod';

/**
 * Role (RBAC) contracts — control-plane, tenant-scoped roles.
 *
 * Roles live in the control plane (NOT a per-tenant schema) because users are
 * global rows bound to a tenant. Every tenant is seeded with four `is_default`
 * system roles (Admin / Manager / Teacher / Student) that may be renamed but
 * never deleted. A user carries at most one role; the role NAME is stamped into
 * the JWT so the frontend can gate routes and the gateway can enforce access.
 */

/** The four system roles seeded per tenant. `is_default = true`; cannot be deleted. */
export const DEFAULT_ROLE_NAMES = ['Admin', 'Manager', 'Teacher', 'Student'] as const;

export const CreateRoleSchema = z.object({
  name: z.string().min(1),
  description: z.string().min(1).optional(),
});
export type CreateRoleDto = z.infer<typeof CreateRoleSchema>;

/**
 * Partial update — at least one field. `description` may be nulled to clear it.
 * `permissions` = the feature keys this role may access; `null` means
 * unrestricted (access to every feature the tenant's tier unlocks), which is the
 * default. An empty array grants nothing. The Admin role is always unrestricted
 * regardless of what is stored (it can never lock itself out).
 */
export const UpdateRoleSchema = z
  .object({
    name: z.string().min(1).optional(),
    description: z.string().min(1).nullable().optional(),
    permissions: z.array(z.string().min(1)).nullable().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: 'at least one field is required',
  });
export type UpdateRoleDto = z.infer<typeof UpdateRoleSchema>;

/** Assign (or clear, with roleId = null) a user's role. */
export const AssignRoleSchema = z.object({
  userId: z.string().min(1),
  roleId: z.string().min(1).nullable(),
});
export type AssignRoleDto = z.infer<typeof AssignRoleSchema>;

/** A role as returned over the bus, with userCount resolved server-side. */
export interface RoleResponse {
  id: string;
  tenantId: string;
  name: string;
  description: string | null;
  isDefault: boolean;
  /** Feature keys this role may access; null = unrestricted (all tier features). */
  permissions: string[] | null;
  userCount: number;
  createdAt: string;
  updatedAt: string;
}
