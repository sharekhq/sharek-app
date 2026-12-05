// The repository's constructor takes Prisma's model wrappers, and the real
// module opens a database client at import; only the query shape is under
// test (same pattern as users.repository.spec).
jest.mock('@gitroom/nestjs-libraries/database/prisma/prisma.service', () => ({
  PrismaRepository: class {},
}));

import { OrganizationRepository } from './organization.repository';

// The admin search (Impersonate, Switch User, public GET /users) lists every
// match, so its order has to be stated: the newest sign-up comes first.
describe('OrganizationRepository.getImpersonateUser', () => {
  it('lists the newest sign-up first', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const repository = new OrganizationRepository(
      {} as unknown as ConstructorParameters<typeof OrganizationRepository>[0],
      {
        model: { userOrganization: { findMany } },
      } as unknown as ConstructorParameters<typeof OrganizationRepository>[1],
      {} as unknown as ConstructorParameters<typeof OrganizationRepository>[2]
    );

    await repository.getImpersonateUser('@');

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: { user: { createdAt: 'desc' } },
      })
    );
  });
});

// Credit checks count usage from the start of the billing period, which they
// work out from subscription.createdAt; an org loaded without it is counted
// over the last month instead. Impersonation loads the org with getUserOrg,
// the public API and API-key MCP with getOrgByApiKey.
describe('OrganizationRepository org lookups behind credit checks', () => {
  it('getUserOrg loads the subscription start', async () => {
    const findFirst = jest.fn().mockResolvedValue(null);
    const repository = new OrganizationRepository(
      {} as unknown as ConstructorParameters<typeof OrganizationRepository>[0],
      {
        model: { userOrganization: { findFirst } },
      } as unknown as ConstructorParameters<typeof OrganizationRepository>[1],
      {} as unknown as ConstructorParameters<typeof OrganizationRepository>[2]
    );

    await repository.getUserOrg('user-org-id');

    expect(
      findFirst.mock.calls[0][0].select.organization.include.subscription
        .select
    ).toEqual(expect.objectContaining({ createdAt: true }));
  });

  it('getOrgByApiKey loads the subscription start', async () => {
    const findFirst = jest.fn().mockResolvedValue(null);
    const repository = new OrganizationRepository(
      {
        model: { organization: { findFirst } },
      } as unknown as ConstructorParameters<typeof OrganizationRepository>[0],
      {} as unknown as ConstructorParameters<typeof OrganizationRepository>[1],
      {} as unknown as ConstructorParameters<typeof OrganizationRepository>[2]
    );

    await repository.getOrgByApiKey('api-key');

    expect(findFirst.mock.calls[0][0].include.subscription.select).toEqual(
      expect.objectContaining({ createdAt: true })
    );
  });
});
