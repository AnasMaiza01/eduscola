import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { expect, test } from 'vitest';
import { openApp } from './app';
import { GATEWAY, server } from './server';

/** Scheduling an exam: DS or exam is asked, never assumed (feedback #773). */
const exam = (id: string, name: string, examType: string | null) => ({
  id, classId: 'c1', className: 'ING 1', courseId: null, courseName: null, teacherName: null, name, date: '2026-12-28', startTime: '09:00', endTime: '11:00',
  room: null, roomId: null, roomName: null, invigilators: [], invigilatorNames: [], coefficient: 1, description: null, academicYearId: null,
  semester: 'S1', session: 'normal', status: 'scheduled', examType,
});

test('the list shows the type, and a new exam cannot be scheduled without one', async () => {
  const sent: Array<Record<string, unknown>> = [];
  server.use(
    http.get(`${GATEWAY}/auth/me`, () => HttpResponse.json({ userId: 'u1', email: 'me@school.test', tenantId: 'school', role: 'Admin' })),
    http.get(`${GATEWAY}/exams`, () => HttpResponse.json({ exams: [exam('1', 'Cryptographie', 'ds'), exam('2', 'Ancien examen', null)] })),
    http.get(`${GATEWAY}/classes`, () => HttpResponse.json({ classes: [{ id: 'c1', name: 'ING 1', course_id: 'k1', course_name: 'Réseaux' }] })),
    http.get(`${GATEWAY}/classes/:id/course-teachers`, () => HttpResponse.json({ assignments: [] })),
    http.get(`${GATEWAY}/teachers`, () => HttpResponse.json({ teachers: [] })),
    http.get(`${GATEWAY}/scheduling/rooms`, () => HttpResponse.json({ rooms: [] })),
    http.post(`${GATEWAY}/exams`, async ({ request }) => {
      sent.push((await request.json()) as Record<string, unknown>);
      return HttpResponse.json({ exam: exam('3', 'Réseaux', 'exam') });
    }),
  );
  const user = userEvent.setup();
  await openApp('/dashboard/pedagogiques?tab=exams', { role: 'Admin' });
  const cell = async (name: string) => (await screen.findByText(name)).closest('tr')!.textContent;
  expect(await cell('Cryptographie')).toContain('DS');
  expect(await cell('Ancien examen')).not.toContain('DS');

  await user.click(screen.getByRole('button', { name: 'Schedule exam' }));
  const submit = () => screen.getAllByRole('button', { name: 'Schedule exam' }).at(-1)!;
  const radio = (name: string) => screen.getByRole('radio', { name }) as HTMLInputElement;
  expect(radio('DS').checked).toBe(false);
  expect(radio('Exam').checked).toBe(false);
  expect(radio('DS').required).toBe(true);

  const classSelect = screen.getByRole('option', { name: 'ING 1 · Réseaux' }).closest('select') as HTMLSelectElement;
  await user.selectOptions(classSelect, 'c1');
  const subject = await waitFor(() => screen.getByRole('option', { name: 'Réseaux' }).closest('select') as HTMLSelectElement);
  await user.selectOptions(subject, 'k1');
  await user.type(document.querySelector('form input[type="date"]') as HTMLInputElement, '2026-12-30');
  await user.click(submit());
  expect(sent).toEqual([]);

  await user.click(radio('Exam'));
  await user.click(submit());
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0]).toMatchObject({ classId: 'c1', examType: 'exam' });
});
