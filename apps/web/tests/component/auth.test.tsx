import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, test } from 'vitest';
import { openApp } from './app';
import { GATEWAY, server } from './server';

describe('sign-in page', () => {
  test('shows the credentials form', async () => {
    await openApp('/login');
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy();
    expect(screen.getByPlaceholderText('you@school.edu')).toBeTruthy();
    expect(document.querySelector('input[type="password"]')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Sign in' }) as HTMLButtonElement).disabled).toBe(false);
  });

  test('the SSO buttons point at the gateway', async () => {
    await openApp('/login');
    const google = await screen.findByRole('link', { name: 'Sign in with Google' });
    expect(google.getAttribute('href')).toMatch(/\/auth\/sso\/google(\?|$)/);
    expect(screen.getByRole('link', { name: 'Sign in with Microsoft' }).getAttribute('href')).toMatch(/\/auth\/sso\/microsoft(\?|$)/);
    expect(screen.getByText('or continue with')).toBeTruthy();
  });

  test('a wrong password shows the error, stays on /login and stores no session', async () => {
    server.use(http.post(`${GATEWAY}/auth/login`, () => HttpResponse.json({ message: 'Wrong username or password' }, { status: 401 })));
    await openApp('/login');
    const user = userEvent.setup();
    await user.type(await screen.findByPlaceholderText('you@school.edu'), 'admin@school.test');
    await user.type(document.querySelector<HTMLInputElement>('input[type="password"]')!, 'wrong-password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Wrong username or password')).toBeTruthy();
    expect(window.location.pathname).toBe('/login');
    expect(localStorage.getItem('eduscola.token')).toBeNull();
  });

  test('an account with two-factor gets the code step, not a session', async () => {
    server.use(http.post(`${GATEWAY}/auth/login`, () => HttpResponse.json({ mfaRequired: true, mfaToken: 'challenge' })));
    await openApp('/login');
    const user = userEvent.setup();
    await user.type(await screen.findByPlaceholderText('you@school.edu'), 'admin@school.test');
    await user.type(document.querySelector<HTMLInputElement>('input[type="password"]')!, 'password-123');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('heading', { name: 'Two-factor authentication' })).toBeTruthy();
    expect(localStorage.getItem('eduscola.token')).toBeNull();
  });
});

/** Redeeming a real token against the database is asserted by e2e:verification. */
describe('email verification page', () => {
  test('a valid token is redeemed and sign-in is offered', async () => {
    let sent: unknown;
    server.use(http.all(`${GATEWAY}/auth/verify*`, async ({ request }) => {
      sent = request.method === 'GET' ? new URL(request.url).searchParams.get('token') : ((await request.json()) as { token: string }).token;
      return HttpResponse.json({ result: 'verified', ok: true });
    }));
    await openApp('/verify?token=tok-1', { lang: 'fr' });
    expect(await screen.findByRole('heading', { name: 'Email vérifié !' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Se connecter' })).toBeTruthy();
    expect(sent).toBe('tok-1');
  });

  test('an invalid token shows the invalid-link state with the resend form', async () => {
    await openApp('/verify?token=nope', { lang: 'fr' });
    expect(await screen.findByText('Lien invalide')).toBeTruthy();
    expect(screen.getByPlaceholderText('vous@ecole.edu')).toBeTruthy();
  });

  test('a visit without a token goes to the resend form, address filled in', async () => {
    await openApp('/verify?email=someone%40school.test', { lang: 'fr' });
    expect(await screen.findByRole('heading', { name: 'Renvoyer le lien' })).toBeTruthy();
    expect((screen.getByPlaceholderText('vous@ecole.edu') as HTMLInputElement).value).toBe('someone@school.test');
  });
});

test('/register sends existing members to their own address', async () => {
  await openApp('/register');
  expect(await screen.findByText("Already have an account? Sign in at your institution's own web address.")).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'Create one' })).toBeNull();
});
