import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { expect, test } from 'vitest';
import { openApp } from './app';
import { GATEWAY, server } from './server';

test('the results publication list is paged (feedback #767)', async () => {
  const classes = Array.from({ length: 25 }, (_, i) => ({ id: String(i + 1), name: `Class ${String(i + 1).padStart(2, '0')}` }));
  server.use(
    http.get(`${GATEWAY}/classes`, () => HttpResponse.json({ classes })),
    http.get(`${GATEWAY}/grades/publication`, () => HttpResponse.json({ publications: [] })),
  );
  await openApp('/dashboard/evaluations', { role: 'Admin' });

  await userEvent.click(await screen.findByRole('tab', { name: 'Publication' }));
  expect(await screen.findByText('Class 01')).toBeTruthy();
  expect(screen.queryByText('Class 21')).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(screen.getByText('Class 21')).toBeTruthy();
  expect(screen.queryByText('Class 01')).toBeNull();
});
