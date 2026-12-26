import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { expect, test } from 'vitest';
import { openApp } from './app';
import { GATEWAY, server } from './server';

/** "All" shows how many requests it lists, and every chip follows the search (feedback #781). */
const request = (id: string, studentName: string, status: string) => ({
  id, studentId: `s${id}`, studentName, typeName: 'Certificat de scolarité', status, notes: null, createdAt: '2026-12-26T10:00:00.000Z',
});

test('the chips count the requests they would list', async () => {
  server.use(
    http.get(`${GATEWAY}/auth/me`, () => HttpResponse.json({ userId: 'u1', email: 'me@school.test', tenantId: 'school', role: 'Admin' })),
    http.get(`${GATEWAY}/documents/requests`, () => HttpResponse.json({
      requests: [request('1', 'Arwa ABED', 'ready'), request('2', 'Wided ARFAOUI', 'ready'), request('3', 'Wided ARFAOUI', 'requested')],
    })),
    http.get(`${GATEWAY}/documents/requests/archived`, () => HttpResponse.json({ requests: [] })),
    http.get(`${GATEWAY}/documents/types`, () => HttpResponse.json({ types: [] })),
    http.get(`${GATEWAY}/students`, () => HttpResponse.json({ students: [] })),
  );
  const user = userEvent.setup();
  await openApp('/dashboard/documents', { role: 'Admin' });
  const chip = (name: RegExp) => screen.getByRole('button', { name }).textContent;
  await waitFor(() => expect(chip(/^All/)).toBe('All3'));
  expect(chip(/^Ready/)).toBe('Ready2');

  await user.type(screen.getByPlaceholderText('Search by name or document'), 'wided');
  await waitFor(() => expect(chip(/^All/)).toBe('All2'));
  expect(chip(/^Ready/)).toBe('Ready1');
  // The status filter does not change what "All" would list.
  await user.click(screen.getByRole('button', { name: /^Ready/ }));
  expect(chip(/^All/)).toBe('All2');
});
