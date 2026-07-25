import { test, expect } from '../fixtures/auth';

/**
 * Daily Planning — the printable day sheet (StaffOnly wrapping a FeatureGate,
 * App.tsx). Smoke-level: the page renders for staff (holiday/empty/populated
 * are all valid outcomes for "today" depending on seed data, so this only
 * asserts the page's own chrome, not a specific day's content) and a Student
 * is bounced before it mounts.
 */
test.describe('daily planning', () => {
  test('staff sees the day sheet render', async ({ adminPage }) => {
    await adminPage.goto('/dashboard/daily-planning');
    await expect(adminPage.getByRole('heading', { name: 'Daily Planning', level: 1 })).toBeVisible();
    await expect(adminPage.getByRole('button', { name: 'Print' })).toBeVisible();
    // Whatever today's day sheet contains (sessions, holiday, or empty), the
    // loading spinner must have resolved to real content.
    await expect(adminPage.locator('h2')).toBeVisible();
  });

  test('a Student cannot reach the Daily Planning page', async ({ studentPage }) => {
    await studentPage.goto('/dashboard/daily-planning');
    await expect(studentPage).toHaveURL(/\/dashboard$/);
  });
});
