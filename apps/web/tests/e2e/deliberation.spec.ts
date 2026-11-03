import { test, expect } from '../fixtures/auth';
import { selectByText } from '../utils/ui';

/**
 * Jury deliberation (/dashboard/deliberation, Admin-only — AdminOnly wraps
 * FeatureGate in App.tsx, so a Manager is redirected even though the 'grades'
 * feature itself is unlocked for them). seedData.classes[0] ("Algebra I —
 * Group A") has 4 students with exam grades (12,13,14,15) already seeded.
 */
test.describe('deliberation', () => {
  test('compute results for a class, save the PV, and validate it', async ({ adminPage, seedData }) => {
    const klass = seedData.classes[0];

    await adminPage.goto('/dashboard/deliberation');
    await expect(adminPage.getByRole('heading', { name: 'Deliberation', level: 1 })).toBeVisible();
    await expect(adminPage.getByRole('combobox', { name: 'Semester' })).toHaveCount(0);

    await selectByText(adminPage.locator('select').first(), klass.name);
    await adminPage.getByRole('button', { name: 'Compute' }).click();

    // At least one seeded student shows a computed final average.
    const student = seedData.students[0];
    const row = adminPage.locator('tr', { hasText: student.name });
    await expect(row).toBeVisible({ timeout: 10_000 });

    // A "Print PV" button is offered once a class is selected (does not
    // require Compute to have been pressed, and doesn't need a seating plan
    // unlike Émargement).
    await expect(adminPage.getByRole('button', { name: 'Print PV' })).toBeVisible();

    await adminPage.getByRole('button', { name: 'Save PV snapshot' }).click();
    const saved = adminPage.locator('li', { hasText: /^PV #/ }).first();
    await expect(saved).toBeVisible();
    // validate() gates on a native window.confirm() — Playwright auto-dismisses
    // dialogs unless a handler is registered, so without this the click would
    // silently no-op.
    adminPage.once('dialog', (d) => d.accept());
    await saved.getByRole('button', { name: 'Validate PV' }).click();
    await expect(saved.getByText('PV validated')).toBeVisible();
  });

  test('a Manager is redirected away (AdminOnly, not just feature-gated)', async ({ managerPage }) => {
    await managerPage.goto('/dashboard/deliberation');
    await expect(managerPage).toHaveURL(/\/dashboard$/);
  });
});
