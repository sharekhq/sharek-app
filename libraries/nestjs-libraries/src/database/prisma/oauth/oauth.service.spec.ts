// HubSpot arrives switched off: with its settings unset, or passed through as
// empty strings, there is no install link, the install callback is not found
// and no client gets a refresh grant. Once installed, its errors name Sharek.
// The repository opens a database client at import; the switched-off paths never reach it, and the
// install path only talks to HubSpot (fetch).
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/oauth/oauth.repository',
  () => ({ OAuthRepository: class {} })
);

// OAuthService now holds MediaService, whose imports reach every social
// provider; the HubSpot paths never call it.
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/media/media.service',
  () => ({ MediaService: class {} })
);

import { HttpException } from '@nestjs/common';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import {
  OAuthService,
  hubspotInstallUrl,
} from '@gitroom/nestjs-libraries/database/prisma/oauth/oauth.service';

const SETTINGS = [
  'HUBSPOT_OAUTH_CLIENT_ID',
  'HUBSPOT_APP_CLIENT_ID',
  'HUBSPOT_APP_CLIENT_SECRET',
] as const;

const makeService = (getAppByClientId: jest.Mock = jest.fn()) =>
  new OAuthService(
    { getAppByClientId } as unknown as ConstructorParameters<
      typeof OAuthService
    >[0],
    {} as ConstructorParameters<typeof OAuthService>[1]
  );

afterEach(() => {
  for (const name of SETTINGS) delete process.env[name];
});

describe.each([
  ['unset', undefined],
  ['blank', ''],
])('HubSpot with its settings %s', (_name, value) => {
  beforeEach(() => {
    if (value !== undefined) {
      for (const name of SETTINGS) process.env[name] = value;
    }
  });

  // The Integrations list leaves HubSpot out when there is no install link.
  it('offers no install link', () => {
    expect(hubspotInstallUrl()).toBeUndefined();
  });

  it('answers the install callback "not found" and calls nobody', async () => {
    // Never the network, even when the guard is gone.
    const fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockRejectedValue(new Error('offline'));

    const failure = await makeService()
      .completeHubspotInstall('code-1')
      .catch((err: unknown) => err);

    expect(failure).toBeInstanceOf(HttpException);
    expect((failure as HttpException).getStatus()).toBe(404);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  // Only a static app refreshes now, whatever the HubSpot settings: a dynamic
  // app keeps the refusal it always had, and a client nobody registered is
  // unknown.
  it.each([
    ['a-registered-client', { dynamic: true }, 'unsupported_grant_type'],
    ['', null, 'invalid_client'],
  ])(
    'refuses the refresh_token grant for client %p',
    async (clientId, app, error) => {
      const getAppByClientId = jest.fn().mockResolvedValue(app);

      const failure = await makeService(getAppByClientId)
        .refreshAccessToken(clientId, undefined, 'pos_token')
        .catch((err: unknown) => err);

      expect((failure as HttpException).getResponse()).toEqual({ error });
      expect(getAppByClientId).toHaveBeenCalledWith(clientId);
    }
  );
});

describe('the HubSpot install errors', () => {
  const realFetch = global.fetch;

  beforeEach(() => {
    process.env.HUBSPOT_APP_CLIENT_ID = 'hubspot-app';
    process.env.HUBSPOT_APP_CLIENT_SECRET = 'hubspot-secret';
  });

  afterEach(() => {
    global.fetch = realFetch;
  });

  const installFailure = async () =>
    (await makeService()
      .completeHubspotInstall('code-1')
      .catch((err: unknown) => err)) as HttpException;

  it('name Sharek when HubSpot cannot be reached', async () => {
    global.fetch = jest
      .fn()
      .mockRejectedValue(new Error('timeout')) as unknown as typeof fetch;

    const failure = await installFailure();

    expect(failure.getStatus()).toBe(502);
    expect(failure.message).toBe(
      'Could not reach HubSpot to finish installing Sharek, please try again'
    );
  });

  it('name Sharek when HubSpot refuses the code', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      json: async () => ({ message: 'code expired' }),
    }) as unknown as typeof fetch;

    const failure = await installFailure();

    expect(failure.getStatus()).toBe(400);
    expect(failure.message).toBe(
      'Could not finish installing Sharek in HubSpot: code expired'
    );
    expect(failure.message).not.toMatch(/postiz/i);
  });
});

// A static app (Settings > Developers) redirects to the address stored on it,
// and only it refreshes; a dynamic client has neither field in its answers.
describe('static and dynamic apps', () => {
  const secret = 'pcs_secret';
  const staticApp = {
    id: 'app-1',
    clientId: 'static-client',
    clientSecret: AuthService.fixedEncryption(secret),
    dynamic: false,
    tokenEndpointAuthMethod: 'client_secret_post',
    redirectUrl: 'https://app.example/callback',
  };
  const dynamicApp = {
    ...staticApp,
    id: 'app-2',
    clientId: 'dynamic-client',
    dynamic: true,
  };
  const authorization = (app: { id: string }) => ({
    id: 'auth-1',
    oauthAppId: app.id,
    codeExpiresAt: new Date(Date.now() + 60_000),
    codeChallenge: null,
    redirectUri: null,
  });

  const makeRepositoryService = (app: { id: string }) =>
    new OAuthService(
      {
        getAppByClientId: jest.fn().mockResolvedValue(app),
        findByCode: jest.fn().mockResolvedValue(authorization(app)),
        findByAccessToken: jest.fn().mockResolvedValue(authorization(app)),
        exchangeCodeForToken: jest.fn().mockResolvedValue({
          organizationId: 'org-1',
          organization: { paymentId: null },
        }),
      } as unknown as ConstructorParameters<typeof OAuthService>[0],
      {} as ConstructorParameters<typeof OAuthService>[1]
    );

  it.each(['javascript:alert(1)', 'data:text/html,x', 'not a url'])(
    'refuses to authorize a static app whose redirect address is %p',
    async (redirectUrl) => {
      const failure = await makeRepositoryService({
        ...staticApp,
        redirectUrl,
      })
        .validateAuthorizationRequest(staticApp.clientId)
        .catch((err: unknown) => err);

      expect(failure).toBeInstanceOf(HttpException);
      expect((failure as HttpException).getStatus()).toBe(400);
      expect((failure as HttpException).message).toBe('Invalid redirect_uri');
    }
  );

  it('authorizes a static app whose redirect address is a web address', async () => {
    await expect(
      makeRepositoryService(staticApp).validateAuthorizationRequest(
        staticApp.clientId
      )
    ).resolves.toEqual(staticApp);
  });

  it('gives a static app a refresh token and an expiry with its code exchange', async () => {
    const answer = await makeRepositoryService(staticApp).exchangeCodeForToken(
      'code-1',
      staticApp.clientId,
      secret
    );

    expect(answer.access_token).toMatch(/^pos_/);
    expect(answer).toMatchObject({
      refresh_token: answer.access_token,
      expires_in: expect.any(Number),
    });
  });

  it('gives a dynamic client neither a refresh token nor an expiry', async () => {
    const answer = await makeRepositoryService({
      ...dynamicApp,
      tokenEndpointAuthMethod: 'none',
    }).exchangeCodeForToken('code-1', dynamicApp.clientId);

    expect(answer).not.toHaveProperty('refresh_token');
    expect(answer).not.toHaveProperty('expires_in');
  });

  it('refreshes a static app with its secret, handing back the same token', async () => {
    await expect(
      makeRepositoryService(staticApp).refreshAccessToken(
        staticApp.clientId,
        secret,
        'pos_token'
      )
    ).resolves.toMatchObject({
      access_token: 'pos_token',
      refresh_token: 'pos_token',
      expires_in: expect.any(Number),
    });
  });

  it('refuses a static app refresh with the wrong secret', async () => {
    const failure = await makeRepositoryService(staticApp)
      .refreshAccessToken(staticApp.clientId, 'wrong', 'pos_token')
      .catch((err: unknown) => err);

    expect((failure as HttpException).getResponse()).toEqual({
      error: 'invalid_client',
    });
  });
});
