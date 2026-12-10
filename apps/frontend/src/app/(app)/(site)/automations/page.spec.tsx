// Automations are off until AUTOMATIONS_VERIFY_TOKEN is set: the address sends
// the visitor back to the calendar, and the page names Sharek once it is on.
const mockRedirect = jest.fn();
jest.mock('next/navigation', () => ({
  redirect: (...args: unknown[]) => mockRedirect(...args),
}));
jest.mock('@gitroom/react/translation/get.translation.service.backend', () => ({
  getT: async () => (_key: string, fallback: string) => fallback,
}));
jest.mock('@gitroom/frontend/components/automations/automations', () => ({
  Automations: () => null,
}));

import Index, { generateMetadata } from './page';

describe('the automations page', () => {
  const previous = {
    token: process.env.AUTOMATIONS_VERIFY_TOKEN,
    webhooksOnly: process.env.AUTOMATIONS_WEBHOOKS_ONLY,
  };

  beforeEach(() => {
    mockRedirect.mockClear();
    delete process.env.AUTOMATIONS_VERIFY_TOKEN;
    delete process.env.AUTOMATIONS_WEBHOOKS_ONLY;
  });

  afterAll(() => {
    if (previous.token !== undefined) {
      process.env.AUTOMATIONS_VERIFY_TOKEN = previous.token;
    }
    if (previous.webhooksOnly !== undefined) {
      process.env.AUTOMATIONS_WEBHOOKS_ONLY = previous.webhooksOnly;
    }
  });

  it('redirects to /launches while automations are off', async () => {
    await Index();

    expect(mockRedirect).toHaveBeenCalledWith('/launches');
  });

  it('redirects to /launches when only the webhooks are answered', async () => {
    process.env.AUTOMATIONS_VERIFY_TOKEN = 'token';
    process.env.AUTOMATIONS_WEBHOOKS_ONLY = 'true';
    await Index();

    expect(mockRedirect).toHaveBeenCalledWith('/launches');
  });

  it('stays on the page once automations are on', async () => {
    process.env.AUTOMATIONS_VERIFY_TOKEN = 'token';
    await Index();

    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it('titles the tab with Sharek, never Postiz', async () => {
    const { title } = await generateMetadata();

    expect(title).toBe('Sharek Automations');
  });
});
