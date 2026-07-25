import { test, expect } from '../fixtures/auth';

/**
 * Academic Calendar — StaffOnly (App.tsx: Admin/Manager only), two tabs
 * (Calendar grid, Academic Years). Smoke-level: both tabs render for staff; a
 * Student is bounced before the page ever mounts.
 */
test.describe('calendar', () => {
  test('staff sees the calendar grid and the academic years tab', async ({ adminPage }) => {
    await adminPage.goto('/dashboard/calendar');
    await expect(adminPage.getByRole('heading', { name: 'Academic Calendar', level: 1 })).toBeVisible();
    // The month grid renders with the day-of-week header row.
    await expect(adminPage.getByText('Mon', { exact: true })).toBeVisible();

    await adminPage.getByRole('button', { name: 'Academic Years' }).click();
    await expect(adminPage.getByRole('button', { name: 'Add Year' })).toBeVisible();
  });

  test('a Student cannot reach the Calendar page', async ({ studentPage }) => {
    await studentPage.goto('/dashboard/calendar');
    await expect(studentPage).toHaveURL(/\/dashboard$/);
  });
});
