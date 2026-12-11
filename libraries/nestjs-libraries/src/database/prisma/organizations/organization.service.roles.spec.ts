// The service's imports pull in Prisma through the repository, the
// notification service and the autopost service; none of that code runs here,
// so the modules are swapped for shells (same pattern as
// organization.service.spec).
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/organizations/organization.repository',
  () => ({ OrganizationRepository: class {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/notifications/notification.service',
  () => ({ NotificationService: class {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/autopost/autopost.service',
  () => ({ AutopostService: class {} })
);

import { OrganizationService } from './organization.service';

const org = (role: string) =>
  ({ id: 'org-1', name: 'Acme', users: [{ role }] } as any);

const makeService = (
  memberRole = 'USER',
  sendEmail = jest.fn().mockResolvedValue(undefined)
) => {
  const repository = {
    getTeam: jest.fn().mockResolvedValue({
      users: [
        { role: memberRole, user: { id: 'u-2', email: 'member@example.com' } },
      ],
    }),
    updateTeamMemberRole: jest.fn().mockResolvedValue(undefined),
  };
  const service = new OrganizationService(
    repository as any,
    {
      sendEmail,
    } as any
  );
  return { service, repository, sendEmail };
};

describe('OrganizationService.updateTeamMemberRole', () => {
  it.each(['ADMIN', 'USER'])(
    'refuses a %s who tries to change a role',
    async (role) => {
      const { service, repository } = makeService();

      await expect(
        service.updateTeamMemberRole(org(role), 'u-2', 'ADMIN')
      ).rejects.toThrow('Only the super admin can change team member roles');
      expect(repository.updateTeamMemberRole).not.toHaveBeenCalled();
    }
  );

  it('does not change the role of the owner', async () => {
    const { service, repository } = makeService('SUPERADMIN');

    await expect(
      service.updateTeamMemberRole(org('SUPERADMIN'), 'u-2', 'USER')
    ).rejects.toThrow('The super admin role cannot be changed');
    expect(repository.updateTeamMemberRole).not.toHaveBeenCalled();
  });

  it('lets the owner change a member role and mails the member', async () => {
    const { service, repository, sendEmail } = makeService('USER');

    await expect(
      service.updateTeamMemberRole(org('SUPERADMIN'), 'u-2', 'ADMIN')
    ).resolves.toEqual({ role: 'ADMIN' });
    expect(repository.updateTeamMemberRole).toHaveBeenCalledWith(
      'org-1',
      'u-2',
      'ADMIN'
    );
    expect(sendEmail).toHaveBeenCalledWith(
      'member@example.com',
      'Your role has been changed',
      expect.stringContaining('Admin')
    );
  });

  it('still reports the new role when the email fails', async () => {
    const error = jest
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const { service, repository } = makeService(
      'USER',
      jest.fn().mockRejectedValue(new Error('smtp down'))
    );

    await expect(
      service.updateTeamMemberRole(org('SUPERADMIN'), 'u-2', 'ADMIN')
    ).resolves.toEqual({ role: 'ADMIN', emailFailed: true });
    expect(repository.updateTeamMemberRole).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });
});
