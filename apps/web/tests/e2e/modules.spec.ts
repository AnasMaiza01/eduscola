import { test, expect } from '../fixtures/auth';
import { fieldByLabel, selectByText } from '../utils/ui';

/**
 * Modules (unités d'enseignement) — groups of courses within a program.
 * Depends on a program existing (the seed's `program`) since a module always
 * belongs to one. No StaffOnly/AdminOnly wrapper — behind `FeatureGate
 * feature="modules"` only, so no dedicated role-block test here (see the deep
 * tier's role/route matrix for that class of check).
 */
const stamp = () => `${Date.now()}`.slice(-6);
const OVERLAY = 'div.fixed.inset-0.z-50';

test.describe('modules', () => {
  test('a module can be created against the seeded program, then edited', async ({ adminPage, seedData }) => {
    const s = stamp();
    const name = `UI Module ${s}`;
    const code = `UIM${s}`;

    await adminPage.goto('/dashboard/modules');
    await expect(adminPage.getByRole('heading', { name: 'Modules', level: 1 })).toBeVisible();

    await adminPage.getByRole('button', { name: 'Add Module' }).click();
    const modal = adminPage.locator(OVERLAY);
    await selectByText(fieldByLabel(modal, 'Program'), seedData.program.code);
    await fieldByLabel(modal, 'Name').fill(name);
    await fieldByLabel(modal, 'Code').fill(code);
    await fieldByLabel(modal, 'Semester').fill('2');
    await fieldByLabel(modal, 'Credits').fill('5');
    await modal.getByRole('button', { name: 'Create module' }).click();

    const row = adminPage.locator('tr', { hasText: code });
    await expect(row).toBeVisible();
    await expect(row.getByRole('cell', { name: seedData.program.name })).toBeVisible();
    await expect(row.getByRole('cell', { name: 'S2' })).toBeVisible();

    // --- edit -------------------------------------------------------------
    const renamed = `${name} Renamed`;
    await row.getByTitle('Edit').click();
    const editModal = adminPage.locator(OVERLAY);
    await expect(editModal.getByRole('heading', { name: 'Edit module' })).toBeVisible();
    await fieldByLabel(editModal, 'Name').fill(renamed);
    await editModal.getByRole('button', { name: 'Save changes' }).click();

    await expect(adminPage.locator('tr', { hasText: code }).getByRole('cell', { name: renamed })).toBeVisible();
  });
});
