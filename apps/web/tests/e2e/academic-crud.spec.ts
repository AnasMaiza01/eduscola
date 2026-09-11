import { test, expect } from '../fixtures/auth';
import { fieldByLabel, selectByText } from '../utils/ui';

/**
 * Academic CRUD journeys, driven entirely through the UI.
 *
 * Note on coverage: StudentsPage exposes only create + list — there is no edit
 * or delete affordance in the product (verified in StudentsPage.tsx), so the
 * edit/delete legs of this journey are exercised on Teachers, which has the
 * full set. Teacher→course assignment lives on the COURSE form (the course's
 * "Teachers" picker), not on the teacher form. A course is taught by a SET of
 * teachers (0..N): the picker ADDS one per selection and shows a removable chip
 * for each, so this journey assigns two and expects both.
 *
 * Every record created here is named with a unique suffix so a re-run never
 * collides with itself, on top of the per-run tenant wipe.
 */
const stamp = () => `${Date.now()}`.slice(-6);
/** Modals render into this overlay; scope to it to avoid matching row buttons. */
const OVERLAY = 'div.fixed.inset-0.z-50';

test.describe('academic CRUD', () => {
  test('create a Student → it appears in the list', async ({ adminPage }) => {
    const s = stamp();
    const name = `UI Student ${s}`;
    const email = `ui.student.${s}@e2e.com`;

    await adminPage.goto('/dashboard/students');
    await expect(adminPage.getByRole('heading', { name: 'Students', level: 1 })).toBeVisible();
    await adminPage.getByRole('button', { name: 'Add Student' }).click();

    // The student form is inline, not a modal. Password is a required field
    // (creates the student's own login) — omitting it leaves the native HTML
    // `required` validation blocking submission with no visible error.
    const form = adminPage.locator('form');
    await fieldByLabel(form, 'Name').fill(name);
    await fieldByLabel(form, 'Email').fill(email);
    await fieldByLabel(form, 'Password').fill('ui-student-password-123');
    await adminPage.getByRole('button', { name: 'Save student' }).click();

    await expect(adminPage.getByRole('cell', { name })).toBeVisible();
    await expect(adminPage.getByRole('cell', { name: email })).toBeVisible();

    // Survives a reload → it really persisted.
    await adminPage.reload();
    await expect(adminPage.getByRole('cell', { name })).toBeVisible();
  });

  test('create a Teacher, edit them, then delete them', async ({ adminPage }) => {
    const s = stamp();
    const name = `UI Teacher ${s}`;
    const renamed = `UI Teacher ${s} Renamed`;
    const email = `ui.teacher.${s}@e2e.com`;

    await adminPage.goto('/dashboard/teachers');
    await adminPage.getByRole('button', { name: 'Add Teacher' }).click();

    const modal = adminPage.locator(OVERLAY);
    await fieldByLabel(modal, 'Name').fill(name);
    await fieldByLabel(modal, 'Email').fill(email);
    await fieldByLabel(modal, 'Subject').fill('Chemistry');
    // Required (creates the teacher's own login) — omitting it leaves the
    // native HTML `required` validation silently blocking submission.
    await fieldByLabel(modal, 'Password').fill('ui-teacher-password-123');
    await modal.getByRole('button', { name: 'Create teacher' }).click();

    const row = adminPage.locator('tr', { hasText: email });
    await expect(row).toBeVisible();
    await expect(row.getByRole('cell', { name })).toBeVisible();

    // --- edit -------------------------------------------------------------
    await row.getByTitle('Edit').click();
    const editModal = adminPage.locator(OVERLAY);
    await expect(editModal.getByRole('heading', { name: 'Edit teacher' })).toBeVisible();
    await fieldByLabel(editModal, 'Name').fill(renamed);
    await editModal.getByRole('button', { name: 'Save changes' }).click();

    await expect(adminPage.locator('tr', { hasText: email }).getByRole('cell', { name: renamed })).toBeVisible();
    await adminPage.reload();
    await expect(adminPage.getByRole('cell', { name: renamed })).toBeVisible();

    // --- delete -----------------------------------------------------------
    await adminPage.locator('tr', { hasText: email }).getByTitle('Delete').click();
    const confirm = adminPage.locator(OVERLAY);
    await expect(confirm.getByRole('heading', { name: 'Delete teacher?' })).toBeVisible();
    await confirm.getByRole('button', { name: 'Delete', exact: true }).click();

    await expect(adminPage.locator('tr', { hasText: email })).toHaveCount(0);
    await adminPage.reload();
    await expect(adminPage.locator('tr', { hasText: email })).toHaveCount(0);
  });

  test('create a Course and assign a Teacher to it', async ({ adminPage, seedData }) => {
    const s = stamp();
    const name = `UI Course ${s}`;
    const code = `UIC${s}`;
    const teacher = seedData.teachers[1]; // "Omar Haddad"
    const coTeacher = seedData.teachers[0];

    await adminPage.goto('/dashboard/courses');
    await adminPage.getByRole('button', { name: 'Add Course' }).click();

    const modal = adminPage.locator(OVERLAY);
    await fieldByLabel(modal, 'Name').fill(name);
    await fieldByLabel(modal, 'Code').fill(code);
    await fieldByLabel(modal, 'Credits').fill('3');
    // The course form is where teachers get assigned. Each selection adds one
    // to the set (the <select> resets to its placeholder), so pick two.
    await selectByText(fieldByLabel(modal, 'Teachers'), teacher.name);
    await selectByText(fieldByLabel(modal, 'Teachers'), coTeacher.name);
    await modal.getByRole('button', { name: 'Create course' }).click();

    const row = adminPage.locator('tr', { hasText: code });
    await expect(row).toBeVisible();
    // Both names land in the one Teacher cell, comma-separated.
    await expect(row.getByRole('cell', { name: new RegExp(teacher.name) })).toBeVisible();
    await expect(row.getByRole('cell', { name: new RegExp(coTeacher.name) })).toBeVisible();

    await adminPage.reload();
    const reloaded = adminPage.locator('tr', { hasText: code });
    await expect(reloaded.getByRole('cell', { name: new RegExp(teacher.name) })).toBeVisible();
    await expect(reloaded.getByRole('cell', { name: new RegExp(coTeacher.name) })).toBeVisible();
  });

  test('create a Class and enroll a Student into its roster', async ({ adminPage, seedData }) => {
    const s = stamp();
    const name = `UI Class ${s}`;
    const course = seedData.courses[0];
    const teacher = seedData.teachers[0];
    const student = seedData.students[4]; // not enrolled anywhere by the seed

    await adminPage.goto('/dashboard/classes');
    await adminPage.getByRole('button', { name: 'Add Class' }).click();

    const modal = adminPage.locator(OVERLAY);
    await fieldByLabel(modal, 'Name').fill(name);
    await selectByText(fieldByLabel(modal, 'Course'), course.code);
    await selectByText(fieldByLabel(modal, 'Teacher'), teacher.name);
    await fieldByLabel(modal, 'Start date').fill('2026-01-05');
    await fieldByLabel(modal, 'End date').fill('2026-06-30');
    await fieldByLabel(modal, 'Room').fill('C303');
    await modal.getByRole('button', { name: 'Create class' }).click();

    const row = adminPage.locator('tr', { hasText: name });
    await expect(row).toBeVisible();
    await expect(row.getByRole('cell', { name: '0/30' })).toBeVisible();

    // --- enroll via the Students tab of the merged manage-class modal ------
    await row.getByTitle('Manage teachers & students').click();
    const roster = adminPage.locator(OVERLAY);
    await expect(roster.getByRole('heading', { name, level: 2 })).toBeVisible();
    await roster.getByRole('tab', { name: 'Students' }).click();
    await expect(roster.getByText('No students enrolled yet.')).toBeVisible();

    // The roster picker is StudentPicker (a searchable combobox), not a
    // `<select>` — same idiom as payments.spec.ts: type, then click the option.
    await fieldByLabel(roster, 'Add a student').fill(student.name);
    await roster.getByRole('option', { name: student.name }).first().click();
    await roster.getByRole('button', { name: 'Enroll' }).click();

    await expect(roster.getByText(student.name)).toBeVisible();
    await expect(roster.getByText('1/30 enrolled')).toBeVisible();

    // The roster count on the row reflects the enrollment after a reload.
    await adminPage.reload();
    await expect(adminPage.locator('tr', { hasText: name }).getByRole('cell', { name: '1/30' })).toBeVisible();
  });
});
