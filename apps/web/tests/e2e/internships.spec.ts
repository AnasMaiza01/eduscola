import { test, expect } from '../fixtures/auth';

test.describe('internships', () => {
  test('Admin sees the seeded internship, marks its report submitted, then evaluates it', async ({ adminPage, seedData }) => {
    await adminPage.goto('/dashboard/internships');
    await expect(adminPage.getByRole('heading', { name: 'Internships', level: 1 })).toBeVisible();

    // Rows are keyed by student/company, not the internship id — locate by the
    // seeded student's name instead (unique in this fixture).
    const studentName = seedData.students[0].name;
    const internshipRow = adminPage.locator('tr', { hasText: studentName });
    await expect(internshipRow).toBeVisible();
    await expect(internshipRow.getByText('Acme Corp')).toBeVisible();

    // --- report ------------------------------------------------------------
    await internshipRow.getByRole('button', { name: 'Mark submitted' }).click();
    await expect(internshipRow.getByText('Submitted')).toBeVisible();

    // --- evaluation ----------------------------------------------------------
    await internshipRow.getByRole('button', { name: 'Evaluate' }).click();
    const modal = adminPage.locator('div.fixed.inset-0.z-50');
    await expect(modal.getByRole('heading', { name: 'Evaluate internship' })).toBeVisible();
    await modal.getByLabel('Grade (/20)').fill('16');
    await modal.getByRole('button', { name: 'Save evaluation' }).click();

    await expect(internshipRow.getByText('16/20')).toBeVisible();
  });

  test("a Teacher (without the 'internships' view permission by default) sees an access-denied page, not the internship list", async ({ teacherPage }) => {
    await teacherPage.goto('/dashboard/internships');
    // Teacher's DEFAULT_ROLE_PERMISSIONS view list does not include
    // 'internships' — the tenant is enterprise-tier (which DOES unlock the
    // feature), so this is a role-permission denial (AccessDenied), not an
    // upgrade prompt.
    await expect(teacherPage.getByRole('heading', { name: 'access to Internships' })).toBeVisible();
  });

  test('deactivating the internships plugin removes its navbar entry', async ({ adminPage }) => {
    await adminPage.goto('/dashboard/administration?tab=marketplace');
    await adminPage.getByRole('tab', { name: /Installed plugins/ }).click();
    await adminPage.getByPlaceholder('Search plugins').fill('internships');

    const plugin = adminPage.locator('article').filter({
      has: adminPage.getByRole('heading', { name: 'Internships', exact: true }),
    });
    await expect(plugin).toBeVisible();

    adminPage.once('dialog', (dialog) => dialog.accept());
    await plugin.getByRole('button', { name: 'Deactivate' }).click();
    try {
      await expect(adminPage.getByRole('link', { name: 'Internships', exact: true })).toHaveCount(0);
    } finally {
      await plugin.getByRole('button', { name: 'Activate' }).click();
      await expect(adminPage.getByRole('link', { name: 'Internships', exact: true })).toBeVisible();
    }
  });
});
