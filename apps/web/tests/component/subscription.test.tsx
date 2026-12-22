import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, test, vi } from 'vitest';
import { openApp } from './app';
import { GATEWAY, server } from './server';

const both = { month: true, year: true };
const PRICED = { configured: true, prices: { starter: both, professional: both, enterprise: both } };

async function features(): Promise<HTMLElement[]> {
  const card = (await screen.findByRole('heading', { name: 'Features' })).parentElement!;
  return within(card).getAllByRole('listitem');
}
const unlocked = (row: HTMLElement) => row.querySelector('span.bg-emerald-100') !== null;

describe('subscription page', () => {
  test('the current plan and its features', async () => {
    await openApp('/dashboard/subscription', { role: 'Admin' });
    expect(await screen.findByRole('heading', { name: 'Subscription', level: 1 })).toBeTruthy();
    expect(screen.getByText('Enterprise', { exact: true })).toBeTruthy();
    const iso = (await features()).find((r) => r.textContent?.includes('ISO 21001'))!;
    expect(unlocked(iso)).toBe(true);
  });

  test('available features are listed before the locked ones', async () => {
    await openApp('/dashboard/subscription', { role: 'Admin', tier: 'starter' });
    const rows = await features();
    expect(rows).toHaveLength(20);
    const names = rows.filter(unlocked).map((r) => r.textContent);
    expect(names).toEqual(['Students', 'Teachers', 'Courses', 'Classes', 'Programs', 'Modules', 'Student Payments']);
    expect(rows.slice(names.length).some(unlocked)).toBe(false);
    expect(rows[18].textContent).toContain('ISO 21001');
    expect(rows[18].className).toContain('text-surface-400');
  });

  test('the ISO entry of the sidebar follows the plan', async () => {
    const iso = () => document.querySelector('aside a[href="/dashboard/iso"]');
    const first = await openApp('/dashboard/subscription', { role: 'Admin' });
    await waitFor(() => expect(iso()).toBeTruthy());
    first.unmount();
    await openApp('/dashboard/subscription', { role: 'Admin', tier: 'starter' });
    await screen.findByText('Starter', { exact: true });
    await waitFor(() => expect(iso()).toBeNull());
  });

  test('where online payment is set up, "Change plan" goes to Stripe Checkout and files no request', async () => {
    const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => {});
    const checkout = vi.fn();
    server.use(http.post(`${GATEWAY}/subscription/checkout`, async ({ request }) => {
      checkout(await request.json());
      return HttpResponse.json({ url: 'https://checkout.stripe.test/s' });
    }));
    await openApp('/dashboard/subscription', { role: 'Admin', tier: 'starter', billing: PRICED });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Change plan' }));
    expect(screen.queryByText('Request a plan change')).toBeNull();
    await user.click(await screen.findByRole('button', { name: 'Continue to Stripe' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://checkout.stripe.test/s'));
    expect(checkout).toHaveBeenCalledWith({ tier: 'professional', interval: 'month' });
    assign.mockRestore();
  });

  test('a school that already pays changes its plan in the billing portal', async () => {
    const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => {});
    server.use(http.post(`${GATEWAY}/subscription/portal`, () => HttpResponse.json({ url: 'https://billing.stripe.test/p' })));
    await openApp('/dashboard/subscription', { role: 'Admin', tier: 'professional', billing: { ...PRICED, linked: true, status: 'active', access: 'full' } });
    await userEvent.click(await screen.findByRole('button', { name: 'Change plan' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://billing.stripe.test/p'));
    expect(screen.queryByRole('button', { name: 'Pay with Stripe' })).toBeNull();
    assign.mockRestore();
  });

  test('without online payment the change stays a reviewed request', async () => {
    await openApp('/dashboard/subscription', { role: 'Admin', tier: 'starter' });
    expect(await screen.findByRole('button', { name: 'Request a plan change' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Change plan' })).toBeNull();
  });
});
