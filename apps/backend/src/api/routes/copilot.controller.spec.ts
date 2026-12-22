// The controller's imports pull in the CopilotKit runtime, Mastra and the whole
// agent tool chain; none of it runs here, so the modules are swapped for shells
// (same pattern as media.controller.spec).
const capturedContexts: any[] = [];
const capturedEndpoints: Record<string, unknown>[] = [];
const capturedRuntimes: Record<string, unknown>[] = [];
const capturedRunErrors: unknown[][] = [];

jest.mock('@copilotkit/runtime', () => ({
  CopilotRuntime: class {
    constructor(params: Record<string, unknown>) {
      capturedRuntimes.push(params);
    }
  },
  copilotRuntimeNodeHttpEndpoint: (options: Record<string, unknown>) => {
    capturedEndpoints.push(options);
    return () => undefined;
  },
}));
jest.mock('@copilotkit/runtime/v2', () => ({ BuiltInAgent: class {} }));
jest.mock('@gitroom/nestjs-libraries/chat/sharek.agent', () => ({
  getSharekAgents: ({ requestContext }: any) => {
    capturedContexts.push(requestContext);
    return {};
  },
  logRunError: (...args: unknown[]) => {
    capturedRunErrors.push(args);
  },
  SharekAgentRunner: class {},
}));
jest.mock('@gitroom/nestjs-libraries/chat/mastra.service', () => ({
  MastraService: class {},
}));
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service',
  () => ({ SubscriptionService: class {} })
);
// @mastra/core ships an ESM-only transitive dependency that this tree's jest
// config does not transform (libraries/nestjs-libraries/jest.config.ts carries
// the exemption). RequestContext is a keyed bag; that much is easy to stand in.
jest.mock('@mastra/core/di', () => ({
  RequestContext: class {
    private values = new Map<string, unknown>();
    set(key: string, value: unknown) {
      this.values.set(key, value);
    }
    get(key: string) {
      return this.values.get(key);
    }
  },
}));

import { CHECK_POLICIES_KEY } from '@gitroom/backend/services/auth/permissions/permissions.ability';
import {
  AuthorizationActions,
  Sections,
} from '@gitroom/backend/services/auth/permissions/permission.exception.class';
import { CopilotController } from './copilot.controller';
import { SharekAgentRunner } from '@gitroom/nestjs-libraries/chat/sharek.agent';

const send = async (body: unknown) => {
  capturedContexts.length = 0;
  const controller = new CopilotController(
    {} as any,
    { mastra: async () => ({}) } as any,
    {} as unknown as ConstructorParameters<typeof CopilotController>[2]
  );
  await controller.agent({ body } as any, {} as any, { id: 'org-1' } as any);
  expect(capturedContexts).toHaveLength(1);
  return capturedContexts[0];
};

// The request CopilotKit 1.72 sends on its single endpoint: the provider's
// `properties` arrive spread into the run's forwardedProps.
const run = (forwardedProps: unknown) =>
  send({
    method: 'agent/run',
    params: { agentId: 'sharek' },
    body: { forwardedProps },
  });

// Samy names the interface language in its system prompt so the model has a
// stated value instead of a judgment to make (load.tools.service.ts). The
// browser is the only thing that knows which language that is, and it travels
// in the same forwardedProps as the selected channels — a rename on either
// side would drop the anchor with nothing else failing.
describe('CopilotController agent request context', () => {
  const key = 'sk-test';
  let previous: string | undefined;

  beforeAll(() => {
    previous = process.env.OPENAI_API_KEY;
    process.env.OPENAI_API_KEY = key;
  });

  // Assigning `undefined` would leave the literal string 'undefined' behind,
  // which the controller reads as a key that is set. process.env is shared by
  // every spec file in the worker, so it has to come back unset.
  afterAll(() => {
    if (previous === undefined) {
      delete process.env.OPENAI_API_KEY;
    } else {
      process.env.OPENAI_API_KEY = previous;
    }
  });

  it('carries the interface language the browser sent', async () => {
    const context = await run({ language: 'ar', integrations: [] });
    expect(context.get('language')).toBe('ar');
  });

  it('carries the selected channels alongside it', async () => {
    const integrations = [{ id: 'int-1', identifier: 'instagram' }];
    const context = await run({ language: 'en', integrations });
    expect(context.get('integrations')).toBe(integrations);
  });

  // The shape CopilotKit sent before 1.72. Nothing sends it any more, so a
  // controller still reading it would lose the language without an error.
  it('reads nothing from the pre-1.72 request shape', async () => {
    const context = await send({
      variables: { properties: { language: 'ar' } },
    });
    expect(context.get('language')).toBe('');
  });

  // An older browser, or the MCP path, sends neither. The prompt falls back to
  // its relative wording, so this only has to not throw.
  it('survives a payload with no properties at all', async () => {
    const context = await run(undefined);
    expect(context.get('language')).toBe('');
    expect(context.get('integrations')).toEqual([]);
  });

  // The brand chip's choice decides the kit before the channels do
  // (contracts/samy-brand.md). BrandService checks it against the
  // organization's brands, so a string goes on as the browser sent it.
  describe('the brand chip', () => {
    it.each([
      ['none', 'none'],
      ['each', 'each'],
      ['a brand id', '7f1c3a52-0d4e-4b8a-9c61-2e5f8a9b3d70'],
      ['a string that is no brand id', 'Rawda'],
    ])('carries %s as sent', async (_what, brand) => {
      const context = await run({ integrations: [], brand });
      expect(context.get('brand')).toBe(brand);
    });

    // The request context holds a string, as BrandService reads it
    it.each([42, true, null, {}, ['7f1c3a52-0d4e-4b8a-9c61-2e5f8a9b3d70']])(
      'drops %p',
      async (brand) => {
        const context = await run({ integrations: [], brand });
        expect(context.get('brand')).toBeUndefined();
      }
    );

    it('sets no brand when the browser sends none, as while the chip waits', async () => {
      const context = await run({ language: 'en', integrations: [] });
      expect(context.get('brand')).toBeUndefined();
    });
  });

  // Samy runs on its own agents, so a service adapter here would only name a
  // model nothing calls.
  it('gives the agent route no fallback model', async () => {
    capturedEndpoints.length = 0;
    await run(undefined);
    expect(capturedEndpoints).toHaveLength(1);
    expect(capturedEndpoints[0].endpoint).toBe('/copilot/agent');
    expect(capturedEndpoints[0]).not.toHaveProperty('serviceAdapter');
  });

  // A run that fails or ends unfinished shows nothing in the chat; this is what
  // puts it in the server logs, under the organization it ran for.
  it('reports failed runs under the request organization', async () => {
    capturedRuntimes.length = 0;
    capturedRunErrors.length = 0;
    await run(undefined);
    expect(capturedRuntimes).toHaveLength(1);

    const failed = { context: { threadId: 'thread-1' } };
    (capturedRuntimes[0].onError as (event: unknown) => void)(failed);
    expect(capturedRunErrors).toEqual([[failed, 'org-1']]);
  });

  // CopilotKit's own runner replays a reopened chat only up to the first reply
  // the user stopped (sharek.agent.ts).
  it("replays reopened chats through Sharek's runner", async () => {
    capturedRuntimes.length = 0;
    await run(undefined);
    expect(capturedRuntimes).toHaveLength(1);
    expect(capturedRuntimes[0].runner).toBeInstanceOf(SharekAgentRunner);
  });
});

// Every route that asks the AI model is for plans with AI, the composer's
// assistant like Samy.
describe('CopilotController routes', () => {
  it.each(['chatAgent', 'agent'] as const)(
    '%s is for plans with AI',
    (name) => {
      expect(
        Reflect.getMetadata(
          CHECK_POLICIES_KEY,
          CopilotController.prototype[name]
        )
      ).toEqual([[AuthorizationActions.Create, Sections.AI]]);
    }
  );
});
