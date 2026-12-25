import type { PluginRegistration } from '@eduscola/contracts';
import { expect, test } from 'vitest';
import students from './index';

type Handler = (payload: Record<string, unknown>, ctx: unknown) => Promise<Record<string, any>>;

/** The level handlers over an in-memory pair of level tables. Programme 10 teaches years 1 and 2, programme 20 year 3. */
function plugin(years: Record<string, number> = {}) {
  const handlers = new Map<string, Handler>();
  students.register({ onEvent: () => undefined, onRequest: (name, _version, handler) => void handlers.set(name, handler as Handler) } as PluginRegistration);
  const levels: Array<{ id: string; program_id: string; next_level_id: string | null; end_of_curriculum: boolean }> = [];
  const aliases: Array<{ level_id: string; label: string }> = [];
  const query = async (sql: string, params: any[] = []) => {
    if (/FROM students__level_alias/.test(sql)) return aliases.map((a) => ({ ...a }));
    if (/FROM students__level /.test(sql)) return levels.map((l) => ({ ...l }));
    if (/INSERT INTO students__level /.test(sql)) {
      const id = String(levels.length + 1);
      levels.push({ id, program_id: params[0], next_level_id: null, end_of_curriculum: false });
      return [{ id }];
    }
    if (/INSERT INTO students__level_alias/.test(sql)) aliases.push({ level_id: params[0], label: params[2] });
    if (/UPDATE students__level /.test(sql)) Object.assign(levels.find((l) => l.id === params[0])!, { next_level_id: params[1], end_of_curriculum: params[2] });
    return [];
  };
  const answers: Record<string, unknown> = {
    listLevelLabels: { labels: [{ programId: '10', level: 'Year 1' }, { programId: '10', level: 'Year 2' }, { programId: '20', level: 'Year 3' }] },
    list: { programs: [{ id: '10', name: 'Core', durationYears: years['10'] ?? 2 }, { id: '20', name: 'Special', durationYears: 3 }] },
  };
  const ctx = {
    db: { query, allYears: () => ({ query }) },
    tx: (fn: (t: unknown) => unknown) => fn({ query }),
    request: async (_plugin: string, operation: string) => ({ ok: operation in answers, payload: answers[operation] }),
    logger: { info: () => undefined, warn: () => undefined },
  };
  return { call: (name: string, payload: Record<string, unknown>) => handlers.get(name)!(payload, ctx) };
}

test('a next level may be one only other programmes teach; it is listed as a destination without classes (feedback #755)', async () => {
  const { call } = plugin();
  await call('saveLevelProgressions', { rules: [{ source: { programId: '10', label: 'Year 2' }, target: { programId: '10', label: 'year 3' } }] });
  const rows = (await call('listLevelProgressions', {})).levels as Array<Record<string, any>>;
  const at = (programId: string, label: string) => rows.find((r) => r.programId === programId && r.labels.includes(label))!;
  expect(at('10', 'Year 2')).toMatchObject({ status: 'configured', hasClasses: true, nextLevelId: at('10', 'Year 3').id });
  expect(at('10', 'Year 3')).toMatchObject({ hasClasses: false, status: 'unconfigured' });
  expect(at('20', 'Year 3')).toMatchObject({ id: null, hasClasses: true });
});

test('a rule cannot start from a label its programme does not have, nor lead to one no class carries', async () => {
  const { call } = plugin();
  await expect(call('saveLevelProgressions', { rules: [{ source: { programId: '10', label: 'Year 3' }, end: true }] })).rejects.toThrow('no class of this programme');
  await expect(call('saveLevelProgressions', { rules: [{ source: { programId: '10', label: 'Year 2' }, target: { programId: '10', label: 'Year 9' } }] })).rejects.toThrow('no class of any programme');
});

test('a programme with a 3rd year lists its 1st and 2nd, which take rules; none is added above (feedback #758)', async () => {
  const { call } = plugin();
  const list = async () => (await call('listLevelProgressions', {})).levels as Array<Record<string, any>>;
  const of = (rows: Array<Record<string, any>>, programId: string) => rows.filter((r) => r.programId === programId).map((r) => [r.labels[0], r.implied]);
  expect(of(await list(), '20')).toEqual([['Year 1', true], ['Year 2', true], ['Year 3', false]]);
  expect(of(await list(), '10')).toEqual([['Year 1', false], ['Year 2', false]]);
  await call('saveLevelProgressions', { rules: [{ source: { programId: '20', label: 'Year 1' }, target: { programId: '20', label: 'Year 2' } }] });
  expect(of(await list(), '20')).toEqual([['Year 1', true], ['Year 2', true], ['Year 3', false]]);
});

test('a programme lists the years of its duration that no class has yet (feedback #759)', async () => {
  const { call } = plugin({ '10': 3 });
  const rows = (await call('listLevelProgressions', {})).levels as Array<Record<string, any>>;
  expect(rows.filter((r) => r.programId === '10').map((r) => [r.labels[0], r.implied])).toEqual([['Year 1', false], ['Year 2', false], ['Year 3', true]]);
});
