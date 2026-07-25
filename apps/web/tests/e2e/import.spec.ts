import { test, expect } from '../fixtures/auth';

/**
 * Bulk data import (/dashboard/import, Admin-only). A `name,email` CSV scores
 * highest against the "students" heuristic (apps/gateway/src/import/import.controller.ts
 * ENTITY_FIELDS — name+email are both required+synonym-matched), so it is
 * auto-suggested with no manual entity pick needed.
 */
test.describe('data import', () => {
  test('upload a small students CSV → analyze → execute', async ({ adminPage }) => {
    const stamp = Date.now().toString().slice(-6);
    const csv = [
      'name,email',
      `Import Test One ${stamp},import1.${stamp}@e2e.com`,
      `Import Test Two ${stamp},import2.${stamp}@e2e.com`,
    ].join('\n');

    await adminPage.goto('/dashboard/import');
    await expect(adminPage.getByRole('heading', { name: 'Data Import', level: 1 })).toBeVisible();

    await adminPage.locator('input[type="file"]').setInputFiles({
      name: 'students.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(csv),
    });

    // Scoped to the summary paragraph's fuller text — a plain "2 rows" also
    // matches the "Import 2 rows" button below it (strict-mode violation).
    await expect(adminPage.getByText('columns: name, email')).toBeVisible({ timeout: 10_000 });
    // Auto-suggested as "students" (name+email are both required fields there).
    const entitySelect = adminPage.locator('label', { hasText: 'Import as' }).locator('select');
    await expect(entitySelect).toHaveValue('students');

    await adminPage.getByRole('button', { name: /Import 2 rows/ }).click();
    await expect(adminPage.getByText('Imported 2 of 2 students')).toBeVisible({ timeout: 10_000 });

    // The imported rows are real student records now.
    await adminPage.goto('/dashboard/students');
    await expect(adminPage.getByRole('cell', { name: `Import Test One ${stamp}` })).toBeVisible();
  });

  test('a Manager is redirected away (Admin-only)', async ({ managerPage }) => {
    await managerPage.goto('/dashboard/import');
    await expect(managerPage).toHaveURL(/\/dashboard$/);
  });
});
