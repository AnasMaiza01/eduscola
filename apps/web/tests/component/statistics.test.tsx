import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, test } from 'vitest';
import { openApp } from './app';
import { GATEWAY, server } from './server';

/** States of the Statistics module. The figures themselves are asserted by e2e:statistics. */
const period = { academicYearId: '1', academicYearName: '2025/2026', previousAcademicYearId: null, previousAcademicYearName: null };
const quality = { demoExcluded: { programs: 0, groups: 0, courses: 0, students: 0 }, unavailableSources: [] };
const TABS = ['Overview', 'Enrolment', 'Teachers', 'Assessments', 'Attendance', 'Finance'];

beforeEach(() => {
  server.use(http.get(`${GATEWAY}/statistics/attendance`, () => HttpResponse.json({
    period, quality, rate: { value: null, n: 4, status: 'insufficient', reason: 'small_sample' },
    sessions: 1, present: 3, absent: 1, justified: 0, byGroup: [], byMonth: [],
  })));
});

describe('statistics module', () => {
  test('an Admin gets every section', async () => {
    await openApp('/dashboard/statistics', { role: 'Admin' });
    expect(await screen.findByRole('heading', { name: 'Statistics' })).toBeTruthy();
    for (const name of TABS) expect(screen.getByRole('tab', { name })).toBeTruthy();
    await waitFor(() => expect(document.querySelector('aside a[href="/dashboard/statistics"]')).toBeTruthy());
  });

  test('a Manager gets neither the grade nor the attendance sections', async () => {
    await openApp('/dashboard/statistics', { role: 'Manager' });
    expect(await screen.findByRole('tab', { name: 'Overview' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Finance' })).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('tab', { name: 'Assessments' })).toBeNull());
    expect(screen.queryByRole('tab', { name: 'Attendance' })).toBeNull();
  });

  test('a Teacher has no entry in the sidebar', async () => {
    await openApp('/dashboard', { role: 'Teacher' });
    await waitFor(() => expect(document.querySelectorAll('aside a[href^="/dashboard/"]').length).toBeGreaterThan(3));
    expect(document.querySelector('aside a[href="/dashboard/statistics"]')).toBeNull();
  });

  test('a small sample is explained, never shown as a percentage', async () => {
    await openApp('/dashboard/statistics', { role: 'Admin' });
    await userEvent.click(await screen.findByRole('tab', { name: 'Attendance' }));
    expect((await screen.findAllByText('Too few records for a reliable rate (n = 4).')).length).toBeGreaterThan(0);
    expect(screen.queryByText('75%')).toBeNull();
  });

  test('a failed section offers a retry', async () => {
    server.use(http.get(`${GATEWAY}/statistics/finance`, () => HttpResponse.json({ message: 'boom' }, { status: 500 })));
    await openApp('/dashboard/statistics', { role: 'Admin' });
    await userEvent.click(await screen.findByRole('tab', { name: 'Finance' }));
    expect(await screen.findByText('Statistics could not be loaded')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
  });

  test('switching to French relabels the page in place', async () => {
    await openApp('/dashboard/statistics', { role: 'Admin' });
    const heading = await screen.findByRole('heading', { name: 'Statistics' });
    await userEvent.click(screen.getAllByRole('button', { name: /Français$/ })[0]);
    expect(await screen.findByRole('heading', { name: 'Statistiques' })).toBe(heading);
    expect(screen.getByRole('tab', { name: 'Effectifs' })).toBeTruthy();
    expect(document.documentElement.lang).toBe('fr');
  });
});
