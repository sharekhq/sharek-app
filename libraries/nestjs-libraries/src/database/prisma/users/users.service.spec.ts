// The service's four dependencies are mocked; the real repositories open a
// database client at import (same pattern as users.repository.spec).
jest.mock('@gitroom/nestjs-libraries/database/prisma/prisma.service', () => ({
  PrismaRepository: class {},
  PrismaTransaction: class {},
}));

import { UsersService } from './users.service';

const makeService = (usersRepository: Record<string, jest.Mock>) =>
  new UsersService(
    usersRepository as never,
    {} as never,
    {} as never,
    {} as never
  );

// The review request is switched off by an empty link, even with billing on
// (production's settings): no answer reads the database.
describe('UsersService review ask', () => {
  const stripeKey = process.env.STRIPE_PUBLISHABLE_KEY;
  const repository = {
    getReviewAsk: jest.fn(),
    claimReviewAsk: jest.fn(),
    setReviewAsk: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.STRIPE_PUBLISHABLE_KEY = 'pk_live_x';
  });

  afterAll(() => {
    if (stripeKey === undefined) {
      delete process.env.STRIPE_PUBLISHABLE_KEY;
    } else {
      process.env.STRIPE_PUBLISHABLE_KEY = stripeKey;
    }
  });

  it('shows no banner', async () => {
    await expect(
      makeService(repository).getReviewAsk('user-1')
    ).resolves.toEqual({ show: false });
    expect(repository.getReviewAsk).not.toHaveBeenCalled();
  });

  it('adds nothing to the digest email', async () => {
    await expect(
      makeService(repository).claimReviewAskEmail('user-1')
    ).resolves.toBe('');
    expect(repository.getReviewAsk).not.toHaveBeenCalled();
    expect(repository.claimReviewAsk).not.toHaveBeenCalled();
  });

  it.each(['review', 'stop'])(
    'opens nothing for the %s link',
    async (action) => {
      await expect(
        makeService(repository).reviewAskLinkOpened(action, {
          user: 'user-1',
          sig: 'x',
        })
      ).resolves.toBeNull();
      expect(repository.setReviewAsk).not.toHaveBeenCalled();
    }
  );
});
