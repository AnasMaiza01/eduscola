import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import App from '../../../admin/src/App';
import { GATEWAY, server } from './server';

/**
 * Super-admin backoffice screens. The server side (403 for a tenant Admin, suspension, password
 * reset, audit rows, health) is asserted over HTTP and PostgreSQL by e2e:backoffice.
 */
const tenant = (id: string, over: object = {}) => ({
  id, code: id, name: `${id} Academy`, type: null, country: null, timezone: 'UTC', language: null, subscriptionTier: 'starter',
  subscriptionStatus: 'active', isSuspended: false, status: 'active', deletedAt: null, deleteExpiresAt: null, deletedBy: null,
  daysRemaining: null, userCount: 3, createdAt: '2026-01-01T00:00:00Z', updatedAt: null, logoUrl: null, dbSizeBytes: null, ...over,
});
const account = (email: string, over: object = {}) => ({
  id: email, email, fullName: null, tenantId: 'acme', tenantName: 'acme Academy', role: 'Admin', emailVerified: true, mfaEnabled: false,
  teamsStatus: null, isSuperAdmin: false, isSuspended: false, createdAt: '2026-01-01T00:00:00Z', updatedAt: null, ...over,
});

function open(path: string, signedIn = true) {
  if (signedIn) {
    localStorage.setItem('eduscola.admin.token', 'test-token');
    localStorage.setItem('eduscola.admin.email', 'owner@platform.test');
  }
  window.history.replaceState(null, '', path);
  return render(<App />);
}
const row = (text: string) => screen.getByText(text).closest('tr')!;

beforeEach(() => {
  server.use(http.get(`${GATEWAY}/admin/me`, () => HttpResponse.json({ profile: null, capabilities: null, mfaEnabled: true })));
});

describe('backoffice: access', () => {
  test('without a session every page goes to sign-in', async () => {
    open('/tenants', false);
    await waitFor(() => expect(window.location.pathname).toBe('/login'));
  });

  test('sign-in refuses an account that is not a platform administrator and keeps no session', async () => {
    const claims = btoa(JSON.stringify({ isSuperAdmin: false, email: 'admin@school.test' }));
    server.use(http.post(`${GATEWAY}/auth/login`, () => HttpResponse.json({ token: `h.${claims}.s`, user: { userId: 'u', tenantId: 'acme', role: 'Admin' } })));
    open('/login', false);
    const user = userEvent.setup();
    await user.type(document.querySelector('input[type="email"]')!, 'admin@school.test');
    await user.type(document.querySelector('input[type="password"]')!, 'password-123');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('This account is not a platform administrator.')).toBeTruthy();
    expect(window.location.pathname).toBe('/login');
    expect(localStorage.getItem('eduscola.admin.token')).toBeNull();
  });

  test('a server refusal is shown and no platform data is rendered', async () => {
    server.use(http.get(`${GATEWAY}/admin/*`, () => HttpResponse.json({ message: 'Super admin access required' }, { status: 403 })));
    open('/tenants');
    expect(await screen.findByText('Super admin access required')).toBeTruthy();
    expect(document.querySelectorAll('tbody tr')).toHaveLength(0);
  });
});

describe('backoffice: pages', () => {
  test('health: optional services read "Not configured", not "Down", and Refresh re-reads', async () => {
    const read = vi.fn(() => HttpResponse.json({ status: 'ok', services: { gateway: 'up', database: 'up', nats: 'not_configured' } }));
    server.use(http.get(`${GATEWAY}/admin/health`, read));
    open('/health');
    expect(await screen.findByText('Overall: OK')).toBeTruthy();
    const nats = screen.getByText('nats').closest('.card') as HTMLElement;
    expect(within(nats).getByText('Not configured')).toBeTruthy();
    expect(screen.queryByText('Down')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('Overall: OK')).toBeTruthy();
  });

  test('clients: listed, suspended with a confirmation, then unsuspended', async () => {
    let suspended = false;
    const suspend = vi.fn();
    server.use(
      http.get(`${GATEWAY}/admin/tenants`, () => HttpResponse.json({
        tenants: [tenant('acme', suspended ? { isSuspended: true, status: 'suspended' } : {}), tenant('globex')], total: 2, limit: 20, offset: 0,
      })),
      http.post(`${GATEWAY}/admin/tenants/:id/:action`, ({ params }) => {
        suspend(params.id, params.action);
        suspended = params.action === 'suspend';
        return HttpResponse.json({ tenant: tenant('acme', { isSuspended: suspended }) });
      }),
    );
    open('/tenants');
    const user = userEvent.setup();
    await screen.findByText('acme Academy');
    expect(screen.getByText('globex Academy')).toBeTruthy();
    await user.click(within(row('acme Academy')).getByRole('button', { name: 'Suspend' }));
    expect(suspend).not.toHaveBeenCalled();
    const dialog = document.querySelector('div.fixed.inset-0') as HTMLElement;
    const reason = dialog.querySelector('textarea, input');
    if (reason) await user.type(reason, 'unpaid');
    await user.click(within(dialog).getAllByRole('button', { name: /^Suspend/ }).at(-1)!);
    await waitFor(() => expect(suspend).toHaveBeenCalledWith('acme', 'suspend'));
    await user.click(await screen.findByRole('button', { name: 'Unsuspend' }));
    await waitFor(() => expect(suspend).toHaveBeenLastCalledWith('acme', 'unsuspend'));
  });

  test('client detail: usage against the limits of the plan', async () => {
    server.use(
      http.get(`${GATEWAY}/admin/tenants/acme`, () => HttpResponse.json({ tenant: tenant('acme') })),
      http.get(`${GATEWAY}/admin/tenants/acme/usage`, () => HttpResponse.json({ usage: {
        tenantId: 'acme', userCount: 3, studentCount: 480, teacherCount: 4, classCount: 2, subscriptionTier: 'starter',
        limits: { maxStudents: 500, maxTeachers: 50, maxClasses: null },
      } })),
    );
    open('/tenants/acme');
    expect(await screen.findByRole('heading', { name: /acme Academy/ })).toBeTruthy();
    expect(screen.getByText('Usage vs. limits')).toBeTruthy();
    expect(screen.getByText('480 / 500')).toBeTruthy();
    expect(screen.getByText('2 / Unlimited')).toBeTruthy();
    expect(screen.getByText('Close to the limit:')).toBeTruthy();
  });

  test('users: search is sent to the server, and a password reset is confirmed then shown once', async () => {
    const reset = vi.fn();
    server.use(
      http.get(`${GATEWAY}/admin/users`, ({ request }) => {
        const search = new URL(request.url).searchParams.get('search') ?? '';
        const users = [account('admin@school.test'), account('other@school.test')].filter((u) => u.email.includes(search));
        return HttpResponse.json({ users, total: users.length, limit: 20, offset: 0 });
      }),
      http.post(`${GATEWAY}/admin/users/:id/reset-password`, ({ params }) => {
        reset(params.id);
        return HttpResponse.json({ temporaryPassword: 'Temp-Secret-1234', emailed: false });
      }),
    );
    open('/users');
    const user = userEvent.setup();
    await screen.findByText('other@school.test');
    await user.type(screen.getByPlaceholderText('Search email or name…'), 'admin@');
    await waitFor(() => expect(screen.queryByText('other@school.test')).toBeNull());
    await screen.findByText('admin@school.test');
    await user.click(within(row('admin@school.test')).getByRole('button', { name: 'Reset password' }));
    expect(reset).not.toHaveBeenCalled();
    const confirm = document.querySelector('div.fixed.inset-0') as HTMLElement;
    await user.click(within(confirm).getAllByRole('button').at(-1)!);
    expect(await screen.findByText('Temp-Secret-1234')).toBeTruthy();
    expect(reset).toHaveBeenCalledWith('admin@school.test');
    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByText('Temp-Secret-1234')).toBeNull();
  });

  test('audit: actor, action and target are shown; an empty log says so', async () => {
    const entry = {
      id: '1', actorEmail: 'owner@platform.test', action: 'user.reset_password', targetType: 'user', targetId: 'u-9', tenantId: 'acme',
      detail: { reason: 'forgotten' }, createdAt: '2026-01-01T10:00:00Z',
    };
    server.use(http.get(`${GATEWAY}/admin/audit`, () => HttpResponse.json({ entries: [entry], total: 1, limit: 50, offset: 0 })));
    const first = open('/audit');
    const line = (await screen.findByText('user.reset_password')).closest('tr')!;
    expect(line.textContent).toContain('owner@platform.test');
    expect(line.textContent).toContain('u-9');
    first.unmount();
    server.use(http.get(`${GATEWAY}/admin/audit`, () => HttpResponse.json({ entries: [], total: 0, limit: 50, offset: 0 })));
    open('/audit');
    expect(await screen.findByText('No audit entries yet.')).toBeTruthy();
  });

  test('assistant: a suggestion is asked and its answer shown', async () => {
    server.use(http.post(`${GATEWAY}/admin/assistant`, () => HttpResponse.json({ answer: 'No tenants are currently suspended.', configured: true }, { status: 201 })));
    open('/health');
    const user = userEvent.setup();
    await user.click(await screen.findByTitle('Ask the platform assistant'));
    await user.click(await screen.findByRole('button', { name: 'Which clients are suspended?' }));
    expect(await screen.findByText('No tenants are currently suspended.')).toBeTruthy();
  });
});
