// AuthService signs, verifies and encrypts with this secret.
process.env.JWT_SECRET = 'test';

// The controller's imports pull in Redis, Prisma, the Temporal client and every
// social provider; none of that code runs here, so the modules are swapped for
// shells (same pattern as enterprise.controller.spec).
jest.mock('@gitroom/nestjs-libraries/redis/redis.service', () => {
  const data = new Map<string, string>();
  return {
    ioRedis: {
      get: async (key: string) => data.get(key) ?? null,
      set: async (key: string, value: string) => data.set(key, value),
      del: async (key: string) => data.delete(key),
      flushall: async () => data.clear(),
    },
  };
});
jest.mock('@gitroom/nestjs-libraries/integrations/integration.manager', () => ({
  IntegrationManager: class {},
}));
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service',
  () => ({ IntegrationService: class {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/integrations/refresh.integration.service',
  () => ({ RefreshIntegrationService: class {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service',
  () => ({ OrganizationService: class {} })
);
jest.mock(
  '@gitroom/backend/services/auth/permissions/permissions.service',
  () => ({ PermissionsService: class {} })
);

import { HttpException } from '@nestjs/common';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import { NoAuthIntegrationsController } from './no.auth.integrations.controller';

// The browser extension sends back the token it was given for the channel and
// the platform's fresh cookies, base64-encoded.
const cookies = { client_id: 'client-1', auth_token: 'auth-1' };
const extensionToken = {
  integrationId: 'channel-1',
  organizationId: 'org-1',
  internalId: 'skool-user-1',
  provider: 'skool',
};

const makeController = () => {
  const integrations = {
    getIntegrationById: jest.fn().mockResolvedValue({
      id: 'channel-1',
      name: 'Skool',
      internalId: 'skool-user-1',
      providerIdentifier: 'skool',
    }),
    createOrUpdateIntegration: jest.fn().mockResolvedValue({ id: 'channel-1' }),
    refreshNeeded: jest.fn(),
  };
  const provider = {
    name: 'Skool',
    isChromeExtension: true,
    authenticate: jest.fn().mockResolvedValue({
      id: 'skool-user-1',
      accessToken: 'session-1',
      expiresIn: 3600,
    }),
  };

  return {
    controller: new NoAuthIntegrationsController(
      {
        getAllowedSocialsIntegrations: jest
          .fn()
          .mockReturnValue(['skool', 'facebook']),
        getSocialIntegration: jest.fn().mockReturnValue(provider),
      } as any,
      integrations as any,
      {} as any,
      {
        getOrgById: jest.fn().mockResolvedValue({ id: 'org-1', name: 'Acme' }),
      } as any,
      {} as any
    ),
    integrations,
    provider,
  };
};

const refresh = (controller: NoAuthIntegrationsController, payload: object) =>
  controller.extensionRefreshCookies({
    jwt: AuthService.signJWT(payload),
    cookies: Buffer.from(JSON.stringify(cookies)).toString('base64'),
  });

describe('NoAuthIntegrationsController.extensionRefreshCookies', () => {
  // Skool reads its cookies back with fixedDecryption, as connecting stores
  // them; a signed copy of the request's JSON is the old, legacy format.
  it('stores the cookies encrypted, as connecting the channel does', async () => {
    const { controller, integrations } = makeController();

    await expect(refresh(controller, extensionToken)).resolves.toEqual({
      success: true,
    });
    const stored =
      integrations.createOrUpdateIntegration.mock.calls[0].slice(-1)[0];
    expect(JSON.parse(AuthService.fixedDecryption(stored))).toEqual(cookies);
  });

  it.each([
    // The invite used to sign the whole request body, so it could carry the
    // extension's fields.
    [
      'a team invite token',
      { ...extensionToken, timeLimit: '2026-10-28 12:00:00' },
    ],
    [
      'a password reset token',
      { ...extensionToken, expires: '2026-10-27 12:00:00' },
    ],
    [
      'a channel id that is not a string',
      { ...extensionToken, integrationId: { not: '' } },
    ],
  ])('refuses %s without touching a channel', async (_label, payload) => {
    const { controller, integrations } = makeController();

    await expect(refresh(controller, payload)).rejects.toBeInstanceOf(
      HttpException
    );
    expect(integrations.getIntegrationById).not.toHaveBeenCalled();
    expect(integrations.createOrUpdateIntegration).not.toHaveBeenCalled();
  });

  it("refuses a token naming another provider than the channel's", async () => {
    const { controller, integrations } = makeController();

    await expect(
      refresh(controller, { ...extensionToken, provider: 'x' })
    ).rejects.toBeInstanceOf(HttpException);
    expect(integrations.createOrUpdateIntegration).not.toHaveBeenCalled();
  });
});

// Every connect starts from an auth URL, which stores a code verifier and the
// provider under the state it hands out.
describe('NoAuthIntegrationsController.connectSocialMedia', () => {
  const connect = (
    controller: NoAuthIntegrationsController,
    provider: string,
    { browser, confirmed }: { browser?: string; confirmed?: boolean } = {}
  ) =>
    controller.connectSocialMedia(
      provider,
      { state: 'state-1', code: 'code-1', timezone: 'UTC', confirmed },
      { cookies: browser ? { connect: browser } : {} } as any
    );

  // the refusal is logged for support
  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await ioRedis.flushall();
  });

  it('refuses a state that was minted for another provider, before asking it anything', async () => {
    await ioRedis.set('login:state-1', 'verifier-1');
    await ioRedis.set('provider:state-1', 'skool');
    await ioRedis.set('organization:state-1', 'org-1');
    const { controller, integrations, provider } = makeController();

    const failure = await connect(controller, 'facebook').catch(
      (err: unknown) => err
    );

    expect(failure).toBeInstanceOf(HttpException);
    expect((failure as HttpException).getStatus()).toBe(400);
    expect(provider.authenticate).not.toHaveBeenCalled();
    expect(integrations.createOrUpdateIntegration).not.toHaveBeenCalled();
  });

  it('refuses a state that was already used', async () => {
    await ioRedis.set('provider:state-1', 'skool');
    await ioRedis.set('organization:state-1', 'org-1');
    const { controller, provider } = makeController();

    const failure = await connect(controller, 'skool').catch(
      (err: unknown) => err
    );

    expect((failure as HttpException).getStatus()).toBe(400);
    expect(provider.authenticate).not.toHaveBeenCalled();
  });

  // The person who opened the platform's link may not be the one who asked for
  // the connection, and their channel would join a workspace they never saw.
  describe('in the browser that comes back from the platform', () => {
    beforeEach(async () => {
      await ioRedis.set('login:state-1', 'verifier-1');
      await ioRedis.set('provider:state-1', 'skool');
      await ioRedis.set('organization:state-1', 'org-1');
      await ioRedis.set('browser:state-1', 'browser-1');
    });

    it.each([
      ['another browser', 'browser-2'],
      ['a browser that asked for nothing', undefined],
    ])(
      'asks %s first, with the platform and the workspace',
      async (_name, browser) => {
        const { controller, provider } = makeController();

        const failure = (await connect(controller, 'skool', { browser }).catch(
          (err: unknown) => err
        )) as HttpException;

        expect(failure).toBeInstanceOf(HttpException);
        expect(failure.getStatus()).toBe(428);
        expect(failure.getResponse()).toEqual({
          confirm: { platform: 'Skool', workspace: 'Acme' },
        });
        expect(provider.authenticate).not.toHaveBeenCalled();
        // nothing is used up: the page sends the same state again
        expect(await ioRedis.get('login:state-1')).toBe('verifier-1');
      }
    );

    it('asks when the connection was started without a browser, as through the API', async () => {
      await ioRedis.del('browser:state-1');
      const { controller } = makeController();

      const failure = (await connect(controller, 'skool', {
        browser: 'browser-1',
      }).catch((err: unknown) => err)) as HttpException;

      expect(failure.getStatus()).toBe(428);
    });

    it.each([
      ['the browser that asked', { browser: 'browser-1' }],
      ['a person who said yes', { browser: 'browser-2', confirmed: true }],
    ])('goes on to the platform for %s', async (_name, from) => {
      const { controller, provider } = makeController();

      await connect(controller, 'skool', from).catch(() => undefined);

      expect(provider.authenticate).toHaveBeenCalled();
    });
  });
});

// POST /integrations/public/connect/:token: the page of a connect link starts
// the connection, so its browser is the one that asked.
describe('NoAuthIntegrationsController.startConnectLink', () => {
  it('hands the service the browser it left a cookie in', async () => {
    const startConnectLink = jest
      .fn()
      .mockResolvedValue({ url: 'https://platform.example' });
    const controller = new NoAuthIntegrationsController(
      {} as any,
      {
        getConnectLinkOrganization: jest.fn().mockResolvedValue('org-1'),
        startConnectLink,
      } as any,
      {} as any,
      { getOrgById: jest.fn().mockResolvedValue({ id: 'org-1' }) } as any,
      { check: jest.fn().mockResolvedValue({ can: () => true }) } as any
    );
    const res = { cookie: jest.fn() };

    await controller.startConnectLink(
      'token-1',
      { cookies: {} } as any,
      res as any
    );

    const [name, browser] = res.cookie.mock.calls[0];
    expect(name).toBe('connect');
    expect(startConnectLink).toHaveBeenCalledWith('token-1', browser);
  });
});
