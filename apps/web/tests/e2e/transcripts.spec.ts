import { test, expect } from '../fixtures/auth';
import { closeOverlay, selectByText } from '../utils/ui';

/**
 * Transcripts — generate + view a student's report card. Feature-gated on
 * ['transcripts', 'students'] (withClasses-style multi-requirement — see
 * apps/web/src/subscription.tsx), staff-write only (useStaffWrite('transcripts')
 * in TranscriptsPage.tsx hides Generate/Delete for a read-only role).
 */
test.describe('transcripts', () => {
  test('an admin generates a transcript for a seeded student and views it', async ({ adminPage, seedData }) => {
    const student = seedData.students[0]; // has exam grades in classes[0] from seed.ts

    await adminPage.goto('/dashboard/transcripts');
    await expect(adminPage.getByRole('heading', { name: 'Transcripts', level: 1 })).toBeVisible();

    await selectByText(adminPage.locator('select'), student.name);
    await adminPage.getByRole('button', { name: /Generate/ }).click();

    // The viewer opens immediately after generating.
    const viewer = adminPage.locator('div.fixed.inset-0.z-50');
    await expect(viewer.getByRole('heading', { name: 'Academic Transcript' })).toBeVisible();
    await expect(viewer.getByText(student.name)).toBeVisible();
    await expect(viewer.getByText('Overall average:')).toBeVisible();
    await closeOverlay(viewer);

    // It now also shows up in the list for that student.
    await expect(adminPage.getByRole('cell', { name: student.name })).toBeVisible();
  });

  test('a Student on a lower-permission role sees transcripts read-only (no Generate button)', async ({ teacherPage }) => {
    // Teacher has 'transcripts' unset in the default role preset (Teacher writes
    // grades/exams/attendance, not transcripts — packages/contracts/src/role.ts
    // DEFAULT_ROLE_PERMISSIONS), so useStaffWrite('transcripts') is false for
    // them even though the route itself carries no AdminOnly/StaffOnly wrapper.
    await teacherPage.goto('/dashboard/transcripts');
    await expect(teacherPage.getByRole('heading', { name: 'Transcripts', level: 1 })).toBeVisible();
    await expect(teacherPage.getByRole('button', { name: /Generate/ })).toHaveCount(0);
  });
});
