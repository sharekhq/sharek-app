// AgenciesService's constructor deps drag in Prisma; none of that code runs
// here, so the modules are swapped for empty shells (same pattern as
// subscription.service.spec).
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/agencies/agencies.repository',
  () => ({ AgenciesRepository: class {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service',
  () => ({ NotificationService: class {} })
);

import { AgenciesService } from './agencies.service';

describe('createAgency', () => {
  it('tells the internal address, with the user as Reply-To', async () => {
    const repository = {
      createAgency: jest.fn().mockResolvedValue({ id: 'agency-1' }),
    };
    const notifications = {
      sendEmail: jest.fn(),
      sendInternalEmail: jest.fn().mockResolvedValue(undefined),
    };
    const service = new AgenciesService(
      repository as any,
      notifications as any
    );

    await service.createAgency(
      { email: 'owner@example.com' } as any,
      {
        website: 'https://agency.example.com',
        logo: { path: 'https://cdn.example.com/logo.png' },
        niches: ['fashion'],
      } as any
    );

    expect(notifications.sendEmail).not.toHaveBeenCalled();
    expect(notifications.sendInternalEmail).toHaveBeenCalledTimes(1);
    const [subject, , replyTo] = notifications.sendInternalEmail.mock.calls[0];
    expect(subject).toBe('New agency created');
    expect(replyTo).toBe('owner@example.com');
  });
});
