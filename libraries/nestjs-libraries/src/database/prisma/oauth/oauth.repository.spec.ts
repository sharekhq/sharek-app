// The repository's constructor takes Prisma's model wrappers, and the real
// module opens a database client at import; only the query shape is under
// test (same pattern as organization.repository.spec).
jest.mock('@gitroom/nestjs-libraries/database/prisma/prisma.service', () => ({
  PrismaRepository: class {},
}));

import { OAuthRepository } from './oauth.repository';

// Credit checks count usage from the start of the billing period, which they
// work out from subscription.createdAt; an org loaded without it is counted
// over the last month instead. The ChatGPT and Claude connectors load the org
// with findByAccessToken.
describe('OAuthRepository.findByAccessToken', () => {
  it('loads the subscription start', async () => {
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
});
