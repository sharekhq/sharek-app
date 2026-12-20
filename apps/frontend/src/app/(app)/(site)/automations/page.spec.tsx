// Automations are off until AUTOMATIONS_VERIFY_TOKEN is set, and can be on for
// chosen organizations only: the address sends the visitor of any other one back
// to the calendar, and the page names Sharek once it is on.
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
const mockInternalFetch = jest.fn();
jest.mock('@gitroom/helpers/utils/internal.fetch', () => ({
  internalFetch: (...args: unknown[]) => mockInternalFetch(...args),
}));

import Index, { generateMetadata } from './page';

describe('the automations page', () => {
  const previous = {
    token: process.env.AUTOMATIONS_VERIFY_TOKEN,
    webhooksOnly: process.env.AUTOMATIONS_WEBHOOKS_ONLY,
  };

  beforeEach(() => {
    mockRedirect.mockClear();
    mockInternalFetch
      .mockReset()
      .mockResolvedValue(Response.json({ automations: true }));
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
    expect(mockInternalFetch).not.toHaveBeenCalled();
  });

  it('redirects to /launches when only the webhooks are answered', async () => {
    process.env.AUTOMATIONS_VERIFY_TOKEN = 'token';
    process.env.AUTOMATIONS_WEBHOOKS_ONLY = 'true';
    await Index();

    expect(mockRedirect).toHaveBeenCalledWith('/launches');
    expect(mockInternalFetch).not.toHaveBeenCalled();
  });

  it('stays on the page in an organization that has automations', async () => {
    process.env.AUTOMATIONS_VERIFY_TOKEN = 'token';
    await Index();

    expect(mockInternalFetch).toHaveBeenCalledWith('/user/self');
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  // any answer but a clear yes counts as no
  it.each([
    [
      'the organization has no automations',
      () => Promise.resolve(Response.json({ automations: false })),
    ],
    ['the answer is an error body', () => Promise.resolve(Response.json({}))],
    [
      'the answer is not JSON',
      () => Promise.resolve(new Response('Bad gateway', { status: 502 })),
    ],
    ['the request fails', () => Promise.reject(new Error('unreachable'))],
  ])('redirects to /launches when %s', async (_name, answer) => {
    process.env.AUTOMATIONS_VERIFY_TOKEN = 'token';
    mockInternalFetch.mockImplementation(answer);
    await Index();

    expect(mockRedirect).toHaveBeenCalledTimes(1);
    expect(mockRedirect).toHaveBeenCalledWith('/launches');
  });

  it('titles the tab with Sharek, never Postiz', async () => {
    const { title } = await generateMetadata();

    expect(title).toBe('Sharek Automations');
  });
});
