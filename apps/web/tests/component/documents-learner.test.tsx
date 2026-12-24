import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { expect, test } from 'vitest';
import { openApp, type Role } from './app';
import { GATEWAY, server } from './server';

test.each(['Student', 'Parent'] satisfies Role[])('a %s reaches Documents without the three step cards (feedback #749)', async (role) => {
  server.use(
    http.get(`${GATEWAY}/auth/me`, () => HttpResponse.json({ userId: 'u1', email: 'me@school.test', tenantId: 'school', role })),
    http.get(`${GATEWAY}/documents/*`, () => HttpResponse.json({ requests: [], types: [], documents: [] })),
    http.get(`${GATEWAY}/parent/*`, () => HttpResponse.json({ children: [] })),
  );
  await openApp('/dashboard/documents', { role });
  expect(await screen.findByText('No document requests')).toBeTruthy();
  expect(screen.queryByText('Choose a document')).toBeNull();
  expect(screen.queryByText('The school prepares it')).toBeNull();
});
