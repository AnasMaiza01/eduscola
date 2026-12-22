import { fireEvent, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { openApp } from './app';
import { field } from './form';
import { GATEWAY, server } from './server';

/**
 * The paid registration wizard (/register): institution, administrator, plan, confirmation.
 * What the server does with it (payment, provisioning, duplicates) is e2e:paid-registration.
 */
const created = vi.fn();
const tiers = ['starter', 'professional', 'enterprise'] as const;

beforeEach(() => {
  created.mockReset();
  server.use(
    http.get(`${GATEWAY}/registrations/plans`, () => HttpResponse.json({
      open: true,
      plans: tiers.flatMap((tier) => (['month', 'year'] as const).map((interval) => ({ tier, interval, available: true, amount: 9900, currency: 'eur', maxStudents: null }))),
    })),
    http.get(`${GATEWAY}/registrations/code-availability`, ({ request }) =>
      HttpResponse.json({ available: new URL(request.url).searchParams.get('code') !== 'taken-code' })),
    http.post(`${GATEWAY}/registrations`, async ({ request }) => {
      created(await request.json());
      return HttpResponse.json({ id: 'r1', accessToken: 'a1', status: 'pending_verification' }, { status: 201 });
    }),
  );
});

const set = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;

async function open() {
  await openApp('/register');
  await screen.findByRole('heading', { name: 'Create your organization' });
}
async function institution() {
  set('Institution name', 'Wizard Org');
  set('Workspace code', 'wizard-org');
  set('Institution type', 'training_center');
  set('Country', 'FR');
  set('Contact email', 'contact@wizard.test');
  set('Language', 'fr');
  await waitFor(() => expect(button('Next').disabled).toBe(false));
  fireEvent.click(button('Next'));
}
function administrator(confirm = 'password-123') {
  set('Full name', 'Wizard Founder');
  set('Work email', 'founder@wizard.test');
  set('Password', 'password-123');
  set('Confirm password', confirm);
}

describe('registration wizard', () => {
  test('Next stays blocked until the institution step is valid', async () => {
    await open();
    expect(button('Next').disabled).toBe(true);
    set('Institution name', 'Wizard Org');
    expect(button('Next').disabled).toBe(true);
    await institution();
    expect(field('Full name')).toBeTruthy();
  });

  test('the code follows the name until it is edited, and a bad, reserved or taken code blocks', async () => {
    await open();
    set('Institution name', 'Saint Mary High School');
    expect(field('Workspace code').value).toMatch(/^saint.mary.high.school$/);
    set('Workspace code', 'my-own-code');
    set('Institution name', 'Something Else');
    expect(field('Workspace code').value).toBe('my-own-code');

    set('Workspace code', 'admin');
    expect(screen.getByText('This code is reserved. Please choose another one.')).toBeTruthy();
    set('Workspace code', 'ab');
    expect(screen.getByText('Too short — use at least 3 characters.')).toBeTruthy();
    set('Workspace code', 'taken-code');
    expect(await screen.findByText('This code is already taken.')).toBeTruthy();
    expect(button('Next').disabled).toBe(true);
  });

  test('the administrator step needs a long enough, matching password', async () => {
    await open();
    await institution();
    administrator('password-123-typo');
    expect(screen.getByText("Passwords don't match.")).toBeTruthy();
    expect(button('Next').disabled).toBe(true);
    set('Password', 'short');
    set('Confirm password', 'short');
    expect(button('Next').disabled).toBe(true);
    administrator();
    expect(screen.queryByText("Passwords don't match.")).toBeNull();
    expect(button('Next').disabled).toBe(false);
  });

  test('Back keeps what was entered', async () => {
    await open();
    await institution();
    fireEvent.click(button('Back'));
    expect(field('Institution name').value).toBe('Wizard Org');
    expect(field('Contact email').value).toBe('contact@wizard.test');
  });

  test('the last step sums up, requires both consents, then sends every field', async () => {
    await open();
    await institution();
    administrator();
    fireEvent.click(button('Next'));
    await waitFor(() => expect(button('Next').disabled).toBe(false));
    fireEvent.click(button('Next'));

    const summary = document.querySelector('dl')!.textContent!;
    for (const text of ['Wizard Org', 'wizard-org', 'Training Center', 'France', 'French', 'founder@wizard.test']) expect(summary).toContain(text);

    const submit = button('Confirm and continue');
    const [terms, privacy] = screen.getAllByRole('checkbox');
    expect(submit.disabled).toBe(true);
    fireEvent.click(terms);
    expect(submit.disabled).toBe(true);
    fireEvent.click(privacy);
    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);

    expect(await screen.findByRole('heading', { name: 'Check your inbox' })).toBeTruthy();
    expect(created).toHaveBeenCalledWith(expect.objectContaining({
      tenantName: 'Wizard Org', tenantCode: 'wizard-org', orgType: 'training_center', country: 'FR', language: 'fr',
      adminEmail: 'founder@wizard.test', tier: 'professional', interval: 'year', acceptTerms: true, acceptPrivacy: true,
    }));
  });

  test('a refused code sends the person back to the institution step with the error', async () => {
    server.use(http.post(`${GATEWAY}/registrations`, () => HttpResponse.json({ message: 'This organization code already exists' }, { status: 409 })));
    await open();
    await institution();
    administrator();
    fireEvent.click(button('Next'));
    await waitFor(() => expect(button('Next').disabled).toBe(false));
    fireEvent.click(button('Next'));
    for (const box of screen.getAllByRole('checkbox')) fireEvent.click(box);
    fireEvent.click(button('Confirm and continue'));
    expect(await screen.findByText(/already exists/)).toBeTruthy();
    expect(field('Workspace code')).toBeTruthy();
  });
});
