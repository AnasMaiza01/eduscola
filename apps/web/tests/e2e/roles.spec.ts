import { test, expect } from '../fixtures/auth';

const OVERLAY = 'div.fixed.inset-0.z-50';

/**
 * The permission matrix has THREE rows labelled "Documents": the plain
 * 'documents' feature (People group, gates the staff /dashboard/documents
 * route) plus the student and parent portal TABS 'portal.student.documents'/
 * 'portal.parent.documents' (their own Portal Tabs groups) — all sharing the
 * same display label by design (Phase 21 granular portal-tab permissions).
 * An unscoped getByTitle('Allow viewing Documents') is ambiguous (3 matches).
 * Scope to the named GROUP's row container first.
 */
const groupRows = (root: import('@playwright/test').Locator, group: string) =>
  root.locator(`xpath=.//p[normalize-space(text())="${group}"]/following-sibling::div[1]`);

/**
 * Roles (RBAC) — Admin-only (`AdminOnly` in App.tsx is literally
 * `role === 'Admin'`; Manager is EXCLUDED even though `moduleLabels.ts`'s
 * `ROLE_MODULES` lists Manager alongside Admin for this module — that mismatch
 * is real production behaviour, not a bug: a Manager may see "Roles" as a
 * nav-default concept, but a direct route hit still bounces them).
 */
test.describe('roles', () => {
  test('a Manager is bounced from the Roles page even though Admin and Manager share the same module set', async ({ managerPage }) => {
    await managerPage.goto('/dashboard/roles');
    await expect(managerPage).toHaveURL(/\/dashboard$/);
  });

  test('editing the Teacher role permission matrix live-updates the Teacher nav', async ({ adminPage, teacherPage }) => {
    await adminPage.goto('/dashboard/roles');
    // Roles lives in Administration → Utilisateurs & Rôles; /dashboard/roles
    // redirects straight to its "Rôles" view. "Add Role" only exists in that
    // view's content, so it doubles as proof we landed on it.
    await expect(adminPage).toHaveURL(/\/dashboard\/administration\?tab=users&view=roles$/);
    await expect(adminPage.getByRole('button', { name: 'Add Role' })).toBeVisible();

    const row = adminPage.locator('tr', { hasText: 'Teacher' });
    await expect(row).toBeVisible();
    await row.getByTitle('Edit').click();

    const modal = adminPage.locator(OVERLAY);
    await expect(modal.getByRole('heading', { name: 'Edit role — Teacher' })).toBeVisible();

    const viewBox = groupRows(modal, 'People').getByTitle('Allow viewing Documents').locator('input');
    const writeBox = groupRows(modal, 'People').getByTitle('Allow editing Documents').locator('input');
    const wasViewChecked = await viewBox.isChecked();
    const wasWriteChecked = await writeBox.isChecked();

    try {
      // Documents must be granted to start with, for the "revoke" step to mean
      // anything and for the nav assertion below to be a real before/after.
      if (!wasViewChecked) {
        await viewBox.check();
        await modal.getByRole('button', { name: 'Save changes' }).click();
        await row.getByTitle('Edit').click();
      }

      const confirmedView = groupRows(modal, 'People').getByTitle('Allow viewing Documents').locator('input');
      await expect(confirmedView).toBeChecked();
      await confirmedView.uncheck(); // toggleView also drops write (app logic)
      await modal.getByRole('button', { name: 'Save changes' }).click();
      await expect(modal).toHaveCount(0);

      // The Teacher's nav — reloaded fresh, not baked into the JWT — loses the
      // Documents item now that the role no longer grants it.
      await teacherPage.goto('/dashboard');
      await expect(teacherPage.getByRole('link', { name: /Documents/ })).toHaveCount(0);
      await teacherPage.goto('/dashboard/documents');
      // FeatureGate paints a permissions banner, not a crash, for a module the
      // role no longer grants.
      await expect(teacherPage.getByRole('heading', { name: 'Documents', level: 1 })).toHaveCount(0);
    } finally {
      // Restore exactly what was there before, so no other spec in this shared
      // tenant sees a Teacher with different access than the seed intended.
      await adminPage.goto('/dashboard/roles');
      await adminPage.locator('tr', { hasText: 'Teacher' }).getByTitle('Edit').click();
      const restoreModal = adminPage.locator(OVERLAY);
      const restoreView = groupRows(restoreModal, 'People').getByTitle('Allow viewing Documents').locator('input');
      const restoreWrite = groupRows(restoreModal, 'People').getByTitle('Allow editing Documents').locator('input');
      if ((await restoreView.isChecked()) !== wasViewChecked) await restoreView.setChecked(wasViewChecked);
      if ((await restoreWrite.isChecked()) !== wasWriteChecked) await restoreWrite.setChecked(wasWriteChecked);
      await restoreModal.getByRole('button', { name: 'Save changes' }).click();
      await expect(restoreModal).toHaveCount(0);
    }
  });
});
