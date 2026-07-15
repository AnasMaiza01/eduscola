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

/**
 * Password management.
 *
 * `ChangePasswordSchema` — a logged-in user rotates their OWN password and must
 * prove they know the current one.
 * `AdminResetPasswordSchema` — an Admin sets a new password for another user in
 * THEIR OWN tenant (used to unlock accounts, e.g. migrated users with no known
 * password). Same 6-char minimum as registration.
 */
export const ChangePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(6),
});
export type ChangePasswordDto = z.infer<typeof ChangePasswordSchema>;

export const AdminResetPasswordSchema = z.object({
  email: z.string().email(),
  newPassword: z.string().min(6),
});
export type AdminResetPasswordDto = z.infer<typeof AdminResetPasswordSchema>;

/**
 * Email verification (opt-in via EMAIL_VERIFICATION_ENFORCED).
 *
 * `VerifyEmailSchema` — activate an account with the token sent by email.
 * `ResendVerificationSchema` — request a fresh verification link for an address.
 * Both endpoints are public (no auth): a user cannot log in before verifying, so
 * they need to reach these without a session. Neither leaks whether the address
 * exists (resend always answers 200) to avoid account enumeration.
 */
export const VerifyEmailSchema = z.object({
  token: z.string().min(1),
});
export type VerifyEmailDto = z.infer<typeof VerifyEmailSchema>;

export const ResendVerificationSchema = z.object({
  email: z.string().email(),
});
export type ResendVerificationDto = z.infer<typeof ResendVerificationSchema>;

/** Outcome of a verify attempt, distinguishing the three UI states. */
export type VerifyEmailResult = 'verified' | 'expired' | 'invalid';

/**
 * MFA (Phase 2). A 6-digit TOTP code, an optional client device id (for
 * trusted-device tracking), and the short-lived `mfaToken` challenge issued
 * between password success and OTP entry.
 */
const OTP = z.string().trim().regex(/^\d{6}$/, 'enter the 6-digit code');

export const MfaVerifySchema = z.object({ otp: OTP });
export type MfaVerifyDto = z.infer<typeof MfaVerifySchema>;

export const MfaDisableSchema = z.object({ otp: OTP });
export type MfaDisableDto = z.infer<typeof MfaDisableSchema>;

export const MfaLoginSchema = z.object({
  mfaToken: z.string().min(1),
  otp: OTP,
  deviceId: z.string().max(200).optional(),
});
export type MfaLoginDto = z.infer<typeof MfaLoginSchema>;

export const MfaRecoverySchema = z.object({
  mfaToken: z.string().min(1),
  code: z.string().trim().min(1),
  deviceId: z.string().max(200).optional(),
});
export type MfaRecoveryDto = z.infer<typeof MfaRecoverySchema>;
