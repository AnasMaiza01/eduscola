import { z } from 'zod';
import { SUBSCRIPTION_TIERS } from './subscription';

/**
 * SUBSCRIPTION CHANGE REQUESTS — how a school asks to move between tiers.
 *
 * Creating a school is self-service (POST /auth/register on the public site,
 * POST /auth/schools from inside the app): nobody needs the platform owner's
 * permission to start using the product, and a new school always begins on
 * `starter`. Changing what that school PAYS FOR is the opposite — it is a
 * commercial decision, so a tenant Admin files a request here and a super admin
 * approves or rejects it from the backoffice. Approval is what actually moves
 * the tier; nothing a tenant can call does.
 *
 * This lives in the CONTROL PLANE (`subscription_requests`), like tenants,
 * users and leads — it is a conversation between one school and the platform,
 * not that school's business data, so it has no place in `t_<tenant>`.
 *
 * A downgrade is a request too. It reads as something a school should simply be
 * allowed to do, but dropping a tier resets the usage caps (TIER_LIMITS), and a
 * tenant already over the lower tier's limits would land in a state its own data
 * violates. Letting a human look at it first is the cheap answer.
 */

/**
 * Lifecycle. `pending` is the only status a tenant can create, and the only one
 * that can still be reviewed; the other three are terminal.
 *
 *   pending   — filed, waiting for the platform owner
 *   approved  — accepted; the tier HAS been applied at this point
 *   rejected  — declined, with an optional note the school can read
 *   cancelled — withdrawn by the school before anyone reviewed it
 */
export const SUBSCRIPTION_REQUEST_STATUSES = ['pending', 'approved', 'rejected', 'cancelled'] as const;
export type SubscriptionRequestStatus = (typeof SUBSCRIPTION_REQUEST_STATUSES)[number];

/** Length cap on the free-text fields. Generous for a human, hostile to payloads. */
const MESSAGE_MAX = 2000;

/**
 * What a tenant Admin submits. The CURRENT tier is not accepted from the client
 * — it is read server-side at write time, so the record cannot claim the school
 * was on a tier it never held.
 */
export const CreateSubscriptionRequestSchema = z.object({
  requestedTier: z.enum(SUBSCRIPTION_TIERS),
  /** Why they want it / how many students they expect — context for the owner. */
  message: z.string().trim().max(MESSAGE_MAX).optional(),
});
export type CreateSubscriptionRequestDto = z.infer<typeof CreateSubscriptionRequestSchema>;

/**
 * What a super admin submits. `approve` applies `requestedTier` to the tenant;
 * `reject` leaves the tier untouched. The note is shown to the school either
 * way, so it is the place to say "call us about pricing" rather than leaving a
 * rejection unexplained.
 */
export const ReviewSubscriptionRequestSchema = z.object({
  action: z.enum(['approve', 'reject']),
  note: z.string().trim().max(MESSAGE_MAX).optional(),
});
export type ReviewSubscriptionRequestDto = z.infer<typeof ReviewSubscriptionRequestSchema>;

/** One request, as returned to both the tenant SPA and the backoffice. */
export interface SubscriptionRequestResponse {
  id: string;
  tenantId: string;
  /** Only populated on the backoffice list — the tenant already knows its name. */
  tenantName?: string | null;
  /** The tier the tenant held WHEN THE REQUEST WAS FILED, not necessarily now. */
  currentTier: string;
  requestedTier: string;
  status: SubscriptionRequestStatus;
  message: string | null;
  requestedBy: string | null;
  requestedByEmail: string | null;
  requestedAt: string;
  reviewedBy: string | null;
  reviewedByEmail: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
}
