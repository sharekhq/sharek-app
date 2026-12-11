// SubscriptionService's constructor deps drag in Prisma and the integration
// providers; none of that code runs here, so the modules are swapped for empty
// shells (same pattern as media.service.spec).
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.repository',
  () => ({ SubscriptionRepository: class {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service',
  () => ({ IntegrationService: class {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service',
  () => ({ OrganizationService: class {} })
);

import dayjs from 'dayjs';
import { SubscriptionService } from './subscription.service';
import { pricing } from './pricing';
import { Sections } from '@gitroom/backend/services/auth/permissions/permission.exception.class';

const makeService = (
  over: { totalUse?: number; subscription?: unknown; deleted?: number } = {}
) => {
  const repository = {
    getCreditsFrom: jest.fn().mockResolvedValue(over.totalUse ?? 0),
    getSubscription: jest.fn().mockResolvedValue(over.subscription ?? null),
    deleteCreditsFrom: jest
      .fn()
      .mockResolvedValue({ count: over.deleted ?? 0 }),
  };
  const service = new SubscriptionService(
    repository as any,
    {} as any,
    {} as any
  );
  return { service, repository };
};

// Four months and three days back, so the next anniversary is a clear ~27 days
// away and cannot coincide with today whichever day the suite runs.
const createdAt = dayjs().subtract(4, 'month').subtract(3, 'day').toDate();

const org = (over: { tier?: string; createdAt?: Date } = {}) =>
  ({
    id: 'org-1',
    subscription: {
      subscriptionTier: over.tier ?? 'STANDARD',
      createdAt: over.createdAt ?? createdAt,
    },
  } as any);

describe('checkCredits', () => {
  it('returns the remaining image credits for the tier', async () => {
    const { service, repository } = makeService({ totalUse: 12 });

    const result = await service.checkCredits(org(), 'ai_images');

    expect(result.credits).toBe(pricing.STANDARD.image_generation_count - 12);
    expect(repository.getCreditsFrom).toHaveBeenCalledWith(
      'org-1',
      expect.anything(),
      'ai_images'
    );
  });

  it('returns the remaining video credits for the tier', async () => {
    const { service } = makeService({ totalUse: 2 });

    const result = await service.checkCredits(org(), 'ai_videos');

    expect(result.credits).toBe(pricing.STANDARD.generate_videos - 2);
  });

  it('resets on the first monthly anniversary of the subscription after now', async () => {
    const { service } = makeService();

    const { resetsAt } = await service.checkCredits(org(), 'ai_images');

    const resets = dayjs(resetsAt);
    // Strictly after now...
    expect(resets.isAfter(dayjs())).toBe(true);
    // ...and the *first* such anniversary, not a later one.
    expect(resets.subtract(1, 'month').isAfter(dayjs())).toBe(false);
    // ...and an exact monthly anniversary of createdAt, not an approximation.
    const months = resets.diff(createdAt, 'month');
    expect(dayjs(createdAt).add(months, 'month').toISOString()).toBe(resetsAt);
  });

  it('resets exactly one month after the window it counts usage from', async () => {
    const { service, repository } = makeService();

    const { resetsAt } = await service.checkCredits(org(), 'ai_images');

    // The two must come from the same walk — a separately derived date could
    // disagree with the usage window that produced the refusal.
    const [, checkFromMonth] = repository.getCreditsFrom.mock.calls[0];
    expect(dayjs(checkFromMonth).add(1, 'month').toISOString()).toBe(resetsAt);
  });

  it('has no reset date on FREE, which has no credit window', async () => {
    const { service, repository } = makeService();

    const result = await service.checkCredits(org({ tier: 'FREE' }));

    expect(result.credits).toBe(0);
    expect(result.resetsAt).toBeUndefined();
    expect(repository.getCreditsFrom).not.toHaveBeenCalled();
  });
});

// The public API's POST /credits/reset, behind the existing super-admin check.
describe('checkCredits, a staff grant', () => {
  // A grant is a row with a negative `credits`: it lowers the net sum
  // getCreditsFrom returns, and that already adds it to what is left. The
  // grants report reads the same rows through getGrantedCreditsFrom, so
  // adding that figure to the quota as well would count the grant twice.
  const rows = (...credits: number[]) => ({
    net: credits.reduce((sum, n) => sum + n, 0),
    granted: -credits.filter((n) => n < 0).reduce((sum, n) => sum + n, 0),
  });

  const withRows = (...credits: number[]) => {
    const { net, granted } = rows(...credits);
    const made = makeService({ totalUse: net });
    Object.assign(made.repository, {
      getGrantedCreditsFrom: jest.fn().mockResolvedValue(granted),
    });
    return made;
  };

  it('leaves the organization with exactly the granted credits more', async () => {
    const grant = 30;
    const without = await withRows(12).service.checkCredits(org(), 'ai_images');
    const { service, repository } = withRows(12, -grant);

    const result = await service.checkCredits(org(), 'ai_images');

    expect(result.credits).toBe(without.credits + grant);
    expect(result.credits).toBe(
      pricing.STANDARD.image_generation_count - 12 + grant
    );
    expect(result.resetsAt).toBe(without.resetsAt);
    expect(repository.getGrantedCreditsFrom).not.toHaveBeenCalled();
  });

  it('shows the grant in the grants report as the same number', async () => {
    const grant = 30;
    const { service, repository } = withRows(12, -grant);
    repository.getSubscription.mockResolvedValue({
      createdAt,
    });

    const report = await service.getGrantedCredits('org-1');

    expect(report.ai_images).toBe(grant);
  });
});

describe('resetCredits', () => {
  it('answers null for an organization without a subscription, and deletes nothing', async () => {
    const { service, repository } = makeService();

    await expect(
      service.resetCredits('org-1', 'ai_images')
    ).resolves.toBeNull();
    expect(repository.deleteCreditsFrom).not.toHaveBeenCalled();
  });

  it("deletes the type's credits used since the current period started, and says how many", async () => {
    const { service, repository } = makeService({
      subscription: { createdAt },
      deleted: 3,
    });

    await expect(service.resetCredits('org-1', 'ai_videos')).resolves.toEqual({
      deleted: 3,
    });
    expect(repository.deleteCreditsFrom).toHaveBeenCalledWith(
      'org-1',
      expect.anything(),
      'ai_videos'
    );
  });

  // A reset must free exactly what checkCredits counts, or a user is refused
  // right after the reset (or credited for an older period).
  it('counts from the same window checkCredits counts usage over', async () => {
    const { service, repository } = makeService({
      subscription: { createdAt },
    });

    await service.resetCredits('org-1', 'ai_images');
    await service.checkCredits(org(), 'ai_images');

    const [, resetFrom] = repository.deleteCreditsFrom.mock.calls[0];
    const [, countedFrom] = repository.getCreditsFrom.mock.calls[0];
    expect(dayjs(resetFrom).toISOString()).toBe(
      dayjs(countedFrom).toISOString()
    );
  });
});

// Channels the old plan's limit disabled come back after an upgrade,
// but only when the new plan holds every channel and its limit grew, so a
// channel the user disabled on purpose stays disabled on a renewal.
const makeModifyService = (over: {
  current?: { subscriptionTier: string; totalChannels: number } | null;
  channels: { disabled: boolean }[];
  enable?: jest.Mock;
  organization?: { id: string } | null;
}) => {
  const repository = {
    getOrganizationByCustomerId: jest
      .fn()
      .mockResolvedValue(
        over.organization === undefined ? { id: 'org-1' } : over.organization
      ),
    getSubscriptionByCustomerId: jest
      .fn()
      .mockResolvedValue(over.current ?? null),
    getSubscriptionByOrgId: jest.fn().mockResolvedValue(over.current ?? null),
    deleteSubscriptionByCustomerId: jest.fn().mockResolvedValue({ count: 0 }),
    createOrUpdateSubscription: jest.fn().mockResolvedValue(undefined),
    updateCustomerId: jest.fn(),
  };
  const integrations = {
    getIntegrationsList: jest.fn().mockResolvedValue(over.channels),
    disableIntegrations: jest.fn().mockResolvedValue(undefined),
    enableAllIntegrations:
      over.enable ?? jest.fn().mockResolvedValue({ count: 1 }),
    changeActiveCron: jest.fn().mockResolvedValue(undefined),
  };
  const organizations = {
    disableOrEnableNonSuperAdminUsers: jest.fn().mockResolvedValue(undefined),
  };
  const service = new SubscriptionService(
    repository as unknown as ConstructorParameters<
      typeof SubscriptionService
    >[0],
    integrations as unknown as ConstructorParameters<
      typeof SubscriptionService
    >[1],
    organizations as unknown as ConstructorParameters<
      typeof SubscriptionService
    >[2]
  );
  return { service, repository, integrations, organizations };
};

const channels = (enabled: number, disabled: number) => [
  ...Array.from({ length: enabled }, () => ({ disabled: false })),
  ...Array.from({ length: disabled }, () => ({ disabled: true })),
];

describe('modifySubscription channel limits', () => {
  it('enables every channel again when the new plan holds them all and its limit grew', async () => {
    const { service, integrations } = makeModifyService({
      current: { subscriptionTier: 'STANDARD', totalChannels: 10 },
      channels: channels(9, 3),
    });

    await expect(service.modifySubscription('cus_1', 25, 'TEAM')).resolves.toBe(
      true
    );

    expect(integrations.enableAllIntegrations).toHaveBeenCalledTimes(1);
    expect(integrations.enableAllIntegrations).toHaveBeenCalledWith('org-1');
    expect(integrations.disableIntegrations).not.toHaveBeenCalled();
  });

  it('enables nothing when the limit did not grow', async () => {
    const { service, integrations } = makeModifyService({
      current: { subscriptionTier: 'STANDARD', totalChannels: 10 },
      channels: channels(6, 2),
    });

    await service.modifySubscription('cus_1', 10, 'STANDARD');

    expect(integrations.enableAllIntegrations).not.toHaveBeenCalled();
  });

  it('enables nothing when the new plan cannot hold every channel', async () => {
    const { service, integrations } = makeModifyService({
      current: null,
      channels: channels(2, 30),
    });

    await service.modifySubscription('cus_1', 25, 'TEAM');

    expect(integrations.enableAllIntegrations).not.toHaveBeenCalled();
  });

  it('enables nothing on the free plan', async () => {
    const { service, integrations } = makeModifyService({
      current: { subscriptionTier: 'STANDARD', totalChannels: 10 },
      channels: channels(0, 1),
    });

    await service.modifySubscription('cus_1', 1, 'FREE');

    expect(integrations.enableAllIntegrations).not.toHaveBeenCalled();
  });

  it('logs a failed re-enable and still completes the plan change', async () => {
    const error = jest
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const { service } = makeModifyService({
      current: { subscriptionTier: 'STANDARD', totalChannels: 10 },
      channels: channels(9, 3),
      enable: jest.fn().mockRejectedValue(new Error('db down')),
    });

    await expect(service.modifySubscription('cus_1', 25, 'TEAM')).resolves.toBe(
      true
    );
    expect(error).toHaveBeenCalledWith(
      'Error enabling channels after subscription change:',
      expect.any(Error)
    );
    error.mockRestore();
  });
});

// Account deletion removes the subscription row first, so the cancellation
// Stripe sends afterwards finds none. The webhook must still answer.
describe('a cancellation that follows an account deletion', () => {
  it('changes nothing once the organization is gone', async () => {
    const { service, integrations, organizations } = makeModifyService({
      current: null,
      channels: [],
      organization: null,
    });

    await expect(
      service.deleteSubscription('cus_1', 'stripe')
    ).resolves.toEqual({ count: 0 });
    expect(integrations.getIntegrationsList).not.toHaveBeenCalled();
    expect(integrations.disableIntegrations).not.toHaveBeenCalled();
    expect(integrations.changeActiveCron).not.toHaveBeenCalled();
    expect(
      organizations.disableOrEnableNonSuperAdminUsers
    ).not.toHaveBeenCalled();
  });

  // The organization lookup does not filter out soft-deleted rows, so a
  // deleted organization is still found.
  it('answers when the organization is soft-deleted and has no subscription row', async () => {
    const { service } = makeModifyService({ current: null, channels: [] });

    await expect(
      service.deleteSubscription('cus_1', 'stripe')
    ).resolves.toEqual({ count: 0 });
  });
});

// A comp has no Stripe subscription. It used to write the comped user's id
// into paymentId so the customer-keyed path could find the org, and every
// later Stripe call for that org then failed with "No such customer".
describe('comping a plan', () => {
  it("stores the plan by organization and leaves the org's Stripe customer alone", async () => {
    const { service, repository } = makeModifyService({
      current: null,
      channels: [],
    });

    await service.addSubscription('org-1', 'TEAM', 'stripe');

    expect(repository.createOrUpdateSubscription).toHaveBeenCalledWith(
      'stripe',
      false,
      expect.any(String),
      '',
      pricing.TEAM.channel,
      'TEAM',
      'MONTHLY',
      null,
      undefined,
      { id: 'org-1' }
    );
    expect(repository.updateCustomerId).not.toHaveBeenCalled();
  });
});

// The check and the charge are one step (reserveCredit, see
// subscription.repository.spec.ts), so work that has no credit left never starts.
// The race of two requests at the same moment is not proven here or there: it
// needs a database, and these cases use a double.
describe('useCredit', () => {
  const makeCredits = (
    reserved: { id: string } | null = { id: 'credit-1' }
  ) => {
    const made = makeService();
    Object.assign(made.repository, {
      reserveCredit: jest.fn().mockResolvedValue(reserved),
      refundCredits: jest.fn().mockResolvedValue({ count: 1 }),
    });
    return made as typeof made & {
      repository: typeof made.repository & {
        reserveCredit: jest.Mock;
        refundCredits: jest.Mock;
      };
    };
  };

  it('reserves one credit against the plan limit and the window start, then runs the work with its id', async () => {
    const { service, repository } = makeCredits();
    const work = jest.fn().mockResolvedValue('done');

    const result = await service.useCredit(org(), 'ai_images', work, true);

    expect(result).toBe('done');
    expect(repository.reserveCredit).toHaveBeenCalledWith(
      'org-1',
      'ai_images',
      {
        from: service.currentPeriodStart(createdAt),
        max: pricing.STANDARD.image_generation_count,
      }
    );
    expect(work).toHaveBeenCalledWith('credit-1');
  });

  it.each([
    ['ai_images', Sections.IMAGES_PER_MONTH],
    ['ai_videos', Sections.VIDEOS_PER_MONTH],
  ])(
    'refuses %s with the reset date when no credit is left, and the work never starts',
    async (type, section) => {
      const { service } = makeCredits(null);
      const work = jest.fn();

      const error = await service
        .useCredit(org(), type, work, true)
        .catch((e) => e);

      expect(error.getStatus()).toBe(402);
      expect(error.getResponse()).toEqual({
        action: 'create',
        section,
        resetsAt: service
          .currentPeriodStart(createdAt)
          .add(1, 'month')
          .toISOString(),
      });
      expect(work).not.toHaveBeenCalled();
    }
  );

  it('refuses the free plan without a date, and reserves nothing', async () => {
    const { service, repository } = makeCredits();
    const work = jest.fn();

    const error = await service
      .useCredit(org({ tier: 'FREE' }), 'ai_images', work, true)
      .catch((e) => e);

    expect(error.getResponse()).toEqual({
      action: 'create',
      section: Sections.IMAGES_PER_MONTH,
      resetsAt: undefined,
    });
    expect(repository.reserveCredit).not.toHaveBeenCalled();
    expect(work).not.toHaveBeenCalled();
  });

  it('gives the credit back when the work fails, and passes the failure on', async () => {
    const { service, repository } = makeCredits();
    const failure = new Error('the model is down');

    await expect(
      service.useCredit(
        org(),
        'ai_images',
        async () => {
          throw failure;
        },
        true
      )
    ).rejects.toBe(failure);

    expect(repository.refundCredits).toHaveBeenCalledWith('org-1', 'credit-1');
  });

  it('keeps the credit when the work succeeds', async () => {
    const { service, repository } = makeCredits();

    await service.useCredit(org(), 'ai_images', async () => 'ok', true);

    expect(repository.refundCredits).not.toHaveBeenCalled();
  });

  it('records the use without any limit while Stripe is not set up', async () => {
    const { service, repository } = makeCredits();
    const work = jest.fn().mockResolvedValue('done');

    await service.useCredit(org({ tier: 'FREE' }), 'ai_images', work, false);

    expect(repository.reserveCredit).toHaveBeenCalledWith(
      'org-1',
      'ai_images',
      undefined
    );
    expect(work).toHaveBeenCalledWith('credit-1');
  });
});

// What a credit paid for is in the usage table only. The picture is saved and
// the credit spent by then, so a failure here must not reach the customer.
describe('SubscriptionService, what a credit was used for', () => {
  const failing = () => {
    const made = makeService();
    const updateCreditsUsage = jest
      .fn()
      .mockRejectedValue(new Error('db down'));
    Object.assign(made.repository, { updateCreditsUsage });
    return { service: made.service, updateCreditsUsage };
  };

  afterEach(() => jest.restoreAllMocks());

  it.each([
    [
      'the media',
      (service: SubscriptionService) =>
        service.linkCreditsToMedia('org-1', ['credit-1'], 'media-1'),
      { mediaId: 'media-1' },
    ],
    [
      'the place it was made',
      (service: SubscriptionService) =>
        service.setCreditSource('org-1', 'credit-1', 'design_editor'),
      { source: 'design_editor' },
    ],
  ])('logs a failure to record %s, and goes on', async (_what, run, data) => {
    const log = jest
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const { service, updateCreditsUsage } = failing();

    await expect(run(service)).resolves.toBeUndefined();

    expect(updateCreditsUsage).toHaveBeenCalledWith(
      'org-1',
      ['credit-1'],
      data
    );
    expect(log).toHaveBeenCalledTimes(1);
  });
});
