import { test, expect } from '../fixtures/auth';
import { fieldByLabel, selectByText } from '../utils/ui';

/**
 * Programs (filières) — academic tracks. No StaffOnly/AdminOnly wrapper at the
 * router level; the route is behind `FeatureGate feature="programs"` only, so
 * (unlike Rooms/Calendar) there is no dedicated role-block test here — that
 * class of check belongs to the deep tier's role/route matrix.
 */
const stamp = () => `${Date.now()}`.slice(-6);
const OVERLAY = 'div.fixed.inset-0.z-50';

test.describe('programs', () => {
  test('the seeded program is listed, and a new one can be created and edited', async ({ adminPage, seedData }) => {
    await adminPage.goto('/dashboard/programs');
    await expect(adminPage.getByRole('heading', { name: 'Programs', level: 1 })).toBeVisible();
    // getByRole('cell', ...) rather than a page-wide getByText: the program
    // code "BSC" is (case-insensitively) a substring of the sidebar's
    // "Subscription" nav link ("Su-BSC-ription"), making an unscoped text
    // match ambiguous.
    await expect(adminPage.getByRole('cell', { name: seedData.program.code, exact: true })).toBeVisible();
    await expect(adminPage.getByRole('cell', { name: seedData.program.name })).toBeVisible();

    const s = stamp();
    const name = `UI Program ${s}`;
    const code = `UIP${s}`;

    await adminPage.getByRole('button', { name: 'Add Program' }).click();
    const modal = adminPage.locator(OVERLAY);
    await fieldByLabel(modal, 'Name').fill(name);
    await fieldByLabel(modal, 'Code').fill(code);
    await fieldByLabel(modal, 'Duration (years)').fill('4');
    await selectByText(fieldByLabel(modal, 'Grade formula'), 'CC 50');
    await modal.getByRole('button', { name: 'Create program' }).click();

    const row = adminPage.locator('tr', { hasText: code });
    await expect(row).toBeVisible();
    await expect(row.getByRole('cell', { name })).toBeVisible();
    await expect(row.getByRole('cell', { name: '4 yr' })).toBeVisible();

    // --- edit -----------------------------------------------------------------
    const renamed = `${name} Renamed`;
    await row.getByTitle('Edit').click();
    const editModal = adminPage.locator(OVERLAY);
    await expect(editModal.getByRole('heading', { name: 'Edit program' })).toBeVisible();
    await fieldByLabel(editModal, 'Name').fill(renamed);
    await editModal.getByRole('button', { name: 'Save changes' }).click();

    await expect(adminPage.locator('tr', { hasText: code }).getByRole('cell', { name: renamed })).toBeVisible();
  });
});
