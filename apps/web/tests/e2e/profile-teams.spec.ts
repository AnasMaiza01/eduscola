import { test, expect } from '../fixtures/auth';
import { resetTeamsFixtureStates } from '../utils/seed';

/**
 * My Profile → the Microsoft Teams card. The fixture gives the admin an active
 * account, the teacher a failed one and the student a pending one, so every
 * branch is covered with real data rather than stubs.
 */
test.describe('profile — Teams card', () => {
  // Independent of whatever admin-users.spec did to the fixture.
  test.beforeEach(async () => {
    await resetTeamsFixtureStates();
  });

  test('an active account shows the Active badge and an Open Teams button', async ({ adminPage }) => {
    await adminPage.goto('/dashboard/profile');
    // Same anatomy as a person record: the h1 is the account's name, not a page title.
    await expect(adminPage.locator('main').getByRole('heading', { level: 1 })).toBeVisible();

    const card = adminPage.locator('section', { hasText: 'Microsoft Teams' });
    await expect(card.getByRole('heading', { name: 'Microsoft Teams' })).toBeVisible();
    await expect(card.getByText('Active', { exact: true })).toBeVisible();

    const openTeams = card.getByRole('link', { name: 'Open Teams' });
    await expect(openTeams).toBeVisible();
    await expect(openTeams).toHaveAttribute('href', 'https://teams.microsoft.com');
    await expect(openTeams).toHaveAttribute('target', '_blank');
  });

  test('a failed account shows the error and no Open Teams button', async ({ teacherPage }) => {
    await teacherPage.goto('/dashboard/profile');
    const card = teacherPage.locator('section', { hasText: 'Microsoft Teams' });

    await expect(card.getByText('Failed', { exact: true })).toBeVisible();
    await expect(card.getByText(/Provisioning failed/)).toBeVisible();
    await expect(card.getByRole('link', { name: 'Open Teams' })).toHaveCount(0);
  });

  test('the profile identity block reflects the signed-in user', async ({ studentPage }) => {
    await studentPage.goto('/dashboard/profile');
    // Scope to <main>: the shell header also renders the email in a profile
    // link that is hidden below the 2xl breakpoint.
    const main = studentPage.locator('main');
    await expect(main.getByText('student@e2e.com').first()).toBeVisible();
    await expect(main.getByText('Student', { exact: true }).first()).toBeVisible();
    // Never provisioned → Pending, and no button to open Teams.
    const card = studentPage.locator('section', { hasText: 'Microsoft Teams' });
    await expect(card.getByText('Pending', { exact: true })).toBeVisible();
    await expect(card.getByRole('link', { name: 'Open Teams' })).toHaveCount(0);
  });
});
