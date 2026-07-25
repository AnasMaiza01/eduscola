import { test, expect } from '../fixtures/auth';
import { selectByText } from '../utils/ui';

/**
 * Attendance — the STAFF-WIDE register, from an Admin's vantage point.
 *
 * `teacher-portal.spec.ts` already drives the full create-session → mark-
 * present flow AS A TEACHER on classes[0] ("Algebra I — Group A"), scoped to
 * that teacher's own classes (AttendancePage.tsx filters `visibleClasses` to
 * `teacher_id === myTeacherId` when the caller's email matches a teacher
 * record). This file covers the genuinely different angle: an ADMIN has no
 * matching teacher record, so `myTeacherId` is null and `visibleClasses`
 * shows EVERY class school-wide — and it exercises classes[1] ("Mechanics —
 * Group B") so it can't collide with the teacher spec's own mutations on
 * classes[0].
 *
 * Also: the Student read-only view (MyAttendance) — a distinct COMPONENT for
 * this role (branches before any staff-only fetch runs), not a permission
 * banner over the staff page.
 */
const OVERLAY = 'div.fixed.inset-0.z-50';

test.describe('attendance register', () => {
  test('an admin (no teacher record) sees every class, and marks an absence directly', async ({ adminPage, seedData }) => {
    const klass = seedData.classes[1]; // "Mechanics — Group B" — only students[0] enrolled
    const student = seedData.students[0];

    await adminPage.goto('/dashboard/attendance');
    await expect(adminPage.getByRole('heading', { name: 'Attendance', level: 1 })).toBeVisible();

    // Both seeded classes are visible — school-wide, not filtered to one teacher.
    const classSelect = adminPage.locator('select').first();
    for (const c of seedData.classes) {
      await expect(classSelect.locator('option', { hasText: c.name })).toHaveCount(1);
    }

    await selectByText(classSelect, klass.name);
    await adminPage.getByRole('button', { name: 'New session' }).click();

    const sessionRow = adminPage.locator('tr', { hasText: 'Take attendance' }).first();
    await expect(sessionRow).toBeVisible();
    await sessionRow.getByRole('button', { name: 'Take attendance' }).click();

    const modal = adminPage.locator(OVERLAY);
    const studentRow = modal.locator('li', { hasText: student.name });
    await expect(studentRow).toBeVisible();
    // Default is absent (per TakeAttendance's initial `present` set from any
    // existing record) — leave it absent and save, to exercise that leg
    // distinctly from the teacher spec's present-marking assertion.
    await expect(studentRow.getByRole('button', { name: 'Absent' })).toBeVisible();
    await modal.getByRole('button', { name: 'Save attendance' }).click();

    // The session row's Absent column now reads 1 (Date/Time never render "1").
    const savedRow = adminPage.locator('tr', { hasText: 'Take attendance' }).first();
    await expect(savedRow).toBeVisible();
    await expect(savedRow.getByRole('cell', { name: '1', exact: true })).toBeVisible();
  });

  test('a Student sees only their own read-only attendance history', async ({ studentPage }) => {
    await studentPage.goto('/dashboard/attendance');
    await expect(studentPage.getByRole('heading', { name: 'Attendance', level: 1 })).toBeVisible();
    await expect(studentPage.getByText('Your attendance record, session by session.')).toBeVisible();
    // No staff affordances at all on this branch of the page.
    await expect(studentPage.getByRole('button', { name: 'New session' })).toHaveCount(0);
    await expect(studentPage.locator('select')).toHaveCount(0);
  });
});
