import { test, expect } from '../fixtures/auth';
import { selectByText } from '../utils/ui';

/**
 * Teacher journey. The portal itself is read-only (verified in
 * TeacherPortalPage.tsx): grade entry and attendance marking live on
 * /dashboard/grades and /dashboard/attendance, which is where this spec drives
 * them — as the signed-in teacher, whose class list those pages scope to their
 * own classes by matching the JWT email to a teacher record.
 */
test.describe('teacher portal', () => {
  test('the portal lists the teacher\'s classes', async ({ teacherPage, seedData }) => {
    await teacherPage.goto('/dashboard/teacher');
    await expect(teacherPage.getByRole('heading', { name: 'Teacher Portal', level: 1 })).toBeVisible();
    await expect(teacherPage.getByText('Welcome, Nadia Teacher')).toBeVisible();

    // "My Classes" is the default tab.
    await expect(teacherPage.getByRole('button', { name: 'My Classes' })).toBeVisible();
    for (const klass of seedData.classes) {
      await expect(teacherPage.getByRole('cell', { name: klass.name })).toBeVisible();
    }
  });

  test('the roster of the teacher\'s students loads', async ({ teacherPage, seedData }) => {
    await teacherPage.goto('/dashboard/teacher');
    await teacherPage.getByRole('button', { name: 'My Students' }).click();

    // Every student the seed enrolled in this teacher's classes shows up.
    await expect(teacherPage.getByRole('cell', { name: seedData.students[0].name })).toBeVisible();
    await expect(teacherPage.getByRole('cell', { name: seedData.students[1].name })).toBeVisible();
  });

  test('a teacher enters a grade and it saves', async ({ teacherPage, seedData }) => {
    const klass = seedData.classes[0];
    const student = seedData.students[0];

    await teacherPage.goto('/dashboard/grades');
    await expect(teacherPage.getByRole('heading', { name: 'Grades', level: 1 })).toBeVisible();
    await expect(teacherPage.getByText('Pick a class to enter grades.')).toBeVisible();

    // Class must be chosen before the roster appears.
    await selectByText(teacherPage.locator('select').first(), klass.name);
    const row = teacherPage.locator('tr', { hasText: student.name });
    await expect(row).toBeVisible();

    await row.locator('input[type="number"]').first().fill('17.5');
    await teacherPage.getByRole('button', { name: 'Save all grades' }).click();

    // The saved grade shows up in the student's existing grades after reload.
    await teacherPage.reload();
    await selectByText(teacherPage.locator('select').first(), klass.name);
    await expect(teacherPage.locator('tr', { hasText: student.name }).getByText('17.5')).toBeVisible();
  });

  test('a teacher opens a session and marks a student present', async ({ teacherPage, seedData }) => {
    const klass = seedData.classes[0];
    const student = seedData.students[0];

    await teacherPage.goto('/dashboard/attendance');
    await expect(teacherPage.getByRole('heading', { name: 'Attendance', level: 1 })).toBeVisible();

    await selectByText(teacherPage.locator('select').first(), klass.name);
    await teacherPage.getByRole('button', { name: 'New session' }).click();

    const sessionRow = teacherPage.locator('tr', { hasText: 'Take attendance' }).first();
    await expect(sessionRow).toBeVisible();
    await sessionRow.getByRole('button', { name: 'Take attendance' }).click();

    const modal = teacherPage.locator('div.fixed.inset-0.z-50');
    const studentRow = modal.locator('li', { hasText: student.name });
    await expect(studentRow).toBeVisible();
    // Toggle to present, then save the whole session.
    await studentRow.getByRole('button', { name: 'Absent' }).click();
    await expect(studentRow.getByRole('button', { name: 'Present' })).toBeVisible();
    await modal.getByRole('button', { name: 'Save attendance' }).click();

    // The session row now counts one present.
    await expect(teacherPage.locator('tr', { hasText: 'Take attendance' }).first()).toContainText('1');
  });
});
