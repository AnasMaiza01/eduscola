import { test, expect } from '../fixtures/auth';

test.describe('admissions', () => {
  test('Admin advances the seeded applicant through its status workflow', async ({ adminPage, seedData }) => {
    await adminPage.goto('/dashboard/applicants');
    await expect(adminPage.getByRole('heading', { name: 'Admissions', level: 1 })).toBeVisible();

    const row = adminPage.locator('tr', { hasText: `${seedData.applicant.firstName} ${seedData.applicant.lastName}` }).first();
    await expect(row).toBeVisible();
    await expect(row.getByText('Submitted')).toBeVisible();

    // Open the detail drawer and move it forward: submitted → under_review.
    await row.click();
    const drawer = adminPage.locator('div.fixed.inset-0.z-50');
    await expect(drawer.getByRole('heading', { name: `${seedData.applicant.firstName} ${seedData.applicant.lastName}` })).toBeVisible();
    await expect(drawer.getByRole('button', { name: 'Start review' })).toBeVisible();
    await drawer.getByRole('button', { name: 'Start review' }).click();
    await expect(drawer.getByText('Under review')).toBeVisible();

    // under_review → accepted.
    await expect(drawer.getByRole('button', { name: 'Accept applicant' })).toBeVisible();
    await drawer.getByRole('button', { name: 'Accept applicant' }).click();
    await expect(drawer.getByText('Accepted', { exact: true })).toBeVisible();
    // "Convert to student" is now enabled — but converting would create a real
    // student row and complicate the fixture, so this smoke test stops at the
    // status transition (the conversion itself is backend-owned logic, not a
    // UI-only concern).
  });

  test('a Student is redirected away from /dashboard/applicants (Admin/Manager only)', async ({ studentPage }) => {
    await studentPage.goto('/dashboard/applicants');
    await expect(studentPage).toHaveURL(/\/dashboard$/);
  });
});
