import { test, expect } from '../fixtures/auth';
import { dropTenant, registeredOrg, takeTenantCode } from '../utils/seed';
import { fieldByLabel, selectByText } from '../utils/ui';

/**
 * Registration wizard journey — the 3-step signup form, in a real browser.
 *
 * This spec REGISTERS A REAL ORGANIZATION, so unlike the rest of the suite it
 * doesn't use the seeded fixture tenant: it creates its own and drops it in
 * beforeEach + afterAll. Idempotent either way — a killed run leaves a tenant
 * that the next run's beforeEach removes before it registers again.
 */
const CODE = 'e2e_wizard_org';
const EMAIL = 'founder@e2e-wizard.test';
const PASSWORD = 'wizard-password-123';

/** Step 1 → Step 2, filling the minimum each step needs to unlock Next. */
async function completeStep1(page: import('@playwright/test').Page) {
  await fieldByLabel(page.locator('form'), 'Full name').fill('Wizard Founder');
  await fieldByLabel(page.locator('form'), 'Work email').fill(EMAIL);
  // "Password" is a prefix of "Password" AND "Confirm password" — but
  // fieldByLabel matches the label's text from its start, so "Confirm password"
  // is only reachable by its own full label. Order matters for neither.
  await fieldByLabel(page.locator('form'), 'Password').fill(PASSWORD);
  await fieldByLabel(page.locator('form'), 'Confirm password').fill(PASSWORD);
  await fieldByLabel(page.locator('form'), 'Phone number').fill('+33 6 11 22 33 44');
  await page.getByRole('button', { name: 'Next' }).click();
}

async function completeStep2(page: import('@playwright/test').Page) {
  await fieldByLabel(page.locator('form'), 'Organization name').fill('E2E Wizard Org');
  // The code auto-fills from the name — overwrite it with a known slug.
  await fieldByLabel(page.locator('form'), 'Organization code').fill(CODE);
  await selectByText(fieldByLabel(page.locator('form'), 'Organization type'), 'Training Center');
  await selectByText(fieldByLabel(page.locator('form'), 'Country'), 'France');
  await selectByText(fieldByLabel(page.locator('form'), 'Language'), 'Français');
  await page.getByRole('button', { name: 'Next' }).click();
}

test.describe('registration wizard', () => {
  test.beforeEach(async () => {
    await dropTenant(CODE);
  });
  test.afterAll(async () => {
    await dropTenant(CODE);
  });

  test('step 1 shows personal fields and the SSO buttons', async ({ page }) => {
    await page.goto('/register');
    await expect(page.getByRole('heading', { name: 'Create your organization' })).toBeVisible();

    await expect(fieldByLabel(page.locator('form'), 'Full name')).toBeVisible();
    await expect(fieldByLabel(page.locator('form'), 'Confirm password')).toBeVisible();
    await expect(fieldByLabel(page.locator('form'), 'Phone number')).toBeVisible();
    // Signup asks for no role — creating an org makes you its Admin.
    await expect(page.getByText('Role preference')).toHaveCount(0);

    // SSO on step 1, gated by VITE_SSO_* (both true in the test config).
    const google = page.getByRole('link', { name: 'Sign up with Google' });
    const microsoft = page.getByRole('link', { name: 'Sign up with Microsoft' });
    await expect(google).toHaveAttribute('href', /\/auth\/sso\/google(\?|$)/);
    await expect(microsoft).toHaveAttribute('href', /\/auth\/sso\/microsoft(\?|$)/);
  });

  test('Next is blocked until the step is valid', async ({ page }) => {
    await page.goto('/register');
    const next = page.getByRole('button', { name: 'Next' });
    await expect(next, 'an empty step 1 cannot advance').toBeDisabled();

    await fieldByLabel(page.locator('form'), 'Full name').fill('Wizard Founder');
    await fieldByLabel(page.locator('form'), 'Work email').fill(EMAIL);
    await expect(next, 'still blocked without a password').toBeDisabled();

    await fieldByLabel(page.locator('form'), 'Password').fill('short');
    await fieldByLabel(page.locator('form'), 'Confirm password').fill('short');
    await expect(next, 'still blocked by a too-short password').toBeDisabled();

    await fieldByLabel(page.locator('form'), 'Password').fill(PASSWORD);
    await fieldByLabel(page.locator('form'), 'Confirm password').fill(PASSWORD);
    await expect(next, 'a valid step 1 unlocks Next').toBeEnabled();
  });

  test('the password confirmation must match', async ({ page }) => {
    await page.goto('/register');
    await fieldByLabel(page.locator('form'), 'Full name').fill('Wizard Founder');
    await fieldByLabel(page.locator('form'), 'Work email').fill(EMAIL);
    await fieldByLabel(page.locator('form'), 'Password').fill(PASSWORD);
    await fieldByLabel(page.locator('form'), 'Confirm password').fill(`${PASSWORD}-typo`);

    await expect(page.getByText("Passwords don't match.")).toBeVisible();
    await expect(page.getByRole('button', { name: 'Next' })).toBeDisabled();

    // Correcting the typo clears the error and unblocks the step.
    await fieldByLabel(page.locator('form'), 'Confirm password').fill(PASSWORD);
    await expect(page.getByText("Passwords don't match.")).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Next' })).toBeEnabled();
  });

  test('the org code auto-generates from the name and stays editable', async ({ page }) => {
    await page.goto('/register');
    await completeStep1(page);

    const code = fieldByLabel(page.locator('form'), 'Organization code');
    await fieldByLabel(page.locator('form'), 'Organization name').fill('Saint Mary High School');
    await expect(code, 'the code is slugified from the org name').toHaveValue('saint_mary_high_school');

    // Once edited by hand it stops tracking the name.
    await code.fill('my_own_code');
    await fieldByLabel(page.locator('form'), 'Organization name').fill('Something Else Entirely');
    await expect(code, 'a hand-edited code is not overwritten').toHaveValue('my_own_code');

    // And an invalid code blocks the step. Scoped to the red error paragraph:
    // the field's grey hint says something deliberately similar.
    await code.fill('1 Bad Code!');
    await expect(page.locator('p.text-red-600')).toContainText('starting with a letter');
    await expect(page.getByRole('button', { name: 'Next' })).toBeDisabled();
  });

  test('Back preserves what was already entered', async ({ page }) => {
    await page.goto('/register');
    await completeStep1(page);
    await expect(fieldByLabel(page.locator('form'), 'Organization name')).toBeVisible();

    await page.getByRole('button', { name: 'Back' }).click();
    await expect(fieldByLabel(page.locator('form'), 'Full name')).toHaveValue('Wizard Founder');
    await expect(fieldByLabel(page.locator('form'), 'Work email')).toHaveValue(EMAIL);
  });

  test('step 3 summarises the entry and requires both consents', async ({ page }) => {
    await page.goto('/register');
    await completeStep1(page);
    await completeStep2(page);

    // The summary reflects what was typed, including the resolved labels.
    await expect(page.getByText('E2E Wizard Org')).toBeVisible();
    await expect(page.getByText(CODE)).toBeVisible();
    await expect(page.getByText('Training Center')).toBeVisible();
    await expect(page.getByText('France')).toBeVisible();
    await expect(page.getByText('Français')).toBeVisible();

    const submit = page.getByRole('button', { name: 'Create organization' });
    await expect(submit, 'no consent, no submit').toBeDisabled();

    const [terms, privacy] = await page.locator('input[type="checkbox"]').all();
    await terms.check();
    await expect(submit, 'one consent is not enough').toBeDisabled();
    await privacy.check();
    await expect(submit, 'both consents unlock submit').toBeEnabled();
  });

  test('completing the wizard provisions the org and stores every field', async ({ page }) => {
    await page.goto('/register');
    await completeStep1(page);
    await completeStep2(page);

    for (const box of await page.locator('input[type="checkbox"]').all()) await box.check();
    await page.getByRole('button', { name: 'Create organization' }).click();

    // Verification is off in .env.test, so registration auto-logs-in.
    await page.waitForURL('**/dashboard', { timeout: 30_000 });

    const row = await registeredOrg(CODE);
    expect(row, 'the organization exists in the control plane').not.toBeNull();
    expect(row!.org_type).toBe('training_center');
    expect(row!.country).toBe('FR');
    expect(row!.language).toBe('fr');
    expect(row!.phone).toBe('+33 6 11 22 33 44');
    // Signup takes no role input: the org's creator is its Admin.
    expect(row!.role).toBe('Admin');
    expect(row!.terms_accepted_at, 'consent is timestamped').not.toBeNull();
    expect(row!.privacy_accepted_at, 'consent is timestamped').not.toBeNull();
  });

  test('a duplicate org code sends the user back to step 2 with the error', async ({ page }) => {
    // Just occupy the code — this test is about how the wizard REPORTS a
    // duplicate; that signup works is covered above. Registering a real org
    // first (in-browser, or even over the API) meant an extra full provisioning
    // cycle, which made this the slowest test in the suite and flaky under load.
    await takeTenantCode(CODE);

    await page.goto('/register');
    await completeStep1(page);
    await completeStep2(page);
    for (const box of await page.locator('input[type="checkbox"]').all()) await box.check();
    await page.getByRole('button', { name: 'Create organization' }).click();

    await expect(page.getByText(/already (exists|taken)/i)).toBeVisible();
    await expect(
      fieldByLabel(page.locator('form'), 'Organization code'),
      'the user lands on the step holding the offending field',
    ).toBeVisible();
  });
});
