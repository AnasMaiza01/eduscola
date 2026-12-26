import type { PluginRegistration } from '@eduscola/contracts';
import { expect, test } from 'vitest';
import teacherSessions from './index';

type Handler = (payload: Record<string, unknown>, ctx: unknown) => Promise<Record<string, any>>;

/** The plugin's handlers over a database that completes session 7 and starts session 8 when asked to run what is due. */
function plugin(opts: { timezone?: string | null; fail?: boolean } = {}) {
  const handlers = new Map<string, Handler>();
  teacherSessions.register({ onEvent: () => undefined, onRequest: (name, _version, handler) => void handlers.set(name, handler as Handler) } as PluginRegistration);
  const statements: Array<{ sql: string; params: unknown[] }> = [];
  const events: Array<{ type: string; payload: unknown }> = [];
  const query = async (sql: string, params: unknown[] = []) => {
    statements.push({ sql, params });
    if (opts.fail && /^UPDATE/.test(sql)) throw new Error('invalid timezone');
    if (/SET status = 'completed'/.test(sql)) return [{ id: '7', actual_hours: 1.5 }];
    if (/SET status = 'in-progress'/.test(sql)) return [{ id: '8' }];
    return [];
  };
  const ctx = {
    tenantId: 'acme',
    db: { query },
    tx: (fn: (t: unknown) => unknown) => fn({ query, emit: (type: string, _v: number, payload: unknown) => events.push({ type, payload }) }),
    request: async (_target: string, operation: string) =>
      operation === 'getTenantById' && opts.timezone !== null ? { ok: true, payload: { tenant: { timezone: opts.timezone ?? 'Africa/Tunis' } } } : { ok: false },
    logger: { info: () => undefined, warn: () => undefined },
  };
  return { call: (name: string, payload: Record<string, unknown>) => handlers.get(name)!(payload, ctx), statements, events };
}

const updates = (s: Array<{ sql: string; params: unknown[] }>) => s.filter((x) => /^UPDATE/.test(x.sql));

for (const [operation, payload] of [['listSessions', {}], ['getToday', {}], ['getHoursSummary', { teacherId: '1' }]] as const) {
  test(`${operation} first runs the sessions that are due, in the school's timezone (feedback #764)`, async () => {
    const { call, statements, events } = plugin();
    await call(operation, payload);
    expect(updates(statements)).toHaveLength(2);
    expect(updates(statements).every((x) => x.params[0] === 'Africa/Tunis')).toBe(true);
    expect(statements.at(-1)!.sql).toMatch(/^SELECT/);
    expect(events).toEqual([
      { type: 'teacher-sessions.session.started', payload: { id: '8' } },
      { type: 'teacher-sessions.session.ended', payload: { id: '7', actualHours: 1.5 } },
    ]);
  });
}

test('a teacher marked absent or justified that day is not given the hours', async () => {
  const { call, statements } = plugin();
  await call('listSessions', {});
  for (const u of updates(statements)) expect(u.sql).toContain("a.status IN ('absent', 'justified')");
});

test('the list still opens when the timezone is unknown or refused', async () => {
  const unknown = plugin({ timezone: null });
  expect(await unknown.call('listSessions', {})).toEqual({ sessions: [] });
  expect(updates(unknown.statements)).toHaveLength(0);
  expect(await plugin({ fail: true }).call('listSessions', {})).toEqual({ sessions: [] });
});
