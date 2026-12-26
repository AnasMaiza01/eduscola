import { describe, expect, it } from 'vitest';
import { PreEnrollController } from './pre-enroll.controller';
import { StudentsController } from './students.controller';

/** The sex of a student is required when a person records one, and is never guessed (feedback #784). */
function office(stored: string | null = null) {
  const writes: Array<Record<string, unknown>> = [];
  const controller = Object.assign(Object.create(StudentsController.prototype) as object, {
    scope: { resolve: async () => ({}), assertNotScoped: () => undefined },
    context: { get: () => ({ tenantId: 'school', correlationId: 'c' }) },
    core: { checkLimits: async () => ({ maxStudents: null, studentCount: 0 }) },
    call: async (_plugin: string, operation: string, payload: Record<string, unknown>) => {
      if (operation === 'get') return { student: { id: '1', gender: stored } };
      writes.push(payload);
      return { student: { id: '1' } };
    },
    bus: { request: async ({ payload }: { payload: Record<string, unknown> }) => { writes.push(payload); return { ok: true, payload: { student: { id: '1' } } }; } },
  }) as unknown as StudentsController;
  return { controller, writes };
}
const create = (c: StudentsController, body: Record<string, unknown>, role = 'Admin') => c.create(body, { user: { role } as never });
const who = { name: 'Ada LOVELACE', email: 'ada@school.test' };

describe('POST /students', () => {
  it.each(['M', 'F', 'male', 'Femme'])('accepts %s and stores it as sent', async (gender) => {
    const { controller, writes } = office();
    await create(controller, { ...who, gender });
    expect(writes).toEqual([{ ...who, gender }]);
  });

  it.each([undefined, '', '  ', 'x'])('refuses %j and writes nothing', async (gender) => {
    const { controller, writes } = office();
    await expect(create(controller, { ...who, gender })).rejects.toMatchObject({ status: 400 });
    expect(writes).toEqual([]);
  });

  it('lets an Admin import a student whose source records no sex, without inventing one', async () => {
    const { controller, writes } = office();
    await create(controller, { ...who, genderUnknown: true });
    expect(writes).toEqual([who]);
  });

  it('keeps that way in to Admins, and never for an unreadable value', async () => {
    const a = office();
    await expect(create(a.controller, { ...who, genderUnknown: true }, 'Manager')).rejects.toMatchObject({ status: 400 });
    await expect(create(a.controller, { ...who, genderUnknown: true, gender: 'x' })).rejects.toMatchObject({ status: 400 });
    expect(a.writes).toEqual([]);
  });
});

describe('PATCH /students/:id', () => {
  it('edits a record that never had a sex, with or without the blank field', async () => {
    const { controller, writes } = office(null);
    await controller.update('1', { phone1: '20000000' });
    await controller.update('1', { gender: '', phone1: '20000001' });
    expect(writes).toHaveLength(2);
  });

  it.each(['', null, 'x'])('does not let a recorded sex become %j', async (gender) => {
    const { controller, writes } = office('F');
    await expect(controller.update('1', { gender })).rejects.toMatchObject({ status: 400 });
    expect(writes).toEqual([]);
  });

  it('lets a recorded sex be corrected', async () => {
    const { controller, writes } = office('F');
    await controller.update('1', { gender: 'M' });
    expect(writes).toEqual([{ gender: 'M', id: '1' }]);
  });
});

describe('POST /pre-enroll (public)', () => {
  it('refuses an application without the sex before anything is written', async () => {
    let sent = 0;
    const controller = Object.assign(Object.create(PreEnrollController.prototype) as object, {
      antiSpam: { throttle: () => false },
      bus: { request: async () => { sent += 1; return { ok: true, payload: {} }; } },
    }) as unknown as PreEnrollController;
    const req = { ip: '1.1.1.1', tenantCode: 'school' };
    await expect(controller.submit(req, { firstName: 'Ada', lastName: 'Lovelace', email: 'ada@school.test' })).rejects.toMatchObject({
      status: 400, message: 'gender is required (male or female)',
    });
    expect(sent).toBe(0);
  });
});
