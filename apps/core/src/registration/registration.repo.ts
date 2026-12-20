import { Injectable } from '@nestjs/common';
import {
  REGISTRATION_ACTIVE_STATUSES,
  REGISTRATION_AUTO_ATTEMPTS,
  type RegistrationStatus,
} from '@eduscola/contracts';
import { Database } from '../database/database.service';

export interface RegistrationRow {
  id: string;
  status: RegistrationStatus;
  tenant_code: string;
  tenant_name: string;
  org_type: string | null;
  country: string | null;
  language: string | null;
  timezone: string | null;
  contact_email: string;
  phone: string | null;
  admin_email: string;
  admin_full_name: string | null;
  admin_user_id: string;
  password_hash: string | null;
  tier: string;
  billing_interval: string;
  price_id: string | null;
  access_token_hash: string;
  email_token_hash: string | null;
  email_token_expires_at: string | null;
  email_verified_at: string | null;
  terms_accepted_at: string | null;
  privacy_accepted_at: string | null;
  stripe_customer_id: string | null;
  stripe_checkout_session_id: string | null;
  stripe_subscription_id: string | null;
  payment_status: string | null;
  paid_at: string | null;
  attempts: number;
  next_attempt_at: string | null;
  provisioning_started_at: string | null;
  last_error: string | null;
  flag_reason: string | null;
  tenant_id: string | null;
  welcome_sent_at: string | null;
  completed_at: string | null;
  created_ip_hash: string | null;
  expires_at: string;
  created_at: string;
  updated_at: string;
}

export type NewRegistration = Pick<
  RegistrationRow,
  | 'id'
  | 'tenant_code'
  | 'tenant_name'
  | 'org_type'
  | 'country'
  | 'language'
  | 'timezone'
  | 'contact_email'
  | 'phone'
  | 'admin_email'
  | 'admin_full_name'
  | 'admin_user_id'
  | 'password_hash'
  | 'tier'
  | 'billing_interval'
  | 'access_token_hash'
  | 'email_token_hash'
  | 'email_token_expires_at'
  | 'terms_accepted_at'
  | 'privacy_accepted_at'
  | 'created_ip_hash'
  | 'expires_at'
>;

/** A provisioning run that has not finished in this time is treated as dead and may be claimed again. */
export const PROVISIONING_LEASE_MS = 10 * 60 * 1000;

/**
 * SQL for `control_plane.registrations`. Every status move is a conditional
 * UPDATE, so two webhook deliveries, a status poll and the retry sweep can race
 * without double-provisioning: only the caller whose UPDATE returns the row acts.
 */
@Injectable()
export class RegistrationRepo {
  constructor(private readonly db: Database) {}

  /** Insert, or 'code_taken' when another live registration holds the code. */
  async insert(row: NewRegistration): Promise<'ok' | 'code_taken'> {
    // A stale unpaid claim on this code is released first. A row open in Checkout
    // keeps its code until Stripe says the session ended: it may still be paid.
    await this.db.controlQuery(
      `UPDATE registrations SET status = 'expired', password_hash = NULL, email_token_hash = NULL, updated_at = now()
        WHERE tenant_code = $1 AND status IN ('pending_email', 'email_verified') AND expires_at < now()`,
      [row.tenant_code],
    );
    try {
      await this.db.controlQuery(
        `INSERT INTO registrations
           (id, status, tenant_code, tenant_name, org_type, country, language, timezone, contact_email, phone,
            admin_email, admin_full_name, admin_user_id, password_hash, tier, billing_interval,
            access_token_hash, email_token_hash, email_token_expires_at, terms_accepted_at, privacy_accepted_at,
            created_ip_hash, expires_at)
         VALUES ($1, 'pending_email', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22)`,
        [
          row.id,
          row.tenant_code,
          row.tenant_name,
          row.org_type,
          row.country,
          row.language,
          row.timezone,
          row.contact_email,
          row.phone,
          row.admin_email,
          row.admin_full_name,
          row.admin_user_id,
          row.password_hash,
          row.tier,
          row.billing_interval,
          row.access_token_hash,
          row.email_token_hash,
          row.email_token_expires_at,
          row.terms_accepted_at,
          row.privacy_accepted_at,
          row.created_ip_hash,
          row.expires_at,
        ],
      );
      return 'ok';
    } catch (err) {
      const e = err as { code?: string; constraint?: string };
      if (e.code === '23505' && e.constraint === 'registrations_active_code_key') return 'code_taken';
      throw err;
    }
  }

  async get(id: string): Promise<RegistrationRow | null> {
    const rows = await this.db.controlQuery<RegistrationRow>(`SELECT * FROM registrations WHERE id = $1`, [id]);
    return rows[0] ?? null;
  }

  async getByAccessHash(hash: string): Promise<RegistrationRow | null> {
    const rows = await this.db.controlQuery<RegistrationRow>(
      `SELECT * FROM registrations WHERE access_token_hash = $1`,
      [hash],
    );
    return rows[0] ?? null;
  }

  async getByCheckoutSession(sessionId: string): Promise<RegistrationRow | null> {
    const rows = await this.db.controlQuery<RegistrationRow>(
      `SELECT * FROM registrations WHERE stripe_checkout_session_id = $1`,
      [sessionId],
    );
    return rows[0] ?? null;
  }

  /** True when a live registration (other than `exceptId`) already holds the code. */
  async codeHeld(code: string): Promise<boolean> {
    const rows = await this.db.controlQuery<{ id: string }>(
      `SELECT id FROM registrations
        WHERE tenant_code = $1 AND status = ANY($2::text[])
          AND NOT (status IN ('pending_email', 'email_verified') AND expires_at < now())
        LIMIT 1`,
      [code, [...REGISTRATION_ACTIVE_STATUSES]],
    );
    return Boolean(rows[0]);
  }

  /** Unpaid registrations of one address, for the per-address cap. */
  async countOpenForEmail(email: string): Promise<number> {
    const rows = await this.db.controlQuery<{ n: string }>(
      `SELECT count(*)::text AS n FROM registrations
        WHERE admin_email = $1 AND status IN ('pending_email', 'email_verified', 'checkout_open') AND expires_at >= now()`,
      [email],
    );
    return Number(rows[0]?.n ?? 0);
  }

  /** Redeem an email token once. Returns the row, or why not. */
  async verifyEmail(tokenHash: string, newAccessHash: string): Promise<RegistrationRow | 'invalid' | 'expired'> {
    const rows = await this.db.controlQuery<RegistrationRow>(
      `UPDATE registrations
          SET email_verified_at = COALESCE(email_verified_at, now()),
              status = CASE WHEN status = 'pending_email' THEN 'email_verified' ELSE status END,
              email_token_hash = NULL,
              email_token_expires_at = NULL,
              access_token_hash = $2,
              updated_at = now()
        WHERE email_token_hash = $1 AND email_token_expires_at >= now()
          AND status NOT IN ('expired', 'canceled')
        RETURNING *`,
      [tokenHash, newAccessHash],
    );
    if (rows[0]) return rows[0];
    const stale = await this.db.controlQuery<{ id: string }>(
      `SELECT id FROM registrations WHERE email_token_hash = $1`,
      [tokenHash],
    );
    return stale[0] ? 'expired' : 'invalid';
  }

  async rotateEmailToken(id: string, tokenHash: string, expiresAt: string): Promise<boolean> {
    const rows = await this.db.controlQuery<{ id: string }>(
      `UPDATE registrations SET email_token_hash = $2, email_token_expires_at = $3, updated_at = now()
        WHERE id = $1 AND status = 'pending_email' RETURNING id`,
      [id, tokenHash, expiresAt],
    );
    return Boolean(rows[0]);
  }

  async listPendingEmailFor(email: string): Promise<RegistrationRow[]> {
    return this.db.controlQuery<RegistrationRow>(
      `SELECT * FROM registrations
        WHERE admin_email = $1 AND status = 'pending_email' AND expires_at >= now()
        ORDER BY created_at DESC LIMIT 3`,
      [email],
    );
  }

  /** One Checkout decision at a time per registration (session-level advisory lock). */
  async withCheckoutLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
    return this.db.withSessionClient(async (client) => {
      await client.query(`SELECT pg_advisory_lock(hashtext('registration-checkout'), hashtext($1))`, [id]);
      try {
        return await fn();
      } finally {
        await client.query(`SELECT pg_advisory_unlock(hashtext('registration-checkout'), hashtext($1))`, [id]);
      }
    });
  }

  async setPlan(id: string, tier: string, interval: string): Promise<void> {
    await this.db.controlQuery(
      `UPDATE registrations SET tier = $2, billing_interval = $3, updated_at = now()
        WHERE id = $1 AND status IN ('email_verified', 'checkout_open')`,
      [id, tier, interval],
    );
  }

  async setCustomer(id: string, customerId: string): Promise<void> {
    await this.db.controlQuery(
      `UPDATE registrations SET stripe_customer_id = $2, updated_at = now() WHERE id = $1 AND stripe_customer_id IS NULL`,
      [id, customerId],
    );
  }

  async openCheckout(id: string, sessionId: string, priceId: string): Promise<boolean> {
    const rows = await this.db.controlQuery<{ id: string }>(
      `UPDATE registrations
          SET stripe_checkout_session_id = $2, price_id = $3, status = 'checkout_open', payment_status = 'open',
              updated_at = now()
        WHERE id = $1 AND status IN ('email_verified', 'checkout_open') RETURNING id`,
      [id, sessionId, priceId],
    );
    return Boolean(rows[0]);
  }

  /** Checkout ended without a payment (expired, or an async payment failed). The person may try again. */
  async checkoutEnded(id: string, sessionId: string, paymentStatus: string): Promise<boolean> {
    const rows = await this.db.controlQuery<{ id: string }>(
      `UPDATE registrations
          SET status = 'email_verified', payment_status = $3, stripe_checkout_session_id = NULL, updated_at = now()
        WHERE id = $1 AND stripe_checkout_session_id = $2 AND status = 'checkout_open' RETURNING id`,
      [id, sessionId, paymentStatus],
    );
    return Boolean(rows[0]);
  }

  async setPaymentStatus(id: string, paymentStatus: string): Promise<void> {
    await this.db.controlQuery(
      `UPDATE registrations SET payment_status = $2, updated_at = now() WHERE id = $1 AND status = 'checkout_open'`,
      [id, paymentStatus],
    );
  }

  /**
   * Record a verified payment. Only the first one wins: a registration that
   * already holds a different subscription returns 'other' so the caller can
   * stop the extra one.
   */
  async markPaid(
    id: string,
    input: { sessionId: string; customerId: string; subscriptionId: string; priceId: string; paymentStatus: string },
  ): Promise<'paid' | 'already' | 'other' | 'not_payable' | 'gone'> {
    const rows = await this.db.controlQuery<{ id: string }>(
      `UPDATE registrations
          SET status = 'paid', paid_at = now(), stripe_checkout_session_id = $2, stripe_customer_id = $3,
              stripe_subscription_id = $4, price_id = $5, payment_status = $6, next_attempt_at = now(),
              updated_at = now()
        WHERE id = $1 AND stripe_subscription_id IS NULL
          AND status IN ('email_verified', 'checkout_open')
        RETURNING id`,
      [id, input.sessionId, input.customerId, input.subscriptionId, input.priceId, input.paymentStatus],
    );
    if (rows[0]) return 'paid';
    const row = await this.get(id);
    if (!row) return 'gone';
    if (!row.stripe_subscription_id) return 'not_payable';
    return row.stripe_subscription_id === input.subscriptionId ? 'already' : 'other';
  }

  async flag(id: string, reason: string): Promise<void> {
    await this.db.controlQuery(
      `UPDATE registrations SET status = 'flagged', flag_reason = $2, updated_at = now()
        WHERE id = $1 AND status <> 'completed'`,
      [id, reason.slice(0, 500)],
    );
  }

  /** Note a security flag without changing the status (the registration itself is fine). */
  async noteFlag(id: string, reason: string): Promise<void> {
    await this.db.controlQuery(
      `UPDATE registrations SET flag_reason = $2, updated_at = now() WHERE id = $1`,
      [id, reason.slice(0, 500)],
    );
  }

  /**
   * Claim a provisioning run. `manual` also takes a failed row past its
   * automatic attempts and a flagged one (a person decided). A run older than
   * the lease is presumed dead.
   */
  async claimProvisioning(id: string, manual: boolean): Promise<RegistrationRow | null> {
    const rows = await this.db.controlQuery<RegistrationRow>(
      `UPDATE registrations
          SET status = 'provisioning', provisioning_started_at = now(), attempts = attempts + 1,
              next_attempt_at = NULL, updated_at = now()
        WHERE id = $1 AND stripe_subscription_id IS NOT NULL AND (
              status = 'paid'
           OR (status = 'failed' AND ($2::boolean OR attempts < $3))
           OR (status = 'flagged' AND $2::boolean)
           OR (status = 'provisioning' AND provisioning_started_at < now() - ($4::int * interval '1 millisecond'))
        )
        RETURNING *`,
      [id, manual, REGISTRATION_AUTO_ATTEMPTS, PROVISIONING_LEASE_MS],
    );
    return rows[0] ?? null;
  }

  async provisioningFailed(id: string, error: string, retryInMs: number | null): Promise<void> {
    await this.db.controlQuery(
      `UPDATE registrations
          SET status = 'failed', last_error = $2,
              next_attempt_at = CASE WHEN $3::int IS NULL THEN NULL ELSE now() + ($3::int * interval '1 millisecond') END,
              updated_at = now()
        WHERE id = $1 AND status = 'provisioning'`,
      [id, error.slice(0, 1000), retryInMs],
    );
  }

  async provisioningFlagged(id: string, reason: string): Promise<void> {
    await this.db.controlQuery(
      `UPDATE registrations SET status = 'flagged', flag_reason = $2, last_error = $2, updated_at = now()
        WHERE id = $1 AND status = 'provisioning'`,
      [id, reason.slice(0, 500)],
    );
  }

  /** Done. The password hash is no longer needed and is erased. */
  async completed(id: string, tenantId: string): Promise<void> {
    await this.db.controlQuery(
      `UPDATE registrations
          SET status = 'completed', tenant_id = $2, completed_at = now(), password_hash = NULL, last_error = NULL,
              updated_at = now()
        WHERE id = $1 AND status = 'provisioning'`,
      [id, tenantId],
    );
  }

  /** Claim the onboarding email once. */
  async claimWelcome(id: string): Promise<boolean> {
    const rows = await this.db.controlQuery<{ id: string }>(
      `UPDATE registrations SET welcome_sent_at = now() WHERE id = $1 AND welcome_sent_at IS NULL RETURNING id`,
      [id],
    );
    return Boolean(rows[0]);
  }

  async releaseWelcome(id: string): Promise<void> {
    await this.db.controlQuery(`UPDATE registrations SET welcome_sent_at = NULL WHERE id = $1`, [id]);
  }

  /** Paid rows waiting for a (re)try: new payments, due automatic retries, dead runs. */
  async listDue(limit = 10): Promise<string[]> {
    const rows = await this.db.controlQuery<{ id: string }>(
      `SELECT id FROM registrations
        WHERE stripe_subscription_id IS NOT NULL AND (
              status = 'paid'
           OR (status = 'failed' AND attempts < $1 AND (next_attempt_at IS NULL OR next_attempt_at <= now()))
           OR (status = 'provisioning' AND provisioning_started_at < now() - ($2::int * interval '1 millisecond'))
        )
        ORDER BY paid_at NULLS LAST LIMIT $3`,
      [REGISTRATION_AUTO_ATTEMPTS, PROVISIONING_LEASE_MS, limit],
    );
    return rows.map((r) => r.id);
  }

  /** Unpaid registrations that are open in Checkout, to read back from Stripe. */
  async listOpenCheckouts(limit = 20): Promise<RegistrationRow[]> {
    return this.db.controlQuery<RegistrationRow>(
      `SELECT * FROM registrations
        WHERE status = 'checkout_open' AND stripe_checkout_session_id IS NOT NULL
          AND updated_at < now() - interval '2 minutes'
        ORDER BY updated_at LIMIT $1`,
      [limit],
    );
  }

  async expireStale(): Promise<number> {
    const rows = await this.db.controlQuery<{ id: string }>(
      `UPDATE registrations
          SET status = 'expired', email_token_hash = NULL, password_hash = NULL, updated_at = now()
        WHERE status IN ('pending_email', 'email_verified') AND expires_at < now()
        RETURNING id`,
      [],
    );
    return rows.length;
  }

  async cancel(id: string): Promise<boolean> {
    const rows = await this.db.controlQuery<{ id: string }>(
      `UPDATE registrations
          SET status = 'canceled', password_hash = NULL, email_token_hash = NULL, updated_at = now()
        WHERE id = $1 AND status IN ('pending_email', 'email_verified', 'checkout_open') AND stripe_subscription_id IS NULL
        RETURNING id`,
      [id],
    );
    return Boolean(rows[0]);
  }

  async list(status: string | null, limit: number): Promise<RegistrationRow[]> {
    return this.db.controlQuery<RegistrationRow>(
      `SELECT * FROM registrations WHERE ($1::text IS NULL OR status = $1) ORDER BY created_at DESC LIMIT $2`,
      [status, limit],
    );
  }

  async counts(): Promise<Record<string, number>> {
    const rows = await this.db.controlQuery<{ status: string; n: string }>(
      `SELECT status, count(*)::text AS n FROM registrations GROUP BY status`,
      [],
    );
    return Object.fromEntries(rows.map((r) => [r.status, Number(r.n)]));
  }

  /** The account a registration created is marked verified: the registration proved the address. */
  async markAdminVerified(userId: string): Promise<void> {
    await this.db.controlQuery(
      `UPDATE users SET email_verified = true, email_verified_at = COALESCE(email_verified_at, now()),
                        verification_token = NULL, verification_token_expires_at = NULL
        WHERE id = $1`,
      [userId],
    );
  }
}
