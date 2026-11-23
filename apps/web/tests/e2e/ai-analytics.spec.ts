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

  test('the AI assistant answers a question (provider stubbed)', async ({ adminPage }) => {
    // Never hit the real LLM: stub the gateway's answer.
    await adminPage.route('**/ai/**', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ answer: 'You have 5 students enrolled this term.', sources: [] }),
      });
    });

    await adminPage.goto('/dashboard');
    await adminPage.getByTitle('AI Assistant').click();
    await expect(adminPage.getByText("Hi! I'm your EduScola assistant.", { exact: false })).toBeVisible();

    await adminPage.getByPlaceholder('Ask a question…').fill('How many students do we have?');
    await adminPage.getByPlaceholder('Ask a question…').press('Enter');

    await expect(adminPage.getByText('You have 5 students enrolled this term.')).toBeVisible();
  });
});
