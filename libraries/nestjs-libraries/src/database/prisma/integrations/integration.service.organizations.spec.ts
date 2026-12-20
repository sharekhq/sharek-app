// The service's imports pull in Prisma, Temporal, Redis and the providers;
// none of that code runs here, so the modules are swapped for shells (same
// pattern as organization.service.spec).
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/integrations/integration.repository',
  () => ({ IntegrationRepository: class {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/autopost/autopost.repository',
  () => ({ AutopostRepository: class {} })
);
jest.mock('@gitroom/nestjs-libraries/integrations/integration.manager', () => ({
  IntegrationManager: class {},
}));
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service',
  () => ({ NotificationService: class {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/integrations/refresh.integration.service',
  () => ({ RefreshIntegrationService: class {} })
);
jest.mock('nestjs-temporal-core', () => ({ TemporalService: class {} }));
jest.mock('@gitroom/nestjs-libraries/redis/redis.service', () => ({
  ioRedis: { get: jest.fn(), set: jest.fn() },
}));
jest.mock('@gitroom/nestjs-libraries/upload/upload.factory', () => ({
  UploadFactory: { createStorage: () => ({}) },
}));
jest.mock('@gitroom/nestjs-libraries/services/encryption.service', () => ({
  EncryptionService: class {},
  integrationEncryptedFields: [],
}));
jest.mock('@gitroom/nestjs-libraries/integrations/social.abstract', () => ({
  NotEnoughScopes: class {},
  RefreshToken: class {},
}));

import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import { IntegrationService } from './integration.service';

const chosen = '3f1c9a52-6f0b-4c57-9d0e-1f7a2b8c4d60';
const other = 'c5e0b6f7-92d4-4a1b-8e63-d7f4a1c0b529';

const makeService = (provider: object, repository: object = {}) =>
  new IntegrationService(
    repository as any,
    {} as any,
    { getSocialIntegration: () => provider } as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any
  );

// The person who opens the link may belong to no organization: the one that
// made the link decides which permissions they are asked for.
describe('IntegrationService.startConnectLink', () => {
  it('tells the provider the organization that made the link', async () => {
    (ioRedis.get as jest.Mock).mockResolvedValue(
      JSON.stringify({ org: 'org-1', integration: 'facebook' })
    );
    const generateAuthUrl = jest.fn().mockResolvedValue({
      url: 'https://facebook.example.com',
      codeVerifier: 'verifier',
      state: 'state',
    });

    await expect(
      makeService({ identifier: 'facebook', generateAuthUrl }).startConnectLink(
        'token'
      )
    ).resolves.toEqual({ url: 'https://facebook.example.com' });
    expect(generateAuthUrl.mock.calls).toEqual([[undefined, 'org-1']]);
  });
});

describe('IntegrationService.fillMissingScopes with a list of organizations', () => {
  const names = [
    'AUTOMATIONS_VERIFY_TOKEN',
    'AUTOMATIONS_WEBHOOKS_ONLY',
    'SHAREK_AUTOMATIONS_ORGANIZATIONS',
  ] as const;
  const previous = names.map((name) => [name, process.env[name]] as const);

  beforeEach(() => {
    process.env.AUTOMATIONS_VERIFY_TOKEN = 'token';
    delete process.env.AUTOMATIONS_WEBHOOKS_ONLY;
    process.env.SHAREK_AUTOMATIONS_ORGANIZATIONS = chosen;
    (ioRedis.set as jest.Mock).mockResolvedValue('OK');
  });

  afterAll(() => {
    for (const [name, value] of previous) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  });

  const channel = {
    id: 'channel-1',
    scopes: null as string | null,
    providerIdentifier: 'facebook',
    disabled: false,
    refreshNeeded: false,
  };

  const fill = async (organizationId: string) => {
    const grantedScopes = jest.fn().mockResolvedValue(['pages_messaging']);
    const fillScopes = jest.fn();
    await makeService(
      { grantedScopes },
      { getIntegrationById: jest.fn().mockResolvedValue(channel), fillScopes }
    ).fillMissingScopes(organizationId, [channel]);
    return { grantedScopes, fillScopes };
  };

  it('asks the platform nothing for an organization without automations', async () => {
    const { grantedScopes, fillScopes } = await fill(other);

    expect(grantedScopes).not.toHaveBeenCalled();
    expect(fillScopes).not.toHaveBeenCalled();
  });

  it('asks the platform for a chosen organization', async () => {
    const { fillScopes } = await fill(chosen);

    expect(fillScopes).toHaveBeenCalledWith(chosen, 'channel-1', [
      'pages_messaging',
    ]);
  });
});
