// AuthService signs its tokens with this secret when it makes them.
process.env.JWT_SECRET = 'test';

// The sign-up events go through the real TrackService, and posthog-node, its
// transport, is the double: each case chooses what the client does. The
// services AuthService is built with drag in Prisma or the network; none of
// that code runs here, so the modules are swapped for shells (same pattern as
// stripe.service.spec).
const mockCapture = jest.fn();
const mockNewsletterRegister = jest.fn();
jest.mock('posthog-node', () => ({
  PostHog: class {
    capture = mockCapture;
    on = jest.fn();
  },
}));
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/users/users.service',
  () => ({ UsersService: class {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service',
  () => ({ OrganizationService: class {} })
);
jest.mock('@gitroom/nestjs-libraries/services/email.service', () => ({
  EmailService: class {},
}));
jest.mock('@gitroom/backend/services/auth/providers/providers.manager', () => ({
  AuthProviderManager: class {},
}));
// A provider sign-up names its token by a handle kept in Redis; the handle
// this file posts is the one stored.
jest.mock('@gitroom/nestjs-libraries/redis/redis.service', () => ({
  ioRedis: {
    get: jest.fn().mockResolvedValue('google-token'),
    set: jest.fn(),
  },
}));
jest.mock('@gitroom/nestjs-libraries/newsletter/newsletter.service', () => ({
  NewsletterService: { register: mockNewsletterRegister },
}));

import { Provider } from '@prisma/client';
import { AuthService } from './auth.service';
import { AuthService as AuthChecker } from '@gitroom/helpers/auth/auth.service';
import { CreateOrgUserDto } from '@gitroom/nestjs-libraries/dtos/auth/create.org.user.dto';
import { LoginUserDto } from '@gitroom/nestjs-libraries/dtos/auth/login.user.dto';
import {
  TrackService,
  accountPerson,
} from '@gitroom/nestjs-libraries/track/track.service';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { EmailService } from '@gitroom/nestjs-libraries/services/email.service';
import { AuthProviderManager } from '@gitroom/backend/services/auth/providers/providers.manager';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import { AttributionService } from '@gitroom/nestjs-libraries/services/attribution/attribution.service';

const IP = '203.0.113.7';
const AGENT = 'Mozilla/5.0';
const USER = {
  id: 'user-1',
  email: 'a@b.c',
  // User.name is nullable: a provider sign-up creates the row without one
  name: 'A' as string | null,
  createdAt: new Date('2026-01-01T00:00:00Z'),
};
const PASSWORD = 'secret-password';

const makeService = () => {
  const order: string[] = [];
  mockCapture.mockImplementation(() => {
    order.push('capture');
  });
  // A write is recorded when it resolves, a tick after the call, as a real
  // query's is: a capture that does not wait for it lands first.
  const users = {
    getUserByEmail: jest.fn().mockResolvedValue(null),
    getUserByProvider: jest.fn().mockResolvedValue(null),
    activateUser: jest.fn(async () => {
      await Promise.resolve();
      order.push('db');
    }),
    getUserById: jest.fn().mockResolvedValue({ id: 'user-1' }),
    updatePassword: jest.fn().mockResolvedValue(undefined),
  };
  const organizations = {
    createOrgAndUser: jest.fn(async () => {
      await Promise.resolve();
      order.push('db');
      return { id: 'org-1', users: [{ user: { ...USER } }] };
    }),
    addUserToOrg: jest.fn(),
  };
  const email = { sendEmailSync: jest.fn().mockResolvedValue(undefined) };
  const provider = {
    getToken: jest.fn().mockResolvedValue('google-token'),
    getUser: jest.fn().mockResolvedValue({ id: 'google-1', email: 'g@b.c' }),
  };
  const providers = { getProvider: jest.fn().mockReturnValue(provider) };
  const attribution = { lead: jest.fn().mockResolvedValue(undefined) };
  const service = new AuthService(
    users as unknown as UsersService,
    organizations as unknown as OrganizationService,
    email as unknown as EmailService,
    providers as unknown as AuthProviderManager,
    new TrackService({} as ConstructorParameters<typeof TrackService>[0]),
    attribution as unknown as AttributionService
  );

  return { service, order, users, organizations, email, provider };
};

type Doubles = ReturnType<typeof makeService>;

const emailBody = (fields: Record<string, string> = {}) =>
  Object.assign(new CreateOrgUserDto(), {
    email: 'a@b.c',
    password: PASSWORD,
    company: 'Acme',
    provider: Provider.LOCAL,
    ...fields,
  });

const providerBody = (fields: Record<string, string> = {}) =>
  Object.assign(new CreateOrgUserDto(), {
    company: 'Acme',
    provider: Provider.GOOGLE,
    providerToken: 'google-token',
    ...fields,
  });

const activationCode = () =>
  AuthChecker.signJWT({ id: 'user-1', email: 'a@b.c', activated: false });

// Each flow reports what it returned; the doubles record what it called.
const flows: Array<[string, (doubles: Doubles) => Promise<unknown>]> = [
  [
    'an email sign-up',
    ({ service }) =>
      service.routeAuth(
        Provider.LOCAL,
        emailBody({ utm_source: 'twitter', ref: 'home-hero' }),
        IP,
        AGENT
      ),
  ],
  [
    'a provider sign-up',
    ({ service }) =>
      service.routeAuth(
        Provider.GOOGLE,
        providerBody({ gclid: 'g-1' }),
        IP,
        AGENT
      ),
  ],
  [
    'an activation',
    ({ service, users }) => {
      users.getUserByEmail.mockResolvedValue({ ...USER, activated: false });
      return service.activate(activationCode(), '');
    },
  ],
];

const run = async (
  flow: (doubles: Doubles) => Promise<unknown>,
  arrange: () => void = () => undefined
) => {
  jest.clearAllMocks();
  const doubles = makeService();
  arrange();
  const result = await flow(doubles);
  const { users, organizations, email, provider } = doubles;

  return {
    result,
    calls: [
      users.getUserByEmail.mock.calls,
      users.getUserByProvider.mock.calls,
      users.activateUser.mock.calls,
      organizations.createOrgAndUser.mock.calls,
      organizations.addUserToOrg.mock.calls,
      email.sendEmailSync.mock.calls,
      provider.getUser.mock.calls,
      mockNewsletterRegister.mock.calls,
    ],
  };
};

beforeEach(() => {
  // Tokens carry the time they were signed; a fixed clock makes two runs of
  // the same flow return the same token.
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-09-24T09:00:00.000Z'));
  jest.clearAllMocks();
  process.env.NEXT_PUBLIC_POSTHOG_KEY = 'phc_test';
  process.env.NEXT_PUBLIC_POSTHOG_HOST = 'https://eu.i.posthog.com';
});

afterEach(() => {
  jest.useRealTimers();
  delete process.env.NEXT_PUBLIC_POSTHOG_KEY;
  delete process.env.NEXT_PUBLIC_POSTHOG_HOST;
});

describe('AuthService sign-up events', () => {
  it('records signed_up once the email account exists, with the arrival set once on the person', async () => {
    const { service, order } = makeService();

    const result = await service.routeAuth(
      Provider.LOCAL,
      emailBody({ utm_source: 'twitter', ref: 'home-hero' }),
      IP,
      AGENT
    );

    expect(mockCapture).toHaveBeenCalledTimes(2);
    expect(mockCapture).toHaveBeenCalledWith({
      distinctId: 'user-1',
      event: 'signed_up',
      properties: {
        provider: 'LOCAL',
        organization_id: 'org-1',
        $set_once: {
          $initial_utm_source: 'twitter',
          $initial_ref: 'home-hero',
        },
      },
    });
    expect(order).toEqual(['db', 'capture', 'capture']);
    expect(result).toEqual({ addedOrg: false, jwt: expect.any(String) });
  });

  it('records signed_up once a provider creates the account', async () => {
    const { service, order } = makeService();

    await service.routeAuth(
      Provider.GOOGLE,
      providerBody({ utm_source: 'google', gclid: 'g-1' }),
      IP,
      AGENT
    );

    expect(mockCapture).toHaveBeenCalledTimes(2);
    expect(mockCapture).toHaveBeenCalledWith({
      distinctId: 'user-1',
      event: 'signed_up',
      properties: {
        provider: 'GOOGLE',
        organization_id: 'org-1',
        $set_once: { $initial_utm_source: 'google', $initial_gclid: 'g-1' },
      },
    });
    expect(order).toEqual(['db', 'capture', 'capture']);
  });

  it('records nothing when a provider signs in an existing account', async () => {
    const { service, users, organizations } = makeService();
    users.getUserByProvider.mockResolvedValue({ ...USER, activated: true });

    await service.routeAuth(Provider.GOOGLE, providerBody(), IP, AGENT);

    expect(organizations.createOrgAndUser).not.toHaveBeenCalled();
    expect(mockCapture).not.toHaveBeenCalled();
  });

  it('records nothing when an email account signs in', async () => {
    const { service, users } = makeService();
    users.getUserByEmail.mockResolvedValue({
      ...USER,
      activated: true,
      password: AuthChecker.hashPassword(PASSWORD),
    });

    await service.routeAuth(
      Provider.LOCAL,
      Object.assign(new LoginUserDto(), {
        email: 'a@b.c',
        password: PASSWORD,
        provider: Provider.LOCAL,
      }),
      IP,
      AGENT
    );

    expect(mockCapture).not.toHaveBeenCalled();
  });

  it('drops an attribution value it cannot keep and still registers', async () => {
    const { service } = makeService();

    const result = await service.routeAuth(
      Provider.LOCAL,
      emailBody({ utm_source: 'a'.repeat(257), junk: 'x', ref: 'home-hero' }),
      IP,
      AGENT
    );

    expect(mockCapture.mock.calls[0][0].properties.$set_once).toEqual({
      $initial_ref: 'home-hero',
    });
    expect(result).toEqual({ addedOrg: false, jwt: expect.any(String) });
  });

  it('never sends a login token the stored arrival set carries', async () => {
    const { service } = makeService();

    await service.routeAuth(
      Provider.LOCAL,
      emailBody({
        utm_source: 'twitter',
        landing_url: 'https://dash.sharek.app/auth/forgot/abc.def.ghi',
      }),
      IP,
      AGENT
    );

    expect(mockCapture.mock.calls[0][0].properties.$set_once).toEqual({
      $initial_utm_source: 'twitter',
    });
  });

  it.each([
    ['an email', () => emailBody()],
    ['a provider', () => providerBody()],
  ])(
    'records nothing when %s account cannot be created',
    async (_, body) => {
      const { service, organizations } = makeService();
      organizations.createOrgAndUser.mockRejectedValue(new Error('db down'));
      const posted = body();

      await expect(
        service.routeAuth(posted.provider, posted, IP, AGENT)
      ).rejects.toThrow('db down');
      expect(mockCapture).not.toHaveBeenCalled();
    }
  );

  // FR-009: nothing here stores the set. The repository's create picks named
  // fields, so the attribution keys the body carries never reach a column.
  it('hands the body to account creation as posted', async () => {
    const { service, organizations } = makeService();
    const body = emailBody({ utm_source: 'twitter' });

    await service.routeAuth(Provider.LOCAL, body, IP, AGENT);

    expect(organizations.createOrgAndUser).toHaveBeenCalledWith(
      body,
      IP,
      AGENT
    );
  });
});

// The new person gets its email and creation date on the same request that
// created the account, after signed_up. Nothing waits for PostHog.
describe('AuthService sign-up person values', () => {
  const setEvents = () =>
    mockCapture.mock.calls.filter(([event]) => event.event === '$set');

  it('sends the email sign-up person its email, name and creation date after signed_up', async () => {
    const { service } = makeService();

    await service.routeAuth(Provider.LOCAL, emailBody(), IP, AGENT);

    expect(mockCapture.mock.calls.map(([event]) => event.event)).toEqual([
      'signed_up',
      '$set',
    ]);
    expect(setEvents()[0][0]).toEqual({
      distinctId: 'user-1',
      event: '$set',
      properties: accountPerson(USER),
    });
  });

  it('sends the provider sign-up person its email and creation date, with no name key', async () => {
    const { service, organizations } = makeService();
    const unnamed: typeof USER = { ...USER, name: null };
    organizations.createOrgAndUser.mockResolvedValue({
      id: 'org-1',
      users: [{ user: unnamed }],
    });

    await service.routeAuth(Provider.GOOGLE, providerBody(), IP, AGENT);

    expect(mockCapture.mock.calls.map(([event]) => event.event)).toEqual([
      'signed_up',
      '$set',
    ]);
    expect(setEvents()[0][0]).toEqual({
      distinctId: 'user-1',
      event: '$set',
      properties: accountPerson(unnamed),
    });
    expect(setEvents()[0][0].properties.$set).not.toHaveProperty('name');
  });

  it.each([
    ['an email', () => emailBody()],
    ['a provider', () => providerBody()],
  ])('sends nothing when %s account cannot be created', async (_, body) => {
    const { service, organizations } = makeService();
    organizations.createOrgAndUser.mockRejectedValue(new Error('db down'));
    const posted = body();

    await expect(
      service.routeAuth(posted.provider, posted, IP, AGENT)
    ).rejects.toThrow('db down');
    expect(setEvents()).toHaveLength(0);
  });

  it.each([
    [
      'the PostHog client throws',
      () =>
        mockCapture.mockImplementation(() => {
          throw new Error('boom');
        }),
    ],
    [
      'the PostHog client never settles',
      () => mockCapture.mockImplementation(() => new Promise(() => undefined)),
    ],
  ])('both sign-ups return what they do today when %s', async (_, arrange) => {
    for (const flow of [flows[0], flows[1]]) {
      const recorded = await run(flow[1]);
      const failing = await run(flow[1], arrange);

      expect(failing.result).toEqual(recorded.result);
      expect(failing.calls).toEqual(recorded.calls);
    }
  });
});

describe('AuthService activation event', () => {
  it('records activated once the account is activated', async () => {
    const { service, order, users } = makeService();
    users.getUserByEmail.mockResolvedValue({ ...USER, activated: false });

    await service.activate(activationCode(), '');

    expect(mockCapture).toHaveBeenCalledTimes(1);
    expect(mockCapture).toHaveBeenCalledWith({
      distinctId: 'user-1',
      event: 'activated',
      properties: {},
    });
    expect(order).toEqual(['db', 'capture']);
  });

  it('records nothing when the activation cannot be written', async () => {
    const { service, users } = makeService();
    users.getUserByEmail.mockResolvedValue({ ...USER, activated: false });
    users.activateUser.mockRejectedValue(new Error('db down'));

    await expect(service.activate(activationCode(), '')).rejects.toThrow(
      'db down'
    );
    expect(mockCapture).not.toHaveBeenCalled();
  });

  // A missing, forged or borrowed code cannot activate anything: the page says
  // so, it is no server error.
  it.each([
    ['no code', undefined],
    ['a forged code', 'not-a-token'],
    ['a code without an email', AuthChecker.signJWT({ id: 'user-1' })],
    [
      'a code whose id is not a string',
      AuthChecker.signJWT({ id: { not: '' }, email: 'a@b.c' }),
    ],
  ])('answers false to %s, and activates nobody', async (_name, code) => {
    const { service, users } = makeService();

    await expect(service.activate(code as string, '')).resolves.toBe(false);
    expect(users.activateUser).not.toHaveBeenCalled();
  });

  it('answers false to the code of an account that is gone', async () => {
    const { service, users } = makeService();
    users.getUserByEmail.mockResolvedValue(null);

    await expect(service.activate(activationCode(), '')).resolves.toBe(false);
    expect(users.activateUser).not.toHaveBeenCalled();
  });

  it('records nothing when the account was already active', async () => {
    const { service, users } = makeService();
    users.getUserByEmail.mockResolvedValue({ ...USER, activated: true });

    expect(await service.activate(activationCode(), '')).toBe(false);
    expect(users.activateUser).not.toHaveBeenCalled();
    expect(mockCapture).not.toHaveBeenCalled();
  });
});

// FR-017: analytics never changes what a sign-up or an activation returns or
// calls, whatever state PostHog is in. A failed delivery is not a mode here:
// posthog-node reports it on its emitter from a flush that runs after the
// handler has returned, and the TrackService spec covers that listener.
const failures: Array<[string, () => void]> = [
  [
    'the PostHog client throws',
    () =>
      mockCapture.mockImplementation(() => {
        throw new Error('boom');
      }),
  ],
  [
    'PostHog is not configured',
    () => {
      delete process.env.NEXT_PUBLIC_POSTHOG_KEY;
    },
  ],
];

describe.each(failures)('when %s', (_, arrange) => {
  it.each(flows)(
    '%s returns and calls what it does when the event is recorded',
    async (_name, flow) => {
      const recorded = await run(flow);
      const failing = await run(flow, arrange);

      expect(failing.result).toEqual(recorded.result);
      expect(failing.calls).toEqual(recorded.calls);
    }
  );
});

// Account emails leave the email queue and are sent in the request, so
// a sign-up still gets its activation link when the queue is backed up.
describe('AuthService account emails', () => {
  it('sends the activation email directly through sendEmailSync', async () => {
    const { service, email } = makeService();

    await service.routeAuth(Provider.LOCAL, emailBody(), IP, AGENT);

    expect(email.sendEmailSync).toHaveBeenCalledTimes(1);
    expect(email.sendEmailSync).toHaveBeenCalledWith(
      'a@b.c',
      'Activate your account',
      expect.stringContaining('/auth/activate/')
    );
  });

  it('sends the password reset link directly through sendEmailSync', async () => {
    const { service, email, users } = makeService();
    users.getUserByEmail.mockResolvedValue({
      ...USER,
      providerName: Provider.LOCAL,
    });

    await service.forgot('a@b.c');

    expect(email.sendEmailSync).toHaveBeenCalledTimes(1);
    expect(email.sendEmailSync).toHaveBeenCalledWith(
      'a@b.c',
      'Reset your password',
      expect.stringContaining('/auth/forgot/')
    );
  });
});

// The team invite link carries this token; whoever opens it joins the invite's
// organization in the invite's role. One secret signs every kind of token, so
// it reads only an outstanding invite.
// The state nonce ties a sign-in to the browser that started it. Only the
// mobile app, which keeps no cookies, goes without one.
describe('AuthService.checkExists, the browser that started the sign-in', () => {
  beforeEach(() => {
    delete process.env.NOT_SECURED;
  });

  it.each([
    ['no address', undefined],
    ['an address of its own', 'https://evil.example/callback'],
    [
      'an address that only mentions the app’s callback',
      'https://dash.sharek.app/auth/oauth-mobile-callback?next=/x',
    ],
  ])('refuses a sign-in without its state that names %s', async (_name, redirect) => {
    const { service, provider } = makeService();

    await expect(
      service.checkExists('GOOGLE', 'code-1', redirect, 'state-1', 'state-2')
    ).rejects.toThrow('Invalid state');
    expect(provider.getToken).not.toHaveBeenCalled();
  });

  it.each([
    ['the state matches', undefined, 'state-1', 'state-1'],
    [
      'the mobile app sends its own callback',
      'https://dash.sharek.app/api/auth/oauth-mobile-callback',
      undefined,
      undefined,
    ],
  ])('goes on to the provider when %s', async (_name, redirect, state, cookie) => {
    const { service, provider } = makeService();

    await service.checkExists('GOOGLE', 'code-1', redirect, state, cookie);

    expect(provider.getToken).toHaveBeenCalledWith('code-1', redirect);
  });
});

describe('AuthService.getOrgFromCookie', () => {
  // Invites signed the whole request body until now, so the ones still
  // outstanding carry sendEmail too.
  const invite = {
    email: 'new@example.com',
    role: 'USER',
    sendEmail: true,
    orgId: 'org-1',
    timeLimit: '2026-09-26 09:00:00',
    id: 'a1b2c',
  };

  it('still reads an outstanding invite signed with the whole request body', () => {
    const { service } = makeService();

    expect(service.getOrgFromCookie(AuthChecker.signJWT(invite))).toMatchObject(
      invite
    );
  });

  it.each([
    ['an organization that is not a string', { ...invite, orgId: { not: '' } }],
    ['an id that is not a string', { ...invite, id: { not: '' } }],
    ['a role other than USER or ADMIN', { ...invite, role: 'SUPERADMIN' }],
    ['a login token', { ...USER, providerName: Provider.LOCAL }],
    ['an expired invite', { ...invite, timeLimit: '2026-09-23 09:00:00' }],
  ])('refuses %s', (_label, payload) => {
    const { service } = makeService();

    expect(service.getOrgFromCookie(AuthChecker.signJWT(payload))).toBe(false);
  });
});

// The org cookie outlives the click on an invite and nothing clears it, so the
// next account to sign in on that browser arrives holding it. Logging in joins
// only the account the invite names. A copy-link invite names none: the form
// sends an empty email, and its holder opens the link while signed in.
describe('an invite held at login', () => {
  const JOINED = { organizationId: 'org-2' };

  const held = ({ service }: Doubles, claims: object = {}) =>
    service.getOrgFromCookie(
      AuthChecker.signJWT({
        role: 'ADMIN',
        orgId: 'org-2',
        timeLimit: '2026-09-26 09:00:00',
        id: 'a1b2c',
        ...claims,
      })
    );

  const loginBody = () =>
    Object.assign(new LoginUserDto(), {
      email: 'a@b.c',
      password: PASSWORD,
      provider: Provider.LOCAL,
    });

  const expectJoined = ({ organizations }: Doubles) => {
    expect(organizations.addUserToOrg).toHaveBeenCalledTimes(1);
    expect(organizations.addUserToOrg).toHaveBeenCalledWith(
      'user-1',
      'a1b2c',
      'org-2',
      'ADMIN'
    );
  };

  // The provider double answers g@b.c, so the OAuth rows also show the claim is
  // compared with the account's email and not the provider's current one.
  const logins: Array<
    [
      string,
      (
        doubles: Doubles,
        account: object,
        invite: ReturnType<AuthService['getOrgFromCookie']>
      ) => Promise<unknown>
    ]
  > = [
    [
      'a password login',
      ({ service, users }, account, invite) => {
        users.getUserByEmail.mockResolvedValue({
          ...account,
          activated: true,
          password: AuthChecker.hashPassword(PASSWORD),
        });
        return service.routeAuth(
          Provider.LOCAL,
          loginBody(),
          IP,
          AGENT,
          invite
        );
      },
    ],
    [
      'an OAuth login on an existing account',
      ({ service, users }, account, invite) => {
        users.getUserByProvider.mockResolvedValue({
          ...account,
          activated: true,
        });
        return service.checkExists(
          Provider.GOOGLE,
          'code',
          undefined,
          'state',
          'state',
          invite
        );
      },
    ],
  ];

  describe.each(logins)('%s', (_, login) => {
    it.each([
      ["the account's email", 'a@b.c', 'a@b.c'],
      ["the account's email in another case", 'A@B.C', 'a@b.c'],
      ['an account stored in another case', 'a@b.c', 'A@B.C'],
    ])('joins on %s', async (_label, claim, stored) => {
      const doubles = makeService();
      doubles.organizations.addUserToOrg.mockResolvedValue(JOINED);

      const result = await login(
        doubles,
        { ...USER, email: stored },
        held(doubles, { email: claim })
      );

      expectJoined(doubles);
      expect(result).toEqual({ addedOrg: JOINED, jwt: expect.any(String) });
    });

    it.each([
      ['another email', { email: 'other@b.c' }, USER],
      ['an empty email', { email: '' }, USER],
      ['no email', {}, USER],
      ['an email that is not a string', { email: { not: '' } }, USER],
      [
        'an empty email, on an account with an empty one',
        { email: '' },
        { ...USER, email: '' },
      ],
      ['no email, on an account with none', {}, { ...USER, email: undefined }],
      [
        'an email, on an account with none',
        { email: 'a@b.c' },
        { ...USER, email: undefined },
      ],
    ])('logs in without joining on %s', async (_label, claims, account) => {
      const doubles = makeService();

      const result = await login(doubles, account, held(doubles, claims));

      expect(doubles.organizations.addUserToOrg).not.toHaveBeenCalled();
      expect(result).toEqual({ addedOrg: false, jwt: expect.any(String) });
    });

    it('logs in without joining when no invite is held', async () => {
      const doubles = makeService();

      const result = await login(doubles, USER, false);

      expect(doubles.organizations.addUserToOrg).not.toHaveBeenCalled();
      expect(result).toEqual({ addedOrg: false, jwt: expect.any(String) });
    });
  });

  // Membership is recorded before the activation gate, the same model as a
  // sign-up through an invite; the gate still keeps the account out.
  describe('a password login that is not activated', () => {
    const unactivated = (doubles: Doubles) =>
      doubles.users.getUserByEmail.mockResolvedValue({
        ...USER,
        activated: false,
        password: AuthChecker.hashPassword(PASSWORD),
      });

    it('joins before the activation error when the invite is for this account', async () => {
      const doubles = makeService();
      unactivated(doubles);

      await expect(
        doubles.service.routeAuth(
          Provider.LOCAL,
          loginBody(),
          IP,
          AGENT,
          held(doubles, { email: 'a@b.c' })
        )
      ).rejects.toThrow('User is not activated');
      expectJoined(doubles);
    });

    it('answers the activation error without joining when it is for another', async () => {
      const doubles = makeService();
      unactivated(doubles);

      await expect(
        doubles.service.routeAuth(
          Provider.LOCAL,
          loginBody(),
          IP,
          AGENT,
          held(doubles, { email: 'other@b.c' })
        )
      ).rejects.toThrow('User is not activated');
      expect(doubles.organizations.addUserToOrg).not.toHaveBeenCalled();
    });
  });

  // A sign-up reads no claim: someone who opens a copy-link invite without an
  // account joins this way.
  describe.each([
    ['an email sign-up', () => emailBody()],
    ['a provider sign-up', () => providerBody()],
  ])('%s', (_, body) => {
    it.each([
      ['another email', { email: 'other@b.c' }],
      ['an empty email', { email: '' }],
      ['no email', {}],
    ])('joins on an invite with %s', async (_label, claims) => {
      const doubles = makeService();
      doubles.organizations.addUserToOrg.mockResolvedValue(JOINED);
      const posted = body();

      const result = await doubles.service.routeAuth(
        posted.provider,
        posted,
        IP,
        AGENT,
        held(doubles, claims)
      );

      expectJoined(doubles);
      expect(result).toEqual({ addedOrg: JOINED, jwt: expect.any(String) });
    });
  });
});

// The password reset link carries this token.
describe('AuthService.forgotReturn', () => {
  const reset = (token: object) => ({
    token: AuthChecker.signJWT(token),
    password: PASSWORD,
    repeatPassword: PASSWORD,
  });

  it('sets the password of the user the link was made for', async () => {
    const { service, users } = makeService();

    await service.forgotReturn(
      reset({
        id: 'user-1',
        type: 'forgot',
        expires: '2026-09-25 09:00:00',
      })
    );

    expect(users.updatePassword).toHaveBeenCalledWith('user-1', PASSWORD);
  });

  it('refuses a token whose id is not a string', async () => {
    const { service, users } = makeService();

    expect(
      await service.forgotReturn(
        reset({
          id: { not: '' },
          type: 'forgot',
          expires: '2026-09-25 09:00:00',
        })
      )
    ).toBe(false);
    expect(users.updatePassword).not.toHaveBeenCalled();
  });
});

// A reset link works once and is not a session; a session or an activation
// link is not a reset link.
describe('AuthService.forgotReturn, who may reset a password', () => {
  const link = { id: 'user-1', type: 'forgot', expires: '2026-09-24 09:20:00' };
  const reset = (token: object) => ({
    token: AuthChecker.signJWT(token),
    password: PASSWORD,
    repeatPassword: PASSWORD,
  });

  it.each([
    ['a session token', { id: 'user-1', email: 'a@b.c', activated: true }],
    ['an activation link', { id: 'user-1', email: 'a@b.c', activated: false }],
    [
      'a reset link from before the deploy',
      { id: 'user-1', expires: link.expires },
    ],
  ])('refuses %s and sets nothing', async (_name, token) => {
    const { service, users } = makeService();

    expect(await service.forgotReturn(reset(token))).toBe(false);
    expect(users.updatePassword).not.toHaveBeenCalled();
  });

  it('refuses a reset link a second time', async () => {
    const { service, users } = makeService();
    users.getUserById.mockResolvedValue({
      id: 'user-1',
      sessionsValidAfter: new Date(Date.now() + 1000),
    });

    expect(await service.forgotReturn(reset(link))).toBe(false);
    expect(users.updatePassword).not.toHaveBeenCalled();
  });

  it('refuses a reset link of a user who no longer exists', async () => {
    const { service, users } = makeService();
    users.getUserById.mockResolvedValue(null);

    expect(await service.forgotReturn(reset(link))).toBe(false);
    expect(users.updatePassword).not.toHaveBeenCalled();
  });
});

describe('AuthService.forgot, the reset link', () => {
  it('is a reset link of 20 minutes, not a session', async () => {
    const { service, users, email } = makeService();
    users.getUserByEmail.mockResolvedValue({
      ...USER,
      providerName: Provider.LOCAL,
    });

    await service.forgot('a@b.c');

    const token = /forgot\/([^"]+)"/.exec(
      email.sendEmailSync.mock.calls[0][2]
    )![1];
    const payload = AuthChecker.verifyJWT(token) as {
      type: string;
      exp: number;
      iat: number;
    };
    expect(payload.type).toBe('forgot');
    expect(payload.exp - payload.iat).toBe(20 * 60);
  });
});

// A provider sign-up names its token by the handle the server stored for that
// provider. A raw token (say a Google token issued to another app) is not a
// handle, so it is never given to the provider's getUser.
describe('AuthService provider sign-up, the stored handle', () => {
  const redisGet = ioRedis.get as unknown as jest.Mock;
  const stored: Record<string, string> = {
    'providerToken:GOOGLE:handle-1': 'google-token',
  };

  beforeEach(() => {
    redisGet.mockImplementation(async (key: string) => stored[key] ?? null);
  });

  afterEach(() => {
    redisGet.mockReset().mockResolvedValue('google-token');
  });

  it('signs up with the handle stored for its own provider', async () => {
    const { service, provider } = makeService();

    await service.routeAuth(
      Provider.GOOGLE,
      providerBody({ providerToken: 'handle-1' }),
      IP,
      AGENT
    );

    expect(provider.getUser).toHaveBeenCalledWith('google-token');
  });

  it('refuses a raw provider token and never hands it to the provider', async () => {
    const { service, provider, organizations } = makeService();

    await expect(
      service.routeAuth(
        Provider.GOOGLE,
        providerBody({ providerToken: 'raw-token-from-another-app' }),
        IP,
        AGENT
      )
    ).rejects.toThrow('Invalid provider token');

    expect(provider.getUser).not.toHaveBeenCalled();
    expect(organizations.createOrgAndUser).not.toHaveBeenCalled();
  });

  it('refuses a handle stored for another provider', async () => {
    const { service, provider, organizations } = makeService();

    await expect(
      service.routeAuth(
        Provider.GITHUB,
        providerBody({ provider: Provider.GITHUB, providerToken: 'handle-1' }),
        IP,
        AGENT
      )
    ).rejects.toThrow('Invalid provider token');

    expect(provider.getUser).not.toHaveBeenCalled();
    expect(organizations.createOrgAndUser).not.toHaveBeenCalled();
  });
});
