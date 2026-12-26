import 'reflect-metadata';
import { expect, test } from 'vitest';
import { AcademicYearsController } from './scheduling.controllers';

const YEARS = [{ id: '8', isActive: false }, { id: '7', isActive: true }, { id: '6', isActive: false }, { id: '9', isActive: false }];

/** The years listed to `role` when the students module answers `students`. */
async function listed(role: string, students: { ok: boolean; payload?: unknown }) {
  const bus = { request: async (req: { targetPlugin: string }) => (req.targetPlugin === 'students' ? students : { ok: true, payload: { years: YEARS } }) };
  const context = { get: () => ({ tenantId: 'school_a', correlationId: 'c1', role, email: 'amal@example.test' }) };
  const { years } = (await new AcademicYearsController(bus as any, context as any).list()) as { years: Array<{ id: string }> };
  return years.map((y) => y.id);
}

test('a student lists only the years they are enrolled in (feedback #770)', async () => {
  expect(await listed('Student', { ok: true, payload: { yearIds: ['6', '9'] } })).toEqual(['6', '9']);
});

test('a student with no record, or no answer from the students module, gets the active year only', async () => {
  expect(await listed('Student', { ok: true, payload: { yearIds: [] } })).toEqual(['7']);
  expect(await listed('Student', { ok: false })).toEqual(['7']);
});

test('the other roles keep every year', async () => {
  for (const role of ['Admin', 'Manager', 'Teacher', 'Parent']) expect(await listed(role, { ok: false })).toEqual(['8', '7', '6', '9']);
});
