// The controller's imports pull in Prisma, the social providers, Redis and
// Temporal (through IntegrationService), the Facebook SDK and PostHog; none of
// that code runs here, so those modules are swapped for shells (same pattern as
// support.controller.spec).
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service',
  () => ({ SubscriptionService: class {} })
);
jest.mock('@gitroom/nestjs-libraries/services/payment/payment.service', () => ({
  PaymentService: class {},
}));
jest.mock('@gitroom/backend/services/auth/auth.service', () => ({
  AuthService: class {},
}));
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service',
  () => ({ OrganizationService: class {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/users/users.service',
  () => ({ UsersService: class {} })
);
jest.mock('@gitroom/nestjs-libraries/track/track.service', () => ({
  TrackService: class {},
}));

import { verify } from 'jsonwebtoken';
import { UsersController } from './users.controller';

const makeController = (getOrgsByUserId: jest.Mock) =>
  new UsersController(
    {} as unknown as ConstructorParameters<typeof UsersController>[0],
    {} as unknown as ConstructorParameters<typeof UsersController>[1],
    {} as unknown as ConstructorParameters<typeof UsersController>[2],
    { getOrgsByUserId } as unknown as ConstructorParameters<
      typeof UsersController
    >[3],
    {} as unknown as ConstructorParameters<typeof UsersController>[4],
    {} as unknown as ConstructorParameters<typeof UsersController>[5]
  );

const makeSelfController = (canSeeApiKey: jest.Mock) =>
  new UsersController(
    {} as unknown as ConstructorParameters<typeof UsersController>[0],
    {} as unknown as ConstructorParameters<typeof UsersController>[1],
    {} as unknown as ConstructorParameters<typeof UsersController>[2],
    { canSeeApiKey } as unknown as ConstructorParameters<
      typeof UsersController
    >[3],
    {} as unknown as ConstructorParameters<typeof UsersController>[4],
    {} as unknown as ConstructorParameters<typeof UsersController>[5]
  );

const user = { id: 'user-1' } as unknown as Parameters<
  UsersController['getOrgs']
>[0];

const subscription = {
  subscriptionTier: 'STANDARD',
  totalChannels: 5,
  isLifetime: false,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
};

// What the repository reads: the whole organization row, which carries the
// API key and the Stripe customer id, plus the caller's membership and the plan.
const organizationRow = (id: string, disabled: boolean) => ({
  id,
  name: `Organization ${id}`,
  apiKey: `api-key-${id}`,
  paymentId: `cus_${id}`,
  allowTrial: false,
  isTrailing: false,
  users: [{ disabled, role: 'USER' }],
  subscription,
});

// Every member can call this list, while /user/self shows the API key to admins
// only, so the list answers with what the organization switcher reads.
describe('UsersController.getOrgs', () => {
  it("answers with each organization's id, name, the caller's membership and the plan only", async () => {
    const controller = makeController(
      jest.fn().mockResolvedValue([organizationRow('org-1', false)])
    );

    await expect(controller.getOrgs(user)).resolves.toEqual([
      {
        id: 'org-1',
        name: 'Organization org-1',
        users: [{ disabled: false, role: 'USER' }],
        subscription,
      },
    ]);
  });

  it('leaves out organizations where the membership is disabled', async () => {
    const controller = makeController(
      jest
        .fn()
        .mockResolvedValue([
          organizationRow('org-1', false),
          organizationRow('org-2', true),
        ])
    );

    const organizations = await controller.getOrgs(user);

    expect(organizations.map((organization) => organization.id)).toEqual([
      'org-1',
    ]);
  });
});

const makeTimezoneController = (updateTimezone: jest.Mock) =>
  new UsersController(
    {} as unknown as ConstructorParameters<typeof UsersController>[0],
    {} as unknown as ConstructorParameters<typeof UsersController>[1],
    {} as unknown as ConstructorParameters<typeof UsersController>[2],
    {} as unknown as ConstructorParameters<typeof UsersController>[3],
    { updateTimezone } as unknown as ConstructorParameters<
      typeof UsersController
    >[4],
    {} as unknown as ConstructorParameters<typeof UsersController>[5]
  );

describe('UsersController.updateTimezone', () => {
  it("saves the signed-in user's zone and answers nothing", async () => {
    const updateTimezone = jest.fn().mockResolvedValue(undefined);

    await expect(
      makeTimezoneController(updateTimezone).updateTimezone(
        { id: 'user-1' } as unknown as Parameters<
          UsersController['updateTimezone']
        >[0],
        { timezoneName: 'Asia/Dubai' }
      )
    ).resolves.toBeUndefined();
    expect(updateTimezone).toHaveBeenCalledWith('user-1', {
      timezoneName: 'Asia/Dubai',
    });
  });
});

// /user/self answers every member of the organization, so the API key (which
// acts for the whole organization) goes only to a role that may see it.
describe('UsersController.getSelf', () => {
  it('leaves the API key out for a plain member', async () => {
    const canSeeApiKey = jest.fn().mockResolvedValue(false);
    const controller = makeSelfController(canSeeApiKey);

    const answer = await controller.getSelf(
      user,
      organizationRow('org-1', false) as unknown as Parameters<
        UsersController['getSelf']
      >[1],
      { cookies: {}, headers: {} } as unknown as Parameters<
        UsersController['getSelf']
      >[2]
    );

    expect(canSeeApiKey).toHaveBeenCalledWith('org-1', false, 'USER');
    expect(answer.publicApi).toBe('');
    expect(JSON.stringify(answer)).not.toContain('api-key-org-1');
  });

  // The menu and the automations page read it: they show only to people in an
  // organization that has automations.
  describe('automations', () => {
    const chosen = '3f1c9a52-6f0b-4c57-9d0e-1f7a2b8c4d60';
    const other = 'c5e0b6f7-92d4-4a1b-8e63-d7f4a1c0b529';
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

    it.each([
      ['an organization on the list', chosen, true],
      ['an organization that is not on it', other, false],
    ])('tells %s whether it has them', async (_name, id, automations) => {
      const answer = await makeSelfController(
        jest.fn().mockResolvedValue(false)
      ).getSelf(
        user,
        organizationRow(id, false) as unknown as Parameters<
          UsersController['getSelf']
        >[1],
        { cookies: {}, headers: {} } as unknown as Parameters<
          UsersController['getSelf']
        >[2]
      );

      expect(answer).toMatchObject({ orgId: id, automations });
    });
  });
});

// The support chat reads the payment account from this token, and the account
// is the organization's billing, which only its admins see.
describe('UsersController.getChatbaseToken', () => {
  beforeEach(() => {
    process.env.CHATBASE_TOKEN = 'chatbase-secret';
  });
  afterEach(() => {
    delete process.env.CHATBASE_TOKEN;
  });

  const payload = async (role: string, isSuperAdmin = false) => {
    const { token } = await makeController(jest.fn()).getChatbaseToken(
      { id: 'user-1', email: 'member@example.com', isSuperAdmin } as any,
      {
        id: 'org-1',
        name: 'Acme',
        paymentId: 'cus_1',
        users: [{ role }],
      } as any
    );
    return verify(token, 'chatbase-secret');
  };

  it.each([
    ['ADMIN', false],
    ['SUPERADMIN', false],
    ['USER', true],
  ])('carries the payment account for %s, staff %p', async (role, staff) => {
    await expect(payload(role, staff)).resolves.toMatchObject({
      user_id: 'org-1',
      stripe_accounts: [{ label: 'Acme', stripe_id: 'cus_1' }],
    });
  });

  it('leaves it out for a plain member', async () => {
    const answer = await payload('USER');

    expect(answer).toMatchObject({
      user_id: 'org-1',
      email: 'member@example.com',
    });
    expect(answer).not.toHaveProperty('stripe_accounts');
  });
});
