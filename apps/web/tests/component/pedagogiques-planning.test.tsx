import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, expect, test } from 'vitest';
import { openApp } from './app';
import { GATEWAY, server } from './server';

/** Course planning is the Planning module's job, not a Pédagogiques tab (feedback #774). */
beforeEach(() => {
  server.use(
    http.get(`${GATEWAY}/auth/me`, () => HttpResponse.json({ userId: 'u1', email: 'me@school.test', tenantId: 'school', role: 'Admin' })),
  );
});

test('Pédagogiques has no planning tab, and the sidebar keeps the Planning page', async () => {
  await openApp('/dashboard/pedagogiques', { role: 'Admin' });
  expect(await screen.findByRole('tab', { name: 'Academic calendar' })).toBeTruthy();
  expect(screen.queryByRole('tab', { name: 'Course planning' })).toBeNull();
  await waitFor(() => expect(document.querySelector('aside a[href="/dashboard/planning"]')).toBeTruthy());
});

test('an old planning-tab link opens the Planning page', async () => {
  await openApp('/dashboard/pedagogiques?tab=planning', { role: 'Admin' });
  await waitFor(() => expect(window.location.pathname).toBe('/dashboard/planning'));
});
