// The storage client and the signer are the doubles: each case makes the
// storage call fail. The factory the module loads drags in the storage
// providers; none of that code runs here.
const mockSend = jest.fn();
const mockGetSignedUrl = jest.fn();
jest.mock('@aws-sdk/client-s3', () => ({
  ...jest.requireActual('@aws-sdk/client-s3'),
  S3Client: class {
    send = mockSend;
  },
}));
jest.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: (...args: unknown[]) => mockGetSignedUrl(...args),
}));
jest.mock('@gitroom/nestjs-libraries/upload/upload.factory', () => ({
  UploadFactory: { createStorage: () => ({}), processorEnabled: () => false },
}));
jest.mock('@gitroom/nestjs-libraries/redis/redis.service', () => {
  const data = new Map<string, string>();
  return {
    ioRedis: {
      get: async (key: string) => data.get(key) ?? null,
      set: async (key: string, value: string) => data.set(key, value),
      flushall: async () => data.clear(),
    },
  };
});

import {
  abortMultipartUpload,
  completeMultipartUpload,
  createMultipartUpload,
  listParts,
  prepareUploadParts,
  signPart,
} from './r2.uploader';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';

type Handler = (req: any, res: any, orgId: string) => Promise<unknown>;

// The name createMultipartUpload gives a file: 20 letters and digits
const KEY = 'abcdefghij0123456789.png';

const answer = async (handler: Handler, body: object, orgId = 'org-1') => {
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  await handler({ body }, res, orgId);
  return res;
};

// Starts an upload as the organization, so the later steps know whose it is
const start = async (orgId: string) => {
  mockSend.mockResolvedValueOnce({ UploadId: 'upload-1', Key: KEY });
  const res = await answer(
    createMultipartUpload,
    { file: { name: 'photo.png' }, fileHash: 'hash' },
    orgId
  );
  const { Key } = mockSend.mock.calls[0][0].input;
  mockSend.mockClear();
  return { key: Key as string, uploadId: res.json.mock.calls[0][0].uploadId };
};

// The upload routes are open to every signed-in user, and the storage error
// names the bucket, the key and the request ids.
describe('r2.uploader, a storage failure', () => {
  const failure = Object.assign(new Error('The upload does not exist'), {
    Code: 'NoSuchUpload',
    Bucket: 'sharek-bucket',
    $metadata: { requestId: 'request-1' },
  });
  let upload: { key: string; uploadId: string };

  beforeEach(async () => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    upload = await start('org-1');
    mockSend.mockRejectedValue(failure);
    mockGetSignedUrl.mockRejectedValue(failure);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    mockSend.mockReset();
    mockGetSignedUrl.mockReset();
    await ioRedis.flushall();
  });

  it.each([
    [
      'prepareUploadParts',
      prepareUploadParts,
      () => ({ partData: { ...upload, parts: [{ number: 1 }] } }),
    ],
    ['listParts', listParts, () => upload],
    [
      'completeMultipartUpload',
      completeMultipartUpload,
      () => ({ ...upload, parts: [] }),
    ],
    ['abortMultipartUpload', abortMultipartUpload, () => upload],
  ] as [string, Handler, () => object][])(
    '%s answers 500 without the error itself',
    async (_name, handler, body) => {
      const res = await answer(handler, body());

      expect(res.status).toHaveBeenCalledWith(500);
      // createMultipartUpload's answer to the same failure
      expect(res.json).toHaveBeenCalledWith({ source: { status: 500 } });
    }
  );
});

// A step that reaches the storage without an upload id or a part number is a
// plain write, read or delete of the key, so every step checks what it is sent
// before it asks the storage anything.
describe('r2.uploader, the steps after an upload was started', () => {
  const steps: [string, Handler, (fields: object) => object][] = [
    [
      'prepareUploadParts',
      prepareUploadParts,
      (fields) => ({ partData: { ...fields, parts: [{ number: 1 }] } }),
    ],
    ['listParts', listParts, (fields) => fields],
    [
      'completeMultipartUpload',
      completeMultipartUpload,
      (fields) => ({ ...fields, parts: [{ PartNumber: 1, ETag: 'tag' }] }),
    ],
    ['abortMultipartUpload', abortMultipartUpload, (fields) => fields],
    ['signPart', signPart, (fields) => ({ ...fields, partNumber: '1' })],
  ];

  const refused = (res: { status: jest.Mock; json: jest.Mock }) => {
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ message: 'Invalid upload.' });
    expect(mockSend).not.toHaveBeenCalled();
    expect(mockGetSignedUrl).not.toHaveBeenCalled();
  };

  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    mockGetSignedUrl.mockResolvedValue('https://storage.example/signed');
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    mockSend.mockReset();
    mockGetSignedUrl.mockReset();
    await ioRedis.flushall();
  });

  describe.each(steps)('%s', (_name, handler, body) => {
    it('refuses an upload another organization started', async () => {
      const upload = await start('org-2');

      refused(await answer(handler, body(upload), 'org-1'));
    });

    it('refuses a file nobody is uploading', async () => {
      refused(await answer(handler, body({ key: KEY, uploadId: 'upload-1' })));
    });

    it.each([undefined, '', 1])(
      'refuses the upload id %p',
      async (uploadId) => {
        const { key } = await start('org-1');

        refused(await answer(handler, body({ key, uploadId })));
      }
    );

    // Remembered for the organization, so only the shape can refuse them
    it.each(['photo.png', `../${KEY}`, 'abcdefghij0123456789.exe'])(
      'refuses the key %s, which the uploader never makes',
      async (key) => {
        await ioRedis.set(`upload:${key}`, 'org-1');

        refused(await answer(handler, body({ key, uploadId: 'upload-1' })));
      }
    );
  });

  it.each([0, 10001, 1.5, undefined])(
    'prepareUploadParts refuses the part number %p',
    async (number) => {
      const upload = await start('org-1');

      refused(
        await answer(prepareUploadParts, {
          partData: { ...upload, parts: [{ number }] },
        })
      );
    }
  );

  it.each([undefined, '0', 'x'])(
    'signPart refuses the part number %p',
    async (partNumber) => {
      const upload = await start('org-1');

      refused(await answer(signPart, { ...upload, partNumber }));
    }
  );

  it('signs the parts of the organization’s own upload', async () => {
    const upload = await start('org-1');

    const prepared = await answer(prepareUploadParts, {
      partData: { ...upload, parts: [{ number: 1 }] },
    });
    const signed = await answer(signPart, { ...upload, partNumber: '1' });

    expect(prepared.json).toHaveBeenCalledWith({
      presignedUrls: { 1: 'https://storage.example/signed' },
    });
    expect(signed.status).toHaveBeenCalledWith(200);
  });
});
