import { readFileSync } from 'fs';
import { join } from 'path';
import { test, expect } from '../fixtures/auth';
import { closeOverlay, selectByText } from '../utils/ui';
import { REPO_ROOT } from '../utils/env';

/**
 * Finance document-template picker (/dashboard/finances): an Admin picks
 * which document type wins for a given finance PDF kind when one is linked.
 * The picker card only appears once at least one active, template-bearing
 * type is linked to a FINANCE_TEMPLATE_KINDS kind — the seeded fixture type
 * has no pdfKind at all, so this spec creates its own throwaway type, uses
 * the real (Phase 34) tokenized payment-receipt template so the merge
 * engine's own placeholder extraction actually finds `{{token}}` fields
 * (a fake buffer would leave `placeholders: []`, and setDefaultForFinance
 * refuses to select a type with no usable template), and deletes the type
 * again at the end.
 *
 * Selectors: both DocumentsPage's TypeModal and FinancesPage's per-kind
 * label nest their control INSIDE the <label> (`<label><span/><select/></label>`),
 * not as a following sibling — fieldByLabel (built for the sibling pattern)
 * returns zero matches here, so this spec scopes with `label:has-text()` and
 * pulls the control out of it directly.
 */
test.describe('finances template picker', () => {
  test('an Admin picks and clears a template default, and it persists across reload', async ({ adminPage }) => {
    const typeName = `TEST Playwright Reçu ${Date.now()}`;

    // ---- 1. Create a throwaway document type linked to payment-receipt ----
    await adminPage.goto('/dashboard/documents');
    await adminPage.getByRole('button', { name: 'Document types' }).click();
    await adminPage.getByRole('button', { name: 'New type' }).click();

    const modal = adminPage.locator('div.fixed.inset-0.z-50');
    await modal.locator('label', { hasText: 'Name' }).locator('input').fill(typeName);
    await selectByText(modal.locator('label', { hasText: 'PDF template' }).locator('select'), 'payment-receipt');
    await modal.getByRole('button', { name: 'Save' }).click();
    await expect(modal).toHaveCount(0);

    const row = adminPage.locator('tr', { hasText: typeName });
    await expect(row).toBeVisible();

    // Real Phase 34 tokenized template — a fake buffer would extract zero
    // placeholders and setDefaultForFinance would refuse to select it.
    const templatePath = join(REPO_ROOT, 'templates', 'generated', 'Document_Recu_Paiement.docx');
    await row.locator('input[type="file"]').setInputFiles({
      name: 'Document_Recu_Paiement.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      buffer: readFileSync(templatePath),
    });
    // Placeholders column: real tokens found, not the "no fillable fields" fallback.
    await expect(row).not.toContainText('no fillable fields', { timeout: 15000 });

    // ---- 2. The Finances picker offers it under "Reçu de paiement" ----
    await adminPage.goto('/dashboard/finances');
    await expect(adminPage.getByRole('heading', { name: 'Modèle de document' })).toBeVisible();
    const card = adminPage.locator('section', { has: adminPage.getByRole('heading', { name: 'Modèle de document' }) });
    const receiptField = card.locator('label', { hasText: 'Reçu de paiement' });
    const receiptSelect = receiptField.locator('select');
    await expect(receiptSelect.locator('option', { hasText: typeName })).toHaveCount(1);
    await expect(receiptSelect.locator('option', { hasText: 'Modèle intégré' })).toHaveCount(1);

    // ---- 3. Selecting it flips the default and persists across reload ----
    await selectByText(receiptSelect, typeName);
    await expect(adminPage.getByRole('status')).toContainText('Modèle mis à jour');

    await adminPage.reload();
    const receiptSelectAfterReload = adminPage
      .locator('section', { has: adminPage.getByRole('heading', { name: 'Modèle de document' }) })
      .locator('label', { hasText: 'Reçu de paiement' })
      .locator('select');
    await expect(receiptSelectAfterReload.locator('option:checked')).toHaveText(new RegExp(typeName));

    // ---- 4. Clearing it back to "built-in" also persists ----
    await selectByText(receiptSelectAfterReload, 'Modèle intégré');
    await expect(adminPage.getByRole('status')).toContainText('Modèle mis à jour');
    await adminPage.reload();
    const receiptSelectFinal = adminPage
      .locator('section', { has: adminPage.getByRole('heading', { name: 'Modèle de document' }) })
      .locator('label', { hasText: 'Reçu de paiement' })
      .locator('select');
    await expect(receiptSelectFinal).toHaveValue('');

    // ---- 5. Clean up the throwaway type ----
    await adminPage.goto('/dashboard/documents');
    await adminPage.getByRole('button', { name: 'Document types' }).click();
    adminPage.once('dialog', (d) => d.accept());
    await adminPage.locator('tr', { hasText: typeName }).getByRole('button').last().click();
    await expect(adminPage.locator('tr', { hasText: typeName })).toHaveCount(0);
  });
});
