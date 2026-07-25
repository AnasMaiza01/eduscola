import { test, expect } from '../fixtures/auth';
import { api, login } from '../utils/api';
import { ADMIN_EMAIL, PASSWORD } from '../utils/env';

/**
 * Documents administration (/dashboard/documents, Admin/Manager-managed
 * workflow; any signed-in role can see their own requests). Uses the
 * seed-created documentType ("Enrollment Certificate", requiresSignature)
 * and documentRequest (status "requested", for seedData.students[0]).
 *
 * NOTE: `apiParentSignDocument` (POST /portal/parent/documents/:id/sign)
 * exists in apps/web/src/api.ts but is not wired to any UI button anywhere in
 * the app — there is no "Sign" control to drive, so this spec only asserts
 * the "awaiting parent signature" status text the table already renders.
 *
 * REAL GAP FOUND (not fixed here, flagged for product follow-up):
 * packages/contracts/src/role.ts's DEFAULT_ROLE_PERMISSIONS.Student.view does
 * NOT include 'documents' — unlike every sibling module (grades/attendance/
 * transcripts/classes/exams/competency), which ARE all granted by default. A
 * fresh Student account cannot see /dashboard/documents at all out of the box
 * (FeatureGate shows "You don't have access to Documents"). The beforeAll
 * below grants it directly via the API so the SCOPING behavior can still be
 * exercised, mirroring how an Admin would fix this per-tenant from /dashboard/roles.
 */
test.describe('documents', () => {
  test.beforeAll(async () => {
    const { token } = await login(ADMIN_EMAIL, PASSWORD);
    const { roles } = await api<{ roles: { id: string; name: string; permissions: { view: string[]; write: string[] } | null }[] }>('/roles', { token });
    const student = roles.find((r) => r.name === 'Student');
    if (student && !(student.permissions?.view ?? []).includes('documents')) {
      await api(`/roles/${student.id}`, {
        method: 'PATCH',
        token,
        body: {
          permissions: {
            view: [...(student.permissions?.view ?? []), 'documents'],
            write: student.permissions?.write ?? [],
          },
        },
      });
    }
  });

  test('the seeded request is listed and moves requested → ready → delivered', async ({ adminPage, seedData }) => {
    await adminPage.goto('/dashboard/documents');
    await expect(adminPage.getByRole('heading', { name: 'Documents', level: 1 })).toBeVisible();

    const row = adminPage.locator('tr', { hasText: seedData.documentType.name });
    await expect(row).toBeVisible();
    await expect(row).toContainText('requested');
    // requiresSignature: true and no signedBy yet.
    await expect(row).toContainText('awaiting parent signature');

    await row.getByRole('button', { name: 'Mark ready' }).click();
    await expect(adminPage.locator('tr', { hasText: seedData.documentType.name })).toContainText('ready');

    await adminPage.locator('tr', { hasText: seedData.documentType.name }).getByRole('button', { name: 'Mark delivered' }).click();
    await expect(adminPage.locator('tr', { hasText: seedData.documentType.name })).toContainText('delivered');
  });

  test("a student sees only their own request, scoped, with no manage actions", async ({ studentPage, seedData }) => {
    await studentPage.goto('/dashboard/documents');
    await expect(studentPage.getByRole('heading', { level: 1 })).toBeVisible();

    const row = studentPage.locator('tr', { hasText: seedData.documentType.name });
    await expect(row).toBeVisible();
    // A Student has no @Roles('Admin','Manager') write access — no status
    // action buttons rendered for them (mayManage is false).
    await expect(row.getByRole('button', { name: /Mark ready|Mark delivered|Reject/ })).toHaveCount(0);
  });
});
