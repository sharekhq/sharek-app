// posthog-node is the transport; a double stands in for it so each case can
// choose what the client does.
const mockPostHogConstructor = jest.fn();
const mockCapture = jest.fn();
const mockCaptureImmediate = jest.fn();
const mockOn = jest.fn();
jest.mock('posthog-node', () => ({
  PostHog: class {
    constructor(...args: unknown[]) {
      mockPostHogConstructor(...args);
    }
    capture = mockCapture;
    captureImmediate = mockCaptureImmediate;
    on = mockOn;
  },
}));

import {
  TrackService,
  accountPerson,
  deletedAccountPerson,
} from './track.service';
import { TrackEnum } from '@gitroom/nestjs-libraries/user/track.enum';

import { FacebookPixelProvider } from '@gitroom/nestjs-libraries/track/providers/facebook.pixel.provider';
import { PixelProviderAbstract } from '@gitroom/nestjs-libraries/track/pixel.provider.interface';

// The manager answers with the providers configured on the instance, as the
// real one does; the capture cases never reach it.
const makeService = (providers: PixelProviderAbstract[] = []) =>
  new TrackService({
    getProviders: () =>
      providers
        .filter((provider) => provider.isEnabled())
        .map((provider) => ({ name: 'facebook', provider })),
  } as unknown as ConstructorParameters<typeof TrackService>[0]);

const KEY = 'phc_test';
const HOST = 'https://eu.i.posthog.com';

beforeEach(() => {
  jest.resetAllMocks();
  process.env.NEXT_PUBLIC_POSTHOG_KEY = KEY;
  process.env.NEXT_PUBLIC_POSTHOG_HOST = HOST;
});

afterEach(() => {
  delete process.env.NEXT_PUBLIC_POSTHOG_KEY;
  delete process.env.NEXT_PUBLIC_POSTHOG_HOST;
});

describe('TrackService.capture', () => {
  it.each(['NEXT_PUBLIC_POSTHOG_KEY', 'NEXT_PUBLIC_POSTHOG_HOST'])(
    'builds no client and sends nothing while %s is unset',
    (name) => {
      delete process.env[name];

      expect(
        makeService().capture('user-1', 'signed_up')
      ).toBeUndefined();
      expect(mockPostHogConstructor).not.toHaveBeenCalled();
      expect(mockCapture).not.toHaveBeenCalled();
    }
  );

  // Lifecycle events come a few times a day, so each one is sent as it
  // arrives rather than batched until a restart can lose it.
  it('builds one client from the two variables and sends each event at once', () => {
    const track = makeService();

    track.capture('user-1', 'signed_up');
    track.capture('user-1', 'activated');

    expect(mockPostHogConstructor).toHaveBeenCalledTimes(1);
    expect(mockPostHogConstructor).toHaveBeenCalledWith(KEY, {
      host: HOST,
      flushAt: 1,
    });
    expect(mockCapture).toHaveBeenCalledTimes(2);
  });

  it('listens for transport errors on the client', () => {
    makeService().capture('user-1', 'signed_up');

    expect(mockOn).toHaveBeenCalledWith('error', expect.any(Function));
  });

  it('sends the distinct id, the event and its properties, $set_once included', () => {
    makeService().capture('user-1', 'signed_up', {
      provider: 'LOCAL',
      $set_once: { $initial_ref: 'home-hero' },
    });

    expect(mockCapture).toHaveBeenCalledWith({
      distinctId: 'user-1',
      event: 'signed_up',
      properties: {
        provider: 'LOCAL',
        $set_once: { $initial_ref: 'home-hero' },
      },
    });
  });

  it('sends empty properties when the event has none', () => {
    makeService().capture('user-1', 'activated');

    expect(mockCapture).toHaveBeenCalledWith({
      distinctId: 'user-1',
      event: 'activated',
      properties: {},
    });
  });

  it('keeps a client that throws from reaching the caller', () => {
    mockCapture.mockImplementation(() => {
      throw new Error('boom');
    });

    expect(
      makeService().capture('user-1', 'signed_up')
    ).toBeUndefined();
  });

  it('keeps a client that cannot be built from reaching the caller', () => {
    mockPostHogConstructor.mockImplementation(() => {
      throw new Error('invalid options');
    });

    expect(
      makeService().capture('user-1', 'signed_up')
    ).toBeUndefined();
  });

  it('keeps a transport error inside the client', () => {
    makeService().capture('user-1', 'signed_up');
    const [, listener] = mockOn.mock.calls[0];

    expect(() => listener(new Error('ECONNREFUSED'))).not.toThrow();
  });

  // Callers put the capture on the request path and never await it.
  it('returns nothing to await', () => {
    const result: unknown = makeService().capture('user-1', 'signed_up');

    expect(result).toBeUndefined();
  });
});

describe('TrackService.setPerson', () => {
  const properties = { $set: { email: 'a@b.c' } };

  it('sends the $set event through the queue', () => {
    makeService().setPerson('u1', properties);

    expect(mockCapture).toHaveBeenCalledWith({
      distinctId: 'u1',
      event: '$set',
      properties,
    });
  });

  it('builds no client and sends nothing while PostHog is unset', () => {
    delete process.env.NEXT_PUBLIC_POSTHOG_KEY;

    makeService().setPerson('u1', properties);

    expect(mockPostHogConstructor).not.toHaveBeenCalled();
    expect(mockCapture).not.toHaveBeenCalled();
  });

  it('keeps a client that throws from reaching the caller', () => {
    mockCapture.mockImplementation(() => {
      throw new Error('boom');
    });

    expect(makeService().setPerson('u1', properties)).toBeUndefined();
  });
});

describe('TrackService.setPersonImmediate', () => {
  const properties = { $unset: ['email'] };
  const failSend = () => {
    const [, listener] = mockOn.mock.calls[0];
    listener(new Error('ECONNREFUSED'));
  };

  it('sends the $set event now and resolves true when it was answered', async () => {
    mockCaptureImmediate.mockResolvedValue(undefined);

    await expect(makeService().setPersonImmediate('u1', properties)).resolves.toBe(
      true
    );
    expect(mockCaptureImmediate).toHaveBeenCalledWith({
      distinctId: 'u1',
      event: '$set',
      properties,
    });
  });

  it('resolves false when the client reports an error during the call, then true again', async () => {
    const track = makeService();
    mockCaptureImmediate.mockImplementationOnce(async () => failSend());
    mockCaptureImmediate.mockResolvedValueOnce(undefined);

    await expect(track.setPersonImmediate('u1', properties)).resolves.toBe(false);
    await expect(track.setPersonImmediate('u1', properties)).resolves.toBe(true);
  });

  it('resolves false while PostHog is unset, without building a client', async () => {
    delete process.env.NEXT_PUBLIC_POSTHOG_HOST;

    await expect(makeService().setPersonImmediate('u1', properties)).resolves.toBe(
      false
    );
    expect(mockPostHogConstructor).not.toHaveBeenCalled();
  });

  it('resolves false when the send throws or rejects', async () => {
    const track = makeService();
    mockCaptureImmediate.mockImplementationOnce(() => {
      throw new Error('boom');
    });
    mockCaptureImmediate.mockRejectedValueOnce(new Error('boom'));

    await expect(track.setPersonImmediate('u1', properties)).resolves.toBe(false);
    await expect(track.setPersonImmediate('u1', properties)).resolves.toBe(false);
  });
});

describe('TrackService client', () => {
  it('is one client for capture, setPerson and setPersonImmediate', async () => {
    const track = makeService();
    mockCaptureImmediate.mockResolvedValue(undefined);

    track.capture('u1', 'signed_up');
    track.setPerson('u1', { $set: { email: 'a@b.c' } });
    await track.setPersonImmediate('u1', { $set: { email: 'a@b.c' } });

    expect(mockPostHogConstructor).toHaveBeenCalledTimes(1);
  });

  it('is built with NEXT_PUBLIC_POSTHOG_HOST even when POSTHOG_BROWSER_HOST is set', () => {
    process.env.POSTHOG_BROWSER_HOST = '/relay';

    makeService().setPerson('u1', { $set: { email: 'a@b.c' } });

    delete process.env.POSTHOG_BROWSER_HOST;
    expect(mockPostHogConstructor).toHaveBeenCalledWith(KEY, {
      host: HOST,
      flushAt: 1,
    });
  });
});

describe('accountPerson', () => {
  const row = {
    id: 'u1',
    email: 'a@b.c',
    name: null as string | null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    password: 'hash',
    ip: '203.0.113.7',
    agent: 'Mozilla/5.0',
    providerId: 'p1',
  };

  it('carries the email and the creation date, nothing else of the row', () => {
    expect(accountPerson(row)).toEqual({
      $set: { email: 'a@b.c' },
      $set_once: { account_created_at: '2026-01-01T00:00:00.000Z' },
    });
  });

  it('adds the name when there is one', () => {
    expect(accountPerson({ ...row, name: 'Mo' }).$set).toEqual({
      email: 'a@b.c',
      name: 'Mo',
    });
  });

  it('leaves an empty name out', () => {
    expect(accountPerson({ ...row, name: '' }).$set).not.toHaveProperty('name');
  });
});

describe('deletedAccountPerson', () => {
  it('removes the email and the name', () => {
    expect(deletedAccountPerson).toEqual({ $unset: ['email', 'name'] });
  });
});

// What keeps Facebook's server-side tracking switched off, and that a Meta
// failure never reaches a caller: the payment webhook fires these in the
// background.
describe('TrackService.track (the Conversions API)', () => {
  const realFetch = global.fetch;
  const fetchMock = jest.fn();
  let error: jest.SpyInstance;

  const send = () =>
    makeService([new FacebookPixelProvider()]).track({
      eventId: 'evt-1',
      event: TrackEnum.Purchase,
      ip: '203.0.113.7',
      userAgent: 'Mozilla/5.0',
      value: 25,
      currency: 'usd',
      identifiers: {},
    });

  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
    error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    global.fetch = realFetch;
    error.mockRestore();
    delete process.env.FACEBOOK_PIXEL_ACCESS_TOKEN;
    delete process.env.NEXT_PUBLIC_FACEBOOK_PIXEL;
  });

  // The deployment passes some settings through as empty strings, so blank must
  // count as unset.
  it.each([
    ['both settings unset', undefined, undefined],
    ['both settings blank', '', ''],
    ['the access token unset', undefined, '1234567890'],
    ['the pixel id blank', 'token', ''],
  ])('sends nothing with %s', async (_name, token, pixel) => {
    if (token !== undefined) process.env.FACEBOOK_PIXEL_ACCESS_TOKEN = token;
    if (pixel !== undefined) process.env.NEXT_PUBLIC_FACEBOOK_PIXEL = pixel;

    await expect(send()).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  describe('with both settings present', () => {
    beforeEach(() => {
      process.env.FACEBOOK_PIXEL_ACCESS_TOKEN = 'token';
      process.env.NEXT_PUBLIC_FACEBOOK_PIXEL = '1234567890';
    });

    it('never rejects when Meta cannot be reached', async () => {
      fetchMock.mockRejectedValue(new Error('ECONNRESET'));

      await expect(send()).resolves.toBeUndefined();
      expect(error).toHaveBeenCalledWith(
        'Facebook pixel failed to send Purchase:',
        expect.any(Error)
      );
    });

    it('logs a refusal and resolves', async () => {
      fetchMock.mockResolvedValue({
        ok: false,
        text: async () => '{"error":{"message":"Invalid OAuth access token"}}',
      });

      await expect(send()).resolves.toBeUndefined();
      expect(error).toHaveBeenCalledWith(
        'Facebook pixel rejected Purchase:',
        '{"error":{"message":"Invalid OAuth access token"}}'
      );
    });
  });
});
