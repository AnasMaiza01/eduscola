import { describe, expect, it } from 'vitest';
import { DocumentsController } from './documents.controller';

type Kind = 'unscoped' | 'teacher' | 'student' | 'parent';

/** POST /documents/requests as `role`, whose scope reaches the students in `reach`. */
function file(role: string, kind: Kind, reach: string[], studentId: string) {
  const sent: unknown[] = [];
  const scope = { kind, scoped: kind !== 'unscoped', studentIds: new Set(reach) };
  const controller = Object.assign(Object.create(DocumentsController.prototype) as object, {
    context: { get: () => ({ role, email: 'me@school.test', tenantId: 'school' }) },
    scope: {
      resolve: async () => scope,
      assertStudent: (s: typeof scope, id: unknown) => {
        if (s.scoped && !s.studentIds.has(String(id))) throw Object.assign(new Error('student not found'), { status: 404 });
      },
    },
    call: async (_plugin: string, _operation: string, payload: unknown) => { sent.push(payload); return { request: { id: 'r1' } }; },
    notifyStaffOfRequest: async () => undefined,
  }) as unknown as DocumentsController;
  return { sent, result: controller.request({ studentId, typeId: 't1' }) };
}

describe('POST /documents/requests: who may ask for a document (feedback #782)', () => {
  it.each([
    ['Admin', 'unscoped', []],
    ['Manager', 'unscoped', []],
    ['Student', 'student', ['s1']],
    ['Parent', 'parent', ['s1']],
  ] as Array<[string, Kind, string[]]>)('a %s files a request', async (role, kind, reach) => {
    const { sent, result } = file(role, kind, reach, 's1');
    await expect(result).resolves.toMatchObject({ request: { id: 'r1' } });
    expect(sent).toEqual([{ studentId: 's1', typeId: 't1' }]);
  });

  it.each([
    // A teacher reaches the whole roster, a custom role every student.
    ['Teacher', 'teacher', ['s1']],
    ['Financière', 'unscoped', []],
  ] as Array<[string, Kind, string[]]>)('a %s is refused and nothing is created', async (role, kind, reach) => {
    const { sent, result } = file(role, kind, reach, 's1');
    await expect(result).rejects.toMatchObject({ status: 403 });
    expect(sent).toEqual([]);
  });

  it('a student still cannot ask for someone else', async () => {
    const { sent, result } = file('Student', 'student', ['s1'], 's2');
    await expect(result).rejects.toMatchObject({ status: 404 });
    expect(sent).toEqual([]);
  });
});
