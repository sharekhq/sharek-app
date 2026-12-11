import { act, ReactNode } from 'react';
import { createRoot, Root } from 'react-dom/client';

// The window that opens on the calendar when a sign-in left pages to pick
// (spec 072, C8a). A page the server could not add is told by its name, with
// its reason in the reader's language, as a warning; the window closes.
const mockT = (
  key: string,
  fallback?: string,
  options?: Record<string, unknown>
) =>
  (key.startsWith('validation_could')
    ? 'REASON could not add'
    : fallback ?? key
  ).replace(/\{\{(\w+)\}\}/g, (_, name) => String(options?.[name]));
const mockToast = jest.fn();
const mockFetch = jest.fn();
let mockOpened: ((close: () => void) => ReactNode) | undefined;

jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => mockT,
}));
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined }),
  useSearchParams: () =>
    new URLSearchParams({ added: 'facebook', continue: 'int1' }),
}));
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => mockFetch,
}));
jest.mock('@gitroom/react/toaster/toaster', () => ({
  useToaster: () => ({ show: mockToast }),
}));
jest.mock('@gitroom/frontend/components/layout/user.context', () => ({
  useUser: () => ({ totalChannels: 10 }),
}));
jest.mock('@gitroom/frontend/components/layout/new-modal', () => ({
  useModals: () => ({
    openModal: (options: { children: (close: () => void) => ReactNode }) => {
      mockOpened = options.children;
    },
  }),
}));
jest.mock('@gitroom/frontend/components/layout/set.timezone', () => ({
  newDayjs: () => ({}),
}));
jest.mock(
  '@gitroom/frontend/components/launches/helpers/use.custom.provider.function',
  () => ({ useCustomProviderFunction: () => ({ get: async () => PAGES }) })
);
jest.mock('@gitroom/react/form/button', () => ({
  Button: ({ children, onClick, disabled }: any) => (
    <button type="button" onClick={onClick} disabled={disabled}>
      {children}
    </button>
  ),
}));

import { ContinueProvider } from '@gitroom/frontend/components/layout/continue.provider';

const PAGES = [
  { id: 'a', name: 'Sharek', picture: { data: { url: '/a.png' } } },
  { id: 'b', name: 'Touriesta', picture: { data: { url: '/b.png' } } },
];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

const mounted: Root[] = [];

const openWindow = async (connect: () => Response) => {
  mockFetch.mockImplementation(async (url: string) =>
    url === '/integrations/list' ? json({ integrations: [] }) : connect()
  );
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  mounted.push(root);
  await act(async () => {
    root.render(<ContinueProvider />);
  });
  const content = document.createElement('div');
  document.body.appendChild(content);
  const contentRoot = createRoot(content);
  mounted.push(contentRoot);
  const close = jest.fn();
  await act(async () => {
    contentRoot.render(<>{mockOpened!(close)}</>);
  });
  return { content, close };
};

const pickAndSave = async (content: HTMLElement, ...places: number[]) => {
  const cards = Array.from(content.querySelectorAll('.grid > div'));
  for (const place of places) {
    await act(async () => {
      cards[place].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
  }
  const save = Array.from(content.querySelectorAll('button')).find(
    (button) => button.textContent === 'Save'
  )!;
  await act(async () => {
    save.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
};

afterEach(() => {
  act(() => {
    mounted.splice(0).forEach((root) => root.unmount());
  });
  document.body.innerHTML = '';
  mockOpened = undefined;
  jest.clearAllMocks();
});

describe('the window for the pages of one sign-in', () => {
  it('warns with the name of the page that failed and its reason, then closes', async () => {
    const { content, close } = await openWindow(() =>
      json({ failed: [{ index: 1, error: 'Could not add page' }] })
    );

    await pickAndSave(content, 0, 1);

    expect(mockToast).toHaveBeenCalledTimes(1);
    const [message, type] = mockToast.mock.calls[0];
    expect(type).toBe('warning');
    expect(message.replace(/[⁦-⁩]/g, '')).toBe(
      'Added 1 of 2. Could not add: Touriesta: REASON could not add'
    );
    expect(close).toHaveBeenCalled();
  });

  it('warns with the general sentence when the whole save is refused with a text it does not know', async () => {
    const { content } = await openWindow(() =>
      json({ message: 'Some other refusal' }, 400)
    );

    await pickAndSave(content, 0);

    expect(mockToast).toHaveBeenCalledWith(
      'Failed to save channel configuration',
      'warning'
    );
  });

  it('says nothing when every page was added', async () => {
    const { content, close } = await openWindow(() => json({ failed: [] }));

    await pickAndSave(content, 0, 1);

    expect(mockToast).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalled();
  });
});
