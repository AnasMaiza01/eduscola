import { test, expect } from '../fixtures/auth';
import { ADMIN_EMAIL, STUDENT_EMAIL, TEACHER_EMAIL } from '../utils/env';
import { resetTeamsFixtureStates, teamsStatusOf } from '../utils/seed';

/**
 * Admin → Users: the Teams Account column, the per-user retry, and the bulk
 * sync. The seed leaves one user in each state (admin active / teacher failed /
 * student pending), so all three badges are on screen at once.
 */
test.describe('admin users + Teams provisioning', () => {
  test.beforeEach(async ({ adminPage }) => {
    // These tests heal users (retry/sync), so restore the one-of-each fixture
    // first — no test may depend on another's leftovers.
    await resetTeamsFixtureStates();
    await adminPage.goto('/dashboard/users');
    await expect(adminPage.getByRole('heading', { name: 'Users', level: 1 })).toBeVisible();
  });

  const rowFor = (page: import('@playwright/test').Page, email: string) =>
    page.locator('tr', { hasText: email });

  test('the Teams Account column shows Active / Pending / Failed per user', async ({ adminPage }) => {
    await expect(adminPage.getByRole('columnheader', { name: 'Teams Account' })).toBeVisible();

    await expect(rowFor(adminPage, ADMIN_EMAIL).getByText('Active', { exact: true })).toBeVisible();
    await expect(rowFor(adminPage, TEACHER_EMAIL).getByText('Failed', { exact: true })).toBeVisible();
    await expect(rowFor(adminPage, STUDENT_EMAIL).getByText('Pending', { exact: true })).toBeVisible();
  });

  test('an active user gets an "Open Teams" link, not a retry button', async ({ adminPage }) => {
    const row = rowFor(adminPage, ADMIN_EMAIL);
    const openTeams = row.getByRole('link', { name: 'Open Teams' });
    await expect(openTeams).toBeVisible();
    await expect(openTeams).toHaveAttribute('href', 'https://teams.microsoft.com');
    await expect(row.getByRole('button', { name: /Retry Teams Provisioning|Provision now/ })).toHaveCount(0);
  });

  test('"Retry Teams Provisioning" on a failed user calls the API and heals the row', async ({ adminPage }) => {
    const row = rowFor(adminPage, TEACHER_EMAIL);
    const retry = row.getByRole('button', { name: 'Retry Teams Provisioning' });
    await expect(retry).toBeVisible();

    // Prove the click really drives the backend, not just the UI.
    const [request] = await Promise.all([
      adminPage.waitForRequest(
        (r) => r.method() === 'POST' && /\/users\/[^/]+\/teams\/retry$/.test(r.url()),
      ),
      retry.click(),
    ]);
    expect(request.url()).toContain('/teams/retry');

    // The mock Graph is healthy again, so the retry succeeds end-to-end.
    await expect(row.getByText('Active', { exact: true })).toBeVisible();
    await expect(row.getByRole('link', { name: 'Open Teams' })).toBeVisible();
    expect(await teamsStatusOf(TEACHER_EMAIL)).toBe('active');
  });

  test('"Sync All Users to Teams" provisions everyone still pending', async ({ adminPage }) => {
    const sync = adminPage.getByRole('button', { name: 'Sync All Users to Teams' });
    await expect(sync).toBeVisible();
    await expect(sync).toBeEnabled();

    const [response] = await Promise.all([
      adminPage.waitForResponse((r) => r.url().endsWith('/users/teams/sync') && r.request().method() === 'POST'),
      sync.click(),
    ]);
    expect(response.status()).toBe(201);

    // The pending student is now provisioned — the whole tenant is active.
    await expect(rowFor(adminPage, STUDENT_EMAIL).getByText('Active', { exact: true })).toBeVisible();
    expect(await teamsStatusOf(STUDENT_EMAIL)).toBe('active');
  });

  test('a non-admin cannot reach the Users page', async ({ studentPage }) => {
    await studentPage.goto('/dashboard/users');
    // AdminOnly bounces to the dashboard index.
    await expect(studentPage).toHaveURL(/\/dashboard$/);
  });
});
