// The guard's imports pull in Prisma; none of that code runs here, so the
// service is swapped for a shell (same pattern as auth.middleware.spec).
jest.mock(
  '@gitroom/backend/services/auth/permissions/permissions.service',
  () => ({ PermissionsService: class {} })
);

import { PoliciesGuard } from './permissions.guard';
import { SubscriptionException } from './permission.exception.class';

const makeGuard = (path: string) => {
  const check = jest.fn().mockResolvedValue({ can: () => false });
  const guard = new PoliciesGuard(
    { get: jest.fn().mockReturnValue([['create', 'posts']]) } as any,
    { check } as any
  );
  const context: any = {
    getHandler: jest.fn(),
    switchToHttp: () => ({
      getRequest: () => ({
        path,
        query: {},
        org: { id: 'org-1', createdAt: new Date(), users: [{ role: 'ADMIN' }] },
      }),
    }),
  };

  return { run: () => guard.canActivate(context), check };
};

describe('PoliciesGuard and the sign-in routes', () => {
  it('lets a sign-in route through without its policies', async () => {
    const { run, check } = makeGuard('/auth/login');

    expect(await run()).toBe(true);
    expect(check).not.toHaveBeenCalled();
  });

  it('runs the policies of a thread whose id holds /auth', async () => {
    const { run, check } = makeGuard('/copilot/auth-x/list');

    await expect(run()).rejects.toBeInstanceOf(SubscriptionException);
    expect(check).toHaveBeenCalled();
  });
});
