import { Client } from 'pg';
import { randomUUID, randomBytes } from 'crypto';
import * as argon2 from 'argon2';
import { test, expect } from '../fixtures/auth';
import { DATABASE_URL, TENANT, PASSWORD } from '../utils/env';

/**
 * Email verification (/verify?token=...), a real browser journey.
 *
 * The seeded fixture users are all created already-verified (or via
 * registration with enforcement off), so there is no naturally-occurring
 * pending token to redeem. This spec creates its own disposable, deliberately
 * UNVERIFIED user directly in the DB (same direct-write pattern
 * utils/seed.ts already uses) so it can mint and redeem a REAL token end to
 * end, rather than only testing the invalid/expired copy.
 */
const CONTROL = process.env.CONTROL_PLANE_SCHEMA ?? 'control_plane';
const UNVERIFIED_EMAIL = 'unverified.e2e@e2e.com';

async function withDb<T>(fn: (c: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: DATABASE_URL });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

test.describe('email verification', () => {
  test.afterEach(async () => {
    await withDb((c) => c.query(`DELETE FROM ${CONTROL}.users WHERE email = $1`, [UNVERIFIED_EMAIL]));
  });

  test('a valid token verifies the account and offers sign-in', async ({ page }) => {
    const userId = randomUUID();
    const hash = await argon2.hash(PASSWORD);
    const token = randomBytes(32).toString('hex');
    await withDb((c) =>
      c.query(
        `INSERT INTO ${CONTROL}.users
           (id, email, password_hash, tenant_id, email_verified, verification_token, verification_token_expires_at)
         VALUES ($1, $2, $3, $4, false, $5, now() + interval '24 hours')`,
        [userId, UNVERIFIED_EMAIL, hash, TENANT, token],
      ),
    );

    await page.goto(`/verify?token=${token}`);
    // The heading AND the confirmation paragraph both start with this same
    // phrase, making an unanchored match ambiguous — the heading role pins it
    // to one element.
    await expect(page.getByRole('heading', { name: 'Email vérifié !' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Se connecter' })).toBeVisible();

    const row = await withDb((c) =>
      c.query<{ email_verified: boolean }>(`SELECT email_verified FROM ${CONTROL}.users WHERE id = $1`, [userId]),
    );
    expect(row.rows[0]?.email_verified, 'the token redemption actually flipped email_verified').toBe(true);
  });

  test('an invalid token shows the invalid-link state with a resend form', async ({ page }) => {
    await page.goto('/verify?token=not-a-real-token-at-all');
    await expect(page.getByText('Lien invalide')).toBeVisible();
    // The page is French by default, placeholder included (validated catalogue).
    await expect(page.getByPlaceholder('vous@ecole.edu')).toBeVisible();
  });

  test('a tokenless visit (from the sign-up notice) goes straight to the resend form', async ({ page }) => {
    await page.goto(`/verify?email=${encodeURIComponent(UNVERIFIED_EMAIL)}`);
    await expect(page.getByRole('heading', { name: 'Renvoyer le lien' })).toBeVisible();
    await expect(page.getByPlaceholder('vous@ecole.edu')).toHaveValue(UNVERIFIED_EMAIL);
  });
});
