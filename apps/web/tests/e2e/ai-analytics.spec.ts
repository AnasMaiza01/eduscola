import { test, expect } from '../fixtures/auth';

/**
 * Analytics, global search and the AI assistant (all enterprise/`ai`-gated).
 *
 * The AI answer is stubbed with page.route() so the suite never calls Mistral:
 * the run must not depend on an external service being reachable, or on a key.
 * Analytics + search hit the real backend — they are plain bus aggregations.
 */
test.describe('analytics, search + AI', () => {
  test('the analytics dashboard renders its charts', async ({ adminPage }) => {
    await adminPage.goto('/dashboard/analytics');
    await expect(adminPage.getByRole('heading', { name: 'Analytics', level: 1 })).toBeVisible();
    await expect(adminPage.getByText('Loading analytics…')).toHaveCount(0);

    // Summary tiles fed by the seeded data.
    await expect(adminPage.locator('main').getByText('Students', { exact: true }).first()).toBeVisible();
    await expect(adminPage.getByRole('heading', { name: 'Payments over time' })).toBeVisible();
    await expect(adminPage.getByRole('heading', { name: 'New students over time' })).toBeVisible();

    // recharts renders real inline SVG once data arrives.
    await expect(adminPage.locator('.recharts-surface').first()).toBeVisible();
    await expect(adminPage.getByRole('button', { name: 'Export CSV' })).toBeVisible();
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
