// The real services reach Prisma and the platform SDKs at import; the tools only call one method each.
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service',
  () => ({ IntegrationService: class {} })
);
jest.mock('@gitroom/nestjs-libraries/integrations/integration.manager', () => ({
  IntegrationManager: class {},
}));
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/posts/posts.service',
  () => ({ PostsService: class {} })
);

import { IntegrationConnectTool } from '@gitroom/nestjs-libraries/chat/tools/integration.connect.tool';
import { IntegrationAnalyticsTool } from '@gitroom/nestjs-libraries/chat/tools/integration.analytics.tool';
import { PostAnalyticsTool } from '@gitroom/nestjs-libraries/chat/tools/post.analytics.tool';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { IntegrationManager } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';

const context = () => ({
  requestContext: new Map<string, string>([
    ['organization', JSON.stringify({ id: 'org-1', name: 'Sharek' })],
  ]),
});

type BuiltTool = {
  outputSchema: { safeParse: (value: unknown) => { success: boolean } };
  execute: (
    input: Record<string, unknown>,
    ctx: ReturnType<typeof context>
  ) => Promise<{ output: Record<string, any> }>;
};

// What the platform layer now answers for one metric (data-model.md section 3).
const metric = {
  label: 'Views',
  percentageChange: 0,
  data: [{ total: 5, date: '2026-12-01' }],
  total: '5',
  previous: { total: '3', from: '2026-11-24', to: '2026-11-30' },
  aggregation: 'sum',
  breakdowns: [
    { label: 'Content type', values: [{ label: 'Reels', total: '5' }] },
  ],
  unit: 'seconds',
  lowerIsBetter: true,
};

describe('frozen analytics tools', () => {
  const answers = async (tool: BuiltTool) => {
    const result = await tool.execute({ id: 'x', days: 7 }, context());
    return { result, tool };
  };

  it.each([
    [
      'integrationAnalyticsTool',
      () => {
        const checkAnalytics = jest.fn().mockResolvedValue([metric]);
        return new IntegrationAnalyticsTool({
          checkAnalytics,
        } as unknown as IntegrationService).run() as unknown as BuiltTool;
      },
    ],
    [
      'postAnalyticsTool',
      () => {
        const checkPostAnalytics = jest.fn().mockResolvedValue([metric]);
        return new PostAnalyticsTool({
          checkPostAnalytics,
        } as unknown as PostsService).run() as unknown as BuiltTool;
      },
    ],
  ])(
    '%s keeps only label, change and days of a richer metric',
    async (_name, make) => {
      const { result, tool } = await answers(make());

      expect(result.output.analytics).toEqual([
        {
          label: 'Views',
          percentageChange: 0,
          data: [{ total: '5', date: '2026-12-01' }],
        },
      ]);
      expect(tool.outputSchema.safeParse(result).success).toBe(true);
    }
  );
});

describe('IntegrationConnectTool', () => {
  it('asks the service for a single page, whatever the model sends', async () => {
    const createConnectLink = jest
      .fn()
      .mockResolvedValue({ url: 'https://sharek.app/connect/abc' });
    const tool = new IntegrationConnectTool(
      { createConnectLink } as unknown as IntegrationService,
      {
        getLinkableSocialsIntegrations: () => ['facebook'],
      } as unknown as IntegrationManager
    ).run() as unknown as BuiltTool;

    const result = await tool.execute(
      { platform: 'facebook', allowMultiple: true },
      context()
    );

    expect(createConnectLink).toHaveBeenCalledWith(
      'org-1',
      'facebook',
      undefined
    );
    expect(result.output.url).toBe('https://sharek.app/connect/abc');
  });
});
