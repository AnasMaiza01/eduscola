import { test, expect } from '../fixtures/auth';
import { selectByText } from '../utils/ui';
import { api, login } from '../utils/api';
import { ADMIN_EMAIL, PASSWORD } from '../utils/env';

/**
 * REAL GAP FOUND (not fixed here, flagged for product follow-up): like
 * Student, packages/contracts/src/role.ts's DEFAULT_ROLE_PERMISSIONS.Parent.view
 * does NOT include the plain 'documents' feature — only every OTHER sibling
 * module (grades/attendance/transcripts/classes/exams/competency/student-payments)
 * is granted by default. A fresh Parent account cannot see /dashboard/documents
 * out of the box. Granted directly here (mirrors documents.spec.ts's own fix)
 * so the scoping behaviour can still be exercised.
 */
async function grantDocumentsView(roleName: 'Student' | 'Parent'): Promise<void> {
  const { token } = await login(ADMIN_EMAIL, PASSWORD);
  const { roles } = await api<{ roles: { id: string; name: string; permissions: { view: string[]; write: string[] } | null }[] }>('/roles', { token });
  const role = roles.find((r) => r.name === roleName);
  if (role && !(role.permissions?.view ?? []).includes('documents')) {
    await api(`/roles/${role.id}`, {
      method: 'PATCH',
      token,
      body: {
        permissions: {
          view: [...(role.permissions?.view ?? []), 'documents'],
          write: role.permissions?.write ?? [],
        },
      },
    });
  }
}

test.describe('parents administration', () => {
  test.beforeAll(async () => {
    await grantDocumentsView('Parent');
  });

  test('Admin sees the seeded parent, links a second child, then unlinks one', async ({ adminPage, seedData }) => {
    await adminPage.goto('/dashboard/parents');
    // Parents is now the "Parents" tab of Scolarité, not its own route.
    await expect(adminPage).toHaveURL(/\/dashboard\/scolarite\?tab=parents$/);
    await expect(adminPage.getByRole('heading', { name: 'Parents', level: 1 })).toBeVisible();

    const row = adminPage.locator('tr', { hasText: seedData.parent.email });
    await expect(row).toBeVisible();
    await expect(row.getByRole('cell', { name: seedData.parent.name })).toBeVisible();

    // --- open the detail page and manage children --------------------------
    await row.click();
    await expect(adminPage).toHaveURL(new RegExp(`/dashboard/parents/${seedData.parent.id}$`));
    await expect(adminPage.getByRole('heading', { name: seedData.parent.name, level: 1 })).toBeVisible();
    // Children live on their own tab of the record (shared profile layout).
    await adminPage.getByRole('button', { name: /^Children \(/ }).click();
    // The one child the seed linked (Sami Student).
    const firstChild = seedData.students[0];
    const secondChild = seedData.students[1];
    await expect(adminPage.getByText(firstChild.name)).toBeVisible();

    // Link a second child. Scoped to the select containing the "Link another
    // child…" placeholder option — an unscoped adminPage.locator('select')
    // can also match the header's academic-year picker on some tenants.
    const linkSelect = adminPage.locator('select').filter({ has: adminPage.locator('option', { hasText: 'Link another child' }) });
    await selectByText(linkSelect, secondChild.name);
    // exact: true — 'Link' is (case-insensitively) a substring of the row's
    // "Unlink this child" button too, making an unanchored match ambiguous.
    await adminPage.getByRole('button', { name: 'Link', exact: true }).click();
    await expect(adminPage.getByText(secondChild.name)).toBeVisible();
    await expect(adminPage.getByRole('heading', { name: 'Children (2)' })).toBeVisible();

    // Unlink the second child — allowed now, since one child remains after.
    const secondRow = adminPage.locator('li', { hasText: secondChild.name });
    await secondRow.getByTitle('Unlink this child').click();
    await expect(adminPage.getByRole('heading', { name: 'Children (1)' })).toBeVisible();
    await expect(adminPage.getByText(secondChild.name)).toHaveCount(0);
  });

  test('a Manager reaches Parents via Scolarité (StaffOnly, same as Admin)', async ({ managerPage }) => {
    // Parents is a tab of Scolarité now, not its own sidebar link — Manager
    // reaches it exactly like Admin does, via /dashboard/scolarite.
    await managerPage.goto('/dashboard/parents');
    await expect(managerPage).toHaveURL(/\/dashboard\/scolarite\?tab=parents$/);
    await expect(managerPage.getByRole('heading', { name: 'Parents', level: 1 })).toBeVisible();
  });

  test('the Parent portal shows only the linked child\'s data, across every module', async ({ parentPage, seedData }) => {
    // seedData.parent is linked to seedData.students[0] (Sami) only.
    await parentPage.goto('/dashboard/grades');
    await expect(parentPage.getByRole('heading', { name: "My Children's Grades", level: 1 })).toBeVisible();
    // The seeded exam grade (12) for Sami, via classes[0].
    await expect(parentPage.getByRole('cell', { name: 'exam' }).first()).toBeVisible();

    await parentPage.goto('/dashboard/attendance');
    await expect(parentPage.getByRole('heading', { name: "My Children's Attendance", level: 1 })).toBeVisible();
    // No attendance was seeded — either an empty state or a table renders, both
    // prove the page loaded scoped data rather than crashing/permission-banner.
    const table = parentPage.getByRole('columnheader');
    const empty = parentPage.getByText(/no attendance/i);
    await expect(table.or(empty).first()).toBeVisible();

    await parentPage.goto('/dashboard/payments');
    await expect(parentPage.getByRole('heading', { name: "My Children's Payments", level: 1 })).toBeVisible();
    // The seeded "Term 1 tuition" payment belongs to Sami.
    await expect(parentPage.getByText('Term 1 tuition')).toBeVisible();
    // Lina's "Lab fee" payment must NOT be visible — that's a different child.
    await expect(parentPage.getByText('Lab fee')).toHaveCount(0);

    await parentPage.goto('/dashboard/documents');
    await expect(parentPage.getByRole('heading', { name: "My Children's Documents", level: 1 })).toBeVisible();
    await expect(parentPage.getByText(seedData.documentType.name)).toBeVisible();
  });
});
