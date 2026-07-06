import { z } from 'zod';

/**
 * Self-service registration — creating an organization (tenant) AND its first
 * Admin user in one call. Replaces the old "register into an existing tenant"
 * flow: no tenantId is supplied; the caller names a NEW organization instead.
 *
 * `tenantCode` doubles as the tenant id and the Postgres schema slug (t_<code>),
 * so it must be a schema-safe identifier: lowercase, start with a letter, then
 * letters/digits/underscores — matching Database.schemaFor's rule.
 */
export const TENANT_CODE_RE = /^[a-z][a-z0-9_]*$/;

export const RegisterSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  tenantName: z.string().min(1),
  tenantCode: z
    .string()
    .min(2)
    .max(40)
    .regex(TENANT_CODE_RE, 'code must be lowercase letters, digits or underscores, starting with a letter'),
  userFullName: z.string().min(1).optional(),
  timezone: z.string().min(1).default('UTC'),
});
export type RegisterDto = z.infer<typeof RegisterSchema>;

/** What the core returns after provisioning a new organization + admin. */
export interface CreateTenantResult {
  tenantId: string;
  userId: string;
  role: string;
}
