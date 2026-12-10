// MediaService builds a storage client at construction and its constructor
// deps drag in Prisma and provider SDKs; none of that code runs here, so the
// modules are swapped for empty shells (same pattern as load.tools.service.spec).
jest.mock('@gitroom/nestjs-libraries/upload/upload.factory', () => ({
  UploadFactory: { createStorage: () => ({}), createProcessor: () => null },
}));
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/media/media.repository',
  () => ({ MediaRepository: class {} })
);
jest.mock('@gitroom/nestjs-libraries/openai/openai.service', () => ({
  OpenaiService: class {},
}));
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service',
  () => ({ SubscriptionService: class {} })
);
jest.mock('@gitroom/nestjs-libraries/videos/video.manager', () => ({
  VideoManager: class {},
}));
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/brands/brand.service',
  () => ({ BrandService: class {} })
);
// A reference's bytes come from storage; each test says what the stored file
// holds, and the error class stays a class so the service can tell it apart.
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/media/read.or.fetch',
  () => ({
    readOrFetch: jest.fn(),
    MediaTooLargeError: class MediaTooLargeError extends Error {},
  })
);

import { BadRequestException, HttpException } from '@nestjs/common';
import { WorkflowNotFoundError } from '@temporalio/common';
import sharp from 'sharp';
import { MediaService } from './media.service';
import { SubscriptionException } from '@gitroom/backend/services/auth/permissions/permission.exception.class';
import {
  MediaTooLargeError,
  readOrFetch,
} from '@gitroom/nestjs-libraries/database/prisma/media/read.or.fetch';
import { IMAGE_REFERENCE_MAX } from '@gitroom/nestjs-libraries/dtos/media/image.generation.catalog';
import { KitForImage } from '@gitroom/nestjs-libraries/database/prisma/brands/brand.service';

const org = { id: 'org-1', isTrailing: false } as any;
const body = () =>
  ({ type: 'veo3', output: 'vertical', customParams: { prompt: 'p' } } as any);

const oneShotVideo = () => ({
  trial: true,
  instance: {
    processAndValidate: jest.fn().mockResolvedValue(undefined),
    process: jest.fn().mockResolvedValue('https://provider/raw.mp4'),
  },
});

const openAi = () => ({
  generateImage: jest.fn().mockResolvedValue('LEGACYB64'),
  generatePromptForPicture: jest
    .fn()
    .mockResolvedValue({ prompt: 'an enhanced scene', dropExample: false }),
  generateImageAtSize: jest.fn().mockResolvedValue(Buffer.from('JPEG-BYTES')),
  editImageAtSize: jest.fn().mockResolvedValue(Buffer.from('EDIT-BYTES')),
  generateEditPrompt: jest.fn().mockResolvedValue('an edit instruction'),
  rewriteFlaggedPrompt: jest.fn().mockResolvedValue('an anonymous scene'),
});

const dto = (over: Partial<Record<string, any>> = {}) =>
  ({ prompt: 'قهوة مختصة في الرياض', aspectRatio: 'square', ...over } as any);

// How the image API answers a render its safety system flagged.
const flagged = () =>
  new Error('400 Your request was rejected by the safety system');

// The real checkCredits returns the far end of the window it counted usage
// over alongside the balance; a refusal quotes it.
const RESETS_AT = '2026-09-12T08:31:04.000Z';

const makeService = (
  over: {
    credits?: number;
    video?: any;
    openAi?: any;
    spendCredit?: boolean;
    temporal?: any;
    // Where the upload lands and so what the saved record points at; the real
    // storage names the file after the type it detects in the bytes.
    file?: string;
    // The Media rows the organization's library answers with for a reference
    // lookup, in the order the database returns them.
    references?: Array<{ id: string; path: string }>;
    // The page of the organization's media list the repository answers with.
    library?: { pages: number; results: Array<Record<string, unknown>> };
    // What BrandService.kitFor answers for the brand a request names: only
    // the kit's images still in Media, or the 404 for a brand that isn't one
    // of the organization's live brands.
    kit?: KitForImage | HttpException;
  } = {}
) => {
  // The real useCredit commits the credit only when its callback resolves and
  // refunds when it throws, so `charged` is what "no charge on failure" means.
  const charged = { value: false };
  const subscription = {
    checkCredits: jest
      .fn()
      .mockResolvedValue({ credits: over.credits ?? 1, resetsAt: RESETS_AT }),
    // The callback is given the id of the credit it spends, and the real
    // useCredit answers with whatever the callback answers, so a credit that
    // is never committed still answers in that shape without running it.
    useCredit: jest.fn((_org: any, _type: any, func: (id: string) => any) =>
      over.spendCredit === false
        ? Promise.resolve({ media: { id: 'media-1' }, creditId: 'credit-1' })
        : Promise.resolve(func('credit-1')).then((result) => {
            charged.value = true;
            return result;
          })
    ),
    linkCreditsToMedia: jest.fn().mockResolvedValue(undefined),
  };
  const manager = { getVideoByName: jest.fn().mockReturnValue(over.video) };
  const repository = {
    getMediaByIds: jest.fn().mockResolvedValue(over.references ?? []),
    getMediaByPaths: jest.fn().mockResolvedValue(over.references ?? []),
    getMedia: jest
      .fn()
      .mockResolvedValue(over.library ?? { pages: 0, results: [] }),
    countMediaInRange: jest.fn().mockResolvedValue(0),
    getMediaIdsInRange: jest.fn().mockResolvedValue([]),
    deleteManyMedia: jest.fn().mockResolvedValue(undefined),
  };
  const brands = {
    kitFor:
      over.kit instanceof HttpException
        ? jest.fn().mockRejectedValue(over.kit)
        : jest.fn().mockResolvedValue(over.kit),
  };
  const service = new MediaService(
    repository as any,
    over.openAi ?? ({} as any),
    subscription as any,
    manager as any,
    over.temporal as any,
    brands as any
  );
  const file = over.file ?? 'https://media/abc.mp4';
  (service as any).storage = {
    uploadSimple: jest.fn().mockResolvedValue(file),
  };
  const saveFile = jest
    .spyOn(service, 'saveFile')
    .mockResolvedValue({ id: 'media-1', path: file } as any);
  return { service, subscription, saveFile, charged, repository, brands };
};

const read = readOrFetch as jest.Mock;

beforeEach(() => {
  read.mockReset();
});

const drain = async (gen: AsyncGenerator<any>) => {
  const frames = [];
  for await (const frame of gen) frames.push(frame);
  return frames;
};

// The image route's two steps, as the controller runs them: the pre-flight,
// then the render it prepared.
const generateWithPrompt = async (service: MediaService, request = dto()) =>
  drain(
    service.generateImageWithPrompt(
      org,
      request,
      await service.resolveImageWithPrompt(org, request)
    )
  );

describe('resolveVideo', () => {
  it('throws SubscriptionException when no credits remain', async () => {
    const { service } = makeService({ credits: 0, video: oneShotVideo() });
    await expect(service.resolveVideo(org, body())).rejects.toBeInstanceOf(
      SubscriptionException
    );
  });

  it('throws 404 for an unknown video type', async () => {
    const { service } = makeService({ video: undefined });
    const err = await service.resolveVideo(org, body()).catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(404);
  });

  it('refuses a non-trial video for a trialing org', async () => {
    const { service } = makeService({
      video: { ...oneShotVideo(), trial: false },
    });
    const err = await service
      .resolveVideo({ ...org, isTrailing: true }, body())
      .catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(406);
  });

  it('validates params and returns the resolved video', async () => {
    const video = oneShotVideo();
    const { service } = makeService({ video });
    await expect(service.resolveVideo(org, body())).resolves.toBe(video);
    expect(video.instance.processAndValidate).toHaveBeenCalledWith(
      body().customParams
    );
  });
});

// The pre-flight the modal calls before it shows a waiting screen. It has to
// refuse everything the render would refuse, or the UI commits to a render that
// is about to be turned away — and the client's billing dialog stops the
// request dead, so the refusal never gets back to the screen.
describe('generateVideoAllowed', () => {
  it('throws SubscriptionException when no credits remain', async () => {
    const { service } = makeService({ credits: 0, video: oneShotVideo() });
    await expect(
      service.generateVideoAllowed(org, 'veo3')
    ).rejects.toBeInstanceOf(SubscriptionException);
  });

  it('refuses a non-trial video for a trialing org', async () => {
    const { service } = makeService({
      video: { ...oneShotVideo(), trial: false },
    });
    const err = await service
      .generateVideoAllowed({ ...org, isTrailing: true }, 'veo3')
      .catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(406);
  });

  // The trial refusal is the status this endpoint already returned, and the
  // finish-trial dialog keys off it. Adding the credit check must not move it.
  it('keeps the trial refusal ahead of the credit one', async () => {
    const { service } = makeService({
      credits: 0,
      video: { ...oneShotVideo(), trial: false },
    });
    const err = await service
      .generateVideoAllowed({ ...org, isTrailing: true }, 'veo3')
      .catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(406);
  });

  it('rejects an unknown video type', async () => {
    const { service } = makeService({ video: undefined });
    await expect(service.generateVideoAllowed(org, 'nope')).rejects.toThrow();
  });

  it('allows a render when credits remain', async () => {
    const { service } = makeService({ video: oneShotVideo() });
    await expect(service.generateVideoAllowed(org, 'veo3')).resolves.toBe(true);
  });
});

// Images had no pre-flight, so the modal entered its generating phase and only
// then met the refusal — a loader that flashes for half a second before the
// limit card. Videos ask first; this is the same question for images.
describe('generateImageAllowed', () => {
  // resolveImage short-circuits without a Stripe key (the self-hosted
  // carve-out), and the runner has none — so enforcement has to be switched on
  // deliberately or every case below would pass for the wrong reason.
  const previousKey = process.env.STRIPE_PUBLISHABLE_KEY;
  beforeEach(() => {
    process.env.STRIPE_PUBLISHABLE_KEY = 'pk_test_x';
  });
  afterEach(() => {
    if (previousKey === undefined) {
      delete process.env.STRIPE_PUBLISHABLE_KEY;
    } else {
      process.env.STRIPE_PUBLISHABLE_KEY = previousKey;
    }
  });

  it('throws SubscriptionException when no credits remain', async () => {
    const { service } = makeService({ credits: 0 });
    await expect(service.generateImageAllowed(org)).rejects.toBeInstanceOf(
      SubscriptionException
    );
  });

  // The pre-flight must carry everything the render's refusal carries, or the
  // card it raises would be missing its reset date.
  it('quotes the same reset date the refusal carries', async () => {
    const { service } = makeService({ credits: 0 });
    const err = await service.generateImageAllowed(org).catch((e) => e);
    expect(err.getResponse()).toMatchObject({
      section: 'images_per_month',
      resetsAt: RESETS_AT,
    });
  });

  it('allows a generation when credits remain', async () => {
    const { service } = makeService({ credits: 3 });
    await expect(service.generateImageAllowed(org)).resolves.toBe(true);
  });

  // The same carve-out resolveImage already makes: a self-hosted install has no
  // Stripe key, reads as tier FREE, and would otherwise refuse every image.
  it('allows everything when billing is switched off', async () => {
    delete process.env.STRIPE_PUBLISHABLE_KEY;
    const { service, subscription } = makeService({ credits: 0 });

    await expect(service.generateImageAllowed(org)).resolves.toBe(true);
    expect(subscription.checkCredits).not.toHaveBeenCalled();
  });

  // It asks, it does not spend: the credit belongs to the generation.
  it('spends nothing', async () => {
    const { service, subscription, charged } = makeService({ credits: 3 });
    await service.generateImageAllowed(org);
    expect(subscription.useCredit).not.toHaveBeenCalled();
    expect(charged.value).toBe(false);
  });
});

describe('processVideo', () => {
  it('renders, uploads, saves and yields a single done frame', async () => {
    const video = oneShotVideo();
    const { service, subscription, saveFile } = makeService({ video });

    const frames = await drain(service.processVideo(org, body(), video as any));

    expect(frames).toEqual([
      { name: 'done', media: { id: 'media-1', path: 'https://media/abc.mp4' } },
    ]);
    expect(subscription.useCredit).toHaveBeenCalledWith(
      org,
      'ai_videos',
      expect.any(Function)
    );
    expect(video.instance.process).toHaveBeenCalledWith(
      'vertical',
      body().customParams
    );
    expect((service as any).storage.uploadSimple).toHaveBeenCalledWith(
      'https://provider/raw.mp4'
    );
    expect(saveFile).toHaveBeenCalledWith(
      'org-1',
      'abc.mp4',
      'https://media/abc.mp4'
    );
  });

  it('normalises provider failures through generationError', async () => {
    const video = oneShotVideo();
    video.instance.process = jest
      .fn()
      .mockRejectedValue(new Error('rejected by the safety system'));
    const { service } = makeService({ video });

    const err = await drain(
      service.processVideo(org, body(), video as any)
    ).catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(422);
  });
});

describe('generateVideo (public API + chat tool path)', () => {
  it('still resolves to the saved media', async () => {
    const { service } = makeService({ video: oneShotVideo() });
    await expect(service.generateVideo(org, body())).resolves.toEqual({
      id: 'media-1',
      path: 'https://media/abc.mp4',
    });
  });

  it('propagates pre-check failures unchanged', async () => {
    const { service } = makeService({ credits: 0, video: oneShotVideo() });
    await expect(service.generateVideo(org, body())).rejects.toBeInstanceOf(
      SubscriptionException
    );
  });
});

// A render takes minutes, which is longer than an assistant turn can stay
// open, so the agent path starts a Temporal job and answers with its id. The
// pre-flight still runs first: a refusal has to reach the user as a refusal,
// not as a job that fails minutes later on a credit it never had.
describe('startGenerateVideo', () => {
  const temporal = () => {
    const start = jest.fn().mockResolvedValue(undefined);
    const getWorkflowHandle = jest.fn();
    return {
      start,
      getWorkflowHandle,
      client: {
        getRawClient: () => ({ workflow: { start } }),
        getWorkflowHandle,
      },
    };
  };

  it('refuses before a job exists when no credits remain', async () => {
    const t = temporal();
    const { service } = makeService({
      credits: 0,
      video: oneShotVideo(),
      temporal: t,
    });

    const err = await service.startGenerateVideo(org, body()).catch((e) => e);
    expect(err).toBeInstanceOf(SubscriptionException);
    expect(err.getStatus()).toBe(402);
    expect(t.start).not.toHaveBeenCalled();
  });

  it('starts the workflow under an id owned by the organization', async () => {
    const t = temporal();
    const { service } = makeService({ video: oneShotVideo(), temporal: t });

    const result = await service.startGenerateVideo(org, body());

    expect(t.start).toHaveBeenCalledTimes(1);
    const [name, options] = t.start.mock.calls[0];
    expect(name).toBe('generateVideoWorkflow');
    expect(options.workflowId).toMatch(
      new RegExp(`^video_${org.id}_[A-Za-z0-9]{10}$`)
    );
    expect(options.taskQueue).toBe('main');
    expect(options.args[0]).toEqual({ organizationId: org.id, body: body() });
    expect(result).toEqual({ jobId: options.workflowId });
  });
});

describe('getGenerateVideoStatus', () => {
  const temporal = (handle?: any) => {
    const getWorkflowHandle = jest.fn().mockResolvedValue(handle);
    return { getWorkflowHandle, client: { getWorkflowHandle } };
  };

  it('will not look up a job belonging to another workspace', async () => {
    const t = temporal();
    const { service } = makeService({ temporal: t });

    const err = await service
      .getGenerateVideoStatus(org, 'video_someone-else_abcdefghij')
      .catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(404);
    expect(t.getWorkflowHandle).not.toHaveBeenCalled();
  });

  it('reports running, saved and failed jobs', async () => {
    const jobId = `video_${org.id}_abcdefghij`;

    const running = {
      describe: jest.fn().mockResolvedValue({ status: { name: 'RUNNING' } }),
      result: jest.fn(),
    };
    const { service: pending } = makeService({ temporal: temporal(running) });
    await expect(pending.getGenerateVideoStatus(org, jobId)).resolves.toEqual({
      status: 'pending',
    });

    const done = {
      describe: jest.fn().mockResolvedValue({ status: { name: 'COMPLETED' } }),
      result: jest.fn().mockResolvedValue({ id: 'm1', path: '/x.mp4' }),
    };
    const { service: completed } = makeService({ temporal: temporal(done) });
    await expect(completed.getGenerateVideoStatus(org, jobId)).resolves.toEqual({
      status: 'completed',
      id: 'm1',
      path: '/x.mp4',
    });

    // Only the innermost message survives a workflow failure, so that is the
    // sentence the user is shown.
    const broken = {
      describe: jest.fn().mockResolvedValue({ status: { name: 'FAILED' } }),
      result: jest.fn().mockRejectedValue({
        message: 'Workflow failed',
        cause: {
          message: 'Activity failed',
          cause: {
            message: 'No AI video credits are available on this account.',
          },
        },
      }),
    };
    const { service: failed } = makeService({ temporal: temporal(broken) });
    await expect(failed.getGenerateVideoStatus(org, jobId)).resolves.toEqual({
      status: 'failed',
      error: 'No AI video credits are available on this account.',
    });
  });

  // A card stops for good on a 404 and on `failed`, and can offer a render that
  // costs a credit, so neither may stand in for "couldn't ask right now".
  describe('when Temporal can’t answer', () => {
    const jobId = `video_${org.id}_abcdefghij`;

    const statusOf = async (handle: object) => {
      const { service } = makeService({ temporal: temporal(handle) });
      return service.getGenerateVideoStatus(org, jobId).catch((e) => e);
    };

    it('says not found only when Temporal says it has no such job', async () => {
      const err = await statusOf({
        describe: jest
          .fn()
          .mockRejectedValue(
            new WorkflowNotFoundError('gone', jobId, undefined)
          ),
      });

      expect(err).toBeInstanceOf(HttpException);
      expect(err.getStatus()).toBe(404);
      expect(err.message).toBe('Video job not found');
    });

    it('calls an outage an outage', async () => {
      const err = await statusOf({
        describe: jest.fn().mockRejectedValue(new Error('14 UNAVAILABLE')),
      });

      expect(err).toBeInstanceOf(HttpException);
      expect(err.getStatus()).toBe(503);
      expect(err.message).not.toContain('14 UNAVAILABLE');
    });

    it('doesn’t call a finished job failed because its result couldn’t be read', async () => {
      const err = await statusOf({
        describe: jest
          .fn()
          .mockResolvedValue({ status: { name: 'COMPLETED' } }),
        result: jest.fn().mockRejectedValue(new Error('4 DEADLINE_EXCEEDED')),
      });

      expect(err).toBeInstanceOf(HttpException);
      expect(err.getStatus()).toBe(503);
    });

    it.each(['FAILED', 'CANCELLED', 'TERMINATED', 'TIMED_OUT'])(
      'still calls a job that ended %s failed',
      async (name) => {
        const answer = await statusOf({
          describe: jest.fn().mockResolvedValue({ status: { name } }),
          result: jest.fn().mockRejectedValue(new Error('It ended.')),
        });

        expect(answer).toEqual({ status: 'failed', error: 'It ended.' });
      }
    );
  });
});

describe('resolveTwoPhaseVideo', () => {
  it('still refuses providers without a plan/create pair', async () => {
    const { service } = makeService({ video: oneShotVideo() });
    const err = await service.resolveTwoPhaseVideo(org, body()).catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(400);
  });
});

// An image made on the server, such as a brand's SVG logo drawn as a PNG
// (spec 053), goes to storage as a data URL, the way a render does.
describe('saveImage', () => {
  it('uploads the bytes as a data URL of their type and saves the file under the uploaded name', async () => {
    const { service, saveFile } = makeService({
      file: 'https://media/abc.png',
    });

    await expect(
      service.saveImage('org-1', Buffer.from('PNG-BYTES'), 'image/png')
    ).resolves.toEqual({ id: 'media-1', path: 'https://media/abc.png' });

    expect((service as any).storage.uploadSimple).toHaveBeenCalledWith(
      'data:image/png;base64,' + Buffer.from('PNG-BYTES').toString('base64')
    );
    expect(saveFile).toHaveBeenCalledWith(
      'org-1',
      'abc.png',
      'https://media/abc.png'
    );
  });
});

// The modal's own render path (feature 006). The size is the promise the size
// tooltips make, so the preset id has to reach the renderer as exact pixels;
// legacy generateImage() keeps its fixed square for its other callers.
describe('generateImageWithPrompt', () => {
  const IMAGE_FILE = 'https://media/abc.jpg';

  it.each([
    ['square', '1024x1024'],
    ['portrait', '1024x1280'],
    ['story', '1008x1792'],
    ['landscape', '1792x1008'],
  ])('renders the %s preset at exactly %s', async (aspectRatio, size) => {
    const ai = openAi();
    const { service } = makeService({ openAi: ai });

    await generateWithPrompt(service, dto({ aspectRatio }));

    expect(ai.generateImageAtSize).toHaveBeenCalledWith('an enhanced scene', size);
  });

  // The pixels are settled by the pre-flight, before the stream opens, so the
  // render is handed a size rather than a preset id it could misread.
  it('resolves the preset to its pixels without rendering anything', async () => {
    const ai = openAi();
    const { service } = makeService({ openAi: ai });

    await expect(
      service.resolveImageWithPrompt(org, dto({ aspectRatio: 'portrait' }))
    ).resolves.toEqual({ size: '1024x1280', inputs: [] });
    expect(ai.generateImageAtSize).not.toHaveBeenCalled();
  });

  it('hands the enhancement the user\'s prompt verbatim', async () => {
    const ai = openAi();
    const { service } = makeService({ openAi: ai });

    await generateWithPrompt(service);

    expect(ai.generatePromptForPicture).toHaveBeenCalledWith(
      'قهوة مختصة في الرياض',
      undefined,
      0,
      undefined
    );
  });

  // The wire carries a style id; the English phrase behind it never leaves the
  // server, so the client cannot smuggle its own instructions to the model.
  it('resolves a chosen style to its catalog phrase', async () => {
    const ai = openAi();
    const { service } = makeService({ openAi: ai });

    await generateWithPrompt(service, dto({ style: 'watercolor' }));

    expect(ai.generatePromptForPicture).toHaveBeenCalledWith(
      'قهوة مختصة في الرياض',
      'a watercolour painting with soft bleeding washes',
      0,
      undefined
    );
  });

  it('imposes no style when the request omits one', async () => {
    const ai = openAi();
    const { service } = makeService({ openAi: ai });

    await generateWithPrompt(service, dto({ style: undefined }));

    expect(ai.generatePromptForPicture.mock.calls[0][1]).toBeUndefined();
  });

  // The enhancement returns '' when the model refuses or its reply will not
  // parse. Passing that on asks the renderer for an empty prompt, which 400s
  // as an invalid parameter and reaches the user as a generic failure — a dead
  // end for a request that would have worked on their own words.
  it('falls back to the user\'s prompt when the enhancement comes back empty', async () => {
    const ai = openAi();
    ai.generatePromptForPicture.mockResolvedValue({
      prompt: '',
      dropExample: false,
    });
    const { service } = makeService({ openAi: ai });

    await generateWithPrompt(service);

    expect(ai.generateImageAtSize).toHaveBeenCalledWith(
      'قهوة مختصة في الرياض',
      '1024x1024'
    );
  });

  // FR-013: one image per request, never a set of variations.
  it('renders exactly one image', async () => {
    const ai = openAi();
    const { service } = makeService({ openAi: ai });

    await generateWithPrompt(service);

    expect(ai.generateImageAtSize).toHaveBeenCalledTimes(1);
  });

  // The stream's one terminal frame carries the saved record, so what the
  // window attaches is exactly what Media now holds.
  it('yields a single done frame carrying the saved media record', async () => {
    const { service } = makeService({ openAi: openAi(), file: IMAGE_FILE });

    expect(await generateWithPrompt(service)).toEqual([
      { name: 'done', media: { id: 'media-1', path: IMAGE_FILE } },
    ]);
  });

  it('uploads the render as a JPEG and saves it under the uploaded name', async () => {
    const { service, saveFile } = makeService({
      openAi: openAi(),
      file: IMAGE_FILE,
    });

    await generateWithPrompt(service);

    expect((service as any).storage.uploadSimple).toHaveBeenCalledWith(
      'data:image/jpeg;base64,' + Buffer.from('JPEG-BYTES').toString('base64')
    );
    expect(saveFile).toHaveBeenCalledWith('org-1', 'abc.jpg', IMAGE_FILE);
  });

  it('spends one ai_images credit', async () => {
    const { service, subscription } = makeService({ openAi: openAi() });

    await generateWithPrompt(service);

    expect(subscription.useCredit).toHaveBeenCalledWith(
      org,
      'ai_images',
      expect.any(Function)
    );
    expect(subscription.useCredit).toHaveBeenCalledTimes(1);
  });

  // Charge-on-success is the whole reason the work sits inside the callback:
  // a credit that is never committed must leave the renderer, the bucket and
  // the library untouched.
  it('does no work outside the credit callback', async () => {
    const ai = openAi();
    const { service, saveFile } = makeService({
      openAi: ai,
      spendCredit: false,
    });

    await generateWithPrompt(service);

    expect(ai.generatePromptForPicture).not.toHaveBeenCalled();
    expect(ai.generateImageAtSize).not.toHaveBeenCalled();
    expect((service as any).storage.uploadSimple).not.toHaveBeenCalled();
    expect(saveFile).not.toHaveBeenCalled();
  });

  // One credit is one image in Media: a render whose save fails delivered
  // nothing, so its credit is refunded like any other failure.
  it('refunds the credit when the image cannot be saved', async () => {
    const { service, saveFile, charged } = makeService({ openAi: openAi() });
    saveFile.mockRejectedValue(new Error('insert failed'));

    const err = await generateWithPrompt(service).catch((e) => e);

    expect(err).toBeInstanceOf(HttpException);
    expect(charged.value).toBe(false);
  });

  it('normalises provider failures through generationError', async () => {
    const ai = openAi();
    ai.generateImageAtSize.mockRejectedValue(
      new Error('rejected by the safety system')
    );
    const { service } = makeService({ openAi: ai });

    const err = await generateWithPrompt(service).catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(422);
  });

  // A flagged prompt used to be a dead end: the same words fail the same way,
  // so the user's only move was to guess which part offended the checker.
  describe('safety-flag recovery', () => {
    it('rewrites once and retries when the render is flagged', async () => {
      const ai = openAi();
      ai.generateImageAtSize
        .mockRejectedValueOnce(flagged())
        .mockResolvedValueOnce(Buffer.from('RETRY-BYTES'));
      const { service } = makeService({ openAi: ai });

      await generateWithPrompt(service);

      expect(ai.rewriteFlaggedPrompt).toHaveBeenCalledTimes(1);
      expect(ai.rewriteFlaggedPrompt).toHaveBeenCalledWith('an enhanced scene');
      expect(ai.generateImageAtSize).toHaveBeenCalledTimes(2);
      expect(ai.generateImageAtSize).toHaveBeenLastCalledWith(
        'an anonymous scene',
        '1024x1024'
      );
      expect((service as any).storage.uploadSimple).toHaveBeenCalledWith(
        'data:image/jpeg;base64,' + Buffer.from('RETRY-BYTES').toString('base64')
      );
    });

    it('charges exactly one credit for a generation that needed the retry', async () => {
      const ai = openAi();
      ai.generateImageAtSize
        .mockRejectedValueOnce(flagged())
        .mockResolvedValueOnce(Buffer.from('RETRY-BYTES'));
      const { service, subscription, charged } = makeService({ openAi: ai });

      await generateWithPrompt(service);

      expect(subscription.useCredit).toHaveBeenCalledTimes(1);
      expect(charged.value).toBe(true);
    });

    it('gives up after a second flag, without charging', async () => {
      const ai = openAi();
      ai.generateImageAtSize.mockRejectedValue(flagged());
      const { service, charged } = makeService({ openAi: ai });

      const err = await generateWithPrompt(service).catch((e) => e);

      expect(ai.generateImageAtSize).toHaveBeenCalledTimes(2);
      expect(ai.rewriteFlaggedPrompt).toHaveBeenCalledTimes(1);
      expect(err).toBeInstanceOf(HttpException);
      expect(err.getStatus()).toBe(422);
      expect(charged.value).toBe(false);
    });

    // An invalid-parameter 400 is not a content problem — rewriting the prompt
    // would burn a model call and change the user's request for nothing.
    it('does not rewrite an ordinary failure', async () => {
      const ai = openAi();
      ai.generateImageAtSize.mockRejectedValue(new Error('socket hang up'));
      const { service, charged } = makeService({ openAi: ai });

      const err = await generateWithPrompt(service).catch((e) => e);

      expect(ai.rewriteFlaggedPrompt).not.toHaveBeenCalled();
      expect(ai.generateImageAtSize).toHaveBeenCalledTimes(1);
      expect(err.getStatus()).toBe(500);
      expect(charged.value).toBe(false);
    });

    // Empty means the rewrite itself failed; retrying the flagged prompt
    // verbatim would just buy the same rejection a second time.
    it('reports the original flag when the rewrite comes back empty', async () => {
      const ai = openAi();
      ai.generateImageAtSize.mockRejectedValue(flagged());
      ai.rewriteFlaggedPrompt.mockResolvedValue('');
      const { service, charged } = makeService({ openAi: ai });

      const err = await generateWithPrompt(service).catch((e) => e);

      expect(ai.generateImageAtSize).toHaveBeenCalledTimes(1);
      expect(err.getStatus()).toBe(422);
      expect(charged.value).toBe(false);
    });
  });
});

// A Media row as the organization's library answers for a reference lookup.
const row = (id: string) => ({ id, path: `https://media/${id}` });

// Real images, tiny wherever size does not matter: normalization is sharp's
// real code path, which a double would only restate.
const picture = (width: number, height: number, channels: 3 | 4 = 3) =>
  sharp({
    create: {
      width,
      height,
      channels,
      background: { r: 185, g: 45, b: 67, alpha: channels === 4 ? 0.5 : 1 },
    },
  });

// References ride the same route: Media rows the render draws on, for the same
// single credit (feature 031-ai-image-references-edit, US1). Everything a
// reference can be refused for is found in the pre-flight, before the stream
// opens and before a credit exists.
describe('generateImageWithPrompt with references', () => {
  const MB = 1024 * 1024;

  // What each stored file holds, by path.
  const stored: Record<string, Buffer> = {};

  // Two 1×1 frames. sharp 0.33 cannot write a multi-page GIF from scratch, so
  // the bytes are spelled out: header, screen, a two-colour palette, then a
  // graphic control block and an image per frame.
  const twoFrameGif = () => {
    const frame = [
      0x21, 0xf9, 0x04, 0x00, 0x0a, 0x00, 0x00, 0x00, 0x2c, 0x00, 0x00, 0x00,
      0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x02, 0x02, 0x44, 0x01, 0x00,
    ];
    return Buffer.from([
      0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x80, 0x00,
      0x00, 0xff, 0xff, 0xff, 0x00, 0x00, 0x00, ...frame, ...frame, 0x3b,
    ]);
  };

  // A 1×1 24-bit BMP, the 58 bytes of research R6: uploads accept the format
  // and sharp cannot decode it.
  const bmp = () => {
    const bytes = Buffer.alloc(58);
    bytes.write('BM', 0, 'ascii');
    bytes.writeUInt32LE(58, 2);
    bytes.writeUInt32LE(54, 10);
    bytes.writeUInt32LE(40, 14);
    bytes.writeInt32LE(1, 18);
    bytes.writeInt32LE(1, 22);
    bytes.writeUInt16LE(1, 26);
    bytes.writeUInt16LE(24, 28);
    bytes.writeUInt32LE(4, 34);
    return bytes;
  };

  beforeAll(async () => {
    stored['https://media/jpeg'] = await picture(16, 16).jpeg().toBuffer();
    stored['https://media/alpha'] = await picture(16, 16, 4).png().toBuffer();
    stored['https://media/large'] = await picture(3000, 2000).jpeg().toBuffer();
    stored['https://media/rotated'] = await picture(40, 20)
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    stored['https://media/avif'] = await picture(16, 16).avif().toBuffer();
    stored['https://media/gif'] = twoFrameGif();
    stored['https://media/bmp'] = bmp();
  });

  beforeEach(() => {
    read.mockImplementation(async (path: string) => stored[path]);
  });

  const prepare = (service: MediaService, references: string[]) =>
    service.resolveImageWithPrompt(org, dto({ references }));

  it('looks the ids up in the asking organization\'s library', async () => {
    const { service, repository } = makeService({
      openAi: openAi(),
      references: [row('jpeg'), row('alpha')],
    });

    await prepare(service, ['jpeg', 'alpha']);

    expect(repository.getMediaByIds).toHaveBeenCalledWith('org-1', [
      'jpeg',
      'alpha',
    ]);
  });

  // The Media library promises 30 MB in the browser and its multipart upload
  // path never checks it on the server (research R5).
  it('reads every reference with the 30 MB bound', async () => {
    const { service } = makeService({
      openAi: openAi(),
      references: [row('jpeg'), row('alpha')],
    });

    await prepare(service, ['jpeg', 'alpha']);

    expect(read).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenCalledWith('https://media/jpeg', 30 * MB);
    expect(read).toHaveBeenCalledWith('https://media/alpha', 30 * MB);
  });

  // `index` is the number on the thumbnail, so the window can say which one.
  describe('refuses before any credit exists', () => {
    it('names a reference that is no longer in the library by its position', async () => {
      const { service, subscription } = makeService({
        openAi: openAi(),
        references: [row('jpeg')],
      });

      const err = await prepare(service, ['jpeg', 'deleted']).catch((e) => e);

      expect(err).toBeInstanceOf(HttpException);
      expect(err.getStatus()).toBe(404);
      expect(err.getResponse()).toMatchObject({
        code: 'reference_missing',
        index: 2,
      });
      expect(read).not.toHaveBeenCalled();
      expect(subscription.useCredit).not.toHaveBeenCalled();
    });

    // The query filters on the organization, so another workspace's id comes
    // back as nothing at all; the answer says no more than "missing".
    it('answers an id from another organization exactly as a missing one', async () => {
      const { service } = makeService({ openAi: openAi(), references: [] });

      const err = await prepare(service, ['theirs']).catch((e) => e);

      expect(err.getStatus()).toBe(404);
      expect(err.getResponse()).toEqual({
        message: 'Reference image 1 is no longer in your Media library.',
        code: 'reference_missing',
        index: 1,
      });
    });

    it('names a reference larger than the bound without reading it', async () => {
      read.mockImplementation(async (path: string) => {
        if (path === 'https://media/huge') {
          throw new MediaTooLargeError(30 * MB, 31 * MB);
        }
        return stored[path];
      });
      const { service, subscription } = makeService({
        openAi: openAi(),
        references: [row('jpeg'), row('huge')],
      });

      const err = await prepare(service, ['jpeg', 'huge']).catch((e) => e);

      expect(err).toBeInstanceOf(HttpException);
      expect(err.getStatus()).toBe(422);
      expect(err.getResponse()).toMatchObject({
        code: 'reference_too_large',
        index: 2,
      });
      expect(subscription.useCredit).not.toHaveBeenCalled();
    });

    it('names a reference it cannot decode', async () => {
      const { service, subscription } = makeService({
        openAi: openAi(),
        references: [row('bmp'), row('jpeg')],
      });

      const err = await prepare(service, ['bmp', 'jpeg']).catch((e) => e);

      expect(err).toBeInstanceOf(HttpException);
      expect(err.getStatus()).toBe(422);
      expect(err.getResponse()).toMatchObject({
        code: 'reference_unreadable',
        index: 1,
      });
      expect(subscription.useCredit).not.toHaveBeenCalled();
    });
  });

  describe('normalizes what reaches the provider', () => {
    const inputFor = async (id: string) => {
      const { service } = makeService({
        openAi: openAi(),
        references: [row(id)],
      });
      const [input] = (await prepare(service, [id])).inputs;
      return { mime: input.mime, ...(await sharp(input.data).metadata()) };
    };

    // A logo keeps its transparency.
    it('keeps an image with transparency as PNG', async () => {
      expect(await inputFor('alpha')).toMatchObject({
        mime: 'image/png',
        format: 'png',
        hasAlpha: true,
      });
    });

    // Gate G1: input tokens grow with resolution past what the render can
    // use, and 1792 px is the presets' longest edge (research R6).
    it('fits a large photo inside 1792 px, as JPEG', async () => {
      expect(await inputFor('large')).toMatchObject({
        mime: 'image/jpeg',
        format: 'jpeg',
        width: 1792,
        height: 1195,
      });
    });

    // Phone photos carry their rotation as an EXIF tag the provider may not
    // apply, and would arrive on their side.
    it('turns a photo upright', async () => {
      expect(await inputFor('rotated')).toMatchObject({
        width: 20,
        height: 40,
      });
    });

    it.each([
      ['an AVIF', 'avif'],
      ['an animated GIF', 'gif'],
    ])('makes %s a single-frame PNG or JPEG', async (_case, id) => {
      const input = await inputFor(id);

      expect(['image/png', 'image/jpeg']).toContain(input.mime);
      expect(input.format).toBe(input.mime.replace('image/', ''));
      expect(input.pages ?? 1).toBe(1);
    });
  });

  it('keeps the order the user attached them in', async () => {
    // The database answers in its own order.
    const { service } = makeService({
      openAi: openAi(),
      references: [row('alpha'), row('jpeg')],
    });

    const { inputs } = await prepare(service, ['jpeg', 'alpha']);

    expect(inputs.map((input) => input.mime)).toEqual([
      'image/jpeg',
      'image/png',
    ]);
  });

  it('renders through the edit call with the prepared inputs', async () => {
    const ai = openAi();
    const { service } = makeService({
      openAi: ai,
      references: [row('jpeg'), row('alpha')],
    });
    const request = dto({ references: ['jpeg', 'alpha'] });
    const prepared = await service.resolveImageWithPrompt(org, request);

    await drain(service.generateImageWithPrompt(org, request, prepared));

    expect(ai.editImageAtSize).toHaveBeenCalledTimes(1);
    expect(ai.editImageAtSize).toHaveBeenCalledWith(
      'an enhanced scene',
      '1024x1024',
      prepared.inputs
    );
    expect(ai.generateImageAtSize).not.toHaveBeenCalled();
    expect((service as any).storage.uploadSimple).toHaveBeenCalledWith(
      'data:image/jpeg;base64,' + Buffer.from('EDIT-BYTES').toString('base64')
    );
  });

  // SC-007: a render without references is today's render, call for call.
  it.each([
    ['absent', undefined],
    ['empty', []],
  ])('keeps the plain render when the list is %s', async (_case, references) => {
    const ai = openAi();
    const { service, repository } = makeService({ openAi: ai });

    await generateWithPrompt(service, dto({ references }));

    expect(ai.generateImageAtSize).toHaveBeenCalledWith(
      'an enhanced scene',
      '1024x1024'
    );
    expect(ai.editImageAtSize).not.toHaveBeenCalled();
    expect(repository.getMediaByIds).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  });

  // The improver never sees the images; told nothing, it describes a subject
  // that competes with the one in the picture (research R7).
  it('tells the enhancement how many references there are', async () => {
    const ai = openAi();
    const { service } = makeService({
      openAi: ai,
      references: [row('jpeg'), row('alpha')],
    });

    await generateWithPrompt(
      service,
      dto({ style: 'watercolor', references: ['jpeg', 'alpha'] })
    );

    expect(ai.generatePromptForPicture).toHaveBeenCalledWith(
      'قهوة مختصة في الرياض',
      'a watercolour painting with soft bleeding washes',
      2,
      undefined
    );
  });

  it('retries a flagged render through the edit call, with the same inputs', async () => {
    const ai = openAi();
    ai.editImageAtSize
      .mockRejectedValueOnce(flagged())
      .mockResolvedValueOnce(Buffer.from('RETRY-BYTES'));
    const { service } = makeService({
      openAi: ai,
      references: [row('jpeg')],
    });

    await generateWithPrompt(service, dto({ references: ['jpeg'] }));

    expect(ai.rewriteFlaggedPrompt).toHaveBeenCalledWith('an enhanced scene');
    expect(ai.editImageAtSize).toHaveBeenCalledTimes(2);
    expect(ai.editImageAtSize.mock.calls[1][0]).toBe('an anonymous scene');
    expect(ai.editImageAtSize.mock.calls[1][2]).toBe(
      ai.editImageAtSize.mock.calls[0][2]
    );
    expect(ai.generateImageAtSize).not.toHaveBeenCalled();
  });

  // Four references at one credit was the maintainer's call; gate G1 measured
  // the cap at 1.91× a plain render's cost.
  it.each([0, 1, IMAGE_REFERENCE_MAX])(
    'spends exactly one credit for %s references',
    async (count) => {
      const ids = ['jpeg', 'alpha', 'avif', 'gif'].slice(0, count);
      const { service, subscription, charged } = makeService({
        openAi: openAi(),
        references: ids.map(row),
      });

      await generateWithPrompt(service, dto({ references: ids }));

      expect(subscription.useCredit).toHaveBeenCalledTimes(1);
      expect(subscription.useCredit).toHaveBeenCalledWith(
        org,
        'ai_images',
        expect.any(Function)
      );
      expect(charged.value).toBe(true);
    }
  );
});

// An edit applies the user's change to the version on screen, through the edit
// call references use: the edited image is image 1 and anything added follows
// it (feature 031-ai-image-references-edit, US2).
describe('editImageWithPrompt', () => {
  // What each stored file holds, by path. The edited image is a JPEG and the
  // logo keeps its transparency, so the two can be told apart in the inputs.
  const stored: Record<string, Buffer> = {};

  beforeAll(async () => {
    stored['https://media/shown'] = await picture(16, 16).jpeg().toBuffer();
    stored['https://media/logo'] = await picture(16, 16, 4).png().toBuffer();
  });

  beforeEach(() => {
    read.mockImplementation(async (path: string) => stored[path]);
  });

  const edit = (over: Partial<Record<string, any>> = {}) =>
    ({
      imageId: 'shown',
      prompt: 'اجعل الخلفية بيضاء',
      aspectRatio: 'portrait',
      ...over,
    } as any);

  // The edit route's two steps, as the controller runs them.
  const editWith = async (service: MediaService, request = edit()) =>
    drain(
      service.editImageWithPrompt(
        org,
        request,
        await service.resolveImageEdit(org, request)
      )
    );

  it('sends the edited image first, then the ones added to it', async () => {
    const ai = openAi();
    const { service, repository } = makeService({
      openAi: ai,
      // The database answers in its own order.
      references: [row('logo'), row('shown')],
    });

    await editWith(service, edit({ references: ['logo'] }));

    expect(repository.getMediaByIds).toHaveBeenCalledWith('org-1', [
      'shown',
      'logo',
    ]);
    expect(ai.editImageAtSize).toHaveBeenCalledTimes(1);
    const [, , inputs] = ai.editImageAtSize.mock.calls[0];
    expect(inputs.map((input: { mime: string }) => input.mime)).toEqual([
      'image/jpeg',
      'image/png',
    ]);
    expect(ai.generateImageAtSize).not.toHaveBeenCalled();
  });

  // An edit keeps its frame: the preset of the version being edited, resolved
  // to pixels here as a generation's is.
  it('resolves the version\'s preset to its pixels', async () => {
    const { service } = makeService({
      openAi: openAi(),
      references: [row('shown')],
    });

    const prepared = await service.resolveImageEdit(
      org,
      edit({ aspectRatio: 'story' })
    );

    expect(prepared.size).toBe('1008x1792');
    expect(prepared.inputs).toHaveLength(1);
  });

  // `index` is the number on the thumbnail: the edited image is 1, and the
  // images added to it are numbered from 2.
  describe('refuses before any credit exists', () => {
    it('names the edited image 1 when it is no longer in the library', async () => {
      const { service, subscription } = makeService({
        openAi: openAi(),
        references: [],
      });

      const err = await service.resolveImageEdit(org, edit()).catch((e) => e);

      expect(err).toBeInstanceOf(HttpException);
      expect(err.getStatus()).toBe(404);
      expect(err.getResponse()).toMatchObject({
        code: 'reference_missing',
        index: 1,
      });
      expect(subscription.useCredit).not.toHaveBeenCalled();
    });

    it('counts the images added to it from 2', async () => {
      const { service } = makeService({
        openAi: openAi(),
        references: [row('shown'), row('logo')],
      });

      const err = await service
        .resolveImageEdit(org, edit({ references: ['logo', 'gone'] }))
        .catch((e) => e);

      expect(err.getStatus()).toBe(404);
      expect(err.getResponse()).toMatchObject({
        code: 'reference_missing',
        index: 3,
      });
    });

    // The window never sends it: the image on screen is already image 1.
    it('refuses the edited image as one of its own references, before reading anything', async () => {
      const { service, repository } = makeService({
        openAi: openAi(),
        references: [row('shown')],
      });

      const err = await service
        .resolveImageEdit(org, edit({ references: ['shown'] }))
        .catch((e) => e);

      expect(err).toBeInstanceOf(HttpException);
      expect(err.getStatus()).toBe(400);
      expect(repository.getMediaByIds).not.toHaveBeenCalled();
      expect(read).not.toHaveBeenCalled();
    });
  });

  // Rewritten as a scene, a change would come back as a new picture, so an
  // edit has an improver of its own, told how many images it renders from
  // (research R7). Edits take no style: a stray one is never read.
  it('improves the change as an edit, never as a scene', async () => {
    const ai = openAi();
    const { service } = makeService({
      openAi: ai,
      references: [row('shown'), row('logo')],
    });

    await editWith(
      service,
      edit({ references: ['logo'], style: 'watercolor' })
    );

    expect(ai.generateEditPrompt).toHaveBeenCalledWith(
      'اجعل الخلفية بيضاء',
      2,
      undefined
    );
    expect(ai.generatePromptForPicture).not.toHaveBeenCalled();
    expect(ai.editImageAtSize).toHaveBeenCalledWith(
      'an edit instruction',
      '1024x1280',
      expect.any(Array)
    );
  });

  it('falls back to the user\'s words when the improvement comes back empty', async () => {
    const ai = openAi();
    ai.generateEditPrompt.mockResolvedValue('');
    const { service } = makeService({
      openAi: ai,
      references: [row('shown')],
    });

    await editWith(service);

    expect(ai.editImageAtSize).toHaveBeenCalledWith(
      'اجعل الخلفية بيضاء',
      '1024x1280',
      expect.any(Array)
    );
  });

  it('yields a single done frame carrying the saved media record', async () => {
    const { service, saveFile } = makeService({
      openAi: openAi(),
      file: 'https://media/edit.jpg',
      references: [row('shown')],
    });

    expect(await editWith(service)).toEqual([
      {
        name: 'done',
        media: { id: 'media-1', path: 'https://media/edit.jpg' },
      },
    ]);
    expect((service as any).storage.uploadSimple).toHaveBeenCalledWith(
      'data:image/jpeg;base64,' + Buffer.from('EDIT-BYTES').toString('base64')
    );
    expect(saveFile).toHaveBeenCalledWith(
      'org-1',
      'edit.jpg',
      'https://media/edit.jpg'
    );
  });

  it('spends exactly one ai_images credit', async () => {
    const { service, subscription, charged } = makeService({
      openAi: openAi(),
      references: [row('shown'), row('logo')],
    });

    await editWith(service, edit({ references: ['logo'] }));

    expect(subscription.useCredit).toHaveBeenCalledTimes(1);
    expect(subscription.useCredit).toHaveBeenCalledWith(
      org,
      'ai_images',
      expect.any(Function)
    );
    expect(charged.value).toBe(true);
  });

  // As for a generation: a credit that is never committed leaves the improver,
  // the renderer, the bucket and the library untouched.
  it('does no work outside the credit callback', async () => {
    const ai = openAi();
    const { service, saveFile } = makeService({
      openAi: ai,
      spendCredit: false,
      references: [row('shown')],
    });

    await editWith(service);

    expect(ai.generateEditPrompt).not.toHaveBeenCalled();
    expect(ai.editImageAtSize).not.toHaveBeenCalled();
    expect((service as any).storage.uploadSimple).not.toHaveBeenCalled();
    expect(saveFile).not.toHaveBeenCalled();
  });

  it('retries a flagged edit once, with the same inputs', async () => {
    const ai = openAi();
    ai.editImageAtSize
      .mockRejectedValueOnce(flagged())
      .mockResolvedValueOnce(Buffer.from('RETRY-BYTES'));
    const { service, charged } = makeService({
      openAi: ai,
      references: [row('shown')],
    });

    await editWith(service);

    expect(ai.rewriteFlaggedPrompt).toHaveBeenCalledWith('an edit instruction');
    expect(ai.editImageAtSize).toHaveBeenCalledTimes(2);
    expect(ai.editImageAtSize.mock.calls[1][0]).toBe('an anonymous scene');
    expect(ai.editImageAtSize.mock.calls[1][2]).toBe(
      ai.editImageAtSize.mock.calls[0][2]
    );
    expect(charged.value).toBe(true);
  });

  it('gives up after a second flag, without charging', async () => {
    const ai = openAi();
    ai.editImageAtSize.mockRejectedValue(flagged());
    const { service, charged } = makeService({
      openAi: ai,
      references: [row('shown')],
    });

    const err = await editWith(service).catch((e) => e);

    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(422);
    expect(charged.value).toBe(false);
  });
});

// The image allowance used to be enforced by whichever route remembered to ask,
// so the wizard, autopost and Samy each generated unmetered. Both image methods
// now refuse for themselves — the same shape `resolveVideo` gives videos — which
// is what makes every caller metered by construction rather than by discipline.
// Samy names images by link, because links are what its messages and tool results
// hold. Past the lookup it's the AI image window's route (feature 050-samy-images).
describe('generateImageFromLinks', () => {
  const link = (id: string) => `https://media/${id}`;
  const prompt = 'a model wearing it';

  // What each stored file holds, by path.
  const stored: Record<string, Buffer> = {};

  beforeAll(async () => {
    const jpeg = await picture(16, 16).jpeg().toBuffer();
    for (const id of ['a', 'b', 'c', 'd', 'e']) {
      stored[link(id)] = jpeg;
    }
    stored[link('not-a-picture')] = Buffer.from('not a picture');
  });

  beforeEach(() => {
    read.mockImplementation(async (path: string) => {
      if (path === link('too-big')) {
        throw new MediaTooLargeError();
      }
      return stored[path];
    });
  });

  it("with no links takes the window's plain route, and returns only the id and path", async () => {
    const ai = openAi();
    const { service, repository, saveFile } = makeService({
      openAi: ai,
      file: 'https://media/made.jpg',
    });
    saveFile.mockResolvedValue({
      id: 'media-1',
      path: 'https://media/made.jpg',
      name: 'made.jpg',
      organizationId: 'org-1',
    } as any);
    const resolve = jest.spyOn(service, 'resolveImageWithPrompt');

    const made = await service.generateImageFromLinks(org, {
      prompt,
      aspectRatio: 'story',
    });

    expect(made).toEqual({ id: 'media-1', path: 'https://media/made.jpg' });
    expect(resolve).toHaveBeenCalledWith(
      org,
      expect.objectContaining({ prompt, aspectRatio: 'story', references: [] }),
      { example: undefined }
    );
    expect(repository.getMediaByPaths).not.toHaveBeenCalled();
    expect(ai.generatePromptForPicture).toHaveBeenCalledWith(
      prompt,
      undefined,
      0,
      undefined
    );
    expect(ai.generateImageAtSize).toHaveBeenCalledWith(
      'an enhanced scene',
      '1008x1792'
    );
    expect(ai.editImageAtSize).not.toHaveBeenCalled();
  });

  it("turns references into ids in the links' order, for one credit however many", async () => {
    const ai = openAi();
    const { service, repository, subscription, charged } = makeService({
      openAi: ai,
      // The database answers in its own order.
      references: [row('d'), row('b'), row('a'), row('c')],
    });

    await service.generateImageFromLinks(org, {
      prompt,
      aspectRatio: 'square',
      references: [link('a'), link('b'), link('c'), link('d')],
    });

    expect(repository.getMediaByIds).toHaveBeenCalledWith('org-1', [
      'a',
      'b',
      'c',
      'd',
    ]);
    expect(subscription.useCredit).toHaveBeenCalledTimes(1);
    expect(charged.value).toBe(true);
    expect(ai.generatePromptForPicture).toHaveBeenCalledWith(
      prompt,
      undefined,
      4,
      undefined
    );
    expect(ai.editImageAtSize).toHaveBeenCalledTimes(1);
    expect(ai.editImageAtSize.mock.calls[0][2]).toHaveLength(4);
  });

  it('counts a link listed twice once', async () => {
    const { service, repository } = makeService({
      openAi: openAi(),
      references: [row('a')],
    });

    await service.generateImageFromLinks(org, {
      prompt,
      aspectRatio: 'square',
      references: [link('a'), link('a')],
    });

    expect(repository.getMediaByPaths).toHaveBeenCalledWith('org-1', [
      link('a'),
    ]);
  });

  // A generation's prompt rewrite describes a whole new picture, and the model
  // redraws what the user meant to keep. The edit's states the change alone.
  it("with editOf takes the window's edit route, at the shape it was given", async () => {
    const ai = openAi();
    const { service } = makeService({
      openAi: ai,
      references: [row('b'), row('a')],
    });
    const resolve = jest.spyOn(service, 'resolveImageEdit');

    await service.generateImageFromLinks(org, {
      prompt: 'make the background darker',
      aspectRatio: 'portrait',
      editOf: link('a'),
      references: [link('b')],
    });

    expect(resolve).toHaveBeenCalledWith(
      org,
      expect.objectContaining({
        imageId: 'a',
        prompt: 'make the background darker',
        aspectRatio: 'portrait',
        references: ['b'],
      })
    );
    expect(ai.generateEditPrompt).toHaveBeenCalledWith(
      'make the background darker',
      2,
      undefined
    );
    expect(ai.generatePromptForPicture).not.toHaveBeenCalled();
    const [, size, inputs] = ai.editImageAtSize.mock.calls[0];
    expect(size).toBe('1024x1280');
    expect(inputs).toHaveLength(2);
  });

  // resolveImageEdit answers 400 to an image named twice, which here would only be
  // the model saying the same thing two ways.
  it('counts a link in both editOf and references once', async () => {
    const { service } = makeService({
      openAi: openAi(),
      references: [row('a'), row('b')],
    });
    const resolve = jest.spyOn(service, 'resolveImageEdit');

    await service.generateImageFromLinks(org, {
      prompt,
      aspectRatio: 'square',
      editOf: link('a'),
      references: [link('a'), link('b')],
    });

    expect(resolve).toHaveBeenCalledWith(
      org,
      expect.objectContaining({ imageId: 'a', references: ['b'] })
    );
  });

  // EditImageWithPromptDto's limit runs only on HTTP routes, and resolveImageEdit
  // doesn't count, so nothing else would stop a fifth image reaching the render.
  describe('takes an image plus 3 others in an edit', () => {
    it('refuses a fourth other, with no credit', async () => {
      const ai = openAi();
      const { service, subscription } = makeService({ openAi: ai });

      const err = await service
        .generateImageFromLinks(org, {
          prompt,
          aspectRatio: 'square',
          editOf: link('a'),
          references: [link('b'), link('c'), link('d'), link('e')],
        })
        .catch((e) => e);

      expect(err).toBeInstanceOf(HttpException);
      expect(err.message).toMatch(/plus 3 others/);
      expect(subscription.useCredit).not.toHaveBeenCalled();
      expect(ai.editImageAtSize).not.toHaveBeenCalled();
    });

    it('counts after taking out the image being edited', async () => {
      const { service, subscription } = makeService({
        openAi: openAi(),
        references: [row('a'), row('b'), row('c'), row('d')],
      });

      await service.generateImageFromLinks(org, {
        prompt,
        aspectRatio: 'square',
        editOf: link('a'),
        references: [link('a'), link('b'), link('c'), link('d')],
      });

      expect(subscription.useCredit).toHaveBeenCalledTimes(1);
    });
  });

  // The model holds links and no thumbnails, so a number means nothing to it.
  describe('refuses before any credit exists, naming the link', () => {
    it('that has no row', async () => {
      const { service, subscription } = makeService({
        openAi: openAi(),
        references: [row('a')],
      });

      const err = await service
        .generateImageFromLinks(org, {
          prompt,
          aspectRatio: 'square',
          references: [link('a'), link('deleted')],
        })
        .catch((e) => e);

      expect(err).toBeInstanceOf(HttpException);
      expect(err.getStatus()).toBe(404);
      expect(err.getResponse()).toMatchObject({
        code: 'reference_missing',
        index: 2,
      });
      expect(err.message).toContain(link('deleted'));
      expect(err.message).toMatch(/no longer in the Media library/);
      expect(subscription.useCredit).not.toHaveBeenCalled();
      expect(read).not.toHaveBeenCalled();
    });

    it('that is too large', async () => {
      const { service, subscription } = makeService({
        openAi: openAi(),
        references: [row('a'), row('too-big')],
      });

      const err = await service
        .generateImageFromLinks(org, {
          prompt,
          aspectRatio: 'square',
          references: [link('a'), link('too-big')],
        })
        .catch((e) => e);

      expect(err.getStatus()).toBe(422);
      expect(err.getResponse()).toMatchObject({
        code: 'reference_too_large',
        index: 2,
      });
      expect(err.message).toContain(link('too-big'));
      expect(err.message).toMatch(/30 MB/);
      expect(subscription.useCredit).not.toHaveBeenCalled();
    });

    it("that can't be read", async () => {
      const { service, subscription } = makeService({
        openAi: openAi(),
        references: [row('not-a-picture')],
      });

      const err = await service
        .generateImageFromLinks(org, {
          prompt,
          aspectRatio: 'square',
          references: [link('not-a-picture')],
        })
        .catch((e) => e);

      expect(err.getStatus()).toBe(422);
      expect(err.getResponse()).toMatchObject({
        code: 'reference_unreadable',
        index: 1,
      });
      expect(err.message).toContain(link('not-a-picture'));
      expect(err.message).toMatch(/format/);
      expect(subscription.useCredit).not.toHaveBeenCalled();
    });

    // The image being edited is image 1, so the others are numbered from 2.
    it("with an edit's numbers one along", async () => {
      const { service } = makeService({
        openAi: openAi(),
        references: [row('a'), row('too-big')],
      });

      const err = await service
        .generateImageFromLinks(org, {
          prompt,
          aspectRatio: 'square',
          editOf: link('a'),
          references: [link('too-big')],
        })
        .catch((e) => e);

      expect(err.getResponse()).toMatchObject({
        code: 'reference_too_large',
        index: 2,
      });
      expect(err.message).toContain(link('too-big'));
    });

    it('the image being edited, when that is the one gone', async () => {
      const { service } = makeService({ openAi: openAi(), references: [] });

      const err = await service
        .generateImageFromLinks(org, {
          prompt,
          aspectRatio: 'square',
          editOf: link('deleted'),
        })
        .catch((e) => e);

      expect(err.getResponse()).toMatchObject({
        code: 'reference_missing',
        index: 1,
      });
      expect(err.message).toContain(link('deleted'));
    });
  });

  it("looks links up in the asking organization's library", async () => {
    const { service, repository } = makeService({
      openAi: openAi(),
      references: [row('a')],
    });

    await service.generateImageFromLinks(org, {
      prompt,
      aspectRatio: 'square',
      references: [link('a')],
    });

    expect(repository.getMediaByPaths).toHaveBeenCalledWith('org-1', [
      link('a'),
    ]);
  });

  it("leaves a failure that is no reference's fault as it was, with no credit", async () => {
    const ai = openAi();
    ai.generateImageAtSize.mockRejectedValue(flagged());
    ai.rewriteFlaggedPrompt.mockResolvedValue('');
    const { service, charged } = makeService({ openAi: ai });

    const err = await service
      .generateImageFromLinks(org, { prompt, aspectRatio: 'square' })
      .catch((e) => e);

    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(422);
    expect(err.message).toMatch(/safety system/);
    expect(charged.value).toBe(false);
  });

  describe('with billing configured', () => {
    const initial = process.env.STRIPE_PUBLISHABLE_KEY;

    beforeEach(() => {
      process.env.STRIPE_PUBLISHABLE_KEY = 'pk_test';
    });

    afterEach(() => {
      if (initial === undefined) {
        delete process.env.STRIPE_PUBLISHABLE_KEY;
      } else {
        process.env.STRIPE_PUBLISHABLE_KEY = initial;
      }
    });

    it('lets a credit refusal through unchanged', async () => {
      const { service } = makeService({ credits: 0, openAi: openAi() });

      const err = await service
        .generateImageFromLinks(org, { prompt, aspectRatio: 'square' })
        .catch((e) => e);

      expect(err).toBeInstanceOf(SubscriptionException);
      expect(err.getResponse()).toMatchObject({ resetsAt: RESETS_AT });
    });

    it('imageCreditsLeft answers what checkCredits does', async () => {
      const { service, subscription } = makeService({ credits: 2 });

      await expect(service.imageCreditsLeft(org)).resolves.toEqual({
        credits: 2,
        resetsAt: RESETS_AT,
      });
      expect(subscription.checkCredits).toHaveBeenCalledWith(org, 'ai_images');
    });
  });

  it('getMediaByPaths answers what the repository does', async () => {
    const { service, repository } = makeService();
    const rows = [{ id: 'media-1', path: 'https://media/a.png' }];
    repository.getMediaByPaths.mockResolvedValue(rows);

    await expect(
      service.getMediaByPaths('org-1', ['https://media/a.png'])
    ).resolves.toBe(rows);
    expect(repository.getMediaByPaths).toHaveBeenCalledWith('org-1', [
      'https://media/a.png',
    ]);
  });

  // resolveImage doesn't enforce credits on an install with no payment provider,
  // which checkCredits alone would read as a free plan with none.
  it('imageCreditsLeft has no limit with billing not configured', async () => {
    const initial = process.env.STRIPE_PUBLISHABLE_KEY;
    delete process.env.STRIPE_PUBLISHABLE_KEY;
    const { service, subscription } = makeService({ credits: 0 });

    await expect(service.imageCreditsLeft(org)).resolves.toEqual({
      credits: Infinity,
    });
    expect(subscription.checkCredits).not.toHaveBeenCalled();

    if (initial !== undefined) {
      process.env.STRIPE_PUBLISHABLE_KEY = initial;
    }
  });
});

// A brand's kit rides the same routes (spec 053, research R6 and R7): its
// images follow the user's own, which keep their numbers, and the improver is
// told which numbers are the brand's. Every refusal a brand adds comes before a
// credit exists, and a request without one is today's, call for call.
describe('with a brand', () => {
  const brand = 'brand-1';
  const prompt = 'قهوة مختصة في الرياض';
  const change = 'اجعل الخلفية بيضاء';

  // What each stored file holds, by path. The logo keeps its transparency, so
  // it can be told apart from the other images in the inputs; big is over the
  // bound and bad is no picture at all.
  const stored: Record<string, Buffer> = {};

  beforeAll(async () => {
    const jpeg = await picture(16, 16).jpeg().toBuffer();
    for (const id of ['a', 'b', 'c', 'd', 'shown', 'ex1', 'ex2', 'ex3']) {
      stored[`https://media/${id}`] = jpeg;
    }
    stored['https://media/logo'] = await picture(16, 16, 4).png().toBuffer();
    stored['https://media/bad'] = Buffer.from('not a picture');
  });

  beforeEach(() => {
    read.mockImplementation(async (path: string) => {
      if (path === 'https://media/big') {
        throw new MediaTooLargeError();
      }
      return stored[path];
    });
  });

  // Every image the cases name is in the library, so a lookup finds what it
  // asks for and only what it asks for decides the inputs.
  const library = [
    'a',
    'b',
    'c',
    'd',
    'shown',
    'logo',
    'ex1',
    'ex2',
    'ex3',
  ].map(row);

  // What kitFor answers: only the kit's images still in Media.
  const words = {
    colours: ['#B5542C', '#F4EDE4'],
    headingFont: 'Cairo',
    bodyFont: 'IBM Plex Sans Arabic',
  };
  const kit = (over: Partial<KitForImage> = {}): KitForImage => ({
    name: 'Rawda Florist',
    logoId: 'logo',
    examples: [
      { id: 'ex1', n: 1 },
      { id: 'ex2', n: 2 },
    ],
    ...words,
    ...over,
  });
  const empty = kit({
    logoId: undefined,
    examples: [],
    colours: [],
    headingFont: undefined,
    bodyFont: undefined,
  });

  // The limit the logo sets, for the person at the window and for Samy, who
  // asks the user
  const TOO_MANY =
    "With Rawda Florist's logo, only 3 of your images fit (2 when editing). Remove one, or pick No brand.";
  const TOO_MANY_FOR_SAMY =
    "With Rawda Florist's logo, only 3 of the user's images fit (2 when editing), so no image was made and no credit was spent. Ask which to keep, or whether to use no brand.";
  const GONE = 'That brand no longer exists. Pick another or No brand.';
  // kitFor's refusal of a brand deleted since it was picked, coded so the
  // window can say it in its own words
  const gone = () =>
    new HttpException({ message: GONE, code: 'brand_missing' }, 404);
  // The cap's body: the code and the brand it names, for the window to say
  const TOO_MANY_BODY = {
    message: TOO_MANY,
    code: 'brand_logo_place',
    brand: 'Rawda Florist',
  };

  // One of the kit's images that can't go along: over the bound, no picture,
  // or gone from Media since kitFor read the kit. Examples 1 and 2 were
  // deleted, so the first still in Media, the one that can't be decoded, is
  // the Brands page's third. Last, what its refusal names for the window: the
  // reason's code, the brand, the part of the kit and an example's number.
  const unusable: Array<
    [string, KitForImage, 404 | 422, string, Record<string, unknown>]
  > = [
    [
      'a logo over the bound',
      kit({ logoId: 'big' }),
      422,
      "Rawda Florist's logo is larger than 30 MB",
      { code: 'reference_too_large', brand: 'Rawda Florist', part: 'logo' },
    ],
    [
      'an example it cannot decode',
      kit({ logoId: undefined, examples: [{ id: 'bad', n: 3 }] }),
      422,
      "Rawda Florist's example post 3 can't be used because its file format isn't supported",
      {
        code: 'reference_unreadable',
        brand: 'Rawda Florist',
        part: 'example',
        n: 3,
      },
    ],
    [
      'a logo gone from Media',
      kit({ logoId: 'gone' }),
      404,
      "Rawda Florist's logo is no longer in the Media library",
      { code: 'reference_missing', brand: 'Rawda Florist', part: 'logo' },
    ],
  ];
  // The library has big and bad; gone is nowhere.
  const withUnusable = [...library, row('big'), row('bad')];

  // The pictures the improver sees with an example along: the logo keeps its
  // transparency, the example is a JPEG (stored above)
  const EXAMPLE = expect.objectContaining({ mime: 'image/jpeg' });
  const LOGO_AND_EXAMPLE = {
    logo: expect.objectContaining({ mime: 'image/png' }),
    example: EXAMPLE,
  };

  const mimes = (inputs: Array<{ mime: string }>) =>
    inputs.map((input) => input.mime);

  describe('a generation', () => {
    it("asks for the named brand's kit in the asking organization", async () => {
      const { service, brands } = makeService({
        openAi: openAi(),
        references: library,
        kit: kit(),
      });

      await generateWithPrompt(service, dto({ brand }));

      expect(brands.kitFor).toHaveBeenCalledTimes(1);
      expect(brands.kitFor).toHaveBeenCalledWith('org-1', brand);
    });

    // One example goes with each image (research R4). The window names none,
    // so it takes the first, and the brand says which by its number on the
    // Brands page.
    it("with none of the user's images, sends the logo and then the first example, from 1", async () => {
      const ai = openAi();
      const { service, repository } = makeService({
        openAi: ai,
        references: library,
        kit: kit(),
      });
      const request = dto({ brand });

      const prepared = await service.resolveImageWithPrompt(org, request);
      await drain(service.generateImageWithPrompt(org, request, prepared));

      expect(repository.getMediaByIds).toHaveBeenCalledWith('org-1', [
        'logo',
        'ex1',
      ]);
      expect(mimes(ai.editImageAtSize.mock.calls[0][2])).toEqual([
        'image/png',
        'image/jpeg',
      ]);
      expect(ai.generatePromptForPicture).toHaveBeenCalledWith(
        prompt,
        undefined,
        2,
        { logo: 1, examples: [2], ...words, pictures: LOGO_AND_EXAMPLE }
      );
      expect(prepared.brand).toEqual({
        name: 'Rawda Florist',
        block: { logo: 1, examples: [2], ...words },
        example: 1,
      });
    });

    // The improver, seeing the example, judged the post another kind (a
    // vacancy beside a programme post): the image model gets the logo alone,
    // so it can't copy the example's cards, people or products (the
    // 2026-11-12 renders).
    it('renders without the example when the improver judges the post another kind', async () => {
      const ai = openAi();
      ai.generatePromptForPicture.mockResolvedValue({
        prompt: 'a vacancy post',
        dropExample: true,
      });
      const { service, saveFile, charged } = makeService({
        openAi: ai,
        references: library,
        kit: kit(),
      });
      const request = dto({ brand });

      const prepared = await service.resolveImageWithPrompt(org, request);
      const frames = await drain(
        service.generateImageWithPrompt(org, request, prepared)
      );

      // Said in the last frame, for a caller that names what went along
      expect(frames).toEqual([
        { name: 'done', media: expect.anything(), exampleDropped: true },
      ]);
      expect(ai.editImageAtSize).toHaveBeenCalledTimes(1);
      const [text, , inputs] = ai.editImageAtSize.mock.calls[0];
      expect(text).toBe('a vacancy post');
      expect(inputs).toEqual([prepared.inputs[0]]);
      expect(mimes(inputs)).toEqual(['image/png']);
      expect(prepared.inputs).toHaveLength(2);
      expect(saveFile).toHaveBeenCalledTimes(1);
      expect(charged.value).toBe(true);
    });

    // Samy names the example it follows by its number on the Brands page.
    it('sends the example asked for by its number, and only it', async () => {
      const ai = openAi();
      const { service, repository } = makeService({
        openAi: ai,
        references: library,
        kit: kit({
          examples: [
            { id: 'ex1', n: 1 },
            { id: 'ex2', n: 2 },
            { id: 'ex3', n: 3 },
          ],
        }),
      });
      const request = dto({ brand });

      const prepared = await service.resolveImageWithPrompt(org, request, {
        example: 3,
      });
      await drain(service.generateImageWithPrompt(org, request, prepared));

      expect(repository.getMediaByIds).toHaveBeenCalledWith('org-1', [
        'logo',
        'ex3',
      ]);
      expect(ai.generatePromptForPicture).toHaveBeenCalledWith(
        prompt,
        undefined,
        2,
        { logo: 1, examples: [2], ...words, pictures: LOGO_AND_EXAMPLE }
      );
      expect(prepared.brand?.example).toBe(3);
    });

    it('with a kit of no examples, sends the logo alone and names no example', async () => {
      const ai = openAi();
      const { service, repository } = makeService({
        openAi: ai,
        references: library,
        kit: kit({ examples: [] }),
      });
      const request = dto({ brand });

      const prepared = await service.resolveImageWithPrompt(org, request);
      await drain(service.generateImageWithPrompt(org, request, prepared));

      expect(repository.getMediaByIds).toHaveBeenCalledWith('org-1', ['logo']);
      expect(ai.generatePromptForPicture).toHaveBeenCalledWith(
        prompt,
        undefined,
        1,
        { logo: 1, examples: [], ...words }
      );
      expect(prepared.brand).toStrictEqual({
        name: 'Rawda Florist',
        block: { logo: 1, examples: [], ...words },
      });
    });

    // The improver resolves "image 2" in the user's words, so their numbers
    // never shift (research R6).
    it("keeps the user's numbers: the logo follows their images and the examples step aside", async () => {
      const ai = openAi();
      const { service, repository } = makeService({
        openAi: ai,
        references: library,
        kit: kit(),
      });

      await generateWithPrompt(service, dto({ references: ['a', 'b'], brand }));

      expect(repository.getMediaByIds).toHaveBeenCalledWith('org-1', [
        'a',
        'b',
        'logo',
      ]);
      expect(mimes(ai.editImageAtSize.mock.calls[0][2])).toEqual([
        'image/jpeg',
        'image/jpeg',
        'image/png',
      ]);
      expect(ai.generatePromptForPicture).toHaveBeenCalledWith(
        prompt,
        undefined,
        3,
        { logo: 3, examples: [], ...words }
      );
    });

    it("takes 3 of the user's images, the logo taking the fourth place", async () => {
      const ai = openAi();
      const { service, repository, charged } = makeService({
        openAi: ai,
        references: library,
        kit: kit(),
      });

      await generateWithPrompt(
        service,
        dto({ references: ['a', 'b', 'c'], brand })
      );

      expect(repository.getMediaByIds).toHaveBeenCalledWith('org-1', [
        'a',
        'b',
        'c',
        'logo',
      ]);
      expect(ai.generatePromptForPicture).toHaveBeenCalledWith(
        prompt,
        undefined,
        4,
        { logo: 4, examples: [], ...words }
      );
      expect(charged.value).toBe(true);
    });

    // The logo is what takes the place, so a kit without one leaves the
    // user all four.
    it("takes 4 of the user's images when the kit has no logo", async () => {
      const ai = openAi();
      const { service, repository } = makeService({
        openAi: ai,
        references: library,
        kit: kit({ logoId: undefined }),
      });

      await generateWithPrompt(
        service,
        dto({ references: ['a', 'b', 'c', 'd'], brand })
      );

      expect(repository.getMediaByIds).toHaveBeenCalledWith('org-1', [
        'a',
        'b',
        'c',
        'd',
      ]);
      expect(ai.generatePromptForPicture).toHaveBeenCalledWith(
        prompt,
        undefined,
        4,
        { examples: [], ...words }
      );
    });

    // FR-012: kitFor answers only the images still in Media, and the rest of
    // the kit goes along without them. The first example still there goes,
    // and keeps its number on the Brands page.
    it("skips the kit's images deleted from Media and still makes the image", async () => {
      const ai = openAi();
      const { service, repository, saveFile, charged } = makeService({
        openAi: ai,
        references: library,
        // The logo and the first example were deleted.
        kit: kit({
          logoId: undefined,
          examples: [
            { id: 'ex2', n: 2 },
            { id: 'ex3', n: 3 },
          ],
        }),
      });
      const request = dto({ brand });

      const prepared = await service.resolveImageWithPrompt(org, request);
      await drain(service.generateImageWithPrompt(org, request, prepared));

      expect(repository.getMediaByIds).toHaveBeenCalledTimes(1);
      expect(repository.getMediaByIds).toHaveBeenCalledWith('org-1', ['ex2']);
      expect(ai.generatePromptForPicture).toHaveBeenCalledWith(
        prompt,
        undefined,
        1,
        { examples: [1], ...words, pictures: { example: EXAMPLE } }
      );
      expect(prepared.brand?.example).toBe(2);
      expect(saveFile).toHaveBeenCalledTimes(1);
      expect(charged.value).toBe(true);
    });

    it('with an empty kit, renders as it would with no brand', async () => {
      const ai = openAi();
      const { service, repository, brands } = makeService({
        openAi: ai,
        references: library,
        kit: empty,
      });

      await generateWithPrompt(service, dto({ brand }));

      expect(brands.kitFor).toHaveBeenCalledWith('org-1', brand);
      expect(repository.getMediaByIds).not.toHaveBeenCalled();
      expect(ai.generatePromptForPicture).toHaveBeenCalledWith(
        prompt,
        undefined,
        0,
        undefined
      );
      expect(ai.generateImageAtSize).toHaveBeenCalledWith(
        'an enhanced scene',
        '1024x1024'
      );
      expect(ai.editImageAtSize).not.toHaveBeenCalled();
    });

    it('without a brand, asks for no kit and asks the improver what it always has', async () => {
      const ai = openAi();
      const { service, repository, brands } = makeService({
        openAi: ai,
        references: library,
        kit: kit(),
      });

      await generateWithPrompt(service, dto({ references: ['a'] }));

      expect(brands.kitFor).not.toHaveBeenCalled();
      expect(repository.getMediaByIds).toHaveBeenCalledWith('org-1', ['a']);
      expect(ai.generatePromptForPicture).toHaveBeenCalledWith(
        prompt,
        undefined,
        1,
        undefined
      );
    });

    describe('refuses before any credit exists', () => {
      it("a fourth image of the user's beside the logo, naming the brand", async () => {
        const ai = openAi();
        const { service, repository, subscription } = makeService({
          openAi: ai,
          references: library,
          kit: kit(),
        });
        const request = dto({ references: ['a', 'b', 'c', 'd'], brand });

        const err = await generateWithPrompt(service, request).catch((e) => e);

        expect(err).toBeInstanceOf(HttpException);
        expect(err.getStatus()).toBe(400);
        expect(err.message).toBe(TOO_MANY);
        expect(err.getResponse()).toEqual(TOO_MANY_BODY);
        expect(repository.getMediaByIds).not.toHaveBeenCalled();
        expect(read).not.toHaveBeenCalled();
        expect(subscription.useCredit).not.toHaveBeenCalled();
        expect(ai.generatePromptForPicture).not.toHaveBeenCalled();
      });

      it("a brand that isn't one of the organization's live brands", async () => {
        const ai = openAi();
        const { service, repository, subscription } = makeService({
          openAi: ai,
          references: library,
          kit: gone(),
        });
        const request = dto({ references: ['a'], brand });

        const err = await generateWithPrompt(service, request).catch((e) => e);

        expect(err).toBeInstanceOf(HttpException);
        expect(err.getStatus()).toBe(404);
        expect(err.message).toBe(GONE);
        expect(err.getResponse()).toEqual({
          message: GONE,
          code: 'brand_missing',
        });
        expect(repository.getMediaByIds).not.toHaveBeenCalled();
        expect(read).not.toHaveBeenCalled();
        expect(subscription.useCredit).not.toHaveBeenCalled();
        expect(ai.generatePromptForPicture).not.toHaveBeenCalled();
      });

      // A kit image has no thumbnail, so its refusal names its part of the
      // kit, and carries no index the window would word as one of the user's
      // images: the reason's code goes with the brand, the part and an
      // example's number.
      it.each(unusable)(
        'for %s, naming its part of the kit',
        async (_case, answer, status, words, named) => {
          const { service, subscription } = makeService({
            openAi: openAi(),
            references: withUnusable,
            kit: answer,
          });

          const err = await generateWithPrompt(service, dto({ brand })).catch(
            (e) => e
          );

          expect(err).toBeInstanceOf(HttpException);
          expect(err.getStatus()).toBe(status);
          const message = `${words}. Replace it on the Brands page, or pick No brand.`;
          expect(err.message).toBe(message);
          expect(err.getResponse()).toEqual({ message, ...named });
          expect(subscription.useCredit).not.toHaveBeenCalled();
        }
      );

      it("for one of the user's images, by its number as without a brand", async () => {
        const { service } = makeService({
          openAi: openAi(),
          references: withUnusable,
          kit: kit(),
        });
        const request = dto({ references: ['a', 'big'], brand });

        const err = await generateWithPrompt(service, request).catch((e) => e);

        expect(err.getStatus()).toBe(422);
        expect(err.getResponse()).toEqual({
          message: 'Reference image 2 is larger than 30 MB.',
          code: 'reference_too_large',
          index: 2,
        });
      });
    });
  });

  // The image being changed already carries the brand's look, so an edit
  // takes the logo alone, after the images added to it.
  describe('an edit', () => {
    const edit = (over: Partial<Record<string, any>> = {}) =>
      ({
        imageId: 'shown',
        prompt: change,
        aspectRatio: 'portrait',
        brand,
        ...over,
      } as any);

    // The edit route's two steps, as the controller runs them.
    const editWith = async (service: MediaService, request: any) =>
      drain(
        service.editImageWithPrompt(
          org,
          request,
          await service.resolveImageEdit(org, request)
        )
      );

    it('sends the image, the images added to it, then the logo, and never the examples', async () => {
      const ai = openAi();
      const { service, repository, brands } = makeService({
        openAi: ai,
        references: library,
        kit: kit(),
      });

      await editWith(service, edit({ references: ['a'] }));

      expect(brands.kitFor).toHaveBeenCalledWith('org-1', brand);
      expect(repository.getMediaByIds).toHaveBeenCalledWith('org-1', [
        'shown',
        'a',
        'logo',
      ]);
      expect(mimes(ai.editImageAtSize.mock.calls[0][2])).toEqual([
        'image/jpeg',
        'image/jpeg',
        'image/png',
      ]);
      expect(ai.generateEditPrompt).toHaveBeenCalledWith(
        change,
        3,
        expect.objectContaining({ logo: 3, examples: [] })
      );
    });

    it('takes 2 images added to it, the logo taking the fourth place', async () => {
      const ai = openAi();
      const { service, repository } = makeService({
        openAi: ai,
        references: library,
        kit: kit(),
      });

      await editWith(service, edit({ references: ['a', 'b'] }));

      expect(repository.getMediaByIds).toHaveBeenCalledWith('org-1', [
        'shown',
        'a',
        'b',
        'logo',
      ]);
      expect(ai.generateEditPrompt).toHaveBeenCalledWith(
        change,
        4,
        expect.objectContaining({ logo: 4 })
      );
    });

    // Its improver reads only the logo's number, so without a logo nothing of
    // the kit goes along.
    it("renders as it would with no brand when the kit's logo is gone", async () => {
      const ai = openAi();
      const { service, repository } = makeService({
        openAi: ai,
        references: library,
        kit: kit({ logoId: undefined }),
      });

      await editWith(service, edit());

      expect(repository.getMediaByIds).toHaveBeenCalledWith('org-1', ['shown']);
      expect(ai.generateEditPrompt).toHaveBeenCalledWith(change, 1, undefined);
    });

    it('without a brand, asks for no kit and asks the improver what it always has', async () => {
      const ai = openAi();
      const { service, repository, brands } = makeService({
        openAi: ai,
        references: library,
        kit: kit(),
      });

      await editWith(service, edit({ references: ['a'], brand: undefined }));

      expect(brands.kitFor).not.toHaveBeenCalled();
      expect(repository.getMediaByIds).toHaveBeenCalledWith('org-1', [
        'shown',
        'a',
      ]);
      expect(ai.generateEditPrompt).toHaveBeenCalledWith(change, 2, undefined);
    });

    describe('refuses before any credit exists', () => {
      it('a third image added to it beside the logo, naming the brand', async () => {
        const ai = openAi();
        const { service, repository, subscription } = makeService({
          openAi: ai,
          references: library,
          kit: kit(),
        });
        const request = edit({ references: ['a', 'b', 'c'] });

        const err = await editWith(service, request).catch((e) => e);

        expect(err).toBeInstanceOf(HttpException);
        expect(err.getStatus()).toBe(400);
        expect(err.message).toBe(TOO_MANY);
        expect(err.getResponse()).toEqual(TOO_MANY_BODY);
        expect(repository.getMediaByIds).not.toHaveBeenCalled();
        expect(read).not.toHaveBeenCalled();
        expect(subscription.useCredit).not.toHaveBeenCalled();
      });

      it("a brand that isn't one of the organization's live brands", async () => {
        const { service, repository, subscription } = makeService({
          openAi: openAi(),
          references: library,
          kit: gone(),
        });

        const err = await editWith(service, edit()).catch((e) => e);

        expect(err.getStatus()).toBe(404);
        expect(err.message).toBe(GONE);
        expect(err.getResponse()).toEqual({
          message: GONE,
          code: 'brand_missing',
        });
        expect(repository.getMediaByIds).not.toHaveBeenCalled();
        expect(subscription.useCredit).not.toHaveBeenCalled();
      });

      it('a logo over the bound, naming it as the logo', async () => {
        const { service, subscription } = makeService({
          openAi: openAi(),
          references: withUnusable,
          kit: kit({ logoId: 'big' }),
        });
        const request = edit({ references: ['a'] });

        const err = await editWith(service, request).catch((e) => e);

        expect(err.getStatus()).toBe(422);
        expect(err.message).toBe(
          "Rawda Florist's logo is larger than 30 MB. Replace it on the Brands page, or pick No brand."
        );
        expect(err.getResponse()).toEqual({
          message:
            "Rawda Florist's logo is larger than 30 MB. Replace it on the Brands page, or pick No brand.",
          code: 'reference_too_large',
          brand: 'Rawda Florist',
          part: 'logo',
        });
        expect(subscription.useCredit).not.toHaveBeenCalled();
      });
    });
  });

  // Samy's route into the same code: the brand goes through, and the result
  // names it only when part of the kit went along, with the parts that went,
  // so Samy can say so.
  describe('generateImageFromLinks', () => {
    const link = (id: string) => `https://media/${id}`;

    it('passes the brand through and names it in the result', async () => {
      const ai = openAi();
      const { service, brands } = makeService({
        openAi: ai,
        file: 'https://media/made.jpg',
        references: library,
        kit: kit(),
      });
      const resolve = jest.spyOn(service, 'resolveImageWithPrompt');

      const made = await service.generateImageFromLinks(org, {
        prompt,
        aspectRatio: 'square',
        references: [link('a')],
        brand,
      });

      expect(resolve).toHaveBeenCalledWith(
        org,
        expect.objectContaining({ references: ['a'], brand }),
        { example: undefined }
      );
      expect(brands.kitFor).toHaveBeenCalledWith('org-1', brand);
      expect(ai.generatePromptForPicture).toHaveBeenCalledWith(
        prompt,
        undefined,
        2,
        { logo: 2, examples: [], ...words }
      );
      expect(made).toEqual({
        id: 'media-1',
        path: 'https://media/made.jpg',
        brand: 'Rawda Florist',
        kit: { logo: true, colours: true, fonts: true },
      });
    });

    // An edit's improver reads only the logo's number, so the colours and
    // fonts its block holds never reach the image.
    it('passes it through an edit, and names it when the logo went along', async () => {
      const { service } = makeService({
        openAi: openAi(),
        file: 'https://media/made.jpg',
        references: library,
        kit: kit(),
      });
      const resolve = jest.spyOn(service, 'resolveImageEdit');

      const made = await service.generateImageFromLinks(org, {
        prompt: change,
        aspectRatio: 'portrait',
        editOf: link('shown'),
        brand,
      });

      expect(resolve).toHaveBeenCalledWith(
        org,
        expect.objectContaining({ imageId: 'shown', brand })
      );
      expect(made).toEqual({
        id: 'media-1',
        path: 'https://media/made.jpg',
        brand: 'Rawda Florist',
        kit: { logo: true, colours: false, fonts: false },
      });
    });

    it('passes the example asked for on, and says which went in the result', async () => {
      const ai = openAi();
      const { service, repository } = makeService({
        openAi: ai,
        file: 'https://media/made.jpg',
        references: library,
        kit: kit(),
      });
      const resolve = jest.spyOn(service, 'resolveImageWithPrompt');

      const made = await service.generateImageFromLinks(org, {
        prompt,
        aspectRatio: 'square',
        brand,
        example: 2,
      });

      expect(resolve).toHaveBeenCalledWith(
        org,
        expect.objectContaining({ references: [], brand }),
        { example: 2 }
      );
      expect(repository.getMediaByIds).toHaveBeenCalledWith('org-1', [
        'logo',
        'ex2',
      ]);
      expect(ai.generatePromptForPicture).toHaveBeenCalledWith(
        prompt,
        undefined,
        2,
        { logo: 1, examples: [2], ...words, pictures: LOGO_AND_EXAMPLE }
      );
      expect(made).toStrictEqual({
        id: 'media-1',
        path: 'https://media/made.jpg',
        brand: 'Rawda Florist',
        kit: { logo: true, example: 2, colours: true, fonts: true },
      });
    });

    // An example the improver left out never reached the image model, so the
    // result names only what did (spec 056, FR-007; code review)
    it('names no example in the result when the improver left it out', async () => {
      const ai = openAi();
      ai.generatePromptForPicture.mockResolvedValue({
        prompt: 'a vacancy post',
        dropExample: true,
      });
      const { service } = makeService({
        openAi: ai,
        file: 'https://media/made.jpg',
        references: library,
        kit: kit(),
      });

      const made = await service.generateImageFromLinks(org, {
        prompt,
        aspectRatio: 'square',
        brand,
        example: 2,
      });

      expect(mimes(ai.editImageAtSize.mock.calls[0][2])).toEqual(['image/png']);
      expect(made).toStrictEqual({
        id: 'media-1',
        path: 'https://media/made.jpg',
        brand: 'Rawda Florist',
        kit: { logo: true, colours: true, fonts: true },
      });
    });

    it('says only the example went when the kit has no logo, colours or fonts', async () => {
      const { service } = makeService({
        openAi: openAi(),
        file: 'https://media/made.jpg',
        references: library,
        kit: kit({
          logoId: undefined,
          colours: [],
          headingFont: undefined,
          bodyFont: undefined,
        }),
      });

      const made = await service.generateImageFromLinks(org, {
        prompt,
        aspectRatio: 'square',
        brand,
      });

      expect(made).toStrictEqual({
        id: 'media-1',
        path: 'https://media/made.jpg',
        brand: 'Rawda Florist',
        kit: { logo: false, example: 1, colours: false, fonts: false },
      });
    });

    // The user's images and an edit take the examples' place, and with no
    // brand there is no kit: the number goes unused and unrefused. Beside the
    // user's images it must still be one of the kit's (review R4).
    it.each([
      [
        'no brand',
        { brand: undefined, references: [link('a')] },
        ['a'],
        undefined,
      ],
      [
        "the user's images",
        { references: [link('a')], example: 2 },
        ['a', 'logo'],
        { logo: true, colours: true, fonts: true },
      ],
      [
        'an edit',
        { editOf: link('shown') },
        ['shown', 'logo'],
        { logo: true, colours: false, fonts: false },
      ],
    ])(
      'ignores an example asked for with %s',
      async (_case, over, loaded, sent) => {
        const { service, repository } = makeService({
          openAi: openAi(),
          file: 'https://media/made.jpg',
          references: library,
          kit: kit(),
        });

        const made = await service.generateImageFromLinks(org, {
          prompt,
          aspectRatio: 'square',
          brand,
          example: 9,
          ...over,
        });

        expect(repository.getMediaByIds).toHaveBeenCalledWith('org-1', loaded);
        expect(made).toStrictEqual({
          id: 'media-1',
          path: 'https://media/made.jpg',
          ...(sent && { brand: 'Rawda Florist', kit: sent }),
        });
      }
    );

    // Samy names an example post by its number, but a kit image among its
    // references is still the kit's (T038 run 1): the logo goes once, as the
    // kit's, and an example post is the one to follow unless example names
    // another, so the example rule is used.
    describe("counts the kit's own images among the references as the kit", () => {
      // Last, the example passed on, then the one that went: with none
      // passed on, the first, as without the link.
      it.each([
        ['the logo', ['logo'], undefined, ['logo', 'ex1'], undefined, 1],
        ['an example post', ['ex2'], undefined, ['logo', 'ex2'], 2, 2],
        [
          'an example post, with example naming another',
          ['ex2'],
          1,
          ['logo', 'ex1'],
          1,
          1,
        ],
        [
          'the logo and an example post',
          ['logo', 'ex2'],
          undefined,
          ['logo', 'ex2'],
          2,
          2,
        ],
        // The first listed, not the kit's first among them (review R3)
        [
          'two example posts, the second first',
          ['ex2', 'ex1'],
          undefined,
          ['logo', 'ex2'],
          2,
          2,
        ],
      ])('%s', async (_case, given, example, loaded, passed, followed) => {
        const ai = openAi();
        const { service, repository } = makeService({
          openAi: ai,
          file: 'https://media/made.jpg',
          references: library,
          kit: kit(),
        });
        const resolve = jest.spyOn(service, 'resolveImageWithPrompt');

        const made = await service.generateImageFromLinks(org, {
          prompt,
          aspectRatio: 'square',
          references: given.map(link),
          brand,
          example,
        });

        expect(resolve).toHaveBeenCalledWith(
          org,
          expect.objectContaining({ references: [], brand }),
          { example: passed }
        );
        expect(repository.getMediaByIds).toHaveBeenCalledWith('org-1', loaded);
        expect(ai.generatePromptForPicture).toHaveBeenCalledWith(
          prompt,
          undefined,
          2,
          { logo: 1, examples: [2], ...words, pictures: LOGO_AND_EXAMPLE }
        );
        expect(made).toStrictEqual({
          id: 'media-1',
          path: 'https://media/made.jpg',
          brand: 'Rawda Florist',
          kit: { logo: true, example: followed, colours: true, fonts: true },
        });
      });

      it("keeps one of the user's images, and the logo goes once after it", async () => {
        const ai = openAi();
        const { service, repository } = makeService({
          openAi: ai,
          file: 'https://media/made.jpg',
          references: library,
          kit: kit(),
        });

        const made = await service.generateImageFromLinks(org, {
          prompt,
          aspectRatio: 'square',
          references: [link('a'), link('logo')],
          brand,
        });

        expect(repository.getMediaByIds).toHaveBeenCalledWith('org-1', [
          'a',
          'logo',
        ]);
        expect(ai.generatePromptForPicture).toHaveBeenCalledWith(
          prompt,
          undefined,
          2,
          { logo: 2, examples: [], ...words }
        );
        expect(made).toStrictEqual({
          id: 'media-1',
          path: 'https://media/made.jpg',
          brand: 'Rawda Florist',
          kit: { logo: true, colours: true, fonts: true },
        });
      });

      // The user's images take the examples' place (spec 053), so an example
      // link beside one of them goes as a reference, as before T047, and only
      // the logo goes as the kit's (review R1).
      it("keeps an example post beside one of the user's images as theirs, and the logo goes once after them", async () => {
        const ai = openAi();
        const { service, repository } = makeService({
          openAi: ai,
          file: 'https://media/made.jpg',
          references: library,
          kit: kit(),
        });
        const resolve = jest.spyOn(service, 'resolveImageWithPrompt');

        const made = await service.generateImageFromLinks(org, {
          prompt,
          aspectRatio: 'square',
          references: [link('a'), link('ex2'), link('logo')],
          brand,
        });

        expect(resolve).toHaveBeenCalledWith(
          org,
          expect.objectContaining({ references: ['a', 'ex2'], brand }),
          { example: undefined }
        );
        expect(repository.getMediaByIds).toHaveBeenCalledWith('org-1', [
          'a',
          'ex2',
          'logo',
        ]);
        expect(ai.generatePromptForPicture).toHaveBeenCalledWith(
          prompt,
          undefined,
          3,
          { logo: 3, examples: [], ...words }
        );
        expect(made).toStrictEqual({
          id: 'media-1',
          path: 'https://media/made.jpg',
          brand: 'Rawda Florist',
          kit: { logo: true, colours: true, fonts: true },
        });
      });

      it("refuses one of the user's images by its own link, after a kit image", async () => {
        const { service } = makeService({
          openAi: openAi(),
          references: withUnusable,
          kit: kit(),
        });

        const err = await service
          .generateImageFromLinks(org, {
            prompt,
            aspectRatio: 'square',
            references: [link('logo'), link('big')],
            brand,
          })
          .catch((e) => e);

        expect(err.getStatus()).toBe(422);
        expect(err.message).toBe(
          'The image https://media/big is larger than 30 MB, so no image was made and no credit was spent.'
        );
      });

      it("leaves them as the user's images with no brand", async () => {
        const { service, repository, brands } = makeService({
          openAi: openAi(),
          file: 'https://media/made.jpg',
          references: library,
          kit: kit(),
        });

        const made = await service.generateImageFromLinks(org, {
          prompt,
          aspectRatio: 'square',
          references: [link('logo'), link('ex2')],
        });

        expect(brands.kitFor).not.toHaveBeenCalled();
        expect(repository.getMediaByIds).toHaveBeenCalledWith('org-1', [
          'logo',
          'ex2',
        ]);
        expect(made).toStrictEqual({
          id: 'media-1',
          path: 'https://media/made.jpg',
        });
      });
    });

    // Worded for Samy, as the edit limit is, with the numbers it can use.
    describe('refuses an example post that is not in Media, before any credit', () => {
      it.each([
        [
          'one the kit lost',
          [
            { id: 'ex1', n: 1 },
            { id: 'ex3', n: 3 },
          ],
          'Rawda Florist has no example post 2 now, so no image was made and no credit was spent. Its example posts are 1, 3: use one of them, or leave example out for the first.',
        ],
        [
          'a kit with none left',
          [],
          'Rawda Florist has no example posts now, so no image was made and no credit was spent. Make it without example, and tell the user they can add example posts on the Brands page.',
        ],
      ])('%s', async (_case, examples, words) => {
        const ai = openAi();
        const { service, repository, subscription } = makeService({
          openAi: ai,
          references: library,
          kit: kit({ examples }),
        });

        const err = await service
          .generateImageFromLinks(org, {
            prompt,
            aspectRatio: 'square',
            brand,
            example: 2,
          })
          .catch((e) => e);

        expect(err).toBeInstanceOf(HttpException);
        expect(err.getStatus()).toBe(400);
        expect(err.message).toBe(words);
        expect(err.getResponse()).toBe(words);
        expect(repository.getMediaByIds).not.toHaveBeenCalled();
        expect(read).not.toHaveBeenCalled();
        expect(subscription.useCredit).not.toHaveBeenCalled();
        expect(ai.generatePromptForPicture).not.toHaveBeenCalled();
      });
    });

    // Checked even when the user's images take the example's place, so a
    // wrong number is never ignored without a word (review R4).
    it("refuses an example post that is not in Media beside the user's images, before any credit", async () => {
      const ai = openAi();
      const { service, repository, subscription } = makeService({
        openAi: ai,
        references: library,
        kit: kit(),
      });

      const err = await service
        .generateImageFromLinks(org, {
          prompt,
          aspectRatio: 'square',
          references: [link('a')],
          brand,
          example: 3,
        })
        .catch((e) => e);

      expect(err).toBeInstanceOf(HttpException);
      expect(err.getStatus()).toBe(400);
      expect(err.message).toBe(
        'Rawda Florist has no example post 3 now, so no image was made and no credit was spent. Its example posts are 1, 2: use one of them, or leave example out for the first.'
      );
      expect(repository.getMediaByIds).not.toHaveBeenCalled();
      expect(read).not.toHaveBeenCalled();
      expect(subscription.useCredit).not.toHaveBeenCalled();
      expect(ai.generatePromptForPicture).not.toHaveBeenCalled();
    });

    it.each([
      ['a generation with an empty kit', { answer: empty, editOf: undefined }],
      [
        'an edit with no logo in the kit',
        { answer: kit({ logoId: undefined }), editOf: link('shown') },
      ],
    ])("doesn't name the brand for %s", async (_case, { answer, editOf }) => {
      const { service } = makeService({
        openAi: openAi(),
        file: 'https://media/made.jpg',
        references: library,
        kit: answer,
      });

      const made = await service.generateImageFromLinks(org, {
        prompt,
        aspectRatio: 'square',
        editOf,
        brand,
      });

      expect(made).toStrictEqual({
        id: 'media-1',
        path: 'https://media/made.jpg',
      });
    });

    // Worded as the edit limit is, for Samy to ask which to keep.
    it.each([
      ['a generation', undefined, ['a', 'b', 'c', 'd']],
      ['an edit', link('shown'), ['a', 'b', 'c']],
    ])(
      'words the refusal for too many images in %s for Samy, with no credit',
      async (_case, editOf, references) => {
        const { service, subscription } = makeService({
          openAi: openAi(),
          references: library,
          kit: kit(),
        });

        const err = await service
          .generateImageFromLinks(org, {
            prompt,
            aspectRatio: 'square',
            editOf,
            references: references.map(link),
            brand,
          })
          .catch((e) => e);

        expect(err).toBeInstanceOf(HttpException);
        expect(err.getStatus()).toBe(400);
        expect(err.message).toBe(TOO_MANY_FOR_SAMY);
        expect(err.getResponse()).toBe(TOO_MANY_FOR_SAMY);
        expect(subscription.useCredit).not.toHaveBeenCalled();
      }
    );

    // The brand chip's brand, deleted since the message was sent: Samy is
    // handed kitFor's words as they are.
    it("refuses a brand deleted since it was picked in kitFor's words, with no credit", async () => {
      const { service, subscription } = makeService({
        openAi: openAi(),
        references: library,
        kit: gone(),
      });

      const err = await service
        .generateImageFromLinks(org, {
          prompt,
          aspectRatio: 'square',
          references: [link('a')],
          brand,
        })
        .catch((e) => e);

      expect(err).toBeInstanceOf(HttpException);
      expect(err.getStatus()).toBe(404);
      expect(err.message).toBe(GONE);
      expect(subscription.useCredit).not.toHaveBeenCalled();
    });

    // The kit's images aren't among Samy's links, so Samy is told which part
    // of whose kit it is and what the user can do.
    it.each(unusable)(
      'refuses %s naming its part of the kit, with no credit',
      async (_case, answer, status, words) => {
        const { service, subscription } = makeService({
          openAi: openAi(),
          references: withUnusable,
          kit: answer,
        });

        const err = await service
          .generateImageFromLinks(org, {
            prompt,
            aspectRatio: 'square',
            brand,
          })
          .catch((e) => e);

        expect(err).toBeInstanceOf(HttpException);
        expect(err.getStatus()).toBe(status);
        const message = `${words}, so no image was made and no credit was spent. Tell the user to replace it on the Brands page, or ask whether to make the image with no brand.`;
        expect(err.message).toBe(message);
        expect(err.getResponse()).toBe(message);
        expect(subscription.useCredit).not.toHaveBeenCalled();
      }
    );

    it("refuses one of the user's images by its link, as without a brand", async () => {
      const { service } = makeService({
        openAi: openAi(),
        references: withUnusable,
        kit: kit(),
      });

      const err = await service
        .generateImageFromLinks(org, {
          prompt,
          aspectRatio: 'square',
          references: [link('a'), link('big')],
          brand,
        })
        .catch((e) => e);

      expect(err.getStatus()).toBe(422);
      expect(err.message).toBe(
        'The image https://media/big is larger than 30 MB, so no image was made and no credit was spent.'
      );
    });
  });
});

describe('image credit enforcement', () => {
  // Read once at collection time, restored after every case: the gate is an
  // env var, and a test that leaves it set decides the outcome of the next one.
  const initial = process.env.STRIPE_PUBLISHABLE_KEY;
  const billing = (enabled: boolean) => {
    if (enabled) {
      process.env.STRIPE_PUBLISHABLE_KEY = 'pk_test_billing_on';
      return;
    }
    delete process.env.STRIPE_PUBLISHABLE_KEY;
  };

  afterEach(() => {
    if (initial === undefined) {
      delete process.env.STRIPE_PUBLISHABLE_KEY;
      return;
    }
    process.env.STRIPE_PUBLISHABLE_KEY = initial;
  });

  describe('with the allowance exhausted', () => {
    beforeEach(() => billing(true));

    // The refusal has to land before the credit row exists and before the
    // renderer is asked for anything: an org with nothing left must cost
    // neither a credit nor a generation.
    it('refuses generateImage without touching the renderer or a credit', async () => {
      const ai = openAi();
      const { service, subscription, charged } = makeService({
        credits: 0,
        openAi: ai,
      });

      await expect(
        service.generateImage('a pomegranate', org)
      ).rejects.toBeInstanceOf(SubscriptionException);

      expect(subscription.checkCredits).toHaveBeenCalledWith(org, 'ai_images');
      expect(subscription.useCredit).not.toHaveBeenCalled();
      expect(ai.generateImage).not.toHaveBeenCalled();
      expect(charged.value).toBe(false);
    });

    // The image route's pre-flight, awaited before its stream opens: the
    // refusal must still be a real 402, so nothing may have run by then.
    it('refuses resolveImageWithPrompt without touching OpenAI or a credit', async () => {
      const ai = openAi();
      const { service, subscription, charged } = makeService({
        credits: 0,
        openAi: ai,
      });

      await expect(
        service.resolveImageWithPrompt(org, dto())
      ).rejects.toBeInstanceOf(SubscriptionException);

      expect(subscription.checkCredits).toHaveBeenCalledWith(org, 'ai_images');
      expect(subscription.useCredit).not.toHaveBeenCalled();
      for (const method of Object.values(ai)) {
        expect(method).not.toHaveBeenCalled();
      }
      expect(charged.value).toBe(false);
    });

    // The allowance is checked before any reference is looked up or read: an
    // organization with nothing left must not cost four storage reads either.
    it('refuses before looking up or reading a single reference', async () => {
      const { service, repository } = makeService({
        credits: 0,
        openAi: openAi(),
        references: [{ id: 'a', path: 'https://media/a' }],
      });

      await expect(
        service.resolveImageWithPrompt(org, dto({ references: ['a'] }))
      ).rejects.toBeInstanceOf(SubscriptionException);

      expect(repository.getMediaByIds).not.toHaveBeenCalled();
      expect(read).not.toHaveBeenCalled();
    });

    // FR-016: an edit is refused exactly as a generation is, before the image
    // it edits is looked up or read.
    it('refuses resolveImageEdit before looking up or reading the image', async () => {
      const { service, repository, subscription } = makeService({
        credits: 0,
        openAi: openAi(),
        references: [{ id: 'a', path: 'https://media/a' }],
      });

      await expect(
        service.resolveImageEdit(org, {
          imageId: 'a',
          prompt: 'make the background plain white',
          aspectRatio: 'square',
        })
      ).rejects.toBeInstanceOf(SubscriptionException);

      expect(repository.getMediaByIds).not.toHaveBeenCalled();
      expect(read).not.toHaveBeenCalled();
      expect(subscription.useCredit).not.toHaveBeenCalled();
    });

    // generationError normalises anything the render throws, and it passes an
    // HttpException through untouched — so the 402 must survive as itself
    // rather than arriving as a generic 500 the billing dialog cannot read.
    it('keeps the refusal a 402 rather than a generation failure', async () => {
      const { service } = makeService({ credits: 0, openAi: openAi() });

      const err = await service.generateImage('a pomegranate', org).catch((e) => e);

      expect(err.getStatus()).toBe(402);
    });
  });

  describe('with credits remaining', () => {
    beforeEach(() => billing(true));

    it('generates and charges as before', async () => {
      const ai = openAi();
      const { service, subscription, charged } = makeService({ openAi: ai });

      await expect(
        service.generateImage('a pomegranate', org)
      ).resolves.toEqual({ output: 'LEGACYB64', creditId: 'credit-1' });

      expect(ai.generateImage).toHaveBeenCalledWith('a pomegranate');
      expect(subscription.useCredit).toHaveBeenCalledWith(
        org,
        'ai_images',
        expect.any(Function)
      );
      expect(charged.value).toBe(true);
    });

    // Charge-on-success: the pre-flight admits the render, but a render that
    // never delivers must still leave the allowance where it was.
    it('leaves the allowance alone when the render fails', async () => {
      const ai = openAi();
      ai.generateImage.mockRejectedValue(new Error('socket hang up'));
      const { service, charged } = makeService({ openAi: ai });

      const err = await service
        .generateImage('a pomegranate', org)
        .catch((e) => e);

      expect(err).toBeInstanceOf(HttpException);
      expect(err.getStatus()).toBe(500);
      expect(charged.value).toBe(false);
    });
  });

  // Self-hosted deployments have no payment provider, so there is no allowance
  // to spend down — the balance is not even consulted, and generation stays
  // unlimited exactly as it is today. Usage is still recorded.
  describe('with billing not configured', () => {
    beforeEach(() => billing(false));

    it('never consults the allowance for generateImage', async () => {
      const { service, subscription, charged } = makeService({
        credits: 0,
        openAi: openAi(),
      });

      await expect(
        service.generateImage('a pomegranate', org)
      ).resolves.toEqual({ output: 'LEGACYB64', creditId: 'credit-1' });

      expect(subscription.checkCredits).not.toHaveBeenCalled();
      expect(charged.value).toBe(true);
    });

    it('never consults the allowance for generateImageWithPrompt', async () => {
      const { service, subscription } = makeService({
        credits: 0,
        openAi: openAi(),
      });

      await expect(generateWithPrompt(service)).resolves.toEqual([
        expect.objectContaining({ name: 'done' }),
      ]);

      expect(subscription.checkCredits).not.toHaveBeenCalled();
    });
  });
});

// Every credit refusal quotes the window the balance was read against, so the
// date the customer is shown cannot disagree with the call that refused them.
describe('every credit refusal carries its reset date', () => {
  // Only the image path is gated on the payment provider; set it for all three
  // so the table stays one case per throw site.
  const initial = process.env.STRIPE_PUBLISHABLE_KEY;
  beforeEach(() => {
    process.env.STRIPE_PUBLISHABLE_KEY = 'pk_test_billing_on';
  });
  afterEach(() => {
    if (initial === undefined) {
      delete process.env.STRIPE_PUBLISHABLE_KEY;
      return;
    }
    process.env.STRIPE_PUBLISHABLE_KEY = initial;
  });

  const refusals: [string, (service: MediaService) => Promise<unknown>][] = [
    ['resolveVideo', (service) => service.resolveVideo(org, body())],
    [
      'generateVideoAllowed',
      (service) => service.generateVideoAllowed(org, 'veo3'),
    ],
    ['generateImage', (service) => service.generateImage('a pomegranate', org)],
  ];

  it.each(refusals)('%s', async (_path, refuse) => {
    const { service } = makeService({
      credits: 0,
      video: oneShotVideo(),
      openAi: openAi(),
    });

    const err = await refuse(service).catch((e) => e);

    expect(err).toBeInstanceOf(SubscriptionException);
    expect(err.getResponse()).toMatchObject({ resetsAt: RESETS_AT });
  });
});

// The public API's media list and Samy's media tool read the library through
// this call with three arguments, and both must answer exactly what they answer
// today: the media library's tile image is never added here (spec 057, Rule 3,
// FR-055, FR-056, SC-008).
describe('getMedia, as the public API and Samy read it', () => {
  const library = () => ({
    pages: 1,
    results: [
      {
        id: 'media-1',
        name: 'logo.png',
        originalName: 'logo.png',
        path: 'https://media/logo.png',
        thumbnail: null,
        alt: null,
        thumbnailTimestamp: null,
        createdAt: new Date('2026-11-10T12:00:00.000Z'),
      },
      {
        id: 'media-2',
        name: 'clip.mp4',
        originalName: 'clip.mp4',
        path: 'https://media/clip.mp4',
        thumbnail: 'https://media/clip-cover.png',
        alt: null,
        thumbnailTimestamp: 1200,
        createdAt: new Date('2026-11-10T12:00:00.000Z'),
      },
    ],
  });

  it('passes the three arguments through and answers the repository unchanged', async () => {
    const { service, repository } = makeService({ library: library() });
    // A storage that has a tile image of its own for every file.
    const tileImage = jest.fn().mockReturnValue('https://tiles/other.webp');
    (service as any).storage.tileImage = tileImage;

    const answer = await service.getMedia('org-1', 2, 'logo');

    expect(repository.getMedia.mock.calls).toStrictEqual([
      ['org-1', 2, 'logo'],
    ]);
    expect(answer).toStrictEqual(library());
    expect(tileImage).not.toHaveBeenCalled();
  });
});

// The Media library's own reads (spec 057, research R7, R10). Unlike getMedia
// above, its page adds a tile image to a row whose storage has one other than
// the file itself; the month reads refuse a range no month spans before any
// query; a bulk delete answers nothing and leaves the files in storage (Rules
// 3, 7, 12; FR-013 to FR-015, FR-039, FR-040, FR-057).
describe('getLibraryPage, as the Media library reads a page', () => {
  const row = (id: string, path: string) => ({
    id,
    name: id,
    originalName: id,
    path,
    thumbnail: null,
    alt: null,
    thumbnailTimestamp: null,
    createdAt: new Date('2026-11-10T12:00:00.000Z'),
  });
  const library = () => ({
    pages: 3,
    results: [
      row('media-1', 'https://media/clip.mp4'),
      row('media-2', 'https://media/CLIP.MP4'),
      row('media-3', 'https://media/a.mp4?v=1'),
      row('media-4', 'https://media/logo.png'),
      row('media-5', 'https://elsewhere/photo.jpg'),
    ],
  });
  // A storage with a tile image for its own files only: a file stored
  // anywhere else answers its own path, as CloudflareStorage does.
  const withTiles = () => {
    const made = makeService({ library: library() });
    const tileImage = jest.fn((path: string) =>
      path.startsWith('https://media/') ? `https://tiles/${path}` : path
    );
    (made.service as any).storage.tileImage = tileImage;
    return { ...made, tileImage };
  };
  const query = {
    page: 2,
    search: 'x',
    type: 'video' as const,
    sort: 'oldest' as const,
  };

  it('asks the repository for the page with its type and sort', async () => {
    const { service, repository } = withTiles();

    await service.getLibraryPage('org-1', query);

    expect(repository.getMedia.mock.calls).toStrictEqual([
      ['org-1', 2, 'x', { type: 'video', sort: 'oldest' }],
    ]);
  });

  it('asks for a video tile when .mp4 is anywhere in the address, in any case', async () => {
    const { service, tileImage } = withTiles();

    await service.getLibraryPage('org-1', query);

    expect(tileImage.mock.calls).toStrictEqual([
      ['https://media/clip.mp4', 'video'],
      ['https://media/CLIP.MP4', 'video'],
      ['https://media/a.mp4?v=1', 'video'],
      ['https://media/logo.png', 'image'],
      ['https://elsewhere/photo.jpg', 'image'],
    ]);
  });

  it('adds a tile image only where it differs from the path', async () => {
    const { service } = withTiles();

    const answer = await service.getLibraryPage('org-1', query);

    expect(answer.pages).toBe(3);
    expect(answer.results.slice(0, 4)).toStrictEqual(
      library()
        .results.slice(0, 4)
        .map((media) => ({
          ...media,
          tileImage: `https://tiles/${media.path}`,
        }))
    );
    // The file stored elsewhere comes back as the repository answered it.
    expect('tileImage' in answer.results[4]).toBe(false);
    expect(answer.results[4]).toStrictEqual(library().results[4]);
  });
});

describe('countMonth and monthIds, as the Media library reads a month', () => {
  const DAY = 24 * 60 * 60 * 1000;
  // A month in the user's timezone starts at a local midnight, not UTC's.
  const FROM = '2026-11-01T04:00:00.000Z';
  const range = (days: number) => ({
    from: FROM,
    to: new Date(Date.parse(FROM) + days * DAY).toISOString(),
    search: 'x',
    type: 'video' as const,
  });

  describe.each([
    ['countMonth', 'countMediaInRange'],
    ['monthIds', 'getMediaIdsInRange'],
  ] as const)('%s', (method, read) => {
    it.each([
      ['ends where it starts', 0],
      ['ends before it starts', -1],
      ['is 33 days long', 33],
    ])('refuses a range that %s, before any query', async (_, days) => {
      const { service, repository } = makeService();

      await expect(service[method]('org-1', range(days))).rejects.toThrow(
        BadRequestException
      );
      expect(repository[read]).not.toHaveBeenCalled();
    });

    it.each([31, 32])('reads a range of %i days', async (days) => {
      const { service, repository } = makeService();

      await service[method]('org-1', range(days));

      expect(repository[read].mock.calls).toStrictEqual([
        ['org-1', range(days)],
      ]);
    });
  });

  it('countMonth answers the count', async () => {
    const { service, repository } = makeService();
    repository.countMediaInRange.mockResolvedValue(23);

    const answer = await service.countMonth('org-1', range(30));

    expect(answer).toStrictEqual({ count: 23 });
  });

  it('monthIds answers the ids', async () => {
    const { service, repository } = makeService();
    repository.getMediaIdsInRange.mockResolvedValue(['media-1', 'media-2']);

    const answer = await service.monthIds('org-1', range(30));

    expect(answer).toStrictEqual({ ids: ['media-1', 'media-2'] });
  });
});

describe('deleteManyMedia, as the Media library deletes a selection', () => {
  it('deletes the ids through the repository and answers nothing', async () => {
    const { service, repository } = makeService();
    // Whatever the write answers, the route answers no body (Rule 12).
    repository.deleteManyMedia.mockResolvedValue({ count: 2 });
    const removeFile = jest.fn();
    (service as any).storage.removeFile = removeFile;
    const ids = ['media-1', 'media-2'];

    const answer = await service.deleteManyMedia('org-1', ids);

    expect(answer).toBeUndefined();
    expect(repository.deleteManyMedia.mock.calls).toStrictEqual([
      ['org-1', ids],
    ]);
    // Posts that use the files keep them (FR-057).
    expect(removeFile).not.toHaveBeenCalled();
  });
});

// A credit is linked to the media it paid for, for the usage table only: a
// failure to link is logged and hides nothing of what the credit already paid.
describe('the credit linked to the media it paid for', () => {
  const twoPhaseVideo = () => ({
    trial: true,
    instance: {
      create: jest.fn(async function* () {
        yield { name: 'progress', percent: 50 };
        yield { name: 'done', url: 'https://provider/raw.mp4' };
      }),
    },
  });

  const logged = () =>
    jest.spyOn(console, 'error').mockImplementation(() => undefined);

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const cases = [
    [
      'an image render',
      (service: MediaService) => generateWithPrompt(service),
      () => ({ openAi: openAi() }),
    ],
    [
      'a one-shot video',
      (service: MediaService, video: any) =>
        drain(service.processVideo(org, body(), video)),
      () => ({ video: oneShotVideo() }),
    ],
    [
      'a two-phase video',
      (service: MediaService, video: any) =>
        drain(service.createVideo(org, body(), video)),
      () => ({ video: twoPhaseVideo() }),
    ],
  ] as const;

  describe.each(cases)('%s', (_name, run, setup) => {
    it('links the credit it spent to the saved media', async () => {
      const over = setup() as any;
      const { service, subscription } = makeService(over);

      await run(service, over.video);

      expect(subscription.linkCreditsToMedia).toHaveBeenCalledTimes(1);
      expect(subscription.linkCreditsToMedia).toHaveBeenCalledWith(
        'org-1',
        ['credit-1'],
        'media-1'
      );
    });

    it('logs a link that fails and still answers the saved media', async () => {
      const over = setup() as any;
      const { service, subscription } = makeService(over);
      subscription.linkCreditsToMedia.mockRejectedValue(new Error('db down'));
      const log = logged();

      const frames = await run(service, over.video);

      expect(log).toHaveBeenCalledTimes(1);
      expect(frames[frames.length - 1]).toEqual({
        name: 'done',
        media: expect.objectContaining({ id: 'media-1' }),
      });
    });
  });

  it('yields the one-shot video\'s done frame only after the work, on one credit', async () => {
    const video = oneShotVideo();
    const { service, subscription, saveFile } = makeService({ video });
    const order: string[] = [];
    video.instance.process.mockImplementation(async () => {
      order.push('render');
      return 'https://provider/raw.mp4';
    });
    saveFile.mockImplementation(async () => {
      order.push('save');
      return { id: 'media-1' } as any;
    });
    subscription.linkCreditsToMedia.mockImplementation(async () => {
      order.push('link');
    });

    for await (const frame of service.processVideo(org, body(), video as any)) {
      order.push(frame.name);
    }

    expect(order).toEqual(['render', 'save', 'link', 'done']);
    expect(subscription.useCredit).toHaveBeenCalledTimes(1);
  });
});
