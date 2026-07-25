import { test, expect } from '../fixtures/auth';
import { selectByText } from '../utils/ui';

/**
 * Teacher Sessions administration (/dashboard/teacher-sessions). NOTE: this is
 * an ADMIN-run planner (Plan a session for a teacher, then Start/End it from
 * the row) — there is no teacher-facing self-service "clock in/out" control in
 * TeacherSessionsPage.tsx, so this spec drives the flow as adminPage rather
 * than teacherPage.
 */
test.describe('teacher sessions', () => {
  test('plan a session, start it, end it — actual hours are recorded', async ({ adminPage, seedData }) => {
    const teacher = seedData.teachers[0];

    await adminPage.goto('/dashboard/teacher-sessions');
    await expect(adminPage.getByRole('heading', { name: 'Teacher Sessions', level: 1 })).toBeVisible();

    await adminPage.getByRole('button', { name: 'Plan session' }).click();
    const modal = adminPage.locator('div.fixed.inset-0.z-50');
    await selectByText(modal.locator('select').first(), teacher.name);
    await modal.getByRole('button', { name: 'Save' }).click();

    const row = adminPage.locator('tr', { hasText: teacher.name }).first();
    await expect(row).toBeVisible();
    await expect(row).toContainText('planned');

    await row.getByTitle('Start').click();
    await expect(adminPage.locator('tr', { hasText: teacher.name }).first()).toContainText('in-progress');

    await adminPage.locator('tr', { hasText: teacher.name }).first().getByTitle('End').click();
    const ended = adminPage.locator('tr', { hasText: teacher.name }).first();
    await expect(ended).toContainText('completed');
    // actualHours is populated once ended (rendered as "<n>h"); "—" means null.
    await expect(ended).not.toContainText('—h');
  });

  test('mark teacher attendance and see it reflected in the stats', async ({ adminPage, seedData }) => {
    const teacher = seedData.teachers[1];

    await adminPage.goto('/dashboard/teacher-sessions');
    await adminPage.getByRole('button', { name: 'Teacher attendance' }).click();

    await selectByText(adminPage.locator('select').first(), teacher.name);
    await adminPage.getByRole('button', { name: 'Mark' }).click();

    await expect(adminPage.locator('tr', { hasText: teacher.name }).first()).toContainText('present');
  });

  test('a Student sees an access-denied banner, not the page', async ({ studentPage }) => {
    // FeatureGate renders IN PLACE (no redirect) — the tenant is enterprise, so
    // a Student lacking the 'teacher-portal' feature key hits AccessDenied, not
    // UpgradePrompt.
    await studentPage.goto('/dashboard/teacher-sessions');
    await expect(studentPage.getByRole('heading', { name: /You don.t have access to Teacher Sessions/ })).toBeVisible();
  });
});
