// AuthService signs and verifies every token with this secret.
process.env.JWT_SECRET = 'test';

// The controller's imports pull in Prisma, PostHog and the agent graph; none of
// that code runs here, so the modules are swapped for shells (same pattern as
// enterprise.controller.spec).
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/posts/posts.service',
  () => ({ PostsService: class {} })
);
jest.mock('@gitroom/nestjs-libraries/track/track.service', () => ({
  TrackService: class {},
}));
jest.mock('@gitroom/nestjs-libraries/agent/agent.graph.insert.service', () => ({
  AgentGraphInsertService: class {},
}));
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service',
  () => ({ SubscriptionService: class {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/automations/automation.service',
  () => ({ AutomationService: class {} })
);
// Only a file of this server's storage streams; the storage below owns the
// addresses that start with media.example.
jest.mock('@gitroom/nestjs-libraries/upload/upload.factory', () => ({
  UploadFactory: {
    createStorage: () => ({
      isStoredUrl: (url: string) => url.startsWith('https://media.example/'),
    }),
  },
}));
// The stream re-checks every hop, which needs DNS; the remote is a double here.
jest.mock(
  '@gitroom/nestjs-libraries/dtos/webhooks/webhook.url.validator',
  () => ({
    ...jest.requireActual(
      '@gitroom/nestjs-libraries/dtos/webhooks/webhook.url.validator'
    ),
    isSafePublicHttpsUrl: jest.fn().mockResolvedValue(true),
  })
);

import express from 'express';
import { Server } from 'http';
import { AddressInfo } from 'net';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { pricing } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/pricing';
import { PublicController } from './public.controller';

const makeController = () => {
  const modifySubscriptionByOrg = jest.fn().mockResolvedValue(undefined);

  return {
    controller: new PublicController(
      {} as any,
      {} as any,
      {} as any,
      { modifySubscriptionByOrg } as any,
      {} as any,
      {} as any
    ),
    modifySubscriptionByOrg,
  };
};

// The route sits outside AuthMiddleware and sets an organization's plan, so it
// acts only on a billing token, never on another token the app signs with the
// same secret.
describe('PublicController.modifySubscription', () => {
  it('sets the plan a billing token names', async () => {
    const { controller, modifySubscriptionByOrg } = makeController();

    await expect(
      controller.modifySubscription(
        AuthService.signJWT({ orgId: 'org-1', billing: 'PRO' })
      )
    ).resolves.toEqual({ success: true });
    expect(modifySubscriptionByOrg).toHaveBeenCalledWith(
      'org-1',
      pricing.PRO.channel,
      'PRO'
    );
  });

  it.each([
    // The invite used to sign the whole request body, so an organization
    // admin could add a plan to it and unlock channels above their own.
    [
      'a team invite token that carries a plan',
      {
        email: 'new@example.com',
        role: 'ADMIN',
        sendEmail: false,
        billing: 'ULTIMATE',
        orgId: 'org-1',
        timeLimit: '2026-10-28 12:00:00',
        id: 'a1b2c',
      },
    ],
    [
      'an organization that is not a string',
      { orgId: { not: '' }, billing: 'PRO' },
    ],
  ])('refuses %s', async (_label, payload) => {
    const { controller, modifySubscriptionByOrg } = makeController();

    await expect(
      controller.modifySubscription(AuthService.signJWT(payload))
    ).resolves.toEqual({ success: false });
    expect(modifySubscriptionByOrg).not.toHaveBeenCalled();
  });
});

// The route needs no login and fetches any public address ending in mp4, so the
// remote must not get to decide how a browser treats the answer: served as a
// page, it would run on the app's own domain.
describe('PublicController.streamFile', () => {
  const realFetch = global.fetch;
  const url = 'https://media.example/uploads/video.mp4';
  let server: Server;
  let base: string;

  beforeAll(async () => {
    const { controller } = makeController();
    const app = express();
    app.get('/stream', (req, res) =>
      controller.streamFile({ url: String(req.query.url) }, res, req)
    );
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => resolve());
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(() => {
    global.fetch = realFetch;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  });

  const stream = async (remote: Response, address = url) => {
    global.fetch = jest.fn().mockResolvedValue(remote);
    return realFetch(`${base}/stream?url=${encodeURIComponent(address)}`);
  };

  it('answers video whatever type the remote claims', async () => {
    const response = await stream(
      new Response('<script>alert(1)</script>', {
        headers: { 'content-type': 'text/html' },
      })
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('video/mp4');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  });

  // Seeking is a Range request: the thumbnail picker needs the partial answer
  it('keeps a partial answer seekable', async () => {
    const response = await stream(
      new Response('bytes', {
        status: 206,
        headers: {
          'content-type': 'application/octet-stream',
          'content-range': 'bytes 0-4/100',
        },
      })
    );

    expect(response.status).toBe(206);
    expect(response.headers.get('content-type')).toBe('video/mp4');
    expect(response.headers.get('content-range')).toBe('bytes 0-4/100');
    expect(await response.text()).toBe('bytes');
  });

  it.each([
    'https://remote.example/video.mp4',
    'https://media.example.evil.test/video.mp4',
    'https://evil.test/https://media.example/video.mp4',
  ])(
    'refuses %s, which is not one of our stored files, and fetches nothing',
    async (address) => {
      const response = await stream(new Response('bytes'), address);

      expect(response.status).toBe(400);
      expect(global.fetch).not.toHaveBeenCalled();
    }
  );
});

// The platforms' automations webhook is answered only once AUTOMATIONS_VERIFY_TOKEN
// is set. The route is open to anyone, so with it unset a POST is a 404 and a
// handshake is refused, even one that sends no verify token at all.
// The real service reaches every provider, and nostr-tools ships ESM that
// Jest's CommonJS transform cannot load (as in integration.manager.spec).
jest.mock('nostr-tools', () => ({
  getPublicKey: () => '',
  finalizeEvent: () => ({}),
  Relay: class {},
  SimplePool: class {},
}));

describe('PublicController automations webhook', () => {
  const { AutomationService } = jest.requireActual(
    '@gitroom/nestjs-libraries/database/prisma/automations/automation.service'
  );
  const { FacebookProvider } = jest.requireActual(
    '@gitroom/nestjs-libraries/integrations/social/facebook.provider'
  );
  const previous = process.env.AUTOMATIONS_VERIFY_TOKEN;

  const webhook = () => {
    const automations = new AutomationService(
      {} as any,
      { getSocialIntegration: () => new FacebookProvider() } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any
    );
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.type = jest.fn().mockReturnValue(res);
    res.send = jest.fn().mockReturnValue(res);
    const controller = new PublicController(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      automations,
      {} as any
    );
    return { controller, res };
  };

  beforeEach(() => {
    delete process.env.AUTOMATIONS_VERIFY_TOKEN;
  });

  afterAll(() => {
    if (previous === undefined) {
      delete process.env.AUTOMATIONS_VERIFY_TOKEN;
    } else {
      process.env.AUTOMATIONS_VERIFY_TOKEN = previous;
    }
  });

  it('answers a POST with 404 while the token is unset', async () => {
    const { controller, res } = webhook();

    await controller.automationWebhook(
      'facebook',
      { method: 'POST', headers: {}, query: {} } as any,
      res
    );

    expect(res.status).toHaveBeenCalledWith(404);
  });

  it('answers a handshake with 403 while the token is unset', async () => {
    const { controller, res } = webhook();

    await controller.verifyAutomationWebhook(
      'facebook',
      {
        method: 'GET',
        headers: {},
        query: { 'hub.mode': 'subscribe', 'hub.challenge': '123' },
      } as any,
      res
    );

    expect(res.status).toHaveBeenCalledWith(403);
  });

  it('answers a handshake with the challenge once the token is set', async () => {
    process.env.AUTOMATIONS_VERIFY_TOKEN = 'token';
    const { controller, res } = webhook();

    await controller.verifyAutomationWebhook(
      'facebook',
      {
        method: 'GET',
        headers: {},
        query: {
          'hub.mode': 'subscribe',
          'hub.verify_token': 'token',
          'hub.challenge': '123',
        },
      } as any,
      res
    );

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.send).toHaveBeenCalledWith('123');
  });
});
