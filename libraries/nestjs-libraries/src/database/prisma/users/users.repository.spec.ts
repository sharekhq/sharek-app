// The repository's constructor takes Prisma's model wrappers, and the real
// module opens a database client at import; only the query shape is under
// test (same pattern as integration.repository.spec).
jest.mock('@gitroom/nestjs-libraries/database/prisma/prisma.service', () => ({
  PrismaRepository: class {},
  PrismaTransaction: class {},
}));

import { UsersRepository } from './users.repository';

const makeRepository = (user: Record<string, jest.Mock>) =>
  new UsersRepository(
    { model: { user } } as unknown as ConstructorParameters<
      typeof UsersRepository
    >[0],
    {} as unknown as ConstructorParameters<typeof UsersRepository>[1]
  );

// A User row holds the password hash, so the write reads back the id only
// and answers nothing (CLAUDE.md).
describe('UsersRepository.updateTimezone', () => {
  it("stores the user's zone, reads back the id only and answers nothing", async () => {
    const update = jest.fn().mockResolvedValue({ id: 'user-1' });

    await expect(
      makeRepository({ update }).updateTimezone('user-1', {
        timezoneName: 'Asia/Dubai',
      })
    ).resolves.toBeUndefined();
    expect(update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { timezoneName: 'Asia/Dubai' },
      select: { id: true },
    });
  });

  it.each([
    ['null', null],
    ['nothing', undefined],
    ['an empty name', ''],
  ])(
    'stores Automatic as no zone when given %s',
    async (_name, timezoneName) => {
      const update = jest.fn().mockResolvedValue({ id: 'user-1' });

      await makeRepository({ update }).updateTimezone('user-1', {
        timezoneName,
      } as { timezoneName?: string });
      expect(update.mock.calls[0][0].data).toEqual({ timezoneName: null });
    }
  );
});

// A session signed before sessionsValidAfter is refused, so the writes that
// must end older tokens (the activation link, a reset link) have to set it.
describe('UsersRepository.activateUser and updatePassword', () => {
  const written = (data: Record<string, unknown>) =>
    expect(data.sessionsValidAfter).toBeInstanceOf(Date);

  it('writes the date when an account is activated', async () => {
    const update = jest.fn().mockResolvedValue({ id: 'user-1' });

    await makeRepository({ update }).activateUser('user-1');
    written(update.mock.calls[0][0].data);
  });

  it('writes the date when a password is set', async () => {
    const update = jest.fn().mockResolvedValue({ id: 'user-1' });

    await makeRepository({ update }).updatePassword('user-1', 'new-password');
    written(update.mock.calls[0][0].data);
  });
});

// Postgres compares an insensitive equals with ILIKE, where "_" matches any
// one character: a_b@x.com must not find axb@x.com.
describe('UsersRepository.getUserByEmail', () => {
  it('finds the account of the exact address, not of a pattern', async () => {
    const findMany = jest
      .fn()
      .mockResolvedValue([{ id: 'other', email: 'axb@x.com' }]);

    await expect(
      makeRepository({ findMany }).getUserByEmail('a_b@x.com')
    ).resolves.toBeNull();
  });

  it('still finds it whatever the case of the letters', async () => {
    const findMany = jest
      .fn()
      .mockResolvedValue([{ id: 'user-1', email: 'A_B@x.com' }]);

    await expect(
      makeRepository({ findMany }).getUserByEmail('a_b@X.com')
    ).resolves.toMatchObject({ id: 'user-1' });
  });
});
