// NotificationService's constructor deps drag in Prisma and Temporal; none of
// that code runs here, so the modules are swapped for empty shells (same
// pattern as subscription.service.spec).
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/notifications/notifications.repository',
  () => ({ NotificationsRepository: class {} })
);
jest.mock('@gitroom/nestjs-libraries/services/email.service', () => ({
  EmailService: class {},
}));
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/organizations/organization.repository',
  () => ({ OrganizationRepository: class {} })
);
jest.mock('nestjs-temporal-core', () => ({ TemporalService: class {} }));

import { NotificationService } from './notification.service';

const makeService = (sendEmail = jest.fn().mockResolvedValue(undefined)) => {
  const email = { sendEmail };
  const service = new NotificationService(
    {} as any,
    email as any,
    {} as any,
    {} as any
  );
  return { service, sendEmail };
};

describe('sendInternalEmail', () => {
  const original = process.env.INTERNAL_EMAIL_ADDRESS;
  let log: jest.SpyInstance;

  beforeEach(() => {
    log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    log.mockRestore();
    if (original === undefined) {
      delete process.env.INTERNAL_EMAIL_ADDRESS;
    } else {
      process.env.INTERNAL_EMAIL_ADDRESS = original;
    }
  });

  it('sends to the internal address with the given Reply-To', async () => {
    process.env.INTERNAL_EMAIL_ADDRESS = 'support@example.com';
    const { service, sendEmail } = makeService();

    await service.sendInternalEmail(
      'Subject',
      '<b>Body</b>',
      'user@example.com'
    );

    expect(sendEmail).toHaveBeenCalledWith(
      'support@example.com',
      'Subject',
      '<b>Body</b>',
      'top',
      'user@example.com'
    );
  });

  it('sends nothing and logs one line when the address is not set', async () => {
    delete process.env.INTERNAL_EMAIL_ADDRESS;
    const { service, sendEmail } = makeService();

    await service.sendInternalEmail('Subject', 'Body', 'user@example.com');

    expect(sendEmail).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0][0]).toContain('INTERNAL_EMAIL_ADDRESS');
  });

  // A billing action has already happened by the time its email goes out.
  it('catches a send that rejects, logs it and resolves', async () => {
    process.env.INTERNAL_EMAIL_ADDRESS = 'support@example.com';
    const error = jest
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const { service } = makeService(
      jest.fn().mockRejectedValue(new Error('workflow not started'))
    );

    await expect(
      service.sendInternalEmail('Subject', 'Body')
    ).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });
});

describe('inAppNotification', () => {
  const makeNotifier = (flags: Record<string, boolean>) => {
    const sendEmail = jest.fn().mockResolvedValue(undefined);
    const notifications = {
      createNotification: jest.fn().mockResolvedValue(undefined),
    };
    const organizations = {
      getAllUsersOrgs: jest.fn().mockResolvedValue({
        users: [{ user: { email: 'a@example.com', ...flags } }],
      }),
    };
    const service = new NotificationService(
      notifications as any,
      { sendEmail } as any,
      organizations as any,
      {} as any
    );
    return { service, sendEmail, notifications };
  };

  it('keeps the in-app notice and sends no email when the status email is switched off', async () => {
    const { service, sendEmail, notifications } = makeNotifier({
      sendSuccessEmails: false,
    });

    await service.inAppNotification(
      'org',
      'Subject',
      'Message',
      true,
      false,
      'success'
    );

    expect(notifications.createNotification).toHaveBeenCalledWith(
      'org',
      'Message'
    );
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('sends the email when the status email is switched on', async () => {
    const { service, sendEmail } = makeNotifier({ sendSuccessEmails: true });

    await service.inAppNotification(
      'org',
      'Subject',
      'Message',
      true,
      false,
      'success'
    );

    expect(sendEmail).toHaveBeenCalledTimes(1);
  });
});
