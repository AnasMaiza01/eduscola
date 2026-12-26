import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, expect, test } from 'vitest';
import { openApp } from './app';
import { GATEWAY, server } from './server';

/** The "Séances" attendance dialog: who is ticked present when it opens (feedback #780). */
const ROSTER = [
  { id: 's1', name: 'Ada LOVELACE', email: null, enrolled_at: '2026-09-01' },
  { id: 's2', name: 'Alan TURING', email: null, enrolled_at: '2026-09-01' },
  { id: 's3', name: 'Grace HOPPER', email: null, enrolled_at: '2026-09-01' },
];
const session = (records: Array<{ studentId: string; status: 'present' | 'absent' }>) => ({
  id: 'a1', classId: 'c1', className: 'ING 1', courseName: null, teacherName: null, date: '2026-12-26', time: '08:30', academicYearId: null,
  records, presentCount: records.filter((r) => r.status === 'present').length, absentCount: records.filter((r) => r.status === 'absent').length,
});

let marked: string[][] = [];
function school(records: Array<{ studentId: string; status: 'present' | 'absent' }>) {
  server.use(
    http.get(`${GATEWAY}/auth/me`, () => HttpResponse.json({ userId: 'u1', email: 'me@school.test', tenantId: 'school', role: 'Admin' })),
    http.get(`${GATEWAY}/classes`, () => HttpResponse.json({ classes: [{ id: 'c1', name: 'ING 1' }] })),
    http.get(`${GATEWAY}/teachers`, () => HttpResponse.json({ teachers: [] })),
    http.get(`${GATEWAY}/attendance/sessions/today`, () => HttpResponse.json({ sessions: [session(records)] })),
    http.get(`${GATEWAY}/attendance/sessions/a1`, () => HttpResponse.json({ session: session(records) })),
    http.get(`${GATEWAY}/classes/c1/students`, () => HttpResponse.json({ students: ROSTER })),
    http.get(`${GATEWAY}/students/photos`, () => HttpResponse.json({ photos: [] })),
    http.post(`${GATEWAY}/attendance/sessions/a1/mark`, async ({ request }) => {
      marked.push(((await request.json()) as { presentStudentIds: string[] }).presentStudentIds);
      return HttpResponse.json({ session: session(records) });
    }),
  );
}

async function openDialog() {
  const user = userEvent.setup();
  await openApp('/dashboard/attendance', { role: 'Admin' });
  await user.click(await screen.findByRole('tab', { name: 'Sessions' }));
  await user.click(await screen.findByRole('button', { name: /ING 1/ }));
  await screen.findByText('Ada LOVELACE');
  const row = (name: string) => within(screen.getByText(name).closest('li') as HTMLElement).getByRole('button');
  return { user, row };
}

beforeEach(() => { marked = []; });

test('a session with no marks opens with everyone present, and saving records only the absences', async () => {
  school([]);
  const { user, row } = await openDialog();
  expect(screen.getByText('3/3 present')).toBeTruthy();
  for (const name of ['Ada LOVELACE', 'Alan TURING', 'Grace HOPPER']) expect(row(name).textContent).toBe('Present');

  await user.click(row('Alan TURING'));
  expect(row('Alan TURING').textContent).toBe('Absent');
  await user.click(screen.getByRole('button', { name: 'Save attendance' }));
  await waitFor(() => expect(marked).toHaveLength(1));
  expect([...marked[0]].sort()).toEqual(['s1', 's3']);
});

test('saved marks are kept: an absent student stays absent, only an unmarked one defaults to present', async () => {
  school([{ studentId: 's1', status: 'present' }, { studentId: 's2', status: 'absent' }]);
  const { user, row } = await openDialog();
  expect(row('Ada LOVELACE').textContent).toBe('Present');
  expect(row('Alan TURING').textContent).toBe('Absent');
  expect(row('Grace HOPPER').textContent).toBe('Present');

  await user.click(screen.getByRole('button', { name: 'Save attendance' }));
  await waitFor(() => expect(marked).toHaveLength(1));
  expect([...marked[0]].sort()).toEqual(['s1', 's3']);
});
