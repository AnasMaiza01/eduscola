import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { expect, test } from 'vitest';
import { openApp } from './app';
import { GATEWAY, server } from './server';

/** An Admin rejects a report; it leaves the open list and stays under "Rejected" (feedback #778). */
const item = (id: string, description: string, status: string) => ({
  id, userId: 'u2', tenantId: 'school', type: 'bug', description, pageUrl: null, screenshotUrl: null, status, resolutionLog: null,
  createdAt: '2026-12-26T10:00:00.000Z', updatedAt: '2026-12-26T10:00:00.000Z',
});

test('reject asks first, sends only the status, and keeps the report findable', async () => {
  let items = [item('1', 'Bouton cassé', 'pending'), item('2', 'Déjà corrigé', 'resolved')];
  const sent: unknown[] = [];
  server.use(
    http.get(`${GATEWAY}/auth/me`, () => HttpResponse.json({ userId: 'u1', email: 'me@school.test', tenantId: 'school', role: 'Admin' })),
    http.get(`${GATEWAY}/feedback/admin`, ({ request }) => {
      const status = new URL(request.url).searchParams.get('status');
      return HttpResponse.json({ feedbacks: status ? items.filter((i) => i.status === status) : items });
    }),
    http.patch(`${GATEWAY}/feedback/:id/status`, async ({ params, request }) => {
      const body = (await request.json()) as { status: string };
      sent.push(body);
      items = items.map((i) => (i.id === params.id ? { ...i, status: body.status } : i));
      return HttpResponse.json({ feedback: items.find((i) => i.id === params.id) });
    }),
  );
  const user = userEvent.setup();
  await openApp('/dashboard/feedback', { role: 'Admin' });

  // A resolved report offers no rejection.
  await user.click(await screen.findByText('Déjà corrigé'));
  expect(screen.queryByRole('button', { name: 'Reject' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Close' }));

  await user.click(screen.getByText('Bouton cassé'));
  await user.click(screen.getByRole('button', { name: 'Reject' }));
  expect(sent).toEqual([]);
  await user.click(screen.getAllByRole('button', { name: 'Reject' }).at(-1)!);
  await waitFor(() => expect(sent).toEqual([{ status: 'failed' }]));
  await waitFor(() => expect(within(screen.getByRole('table')).queryByText('Bouton cassé')).toBeNull());
  // The drawer now only offers to reopen it.
  const select = screen.getByTitle('Set status manually') as HTMLSelectElement;
  expect([...select.options].map((o) => o.value)).toEqual(['failed', 'pending', 'analyzing']);

  await user.click(screen.getByRole('button', { name: 'Close' }));
  await user.click(screen.getByRole('button', { name: 'Rejected' }));
  expect(await screen.findByText('Bouton cassé')).toBeTruthy();
});
