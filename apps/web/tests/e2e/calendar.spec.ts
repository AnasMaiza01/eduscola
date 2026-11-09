import { test, expect } from '../fixtures/auth';

/**
 * Academic Calendar — now a tab of the merged Planning page
 * (/dashboard/calendar redirects to /dashboard/planning, App.tsx) rather than
 * its own route. Two tabs within it (Calendar grid, Academic Years).
 * Smoke-level: both render for staff; a Student is bounced before the page
 * ever mounts (Planning itself is StaffOnly).
 */
test.describe('calendar', () => {
  test('staff sees the calendar grid and the academic years tab', async ({ adminPage }) => {
    await adminPage.goto('/dashboard/calendar');
    await expect(adminPage).toHaveURL(/\/dashboard\/planning$/);
    await adminPage.getByRole('tab', { name: 'Calendar', exact: true }).click();
    await expect(adminPage.getByRole('heading', { name: 'Academic Calendar', level: 1 })).toBeVisible();
    // The month grid renders with the day-of-week header row.
    await expect(adminPage.getByText('Mon', { exact: true })).toBeVisible();

    await adminPage.getByRole('tab', { name: 'Academic Years' }).click();
    await expect(adminPage.getByRole('button', { name: 'Add Year' })).toBeVisible();
  });

  test('academic year name is selected from available year options', async ({ adminPage }) => {
    await adminPage.goto('/dashboard/planning');
    await adminPage.getByRole('tab', { name: 'Calendar', exact: true }).click();
    await adminPage.getByRole('tab', { name: 'Academic Years' }).click();
    await adminPage.getByRole('button', { name: 'Add Year' }).click();

    const yearName = adminPage.getByLabel('Name');
    await expect(yearName).toHaveRole('combobox');
    const options = await yearName.locator('option').allTextContents();
    expect(options.filter((name) => /^\d{4}-\d{4}$/.test(name.trim()))).toHaveLength(10);
  });

  test('a Student cannot reach the Calendar tab', async ({ studentPage }) => {
    await studentPage.goto('/dashboard/calendar');
    // Redirects to /dashboard/planning, then StaffOnly bounces to the
    // dashboard index.
    await expect(studentPage).toHaveURL(/\/dashboard$/);
  });
});
