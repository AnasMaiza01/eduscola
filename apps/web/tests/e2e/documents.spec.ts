import { readFileSync } from 'fs';
import { join } from 'path';
import { test, expect } from '../fixtures/auth';
import { api, login } from '../utils/api';
import { ADMIN_EMAIL, PASSWORD, REPO_ROOT } from '../utils/env';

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
    await expect(row).toContainText('Requested');
    // requiresSignature: true and no signedBy yet.
    await expect(row).toContainText('awaiting parent signature');

    await row.getByRole('button', { name: 'Mark ready' }).click();
    await expect(adminPage.locator('tr', { hasText: seedData.documentType.name })).toContainText('ready');

    await adminPage.locator('tr', { hasText: seedData.documentType.name }).getByRole('button', { name: 'Mark delivered' }).click();
    await expect(adminPage.locator('tr', { hasText: seedData.documentType.name })).toContainText('delivered');
  });

  test('requests are paginated and staff can open the student profile', async ({ adminPage, seedData }) => {
    const { token } = await login(ADMIN_EMAIL, PASSWORD);
    const name = `Pagination document type ${Date.now()}`;
    const { type } = await api<{ type: { id: string } }>('/documents/types', {
      method: 'POST',
      token,
      body: { name },
    });

    try {
      for (let index = 0; index < 21; index++) {
        await api('/documents/requests', {
          method: 'POST',
          token,
          body: { studentId: seedData.students[0].id, typeId: type.id, notes: `${name} ${index}` },
        });
      }

      await adminPage.goto('/dashboard/documents');
      await adminPage.getByRole('tab', { name: 'Requests' }).click();
      const requestRows = adminPage.locator('tbody tr');
      await expect(requestRows).toHaveCount(20);
      await expect(requestRows.first().getByRole('link')).toHaveAttribute(
        'href',
        `/dashboard/students/${seedData.students[0].id}`,
      );

      await adminPage.getByRole('button', { name: 'Next' }).click();
      await expect(adminPage.getByText(/Page 2 of/)).toBeVisible();
      const pageTwoCount = await requestRows.count();
      expect(pageTwoCount).toBeGreaterThan(0);
      expect(pageTwoCount).toBeLessThanOrEqual(20);
    } finally {
      await api(`/documents/types/${type.id}`, { method: 'DELETE', token });
    }
  });

  test('inactive types are hidden from the active catalogue unless requested', async ({ adminPage }) => {
    const { token } = await login(ADMIN_EMAIL, PASSWORD);
    const name = `Legacy document type ${Date.now()}`;
    const { type } = await api<{ type: { id: string } }>('/documents/types', {
      method: 'POST',
      token,
      body: { name, isActive: false },
    });

    try {
      await adminPage.goto('/dashboard/documents');
      await adminPage.getByRole('tab', { name: 'Document types' }).click();
      await expect(adminPage.getByRole('row', { name: new RegExp(name) })).toHaveCount(0);
      await adminPage.getByRole('button', { name: /Show inactive types/ }).click();
      await expect(adminPage.getByRole('row', { name: new RegExp(name) })).toContainText('(inactive)');
    } finally {
      await api(`/documents/types/${type.id}`, { method: 'DELETE', token });
    }
  });

  test('template placeholders open in a modal instead of stretching the table', async ({ adminPage }) => {
    const { token } = await login(ADMIN_EMAIL, PASSWORD);
    const name = `Placeholder list ${Date.now()}`;
    const { type } = await api<{ type: { id: string } }>('/documents/types', {
      method: 'POST',
      token,
      body: { name },
    });

    try {
      await adminPage.goto('/dashboard/documents');
      await adminPage.getByRole('tab', { name: 'Document types' }).click();
      const row = adminPage.locator('tr', { hasText: name });
      await row.locator('input[type="file"]').setInputFiles({
        name: 'Document_Recu_Paiement.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        buffer: readFileSync(join(REPO_ROOT, 'templates', 'generated', 'Document_Recu_Paiement.docx')),
      });

      const placeholderCell = row.locator('td').nth(6);
      await expect(placeholderCell.locator('button')).toBeVisible();
      const { types } = await api<{ types: { id: string; placeholders: string[] }[] }>('/documents/types', { token });
      const placeholders = types.find((entry) => entry.id === type.id)?.placeholders ?? [];
      expect(placeholders.length).toBeGreaterThan(0);

      await expect(placeholderCell).not.toContainText(placeholders[0]);
      await placeholderCell.locator('button').click();

      const dialog = adminPage.getByRole('dialog', { name });
      await expect(dialog).toBeVisible();
      for (const placeholder of placeholders) {
        await expect(dialog.getByText(placeholder, { exact: true })).toBeVisible();
      }
    } finally {
      await api(`/documents/types/${type.id}`, { method: 'DELETE', token });
    }
  });

  test("a student sees only their own request, scoped, with no manage actions", async ({ studentPage, seedData }) => {
    await studentPage.goto('/dashboard/documents');
    await expect(studentPage.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(studentPage.getByRole('tab', { name: 'Document types' })).toHaveCount(0);
    await expect(studentPage.getByRole('tab', { name: 'Generated PDFs' })).toHaveCount(0);

    const row = studentPage.locator('tr', { hasText: seedData.documentType.name });
    await expect(row).toBeVisible();
    // A Student has no @Roles('Admin','Manager') write access — no status
    // action buttons rendered for them (mayManage is false).
    await expect(row.getByRole('button', { name: /Mark ready|Mark delivered|Reject/ })).toHaveCount(0);
  });

  test('a student can download their generated request PDF only once it is ready', async ({ adminPage, studentPage, seedData }) => {
    const { token } = await login(ADMIN_EMAIL, PASSWORD);
    await api(`/documents/types/${seedData.documentType.id}`, {
      method: 'PATCH',
      token,
      body: { pdfKind: 'enrollment-certificate' },
    });
    const notes = `download-ready-${Date.now()}`;
    const { request } = await api<{ request: { id: string } }>('/documents/requests', {
      method: 'POST',
      token,
      body: { studentId: seedData.students[0].id, typeId: seedData.documentType.id, notes },
    });

    await adminPage.goto('/dashboard/documents');
    const adminRow = adminPage.locator('tr', { hasText: notes });
    await expect(adminRow.getByRole('button', { name: 'PDF' })).toBeVisible();

    await studentPage.goto('/dashboard/documents');
    let studentRow = studentPage.locator('tr', { hasText: notes });
    await expect(studentRow).toBeVisible();
    await expect(studentRow.getByRole('button', { name: 'PDF' })).toHaveCount(0);

    await api(`/documents/requests/${request.id}/status`, {
      method: 'PATCH',
      token,
      body: { status: 'ready' },
    });
    await studentPage.reload();
    studentRow = studentPage.locator('tr', { hasText: notes });
    const downloadPromise = studentPage.waitForEvent('download');
    await studentRow.getByRole('button', { name: 'PDF' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe(`document-request-${request.id}.pdf`);
  });

  test('a ready legacy attendance request shows its human-readable name and can be downloaded', async ({ studentPage, seedData }) => {
    const { token } = await login(ADMIN_EMAIL, PASSWORD);
    const { type } = await api<{ type: { id: string } }>('/documents/types', {
      method: 'POST',
      token,
      body: { name: 'attestation_presence', pdfKind: 'attendance-report' },
    });
    const notes = `legacy-attendance-${Date.now()}`;
    const { request } = await api<{ request: { id: string } }>('/documents/requests', {
      method: 'POST',
      token,
      body: { studentId: seedData.students[0].id, typeId: type.id, notes },
    });
    await api(`/documents/requests/${request.id}/status`, { method: 'PATCH', token, body: { status: 'ready' } });
    await api(`/documents/types/${type.id}`, { method: 'PATCH', token, body: { isActive: false } });

    try {
      await studentPage.goto('/dashboard/documents');
      const row = studentPage.locator('tr', { hasText: notes });
      await expect(row).toContainText('Attendance certificate');
      const downloadPromise = studentPage.waitForEvent('download');
      await row.getByRole('button', { name: 'PDF' }).click();
      const download = await downloadPromise;
      expect(download.suggestedFilename()).toBe(`document-request-${request.id}.pdf`);
    } finally {
      await api(`/documents/types/${type.id}`, { method: 'DELETE', token });
    }
  });
});
