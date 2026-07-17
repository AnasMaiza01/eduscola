import { test, expect } from '../fixtures/auth';

/**
 * Student journey — the portal resolves the student by the JWT's email, so the
 * seeded student@e2e.com student record is what these tabs render.
 */
test.describe('student portal', () => {
  test.beforeEach(async ({ studentPage }) => {
    await studentPage.goto('/dashboard/student');
    await expect(studentPage.getByRole('heading', { name: 'Student Portal', level: 1 })).toBeVisible();
  });

  test('My Classes shows the enrolled classes', async ({ studentPage, seedData }) => {
    await expect(studentPage.getByRole('button', { name: 'My Classes' })).toBeVisible();
    // The seed enrolls this student in both classes.
    for (const klass of seedData.classes) {
      await expect(studentPage.getByRole('cell', { name: klass.name })).toBeVisible();
    }
  });

  test('My Grades shows the transcript with an average', async ({ studentPage }) => {
    await studentPage.getByRole('button', { name: 'My Grades' }).click();
    await expect(studentPage.getByText('Overall weighted average')).toBeVisible();
    // The seeded exam grade (12) for this student.
    await expect(studentPage.getByRole('cell', { name: 'exam' }).first()).toBeVisible();
    await expect(studentPage.getByText('No grades yet.')).toHaveCount(0);
  });

  test('My Attendance shows the attendance history section', async ({ studentPage }) => {
    await studentPage.getByRole('button', { name: 'My Attendance' }).click();
    // Either records or the empty state — both prove the tab rendered its panel.
    const table = studentPage.getByRole('columnheader', { name: 'Status' });
    const empty = studentPage.getByText('No attendance records.');
    await expect(table.or(empty).first()).toBeVisible();
  });

  test('My Payments shows the seeded payment', async ({ studentPage }) => {
    await studentPage.getByRole('button', { name: 'My Payments' }).click();
    await expect(studentPage.getByRole('cell', { name: 'Term 1 tuition' })).toBeVisible();
    await expect(studentPage.getByText('No payments on record.')).toHaveCount(0);
  });
});
