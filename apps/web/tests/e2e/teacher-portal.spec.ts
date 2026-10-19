import { test, expect } from '../fixtures/auth';
import { selectByText } from '../utils/ui';

/**
 * Teacher journey. Phase 22 removed the tabbed "Teacher Portal" shell
 * (TeacherPortalPage.tsx is now an orphaned, unrouted file — `/dashboard/teacher`
 * redirects to `/dashboard`): classes, roster, grade entry and attendance
 * marking all live on their own routes (`/dashboard/classes`,
 * `/dashboard/students`, `/dashboard/grades`, `/dashboard/attendance`), scoped
 * to the signed-in teacher by matching the JWT email to a teacher record.
 */
test.describe('teacher portal', () => {
  // Feedback #533: a teacher's "Mes classes" is the roster page — their students class by class.
  // The separate classes list has no sidebar entry any more and its old URL lands on that page.
  test('the teacher\'s classes page loads, and the old classes list lands on it', async ({ teacherPage, seedData }) => {
    await teacherPage.goto('/dashboard/classes');
    await expect(teacherPage).toHaveURL(/\/dashboard\/students$/);
    await expect(teacherPage.getByRole('heading', { name: 'My Classes', level: 1 })).toBeVisible();
    for (const klass of seedData.classes) {
      await expect(teacherPage.getByText(klass.name).first()).toBeVisible();
    }
    // One "My Classes" entry, pointing at the roster page — no second one for the old list.
    await expect(teacherPage.locator('aside a[href="/dashboard/classes"]')).toHaveCount(0);
    await expect(teacherPage.locator('aside a[href="/dashboard/students"]')).toHaveCount(1);
  });

  // Feedback #532: Académique, for a teacher, is only the subjects assigned to them — not the staff
  // curriculum browser (programme selector, modules, every filière). Whether the seeded teacher has
  // an assignment is not this test's business: either the cards or the empty line is fine.
  test('the Académique page lists only the teacher\'s own subjects, not every filière', async ({ teacherPage }) => {
    await teacherPage.goto('/dashboard/academics');
    await expect(teacherPage.getByPlaceholder('Search a subject or a class…')).toBeVisible();
    await expect(teacherPage.getByPlaceholder('Search modules, courses or teachers…')).toHaveCount(0);
    await expect(teacherPage.getByText('Filière', { exact: true })).toHaveCount(0);
  });

  test('the roster of the teacher\'s students loads', async ({ teacherPage, seedData }) => {
    await teacherPage.goto('/dashboard/students');
    // A teacher's page here is TeacherStudentsView, titled "My Classes" (#533).
    await expect(teacherPage.getByRole('heading', { name: 'My Classes', level: 1 })).toBeVisible();

    // Every student the seed enrolled in this teacher's classes shows up.
    await expect(teacherPage.getByRole('cell', { name: seedData.students[0].name })).toBeVisible();
    await expect(teacherPage.getByRole('cell', { name: seedData.students[1].name })).toBeVisible();
  });

  test('a teacher enters a grade and it saves', async ({ teacherPage, seedData }) => {
    const klass = seedData.classes[0];
    const student = seedData.students[0];

    await teacherPage.goto('/dashboard/grades');
    await expect(teacherPage.getByRole('heading', { name: 'Grades', level: 1 })).toBeVisible();
    // No "Pick a class" assertion: a teacher with ONE class for the year lands
    // straight on its roster (#458); choosing it again is harmless either way.
    await selectByText(teacherPage.locator('select').first(), klass.name);
    const row = teacherPage.locator('tr', { hasText: student.name });
    await expect(row).toBeVisible();

    // Mark fields are decimal TEXT inputs since #459 (a French "17,5" broke
    // type=number); the comma is normalised, and the row's average reads 17.50.
    await row.locator('input[data-grade-row]').fill('17,5');
    // .first(): once a mark is typed the grid's sticky bar repeats the button (#458).
    await teacherPage.getByRole('button', { name: 'Save all grades' }).first().click();

    // The saved grade shows up in the student's average after reload (the old "existing grades"
    // chips were removed, feedback #529).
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
