import type { PluginRegistration } from '@eduscola/contracts';
import { expect, test } from 'vitest';
import teachers from './index';

type Handler = (payload: Record<string, unknown>, ctx: unknown) => Promise<unknown>;

test('a teacher is saved with the surname in capitals and the first name capitalised (feedback #771)', async () => {
  const handlers = new Map<string, Handler>();
  teachers.register({ onEvent: () => undefined, onRequest: (name, _v, handler) => void handlers.set(name, handler as Handler) } as PluginRegistration);
  const statements: Array<{ sql: string; params: unknown[] }> = [];
  const query = async (sql: string, params: unknown[] = []) => {
    statements.push({ sql, params });
    return [{ id: '1', name: '', email: '' }];
  };
  const ctx = {
    db: { query },
    tx: (fn: (t: unknown) => unknown) => fn({ query, emit: () => undefined }),
    request: async () => ({ ok: false }),
    logger: { info: () => undefined, warn: () => undefined },
  };
  await handlers.get('update')!({ id: '1', first_name: 'AMINE', last_name: 'karoui' }, ctx);
  const update = statements.find((s) => /UPDATE teachers__teacher SET/.test(s.sql))!;
  expect(update.params).toEqual(['1', 'Amine', 'KAROUI', 'Amine KAROUI']);
});
