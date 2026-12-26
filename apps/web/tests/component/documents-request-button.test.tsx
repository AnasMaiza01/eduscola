import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { expect, test } from 'vitest';
import { openApp, type Role } from './app';
import { GATEWAY, server } from './server';

/** Documents → Requests: "New request" belongs to the people who ask (feedback #782). */
function school(role: Role) {
  server.use(
    http.get(`${GATEWAY}/auth/me`, () => HttpResponse.json({ userId: 'u1', email: 'me@school.test', tenantId: 'school', role })),
    http.get(`${GATEWAY}/documents/*`, () => HttpResponse.json({ requests: [], types: [], documents: [] })),
    http.get(`${GATEWAY}/parent/*`, () => HttpResponse.json({ children: [] })),
  );
}

test.each(['Student', 'Parent'] satisfies Role[])('a %s has the New request button', async (role) => {
  school(role);
  await openApp('/dashboard/documents', { role });
  expect(await screen.findByRole('button', { name: 'New request' })).toBeTruthy();
});

test.each(['Admin', 'Manager'] satisfies Role[])('a %s has Generate & send, not New request', async (role) => {
  school(role);
  await openApp('/dashboard/documents', { role });
  expect(await screen.findByRole('button', { name: 'Generate & send' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'New request' })).toBeNull();
});
