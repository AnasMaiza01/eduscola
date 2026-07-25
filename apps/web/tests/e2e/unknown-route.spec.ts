import { test, expect } from '../fixtures/auth';
import { GATEWAY_URL, ADMIN_EMAIL, PASSWORD } from '../utils/env';

/**
 * Unknown-route handling — App.tsx's ONLY catch-all is a top-level
 * `<Route path="*" element={<Navigate to="/" replace />} />`, unconditional on
 * auth state. There is no dedicated 404 page and no nested `/dashboard/*`
 * catch-all, so an unmatched `/dashboard/...` URL falls all the way through to
 * the SAME top-level redirect as an unmatched public URL — including for an
 * already-signed-in user, who lands back on the public marketing home, not a
 * 404 page and not back inside their own dashboard. That is real, current
 * behaviour (verified against App.tsx), not a bug this spec works around.
 *
 * Separately, `AdminOnly`/`StaffOnly`/`ModuleGuard` (also in App.tsx) are UX
 * guards that all just `<Navigate to="/dashboard" replace />` — none of them
 * render a "you don't have access" banner. Only `FeatureGate` (subscription.tsx)
 * renders that banner (`AccessDenied`), and only when the TIER allows the
 * feature but the ROLE's permissions don't — which never happens with default
 * role permissions, so this spec creates that exact condition on purpose (and
 * restores it in a finally, since role permissions are shared tenant state).
 */
test.describe('unknown routes and access guards', () => {
  test('an unknown URL redirects to the marketing home, signed out', async ({ page }) => {
    await page.goto('/this-route-does-not-exist');
    await page.waitForURL('**/');
    // The marketing home, not a blank/crashed page.
    // LandingPage's own header CTA (it does not share MarketingLayout's
    // header, which says "Sign Up").
    // The page repeats this CTA several times (hero, header, footer, …).
    await expect(page.getByRole('link', { name: 'Start Your Institution' }).first()).toBeVisible();
  });

  test('an unknown /dashboard/* URL also redirects to the marketing home, signed in', async ({ adminPage }) => {
    // This is the surprising part: there is no nested dashboard catch-all, so
    // the top-level "*" wins and an authenticated admin is bounced OFF their
    // own dashboard onto the public site, not back to /dashboard.
    await adminPage.goto('/dashboard/this-route-does-not-exist');
    await adminPage.waitForURL('**/');
    await expect(adminPage.getByRole('link', { name: 'Start Your Institution' }).first()).toBeVisible();
  });

  test('AdminOnly silently redirects a non-Admin to /dashboard — no banner', async ({ studentPage }) => {
    // /dashboard/users is AdminOnly with no FeatureGate — Navigate to /dashboard
    // fires before any banner could ever render.
    await studentPage.goto('/dashboard/users');
    await studentPage.waitForURL('**/dashboard');
    // Typographic apostrophe (U+2019) — see the AccessDenied test below; a
    // straight "'" here would never match and this assertion would pass
    // vacuously even if the banner WAS wrongly rendered.
    await expect(studentPage.getByText('You don’t have access to', { exact: false })).toHaveCount(0);
  });

  test('FeatureGate shows an AccessDenied banner when the tier allows a feature but the role does not', async ({
    studentPage,
    request,
  }) => {
    const loginRes = await request.post(`${GATEWAY_URL}/auth/login`, {
      data: { username: ADMIN_EMAIL, password: PASSWORD },
    });
    const { token } = await loginRes.json();
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

    const rolesRes = await request.get(`${GATEWAY_URL}/roles`, { headers });
    const { roles } = await rolesRes.json();
    const studentRole = roles.find((r: { name: string }) => r.name === 'Student');
    const originalPermissions = studentRole.permissions;

    try {
      // Revoke Student's view of Grades (tier already includes it — Enterprise
      // — so this is purely a role-permission denial, the exact case that
      // renders AccessDenied rather than an UpgradePrompt).
      const view = (originalPermissions?.view ?? []).filter((k: string) => k !== 'grades');
      const write = (originalPermissions?.write ?? []).filter((k: string) => k !== 'grades');
      await request.patch(`${GATEWAY_URL}/roles/${studentRole.id}`, {
        headers,
        data: { permissions: { view, write } },
      });

      await studentPage.goto('/dashboard/grades');
      // AccessDenied (subscription.tsx) renders a TYPOGRAPHIC apostrophe
      // ("don’t", U+2019) — a straight "'" silently never matches.
      await expect(studentPage.getByText('You don’t have access to Grades')).toBeVisible();
    } finally {
      await request.patch(`${GATEWAY_URL}/roles/${studentRole.id}`, {
        headers,
        data: { permissions: originalPermissions },
      });
    }
  });
});
