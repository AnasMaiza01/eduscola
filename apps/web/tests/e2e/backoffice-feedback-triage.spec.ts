import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures/auth';
import { ADMIN_APP_URL } from '../utils/env';

/**
 * Cross-tenant feedback triage in the Super Admin backoffice. Submits a real
 * feedback item from the TENANT side (the widget an end user actually sees),
 * then triages it from the platform side.
 *
 * NOTE: FeedbackPage.tsx (apps/admin) has NO "Fix" button — triage here is
 * status-only (a Status <select> + Save, or a dedicated Reject button that
 * sets status `failed` with a `Rejected:` note). Queuing the AI Fixer is done
 * by setting status to `analyzing` via the same Save action, not a separate
 * "Fix" control.
 */
test.describe('backoffice: feedback triage', () => {
  async function submitTenantFeedback(adminPage: Page, description: string): Promise<void> {
    await adminPage.goto('/dashboard');
    await adminPage.getByRole('button', { name: 'Report a problem' }).click();
    await adminPage.getByRole('button', { name: 'Display / layout issue' }).click();
    await adminPage.locator('textarea').fill(description);
    // Skip html2canvas — slow and irrelevant to the triage flow under test.
    await adminPage.getByRole('button', { name: 'None', exact: true }).click();
    await adminPage.getByRole('button', { name: 'Submit report' }).click();
    await expect(adminPage.getByText('Thanks — your report was sent to the team.')).toBeVisible();
  }

  test('an admin can move a reported item to analyzing (the "queue for fix" equivalent)', async ({ adminPage, superAdminPage }) => {
    const description = `[e2e-backoffice] layout glitch ${Date.now()}`;
    await submitTenantFeedback(adminPage, description);

    await superAdminPage.goto(ADMIN_APP_URL + '/feedback');
    await superAdminPage.getByPlaceholder('Search report, reporter, tenant, or page…').fill(description);
    const row = superAdminPage.getByRole('row', { name: description });
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: 'Manage' }).click();

    const modal = superAdminPage.locator('div.fixed.inset-0', { hasText: 'Feedback report' });
    await expect(modal.getByText(description)).toBeVisible();
    await modal.locator('select').selectOption('analyzing');
    await modal.getByRole('button', { name: 'Save' }).click();
    await expect(modal).toHaveCount(0);

    await expect(row.getByText('analyzing')).toBeVisible();
  });

  test('rejecting a report sets it to failed with a Rejected: note', async ({ adminPage, superAdminPage }) => {
    const description = `[e2e-backoffice] not a real bug ${Date.now()}`;
    await submitTenantFeedback(adminPage, description);

    await superAdminPage.goto(ADMIN_APP_URL + '/feedback');
    await superAdminPage.getByPlaceholder('Search report, reporter, tenant, or page…').fill(description);
    const row = superAdminPage.getByRole('row', { name: description });
    await row.getByRole('button', { name: 'Manage' }).click();

    const modal = superAdminPage.locator('div.fixed.inset-0', { hasText: 'Feedback report' });
    await modal.getByRole('button', { name: 'Reject' }).click();
    await expect(modal).toHaveCount(0);

    await expect(row.getByText('failed')).toBeVisible();
    await row.getByRole('button', { name: 'Manage' }).click();
    await expect(modal.locator('textarea')).toHaveValue(/^Rejected/);
  });
});
