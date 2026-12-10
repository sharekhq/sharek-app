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
  ioRedis: {},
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

import { HttpException } from '@nestjs/common';
import { IntegrationService } from './integration.service';

const LOGIN = 'login';

// Pages are { id } objects; a page id listed in `unreadable` comes back from
// the provider without an id, one in `connected` is already a channel.
const makeService = (
  opts: { unreadable?: string[]; connected?: string[] } = {}
) => {
  const provider = {
    multiAdd: true,
    pageRequiredToPost: true,
    fetchPageInformation: jest.fn(async (_token: string, page: any) =>
      opts.unreadable?.includes(page.id)
        ? {}
        : { id: page.id, name: page.id, picture: '', access_token: 't' }
    ),
  };
  let copies = 0;
  const repository = {
    getIntegrationById: jest.fn(async (_org: string, id: string) => ({
      id,
      inBetweenSteps: true,
      token: 't',
      providerIdentifier: 'p',
    })),
    getIntegrationByInternalId: jest.fn(async (_org: string, id: string) =>
      opts.connected?.includes(id)
        ? {
            id: 'existing-' + id,
            providerIdentifier: 'p',
            refreshNeeded: false,
          }
        : null
    ),
    copyInBetweenIntegration: jest.fn(async () => ({ id: 'copy-' + ++copies })),
    removeInBetweenIntegration: jest.fn(async () => null),
    updateIntegration: jest.fn(async () => ({ id: 'saved' })),
  };
  const manager = { getSocialIntegration: () => provider };
  const service = new IntegrationService(
    repository as any,
    {} as any,
    manager as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any
  );
  jest
    .spyOn(service, 'checkForDeletedOnceAndUpdate')
    .mockResolvedValue(undefined as any);
  return { service, repository, provider };
};

describe('IntegrationService.saveProviderPages', () => {
  it('stops at the limit of the plan, keeps the pages that worked and names the failed positions', async () => {
    const { service, repository } = makeService({ unreadable: ['c'] });
    const canAdd = jest
      .fn()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);

    const result = await service.saveProviderPages(
      'org',
      LOGIN,
      [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }],
      canAdd
    );

    expect(result).toEqual({
      success: false,
      failed: [
        { index: 2, error: 'This page could not be loaded, please try again' },
        { index: 3, error: 'The channel limit of your plan was reached' },
      ],
    });
    // the login's row takes page a, the copy of page b is saved, the copy of
    // the failed page c is removed
    const saved = repository.updateIntegration.mock.calls.map(
      (call: any[]) => call[1].internalId
    );
    expect(saved).toEqual(['b', 'a']);
    expect(repository.removeInBetweenIntegration).toHaveBeenCalledTimes(1);
  });

  it('counts positions after the doubles are removed', async () => {
    const { service } = makeService({ unreadable: ['b'] });

    const result = await service.saveProviderPages(
      'org',
      LOGIN,
      [{ id: 'a' }, { id: 'a' }, { id: 'b' }],
      async () => true
    );

    expect(result.failed).toEqual([
      { index: 1, error: 'This page could not be loaded, please try again' },
    ]);
  });

  it('needs no free slot for a page that is already a channel', async () => {
    const { service } = makeService({ connected: ['b'] });
    const canAdd = jest.fn().mockResolvedValue(false);

    const result = await service.saveProviderPages(
      'org',
      LOGIN,
      [{ id: 'a' }, { id: 'b' }],
      canAdd
    );

    expect(canAdd).not.toHaveBeenCalled();
    expect(result).toEqual({ success: true, failed: [] });
  });

  it('refuses more than 100 pages and an empty list', async () => {
    const { service } = makeService();
    const many = Array.from({ length: 101 }, (_, i) => ({ id: 'p' + i }));

    await expect(
      service.saveProviderPages('org', LOGIN, many, async () => true)
    ).rejects.toThrow(HttpException);
    await expect(
      service.saveProviderPages('org', LOGIN, [], async () => true)
    ).rejects.toThrow('Invalid request');
  });
});
