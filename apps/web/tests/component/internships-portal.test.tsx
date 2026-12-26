import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { expect, test } from 'vitest';
import { openApp } from './app';
import { GATEWAY, server } from './server';

test('a student with no record in the year is told so instead of an endless loader (feedback #769)', async () => {
  server.use(
    http.get(`${GATEWAY}/internships/me`, () => HttpResponse.json({ message: 'no student record in this academic year' }, { status: 403 })),
  );
  await openApp('/dashboard/internships', { role: 'Student' });

  expect(await screen.findByText(/You are not enrolled in this academic year/)).toBeTruthy();
  expect(screen.queryByText('Loading…')).toBeNull();
  expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
});
