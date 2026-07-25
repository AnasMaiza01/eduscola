import { test, expect } from '../fixtures/auth';

/**
 * Student journey — Phase 22 removed the tabbed "Student Portal" shell; each
 * module now lives at its own route (`/dashboard/<module>`), scoped to the
 * signed-in student by their JWT's email (portal endpoints kept the identity
 * resolution, only the shell UI went — see moduleLabels.ts). So this file
 * visits the real per-module routes instead of a single `/dashboard/student`
 * page, which no longer exists (it now redirects to `/dashboard`).
 */
test.describe('student portal', () => {
  test('My Classes shows the enrolled classes', async ({ studentPage, seedData }) => {
    await studentPage.goto('/dashboard/classes');
    await expect(studentPage.getByRole('heading', { name: 'My Classes', level: 1 })).toBeVisible();
    // The seed enrolls this student in both classes.
    for (const klass of seedData.classes) {
      await expect(studentPage.getByRole('cell', { name: klass.name })).toBeVisible();
    }
  });

  test('My Grades shows the transcript with an average', async ({ studentPage }) => {
    await studentPage.goto('/dashboard/grades');
    await expect(studentPage.getByRole('heading', { name: 'My Grades', level: 1 })).toBeVisible();
    await expect(studentPage.getByText('Overall average')).toBeVisible();
    // The seeded exam grade (12) for this student.
    await expect(studentPage.getByRole('cell', { name: 'exam' }).first()).toBeVisible();
    await expect(studentPage.getByText('No grades yet.')).toHaveCount(0);
  });

  test('My Attendance shows the attendance history section', async ({ studentPage }) => {
    await studentPage.goto('/dashboard/attendance');
    await expect(studentPage.getByRole('heading', { name: 'My Attendance', level: 1 })).toBeVisible();
    // Either records or the empty state — both prove the page rendered its panel.
    const table = studentPage.getByRole('columnheader', { name: 'Status' });
    const empty = studentPage.getByText('No attendance has been recorded yet.');
    await expect(table.or(empty).first()).toBeVisible();
  });

  test('My Payments shows the seeded payment', async ({ studentPage }) => {
    await studentPage.goto('/dashboard/payments');
    await expect(studentPage.getByRole('heading', { name: 'My Payments', level: 1 })).toBeVisible();
    await expect(studentPage.getByRole('cell', { name: 'Term 1 tuition' })).toBeVisible();
    await expect(studentPage.getByText('No payments recorded.')).toHaveCount(0);
  });
});
