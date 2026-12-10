// The controller's imports drag Prisma and the services behind it; none of that
// code runs here, so the modules are swapped for empty shells (same pattern as
// support.controller.spec).
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service',
  () => ({ SubscriptionService: class {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service',
  () => ({ NotificationService: class {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/users/users.service',
  () => ({ UsersService: class {} })
);
jest.mock('@gitroom/nestjs-libraries/services/payment/payment.service', () => ({
  PaymentService: class {},
}));

import { INestApplication, RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import dayjs from 'dayjs';
import { BillingController } from './billing.controller';
import { SubscriptionService } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service';
import { NotificationService } from '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';
import { PaymentService } from '@gitroom/nestjs-libraries/services/payment/payment.service';
import {
  AuthorizationActions,
  Sections,
} from '@gitroom/backend/services/auth/permissions/permission.exception.class';
import { CHECK_POLICIES_KEY } from '@gitroom/backend/services/auth/permissions/permissions.ability';

// Real routing, because the query name is the contract with the return page: a
// wrong one loses the session without an error, and the page spins forever.
describe('GET /billing/check/:id', () => {
  const checkSubscription = jest.fn();
  let app: INestApplication;
  let url: string;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [BillingController],
      providers: [
        { provide: SubscriptionService, useValue: {} },
        { provide: NotificationService, useValue: {} },
        { provide: UsersService, useValue: {} },
        {
          provide: PaymentService,
          useValue: {
            getProviderForOrganization: async () => ({ checkSubscription }),
          },
        },
      ],
    }).compile();
    app = module.createNestApplication();
    app.use((req: { org: unknown }, _res: unknown, next: () => void) => {
      req.org = { id: 'org-1' };
      next();
    });
    await app.listen(0, '127.0.0.1');
    url = await app.getUrl();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    checkSubscription.mockReset().mockResolvedValue(1);
  });

  it('hands the session on the url to the provider', async () => {
    const response = await fetch(
      `${url}/billing/check/v0R882f9Rs?session=cs_live_a1b2c3`
    );

    await expect(response.json()).resolves.toEqual({ status: 1 });
    expect(checkSubscription).toHaveBeenCalledWith(
      'org-1',
      'v0R882f9Rs',
      'cs_live_a1b2c3'
    );
  });

  it('asks without a session when the url names none', async () => {
    await fetch(`${url}/billing/check/v0R882f9Rs`);

    expect(checkSubscription).toHaveBeenCalledWith(
      'org-1',
      'v0R882f9Rs',
      undefined
    );
  });
});

// Billing belongs to the organization's admins: a member who is not one never
// reads the invoices or moves the subscription. The routes are read from the
// controller's own metadata, so a route added later without the policy fails
// here instead of shipping open.
describe('BillingController, who may call each route', () => {
  const routes = Object.getOwnPropertyNames(BillingController.prototype)
    .map((name) => ({
      name,
      handler: (BillingController.prototype as any)[name],
    }))
    .filter(({ handler }) => Reflect.hasMetadata(METHOD_METADATA, handler))
    .map(({ handler }) => ({
      key: `${
        RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler)]
      } ${Reflect.getMetadata(PATH_METADATA, handler)}`,
      policies: Reflect.getMetadata(CHECK_POLICIES_KEY, handler),
    }));

  // The two with no policy: the current plan every member sees, and the sync
  // the provider return page calls. The super-admin routes check the user
  // inside the method instead.
  const withoutPolicy = [
    'GET /',
    'POST /sync',
    'GET /charges',
    'GET /granted-credits',
    'GET /credits-usage',
    'POST /grant-credits',
    'POST /refund-charges',
    'POST /cancel-subscription',
    'GET /coupon-info',
    'POST /apply-coupon',
    'POST /cancel-coupon',
    'POST /add-subscription',
  ];

  it('puts every other route behind the admin policy', () => {
    const guarded = routes.filter(({ key }) => !withoutPolicy.includes(key));

    expect(guarded).toHaveLength(14);
    expect(guarded.map(({ key }) => key)).toEqual(
      expect.arrayContaining([
        'POST /apply-discount',
        'GET /invoices',
        'GET /chatbase-refund/preview',
      ])
    );
    for (const { policies } of guarded) {
      expect(policies).toEqual([[AuthorizationActions.Create, Sections.ADMIN]]);
    }
  });

  it('names every route that has no policy, so a new one is a decision', () => {
    expect(
      routes
        .filter(({ policies }) => !policies)
        .map(({ key }) => key)
        .sort()
    ).toEqual([...withoutPolicy].sort());
  });
});

// The customer's answer goes to the team, never to the no-reply sender, and a
// failed email never fails the action it follows (sendInternalEmail catches it,
// notification.service.spec).
describe('the internal emails', () => {
  const user = { email: 'customer@example.com' } as any;
  const org = { id: 'org-1', name: 'Acme' } as any;
  const notifications = {
    sendEmail: jest.fn(),
    sendInternalEmail: jest.fn(),
  };
  const provider = {
    setToCancel: jest.fn(),
    chatbaseRefund: jest.fn(),
  };
  const controller = new BillingController(
    {} as any,
    notifications as any,
    {} as any,
    {
      getProviderForOrganization: async () => provider,
    } as any
  );
  const future = dayjs().add(10, 'day').toISOString();
  const feedbackMails = () =>
    notifications.sendInternalEmail.mock.calls.filter(([subject]) =>
      /cancel/i.test(subject)
    );

  beforeEach(() => {
    jest.clearAllMocks();
    notifications.sendEmail.mockResolvedValue(undefined);
    notifications.sendInternalEmail.mockResolvedValue(undefined);
  });

  it('sends the cancellation feedback with the customer as Reply-To', async () => {
    provider.setToCancel.mockResolvedValue({ id: 'x', cancel_at: future });

    await controller.cancel(org, user, { cancel: true, feedback: 'Too dear' });

    expect(feedbackMails()).toHaveLength(1);
    const [, html, replyTo] = feedbackMails()[0];
    expect(html).toContain('Too dear');
    expect(replyTo).toBe('customer@example.com');
  });

  it("escapes the customer's words in the feedback email", async () => {
    provider.setToCancel.mockResolvedValue({ id: 'x', cancel_at: future });

    await controller.cancel({ ...org, name: 'Acme <b>' } as typeof org, user, {
      cancel: true,
      feedback: '<a href="https://x.example">refund</a>',
    });

    const [, html] = feedbackMails()[0];
    expect(html).not.toContain('<a href');
    expect(html).not.toContain('<b>');
    expect(html).toContain('&lt;a href=');
  });

  it.each([
    [
      'a repeat of the request',
      { id: 'x', cancel_at: future, unchanged: true },
    ],
    ['a reactivation', { id: 'x' }],
  ])('sends no feedback on %s', async (_name, result) => {
    provider.setToCancel.mockResolvedValue(result);

    await controller.cancel(org, user, {
      cancel: _name === 'a reactivation' ? false : true,
      feedback: 'Too dear',
    });

    expect(feedbackMails()).toEqual([]);
  });

  it('sends no feedback when there is no end date', async () => {
    provider.setToCancel.mockResolvedValue({ id: 'x' });

    await controller.cancel(org, user, { cancel: true, feedback: 'Too dear' });

    expect(feedbackMails()).toEqual([]);
  });

  it('sends the Chatbase refund to the internal address, not the sender', async () => {
    provider.chatbaseRefund.mockResolvedValue({
      refunded: true,
      amount: 10,
      currency: 'usd',
    });

    await controller.chatbaseRefund(user, org);

    expect(notifications.sendEmail).not.toHaveBeenCalled();
    expect(notifications.sendInternalEmail).toHaveBeenCalledWith(
      'Refund issued from Chatbase',
      expect.stringContaining('Acme'),
      'customer@example.com'
    );
  });
});
