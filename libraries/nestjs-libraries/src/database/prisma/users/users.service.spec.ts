// The service's four dependencies are mocked; the real repositories open a
// database client at import (same pattern as users.repository.spec).
jest.mock('@gitroom/nestjs-libraries/database/prisma/prisma.service', () => ({
  PrismaRepository: class {},
  PrismaTransaction: class {},
}));

import { UsersService } from './users.service';
import {
  accountPerson,
  deletedAccountPerson,
} from '@gitroom/nestjs-libraries/track/track.service';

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

// The backfill sends one answered request per account and counts each result.
describe('UsersService syncAnalyticsPeople', () => {
  const live = (id: string, email = `${id}@example.com`) => ({
    id,
    email,
    name: `Name ${id}`,
    createdAt: new Date('2026-01-02T03:04:05.000Z'),
    deletedAt: null,
  });
  const deleted = (id: string) => ({
    ...live(id, `deleted_0123456789abcdef0123456789abcdef_${id}`),
    deletedAt: new Date('2026-06-01T00:00:00.000Z'),
  });
  const makeSyncing = (...pages: unknown[][]) => {
    const getAnalyticsPeoplePage = jest.fn();
    pages.forEach((page) => getAnalyticsPeoplePage.mockResolvedValueOnce(page));
    const track = makeTrack();
    return {
      service: makeService({ getAnalyticsPeoplePage }, track),
      getAnalyticsPeoplePage,
      track,
    };
  };

  it('sends one person per live account, clears deleted ones, and counts', async () => {
    const rows = [live('a'), live('b', ''), deleted('c')];
    const { service, track } = makeSyncing(rows);

    await expect(service.syncAnalyticsPeople()).resolves.toEqual({
      identified: 1,
      cleared: 1,
      skipped: 1,
      failed: 0,
    });
    expect(track.setPersonImmediate).toHaveBeenCalledTimes(2);
    expect(track.setPersonImmediate).toHaveBeenCalledWith(
      'a',
      accountPerson(rows[0])
    );
    expect(track.setPersonImmediate).toHaveBeenCalledWith(
      'c',
      deletedAccountPerson
    );
    expect(JSON.stringify(track.setPersonImmediate.mock.calls)).not.toContain(
      'deleted_0123'
    );
  });

  it('starts each send only after the previous one answered', async () => {
    const { service, track } = makeSyncing([live('a'), live('b')]);
    const order: string[] = [];
    track.setPersonImmediate.mockImplementation(async (id: string) => {
      order.push(`start ${id}`);
      await new Promise((resolve) => setTimeout(resolve, 5));
      order.push(`end ${id}`);
      return true;
    });

    await service.syncAnalyticsPeople();
    expect(order).toEqual(['start a', 'end a', 'start b', 'end b']);
  });

  it('asks for the next page after the last id of a full page', async () => {
    const full = Array.from({ length: 100 }, (_, i) => live(`u${i}`));
    const { service, getAnalyticsPeoplePage } = makeSyncing(full, [
      live('x1'),
      live('x2'),
      live('x3'),
    ]);

    const counts = await service.syncAnalyticsPeople();
    expect(counts.identified).toBe(103);
    expect(getAnalyticsPeoplePage).toHaveBeenCalledTimes(2);
    expect(getAnalyticsPeoplePage).toHaveBeenNthCalledWith(1, undefined);
    expect(getAnalyticsPeoplePage).toHaveBeenNthCalledWith(2, 'u99');
  });

  it('stops after the empty page that follows an exact multiple', async () => {
    const full = Array.from({ length: 100 }, (_, i) => live(`u${i}`));
    const { service, getAnalyticsPeoplePage } = makeSyncing(full, []);

    const counts = await service.syncAnalyticsPeople();
    expect(counts.identified).toBe(100);
    expect(getAnalyticsPeoplePage).toHaveBeenCalledTimes(2);
  });

  it('counts an unanswered send as failed and carries on', async () => {
    const { service, track } = makeSyncing([
      live('a'),
      live('b'),
      deleted('c'),
      deleted('d'),
    ]);
    track.setPersonImmediate.mockImplementation(
      async (id: string) => id !== 'b' && id !== 'd'
    );

    await expect(service.syncAnalyticsPeople()).resolves.toEqual({
      identified: 1,
      cleared: 1,
      skipped: 0,
      failed: 2,
    });
    expect(track.setPersonImmediate).toHaveBeenCalledTimes(4);
  });

  it('counts everything as failed when PostHog is not configured', async () => {
    const { service, track } = makeSyncing([
      live('a'),
      live('b', ''),
      deleted('c'),
    ]);
    track.setPersonImmediate.mockResolvedValue(false);

    await expect(service.syncAnalyticsPeople()).resolves.toEqual({
      identified: 0,
      cleared: 0,
      skipped: 1,
      failed: 2,
    });
  });

  it('makes the same calls when run twice over the same rows', async () => {
    const rows = [live('a'), deleted('c')];
    const first = makeSyncing(rows);
    const second = makeSyncing(rows);

    await first.service.syncAnalyticsPeople();
    await second.service.syncAnalyticsPeople();
    expect(second.track.setPersonImmediate.mock.calls).toEqual(
      first.track.setPersonImmediate.mock.calls
    );
  });
});
