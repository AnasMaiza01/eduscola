import { test, expect } from '../fixtures/auth';

test.describe('internships', () => {
  test('Admin sees the seeded internship, opens its sheet and evaluates it', async ({ adminPage, seedData }) => {
    // The Admin's own space is Validations; its "Files" screen lists every internship.
    await adminPage.goto('/dashboard/internships');
    await expect(adminPage).toHaveURL(/\/dashboard\/internships\/validations\/queue$/);
    await adminPage.getByRole('link', { name: 'Files' }).click();
    await expect(adminPage.getByRole('heading', { name: 'Internships', level: 1 })).toBeVisible();

    // Rows are keyed by student/company, not the internship id — locate by the
    // seeded student's name instead (unique in this fixture).
    const studentName = seedData.students[0].name;
    const internshipRow = adminPage.locator('tr', { hasText: studentName });
    await expect(internshipRow).toBeVisible();
    await expect(internshipRow.getByText('Acme Corp')).toBeVisible();

    // --- the internship sheet: timeline, next step, actions, history --------------
    await internshipRow.click();
    const sheet = adminPage.getByRole('dialog');
    await expect(sheet.getByRole('list', { name: 'Internship progress' })).toBeVisible();
    await expect(sheet.getByRole('region', { name: 'History' })).toBeVisible();

    // --- evaluation (a stage with no configured type carries no requirements) ------
    await sheet.getByRole('button', { name: 'Evaluate' }).click();
    const modal = adminPage.locator('div.fixed.inset-0.z-50').last();
    await expect(modal.getByRole('heading', { name: 'Evaluate internship' })).toBeVisible();
    await modal.getByLabel('Grade (/20)').fill('16');
    await modal.getByRole('button', { name: 'Save evaluation' }).click();

    await expect(sheet.getByText('16 / 20')).toBeVisible();
  });

  test('a Teacher lands on the supervision desk, not on the school-wide list', async ({ teacherPage }) => {
    await teacherPage.goto('/dashboard/internships');
    // Teachers hold `internships` (view + write) by default so they can supervise the stages
    // they are ASSIGNED to; the API never returns, or lets them change, any other.
    await expect(teacherPage.getByRole('heading', { name: 'My supervisions', level: 1 })).toBeVisible();
  });

  test('a Student sees their own internships page with the declare button', async ({ studentPage }) => {
    await studentPage.goto('/dashboard/internships');
    await expect(studentPage.getByRole('heading', { name: 'Internships', level: 1 })).toBeVisible();
    await expect(studentPage.getByRole('button', { name: 'Declare an internship' })).toBeVisible();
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
