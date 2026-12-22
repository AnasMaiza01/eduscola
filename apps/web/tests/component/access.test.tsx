import { screen, waitFor } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import { DEFAULT_ROLE_PERMISSIONS } from '@eduscola/contracts';
import { openApp, type Role } from './app';

/** Route guards of App.tsx. UX only: the server's refusals are asserted by e2e:rbac*, e2e:scoping and e2e:entitlements. */
const REFUSED: [Role, string][] = [
  ['Manager', '/dashboard/audit'],
  ['Manager', '/dashboard/deliberation'],
  ['Manager', '/dashboard/import'],
  ['Manager', '/dashboard/roles'],
  ['Student', '/dashboard/applicants'],
  ['Student', '/dashboard/calendar'],
  ['Student', '/dashboard/daily-planning'],
  ['Student', '/dashboard/rooms'],
  ['Student', '/dashboard/users'],
  ['Teacher', '/dashboard/administration'],
  ['Teacher', '/dashboard/statistics'],
];

describe('route guards', () => {
  test.each(REFUSED)('a %s opening %s is sent back to the dashboard, without a banner', async (role, path) => {
    await openApp(path, { role });
    await waitFor(() => expect(window.location.pathname).toBe('/dashboard'));
    expect(screen.queryByText(/You don’t have access to/)).toBeNull();
  });

  test('a visitor opening the dashboard is sent to sign in', async () => {
    await openApp('/dashboard');
    await waitFor(() => expect(window.location.pathname).toBe('/login'));
  });

  test.each([[undefined, '/this-route-does-not-exist'], ['Admin', '/dashboard/this-route-does-not-exist']] as const)(
    'an unknown URL (%s, %s) lands on the public home',
    async (role, path) => {
      await openApp(path, { role });
      await waitFor(() => expect(window.location.pathname).toBe('/'));
      // The marketing home with its sign-up call to action, not a blank page.
      await waitFor(() => expect(document.querySelector('main a[href="/register"], a[href="/register"]')).toBeTruthy());
      expect(screen.getByRole('heading', { level: 1 })).toBeTruthy();
    },
  );
});

describe('feature gates', () => {
  test('the plan has the feature but the role does not: access denied, in place', async () => {
    const student = DEFAULT_ROLE_PERMISSIONS.Student!;
    const without = (list: string[]) => list.filter((k) => k !== 'grades');
    await openApp('/dashboard/grades', { role: 'Student', permissions: { view: without(student.view), write: without(student.write) } });
    expect(await screen.findByText('You don’t have access to Grades')).toBeTruthy();
    expect(window.location.pathname).toBe('/dashboard/grades');
  });

  test('a Student has no access to Teacher Sessions', async () => {
    await openApp('/dashboard/teacher-sessions', { role: 'Student' });
    expect(await screen.findByRole('heading', { name: 'You don’t have access to Teacher Sessions' })).toBeTruthy();
  });

  test('the plan lacks the feature: upgrade prompt, not the page', async () => {
    await openApp('/dashboard/iso', { role: 'Admin', tier: 'starter' });
    expect(await screen.findByText(/is a premium feature/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'View subscription' }).getAttribute('href')).toBe('/dashboard/subscription');
  });
});
