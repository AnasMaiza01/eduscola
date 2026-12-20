import { z } from 'zod';
import { BILLING_INTERVALS, type BillingInterval } from './billing';
import { ISO_COUNTRY_CODES, ORG_TYPES, REGISTRATION_LANGUAGES, TENANT_CODE_RE, tenantCodeInput, tenantSlugFromCode } from './registration';
import { SUBSCRIPTION_TIERS, type SubscriptionTier } from './subscription';

/**
 * Paid self-service registration (control plane, table `registrations`).
 *
 * pending_email → email_verified → checkout_open → paid → provisioning → completed
 *
 * A tenant is created only from a Stripe-verified paid subscription: a signed
 * webhook, or core reading the Checkout Session back from Stripe with the secret
 * key. The browser's return from Checkout is never evidence of payment.
 * `failed` keeps the payment and is retried; `flagged` waits for a person.
 */
export const REGISTRATION_STATUSES = [
  'pending_email',
  'email_verified',
  'checkout_open',
  'paid',
  'provisioning',
  'completed',
  'failed',
  'flagged',
  'expired',
  'canceled',
] as const;
export type RegistrationStatus = (typeof REGISTRATION_STATUSES)[number];

/** Statuses that hold the tenant code. Expired and canceled registrations free it. */
export const REGISTRATION_ACTIVE_STATUSES: readonly RegistrationStatus[] = [
  'pending_email',
  'email_verified',
  'checkout_open',
  'paid',
  'provisioning',
  'failed',
  'flagged',
];

/** Statuses in which the person may still be sent to Checkout. Never after a payment. */
export const REGISTRATION_PAYABLE_STATUSES: readonly RegistrationStatus[] = ['email_verified', 'checkout_open'];

/** Attempts the automatic retry makes before the registration waits for the backoffice. */
export const REGISTRATION_AUTO_ATTEMPTS = 3;

/** An unpaid registration holds its code for this long. */
export const REGISTRATION_UNPAID_TTL_MS = 48 * 60 * 60 * 1000;

/** The emailed confirmation link is valid for this long. */
export const REGISTRATION_EMAIL_TTL_MS = 24 * 60 * 60 * 1000;

const Consent = z.literal(true);

/**
 * Codes that would shadow an infrastructure host ({code}.{PUBLIC_DOMAIN}). The
 * gateway's subdomain resolver ignores the first eight, so a school holding one
 * could never be reached on its own address.
 */
export const RESERVED_TENANT_CODES: readonly string[] = [
  'www', 'api', 'app', 'admin', 'static', 'assets', 'cdn', 'mail',
  'platform', 'control', 'eduscola', 'support', 'billing', 'status', 'help', 'docs', 'blog',
  'dev', 'staging', 'prod', 'test', 'demo', 'smtp', 'ftp', 'register', 'login',
];

export function tenantCodeReserved(code: string): boolean {
  return RESERVED_TENANT_CODES.includes(code);
}

/**
 * The wizard's payload. Amounts are not in it: the server maps tier + interval
 * to a configured Stripe Price id, and Stripe holds the amount.
 */
export const SelfRegistrationSchema = z.object({
  tenantName: z.string().trim().min(2).max(160),
  orgType: z.enum(ORG_TYPES),
  country: z
    .string()
    .trim()
    .toUpperCase()
    .refine((c) => ISO_COUNTRY_CODES.includes(c), 'country must be an ISO 3166-1 alpha-2 code'),
  contactEmail: z.string().trim().toLowerCase().email().max(254),
  phone: z.string().trim().min(3).max(40).optional(),
  language: z.enum(REGISTRATION_LANGUAGES),
  tenantCode: tenantCodeInput(3, 40).refine((c) => !tenantCodeReserved(c), 'this code is reserved'),
  timezone: z.string().trim().min(1).max(64).optional(),
  adminFullName: z.string().trim().min(2).max(200),
  adminEmail: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(8).max(200),
  tier: z.enum(SUBSCRIPTION_TIERS),
  interval: z.enum(BILLING_INTERVALS),
  acceptTerms: Consent,
  acceptPrivacy: Consent,
});
export type SelfRegistrationDto = z.infer<typeof SelfRegistrationSchema>;

/** 32 random bytes, hex. Length-bounded so a huge body is cheap to reject. */
const Secret = z.string().regex(/^[a-f0-9]{64}$/, 'invalid token');

export const RegistrationVerifySchema = z.object({ token: Secret });
export const RegistrationResendSchema = z.object({ email: z.string().trim().toLowerCase().email() });
export const RegistrationCheckoutSchema = z.object({
  tier: z.enum(SUBSCRIPTION_TIERS).optional(),
  interval: z.enum(BILLING_INTERVALS).optional(),
});
export const RegistrationIdSchema = z.string().uuid();
export const RegistrationAccessTokenSchema = Secret;

/** What the person who owns a registration sees. No secret, no password hash, no Stripe id. */
export interface RegistrationView {
  id: string;
  status: RegistrationStatus;
  tenantName: string;
  tenantCode: string;
  adminEmail: string;
  tier: SubscriptionTier;
  interval: BillingInterval;
  emailVerified: boolean;
  /** Only once the school exists and its administrator can sign in. */
  workspaceUrl: string | null;
}

/** A Stripe price as the wizard shows it. Read from Stripe, never from the browser. */
export interface RegistrationPlanPrice {
  tier: SubscriptionTier;
  interval: BillingInterval;
  available: boolean;
  /** Minor units (cents), from the Stripe Price. Null when the price could not be read. */
  amount: number | null;
  currency: string | null;
  maxStudents: number | null;
}

export interface RegistrationPlans {
  /** False when Stripe is not configured on this installation: the wizard does not take payments. */
  open: boolean;
  plans: RegistrationPlanPrice[];
}

/** Backoffice row. No password hash, no token hash. */
export interface RegistrationAdminRow {
  id: string;
  status: RegistrationStatus;
  tenantName: string;
  tenantCode: string;
  adminEmail: string;
  contactEmail: string;
  country: string | null;
  tier: string;
  interval: string;
  paymentStatus: string | null;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  attempts: number;
  lastError: string | null;
  flagReason: string | null;
  tenantId: string | null;
  createdAt: string;
  emailVerifiedAt: string | null;
  paidAt: string | null;
  completedAt: string | null;
}

/**
 * Where a school's members sign in. Server configuration only, never a request
 * header (host-header poisoning would put a working link on another domain).
 */
export function tenantWorkspaceUrl(env: Record<string, string | undefined>, tenantId: string | null): string {
  const domain = env.PUBLIC_DOMAIN?.trim().replace(/^\.+|\.+$/g, '');
  const subdomainsLive = env.TENANT_SUBDOMAINS === 'true';
  if (subdomainsLive && domain && tenantId && TENANT_CODE_RE.test(tenantId)) {
    return `https://${tenantSlugFromCode(tenantId)}.${domain}`;
  }
  const explicit = env.PUBLIC_APP_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, '');
  if (domain) return `https://${domain}`;
  return 'http://localhost:5180';
}

/** The main site, where the wizard lives and Stripe returns. */
export function registrationSiteUrl(env: Record<string, string | undefined>): string {
  const explicit = env.PUBLIC_APP_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, '');
  const domain = env.PUBLIC_DOMAIN?.trim().replace(/^\.+|\.+$/g, '');
  if (domain) return `https://${domain}`;
  return 'http://localhost:5180';
}
