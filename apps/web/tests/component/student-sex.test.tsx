import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { expect, test } from 'vitest';
import { openApp } from './app';
import { GATEWAY, server } from './server';

/** The sex field is required where a student is recorded (feedback #784). */
const asAdmin = () => server.use(
  http.get(`${GATEWAY}/auth/me`, () => HttpResponse.json({ userId: 'u1', email: 'me@school.test', tenantId: 'school', role: 'Admin' })),
  http.get(`${GATEWAY}/students`, () => HttpResponse.json({ students: [] })),
  http.get(`${GATEWAY}/classes`, () => HttpResponse.json({ classes: [] })),
  http.get(`${GATEWAY}/programs`, () => HttpResponse.json({ programs: [] })),
);

test('Add Student asks for the sex', async () => {
  asAdmin();
  const user = userEvent.setup();
  await openApp('/dashboard/scolarite?tab=students', { role: 'Admin' });
  await user.click((await screen.findAllByRole('button', { name: 'Add Student' }))[0]);
  const gender = (await screen.findByRole('option', { name: 'Female' })).closest('select') as HTMLSelectElement;
  expect(gender.required).toBe(true);
  expect(gender.value).toBe('');
});

test('the public pre-enrollment form asks for it too', async () => {
  await openApp('/pre-enroll');
  const gender = (await screen.findByRole('option', { name: 'Female' })).closest('select') as HTMLSelectElement;
  expect(gender.required).toBe(true);
});
