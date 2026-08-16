import { test, expect } from '../fixtures/auth';
import { fieldByLabel } from '../utils/ui';

/**
 * Rooms — physical locations classes take place in, now a tab of the merged
 * Planning page (/dashboard/rooms redirects to /dashboard/planning, App.tsx)
 * rather than its own route. Read is open to everyone, writes are Admin/
 * Manager only (RoomsPage.tsx `canManage`); Planning itself is StaffOnly, so
 * a Student is bounced before the page ever renders.
 */
const stamp = () => `${Date.now()}`.slice(-6);
const OVERLAY = 'div.fixed.inset-0.z-50';

test.describe('rooms', () => {
  test('the seeded room is listed, and a new one can be created, edited and deleted', async ({ adminPage, seedData }) => {
    await adminPage.goto('/dashboard/rooms');
    await expect(adminPage).toHaveURL(/\/dashboard\/planning$/);
    await adminPage.getByRole('button', { name: 'Salles' }).click();
    await expect(adminPage.getByRole('heading', { name: 'Rooms', level: 1 })).toBeVisible();
    await expect(adminPage.getByRole('cell', { name: seedData.room.name })).toBeVisible();
    await expect(adminPage.getByText(seedData.room.code)).toBeVisible();

    const s = stamp();
    const name = `UI Room ${s}`;
    const code = `UIR${s}`;

    await adminPage.getByRole('button', { name: 'Add Room' }).click();
    const modal = adminPage.locator(OVERLAY);
    await fieldByLabel(modal, 'Name').fill(name);
    await fieldByLabel(modal, 'Code').fill(code);
    await fieldByLabel(modal, 'Capacity').fill('20');
    await modal.getByRole('button', { name: 'Add room' }).click();

    const row = adminPage.locator('tr', { hasText: name });
    await expect(row).toBeVisible();
    await expect(row.getByText(code)).toBeVisible();

    // --- edit ---------------------------------------------------------------
    const renamed = `${name} Renamed`;
    await row.getByTitle('Edit').click();
    const editModal = adminPage.locator(OVERLAY);
    await expect(editModal.getByRole('heading', { name: 'Edit room' })).toBeVisible();
    await fieldByLabel(editModal, 'Name').fill(renamed);
    await editModal.getByRole('button', { name: 'Save changes' }).click();

    await expect(adminPage.locator('tr', { hasText: code }).getByRole('cell', { name: renamed })).toBeVisible();

    // --- delete ---------------------------------------------------------------
    await adminPage.locator('tr', { hasText: code }).getByTitle('Delete').click();
    const confirm = adminPage.locator(OVERLAY);
    await expect(confirm.getByRole('heading', { name: 'Delete room?' })).toBeVisible();
    await confirm.getByRole('button', { name: 'Delete', exact: true }).click();

    await expect(adminPage.locator('tr', { hasText: code })).toHaveCount(0);
  });

  test('a Student cannot reach the Rooms tab', async ({ studentPage }) => {
    await studentPage.goto('/dashboard/rooms');
    // Redirects to /dashboard/planning, then StaffOnly (App.tsx) bounces to
    // the dashboard index.
    await expect(studentPage).toHaveURL(/\/dashboard$/);
  });
});
