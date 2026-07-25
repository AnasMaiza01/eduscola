import { test, expect } from '../fixtures/auth';

/**
 * Audit & Errors (/dashboard/audit, Admin-only). AuditInterceptor records
 * every successful mutating (POST/PUT/PATCH/DELETE) request fire-and-forget,
 * keyed by the first URL path segment — so the seed's `POST /rooms` call
 * already left a "rooms"/"create" row before this spec even runs; no need to
 * perform a fresh mutation just to have something to find.
 */
test.describe('audit', () => {
  test('a prior mutation (seeding the room) shows up in the audit trail', async ({ adminPage }) => {
    await adminPage.goto('/dashboard/audit');
    await expect(adminPage.getByRole('heading', { name: 'Audit & Errors', level: 1 })).toBeVisible();

    await adminPage.getByPlaceholder('Filter by entity (e.g. students)').fill('rooms');
    const row = adminPage.locator('tr', { hasText: 'rooms' }).first();
    await expect(row).toBeVisible({ timeout: 10_000 });
    await expect(row).toContainText('create');
  });

  test('the error logs tab renders (no crash) with its own stats', async ({ adminPage }) => {
    await adminPage.goto('/dashboard/audit');
    await adminPage.getByRole('button', { name: 'Error logs' }).click();
    await expect(adminPage.getByText('Errors').first()).toBeVisible();
    await expect(adminPage.getByRole('button', { name: /Clean up/ })).toBeVisible();
  });

  test('a Manager is redirected away (Admin-only)', async ({ managerPage }) => {
    await managerPage.goto('/dashboard/audit');
    await expect(managerPage).toHaveURL(/\/dashboard$/);
  });
});
