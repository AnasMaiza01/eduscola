import { test, expect } from '../fixtures/auth';

/**
 * Daily Planning — the printable day sheet, now a tab of the merged Planning
 * page (/dashboard/daily-planning redirects to /dashboard/planning, App.tsx)
 * rather than its own route. Smoke-level: the page renders for staff
 * (holiday/empty/populated are all valid outcomes for "today" depending on
 * seed data, so this only asserts the page's own chrome, not a specific
 * day's content) and a Student is bounced before it mounts (Planning itself
 * is StaffOnly).
 */
test.describe('daily planning', () => {
  test('staff sees the day sheet render', async ({ adminPage }) => {
    await adminPage.goto('/dashboard/daily-planning');
    await expect(adminPage).toHaveURL(/\/dashboard\/planning$/);
    await adminPage.getByRole('button', { name: 'Planning journalier' }).click();
    await expect(adminPage.getByRole('heading', { name: 'Daily Planning', level: 1 })).toBeVisible();
    await expect(adminPage.getByRole('button', { name: 'Print' })).toBeVisible();
    // Whatever today's day sheet contains (sessions, holiday, or empty), the
    // loading spinner must have resolved to real content.
    await expect(adminPage.locator('h2')).toBeVisible();
  });

  test('a Student cannot reach the Daily Planning tab', async ({ studentPage }) => {
    await studentPage.goto('/dashboard/daily-planning');
    // Redirects to /dashboard/planning, then StaffOnly bounces to the
    // dashboard index.
    await expect(studentPage).toHaveURL(/\/dashboard$/);
  });
});
