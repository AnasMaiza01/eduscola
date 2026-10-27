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

/**
 * Public tenant SLUG — the hostname-safe form of a tenant code, used as the
 * subdomain label in `{slug}.{PUBLIC_DOMAIN}` (e.g. iteam-university.eduscola.net).
 * Tenant codes allow underscores, which are not valid in DNS hostnames and which
 * public CAs refuse to put in certificates — so the PUBLIC hostname uses hyphens.
 *
 * The mapping is a BIJECTION: TENANT_CODE_RE forbids hyphens in codes, so
 * replacing `_` with `-` can never make two codes collide, and a slug decodes to
 * exactly one code. That is why the slug is DERIVED, never stored — a second
 * persisted identifier would duplicate data that can drift. Everything internal
 * (JWT tenantId, X-Tenant-Code, schema names, the subdomain guard) stays in
 * code-space; ONLY hostname composition/parsing crosses through these helpers.
 */
export const TENANT_SLUG_RE = /^[a-z][a-z0-9-]*$/;

/** Internal tenant code → hostname-safe public slug (iteam_university → iteam-university). */
export function tenantSlugFromCode(code: string): string {
  return code.replace(/_/g, '-');
}

/** Public hostname label → internal tenant code (iteam-university → iteam_university). */
export function tenantCodeFromSlug(slug: string): string {
  return slug.replace(/-/g, '_');
}

/**
 * What a PERSON types or sees when naming a school is the hyphen form ("iteam-university") — the same
 * string as the hostname label. Underscores are still accepted on input and converted, so older links, bookmarks
 * and scripts keep working; the internal code (JWT, schema `t_<code>`, every comparison) stays underscore.
 */
export function normaliseTenantCode(input: string): string {
  return tenantCodeFromSlug(input.trim().toLowerCase());
}

/** A school code as typed (hyphen or underscore form) → validated internal code. */
export const tenantCodeInput = (min: number, max: number) =>
  z
    .string()
    .transform(normaliseTenantCode)
    .pipe(
      z
        .string()
        .min(min)
        .max(max)
        .regex(TENANT_CODE_RE, 'code must be lowercase letters, digits or hyphens, starting with a letter')
        // The slug is a DNS label: a trailing hyphen (an internal trailing underscore) is not a valid hostname.
        .refine((c) => !c.endsWith('_'), 'code must not end with a hyphen'),
    );

/** Organization types offered by the registration wizard (Step 2). */
export const ORG_TYPES = [
  'university',
  'faculty',
  'school',
  'training_center',
  'institute',
  'college',
  'language_school',
  'online_academy',
  'research_center',
  'other',
] as const;
export type OrgType = (typeof ORG_TYPES)[number];

/** Languages selectable at signup. Stored as the tenant's default locale. */
// Signup offers English + French only (the app UI itself is en/fr). The DB
// CHECK still tolerates a legacy 'ar' value, but it can no longer be selected.
export const REGISTRATION_LANGUAGES = ['en', 'fr'] as const;
export type RegistrationLanguage = (typeof REGISTRATION_LANGUAGES)[number];

/**
 * ISO 3166-1 alpha-2 country codes. Kept as a packed string (one source line
 * rather than 249) — `apps/web` mirrors this list verbatim because the web app
 * does not import this package; see the note on MANAGEABLE_FEATURES in api.ts.
 */
export const ISO_COUNTRY_CODES: readonly string[] = (
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ ' +
  'CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO ' +
  'FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE ' +
  'JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO ' +
  'MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW ' +
  'PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM ' +
  'TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'
).split(' ');

/**
 * A consent checkbox. Optional so the pre-wizard payload
 * ({email, password, tenantName, tenantCode}) still registers — the existing
 * flow must keep working — but `z.literal(true)` means that when the field IS
 * sent it cannot be `false`: you may omit consent, you may not record a refusal
 * as an acceptance. The wizard always sends both and blocks submit without them.
 */
const Consent = z.literal(true).optional();

export const RegisterSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  tenantName: z.string().min(1),
  tenantCode: tenantCodeInput(2, 40),
  userFullName: z.string().min(1).optional(),
  timezone: z.string().min(1).default('UTC'),

  // --- Enhanced registration (all optional: additive, never breaking) ---
  // No role field, by design: registering creates an organization, and its
  // creator is necessarily its Admin. There is nothing to choose.
  phone: z.string().trim().min(3).max(40).optional(),
  orgType: z.enum(ORG_TYPES).optional(),
  country: z
    .string()
    .trim()
    .toUpperCase()
    .refine((c) => ISO_COUNTRY_CODES.includes(c), 'country must be an ISO 3166-1 alpha-2 code')
    .optional(),
  language: z.enum(REGISTRATION_LANGUAGES).optional(),
  contactPerson: z.string().trim().min(1).max(200).optional(),
  acceptTerms: Consent,
  acceptPrivacy: Consent,
});
export type RegisterDto = z.infer<typeof RegisterSchema>;

/**
 * An ALREADY SIGNED-IN account standing up another school (POST /auth/schools).
 *
 * Same organisation fields as registration, minus everything about the person:
 * no email, no password, no name, no consent. The session already proves who
 * this is, and their account details belong to them rather than to this school
 * — re-collecting them would only create a way to overwrite them.
 *
 * Deliberately no `role` either, for the same reason RegisterSchema has none:
 * creating an organisation makes you its Admin. There is nothing to choose.
 */
export const CreateSchoolSchema = RegisterSchema.pick({
  tenantName: true,
  tenantCode: true,
  timezone: true,
  orgType: true,
  country: true,
  language: true,
});
export type CreateSchoolDto = z.infer<typeof CreateSchoolSchema>;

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
 * password). Same 8-char minimum as registration.
 */
export const ChangePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8),
});
export type ChangePasswordDto = z.infer<typeof ChangePasswordSchema>;

export const AdminResetPasswordSchema = z.object({
  email: z.string().email(),
  newPassword: z.string().min(8),
});
export type AdminResetPasswordDto = z.infer<typeof AdminResetPasswordSchema>;

/**
 * `AdminSetPasswordSchema` — an Admin gives a student/teacher/parent a password,
 * whether or not they already have a login. Superset of AdminResetPasswordSchema:
 * when no account exists for `email` in the caller's tenant, one is CREATED with
 * `role` (records imported in bulk often have no account yet). `role` is only
 * consulted on creation — it never re-roles an existing user, so this endpoint
 * can't be used to escalate someone to Admin.
 */
export const ADMIN_SETTABLE_ROLES = ['Student', 'Teacher', 'Parent'] as const;
export type AdminSettableRole = (typeof ADMIN_SETTABLE_ROLES)[number];

export const AdminSetPasswordSchema = z.object({
  email: z.string().email(),
  newPassword: z.string().min(8),
  role: z.enum(ADMIN_SETTABLE_ROLES),
  fullName: z.string().trim().min(1).max(200).optional(),
});
export type AdminSetPasswordDto = z.infer<typeof AdminSetPasswordSchema>;

/**
 * `CreateUserSchema` — an Admin creates a brand-new account in their OWN tenant
 * with ANY role, including Admin (this is the deliberate admin-creates-admin
 * path, distinct from AdminSetPasswordSchema which forbids Admin). Guarded
 * Admin-only + same-tenant in the controller; the role is chosen by id from the
 * tenant's own roles. When the new account is an Admin and admin activation is
 * enforced, it is created unverified and gets an activation email.
 */
export const CreateUserSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  roleId: z.string().min(1),
  fullName: z.string().trim().min(1).max(200).optional(),
});
export type CreateUserDto = z.infer<typeof CreateUserSchema>;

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
 * Self-service password reset (cahier des charges §8 «Mot de passe oublié»).
 * Both endpoints are public — someone who cannot sign in obviously cannot
 * authenticate to ask for help.
 *
 * The request carries the EMAIL AND NOTHING ELSE — in particular no hint about
 * which host the reset link should point at. That is deliberate: composing a
 * password-reset link from anything the caller supplied (an Origin header, a
 * Host, a "tenant" field) is the classic reset-poisoning hole — the attacker
 * asks for the victim's reset, names their own domain, and the victim's valid
 * token is delivered to them. The link is derived server-side from the account's
 * own tenant. See AuthController.resetLinkBase.
 */
export const ForgotPasswordSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
});
export type ForgotPasswordDto = z.infer<typeof ForgotPasswordSchema>;

export const ResetPasswordSchema = z.object({
  /** 32 random bytes, hex — 64 chars. Length-bounded so a huge body is cheap to reject. */
  token: z.string().min(16).max(256),
  newPassword: z.string().min(8),
});
export type ResetPasswordDto = z.infer<typeof ResetPasswordSchema>;

/** Outcome of a reset attempt. 'expired' is distinguished so the UI can offer a new link. */
export type ResetPasswordResult = 'ok' | 'expired' | 'invalid';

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
