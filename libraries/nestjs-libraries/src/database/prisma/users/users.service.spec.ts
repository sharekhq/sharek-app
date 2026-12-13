// The service's four dependencies are mocked; the real repositories open a
// database client at import (same pattern as users.repository.spec).
jest.mock('@gitroom/nestjs-libraries/database/prisma/prisma.service', () => ({
  PrismaRepository: class {},
  PrismaTransaction: class {},
}));

import { UsersService } from './users.service';
import { deletedAccountPerson } from '@gitroom/nestjs-libraries/track/track.service';

const makeTrack = () => ({
  setPerson: jest.fn(),
  setPersonImmediate: jest.fn().mockResolvedValue(true),
});

const makeService = (
  usersRepository: Record<string, jest.Mock>,
  trackService: ReturnType<typeof makeTrack> = makeTrack()
) =>
  new UsersService(
    usersRepository as never,
    {} as never,
    {} as never,
    {} as never,
    trackService as never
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

// The PostHog person follows a Settings name save and an account deletion,
// after the database write, and never holds the request
describe('UsersService PostHog person', () => {
  it('sets the name once the write resolved', async () => {
    const order: string[] = [];
    const repository = {
      changePersonal: jest.fn(async () => {
        order.push('write');
      }),
    };
    const track = makeTrack();
    track.setPerson.mockImplementation(() => {
      order.push('person');
    });

    await expect(
      makeService(repository, track).changePersonal('user-1', {
        fullname: 'Mo Kh',
      } as never)
    ).resolves.toBeUndefined();

    expect(track.setPerson).toHaveBeenCalledWith('user-1', {
      $set: { name: 'Mo Kh' },
    });
    expect(order).toEqual(['write', 'person']);
  });

  it('sets nothing when the write rejects', async () => {
    const repository = {
      changePersonal: jest.fn().mockRejectedValue(new Error('db down')),
    };
    const track = makeTrack();

    await expect(
      makeService(repository, track).changePersonal('user-1', {
        fullname: 'Mo Kh',
      } as never)
    ).rejects.toThrow('db down');
    expect(track.setPerson).not.toHaveBeenCalled();
  });

  it('is not held by a setPerson that never settles', async () => {
    const track = makeTrack();
    track.setPerson.mockReturnValue(new Promise(() => undefined));
    const repository = {
      changePersonal: jest.fn().mockResolvedValue(undefined),
      deleteAccount: jest.fn().mockResolvedValue({ id: 'user-1' }),
    };
    const organizations = {
      getOrgsByUserId: jest.fn().mockResolvedValue([]),
    };
    const service = makeService(repository, track);
    jest
      .spyOn(service, 'getOrgsToDeleteForAccount')
      .mockResolvedValue([] as never);
    (service as never as { _organizationRepository: unknown })[
      '_organizationRepository'
    ] = organizations;

    await expect(
      service.changePersonal('user-1', { fullname: 'A' } as never)
    ).resolves.toBeUndefined();
    await expect(service.deleteAccount('user-1')).resolves.toEqual({
      deletedOrgs: [],
    });
  });

  describe('deleteAccount', () => {
    const makeDeleting = (deleted: unknown) => {
      const repository = {
        deleteAccount: jest.fn().mockResolvedValue(deleted),
      };
      const track = makeTrack();
      const service = makeService(repository, track);
      jest
        .spyOn(service, 'getOrgsToDeleteForAccount')
        .mockResolvedValue([] as never);
      (service as never as { _organizationRepository: unknown })[
        '_organizationRepository'
      ] = { getOrgsByUserId: jest.fn().mockResolvedValue([]) };
      return { service, repository, track };
    };

    it('clears the person after the repository answered', async () => {
      const { service, track } = makeDeleting({ id: 'user-1' });

      await expect(service.deleteAccount('user-1')).resolves.toEqual({
        deletedOrgs: [],
      });
      expect(track.setPerson).toHaveBeenCalledWith(
        'user-1',
        deletedAccountPerson
      );
    });

    it('clears nothing when the repository did not delete', async () => {
      const { service, track } = makeDeleting(undefined);

      await service.deleteAccount('user-1');
      expect(track.setPerson).not.toHaveBeenCalled();
    });
  });
});
