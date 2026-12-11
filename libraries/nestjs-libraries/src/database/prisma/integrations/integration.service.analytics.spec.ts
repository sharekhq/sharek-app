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

import { IntegrationService } from './integration.service';

// withPeriodTotals only works its arguments out; no collaborator is touched
const service = new IntegrationService(
  {} as any,
  {} as any,
  {} as any,
  {} as any,
  {} as any,
  {} as any,
  {} as any
);

const days = (totals: number[]) =>
  totals.map((total, i) => ({
    total: String(total),
    date: `2026-12-0${i + 1}`,
  }));

const metric = (data?: number[]) => ({
  label: 'Views',
  percentageChange: 0,
  data: data && days(data),
});

describe('IntegrationService.withPeriodTotals, the previous period', () => {
  const earlier = [metric([10, 20, 30, 40, 50, 60, 70])];

  it('compares one reported day with one day, not seven', () => {
    const [view] = service.withPeriodTotals([metric([5])], earlier, 7);

    expect(view.previous?.total).toBe('10');
  });

  it('compares the same number of days when a few are reported', () => {
    const [view] = service.withPeriodTotals([metric([5, 5, 5])], earlier, 7);

    expect(view.previous?.total).toBe('60');
  });

  it('shows no previous when no day is reported', () => {
    const [view] = service.withPeriodTotals([metric([])], earlier, 7);

    expect(view.previous).toBeUndefined();
  });

  it('shows no previous when the metric has no data at all', () => {
    const [view] = service.withPeriodTotals([metric()], earlier, 7);

    expect(view.previous).toBeUndefined();
  });

  it('compares a one-point total whole', () => {
    const [view] = service.withPeriodTotals([metric([5])], [metric([8])], 7);

    expect(view.previous?.total).toBe('8');
  });
});
