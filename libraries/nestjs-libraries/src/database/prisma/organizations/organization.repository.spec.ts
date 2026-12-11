// The repository's constructor takes Prisma's model wrappers, and the real
// module opens a database client at import; only the query shape is under
// test (same pattern as users.repository.spec).
jest.mock('@gitroom/nestjs-libraries/database/prisma/prisma.service', () => ({
  PrismaRepository: class {},
}));

import { OrganizationRepository } from './organization.repository';

const makeRepository = (models: {
  organization?: Record<string, jest.Mock>;
  userOrganization?: Record<string, jest.Mock>;
  user?: Record<string, jest.Mock>;
  oAuthAuthorization?: Record<string, jest.Mock>;
}) =>
  new OrganizationRepository(
    {
      model: { organization: models.organization },
    } as unknown as ConstructorParameters<typeof OrganizationRepository>[0],
    {
      model: { userOrganization: models.userOrganization },
    } as unknown as ConstructorParameters<typeof OrganizationRepository>[1],
    {
      model: { user: models.user },
    } as unknown as ConstructorParameters<typeof OrganizationRepository>[2],
    {
      model: { oAuthAuthorization: models.oAuthAuthorization },
    } as unknown as ConstructorParameters<typeof OrganizationRepository>[3]
  );

// The admin search (Impersonate, Switch User, public GET /users) lists every
// match, so its order has to be stated: the newest sign-up comes first.
describe('OrganizationRepository.getImpersonateUser', () => {
  it('lists the newest sign-up first', async () => {
    const findMany = jest.fn().mockResolvedValue([]);

    await makeRepository({ userOrganization: { findMany } }).getImpersonateUser(
      '@'
    );

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: { user: { createdAt: 'desc' } },
      })
    );
  });
});

// Credit checks count usage from subscription.createdAt; an org loaded
// without it is counted over the last month instead.
describe('OrganizationRepository org lookups behind credit checks', () => {
  it('getUserOrg (impersonation) loads the subscription start', async () => {
    const findFirst = jest.fn().mockResolvedValue(null);

    await makeRepository({ userOrganization: { findFirst } }).getUserOrg(
      'user-org-id'
    );

    expect(
      findFirst.mock.calls[0][0].select.organization.include.subscription.select
    ).toEqual(expect.objectContaining({ createdAt: true }));
  });

  it('getOrgByApiKey (public API, API-key MCP) loads the subscription start', async () => {
    const findFirst = jest.fn().mockResolvedValue(null);

    await makeRepository({ organization: { findFirst } }).getOrgByApiKey(
      'api-key'
    );

    expect(findFirst.mock.calls[0][0].include.subscription.select).toEqual(
      expect.objectContaining({ createdAt: true })
    );
  });
});

// GHSA-2wv3-948f-v7p5: the apps a member approved lose their access with the
// member, and a member added again starts without the old ones.
describe("OrganizationRepository, a member's approved apps", () => {
  const revoked = {
    where: { organizationId: 'org-1', userId: 'user-1', revokedAt: null },
    data: { revokedAt: expect.any(Date) },
  };

  it('are revoked before the member is removed', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const remove = jest.fn().mockResolvedValue({});

    await makeRepository({
      userOrganization: { delete: remove },
      oAuthAuthorization: { updateMany },
    }).deleteTeamMember('org-1', 'user-1');

    expect(updateMany).toHaveBeenCalledWith(revoked);
    expect(updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      remove.mock.invocationCallOrder[0]
    );
  });

  it('are revoked before the member is added again', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const create = jest.fn().mockResolvedValue({});

    await makeRepository({
      organization: { findFirst: jest.fn().mockResolvedValue(null) },
      userOrganization: {
        findFirst: jest.fn().mockResolvedValue(null),
        create,
      },
      user: {
        findFirst: jest.fn().mockResolvedValue(null),
        update: jest.fn().mockResolvedValue({}),
      },
      oAuthAuthorization: { updateMany },
    }).addUserToOrg('user-1', 'invite-1', 'org-1', 'USER');

    expect(updateMany).toHaveBeenCalledWith(revoked);
    expect(updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      create.mock.invocationCallOrder[0]
    );
  });
});
