import type { PluginRegistration } from '@eduscola/contracts';
import { expect, test } from 'vitest';
import students from './index';

/** A previous year's row, as a re-enrolment leaves it (feedback #746). */
const STORED = 'amal@example.test+prev-8319@history.internal';

type Handler = (payload: Record<string, unknown>, ctx: unknown) => Promise<Record<string, any>>;

/** The plugin's handlers over a database that answers every read with `row` and records every statement. */
function plugin(row: Record<string, unknown>, noLiveAddress = false) {
  const handlers = new Map<string, Handler>();
  students.register({ onEvent: () => undefined, onRequest: (name, _version, handler) => void handlers.set(name, handler as Handler) } as PluginRegistration);
  const statements: Array<{ sql: string; params: unknown[] }> = [];
  const query = async (sql: string, params: unknown[] = []) => {
    statements.push({ sql, params });
    // Nobody is enrolled in the target year yet.
    if (noLiveAddress && /lower\(s\.email\) = \$1 ORDER/.test(sql)) return [];
    return /previous_student_id = \$2/.test(sql) ? [] : [{ ...row }];
  };
  const tx = { query, emit: () => undefined, inYear: (_year: string, fn: () => unknown) => fn() };
  const ctx = {
    db: { query, allYears: () => ({ query }) },
    tx: (fn: (t: typeof tx) => unknown) => fn(tx),
    request: async () => ({ ok: false }),
    logger: { info: () => undefined, warn: () => undefined },
  };
  return { call: (name: string, payload: Record<string, unknown>) => handlers.get(name)!(payload, ctx), statements };
}

test('no answer shows the archive suffix, whatever its shape', async () => {
  const { call } = plugin({ id: '8319', email: STORED, student_email: STORED });
  expect((await call('get', { id: '8319' })).student.email).toBe('amal@example.test');
  expect((await call('list', {})).students[0].email).toBe('amal@example.test');
  expect((await call('getEnrollments', { id: '8319' })).enrollments[0].email).toBe('amal@example.test');
  expect((await call('listRequests', {})).requests[0].studentEmail).toBe('amal@example.test');
});

test('saving the address that was shown keeps what is stored', async () => {
  const { call, statements } = plugin({ id: '8319', email: STORED });
  await call('update', { id: '8319', email: 'amal@example.test' });
  const update = statements.find((s) => /^\s*UPDATE students__student SET email/.test(s.sql))!;
  expect(update.sql).toContain("email = CASE WHEN regexp_replace(email, $2, '') = $1 THEN email ELSE $1 END");
  expect(update.params[0]).toBe('amal@example.test');
  expect('amal@example.test+prev-8319@history.internal'.replace(new RegExp(String(update.params[1])), '')).toBe('amal@example.test');
  expect(update.params.at(-1)).toBe('8319');
});

test('re-enrolling from an archived row gives the new year the real address', async () => {
  const { call, statements } = plugin({ id: '8319', name: 'Amal', email: STORED, academic_year_id: '6' });
  await call('enrollStudent', { id: '8319', academicYearId: '7', classId: null });
  const insert = statements.find((s) => /INSERT INTO students__student \(/.test(s.sql))!;
  expect(insert.params[1]).toBe('amal@example.test');
  const archive = statements.find((s) => s.sql === 'UPDATE students__student SET email = $2 WHERE id = $1')!;
  expect(archive.params[1]).toBe(STORED);
});

test('a student browsing a previous year is found by their archived row, under their real address (feedback #770)', async () => {
  const { call, statements } = plugin({ id: '8319', email: STORED }, true);
  expect((await call('findByEmail', { email: 'Amal@Example.test' })).student).toMatchObject({ id: '8319', email: 'amal@example.test' });
  expect(statements).toHaveLength(2);
  expect(statements[1].sql).toContain("$1::text || '+prev-' || s.id || '@history.internal'");
});

test('the years of a student count the archived rows of every year (feedback #770)', async () => {
  const { call, statements } = plugin({ year_id: '6' });
  expect(await call('yearsByEmail', { email: 'amal@example.test' })).toEqual({ yearIds: ['6'] });
  expect(statements[0].sql).toContain("'+prev-' || s.id || '@history.internal'");
  expect(await call('yearsByEmail', {})).toEqual({ yearIds: [] });
});
