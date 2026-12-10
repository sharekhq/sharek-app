// AuthService signs and verifies every token with this secret.
process.env.JWT_SECRET = 'test';

// The middleware's imports pull in Prisma and Mastra; none of that code runs
// here, so the modules are swapped for shells (same pattern as
// enterprise.controller.spec).
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service',
  () => ({ OrganizationService: class {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/users/users.service',
  () => ({ UsersService: class {} })
);
jest.mock('@gitroom/nestjs-libraries/chat/mastra.service', () => ({
  MastraService: class {},
}));

import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { HttpForbiddenException } from '@gitroom/nestjs-libraries/services/exception.filter';
import { AuthMiddleware } from './auth.middleware';

// What the auth cookie carries: the User row without its password, as the
// backend's AuthService signs it at sign-in (the fields this test reads).
const loginToken = {
  id: 'user-1',
  email: 'someone@example.com',
  providerName: 'LOCAL',
  name: 'Someone',
  isSuperAdmin: false,
  activated: true,
  timezone: 0,
  createdAt: new Date('2026-10-01T09:00:00.000Z'),
};

const run = async (
  token: string,
  { cookies = {}, user = {} }: { cookies?: object; user?: object } = {}
) => {
  // getUserById is a findFirst, so it answers whichever user the where clause
  // matches first.
  const users = {
    getUserById: jest
      .fn()
      .mockResolvedValue({ ...loginToken, ...user, password: 'hash' }),
  };
  const organizations = {
    getOrgsByUserId: jest
      .fn()
      .mockResolvedValue([
        { id: 'org-1', apiKey: 'key-1', users: [{ disabled: false }] },
      ]),
  };
  const req: any = { headers: { auth: token }, cookies };
  const next = jest.fn();

  const outcome = await new AuthMiddleware(organizations as any, users as any)
    .use(req, {} as any, next)
    .catch((err) => err);

  return { outcome, req, next, users };
};

describe('AuthMiddleware', () => {
  it('lets a login token through', async () => {
    const { outcome, req, next, users } = await run(
      AuthService.signJWT(loginToken)
    );

    expect(outcome).toBeUndefined();
    expect(users.getUserById).toHaveBeenCalledWith('user-1');
    expect(req.user.id).toBe('user-1');
    expect(req.org.id).toBe('org-1');
    expect(next).toHaveBeenCalled();
  });

  it('answers 403 to a token whose id is not a string', async () => {
    const { outcome, next, users } = await run(
      AuthService.signJWT({ id: { not: 'nobody' } })
    );

    expect(outcome).toBeInstanceOf(HttpForbiddenException);
    expect(users.getUserById).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });
});

describe('AuthMiddleware, whose session it is', () => {
  it('reads the cookie before the header, which a page can set', async () => {
    const { outcome, users } = await run(
      AuthService.signJWT({ ...loginToken, id: 'user-header' }),
      { cookies: { auth: AuthService.signJWT(loginToken) } }
    );

    expect(outcome).toBeUndefined();
    expect(users.getUserById).toHaveBeenCalledWith('user-1');
  });

  it.each([
    ['a reset link', { ...loginToken, type: 'forgot' }],
    ['an activation link', { ...loginToken, activated: false }],
  ])('answers 403 to %s used as a session', async (_name, token) => {
    const { outcome, next, users } = await run(AuthService.signJWT(token));

    expect(outcome).toBeInstanceOf(HttpForbiddenException);
    expect(users.getUserById).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it('answers 403 to a session signed before the password was reset', async () => {
    const { outcome, next } = await run(AuthService.signJWT(loginToken), {
      user: { sessionsValidAfter: new Date(Date.now() + 60_000) },
    });

    expect(outcome).toBeInstanceOf(HttpForbiddenException);
    expect(next).not.toHaveBeenCalled();
  });

  it('accepts a sign-in made in the same second as the reset', async () => {
    const reset = new Date('2026-09-24T09:00:00.900Z');
    const { outcome, next } = await run(
      AuthService.signJWT({
        ...loginToken,
        iat: Math.floor(reset.getTime() / 1000),
      }),
      { user: { sessionsValidAfter: reset } }
    );

    expect(outcome).toBeUndefined();
    expect(next).toHaveBeenCalled();
  });

  it('accepts a session from before the deploy, when the user has no date yet', async () => {
    const { outcome, next } = await run(AuthService.signJWT(loginToken), {
      user: { sessionsValidAfter: null },
    });

    expect(outcome).toBeUndefined();
    expect(next).toHaveBeenCalled();
  });
});

describe('AuthMiddleware, a selection that no longer holds', () => {
  const stale = async (
    user: { isSuperAdmin: boolean },
    cookies: Record<string, string>
  ) => {
    process.env.FRONTEND_URL = 'https://dash.sharek.app';
    const users = {
      getUserById: jest.fn().mockResolvedValue({ ...loginToken, ...user }),
    };
    // the user left org-gone; the impersonated user no longer exists
    const organizations = {
      getOrgsByUserId: jest
        .fn()
        .mockResolvedValue([
          { id: 'org-1', apiKey: 'key-1', users: [{ disabled: false }] },
        ]),
      getUserOrg: jest.fn().mockResolvedValue(null),
    };
    const req: any = {
      headers: { auth: AuthService.signJWT(loginToken) },
      cookies,
    };
    const res: any = {
      cookie: jest.fn(),
      header: jest.fn(),
      status: jest.fn().mockReturnThis(),
      send: jest.fn(),
    };
    const next = jest.fn();

    const outcome = await new AuthMiddleware(organizations as any, users as any)
      .use(req, res, next)
      .catch((err) => err);

    return { outcome, req, res, next };
  };

  it.each([
    ['showorg', { isSuperAdmin: false }],
    ['impersonate', { isSuperAdmin: true }],
  ])(
    'answers 403 with an empty body to a stale %s cookie, clears it and asks the app to reload',
    async (cookie, user) => {
      const { outcome, req, res, next } = await stale(user, {
        [cookie]: 'org-gone',
      });

      expect(outcome).toBeUndefined();
      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.send).toHaveBeenCalledWith();
      expect(res.cookie).toHaveBeenCalledWith(
        cookie,
        '',
        expect.objectContaining({ expires: new Date(0) })
      );
      expect(res.header).toHaveBeenCalledWith('reload', 'true');
      expect(req.org).toBeUndefined();
      expect(next).not.toHaveBeenCalled();
    }
  );
});
