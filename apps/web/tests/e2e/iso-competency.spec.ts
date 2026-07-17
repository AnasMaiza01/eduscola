import { test, expect } from '../fixtures/auth';
import { closeOverlay, fieldByLabel, selectByText } from '../utils/ui';

/**
 * ISO 21001 + competencies (both Admin-only, enterprise tier — the seed puts
 * the test tenant on enterprise so these routes are unlocked).
 */
const stamp = () => `${Date.now()}`.slice(-6);

test.describe('ISO + competencies', () => {
  test('create an ISO requirement → it appears in the list', async ({ adminPage }) => {
    const s = stamp();
    const clause = `9.${s.slice(-2)}`;
    const title = `UI Requirement ${s}`;

    await adminPage.goto('/dashboard/iso');
    await expect(adminPage.getByRole('heading', { name: 'ISO 21001', level: 1 })).toBeVisible();
    await adminPage.getByRole('button', { name: 'requirements' }).click();
    await adminPage.getByRole('button', { name: 'Add Requirement' }).click();

    const modal = adminPage.locator('div.fixed.inset-0.z-50');
    await expect(modal.getByRole('heading', { name: 'Add requirement' })).toBeVisible();
    await fieldByLabel(modal, 'Clause').fill(clause);
    await fieldByLabel(modal, 'Title').fill(title);
    // The Evidence repeater has its own "Add" — the submit is the last one.
    await modal.getByRole('button', { name: 'Add', exact: true }).last().click();

    const row = adminPage.locator('tr', { hasText: title });
    await expect(row).toBeVisible();
    await expect(row.getByRole('cell', { name: clause })).toBeVisible();

    await adminPage.reload();
    await adminPage.getByRole('button', { name: 'requirements' }).click();
    await expect(adminPage.getByRole('cell', { name: title })).toBeVisible();
  });

  test('create a competency, map it to a course, then assess a student', async ({ adminPage, seedData }) => {
    const s = stamp();
    const code = `UIC${s}`;
    const name = `UI Competency ${s}`;
    const course = seedData.courses[0];
    const student = seedData.students[1];

    await adminPage.goto('/dashboard/competencies');
    await expect(adminPage.getByRole('heading', { name: 'Competencies', level: 1 })).toBeVisible();
    await adminPage.getByRole('button', { name: 'Add Competency' }).click();

    const modal = adminPage.locator('div.fixed.inset-0.z-50');
    await expect(modal.getByRole('heading', { name: 'Add competency' })).toBeVisible();
    await fieldByLabel(modal, 'Code').fill(code);
    await fieldByLabel(modal, 'Name').fill(name);
    await modal.getByRole('button', { name: 'Add', exact: true }).last().click();

    const row = adminPage.locator('tr', { hasText: code });
    await expect(row).toBeVisible();

    // --- map it to a course (checkbox saves immediately, no submit) --------
    await row.getByRole('button', { name: 'Courses' }).click();
    const mapping = adminPage.locator('div.fixed.inset-0.z-50');
    await expect(mapping.getByRole('heading', { name: `Map courses — ${code}` })).toBeVisible();
    const courseLabel = mapping.locator('label', { hasText: course.name });
    // The checkbox is driven by the server round-trip (no local optimistic
    // state), so click and wait for the refreshed state rather than check().
    await courseLabel.getByRole('checkbox').click();
    await expect(courseLabel.getByRole('checkbox')).toBeChecked({ timeout: 10_000 });
    await closeOverlay(mapping);

    // The mapping survives a reload → it reached the server.
    await adminPage.reload();
    await adminPage.locator('tr', { hasText: code }).getByRole('button', { name: 'Courses' }).click();
    const reopened = adminPage.locator('div.fixed.inset-0.z-50');
    await expect(reopened.locator('label', { hasText: course.name }).getByRole('checkbox')).toBeChecked();
    await closeOverlay(reopened);

    // --- assess a student --------------------------------------------------
    await adminPage.getByRole('button', { name: 'Assess Students' }).click();
    await selectByText(adminPage.locator('select').first(), student.name);

    const assessRow = adminPage.locator('tr', { hasText: code });
    await expect(assessRow).toBeVisible();
    await assessRow.locator('select').selectOption('advanced');

    // Persisted: reload, re-pick the student, the level is still advanced.
    await adminPage.reload();
    await adminPage.getByRole('button', { name: 'Assess Students' }).click();
    await selectByText(adminPage.locator('select').first(), student.name);
    await expect(adminPage.locator('tr', { hasText: code }).locator('select')).toHaveValue('advanced');
  });
});
