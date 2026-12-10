// The repository's constructor takes Prisma's model wrappers, and the real
// module opens a database client at import; only the order and the shape of the
// queries are under test, so the wrappers are plain objects holding spies.
jest.mock('@gitroom/nestjs-libraries/database/prisma/prisma.service', () => ({
  PrismaRepository: class {},
  PrismaTransaction: class {},
}));

import dayjs from 'dayjs';
import { SubscriptionRepository } from './subscription.repository';

// Requests at the same moment would all read the same sum and all get a credit
// (GHSA-p9hv-vqgm-29jj). The update takes the organization's row first, so the
// next request waits on it; the count and the insert follow in the same
// transaction. The race itself is not proven here: it needs a database, and
// these cases prove the order and the limit against a double.
describe('SubscriptionRepository.reserveCredit', () => {
  const from = dayjs('2026-12-01T00:00:00Z');

  const make = (used: number | null = 0) => {
    const calls: string[] = [];
    const tx = {
      organization: {
        update: jest.fn().mockImplementation(async () => {
          calls.push('lock');
          return { id: 'org-1' };
        }),
      },
      credits: {
        groupBy: jest.fn().mockImplementation(async () => {
          calls.push('count');
          return used === null ? [] : [{ _sum: { credits: used } }];
        }),
        create: jest.fn().mockImplementation(async () => {
          calls.push('insert');
          return { id: 'credit-1' };
        }),
      },
    };
    const create = jest.fn().mockResolvedValue({ id: 'credit-2' });
    const repository = new SubscriptionRepository(
      {} as any,
      {} as any,
      {} as any,
      { model: { credits: { create } } } as any,
      {} as any,
      {} as any,
      {} as any,
      { model: { $transaction: (run: any) => run(tx) } } as any
    );
    return { repository, tx, calls, create };
  };

  it('takes the organization row, then counts, then inserts', async () => {
    const { repository, calls, tx } = make(3);

    const credit = await repository.reserveCredit('org-1', 'ai_images', {
      from,
      max: 50,
    });

    expect(credit).toEqual({ id: 'credit-1' });
    expect(calls).toEqual(['lock', 'count', 'insert']);
    expect(tx.organization.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'org-1' } })
    );
  });

  it('counts the type since the window start, grants included', async () => {
    const { repository, tx } = make(0);

    await repository.reserveCredit('org-1', 'ai_videos', { from, max: 5 });

    // A grant is a negative row, so the sum must not leave rows out by sign
    expect(tx.credits.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          organizationId: 'org-1',
          type: 'ai_videos',
          createdAt: { gte: from.toDate() },
        },
      })
    );
  });

  it('inserts nothing and answers null once the limit is reached', async () => {
    const { repository, calls } = make(50);

    const credit = await repository.reserveCredit('org-1', 'ai_images', {
      from,
      max: 50,
    });

    expect(credit).toBeNull();
    expect(calls).toEqual(['lock', 'count']);
  });

  it('inserts the last credit under the limit', async () => {
    const { repository, calls } = make(49);

    const credit = await repository.reserveCredit('org-1', 'ai_images', {
      from,
      max: 50,
    });

    expect(credit).toEqual({ id: 'credit-1' });
    expect(calls).toEqual(['lock', 'count', 'insert']);
  });

  it('counts a window with no rows as zero', async () => {
    const { repository } = make(null);

    await expect(
      repository.reserveCredit('org-1', 'ai_images', { from, max: 1 })
    ).resolves.toEqual({ id: 'credit-1' });
  });

  it('inserts without a transaction when there is no limit', async () => {
    const { repository, calls, create } = make();

    const credit = await repository.reserveCredit('org-1', 'ai_images');

    expect(credit).toEqual({ id: 'credit-2' });
    expect(calls).toEqual([]);
    expect(create).toHaveBeenCalledWith({
      data: { organizationId: 'org-1', credits: 1, type: 'ai_images' },
      select: { id: true },
    });
  });
});
