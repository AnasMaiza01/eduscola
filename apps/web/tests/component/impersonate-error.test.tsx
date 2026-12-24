import { http, HttpResponse } from 'msw';
import { expect, test } from 'vitest';
import { apiImpersonateUser } from '../../src/api';
import { GATEWAY, server } from './server';

test('a staff account refusal explains that the address is a staff account (feedback #751)', async () => {
  server.use(
    http.post(`${GATEWAY}/users/impersonate`, () =>
      HttpResponse.json({ statusCode: 403, code: 'staff_account', message: 'Only student, teacher and parent accounts can be opened this way' }, { status: 403 }),
    ),
  );
  await expect(apiImpersonateUser({ record: { kind: 'student', id: '1' } })).rejects.toThrow(/Admin ou Manager|Admin or Manager/);
});
