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
import {
  AuthMiddleware,
  connectBrowser,
  trustedOrigins,
} from './auth.middleware';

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

// The session cookie goes along on requests another website writes, and a plain
// form skips the CORS preflight. A browser names the page in Origin.
describe('AuthMiddleware, a write another website sent', () => {
  const settings = { ...process.env };

  beforeEach(() => {
    process.env.FRONTEND_URL = 'https://dash.sharek.app';
    delete process.env.NOT_SECURED;
  });

  afterEach(() => {
    process.env = { ...settings };
  });

  const send = async (
    method: string,
    headers: Record<string, string>,
    signedInBy: 'cookie' | 'header' = 'cookie'
  ) => {
    const token = AuthService.signJWT(loginToken);
    const users = {
      getUserById: jest.fn().mockResolvedValue({ ...loginToken }),
    };
    const organizations = {
      getOrgsByUserId: jest
        .fn()
        .mockResolvedValue([
          { id: 'org-1', apiKey: 'key-1', users: [{ disabled: false }] },
        ]),
    };
    const req: any = {
      method,
      originalUrl: '/posts?x=1',
      headers: {
        ...headers,
        ...(signedInBy === 'header' ? { auth: token } : {}),
      },
      cookies: signedInBy === 'cookie' ? { auth: token } : {},
    };
    const res: any = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    const next = jest.fn();

    await new AuthMiddleware(organizations as any, users as any).use(
      req,
      res,
      next
    );
    return { res, next, users };
  };

  it.each([
    ['a page of another website', { origin: 'https://evil.example' }],
    ['a page that hides its address', { origin: 'null' }],
    ['a browser that names no page', { 'sec-fetch-site': 'cross-site' }],
  ])('refuses %s, and keeps the visitor signed in', async (_name, headers) => {
    const { res, next, users } = await send('POST', headers);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(users.getUserById).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it.each([
    ['the app itself', 'POST', { origin: 'https://dash.sharek.app' }],
    [
      'the same address under another name',
      'POST',
      { origin: 'https://box.example', 'sec-fetch-site': 'same-origin' },
    ],
    ['a client that is not a browser', 'DELETE', {}],
    ['a read from another website', 'GET', { origin: 'https://evil.example' }],
  ])('lets %s through', async (_name, method, headers) => {
    const { next } = await send(method, headers);

    expect(next).toHaveBeenCalled();
  });

  it('lets a request through that signs in with the header, which no website can add', async () => {
    const { next } = await send(
      'POST',
      { origin: 'https://evil.example' },
      'header'
    );

    expect(next).toHaveBeenCalled();
  });

  it('trusts the main website on the page view endpoint only', () => {
    process.env.MAIN_URL = 'https://sharek.app';

    expect(trustedOrigins('/public/t')).toContain('https://sharek.app');
    expect(trustedOrigins('/posts')).not.toContain('https://sharek.app');
    expect(trustedOrigins()).not.toContain('https://sharek.app');
  });
});

describe('connectBrowser', () => {
  const cookie = (cookies: Record<string, string>) => {
    process.env.FRONTEND_URL = 'https://dash.sharek.app';
    const res: any = { cookie: jest.fn() };
    const browser = connectBrowser({ cookies } as any, res);
    return { browser, set: res.cookie.mock.calls[0] };
  };

  it('leaves the browser a cookie scripts cannot read, for an hour', () => {
    const { browser, set } = cookie({});

    expect(browser.length).toBeGreaterThanOrEqual(32);
    expect(set[0]).toBe('connect');
    expect(set[1]).toBe(browser);
    expect(set[2]).toMatchObject({
      domain: '.sharek.app',
      secure: true,
      httpOnly: true,
    });
    const minutes = (set[2].expires.getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(59);
    expect(minutes).toBeLessThanOrEqual(60);
  });

  // Two connections opened side by side both come back to their own browser
  it('keeps the cookie a browser already has', () => {
    expect(cookie({ connect: 'browser-1' }).browser).toBe('browser-1');
  });
});
