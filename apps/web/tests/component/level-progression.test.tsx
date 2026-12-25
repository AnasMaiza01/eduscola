import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { expect, test } from 'vitest';
import { openApp } from './app';
import { GATEWAY, server } from './server';

/** The open picker's own list: the page's native selects have options too. */
const list = async () => within(await screen.findByRole('listbox'));

const row = (id: string | null, label: string, over: Record<string, unknown> = {}) => ({
  id, programId: '10', programName: 'Engineering', cycle: 'Cycle A', labels: [label], hasClasses: true, nextLevelId: null, end: false, status: 'unconfigured', ...over,
});

test('level progression: shows each level with its status and saves the edited rules together', async () => {
  let saved: unknown = null;
  const levels = [row('1', '1A'), row(null, '2A'), row('3', '3A', { end: true, status: 'end' })];
  server.use(
    http.get(`${GATEWAY}/students/level-progressions`, () => HttpResponse.json({ levels })),
    http.put(`${GATEWAY}/students/level-progressions`, async ({ request }) => { saved = await request.json(); return HttpResponse.json({ saved: 1 }); }),
  );
  await openApp('/dashboard/scolarite/level-progression', { role: 'Admin' });

  expect(await screen.findByRole('heading', { name: 'Level progression settings' })).toBeTruthy();
  expect(await screen.findByText('2 level(s) have no usable rule')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Back to re-enrollments' }).getAttribute('href')).toBe('/dashboard/scolarite?tab=re-enrollments');
  const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
  expect(save.disabled).toBe(true);

  const picker = screen.getByLabelText('Next level for Engineering · 1A');
  await userEvent.click(picker);
  await userEvent.type(picker, '2A');
  await userEvent.click((await list()).getByRole('option', { name: '2A' }));
  expect(screen.getByText('1 unsaved change(s)')).toBeTruthy();
  expect(save.disabled).toBe(false);

  await userEvent.click(save);
  await waitFor(() => expect(saved).toEqual({ rules: [{ source: { levelId: '1' }, target: { programId: '10', label: '2A' } }] }));
});

test('level progression: a refused save is shown and the edit is kept', async () => {
  server.use(
    http.get(`${GATEWAY}/students/level-progressions`, () => HttpResponse.json({ levels: [row('1', '1A'), row('2', '2A', { nextLevelId: '1', status: 'configured' })] })),
    http.put(`${GATEWAY}/students/level-progressions`, () => HttpResponse.json({ message: 'invalid level progression: these levels lead back to themselves (1A → 2A)' }, { status: 400 })),
  );
  await openApp('/dashboard/scolarite/level-progression', { role: 'Admin' });

  const picker = await screen.findByLabelText('Next level for Engineering · 1A');
  await userEvent.click(picker);
  await userEvent.click((await list()).getByRole('option', { name: '2A' }));
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect((await screen.findByRole('alert')).textContent).toContain('lead back to themselves');
  expect(screen.getByText('1 unsaved change(s)')).toBeTruthy();
});

test('level progression: the next level is a level, not a programme (feedback #755)', async () => {
  let saved: any = null;
  const other = { programId: '20', programName: 'Finance' };
  const levels = [row('1', 'Year 1'), row(null, 'Year 2'), row(null, 'Year 3', other), row('9', 'Year 2', other)];
  server.use(
    http.get(`${GATEWAY}/students/level-progressions`, () => HttpResponse.json({ levels })),
    http.put(`${GATEWAY}/students/level-progressions`, async ({ request }) => { saved = await request.json(); return HttpResponse.json({ saved: 2 }); }),
  );
  await openApp('/dashboard/scolarite/level-progression', { role: 'Admin' });
  const names = async () => (await list()).getAllByRole('option').map((o) => o.textContent);

  // The list holds the programme's own levels; a level only another programme has is not offered here (feedback #757).
  await userEvent.click(await screen.findByLabelText('Next level for Engineering · Year 1'));
  expect(await names()).toEqual(['Year 2', 'End of curriculum', 'Level of another programme…']);
  await userEvent.click((await list()).getByRole('option', { name: 'Year 2' }));
  expect(screen.queryByText(/This programme has no class at this level/)).toBeNull();

  // Year 3 is reached through another programme, which has the class: no programme needs choosing.
  await userEvent.click(screen.getByLabelText('Next level for Engineering · Year 2'));
  await userEvent.click((await list()).getByRole('option', { name: 'Level of another programme…' }));
  await userEvent.click(screen.getByLabelText('Next level for Engineering · Year 2'));
  await userEvent.click((await list()).getByRole('option', { name: /Finance · Year 3/ }));
  expect(screen.queryByText(/This programme has no class at this level/)).toBeNull();

  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(saved?.rules).toEqual([
    { source: { levelId: '1' }, target: { programId: '10', label: 'Year 2' } },
    { source: { programId: '10', label: 'Year 2' }, target: { programId: '20', label: 'Year 3' } },
  ]));
});

test('level progression: a level of one other programme stays reachable; a level without classes is no row', async () => {
  let saved: any = null;
  const levels = [
    row('1', 'Year 2', { nextLevelId: '2', status: 'configured' }), row('2', 'Year 3', { hasClasses: false }),
    row('5', 'Year 1', { programId: '20', programName: 'Finance' }),
  ];
  server.use(
    http.get(`${GATEWAY}/students/level-progressions`, () => HttpResponse.json({ levels })),
    http.put(`${GATEWAY}/students/level-progressions`, async ({ request }) => { saved = await request.json(); return HttpResponse.json({ saved: 1 }); }),
  );
  await openApp('/dashboard/scolarite/level-progression', { role: 'Admin' });

  const picker = await screen.findByLabelText('Next level for Engineering · Year 2') as HTMLInputElement;
  expect(picker.value).toBe('Year 3');
  expect(screen.queryByLabelText('Next level for Engineering · Year 3')).toBeNull();
  expect(screen.getByText('1 level(s) have no usable rule')).toBeTruthy();

  await userEvent.click(picker);
  await userEvent.click((await list()).getByRole('option', { name: 'Level of another programme…' }));
  await userEvent.click(picker);
  await userEvent.click((await list()).getByRole('option', { name: /Finance · Year 1/ }));
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(saved?.rules).toEqual([{ source: { levelId: '1' }, target: { levelId: '5' } }]));
});

test('level progression: the save bar scrolls with the page (feedback #756)', async () => {
  server.use(http.get(`${GATEWAY}/students/level-progressions`, () => HttpResponse.json({ levels: [row('1', '1A')] })));
  await openApp('/dashboard/scolarite/level-progression', { role: 'Admin' });
  const save = await screen.findByRole('button', { name: 'Save' });
  expect(save.closest('.sticky, .fixed')).toBeNull();
});

test('re-enrollments: the level is configured, not picked; missing rules are announced', async () => {
  const year = (id: string, name: string, start: string, isActive: boolean) => ({ id, name, startDate: start, endDate: start, isActive });
  let body: any = null;
  server.use(
    http.get(`${GATEWAY}/academic-years`, () => HttpResponse.json({ years: [year('2', '2025/2026', '2025-09-01', true), year('1', '2024/2025', '2024-09-01', false)] })),
    http.get(`${GATEWAY}/students`, () => HttpResponse.json({ students: [{ id: '1', name: 'Student One', email: 's1@school.test', program_id: null }] })),
    http.get(`${GATEWAY}/programs`, () => HttpResponse.json({ programs: [] })),
    http.get(`${GATEWAY}/classes`, () => HttpResponse.json({ classes: [] })),
    http.post(`${GATEWAY}/students/re-enroll/preview`, async ({ request }) => {
      body = await request.json();
      const from = { programId: '10', programName: 'Engineering', level: '1A', classId: null, className: null };
      return HttpResponse.json({ items: [{ studentId: '1', name: 'Student One', status: 'missing_rule', from, to: null }] });
    }),
  );
  await openApp('/dashboard/scolarite?tab=re-enrollments', { role: 'Admin' });

  expect(await screen.findByText('No progression rule for this level')).toBeTruthy();
  expect(screen.getByText(/1 student\(s\) are at a level with no usable progression rule/)).toBeTruthy();
  const links = screen.getAllByRole('link', { name: 'Configure level progression' });
  expect(links[0].getAttribute('href')).toBe('/dashboard/scolarite/level-progression');
  expect(screen.queryByText('Another level…')).toBeNull();
  expect(body.levelMode).toBe('next');

  await userEvent.click(screen.getByRole('checkbox', { name: 'Repeating the year (same level)' }));
  await waitFor(() => expect(body.levelMode).toBe('same'));
});

test('level progression: an empty year below a taught one is a row, without counting as missing a rule (feedback #758)', async () => {
  const levels = [row(null, 'Year 1', { hasClasses: false, implied: true }), row('3', 'Year 2')];
  server.use(http.get(`${GATEWAY}/students/level-progressions`, () => HttpResponse.json({ levels })));
  await openApp('/dashboard/scolarite/level-progression', { role: 'Admin' });
  expect(await screen.findByLabelText('Next level for Engineering · Year 1')).toBeTruthy();
  expect(screen.getByText('No class at this level yet')).toBeTruthy();
  expect(screen.getByText('1 level(s) have no usable rule')).toBeTruthy();
});
