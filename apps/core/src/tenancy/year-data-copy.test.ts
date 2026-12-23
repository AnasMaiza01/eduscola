import assert from 'node:assert/strict';
import { test } from 'vitest';
import { YearCopyRequestSchema, expandYearCopyGroups } from '@eduscola/contracts';
import { YearDataCopyService } from './year-data-copy.service';

/** Year 1 holds one row per table; year 2 is empty. Records every INSERT the copy sends. */
async function copyWith(groups: string[]) {
  const col = (name: string, type = 'text', extra = {}) => ({ name, type, notnull: false, dflt: null, identity: '', generated: '', ...extra });
  const id = col('id', 'bigint', { identity: 'd', notnull: true });
  const tables: Record<string, { columns: ReturnType<typeof col>[]; row: Record<string, unknown> }> = {
    classes__class: { columns: [id, col('name')], row: { id: '10', name: 'Group A' } },
    students__student: { columns: [id, col('email'), col('class_id')], row: { id: '20', email: 'ada@school.test', class_id: '10' } },
    classes__class_student: { columns: [col('class_id'), col('student_id')], row: { class_id: '10', student_id: '20' } },
    documents__generated_template_year: {
      columns: [col('kind', 'text', { notnull: true }), col('academic_year_id', 'text', { notnull: true }), col('placeholders', 'jsonb', { notnull: true })],
      row: { kind: 'attestation', academic_year_id: '1', placeholders: ['name', 'cin'] },
    },
  };
  // Tables that must never be read or written; they exist, so a copy that still lists one shows up.
  for (const name of ['students__enrollment', 'students__student_request', 'documents__document_request', 'documents__request_field',
    'attendance__session', 'attendance__record', 'internships__stage', 'scheduling__calendar_event', 'scheduling__timetable_slot']) {
    tables[name] = { columns: [id], row: { id: '99' } };
  }
  const inserts: Array<{ table: string; values: Record<string, unknown> }> = [];
  const tx = {
    inYear: <T>(_year: string, fn: () => Promise<T>) => fn(),
    query: async (sql: string, params: unknown[] = []) => {
      if (sql.includes('pg_advisory')) return [];
      if (sql.includes('FROM scheduling__academic_year')) return [{ id: '1' }, { id: '2' }];
      if (sql.includes('pg_attribute')) return tables[String(params[0])].columns;
      if (sql.includes('to_regclass')) return [{ o: tables[String(params[0])] ? params[0] : null }];
      const insert = /^INSERT INTO "(\w+)" \(([^)]*)\)/.exec(sql);
      if (insert) {
        const names = insert[2].split(', ').map((n) => n.replace(/"/g, ''));
        inserts.push({ table: insert[1], values: Object.fromEntries(names.map((n, i) => [n, params[i]])) });
        return [{ id: `${inserts.length}000` }];
      }
      const read = /^SELECT \* FROM "(\w+)"/.exec(sql);
      return read ? [tables[read[1]].row] : [];
    },
  };
  const db = {
    yearSchemas: { schemaFor: async (_t: string, year: string) => `y${year}` },
    withTenantTxForTenant: (_t: string, fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
  };
  const logger = { forComponent: () => ({ info: () => undefined }) };
  const service = new YearDataCopyService({} as never, db as never, {} as never, logger as never);
  const result = await service.copy('school', '1', '2', groups);
  return { result, inserts, written: inserts.map((i) => i.table) };
}

test('students are copied alone: no enrolment, no request, no class (#740)', async () => {
  const { result, inserts, written } = await copyWith(['students']);
  assert.deepEqual(result.groups, ['students']);
  assert.deepEqual(written, ['students__student']);
  assert.equal(inserts[0].values.class_id, null);
  assert.equal(result.tables.reduce((n, t) => n + t.skipped, 0), 0);
});

test('students copied together with classes keep their class', async () => {
  const { inserts, written } = await copyWith(['classes', 'students']);
  assert.deepEqual(written, ['classes__class', 'students__student', 'classes__class_student']);
  assert.equal(inserts[1].values.class_id, '1000');
});

test('documents copies the year’s templates, never the requests (#744)', async () => {
  const { result, inserts, written } = await copyWith(['documents']);
  assert.deepEqual(result.groups, ['documents']);
  assert.deepEqual(written, ['documents__generated_template_year']);
  assert.deepEqual(inserts[0].values, { kind: 'attestation', academic_year_id: '2', placeholders: '["name","cin"]' });
});

test('internships, calendar and attendance are never copied; old apps that send them still work (#741-#743)', () => {
  const parse = (groups: string[]) => YearCopyRequestSchema.safeParse({ sourceYearId: '1', destinationYearId: '2', groups });
  const mixed = parse(['classes', 'attendance', 'internships', 'calendar']);
  assert.deepEqual(mixed.success && mixed.data.groups, ['classes']);
  assert.equal(parse(['attendance']).success, false);
  assert.equal(parse(['nonsense']).success, false);
  for (const id of ['attendance', 'internships', 'calendar']) assert.throws(() => expandYearCopyGroups([id]));
});

test('grades still bring the students and classes they point at', () => {
  assert.deepEqual(expandYearCopyGroups(['grades']), ['classes', 'students', 'grades']);
});
