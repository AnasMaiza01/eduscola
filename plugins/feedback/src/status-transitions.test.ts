import { describe, expect, it, vi } from 'vitest';
import { canMoveFeedback } from '@eduscola/contracts';
import feedback from './index';

/** Rejecting a report (feedback #778): which moves are allowed, and what is kept. */
describe('canMoveFeedback', () => {
  it.each([
    ['pending', 'failed', true], ['analyzing', 'failed', true], ['fixing', 'failed', true], ['resolved', 'failed', false],
    ['failed', 'pending', true], ['failed', 'analyzing', true], ['failed', 'fixing', false], ['failed', 'resolved', false],
    ['pending', 'resolved', true], ['resolved', 'pending', true],
  ] as const)('%s → %s: %s', (from, to, allowed) => expect(canMoveFeedback(from, to)).toBe(allowed));
});

async function updateStatus(current: string | null, payload: Record<string, unknown>) {
  const handlers: Record<string, (p: unknown, ctx: never) => Promise<unknown>> = {};
  feedback.register({ onRequest: (op: string, _v: number, h: never) => { handlers[op] = h; }, onEvent: () => {} } as never);
  const writes: unknown[][] = [];
  const emit = vi.fn();
  const row = { id: '7', status: current, resolution_log: 'kept' };
  const ctx = {
    logger: { info: () => {} },
    db: { query: async () => [row] },
    tx: async (fn: (t: unknown) => Promise<unknown>) =>
      fn({ emit, query: async (sql: string, params: unknown[]) => (sql.startsWith('SELECT') ? (current ? [row] : []) : (writes.push(params), [])) }),
  };
  const result = handlers.updateStatus(payload, ctx as never);
  return { result, writes, emit };
}

describe('updateStatus', () => {
  it('rejects an open report and leaves its history alone', async () => {
    const { result, writes, emit } = await updateStatus('pending', { id: '7', status: 'failed' });
    await result;
    // $3 false: the existing resolution log is not touched.
    expect(writes).toEqual([['7', 'failed', false, null]]);
    expect(emit).toHaveBeenCalledWith('feedback.item.failed', 1, { id: '7', status: 'failed' });
  });

  it('refuses to reject a resolved report, writing nothing', async () => {
    const { result, writes, emit } = await updateStatus('resolved', { id: '7', status: 'failed' });
    await expect(result).rejects.toThrow('a resolved report cannot be moved to failed');
    expect(writes).toEqual([]);
    expect(emit).not.toHaveBeenCalled();
  });

  it('says when the report does not exist', async () => {
    const { result } = await updateStatus(null, { id: '7', status: 'failed' });
    await expect(result).rejects.toThrow('feedback not found');
  });
});
