import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { expect, test } from 'vitest';
import { openApp } from './app';
import { GATEWAY, server } from './server';

/** The retake scheduled from Evaluations says it is an exam, which the server requires (feedback #773). */
test('scheduling a retake session sends examType', async () => {
  const sent: Array<Record<string, unknown>> = [];
  server.use(
    http.get(`${GATEWAY}/auth/me`, () => HttpResponse.json({ userId: 'u1', email: 'me@school.test', tenantId: 'school', role: 'Admin' })),
    http.get(`${GATEWAY}/classes`, () => HttpResponse.json({ classes: [{ id: 'c1', name: 'ING 1' }] })),
    http.get(`${GATEWAY}/scheduling/rooms`, () => HttpResponse.json({ rooms: [] })),
    http.get(`${GATEWAY}/deliberation`, () => HttpResponse.json({ deliberations: [] })),
    http.get(`${GATEWAY}/deliberation/debts`, () => HttpResponse.json({ debts: [] })),
    http.post(`${GATEWAY}/exams`, async ({ request }) => {
      sent.push((await request.json()) as Record<string, unknown>);
      return HttpResponse.json({ exam: { id: '1' } });
    }),
  );
  const user = userEvent.setup();
  await openApp('/dashboard/evaluations', { role: 'Admin' });
  await user.click(await screen.findByRole('tab', { name: /Retakes/ }));
  const option = await screen.findByRole('option', { name: 'ING 1' });
  await user.selectOptions(option.closest('select') as HTMLSelectElement, 'c1');
  const form = (await screen.findByRole('button', { name: /Schedule retake session/ })).closest('form')!;
  await user.type(form.querySelector('input[type="date"]') as HTMLInputElement, '2026-12-30');
  const [start, end] = [...form.querySelectorAll('input[type="time"]')] as HTMLInputElement[];
  await user.type(start, '09:00');
  await user.type(end, '11:00');
  await user.click(screen.getByRole('button', { name: /Schedule retake session/ }));
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0]).toMatchObject({ classId: 'c1', session: 'rattrapage', examType: 'exam' });
});
