import { test, expect } from '../fixtures/auth';
import { fieldByLabel, selectByText } from '../utils/ui';

/**
 * Exams — staff scheduling + seating, and the read-only learner view.
 *
 * ExamsPage.tsx branches BEFORE any staff-only fetch runs (same pattern as
 * Attendance/Grades): Student/Parent get <MyExams>, a plain upcoming/past
 * table with NO seat information — seating maps classmates to seats and stays
 * fully staff-side (assertOwnsExam scope, per CLAUDE.md's Phase 21 notes), so
 * this only verifies the student sees the SCHEDULE (date/time/room), not a
 * seat number that the product does not show them on this page.
 *
 * An Admin now manages exams from Pédagogiques → "Examens/DS" instead of this
 * standalone route: /dashboard/exams redirects an Admin to
 * /dashboard/pedagogiques?tab=exams (ExamsRoute, App.tsx), which renders the
 * SAME StaffExams component embedded as a tab. Teacher (no Pédagogiques
 * access — that route is Admin/Manager-only) and Student/Parent keep using
 * this page directly, unchanged.
 */
const OVERLAY = 'div.fixed.inset-0.z-50';

test.describe('exams', () => {
  test('an admin schedules an exam, generates seating, and the enrolled student sees it on their schedule', async ({ adminPage, studentPage, seedData }) => {
    const klass = seedData.classes[0]; // "Algebra I — Group A" — seedData.students[0] is enrolled
    // The exam is named after its subject (feedback #473) — the class's own course.
    const examName = seedData.courses[0].name;
    const futureDate = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);

    await adminPage.goto('/dashboard/exams');
    await expect(adminPage).toHaveURL(/\/dashboard\/pedagogiques\?tab=exams$/);
    await expect(adminPage.getByRole('heading', { name: 'Exams', level: 1 })).toBeVisible();
    await adminPage.getByRole('button', { name: 'Schedule Exam' }).click();

    const modal = adminPage.locator(OVERLAY);
    await selectByText(fieldByLabel(modal, 'Class'), klass.name);
    await selectByText(fieldByLabel(modal, 'Exam subject'), examName);
    await fieldByLabel(modal, 'Date').fill(futureDate);
    // A room is required for the seating generator's capacity guard.
    await selectByText(fieldByLabel(modal, 'Exam room'), seedData.room.name);
    await modal.getByRole('radio', { name: 'Exam', exact: true }).check();
    await modal.getByRole('button', { name: 'Schedule exam' }).click();

    const row = adminPage.locator('tr', { hasText: examName });
    await expect(row).toBeVisible();

    // --- seating -------------------------------------------------------------
    await row.getByTitle('Seating plan').click();
    const seatingModal = adminPage.locator(OVERLAY);
    await expect(seatingModal.getByRole('heading', { name: `Seating — ${examName}` })).toBeVisible();
    await expect(seatingModal.getByText('No seating generated yet.')).toBeVisible();
    await seatingModal.getByRole('button', { name: 'Generate seating' }).click();
    await expect(seatingModal.getByText(seedData.students[0].name)).toBeVisible();

    // --- the enrolled student sees the exam on their own schedule -----------
    await studentPage.goto('/dashboard/exams');
    await expect(studentPage.getByRole('heading', { level: 1 })).toBeVisible();
    const upcomingRow = studentPage.locator('tr', { hasText: examName });
    await expect(upcomingRow).toBeVisible();
    await expect(upcomingRow.getByRole('cell', { name: futureDate })).toBeVisible();
  });

  test('a Student cannot see the seating-plan affordance (staff-only column)', async ({ studentPage }) => {
    await studentPage.goto('/dashboard/exams');
    // MyExams renders a 5-column read-only table with no Actions column at all.
    await expect(studentPage.getByRole('button', { name: 'Schedule Exam' })).toHaveCount(0);
    await expect(studentPage.getByTitle('Seating plan')).toHaveCount(0);
  });
});
