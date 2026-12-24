import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, test } from 'vitest';
import { openApp, type Role } from './app';
import { GATEWAY, server } from './server';

beforeEach(() => {
  server.use(http.get(`${GATEWAY}/iso/competencies`, () => HttpResponse.json({ competencies: [] })));
});

describe('competencies module', () => {
  test.each(['Admin', 'Teacher'] satisfies Role[])('a %s gets the assessment tab', async (role) => {
    await openApp('/dashboard/competencies', { role });
    expect(await screen.findByRole('tab', { name: 'Assess Students' })).toBeTruthy();
  });

  test.each(['Student', 'Parent'] satisfies Role[])('a %s gets the list only (feedback #747)', async (role) => {
    await openApp('/dashboard/competencies', { role });
    expect(await screen.findByText('No competencies.')).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'Assess Students' })).toBeNull();
  });
});
