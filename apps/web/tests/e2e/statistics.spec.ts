import { test, expect } from '../fixtures/auth';

/**
 * The Statistics module in the browser: sidebar entry + route per role, the
 * tabs, an in-place EN ⇄ FR switch, and the not-available / error states.
 *
 * The figures themselves are asserted by the backend suite (npm run
 * e2e:statistics); here the section payloads are stubbed with page.route()
 * where a state has to be forced, so the UI checks never depend on seed data.
 */

/** The switcher's buttons are named after the language (aria-label "Français" / "English"). */
function langButton(page: import('@playwright/test').Page, code: 'en' | 'fr') {
  return page.getByRole('button', { name: code === 'fr' ? 'Français' : 'English', exact: true }).locator('visible=true');
}

const period = { academicYearId: '1', academicYearName: '2025/2026', previousAcademicYearId: null, previousAcademicYearName: null };
const quality = { demoExcluded: { programs: 0, groups: 0, courses: 0, students: 0 }, unavailableSources: [] };

test.describe('statistics module', () => {
  test('an Admin finds it in Insights, with every section tab', async ({ adminPage }) => {
    await adminPage.goto('/dashboard');
    await adminPage.locator('aside a[href="/dashboard/statistics"]').first().click();
    await expect(adminPage).toHaveURL(/\/dashboard\/statistics$/);
    await expect(adminPage.getByRole('heading', { name: 'Statistics' })).toBeVisible();
    for (const tab of ['Overview', 'Enrolment', 'Teachers', 'Assessments', 'Attendance', 'Finance']) {
      await expect(adminPage.getByRole('tab', { name: tab })).toBeVisible();
    }
    await expect(adminPage.getByText('Enrolled students').first()).toBeVisible();
  });

  test('switching to French relabels the page in place', async ({ adminPage }) => {
    await adminPage.goto('/dashboard/statistics');
    await expect(adminPage.getByRole('heading', { name: 'Statistics' })).toBeVisible();
    await adminPage.evaluate(() => ((window as unknown as Record<string, unknown>).__notReloaded = true));
    await langButton(adminPage, 'fr').click();
    await expect(adminPage.getByRole('heading', { name: 'Statistiques' })).toBeVisible();
    await expect(adminPage.getByRole('tab', { name: 'Effectifs' })).toBeVisible();
    await expect(adminPage.getByText('Étudiants inscrits').first()).toBeVisible();
    expect(await adminPage.evaluate(() => (window as unknown as Record<string, unknown>).__notReloaded === true)).toBe(true);
    await langButton(adminPage, 'en').click();
    await expect(adminPage.getByRole('heading', { name: 'Statistics' })).toBeVisible();
  });

  test('a small sample is explained, never shown as a percentage', async ({ adminPage }) => {
    await adminPage.route('**/statistics/attendance*', (route) => route.fulfill({
      json: {
        period, quality, rate: { value: null, n: 4, status: 'insufficient', reason: 'small_sample' },
        sessions: 1, present: 3, absent: 1, justified: 0, byGroup: [], byMonth: [],
      },
    }));
    await adminPage.goto('/dashboard/statistics');
    await adminPage.getByRole('tab', { name: 'Attendance' }).click();
    await expect(adminPage.getByText('Too few records for a reliable rate (n = 4).').first()).toBeVisible();
    await expect(adminPage.getByText('75%')).toHaveCount(0);
  });

  test('a failed section offers a retry', async ({ adminPage }) => {
    await adminPage.route('**/statistics/finance*', (route) => route.fulfill({ status: 500, json: { message: 'boom' } }));
    await adminPage.goto('/dashboard/statistics');
    await adminPage.getByRole('tab', { name: 'Finance' }).click();
    await expect(adminPage.getByText('Statistics could not be loaded')).toBeVisible();
    await expect(adminPage.getByRole('button', { name: 'Retry' })).toBeVisible();
  });

  test('a Teacher has no entry and the URL sends them home', async ({ teacherPage }) => {
    await teacherPage.goto('/dashboard');
    await expect(teacherPage.locator('aside a[href="/dashboard/statistics"]')).toHaveCount(0);
    await teacherPage.goto('/dashboard/statistics');
    await expect(teacherPage).toHaveURL(/\/dashboard$/);
  });

  test('a Manager sees the module but not the grade or attendance tabs', async ({ managerPage }) => {
    await managerPage.goto('/dashboard/statistics');
    await expect(managerPage.getByRole('tab', { name: 'Overview' })).toBeVisible();
    await expect(managerPage.getByRole('tab', { name: 'Finance' })).toBeVisible();
    await expect(managerPage.getByRole('tab', { name: 'Assessments' })).toHaveCount(0);
    await expect(managerPage.getByRole('tab', { name: 'Attendance' })).toHaveCount(0);
  });
});
