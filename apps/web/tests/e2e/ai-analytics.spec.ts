import { test, expect } from '../fixtures/auth';

/**
 * Analytics, global search and the AI assistant (all enterprise/`ai`-gated).
 *
 * The AI answer is stubbed with page.route() so the suite never calls the Claude API:
 * the run must not depend on an external service being reachable, or on a key.
 * Analytics + search hit the real backend — they are plain bus aggregations.
 */
test.describe('analytics, search + AI', () => {
  test('the dashboard carries the analytics charts (the Analytics page is retired)', async ({ adminPage }) => {
    // The old URL still lands somewhere useful for bookmarks.
    await adminPage.goto('/dashboard/analytics');
    await expect(adminPage).toHaveURL(/\/dashboard$/);

    // The fixture tenant is enterprise, so the `ai`-gated section renders.
    const section = adminPage.getByRole('region', { name: /Insights/ });
    await expect(section).toBeVisible();
    await expect(section.getByText(/Grade distribution/)).toBeVisible();
    await expect(section.getByText(/Attendance/)).toBeVisible();
    await expect(section.getByText('New students over time')).toBeVisible();
    await expect(section.getByRole('button', { name: 'Export CSV' })).toBeVisible();

    // No sidebar entry points at the removed page any more.
    await expect(adminPage.locator('aside a[href="/dashboard/analytics"]')).toHaveCount(0);
  });

  test('global search returns results from the seeded data', async ({ adminPage, seedData }) => {
    await adminPage.goto('/dashboard');
    const search = adminPage.getByPlaceholder('Search…');
    await expect(search).toBeVisible();

    // Needs ≥2 chars, debounced 300ms.
    await search.fill(seedData.students[1].name.split(' ')[0]);
    const results = adminPage.getByText(seedData.students[1].name, { exact: false });
    await expect(results.first()).toBeVisible();
  });

  test('the assistant sidebar answers, shows what it did, and a change waits for approval (backend stubbed)', async ({ adminPage }) => {
    // Never hit the real LLM, and never change data: /ai/assistant/* is stubbed.
    const action = {
      id: '7', conversationId: '3', tool: 'student_update', title: 'Update a student file', titleFr: 'Modifier la fiche d’un étudiant',
      summary: 'Ada Lovelace', risk: 'medium', status: 'pending',
      changes: [{ label: 'Nationality', labelFr: 'Nationalité', before: 'French', after: 'British' }],
      confirmationCode: null, error: null, createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(), decidedAt: null,
    };
    let approvals = 0;
    await adminPage.route('**/ai/assistant/**', async (route) => {
      const url = route.request().url();
      const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
      if (url.endsWith('/chat')) {
        return json({
          conversation: { id: '3', title: 'Nationality', updatedAt: new Date().toISOString() },
          message: {
            id: '11', role: 'assistant', text: 'The change is ready for your approval.',
            tools: [{ tool: 'students_search', title: 'Search students', ok: true }, { tool: 'student_update', title: 'Update a student file', ok: true }],
            actionIds: ['7'], createdAt: new Date().toISOString(),
          },
          actions: [action],
        });
      }
      if (url.endsWith('/actions/7/approve')) {
        approvals += 1;
        return json({ action: { ...action, status: 'executed', decidedAt: new Date().toISOString() } });
      }
      if (url.endsWith('/conversations')) return json({ conversations: [{ id: '3', title: 'Nationality', updatedAt: new Date().toISOString() }] });
      return json({ message: 'Conversation not found' }, 404);
    });

    await adminPage.goto('/dashboard');
    await adminPage.getByRole('button', { name: 'AI Assistant' }).click();
    const panel = adminPage.getByTestId('assistant-sidebar');
    await expect(panel).toBeVisible();
    // Empty state: starter prompts, and the promise that nothing changes unapproved.
    await expect(panel.getByText('I never change anything without your approval.', { exact: false })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'What can you do?' })).toBeVisible();

    await panel.getByPlaceholder('Ask a question…').fill("Change Ada's nationality to British");
    await panel.getByPlaceholder('Ask a question…').press('Enter');

    await expect(panel.getByText('The change is ready for your approval.')).toBeVisible();
    await expect(panel.getByText('Search students')).toBeVisible();
    const card = panel.getByTestId('assistant-action');
    await expect(card).toHaveAttribute('data-status', 'pending');
    await expect(card.getByText('Medium risk')).toBeVisible();
    await expect(card.getByText('French')).toBeVisible();
    await expect(card.getByText('British')).toBeVisible();
    expect(approvals, 'nothing is approved by showing the card').toBe(0);

    await card.getByRole('button', { name: 'Approve' }).click();
    await expect(card).toHaveAttribute('data-status', 'executed');
    await expect(card.getByText('Done')).toBeVisible();
    await expect(card.getByRole('button', { name: 'Approve' })).toHaveCount(0);
    expect(approvals).toBe(1);

    // The panel is a column of the page on desktop: it survives navigation.
    await adminPage.goto('/dashboard/students');
    await expect(adminPage.getByTestId('assistant-sidebar')).toBeVisible();
    await adminPage.getByTestId('assistant-sidebar').getByRole('button', { name: 'Close' }).click();
    await expect(adminPage.getByTestId('assistant-sidebar')).toHaveCount(0);
    await expect(adminPage.getByRole('button', { name: 'AI Assistant' })).toBeVisible();
  });
});
