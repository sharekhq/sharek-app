jest.mock('@sentry/nextjs', () => ({
  withSentryConfig: (config: unknown) => config,
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const nextConfig = require('../next.config.js').default;

type Rule = { source: string; headers: { key: string; value: string }[] };

const headerRules = async (): Promise<Rule[]> => nextConfig.headers();

const frameHeaderKeys = ['content-security-policy', 'x-frame-options'];

describe('next.config headers', () => {
  it('every page, the payload wizard included, is refused to other sites by one rule that holds both frame headers', async () => {
    const rules = await headerRules();
    const framing = rules.filter((rule) =>
      rule.headers.some((h) => frameHeaderKeys.includes(h.key.toLowerCase()))
    );

    expect(framing).toHaveLength(1);
    expect(framing[0].source).toBe('/:path*');
    expect(framing[0].headers).toEqual(
      expect.arrayContaining([
        { key: 'Content-Security-Policy', value: "frame-ancestors 'self'" },
        { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
      ])
    );
  });

  it('no rule lets postiz.com frame a page', async () => {
    expect(JSON.stringify(await headerRules())).not.toContain('postiz.com');
  });
});
