import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import * as fs from 'fs';
import * as path from 'path';

// Connecting several pages with one sign-in (spec 072, C8a). The server answers
// the pages it could not add as `failed: [{ index, error }]`, where `index`
// counts the pages it kept after removing doubles. So the page sends each page
// once, and names a failed page from what the customer picked at that place.
// The customer reads which pages failed, and why, in their language, as a
// warning. A reason the page knows has a key; any other shows one general
// sentence, never the server's English.
//
// The picker is the real one (facebook). Translation is a small dictionary the
// cases choose: `{}` knows nothing, so every default shows.
let mockDict: Record<string, string> = {};
const mockT = (
  key: string,
  fallback?: string,
  options?: Record<string, unknown>
) =>
  (mockDict[key] ?? fallback ?? key).replace(/\{\{(\w+)\}\}/g, (_, name) =>
    String(options?.[name])
  );
const mockPush = jest.fn();
const mockFetch = jest.fn();

jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => mockT,
}));
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
}));
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => mockFetch,
}));
jest.mock('@gitroom/react/helpers/variable.context', () => ({
  useVariables: () => ({ extensionId: '', backendUrl: '' }),
}));
jest.mock('@gitroom/frontend/components/layout/redirect', () => ({
  Redirect: () => null,
}));
jest.mock('@gitroom/frontend/components/layout/top.tip', () => ({
  ToolTip: () => null,
}));
jest.mock('@gitroom/frontend/components/layout/set.timezone', () => ({
  newDayjs: () => ({ utcOffset: () => 0 }),
}));
jest.mock(
  '@gitroom/frontend/components/launches/helpers/use.custom.provider.function',
  () => ({ useCustomProviderFunction: () => ({ get: async () => [] }) })
);
jest.mock('@gitroom/react/form/button', () => ({
  Button: ({ children, onClick, disabled }: any) => (
    <button type="button" onClick={onClick} disabled={disabled}>
      {children}
    </button>
  ),
}));

import { ContinueIntegration } from '@gitroom/frontend/components/launches/continue.integration';
import { deriveTranslationKey } from '@gitroom/react/translation/derive-key';

const PAGES = [
  { id: 'a', name: 'Sharek', picture: { data: { url: '/a.png' } } },
  { id: 'b', name: 'Touriesta', picture: { data: { url: '/b.png' } } },
  { id: 'c', name: 'Souq', picture: { data: { url: '/c.png' } } },
];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

// The login's answer lists the pages; the connect route answers `connect`.
const server = (connect: () => Response) => {
  mockFetch.mockImplementation(async (url: string) => {
    if (url === '/user/self') return json({ totalChannels: 10 });
    if (url === '/integrations/list')
      return json({ integrations: [{ id: 'int1', refreshNeeded: false }] });
    if (url.startsWith('/integrations/social-connect/'))
      return json({
        inBetweenSteps: true,
        id: 'int1',
        pages: PAGES,
        multiAdd: true,
        maxNew: 5,
      });
    return connect();
  });
};

const mounted: Root[] = [];
let host: HTMLElement;

const mount = async (searchParams: Record<string, string> = {}) => {
  host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  mounted.push(root);
  await act(async () => {
    root.render(
      <ContinueIntegration
        provider="facebook"
        searchParams={{ code: 'x', state: 'y', ...searchParams }}
        logged={true}
      />
    );
  });
};

const cards = () =>
  Array.from(host.querySelectorAll('.grid > div')) as HTMLElement[];

// Picks the cards at these places, in this order, and saves.
const pickAndSave = async (...places: number[]) => {
  for (const place of places) {
    await act(async () => {
      cards()[place].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
  }
  const save = Array.from(host.querySelectorAll('button')).find(
    (button) => button.textContent === 'Save'
  )!;
  await act(async () => {
    save.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
};

const connectCall = () =>
  mockFetch.mock.calls.find(([url]) => url.endsWith('/connect'));
const sentPages = () => JSON.parse(connectCall()![1].body).pages;
const target = () => new URL(mockPush.mock.calls[0][0], 'https://sharek.test');
// The name of a page is set apart for the sentence's direction
const plain = (text: string) => text.replace(/[⁦-⁩]/g, '');

const TRANSLATED = {
  validation_could_not_add_page: 'REASON could not add',
  validation_the_channel_limit_of_your_plan_was_reached: 'REASON limit',
  validation_invalid_request: 'REASON invalid request',
  failed_page_unknown_reason: 'REASON unknown',
  failed_pages_separator: ' | ',
  pages_added_partial: 'PARTIAL {{added}}/{{total}} {{pages}}',
  no_pages_added: 'NONE {{pages}}',
  failed_page_item: '{{name}} => {{reason}}',
  failed_to_save_channel_configuration: 'GENERAL could not save',
};

beforeEach(() => {
  mockDict = { ...TRANSLATED };
});

afterEach(() => {
  act(() => {
    mounted.splice(0).forEach((root) => root.unmount());
  });
  document.body.innerHTML = '';
  jest.clearAllMocks();
});

describe('several pages of one login', () => {
  it('sends each picked page once, in the order picked', async () => {
    server(() => json({ failed: [] }));
    await mount();

    await pickAndSave(2, 0, 0, 0);

    expect(sentPages().map((page: any) => page.page)).toEqual(['c', 'a']);
  });

  it('goes to the calendar with a plain message when every page was added', async () => {
    server(() => json({ failed: [] }));
    await mount();

    await pickAndSave(0, 1);

    expect(target().pathname).toBe('/launches');
    expect(target().searchParams.get('added')).toBe('facebook');
    expect(target().searchParams.get('msg')).toBe('Channel added');
    expect(target().searchParams.has('msgType')).toBe(false);
  });

  it('names the page that failed and why, as a warning', async () => {
    server(() => json({ failed: [{ index: 1, error: 'Could not add page' }] }));
    await mount();

    await pickAndSave(0, 1);

    expect(target().searchParams.get('msgType')).toBe('warning');
    expect(plain(target().searchParams.get('msg')!)).toBe(
      'PARTIAL 1/2 Touriesta => REASON could not add'
    );
  });

  it('names the page by its place among those picked, not among those shown', async () => {
    server(() =>
      json({
        failed: [
          {
            index: 0,
            error: 'The channel limit of your plan was reached',
          },
        ],
      })
    );
    await mount();

    await pickAndSave(2, 0);

    expect(plain(target().searchParams.get('msg')!)).toBe(
      'PARTIAL 1/2 Souq => REASON limit'
    );
  });

  it('names every page that failed, each with its own reason, in the order the server gave', async () => {
    server(() =>
      json({
        failed: [
          { index: 0, error: 'Could not add page' },
          { index: 2, error: 'Invalid request' },
        ],
      })
    );
    await mount();

    await pickAndSave(0, 1, 2);

    expect(plain(target().searchParams.get('msg')!)).toBe(
      'PARTIAL 1/3 Sharek => REASON could not add | Souq => REASON invalid request'
    );
  });

  it('shows the general sentence for a reason it does not know, never the server English', async () => {
    server(() =>
      json({
        failed: [{ index: 1, error: 'Error validating access token: expired' }],
      })
    );
    await mount();

    await pickAndSave(0, 1);

    const message = plain(target().searchParams.get('msg')!);
    expect(message).toBe('PARTIAL 1/2 Touriesta => REASON unknown');
    expect(message).not.toContain('access token');
  });

  it('stays on the page with the names and reasons when every page failed', async () => {
    server(() =>
      json({
        failed: [
          { index: 0, error: 'Could not add page' },
          { index: 1, error: 'Something a platform said' },
        ],
      })
    );
    await mount();

    await pickAndSave(0, 1);

    expect(mockPush).not.toHaveBeenCalled();
    expect(plain(host.textContent!)).toContain(
      'NONE Sharek => REASON could not add | Touriesta => REASON unknown'
    );
    expect(host.textContent).not.toContain('Something a platform said');
  });

  it('gives the page when the whole request is refused with a known text, translated', async () => {
    server(() => json({ message: 'Invalid request' }, 400));
    await mount();

    await pickAndSave(0);

    expect(host.textContent).toContain('REASON invalid request');
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('says the general failure when the whole request is refused with a text it does not know', async () => {
    server(() => json({ message: 'Some other refusal' }, 400));
    await mount();

    await pickAndSave(0);

    expect(host.textContent).toContain('GENERAL could not save');
    expect(host.textContent).not.toContain('Some other refusal');
  });
});

// Every text the server can put in `failed[].error` has a key in en and ar,
// derived like the other server texts. The list is read from
// integration.service.ts (saveProviderPages and saveProviderPage) when
// the page is written; a text there that this list lacks is a text that shows
// the general sentence.
const ROOT = path.join(__dirname, '../../../../..');
const locale = (lng: string): Record<string, string> =>
  JSON.parse(
    fs.readFileSync(
      path.join(
        ROOT,
        `libraries/react-shared-libraries/src/translation/locales/${lng}/translation.json`
      ),
      'utf8'
    )
  );

const KNOWN_REASONS = [
  'Could not add page',
  'The channel limit of your plan was reached',
  'Integration not found',
  'Invalid request',
  'Provider does not support page selection',
  'This page could not be loaded, please try again',
  'This account is already connected as another channel, please delete one of them first',
  'Too many pages selected',
];

// The platform sent back a browser that did not ask for the connection: the
// server answers 428 with where the channel would go, and connects nothing
// until the person says yes on this page.
describe('a connection another browser asked for', () => {
  const connects = () =>
    mockFetch.mock.calls
      .filter(([url]) => url.startsWith('/integrations/social-connect/'))
      .map(([, options]) => JSON.parse(options.body));

  const ask = async (searchParams: Record<string, string> = {}) => {
    mockFetch.mockImplementation(async (url: string, options: RequestInit) => {
      if (url.startsWith('/integrations/social-connect/')) {
        return JSON.parse(options.body as string).confirmed
          ? json({ id: 'int1' })
          : json(
              { confirm: { platform: 'Facebook', workspace: 'Acme & Co' } },
              428
            );
      }
      return json({ integrations: [] });
    });
    await mount(searchParams);
  };

  const yes = () =>
    Array.from(host.querySelectorAll('button')).find(
      (button) => button.textContent === 'Yes, connect my account'
    )!;

  it('names the platform and the workspace, and goes nowhere yet', async () => {
    await ask();

    expect(plain(host.querySelector('h1')!.textContent!)).toBe(
      'Connect your Facebook to the Sharek workspace "Acme & Co"?'
    );
    expect(host.textContent).not.toMatch(/postiz/i);
    expect(connects()).toHaveLength(1);
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('connects with the same state once the person says yes', async () => {
    await ask();

    await act(async () => {
      yes().dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(connects()).toEqual([
      expect.objectContaining({ state: 'y', code: 'x', confirmed: false }),
      expect.objectContaining({ state: 'y', code: 'x', confirmed: true }),
    ]);
    expect(target().searchParams.get('added')).toBe('facebook');
  });

  // Public and in both themes and directions, like the connect link's page
  it('is drawn with the design tokens, in no fixed direction', async () => {
    await ask();
    const html = host.innerHTML;
    const classes = [...html.matchAll(/class="([^"]*)"/g)].map((match) =>
      match[1].split(/\s+/)
    );

    expect(html).not.toMatch(/#[0-9A-Fa-f]{6}/);
    expect(
      classes.filter(
        (names) => names.includes('text-white') && !names.includes('bg-brand')
      )
    ).toEqual([]);
    expect(
      classes.flat().filter((name) => /^-?(left|right|ml|mr|pl|pr)-/.test(name))
    ).toEqual([]);
  });

  it('takes no yes from the address', async () => {
    await ask({ confirmed: 'true' });

    expect(connects()[0].confirmed).toBe(false);
    expect(yes()).toBeTruthy();
  });
});

describe('the texts a refused page can carry', () => {
  const service = fs.readFileSync(
    path.join(
      ROOT,
      'libraries/nestjs-libraries/src/database/prisma/integrations/integration.service.ts'
    ),
    'utf8'
  );

  it.each(KNOWN_REASONS)('is still what the server says: %s', (reason) => {
    expect(service).toContain(`'${reason}'`);
  });

  it.each(KNOWN_REASONS)('has a key in en and ar: %s', (reason) => {
    const key = deriveTranslationKey('validation', reason);

    expect(typeof locale('en')[key]).toBe('string');
    expect(typeof locale('ar')[key]).toBe('string');
    expect(locale('en')[key]).toBe(reason);
  });

  it.each([
    'failed_page_unknown_reason',
    'failed_page_item',
    'failed_pages_separator',
    'pages_added_partial',
    'no_pages_added',
  ])('has the sentence %s in en and ar', (key) => {
    expect(typeof locale('en')[key]).toBe('string');
    expect(typeof locale('ar')[key]).toBe('string');
  });
});
