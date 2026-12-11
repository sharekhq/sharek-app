// PostsService's constructor deps drag in Prisma, every provider SDK and the
// Temporal client; the methods under test only touch the repository and the
// media service, so the rest are empty shells (same pattern as
// autopost.service.spec).
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/posts/posts.repository',
  () => ({ PostsRepository: class {} })
);
jest.mock('@gitroom/nestjs-libraries/integrations/integration.manager', () => ({
  IntegrationManager: class {},
}));
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service',
  () => ({ IntegrationService: class {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/media/media.service',
  () => ({ MediaService: class {} })
);
jest.mock('@gitroom/nestjs-libraries/short-linking/short.link.service', () => ({
  ShortLinkService: class {},
}));
jest.mock('@gitroom/nestjs-libraries/openai/openai.service', () => ({
  OpenaiService: class {},
}));
jest.mock(
  '@gitroom/nestjs-libraries/integrations/refresh.integration.service',
  () => ({ RefreshIntegrationService: class {} })
);
jest.mock('nestjs-temporal-core', () => ({ TemporalService: class {} }));
jest.mock('@gitroom/nestjs-libraries/upload/upload.factory', () => ({
  UploadFactory: { createStorage: () => ({}) },
}));
// Its CJS build requires jsdom, whose ESM tree Jest cannot load (see
// sanitize.post.content.spec); nothing here sanitizes content.
jest.mock('isomorphic-dompurify', () => ({
  __esModule: true,
  default: { sanitize: jest.fn(), addHook: jest.fn() },
}));

import { BadRequestException, NotFoundException } from '@nestjs/common';
import { createServer, Server } from 'http';
import { AddressInfo } from 'net';
import { PostsService } from './posts.service';
import { RefreshToken } from '@gitroom/nestjs-libraries/integrations/social.abstract';

type Deps = ConstructorParameters<typeof PostsService>;

const makeService = (
  over: {
    repository?: any;
    media?: any;
    temporal?: any;
    integrationManager?: object;
    integrationService?: object;
    refresh?: object;
  } = {}
) => {
  const repository = over.repository ?? {
    updateImages: jest.fn().mockResolvedValue(undefined),
  };
  const media = over.media ?? { getMediaById: jest.fn() };
  const service = new PostsService(
    repository as any,
    (over.integrationManager ?? {}) as Deps[1],
    (over.integrationService ?? {}) as Deps[2],
    media as any,
    {} as any,
    {} as any,
    (over.temporal ?? {}) as any,
    (over.refresh ?? {}) as Deps[7]
  );
  return { service, repository, media };
};

describe('PostsService.updateMedia', () => {
  const uploadDirectory = process.env.UPLOAD_DIRECTORY;

  beforeAll(() => {
    process.env.UPLOAD_DIRECTORY = '/uploads';
  });

  afterAll(() => {
    if (uploadDirectory === undefined) {
      delete process.env.UPLOAD_DIRECTORY;
    } else {
      process.env.UPLOAD_DIRECTORY = uploadDirectory;
    }
  });

  // A path that isn't a remote URL is read straight from the worker's disk
  // when the post publishes, and the post's image list is the user's input.
  it('leaves out a stored path that resolves outside the upload directory', async () => {
    const { service } = makeService();

    const list = await service.updateMedia('post-1', [
      { path: '/2026/10/a.png' },
      { path: '/../../etc/passwd' },
      { path: '/etc/http/../passwd' },
      { path: 'https://cdn.example.com/b.png' },
    ]);

    expect(list.map((m) => m.path)).toEqual([
      '/uploads/2026/10/a.png',
      'https://cdn.example.com/b.png',
    ]);
  });

  it('leaves it out too when the list falls back to what was stored', async () => {
    const { service } = makeService({
      media: { getMediaById: jest.fn().mockRejectedValue(new Error('db')) },
    });

    const list = await service.updateMedia('post-1', [
      { id: 'media-1', path: '/2026/10/a.png' },
      { path: '/../../etc/passwd' },
    ]);

    expect(list).toEqual([{ id: 'media-1', path: '/2026/10/a.png' }]);
  });
});

// The Integration row as Prisma returns it for `include: { integration: true }`,
// credentials included.
const integrationRow = {
  id: 'int-1',
  internalId: 'page-42',
  organizationId: 'org-1',
  name: 'Sharek Café',
  picture: 'https://media.sharek.app/int-1.png',
  providerIdentifier: 'instagram',
  type: 'social',
  profile: 'sharek.cafe',
  token: 'ACCESS-TOKEN',
  refreshToken: 'REFRESH-TOKEN',
  tokenExpiration: new Date('2026-12-01T00:00:00Z'),
  customInstanceDetails: 'INSTANCE-SECRET',
  disabled: false,
  refreshNeeded: false,
  inBetweenSteps: false,
  additionalSettings: '[]',
  postingTimes: '[{"time":120}]',
};

const postRow = (over: Record<string, unknown> = {}) => ({
  id: 'post-1',
  group: 'group-1',
  organizationId: 'org-1',
  integrationId: 'int-1',
  parentPostId: null as string | null,
  content: '<p>صباح الخير</p>',
  image: '[]',
  settings: '{"__type":"instagram"}',
  state: 'QUEUE',
  intervalInDays: null as number | null,
  tags: [] as unknown[],
  ...over,
});

// Any member of the team may open a post in the editor, so what leaves is the
// channel as the editor shows it.
const channelForEditor = {
  id: 'int-1',
  name: 'Sharek Café',
  picture: 'https://media.sharek.app/int-1.png',
  providerIdentifier: 'instagram',
  profile: 'sharek.cafe',
};

const expectNoCredentials = (result: unknown) => {
  const body = JSON.stringify(result);
  expect(body).not.toContain('ACCESS-TOKEN');
  expect(body).not.toContain('REFRESH-TOKEN');
  expect(body).not.toContain('INSTANCE-SECRET');
};

describe('PostsService.getPostsByGroup', () => {
  it('sends the post with its channel trimmed to what the editor shows', async () => {
    const { service } = makeService({
      repository: {
        getPostsByGroup: jest.fn().mockResolvedValue([
          postRow({ integration: integrationRow }),
          postRow({
            id: 'post-2',
            parentPostId: 'post-1',
            content: '<p>والتعليق</p>',
            integration: integrationRow,
          }),
        ]),
      },
    });

    const result = await service.getPostsByGroup('org-1', 'group-1');

    expect(result.posts.map((p) => p.id)).toEqual(['post-1', 'post-2']);
    expect(result.posts[0].integration).toEqual(channelForEditor);
    expect(result.posts[1]).not.toHaveProperty('integration');
    expect(result.integration).toBe('int-1');
    expect(result.integrationPicture).toBe(integrationRow.picture);
    expectNoCredentials(result);
  });
});

describe('PostsService.getPost', () => {
  it('sends the post with its channel trimmed to what the editor shows', async () => {
    const getPost = jest
      .fn()
      .mockResolvedValueOnce(
        postRow({
          integration: integrationRow,
          childrenPost: [postRow({ id: 'post-2', parentPostId: 'post-1' })],
        })
      )
      .mockResolvedValueOnce(
        postRow({ id: 'post-2', parentPostId: 'post-1', childrenPost: [] })
      );
    const { service } = makeService({ repository: { getPost } });

    const result = await service.getPost('org-1', 'post-1');

    expect(result.posts.map((p) => p.id)).toEqual(['post-1', 'post-2']);
    expect(result.posts[0].integration).toEqual(channelForEditor);
    expect(result.integration).toBe('int-1');
    expect(result.integrationPicture).toBe(integrationRow.picture);
    expectNoCredentials(result);
  });
});

describe('PostsService.deletePost', () => {
  // No workflow is running for the post; deleting stops any that is.
  const temporal = {
    client: {
      getRawClient: () => ({ workflow: { list: async function* () {} } }),
    },
  };

  it('answers with the deleted post id', async () => {
    const { service } = makeService({
      repository: {
        deletePost: jest.fn().mockResolvedValue({ id: 'post-1' }),
      },
      temporal,
    });

    expect(await service.deletePost('org-1', 'group-1')).toEqual({
      id: 'post-1',
    });
  });

  it('answers with an error when the group matches no post', async () => {
    const { service } = makeService({
      repository: { deletePost: jest.fn().mockResolvedValue(null) },
      temporal,
    });

    expect(await service.deletePost('org-1', 'group-x')).toEqual({
      error: true,
    });
  });
});

// Another channel of the same organization, as Prisma returns it with
// `include: { integration: true }`. Its secrets contain the markers above, so
// expectNoCredentials covers both channels.
const linkedIntegrationRow = {
  ...integrationRow,
  id: 'int-2',
  internalId: 'urn:li:organization:42',
  name: 'Sharek Café (LinkedIn)',
  picture: 'https://media.sharek.app/int-2.png',
  providerIdentifier: 'linkedin-page',
  profile: 'sharek-cafe',
  token: 'LINKED-ACCESS-TOKEN',
  refreshToken: 'LINKED-REFRESH-TOKEN',
  customInstanceDetails: 'LINKED-INSTANCE-SECRET',
};

// A post of the same batch on another channel, as getPostsByBatch reads it:
// the Post row only, with no channel row.
const linkedRow = (over: Record<string, unknown> = {}) =>
  postRow({
    id: 'post-3',
    group: 'group-2',
    integrationId: 'int-2',
    batchId: 'batch-1',
    settings: '{"__type":"linkedin-page"}',
    ...over,
  });

const openedInBatch = () =>
  jest
    .fn()
    .mockResolvedValue([
      postRow({ batchId: 'batch-1', integration: integrationRow }),
    ]);

describe('PostsService.getPostsByGroup, a post saved for several channels', () => {
  // The editor opens every channel of the batch and any member of the team
  // may open it, so each linked channel leaves as trimmed as the opened one,
  // whatever the repository loads with it.
  it('sends each linked channel trimmed to what the editor shows', async () => {
    const getPostsByBatch = jest.fn().mockResolvedValue([
      linkedRow({ integration: linkedIntegrationRow }),
      linkedRow({
        id: 'post-4',
        parentPostId: 'post-3',
        integration: linkedIntegrationRow,
      }),
    ]);
    const { service } = makeService({
      repository: { getPostsByGroup: openedInBatch(), getPostsByBatch },
    });

    const result = await service.getPostsByGroup('org-1', 'group-1');

    expect(getPostsByBatch).toHaveBeenCalledWith(
      'org-1',
      'batch-1',
      'group-1'
    );
    expect(result.posts[0].integration).toEqual(channelForEditor);
    expect(result.siblings).toHaveLength(1);
    const [linked] = result.siblings;
    expect(linked.group).toBe('group-2');
    expect(linked.integration).toBe('int-2');
    expect(linked.posts.map((p) => p.id)).toEqual(['post-3', 'post-4']);
    expect(linked.posts[0].integration).toEqual({
      id: 'int-2',
      name: 'Sharek Café (LinkedIn)',
      picture: 'https://media.sharek.app/int-2.png',
      providerIdentifier: 'linkedin-page',
      profile: 'sharek-cafe',
    });
    expect(linked.posts[1]).not.toHaveProperty('integration');
    expectNoCredentials(result);
  });

  // Only the channels the post was saved with come along: not the opened
  // channel again, not a channel that repeats on another interval (that is a
  // post of its own), and one post per channel.
  it('leaves out the opened channel, a channel that repeats differently and a second post of one channel', async () => {
    const getPostsByBatch = jest.fn().mockResolvedValue([
      linkedRow(),
      linkedRow({ id: 'post-5', group: 'group-3', integrationId: 'int-1' }),
      linkedRow({
        id: 'post-6',
        group: 'group-4',
        integrationId: 'int-3',
        intervalInDays: 7,
      }),
      linkedRow({ id: 'post-7', group: 'group-5' }),
    ]);
    const { service } = makeService({
      repository: { getPostsByGroup: openedInBatch(), getPostsByBatch },
    });

    const result = await service.getPostsByGroup('org-1', 'group-1');

    expect(result.siblings.map((s) => s.group)).toEqual(['group-2']);
    // read as getPostsByBatch loads it: the channel is known by its id only
    expect(result.siblings[0].integration).toBe('int-2');
    expect(result.siblings[0].posts[0]).not.toHaveProperty('integration');
    expect(result.siblings[0].integrationPicture).toBeUndefined();
  });

  it('opens a post saved before posts were linked alone, without looking for others', async () => {
    const getPostsByBatch = jest.fn();
    const { service } = makeService({
      repository: {
        getPostsByGroup: jest
          .fn()
          .mockResolvedValue([
            postRow({ batchId: null, integration: integrationRow }),
          ]),
        getPostsByBatch,
      },
    });

    const result = await service.getPostsByGroup('org-1', 'group-1');

    expect(getPostsByBatch).not.toHaveBeenCalled();
    expect(result.siblings).toEqual([]);
  });
});

describe('PostsService.createPost, one request for several channels', () => {
  type Body = Parameters<PostsService['createPost']>[1];

  const channelPost = (id: string, date: string) => ({
    integration: { id },
    value: [{ content: '<p>صباح الخير</p>', image: [] as unknown[] }],
    settings: { __type: 'instagram' },
    date,
  });

  const create = async (type: 'schedule' | 'now') => {
    const createOrUpdatePost = jest
      .fn()
      .mockResolvedValue({ posts: [{ id: 'post-1', state: 'QUEUE' }] });
    const { service } = makeService({
      repository: { createOrUpdatePost },
      integrationManager: { getSocialIntegration: () => ({}) },
    });
    jest.spyOn(service, 'startWorkflow').mockResolvedValue(undefined);

    await service.createPost(
      'org-1',
      {
        type,
        shortLink: false,
        date: '2026-11-01T10:00:00',
        tags: [],
        posts: [
          channelPost('int-1', '2026-11-02T09:00:00'),
          channelPost('int-2', '2026-11-03T18:30:00'),
        ],
      } as unknown as Body,
      'WEB'
    );

    return createOrUpdatePost.mock.calls;
  };

  afterEach(() => {
    jest.useRealTimers();
  });

  // The link is what lets the editor open every channel the post was saved
  // with; each channel still keeps the date it was given.
  it('links the channels with one batch, each at its own date', async () => {
    const calls = await create('schedule');

    expect(calls).toHaveLength(2);
    expect(calls.map((call) => call[2])).toEqual([
      '2026-11-02T09:00:00',
      '2026-11-03T18:30:00',
    ]);
    expect(typeof calls[0][8]).toBe('string');
    expect(calls[0][8]).not.toBe('');
    expect(calls[1][8]).toBe(calls[0][8]);
  });

  it('posts every channel now, whatever date each was given', async () => {
    jest.useFakeTimers({ now: new Date(2026, 9, 22, 9, 15, 30) });

    const calls = await create('now');

    expect(calls.map((call) => call[2])).toEqual([
      '2026-10-22T09:15:00',
      '2026-10-22T09:15:00',
    ]);
    expect(calls[1][8]).toBe(calls[0][8]);
  });
});

describe('PostsService.createPost, a post id of another organization', () => {
  type Body = Parameters<PostsService['createPost']>[1];

  const save = async (othersCount: number) => {
    const createOrUpdatePost = jest
      .fn()
      .mockResolvedValue({ posts: [{ id: 'post-1', state: 'QUEUE' }] });
    const countPostsOfOtherOrganizations = jest
      .fn()
      .mockResolvedValue(othersCount);
    const { service } = makeService({
      repository: { createOrUpdatePost, countPostsOfOtherOrganizations },
      integrationManager: { getSocialIntegration: () => ({}) },
    });
    jest.spyOn(service, 'startWorkflow').mockResolvedValue(undefined);

    const saved = service.createPost(
      'org-1',
      {
        type: 'update',
        shortLink: false,
        date: '2026-11-01T10:00:00',
        tags: [],
        posts: [
          {
            integration: { id: 'int-1' },
            value: [{ id: 'post-9', content: '<p>x</p>', image: [] }],
            settings: { __type: 'instagram' },
          },
        ],
      } as unknown as Body,
      'WEB'
    );

    return { saved, createOrUpdatePost, countPostsOfOtherOrganizations };
  };

  it('is refused with not found, and nothing is written', async () => {
    const { saved, createOrUpdatePost, countPostsOfOtherOrganizations } =
      await save(1);

    await expect(saved).rejects.toBeInstanceOf(NotFoundException);
    expect(countPostsOfOtherOrganizations).toHaveBeenCalledWith('org-1', [
      'post-9',
    ]);
    expect(createOrUpdatePost).not.toHaveBeenCalled();
  });

  it('still saves an id that no other organization holds', async () => {
    const { saved, createOrUpdatePost } = await save(0);

    await expect(saved).resolves.toEqual([
      { postId: 'post-1', integration: 'int-1' },
    ]);
    expect(createOrUpdatePost).toHaveBeenCalledTimes(1);
  });
});

describe('PostsService, a post for a removed channel', () => {
  const removed = { id: 'int-1', deletedAt: new Date('2026-11-01') };

  const withRemovedChannel = () => {
    const getIntegrationById = jest.fn().mockResolvedValue(removed);
    const { service } = makeService({
      integrationService: { getIntegrationById },
    });
    return service;
  };

  it('is refused when the post is mapped, as if the channel did not exist', async () => {
    await expect(
      withRemovedChannel().mapTypeToPost(
        { type: 'schedule', posts: [{ integration: { id: 'int-1' } }] } as any,
        'org-1'
      )
    ).rejects.toThrow('Integration with id int-1 not found');
  });

  it('is refused when it is validated, as if the channel did not exist', async () => {
    await expect(
      withRemovedChannel().validatePosts('org-1', [
        { integration: { id: 'int-1' }, value: [] },
      ])
    ).rejects.toThrow('Integration with id int-1 not found');
  });
});

describe('PostsService.updateReleaseId', () => {
  // A TikTok inbox draft, published by the user in the TikTok app and now
  // connected by hand from the calendar.
  const missingPost = (over: Record<string, unknown> = {}) => ({
    id: 'post-1',
    releaseId: 'missing',
    releaseURL: 'https://www.tiktok.com/messages?lang=en#v_inbox_file~v2.1',
    integration: { ...integrationRow, providerIdentifier: 'tiktok' },
    ...over,
  });

  const managerWith = (provider: Record<string, unknown>) => ({
    getSocialIntegration: jest.fn().mockReturnValue(provider),
  });

  it('stores the link the network gives for a post connected by hand', async () => {
    const releaseUrl = jest
      .fn()
      .mockResolvedValue('https://www.tiktok.com/@sharek.cafe/video/7123');
    const updateReleaseId = jest.fn().mockResolvedValue({ id: 'post-1' });
    const { service } = makeService({
      repository: {
        getPostById: jest.fn().mockResolvedValue(missingPost()),
        updateReleaseId,
      },
      integrationManager: managerWith({ releaseUrl }),
    });

    await service.updateReleaseId('org-1', 'post-1', '7123');

    expect(releaseUrl).toHaveBeenCalledWith(
      'ACCESS-TOKEN',
      '7123',
      expect.objectContaining({ id: 'int-1' })
    );
    expect(updateReleaseId).toHaveBeenCalledWith(
      'post-1',
      'org-1',
      '7123',
      'https://www.tiktok.com/@sharek.cafe/video/7123'
    );
  });

  it('still connects the post when its link cannot be fetched', async () => {
    const updateReleaseId = jest.fn().mockResolvedValue({ id: 'post-1' });
    const { service } = makeService({
      repository: {
        getPostById: jest.fn().mockResolvedValue(missingPost()),
        updateReleaseId,
      },
      integrationManager: managerWith({
        releaseUrl: jest.fn().mockRejectedValue(new Error('timeout')),
      }),
    });

    await service.updateReleaseId('org-1', 'post-1', '7123');

    expect(updateReleaseId).toHaveBeenCalledWith(
      'post-1',
      'org-1',
      '7123',
      undefined
    );
  });

  it('asks the network nothing for a post that is not missing', async () => {
    const releaseUrl = jest.fn();
    const updateReleaseId = jest.fn().mockResolvedValue({ id: 'post-1' });
    const { service } = makeService({
      repository: {
        getPostById: jest
          .fn()
          .mockResolvedValue(missingPost({ releaseId: '7000' })),
        updateReleaseId,
      },
      integrationManager: managerWith({ releaseUrl }),
    });

    await service.updateReleaseId('org-1', 'post-1', '7123');

    expect(releaseUrl).not.toHaveBeenCalled();
    expect(updateReleaseId).toHaveBeenCalledWith(
      'post-1',
      'org-1',
      '7123',
      undefined
    );
  });
});

describe('PostsService.getReleaseURL', () => {
  // A TikTok post whose stored id is still the publish id, on a channel whose
  // token has expired: only the network's answer decides whether to refresh.
  const publishedPost = () => ({
    id: 'post-1',
    releaseId: 'v_pub_7123',
    releaseURL: 'https://www.tiktok.com/@sharek.cafe',
    settings: '{}',
    integration: {
      ...integrationRow,
      providerIdentifier: 'tiktok',
      tokenExpiration: new Date('2020-01-01T00:00:00Z'),
    },
  });

  const setup = (resolveReleaseId: jest.Mock, refreshed: unknown) => {
    const refresh = jest.fn().mockResolvedValue(refreshed);
    const { service } = makeService({
      repository: {
        getPostById: jest.fn().mockResolvedValue(publishedPost()),
      },
      integrationManager: {
        getSocialIntegration: () => ({ resolveReleaseId }),
      },
      refresh: { refresh },
    });
    return { service, refresh };
  };

  it('says the post is not out yet without refreshing an expired token', async () => {
    const resolveReleaseId = jest.fn().mockResolvedValue({ pending: true });
    const { service, refresh } = setup(resolveReleaseId, false);

    expect(await service.getReleaseURL('org-1', 'post-1')).toEqual({
      releaseURL: 'https://www.tiktok.com/@sharek.cafe',
      pending: true,
      unavailable: false,
    });
    expect(refresh).not.toHaveBeenCalled();
    expect(resolveReleaseId).toHaveBeenCalledTimes(1);
  });

  it('asks for the channel to be reconnected when the refused token cannot be refreshed', async () => {
    const resolveReleaseId = jest
      .fn()
      .mockRejectedValue(new RefreshToken('tiktok', '{}', ''));
    const { service, refresh } = setup(resolveReleaseId, false);

    expect(await service.getReleaseURL('org-1', 'post-1')).toEqual({
      releaseURL: 'https://www.tiktok.com/@sharek.cafe',
      reconnect: true,
    });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(resolveReleaseId).toHaveBeenCalledTimes(1);
  });
});

// A PNG is converted to JPEG before it publishes, and its url is the user's
// input, so the download goes through the same SSRF-safe client as the
// providers' media reads.
describe('PostsService.updateMedia, a PNG converted before publishing', () => {
  const ssrfSetting = process.env.DISABLE_SSRF_PROTECTION;
  let server: Server;
  let requests = 0;
  let url = '';

  beforeAll(async () => {
    delete process.env.DISABLE_SSRF_PROTECTION;
    server = createServer((_req, res) => {
      requests++;
      res.end('not a picture');
    });
    // every address, so localhost answers whichever family it resolves to
    await new Promise<void>((done) => server.listen(0, done));
    url = `http://localhost:${(server.address() as AddressInfo).port}/a.png`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    if (ssrfSetting === undefined) {
      delete process.env.DISABLE_SSRF_PROTECTION;
    } else {
      process.env.DISABLE_SSRF_PROTECTION = ssrfSetting;
    }
  });

  it('never downloads it from a host that resolves to a private address', async () => {
    const { service } = makeService();

    await service.updateMedia('post-1', [{ path: url }], true);

    expect(requests).toBe(0);
  });
});

// A post can link to an earlier one with (post:<id>), replaced by the link the
// network gave that post when it published. The link is whatever the network
// answered, so it only goes where a tag is written.
describe('PostsService.updateTags', () => {
  const post = {
    id: 'post-2',
    content: '<p>Read the first part: (post:post-1)</p>',
    settings: JSON.stringify({ title: 'Part 2, after (post:post-1)' }),
    image: JSON.stringify([
      { id: 'media-1', path: 'https://media.example/(post:post-1).png' },
    ]),
  };

  const withLink = (releaseURL: string) =>
    makeService({
      repository: {
        getPostUrls: jest
          .fn()
          .mockResolvedValue([{ id: 'post-1', releaseURL }]),
      },
    }).service;

  it('writes the link into the content and the settings, never into the media', async () => {
    const [updated] = await withLink(
      'https://x.com/sharek/status/1,https://x.com/sharek/status/2'
    ).updateTags('org-1', [post] as any);

    expect(updated.content).toBe(
      '<p>Read the first part: https://x.com/sharek/status/1</p>'
    );
    expect(JSON.parse(updated.settings as string)).toEqual({
      title: 'Part 2, after https://x.com/sharek/status/1',
    });
    expect(updated.image).toBe(post.image);
  });

  it('keeps the settings valid JSON whatever the link holds', async () => {
    const link = 'https://example.com/p?q="x"\\y';

    const [updated] = await withLink(link).updateTags('org-1', [post] as any);

    expect(updated.content).toBe(`<p>Read the first part: ${link}</p>`);
    expect(JSON.parse(updated.settings as string)).toEqual({
      title: `Part 2, after ${link}`,
    });
  });
});

describe('PostsService.changeDate', () => {
  const FUTURE = '2999-01-01T10:00:00.000Z';
  const PAST = '2000-01-01T10:00:00.000Z';

  // Workflows are the job that publishes the post: what the date change
  // restarts is seen as a workflow being started.
  const setup = (state: string) => {
    const start = jest.fn().mockResolvedValue(undefined);
    const temporal = {
      client: {
        getRawClient: () => ({
          workflow: { list: async function* () {}, start },
        }),
      },
    };
    const repository = {
      getPostById: jest.fn().mockResolvedValue({
        id: 'post-1',
        state,
        integration: { providerIdentifier: 'x' },
      }),
      changeDate: jest.fn().mockResolvedValue({ id: 'post-1' }),
    };
    return { ...makeService({ repository, temporal }), start };
  };

  it('restarts the job of a queued post whose date is updated', async () => {
    const { service, repository, start } = setup('QUEUE');

    await service.changeDate('org-1', 'post-1', FUTURE, 'update');

    expect(repository.changeDate).toHaveBeenCalledWith(
      'org-1',
      'post-1',
      FUTURE,
      false,
      'update'
    );
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('refuses a past date for a queued post, with a 400 and nothing written', async () => {
    const { service, repository, start } = setup('QUEUE');

    const err = await service
      .changeDate('org-1', 'post-1', PAST, 'update')
      .catch((e) => e);

    expect(err).toBeInstanceOf(BadRequestException);
    expect(repository.changeDate).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
  });

  it('never starts a job for a draft, rescheduled or updated', async () => {
    const { service, start } = setup('DRAFT');

    await service.changeDate('org-1', 'post-1', FUTURE, 'schedule');
    await service.changeDate('org-1', 'post-1', FUTURE, 'update');

    expect(start).not.toHaveBeenCalled();
  });

  it('does not publish a published post again when its date is updated', async () => {
    const { service, repository, start } = setup('PUBLISHED');

    await service.changeDate('org-1', 'post-1', FUTURE, 'update');

    expect(repository.changeDate).toHaveBeenCalledWith(
      'org-1',
      'post-1',
      FUTURE,
      false,
      'update'
    );
    expect(start).not.toHaveBeenCalled();
  });
});

describe('PostsService.getChannelPostsAnalytics, the posts list', () => {
  it('carries the unit of a metric, and leaves it out of one that has none', async () => {
    const repository = {
      getPublishedPostsByIntegration: jest.fn().mockResolvedValue([
        {
          id: 'post-1',
          content: 'Hello',
          image: '[]',
          publishDate: new Date(),
        },
      ]),
    };
    const { service } = makeService({
      repository,
      integrationService: {
        getIntegrationById: jest
          .fn()
          .mockResolvedValue({ providerIdentifier: 'p' }),
      },
      integrationManager: {
        getSocialIntegration: () => ({ postAnalytics: jest.fn() }),
      },
    });
    jest.spyOn(service, 'checkPostAnalytics').mockResolvedValue([
      {
        label: 'Average Seconds Watched',
        total: '12',
        unit: 'seconds',
        data: [],
      },
      { label: 'Views', total: '40', data: [] },
    ] as any);

    const [post] = await service.getChannelPostsAnalytics('org', 'ch-1', 7);

    expect(post.analytics).toEqual([
      { label: 'Average Seconds Watched', total: '12', unit: 'seconds' },
      { label: 'Views', total: '40' },
    ]);
  });
});

// The signed-in route names the caller's organization, so a post of another one
// isn't found; the review page's own route names none.
describe('PostsService.createPublicComment, the organization of the post', () => {
  const comment = (orgId?: string) => {
    const repository = {
      getPost: jest.fn(
        async (_id: string, _integration: boolean, organization?: string) =>
          !organization || organization === 'org-1'
            ? { id: 'post-1', organizationId: 'org-1', content: 'Hello' }
            : null
      ),
      createComment: jest.fn().mockResolvedValue({ id: 'comment-1' }),
    };
    const { service } = makeService({ repository });
    return {
      repository,
      answer: service.createPublicComment(
        'post-1',
        { content: 'Nice' },
        'user-1',
        '127.0.0.1',
        orgId
      ),
    };
  };

  it('refuses a post of another organization', async () => {
    const { repository, answer } = comment('org-2');

    await expect(answer).rejects.toThrow(NotFoundException);
    expect(repository.createComment).not.toHaveBeenCalled();
  });

  it.each([['org-1'], [undefined]])(
    'comments when the organization is %p',
    async (orgId) => {
      await expect(comment(orgId).answer).resolves.toEqual({ id: 'comment-1' });
    }
  );
});
