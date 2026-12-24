import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { expect, test } from 'vitest';
import { openApp } from './app';
import { GATEWAY, server } from './server';

test('the re-enrollment list is paged and can be searched (feedback #752)', async () => {
  const students = Array.from({ length: 25 }, (_, i) => ({ id: String(i + 1), name: `Student ${String(i + 1).padStart(2, '0')}`, email: `s${i + 1}@school.test`, program_id: null }));
  const year = (id: string, name: string, start: string, isActive: boolean) => ({ id, name, startDate: start, endDate: start, isActive });
  server.use(
    http.get(`${GATEWAY}/academic-years`, () => HttpResponse.json({ years: [year('2', '2025/2026', '2025-09-01', true), year('1', '2024/2025', '2024-09-01', false)] })),
    http.get(`${GATEWAY}/students`, () => HttpResponse.json({ students })),
    http.get(`${GATEWAY}/programs`, () => HttpResponse.json({ programs: [] })),
    http.get(`${GATEWAY}/classes`, () => HttpResponse.json({ classes: [] })),
    http.post(`${GATEWAY}/students/re-enroll/preview`, () => HttpResponse.json({ items: [] })),
  );
  await openApp('/dashboard/scolarite?tab=re-enrollments', { role: 'Admin' });

  expect(await screen.findByText('Student 01')).toBeTruthy();
  expect(screen.queryByText('Student 21')).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(screen.getByText('Student 21')).toBeTruthy();

  await userEvent.type(screen.getByRole('searchbox', { name: 'Search by name or email' }), 'student 07');
  expect(screen.getByText('Student 07')).toBeTruthy();
  expect(screen.queryByText('Student 01')).toBeNull();
});
