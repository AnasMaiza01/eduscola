import { test, expect } from '../fixtures/auth';
import { fieldByLabel } from '../utils/ui';

/**
 * Money journey across two roles: an Admin records a payment and marks it paid,
 * then the Student sees the updated status in their own portal.
 */
test.describe('payments', () => {
  test('admin records a payment, marks it paid, and the student sees it', async ({
    adminPage,
    studentPage,
    seedData,
  }) => {
    const student = seedData.students[0]; // == student@e2e.com
    const description = `UI Fee ${`${Date.now()}`.slice(-6)}`;

    // --- admin records it --------------------------------------------------
    await adminPage.goto('/dashboard/payments');
    await expect(adminPage.getByRole('heading', { name: 'Payments', level: 1 })).toBeVisible();
    await adminPage.getByRole('button', { name: 'Record Payment' }).click();

    const modal = adminPage.locator('div.fixed.inset-0.z-50');
    await expect(modal.getByRole('heading', { name: 'Record payment' })).toBeVisible();
    // The student field is a searchable combobox: type, then pick the option.
    await fieldByLabel(modal, 'Student').fill(student.name);
    await modal.getByRole('option', { name: student.name }).first().click();
    await fieldByLabel(modal, 'Amount').fill('99.5');
    await modal.getByPlaceholder('e.g. Term 1 tuition').fill(description);
    await modal.getByRole('button', { name: 'Record payment' }).click();

    const row = adminPage.locator('tr', { hasText: description });
    await expect(row).toBeVisible();
    await expect(row.getByText('Unpaid', { exact: true })).toBeVisible();
    await expect(row.getByRole('cell', { name: '99.50 DT' })).toBeVisible();

    // --- ...and marks it paid ---------------------------------------------
    await row.getByTitle('Mark paid').click();
    // Scope to the confirm dialog: every unpaid row also has a "Mark paid" button.
    const confirm = adminPage.locator('div.fixed.inset-0.z-50');
    await expect(confirm.getByRole('heading', { name: 'Mark as paid?' })).toBeVisible();
    await confirm.getByRole('button', { name: 'Mark paid', exact: true }).click();

    const paidRow = adminPage.locator('tr', { hasText: description });
    await expect(paidRow.getByText('Paid', { exact: true })).toBeVisible();
    // The mark-paid affordance is gone once it is paid.
    await expect(paidRow.getByTitle('Mark paid')).toHaveCount(0);

    // --- the student sees the new status ----------------------------------
    // Phase 22 removed the tabbed portal shell — Payments now lives at its own
    // route (`/dashboard/payments`, `/dashboard/student` redirects away),
    // scoped to the signed-in student server-side.
    await studentPage.goto('/dashboard/payments');
    await expect(studentPage.getByRole('heading', { name: 'My Payments', level: 1 })).toBeVisible();
    const studentRow = studentPage.locator('tr', { hasText: description });
    await expect(studentRow).toBeVisible();
    await expect(studentRow.getByText('Paid', { exact: true })).toBeVisible();
  });
});
