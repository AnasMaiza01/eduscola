import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { expect, test } from 'vitest';
import { openApp } from './app';
import { GATEWAY, server } from './server';

/** Pédagogiques → teacher absences: the lists follow the absent teacher (feedback #772). */
const teacher = (id: string, name: string) => ({ id, name, email: `${id}@school.test`, subject: null, created_at: '', updated_at: '' });
const options = (select: HTMLSelectElement) => [...select.options].map((o) => o.textContent);
const selectOf = (placeholder: string) => screen.getByRole('option', { name: placeholder }).closest('select') as HTMLSelectElement;

test('picking the absent teacher keeps only their classes and the teachers of the same subject', async () => {
  server.use(
    http.get(`${GATEWAY}/teachers`, () => HttpResponse.json({ teachers: [teacher('t1', 'Amine KAROUI'), teacher('t2', 'Salma JEBALI'), teacher('t3', 'Yassine KHLIFI'), teacher('t4', 'Ines TRABELSI')] })),
    http.get(`${GATEWAY}/classes`, () => HttpResponse.json({ classes: [{ id: 'c1', name: 'ING 1' }, { id: 'c2', name: 'ING 2' }, { id: 'c3', name: 'LICENCE 3' }] })),
    http.get(`${GATEWAY}/classes/course-teachers`, () => HttpResponse.json({ assignments: [
      { id: 'a1', teacherId: 't1', classId: 'c1', courseId: 'algo' },
      { id: 'a2', teacherId: 't2', classId: 'c2', courseId: 'algo' },
      { id: 'a3', teacherId: 't3', classId: 'c2', courseId: 'english' },
    ] })),
    // t1 also has a planned séance in LICENCE 3, for a subject t4 teaches as a course teacher.
    http.get(`${GATEWAY}/planning/seances`, () => HttpResponse.json({ seances: [{ id: 'p1', professeurId: 't1', classeId: 'c3', matiereId: 'java' }] })),
    http.get(`${GATEWAY}/courses`, () => HttpResponse.json({ courses: [{ id: 'java', name: 'Java', teachers: [{ id: 't4', name: 'Ines TRABELSI' }], teacher_id: 't4' }] })),
    http.get(`${GATEWAY}/teacher-attendance`, () => HttpResponse.json({ attendance: [] })),
  );
  const user = userEvent.setup();
  await openApp('/dashboard/pedagogiques', { role: 'Admin' });

  const teachers = await waitFor(() => { const s = selectOf('Teacher'); expect(s.options.length).toBe(5); return s; });
  const classes = selectOf('Affected class (optional)');
  const replacement = selectOf('Replacement teacher (optional)');
  await waitFor(() => expect(options(classes)).toEqual(['Affected class (optional)', 'ING 1', 'ING 2', 'LICENCE 3']));

  await user.selectOptions(teachers, 't1');
  await waitFor(() => expect(options(classes)).toEqual(['Affected class (optional)', 'ING 1', 'LICENCE 3']));
  expect(options(replacement)).toEqual(['Replacement teacher (optional)', 'Salma JEBALI', 'Ines TRABELSI']);

  // With the class picked, only the subject taught there counts.
  await user.selectOptions(classes, 'c3');
  await waitFor(() => expect(options(replacement)).toEqual(['Replacement teacher (optional)', 'Ines TRABELSI']));

  // Another teacher: the class picked for the first one is dropped.
  await user.selectOptions(teachers, 't3');
  await waitFor(() => expect(options(classes)).toEqual(['Affected class (optional)', 'ING 2']));
  expect(classes.value).toBe('');
  expect(options(replacement)).toEqual(['No other teacher of the same subjects']);
});
