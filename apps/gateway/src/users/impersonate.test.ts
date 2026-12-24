import { describe, expect, it } from 'vitest';
import { UsersController } from './users.controller';

describe('POST /users/impersonate on a staff account (feedback #751)', () => {
  it.each(['Admin', 'Manager'])('refuses a %s account and says why with a code', async (role) => {
    const controller = Object.assign(Object.create(UsersController.prototype) as object, {
      tenant: () => 'school',
      core: { getUserForTenant: async () => ({ id: 'u2', role, is_super_admin: false, is_suspended: false }) },
    }) as unknown as UsersController;
    await expect(controller.impersonate({ user: { userId: 'u1' } as never }, { userId: 'u2' })).rejects.toMatchObject({
      status: 403,
      response: { code: 'staff_account' },
    });
  });
});
