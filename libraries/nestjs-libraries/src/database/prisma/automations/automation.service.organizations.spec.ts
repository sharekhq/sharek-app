// The service's imports pull in Prisma, Temporal, Redis and the providers;
// none of that code runs here, so the modules are swapped for shells (same
// pattern as integration.service.pages.spec).
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/automations/automation.repository',
  () => ({
    AutomationRepository: class {},
    storableText: (value: string) => value,
  })
);
jest.mock('@gitroom/nestjs-libraries/integrations/integration.manager', () => ({
  IntegrationManager: class {},
}));
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service',
  () => ({ IntegrationService: class {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service',
  () => ({ NotificationService: class {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service',
  () => ({ OrganizationService: class {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service',
  () => ({ SubscriptionService: class {} })
);
jest.mock('nestjs-temporal-core', () => ({ TemporalService: class {} }));
jest.mock('@gitroom/nestjs-libraries/redis/redis.service', () => ({
  ioRedis: { set: jest.fn(), del: jest.fn() },
}));

import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import { AutomationDto } from '@gitroom/nestjs-libraries/dtos/automations/automation.dto';
import { AutomationService } from './automation.service';

// A is on the list, B is not
const A = '3f1c9a52-6f0b-4c57-9d0e-1f7a2b8c4d60';
const B = 'c5e0b6f7-92d4-4a1b-8e63-d7f4a1c0b529';

const names = [
  'AUTOMATIONS_VERIFY_TOKEN',
  'AUTOMATIONS_WEBHOOKS_ONLY',
  'SHAREK_AUTOMATIONS_ORGANIZATIONS',
  'STRIPE_PUBLISHABLE_KEY',
] as const;
const previous = names.map((name) => [name, process.env[name]] as const);

beforeEach(() => {
  names.forEach((name) => delete process.env[name]);
  process.env.AUTOMATIONS_VERIFY_TOKEN = 'token';
  process.env.SHAREK_AUTOMATIONS_ORGANIZATIONS = A;
  (ioRedis.set as jest.Mock).mockReset().mockResolvedValue('OK');
  (ioRedis.del as jest.Mock).mockReset().mockResolvedValue(1);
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

const channelOf = (organizationId: string) => ({
  id: `channel-${organizationId}`,
  name: 'Page',
  organizationId,
  providerIdentifier: 'platform',
  scopes: JSON.stringify(['comments', 'messages']),
});

const automationOf = (organizationId: string) => ({
  id: `automation-${organizationId}`,
  organizationId,
  platform: 'platform',
  activated: true,
  channels: [`channel-${organizationId}`],
  data: JSON.stringify({
    trigger: { match: 'word', keywords: ['GUIDE'] },
    reply: ['Sent!'],
    dm: ['Here it is'],
  }),
});

const body = {
  name: 'Guide',
  platform: 'platform',
  trigger: { match: 'word', keywords: ['GUIDE'], exclude: [] },
  reply: ['Sent!'],
  dm: ['Here it is'],
  channels: [],
} as unknown as AutomationDto;

// connected: the organizations the Page of the webhooks is connected in, the
// oldest connection first, as the repository orders them
const makeService = (connected: string[] = []) => {
  const actions = [
    { type: 'reply', scopes: ['comments'], methodName: 'automationReply' },
    { type: 'dm', scopes: ['messages'], methodName: 'automationDm' },
  ].map((p) => ({ ...p, title: p.type, maxLength: 100 }));
  const provider = {
    identifier: 'platform',
    automationVerification: jest.fn(),
    automationEvents: (events: unknown[]) => events,
    subscribeToAutomations: jest.fn().mockResolvedValue(undefined),
    automationReply: jest.fn().mockResolvedValue({ id: 'reply-1' }),
    automationDm: jest.fn().mockResolvedValue({ id: 'message-1' }),
  };
  const repository = {
    getAutomation: jest.fn(async (orgId: string) => automationOf(orgId)),
    countAutomations: jest.fn().mockResolvedValue(0),
    createOrUpdateAutomation: jest.fn().mockResolvedValue({ id: 'saved' }),
    changeActivation: jest.fn().mockResolvedValue(true),
    getIntegrationIdsByPlatform: jest.fn().mockResolvedValue([]),
    hasActiveAutomations: jest.fn().mockResolvedValue(1),
    getIntegrationsByInternalId: jest
      .fn()
      .mockResolvedValue(connected.map(channelOf)),
    countLiveAutomations: jest.fn().mockResolvedValue(1),
    getPostByReleaseIds: jest.fn().mockResolvedValue(null),
    getChannelAutomations: jest.fn(async (integrationIds: string[]) =>
      connected
        .map(automationOf)
        .filter((p) => integrationIds.includes(p.channels[0]))
    ),
    countSenderRuns: jest.fn().mockResolvedValue(0),
    hasRecentRun: jest.fn().mockResolvedValue(0),
    createRun: jest.fn().mockResolvedValue('run-1'),
    senderIdsOfRecipient: jest.fn().mockResolvedValue([]),
    recipientIds: jest.fn().mockResolvedValue([]),
    optOut: jest.fn().mockResolvedValue(undefined),
    isOptedOut: jest.fn().mockResolvedValue(false),
    getRun: jest.fn(),
    updateRun: jest.fn().mockResolvedValue(undefined),
  };
  const signalWithStart = jest.fn();
  const inAppNotification = jest.fn().mockResolvedValue(undefined);
  const getOrgByIdWithSubscription = jest.fn().mockResolvedValue(null);
  const service = new AutomationService(
    repository as any,
    {
      getAllAutomations: () => [
        { name: 'Platform', identifier: 'platform', actions },
      ],
      getSocialIntegration: () => provider,
      isHiddenProvider: () => false,
    } as any,
    {
      getIntegrationById: jest.fn(async (orgId: string) => channelOf(orgId)),
      getGrantedScopes: ({ scopes }: { scopes: string }) => JSON.parse(scopes),
    } as any,
    { inAppNotification } as any,
    { getOrgByIdWithSubscription } as any,
    {} as any,
    {
      client: { getRawClient: () => ({ workflow: { signalWithStart } }) },
    } as any
  );
  return { service, repository, provider, signalWithStart, inAppNotification };
};

const comment = {
  type: 'comment',
  accountId: 'page-1',
  postIds: ['post-1'],
  commentId: 'comment-1',
  senderId: 'person-1',
  senderName: 'Someone',
  text: 'GUIDE please',
};

const queuedRun = (organizationId: string) => ({
  id: 'run-1',
  status: 'QUEUED',
  organizationId,
  integrationId: `channel-${organizationId}`,
  platform: 'platform',
  accountId: 'page-1',
  senderId: 'person-1',
  eventId: 'comment-1',
  releaseId: 'post-1',
  automation: automationOf(organizationId),
});

// Meta reviews the permissions automations need: until then only the
// organizations on the list have them, and the others must not notice.
describe('AutomationService with a list of organizations', () => {
  it('has platforms for an organization on the list only', () => {
    const { service } = makeService();

    expect(service.getAutomationTypes(A).map((p) => p.identifier)).toEqual([
      'platform',
    ]);
    expect(service.getAutomationTypes(B)).toEqual([]);
  });

  it('allows the actions of a channel in an organization on the list only', () => {
    const { service } = makeService();

    expect(service.channelActions(A, channelOf(A))).toEqual(['reply', 'dm']);
    expect(service.channelActions(B, channelOf(B))).toEqual([]);
  });

  it('refuses to create or change an automation of an organization that is not on it', async () => {
    const { service, repository } = makeService();

    await expect(service.createOrUpdateAutomation(A, body)).resolves.toEqual({
      id: 'saved',
    });
    repository.createOrUpdateAutomation.mockClear();

    await expect(
      service.createOrUpdateAutomation(B, body)
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      service.createOrUpdateAutomation(B, body, `automation-${B}`)
    ).rejects.toMatchObject({ status: 403 });
    expect(repository.createOrUpdateAutomation).not.toHaveBeenCalled();
  });

  it('refuses to turn an automation on, and still turns it off', async () => {
    const { service, repository } = makeService();
    const id = `automation-${B}`;

    await expect(service.changeActivation(B, id, true)).rejects.toMatchObject({
      status: 403,
    });
    expect(repository.changeActivation).not.toHaveBeenCalled();

    await expect(service.changeActivation(B, id, false)).resolves.toEqual({
      id,
    });
    expect(repository.changeActivation).toHaveBeenCalledWith(B, id, false);
  });

  it('attaches an automation to a post of an organization on the list only', async () => {
    const { service } = makeService();

    await expect(
      service.canAttach(A, `automation-${A}`, 'platform')
    ).resolves.toBe(true);
    await expect(
      service.canAttach(B, `automation-${B}`, 'platform')
    ).resolves.toBe(false);
  });

  it('subscribes the channels of an organization on the list only', async () => {
    const { service, provider } = makeService();

    await expect(
      service.subscribeIntegration(B, `channel-${B}`)
    ).resolves.toBe(false);
    expect(provider.subscribeToAutomations).not.toHaveBeenCalled();

    await expect(
      service.subscribeIntegration(A, `channel-${A}`)
    ).resolves.toBe(true);
    expect(provider.subscribeToAutomations).toHaveBeenCalledTimes(1);
  });

  it('does nothing with a comment on a Page only another organization has', async () => {
    const { service, repository, signalWithStart, inAppNotification } =
      makeService([B]);

    await service.processWebhook('platform', [comment]);

    expect(repository.createRun).not.toHaveBeenCalled();
    expect(repository.countLiveAutomations).not.toHaveBeenCalled();
    expect(repository.countSenderRuns).not.toHaveBeenCalled();
    expect(signalWithStart).not.toHaveBeenCalled();
    expect(inAppNotification).not.toHaveBeenCalled();
    expect(ioRedis.set).not.toHaveBeenCalled();
  });

  it('answers a comment from the organization on the list when an older connection of the Page is not on it', async () => {
    const { service, repository, signalWithStart } = makeService([B, A]);

    await service.processWebhook('platform', [comment]);

    expect(repository.createRun).toHaveBeenCalledTimes(1);
    expect(repository.createRun).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: A,
        automationId: `automation-${A}`,
        integrationId: `channel-${A}`,
      })
    );
    expect(signalWithStart).toHaveBeenCalledTimes(1);
  });

  it('keeps a STOP whatever the organization', async () => {
    const { service, repository } = makeService([B]);

    await service.processWebhook('platform', [
      {
        type: 'message',
        accountId: 'page-1',
        senderId: 'person-1',
        text: 'Stop',
      },
    ]);

    expect(repository.optOut).toHaveBeenCalledWith(
      'platform',
      'page-1',
      'person-1'
    );
  });

  it('skips a waiting run of an organization that is not on the list, and sends one of an organization that is', async () => {
    const { service, repository, provider } = makeService();

    repository.getRun.mockResolvedValue(queuedRun(B));
    await service.runAutomation('run-1');

    expect(repository.updateRun.mock.calls).toEqual([
      ['run-1', { status: 'SKIPPED', reason: 'Automations are turned off' }],
    ]);
    expect(provider.automationReply).not.toHaveBeenCalled();
    expect(provider.automationDm).not.toHaveBeenCalled();

    repository.getRun.mockResolvedValue(queuedRun(A));
    await service.runAutomation('run-1');

    expect(provider.automationReply).toHaveBeenCalledTimes(1);
    expect(provider.automationDm).toHaveBeenCalledTimes(1);
    expect(repository.updateRun).toHaveBeenLastCalledWith('run-1', {
      status: 'SENT',
      reason: null,
    });
  });

  // being on the list doesn't replace a paid plan
  it('keeps the refusal of a plan without automation runs', async () => {
    process.env.STRIPE_PUBLISHABLE_KEY = 'pk_test';
    const { service, repository } = makeService();

    await expect(
      service.createOrUpdateAutomation(A, body)
    ).rejects.toMatchObject({ status: 402 });
    await expect(
      service.changeActivation(A, `automation-${A}`, true)
    ).rejects.toMatchObject({ status: 402 });
    expect(repository.createOrUpdateAutomation).not.toHaveBeenCalled();
    expect(repository.changeActivation).not.toHaveBeenCalled();
  });
});

// Once both Meta apps are approved the list is cleared: one settings change
// opens automations to every organization.
describe('AutomationService without a list of organizations', () => {
  beforeEach(() => {
    process.env.SHAREK_AUTOMATIONS_ORGANIZATIONS = '';
  });

  it.each([A, B])('has automations for organization %s', async (orgId) => {
    const { service, repository } = makeService([orgId]);
    const id = `automation-${orgId}`;

    expect(service.getAutomationTypes(orgId)).toHaveLength(1);
    expect(service.channelActions(orgId, channelOf(orgId))).toEqual([
      'reply',
      'dm',
    ]);
    await expect(
      service.createOrUpdateAutomation(orgId, body)
    ).resolves.toEqual({ id: 'saved' });
    await expect(service.changeActivation(orgId, id, true)).resolves.toEqual({
      id,
    });
    await expect(service.canAttach(orgId, id, 'platform')).resolves.toBe(true);
    await expect(
      service.subscribeIntegration(orgId, `channel-${orgId}`)
    ).resolves.toBe(true);

    await service.processWebhook('platform', [comment]);
    expect(repository.createRun).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: orgId })
    );
  });
});

describe('AutomationService when an organization is taken off the list', () => {
  it('changes nothing it saved, and gives it back as it was', async () => {
    const { service, repository } = makeService([A]);
    const before = service.getAutomationTypes(A);

    process.env.SHAREK_AUTOMATIONS_ORGANIZATIONS = B;
    expect(service.getAutomationTypes(A)).toEqual([]);
    await service.processWebhook('platform', [comment]);
    await service.subscribeIntegration(A, `channel-${A}`);

    expect(repository.createOrUpdateAutomation).not.toHaveBeenCalled();
    expect(repository.changeActivation).not.toHaveBeenCalled();
    expect(repository.createRun).not.toHaveBeenCalled();
    expect(repository.updateRun).not.toHaveBeenCalled();

    process.env.SHAREK_AUTOMATIONS_ORGANIZATIONS = A;
    expect(service.getAutomationTypes(A)).toEqual(before);
    await service.processWebhook('platform', [comment]);
    expect(repository.createRun).toHaveBeenCalledTimes(1);
  });
});
