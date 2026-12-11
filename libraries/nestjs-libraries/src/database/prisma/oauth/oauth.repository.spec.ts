// The repository's constructor takes Prisma's model wrappers, and the real
// module opens a database client at import; only the query shape is under
// test (same pattern as organization.repository.spec).
jest.mock('@gitroom/nestjs-libraries/database/prisma/prisma.service', () => ({
  PrismaRepository: class {},
}));

import { OAuthRepository } from './oauth.repository';

// Credit checks count usage from subscription.createdAt; an org loaded
// without it is counted over the last month instead.
describe('OAuthRepository.findByAccessToken', () => {
  it('loads the subscription start (ChatGPT and Claude connectors)', async () => {
    const findFirst = jest.fn().mockResolvedValue(null);
    const repository = new OAuthRepository(
      {} as unknown as ConstructorParameters<typeof OAuthRepository>[0],
      {
        model: { oAuthAuthorization: { findFirst } },
      } as unknown as ConstructorParameters<typeof OAuthRepository>[1],
      {} as unknown as ConstructorParameters<typeof OAuthRepository>[2]
    );

    await repository.findByAccessToken('encrypted-token');

    expect(
      findFirst.mock.calls[0][0].include.organization.include.subscription
        .select
    ).toEqual(expect.objectContaining({ createdAt: true }));
  });

  // GHSA-2wv3-948f-v7p5: the service decides on the memberships it gets here,
  // so a disabled one must not be among them.
  it("looks only among organizations and users that exist, and loads the approving user's active memberships", async () => {
    const findFirst = jest.fn().mockResolvedValue(null);
    const repository = new OAuthRepository(
      {} as unknown as ConstructorParameters<typeof OAuthRepository>[0],
      {
        model: { oAuthAuthorization: { findFirst } },
      } as unknown as ConstructorParameters<typeof OAuthRepository>[1],
      {} as unknown as ConstructorParameters<typeof OAuthRepository>[2]
    );

    await repository.findByAccessToken('encrypted-token');

    const query = findFirst.mock.calls[0][0];
    expect(query.where).toEqual({
      accessToken: 'encrypted-token',
      revokedAt: null,
      organization: { deletedAt: null },
      user: { deletedAt: null },
    });
    expect(query.include.user.select.organizations).toEqual({
      where: { disabled: false },
      select: { organizationId: true, role: true },
    });
  });
});

// The approved apps list shows a name, a description and a picture: the
// authorization rows hold the access token, and the app its client secret.
describe('OAuthRepository.getApprovedApps', () => {
  it('selects only what the list shows, never a token or a secret', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const repository = new OAuthRepository(
      {} as unknown as ConstructorParameters<typeof OAuthRepository>[0],
      {
        model: { oAuthAuthorization: { findMany } },
      } as unknown as ConstructorParameters<typeof OAuthRepository>[1],
      {} as unknown as ConstructorParameters<typeof OAuthRepository>[2]
    );

    await repository.getApprovedApps('user-1');

    const query = findMany.mock.calls[0][0];
    expect(query.include).toBeUndefined();
    expect(query.select).toEqual({
      id: true,
      createdAt: true,
      oauthApp: {
        select: {
          name: true,
          description: true,
          picture: { select: { path: true } },
        },
      },
    });
  });
});
