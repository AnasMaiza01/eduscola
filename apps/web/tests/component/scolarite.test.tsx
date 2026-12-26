import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, test } from 'vitest';
import { openApp } from './app';
import { GATEWAY, server } from './server';

/** Scolarité: the dashboard cards, the class-assignment picker and the Notes subject list. */
const student = (id: string, name: string, status: string, classId: string | null) => ({
  id, name, email: `${id}@school.test`, status, class_id: classId, created_at: '', updated_at: '',
});
const STUDENTS = [
  student('s1', 'Ada LOVELACE', 'registered', 'c1'),
  student('s2', 'Alan TURING', 'registered', 'c2'),
  student('s3', 'Grace HOPPER', 'dropped_out', null),
  student('s4', 'Edsger DIJKSTRA', 'graduated', 'c2'),
];
const CLASSES = [
  { id: 'c1', name: 'ING SSIR 2 G1', program_id: 'p1', level: '2ème année', course_id: '' },
  { id: 'c2', name: 'ING SSIR 2 G2', program_id: 'p1', level: '2ème année', course_id: '' },
];
const course = (id: string, name: string, moduleId: string) => ({ id, name, module_id: moduleId, program_id: null, teachers: [], coefficient: 2 });

let listedCourses: string[] = [];
beforeEach(() => {
  listedCourses = [];
  server.use(
    http.get(`${GATEWAY}/auth/me`, () => HttpResponse.json({ userId: 'u1', email: 'me@school.test', tenantId: 'school', role: 'Admin' })),
    http.get(`${GATEWAY}/students`, () => HttpResponse.json({ students: STUDENTS })),
    http.get(`${GATEWAY}/teachers`, () => HttpResponse.json({ teachers: [] })),
    http.get(`${GATEWAY}/classes`, () => HttpResponse.json({ classes: CLASSES })),
    http.get(`${GATEWAY}/student-requests`, () => HttpResponse.json({ requests: [] })),
    http.get(`${GATEWAY}/classes/:id/students`, () => HttpResponse.json({ students: [] })),
    http.get(`${GATEWAY}/classes/:id/course-teachers`, () => HttpResponse.json({ assignments: [] })),
    http.get(`${GATEWAY}/grades/class/:id`, () => HttpResponse.json({ grades: [] })),
    http.get(`${GATEWAY}/modules`, () => HttpResponse.json({ modules: [
      { id: 'm1', name: 'Cryptographie', code: 'UE1', studyYear: 2, semester: 1, programId: 'p1' },
      { id: 'm9', name: 'Stage', code: 'UE9', studyYear: 3, semester: 1, programId: 'p1' },
    ] })),
    http.get(`${GATEWAY}/courses`, ({ request }) => {
      listedCourses.push(new URL(request.url).search);
      return HttpResponse.json({ courses: [course('k1', 'Cryptographie', 'm1'), course('k9', 'Projet de fin d’études', 'm9')] });
    }),
    http.get(`${GATEWAY}/courses/:id`, () => HttpResponse.json({ course: course('k1', 'Cryptographie', 'm1') })),
  );
});

describe('dashboard cards (feedback #775)', () => {
  test('every enrolment status has its count', async () => {
    await openApp('/dashboard/scolarite', { role: 'Admin' });
    const card = (label: string) => screen.getByRole('button', { name: new RegExp(`^${label}`) }).textContent;
    await waitFor(() => expect(card('Total students')).toBe('Total students4'));
    expect(card('Pre-enrolled')).toBe('Pre-enrolled0');
    expect(card('Registered')).toBe('Registered2');
    expect(card('Graduated')).toBe('Graduated1');
    expect(card('Dropped out')).toBe('Dropped out1');
  });

  test('the Dropped out card opens the list that holds them: the Archives', async () => {
    const user = userEvent.setup();
    const asked: string[] = [];
    server.use(http.get(`${GATEWAY}/students`, ({ request }) => {
      asked.push(new URL(request.url).search);
      return HttpResponse.json({ students: STUDENTS });
    }));
    await openApp('/dashboard/scolarite', { role: 'Admin' });
    await user.click(await screen.findByRole('button', { name: /^Dropped out/ }));
    await waitFor(() => expect(asked.some((q) => q.includes('status=dropped_out'))).toBe(true));
    expect(screen.getByRole('button', { name: /^Archives/, pressed: true })).toBeTruthy();
  });
});

describe('class assignment (feedback #776)', () => {
  test('students already in the chosen class are hidden, and are not left selected', async () => {
    const user = userEvent.setup();
    const sent: unknown[] = [];
    server.use(http.post(`${GATEWAY}/students/assign-batch`, async ({ request }) => {
      sent.push(await request.json());
      // One is refused (class full): that student has not moved and stays listed.
      return HttpResponse.json({ total: 2, succeeded: 1, failed: 1, results: [{ id: 's2', ok: true }, { id: 's4', ok: false, error: 'full' }] });
    }));
    await openApp('/dashboard/scolarite?tab=class-assignment', { role: 'Admin' });
    const boxOf = (name: string) => within(screen.getByText(name).closest('label') as HTMLElement).getByRole('checkbox');
    await screen.findByText('Ada LOVELACE');
    await user.click(boxOf('Ada LOVELACE'));
    await user.click(boxOf('Alan TURING'));
    await user.click(boxOf('Edsger DIJKSTRA'));

    const target = () => screen.getByRole('option', { name: 'Select a class' }).closest('select') as HTMLSelectElement;
    await user.selectOptions(target(), 'c1');
    expect(screen.queryByText('Ada LOVELACE')).toBeNull();
    expect(screen.getByText('2 / 3 selected')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Assign selected' }));
    await waitFor(() => expect(sent).toEqual([{ studentIds: ['s2', 's4'], classId: 'c1' }]));
    await waitFor(() => expect(screen.queryByText('Alan TURING')).toBeNull());
    expect(screen.getByText('Edsger DIJKSTRA')).toBeTruthy();

    // Another class: the hidden students come back, the ones in it go.
    await user.selectOptions(target(), 'c2');
    expect(screen.getByText('Ada LOVELACE')).toBeTruthy();
    expect(screen.queryByText('Edsger DIJKSTRA')).toBeNull();
  });
});

describe('Notes subject list (feedback #779)', () => {
  test('a class with no teacher affectation offers its year’s subjects from the study plan', async () => {
    const user = userEvent.setup();
    await openApp('/dashboard/scolarite?tab=grades', { role: 'Admin' });
    const classSelect = await waitFor(() => screen.getByRole('option', { name: 'ING SSIR 2 G1' }).closest('select') as HTMLSelectElement);
    await user.selectOptions(classSelect, 'c1');
    // One subject for the year, so it is picked and the list is usable.
    const subject = await waitFor(() => screen.getByRole('option', { name: 'Select a subject…' }).closest('select') as HTMLSelectElement);
    await waitFor(() => expect(subject.value).toBe('k1'));
    expect(subject.disabled).toBe(false);
    expect([...subject.options].map((o) => o.textContent)).not.toContain('Projet de fin d’études');
    expect(listedCourses.length).toBeGreaterThan(0);
  });
});
