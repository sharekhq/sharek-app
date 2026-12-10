// The repository's constructor takes Prisma's model wrappers, and the real
// module opens a database client at import; only the query shape is under
// test, so each wrapper is a plain object holding spies.
jest.mock('@gitroom/nestjs-libraries/database/prisma/prisma.service', () => ({
  PrismaRepository: class {},
}));

import { PostsRepository } from './posts.repository';

type Deps = ConstructorParameters<typeof PostsRepository>;

const repositoryWith = (post: Record<string, jest.Mock>) =>
  new PostsRepository(
    { model: { post } } as unknown as Deps[0],
    {} as Deps[1],
    {} as Deps[2],
    {
      model: { tags: { findMany: jest.fn().mockResolvedValue([]) } },
    } as unknown as Deps[3],
    {
      model: {
        tagsPosts: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
      },
    } as unknown as Deps[4],
    {} as Deps[5],
    {} as Deps[6]
  );

describe('PostsRepository.getPostsByBatch', () => {
  // What it returns reaches the editor of any member of the team: the Post
  // rows only, never the channel row with its tokens.
  it('reads the live posts of the batch on other live channels, without their channel row', async () => {
    const findMany = jest.fn().mockResolvedValue([]);

    await repositoryWith({ findMany }).getPostsByBatch(
      'org-1',
      'batch-1',
      'group-1'
    );

    expect(findMany).toHaveBeenCalledWith({
      where: {
        organizationId: 'org-1',
        batchId: 'batch-1',
        group: { not: 'group-1' },
        deletedAt: null,
        integration: { deletedAt: null },
      },
      orderBy: { createdAt: 'asc' },
    });
  });
});

describe('PostsRepository.createOrUpdatePost, the batch', () => {
  const body = {
    group: 'group-1',
    integration: { id: 'int-1' },
    settings: { __type: 'instagram' },
    value: [{ id: 'post-1', content: '<p>صباح الخير</p>', delay: 0, image: [] }],
  } as unknown as Parameters<PostsRepository['createOrUpdatePost']>[3];

  // First findFirst: the batch lookup; the second: the previous post of the
  // group, read after the upserts.
  const model = (existing: { batchId: string } | null) => ({
    findFirst: jest
      .fn()
      .mockResolvedValueOnce(existing)
      .mockResolvedValue({ id: 'post-1' }),
    upsert: jest
      .fn()
      .mockImplementation(({ create }) =>
        Promise.resolve({ id: 'post-1', ...create })
      ),
    updateMany: jest.fn().mockResolvedValue({ count: 0 }),
  });

  it('keeps an edited post in the batch it was saved in, looked up in its organization only', async () => {
    const post = model({ batchId: 'batch-old' });

    await repositoryWith(post).createOrUpdatePost(
      'update',
      'org-1',
      '2026-11-01T10:00:00',
      body,
      [],
      'WEB',
      undefined,
      false,
      'batch-new'
    );

    expect(post.findFirst.mock.calls[0][0]).toEqual({
      where: {
        organizationId: 'org-1',
        deletedAt: null,
        batchId: { not: null },
        OR: [{ group: 'group-1' }, { id: { in: ['post-1'] } }],
      },
      select: { batchId: true },
    });
    expect(post.upsert.mock.calls[0][0].create.batchId).toBe('batch-old');
    expect(post.upsert.mock.calls[0][0].update.batchId).toBe('batch-old');
  });

  it('gives a post with no batch yet the batch of its request', async () => {
    const post = model(null);

    await repositoryWith(post).createOrUpdatePost(
      'draft',
      'org-1',
      '2026-11-01T10:00:00',
      body,
      [],
      'WEB',
      undefined,
      false,
      'batch-new'
    );

    expect(post.upsert.mock.calls[0][0].create.batchId).toBe('batch-new');
  });
});

describe('PostsRepository.updateReleaseId', () => {
  // 'missing' is the marker the public API, the CLI and the missing-post flow
  // read; connecting a post by hand only ever replaces it.
  it('connects only a post still marked missing, with the link it was given', async () => {
    const update = jest.fn().mockResolvedValue({ id: 'post-1' });

    await repositoryWith({ update }).updateReleaseId(
      'post-1',
      'org-1',
      '7123',
      'https://www.tiktok.com/@sharek.cafe/video/7123'
    );

    expect(update).toHaveBeenCalledWith({
      where: { id: 'post-1', organizationId: 'org-1', releaseId: 'missing' },
      data: {
        releaseId: '7123',
        releaseURL: 'https://www.tiktok.com/@sharek.cafe/video/7123',
      },
    });
  });

  it('keeps the stored link when the network gave none', async () => {
    const update = jest.fn().mockResolvedValue({ id: 'post-1' });

    await repositoryWith({ update }).updateReleaseId('post-1', 'org-1', '7123');

    // toStrictEqual: a releaseURL key holding undefined would fail it
    expect(update.mock.calls[0][0].data).toStrictEqual({ releaseId: '7123' });
  });
});

describe('PostsRepository.getPosts, a recurring post', () => {
  // The calendar, the public API and the AI tools' list all ask for a range. It
  // starts between two occurrences and ends exactly on one.
  it('lists each occurrence inside the range and none before it, each keeping its first date', async () => {
    const firstDate = new Date('2026-01-05T10:00:00.000Z');
    const row = { id: 'post-1', publishDate: firstDate, intervalInDays: 7 };
    // upstream reads the range and the repeating posts in two queries
    const findMany = jest
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([row]);

    const posts = await repositoryWith({ findMany }).getPosts('org-1', {
      startDate: '2026-01-20T00:00:00.000Z',
      endDate: '2026-02-09T10:00:00.000Z',
    } as Parameters<PostsRepository['getPosts']>[1]);

    expect(posts.map((post) => post.publishDate.toISOString())).toEqual([
      '2026-01-26T10:00:00.000Z',
      '2026-02-02T10:00:00.000Z',
      '2026-02-09T10:00:00.000Z',
    ]);
    expect(posts.map((post) => post.actualDate)).toEqual([
      firstDate,
      firstDate,
      firstDate,
    ]);
  });
});

describe('PostsRepository, a post of another organization', () => {
  // The service refuses a save when this count is above zero, so the query
  // has to look for the ids in every organization but the caller's.
  it('counts the ids that belong to other organizations only', async () => {
    const count = jest.fn().mockResolvedValue(1);

    await expect(
      repositoryWith({ count }).countPostsOfOtherOrganizations('org-1', [
        'post-1',
      ])
    ).resolves.toBe(1);

    expect(count).toHaveBeenCalledWith({
      where: { organizationId: { not: 'org-1' }, id: { in: ['post-1'] } },
    });
  });

  it('looks up the previous post and sweeps the group inside the caller organization only', async () => {
    const post = {
      findFirst: jest.fn().mockResolvedValue({ id: 'post-1' }),
      upsert: jest
        .fn()
        .mockImplementation(({ create }) =>
          Promise.resolve({ id: 'post-1', ...create })
        ),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    };
    const body = {
      group: 'group-1',
      integration: { id: 'int-1' },
      settings: { __type: 'instagram' },
      value: [{ id: 'post-1', content: '<p>x</p>', delay: 0, image: [] }],
    } as unknown as Parameters<PostsRepository['createOrUpdatePost']>[3];

    await repositoryWith(post).createOrUpdatePost(
      'update',
      'org-1',
      '2026-11-01T10:00:00',
      body,
      [],
      'WEB'
    );

    const previous = post.findFirst.mock.calls.find(
      ([args]) => args.where.parentPostId === null
    )!;
    expect(previous[0].where.organizationId).toBe('org-1');
    expect(post.updateMany).toHaveBeenCalledTimes(1);
    expect(post.updateMany.mock.calls[0][0].where).toMatchObject({
      organizationId: 'org-1',
      group: 'group-1',
    });
  });
});

describe('PostsRepository.editTag, a tag of another organization', () => {
  // A tag id alone names any organization's tag, so the update has to carry
  // the caller's organization or it renames somebody else's.
  it('updates only a tag of the caller organization', async () => {
    const update = jest.fn().mockResolvedValue({ id: 'tag-1' });
    const repository = new PostsRepository(
      {} as Deps[0],
      {} as Deps[1],
      {} as Deps[2],
      { model: { tags: { update } } } as unknown as Deps[3],
      {} as Deps[4],
      {} as Deps[5],
      {} as Deps[6]
    );

    await repository.editTag('tag-1', 'org-1', {
      name: 'Sale',
      color: '#123456',
    });

    expect(update).toHaveBeenCalledWith({
      where: { id: 'tag-1', orgId: 'org-1' },
      data: { name: 'Sale', color: '#123456' },
    });
  });
});

describe('PostsRepository.searchPosts', () => {
  // The first findMany reads the matching rows, the second the roots of the
  // posts found.
  const search = async (
    rows: { group: string; integrationId: string; content: string }[],
    query: Record<string, unknown> = { keywords: 'sale' }
  ) => {
    const findMany = jest
      .fn()
      .mockResolvedValueOnce(rows)
      .mockImplementation(({ where }) =>
        Promise.resolve(
          where.OR.map((key: { group: string; integrationId: string }) => ({
            id: `root-${key.group}`,
            ...key,
          }))
        )
      );
    const answer = await repositoryWith({ findMany }).searchPosts(
      'org-1',
      query as Parameters<PostsRepository['searchPosts']>[1]
    );
    return { answer, findMany };
  };

  const row = (n: number, content = '<p>sale</p>') => ({
    group: `g${n}`,
    integrationId: 'int-1',
    content,
  });

  it('reads the live posts of the organization on its live channels only', async () => {
    const { findMany } = await search([row(1)]);

    const where = findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({
      organizationId: 'org-1',
      deletedAt: null,
      integration: { deletedAt: null, organizationId: 'org-1' },
    });
    expect(findMany.mock.calls[1][0].where).toMatchObject({
      organizationId: 'org-1',
      deletedAt: null,
      parentPostId: null,
    });
  });

  it('finds nothing for a word that is only in the formatting', async () => {
    const { answer, findMany } = await search([
      row(1, '<p class="sale">hello</p>'),
    ]);

    expect(answer.posts).toEqual([]);
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it('returns a post once when its reply matches too', async () => {
    const { answer, findMany } = await search([
      row(1),
      { ...row(1), content: '<p>the sale again</p>' },
    ]);

    expect(answer.posts).toHaveLength(1);
    expect(findMany.mock.calls[1][0].where.OR).toEqual([
      { group: 'g1', integrationId: 'int-1' },
    ]);
  });

  it('answers 20 posts, and where the next page starts', async () => {
    const rows = Array.from({ length: 21 }, (_, i) => row(i));

    const { answer, findMany } = await search(rows, {
      keywords: 'sale',
      cursor: 5,
    });

    expect(findMany.mock.calls[0][0].skip).toBe(5);
    expect(answer.posts).toHaveLength(20);
    expect(answer.hasMore).toBe(true);
    expect(answer.cursor).toBe(25);
  });

  it('says there is no more when the rows run out', async () => {
    const { answer } = await search([row(1), row(2)]);

    expect(answer).toMatchObject({ hasMore: false, cursor: 2 });
  });

  it('takes % and _ as typed, not as patterns', async () => {
    const { findMany } = await search([], { keywords: '50%_off' });

    expect(findMany.mock.calls[0][0].where.OR).toEqual([
      { content: { contains: '50\\%\\_off', mode: 'insensitive' } },
    ]);
  });

  it('finds & and < as typed, though the editor stores them as entities', async () => {
    const { answer, findMany } = await search(
      [row(1, '<p>a &amp; b &lt; c</p>')],
      { keywords: 'a & b < c' }
    );

    expect(findMany.mock.calls[0][0].where.OR).toEqual([
      { content: { contains: 'a & b < c', mode: 'insensitive' } },
      { content: { contains: 'a &amp; b &lt; c', mode: 'insensitive' } },
    ]);
    expect(answer.posts).toHaveLength(1);
  });
});
