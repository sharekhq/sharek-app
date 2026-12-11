import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { SWRConfig } from 'swr';
import dayjs from 'dayjs';

// The calendar's search dialog (spec 072, C7, contracts/surface-changes.md §2).
// It searches by itself 300ms after the last letter, from two letters on, and
// sends `integrations` only for a chosen channel and never `customer`. A result
// is the calendar's own card, drawn without a drag provider (this spec renders
// none, and a CalendarItem would crash here), with the actions the calendar's
// card offers. A page can hold fewer than 20 posts while `hasMore` is true, so
// "Load more" follows `hasMore` and an empty page is never "nothing found".
//
// The calendar's module is scenery: usePostActions and usePostCardActions are
// what the dialog is handed, and the cases read what it passes them.
type Post = Record<string, unknown>;
type Answer = { posts: Post[]; hasMore: boolean; cursor: number };

const requests: string[] = [];
// what each request is answered with; a case may swap it
let answerFor: (
  url: URL
) => Promise<{ ok: boolean; json: () => Promise<Answer> }>;
const mockEdit = jest.fn();
const mockCardActions = jest.fn((..._args: unknown[]) => [] as unknown[]);
const mockCloseById = jest.fn();
const mockClose = jest.fn();
let postActionsArgs: { onMutate?: () => void; onClose?: () => void } = {};

jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT:
    () => (key: string, fallback: string, values?: Record<string, unknown>) =>
      (fallback ?? key).replace(/{{(\w+)}}/g, (whole, name) =>
        values && name in values ? String(values[name]) : whole
      ),
}));
jest.mock('@gitroom/frontend/components/launches/calendar.context', () => {
  const { createContext, useContext } = jest.requireActual('react');
  const CalendarContext = createContext({});
  return {
    CalendarContext,
    useCalendar: () => useContext(CalendarContext),
  };
});
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => (url: string) => {
    requests.push(url);
    return answerFor(new URL(url, 'http://sharek.test'));
  },
}));
jest.mock('@gitroom/frontend/components/layout/user.context', () => ({
  useUser: () => ({ isSuperAdmin: false }),
}));
jest.mock('@gitroom/frontend/components/layout/new-modal', () => ({
  useModals: () => ({ closeById: mockCloseById }),
}));
jest.mock(
  '@gitroom/frontend/components/launches/helpers/platform-label',
  () => ({
    platformLabel: (identifier: string) => identifier,
    isolate: (text = '') => `\u2068${text}\u2069`,
  })
);
jest.mock('@gitroom/frontend/components/launches/calendar', () => ({
  usePostActions: (onMutate?: () => void, onClose?: () => void) => {
    postActionsArgs = { onMutate, onClose };
    return {
      editPost: (post: Post, duplicate?: boolean) => () =>
        mockEdit(post.id, !!duplicate),
      deletePost: () => () => undefined,
      copyDebugJson: () => () => undefined,
      openStatistics: () => () => undefined,
      openMissingRelease: () => () => undefined,
      openPost: () => () => undefined,
    };
  },
  usePostCardActions: (...args: unknown[]) => mockCardActions(...args),
}));
jest.mock(
  '@gitroom/frontend/components/launches/creation.method.badge',
  () => ({ CreationMethodBadge: () => null })
);

import { SearchPostsModal } from '@gitroom/frontend/components/launches/search.posts.modal';

// happy-dom has a localStorage; jest.setup.js lifts a fixed list of globals onto
// globalThis and that is not one of them (isUSCitizen reads it).
globalThis.localStorage = window.localStorage;

const post = (id: string, fields: Post = {}): Post => ({
  id,
  group: `g-${id}`,
  content: `<p>Post ${id}</p>`,
  publishDate: '2099-09-17T10:00:00.000Z',
  state: 'PUBLISHED',
  releaseURL: '',
  releaseId: null,
  intervalInDays: null,
  integration: {
    id: 'i1',
    picture: '/pic.jpg',
    providerIdentifier: 'instagram',
    name: 'Cafe',
  },
  tags: [],
  ...fields,
});

const page = (posts: Post[], hasMore = false, cursor = 0): Answer => ({
  posts,
  hasMore,
  cursor,
});

const answer = (body: Answer, ok = true) =>
  Promise.resolve({ ok, json: async () => body });

const channels = [
  { id: 'i1', name: 'Cafe', identifier: 'instagram', disabled: false },
  { id: 'i2', name: 'Cafe page', identifier: 'facebook', disabled: false },
];

const mounted: Array<{ unmount: () => void }> = [];

const wait = (ms: number) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });

const mount = () => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  mounted.push(root);
  act(() => {
    root.render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <SearchPostsModal
          calendar={{ integrations: channels } as never}
          close={mockClose}
        />
      </SWRConfig>
    );
  });
  return host;
};

const field = (host: HTMLElement) =>
  host.querySelector('input[type="search"]') as HTMLInputElement;
const select = (host: HTMLElement) =>
  host.querySelector('select') as HTMLSelectElement;
const dates = (host: HTMLElement) =>
  Array.from(host.querySelectorAll('input[type="date"]')) as HTMLInputElement[];
const buttons = (host: HTMLElement, name: string) =>
  Array.from(host.querySelectorAll('button')).filter((b) =>
    b.textContent?.includes(name)
  );

// React tracks the value itself, so a change is set through the native setter
const type = (input: HTMLInputElement | HTMLSelectElement, value: string) =>
  act(() => {
    const isSelect = input.tagName === 'SELECT';
    // the DOM's classes are on the happy-dom window, not on globalThis
    const proto = isSelect
      ? window.HTMLSelectElement.prototype
      : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(input, value);
    input.dispatchEvent(
      new Event(isSelect ? 'change' : 'input', { bubbles: true })
    );
  });

const search = async (host: HTMLElement, word: string) => {
  type(field(host), word);
  await wait(350);
};

const lastUrl = () => new URL(requests[requests.length - 1], 'http://x.test');

beforeEach(() => {
  requests.length = 0;
  answerFor = () => answer(page([post('a')]));
  mockEdit.mockClear();
  mockCardActions.mockClear();
  mockCloseById.mockClear();
  mockClose.mockClear();
});

afterEach(() => {
  mounted.splice(0).forEach((root) => act(() => root.unmount()));
  document.body.innerHTML = '';
});

describe('the search dialog: the field and the filters', () => {
  it('opens with the focus in the field, on all channels', () => {
    const host = mount();

    expect(document.activeElement).toBe(field(host));
    expect(select(host).value).toBe('');
    expect(select(host).options[0].textContent).toBe('All channels');
  });

  it('is a 16px search field that follows the typed text direction', () => {
    const input = field(mount());

    expect(input.getAttribute('dir')).toBe('auto');
    expect(input.className.split(' ')).toContain('text-[16px]');
    expect(input.getAttribute('aria-label')).toBeTruthy();
  });

  // The browser's clear button sits at the end of the typed text's direction,
  // the icon at the start of the page's: Latin letters on an Arabic page put
  // them on the same side, so both sides keep the icon's room
  it('keeps the clear button off the icon on either side', () => {
    const names = field(mount()).className.split(' ');

    expect(names).toContain('px-[38px]');
    expect(names.filter((name) => /^p[se]-/.test(name))).toEqual([]);
    // empty, the placeholder follows the page
    expect(names).toContain('placeholder-shown:[direction:inherit]');
  });

  it('lists the calendar channels as name and platform', () => {
    const options = Array.from(select(mount()).options).map(
      (o) => o.textContent
    );

    expect(options).toEqual([
      'All channels',
      'Cafe · instagram',
      'Cafe page · facebook',
    ]);
  });

  it('keeps 44px targets on phones and uses logical sides only', () => {
    const host = mount();

    expect(field(host).className.split(' ')).toContain('h-[44px]');
    for (const el of [select(host), ...dates(host)]) {
      expect(el.className).toContain('mobile:h-[44px]');
    }
    expect(host.innerHTML).not.toMatch(
      /(^|[\s"])(-?m[lr]-|p[lr]-|left-|right-|text-left|text-right|border-[lr]\b)/
    );
  });

  it('links the two dates so From can not pass To', () => {
    const [from, to] = dates(mount());

    type(from, '2026-12-05');
    type(to, '2026-12-20');

    expect(from.max).toBe('2026-12-20');
    expect(to.min).toBe('2026-12-05');
  });
});

// The window's own Escape doesn't hear a key pressed in a field, and the focus
// starts in one.
describe('the search dialog: Escape', () => {
  it('closes the dialog from a field', () => {
    const host = mount();

    act(() => {
      field(host).dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
      );
    });
    expect(mockClose).toHaveBeenCalledTimes(1);
  });

  it('leaves it to the window from anywhere else, so it closes once', async () => {
    const host = mount();
    await search(host, 'post');

    act(() => {
      host
        .querySelector('li')!
        .dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
        );
    });
    expect(mockClose).not.toHaveBeenCalled();
  });
});

describe('the search dialog: when it asks', () => {
  it('says so and sends nothing below two letters', async () => {
    const host = mount();

    await search(host, 'a');

    expect(requests).toHaveLength(0);
    expect(host.textContent).toContain('Type at least 2 letters');
  });

  it('counts the letters after trimming', async () => {
    const host = mount();

    await search(host, ' a ');

    expect(requests).toHaveLength(0);
  });

  it('asks 300ms after the last letter, once, from two letters on', async () => {
    const host = mount();

    type(field(host), 'co');
    await wait(100);
    type(field(host), 'cof');
    await wait(100);
    expect(requests).toHaveLength(0);
    await wait(300);

    expect(requests).toHaveLength(1);
    const url = lastUrl();
    expect(url.pathname).toBe('/posts/search');
    expect(url.searchParams.get('keywords')).toBe('cof');
    expect(url.searchParams.get('cursor')).toBe('0');
    expect(url.searchParams.has('customer')).toBe(false);
    expect(url.searchParams.has('integrations')).toBe(false);
  });

  it('sends integrations only for a chosen channel', async () => {
    const host = mount();
    type(select(host), 'i2');

    await search(host, 'menu');

    expect(lastUrl().searchParams.get('integrations')).toBe('i2');
  });

  it('sends the dates as start and end of day in UTC', async () => {
    const host = mount();
    const [from, to] = dates(host);
    type(from, '2026-12-05');
    type(to, '2026-12-20');

    await search(host, 'menu');

    const url = lastUrl();
    expect(url.searchParams.get('startDate')).toMatch(/Z$/);
    expect(url.searchParams.get('endDate')).toMatch(/Z$/);
    expect(
      dayjs(url.searchParams.get('endDate')).diff(
        dayjs(url.searchParams.get('startDate')),
        'hour'
      )
    ).toBeGreaterThanOrEqual(15 * 24);
  });
});

describe('the search dialog: the results', () => {
  it('draws each post as the calendar card, in the order given, with its date', async () => {
    answerFor = () =>
      answer(
        page([
          post('a', { publishDate: '2099-09-17T10:00:00.000Z' }),
          post('b', { publishDate: `${dayjs().year()}-01-05T08:30:00.000Z` }),
        ])
      );
    const host = mount();

    await search(host, 'post');

    const items = Array.from(host.querySelectorAll('li'));
    expect(items.map((li) => li.textContent)).toEqual([
      expect.stringContaining('Post a'),
      expect.stringContaining('Post b'),
    ]);
    // the year only when it is not this one
    expect(items[0].textContent).toContain('2099');
    expect(items[1].textContent).not.toContain(String(dayjs().year()));
    expect(items[0].querySelectorAll('bdi').length).toBeGreaterThan(0);
  });

  // the ! of a failed post, its ring and the origin badge sit up to 6px outside
  // the card, and the box that scrolls the results cut them
  it('leaves room around the cards for what hangs outside them', async () => {
    answerFor = () => answer(page([post('a', { state: 'ERROR' })]));
    const host = mount();

    await search(host, 'post');

    const box = host.querySelector('ul')!.parentElement!.className.split(' ');
    expect(box).toContain('overflow-auto');
    expect(box).toEqual(expect.arrayContaining(['p-[8px]', '-m-[8px]']));
  });

  it('does not grey a past post', async () => {
    answerFor = () =>
      answer(page([post('a', { publishDate: '2020-01-05T08:30:00.000Z' })]));
    const host = mount();

    await search(host, 'post');

    expect(host.innerHTML).not.toContain('!grayscale');
  });

  it("hands the card the calendar's actions, with the duplicate as editPost(post, true)", async () => {
    const host = mount();

    await search(host, 'post');

    expect(mockCardActions).toHaveBeenCalled();
    const args = mockCardActions.mock.calls[0][0] as {
      post: Post;
      duplicatePost: () => void;
    };
    expect(args.post.id).toBe('a');
    args.duplicatePost();
    expect(mockEdit).toHaveBeenCalledWith('a', true);
  });

  it('opens a result in the editor on Enter, and each result can be reached', async () => {
    const host = mount();
    await search(host, 'post');
    const item = host.querySelector('li') as HTMLElement;

    expect(item.tabIndex).toBe(0);
    act(() => {
      item.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
      );
    });

    expect(mockEdit).toHaveBeenCalledWith('a', false);
  });

  it('closes the editor and gives the focus back to the field when it closes', async () => {
    const host = mount();
    await search(host, 'post');
    (document.activeElement as HTMLElement).blur();

    act(() => postActionsArgs.onClose!());

    expect(mockCloseById).toHaveBeenCalledWith('add-edit-modal');
    expect(document.activeElement).toBe(field(host));
  });

  it('asks again after an edit or a delete', async () => {
    const host = mount();
    await search(host, 'post');
    const before = requests.length;

    await act(async () => {
      postActionsArgs.onMutate!();
    });
    await wait(50);

    expect(requests.length).toBeGreaterThan(before);
  });

  it('names the word when nothing is found, and suggests clearing the filters', async () => {
    answerFor = () => answer(page([]));
    const host = mount();

    await search(host, 'saffron');

    const text = host.textContent!;
    expect(text).toContain('saffron');
    expect(text).toContain('clear the filters');
  });

  it('drops an answer that arrives late for an older word', async () => {
    let release!: () => void;
    answerFor = (url) =>
      url.searchParams.get('keywords') === 'old'
        ? new Promise((resolve) => {
            release = () =>
              resolve({
                ok: true,
                json: async () => page([post('stale', { content: 'Stale' })]),
              });
          })
        : answer(page([post('fresh', { content: 'Fresh' })]));
    const host = mount();

    await search(host, 'old');
    await search(host, 'new');
    expect(host.textContent).toContain('Fresh');
    await act(async () => release());
    await wait(50);

    expect(host.textContent).toContain('Fresh');
    expect(host.textContent).not.toContain('Stale');
  });

  it('asks again for a word searched before, so a deleted post is gone', async () => {
    const host = mount();
    await search(host, 'post');
    expect(host.querySelectorAll('li')).toHaveLength(1);

    answerFor = () => answer(page([]));
    await search(host, 'posts');
    await search(host, 'post');

    expect(host.querySelectorAll('li')).toHaveLength(0);
  });

  it('tells a screen reader what happens, and does not read it every card', async () => {
    const host = mount();
    const status = host.querySelector('[role="status"]');

    expect(status?.textContent).toContain('2 letters');
    await search(host, 'post');
    expect(host.querySelector('li')?.closest('[role="status"]')).toBeNull();
    answerFor = () => answer(page([]));
    await search(host, 'saffron');
    expect(status?.textContent).toContain('Try another word');
  });
});

describe('the search dialog: more pages', () => {
  it('offers Load more while hasMore, appends the next page and starts over for a new word', async () => {
    answerFor = (url) =>
      url.searchParams.get('cursor') === '0'
        ? answer(page([post('a')], true, 20))
        : answer(page([post('b')], false, 40));
    const host = mount();

    await search(host, 'post');
    expect(host.querySelectorAll('li')).toHaveLength(1);
    act(() => buttons(host, 'Load more')[0].click());
    await wait(50);

    expect(lastUrl().searchParams.get('cursor')).toBe('20');
    expect(host.querySelectorAll('li')).toHaveLength(2);
    expect(buttons(host, 'Load more')).toHaveLength(0);

    await search(host, 'posts');
    expect(lastUrl().searchParams.get('cursor')).toBe('0');
    expect(host.querySelectorAll('li')).toHaveLength(1);
  });

  it('goes on by itself over an empty page while hasMore, and never says nothing found', async () => {
    answerFor = (url) =>
      url.searchParams.get('cursor') === '0'
        ? answer(page([], true, 100))
        : answer(page([post('late')], false, 200));
    const host = mount();

    await search(host, 'post');
    await wait(100);

    expect(lastUrl().searchParams.get('cursor')).toBe('100');
    expect(host.textContent).not.toContain('Try another word');
    expect(host.querySelectorAll('li')).toHaveLength(1);
  });

  it('stops going on by itself after a bounded number of empty pages and offers Load more', async () => {
    answerFor = (url) =>
      answer(page([], true, Number(url.searchParams.get('cursor')) + 100));
    const host = mount();

    await search(host, 'post');
    await wait(300);

    const asked = requests.length;
    expect(asked).toBeGreaterThan(1);
    expect(asked).toBeLessThanOrEqual(10);
    expect(host.textContent).not.toContain('Try another word');
    expect(buttons(host, 'Load more')).toHaveLength(1);
    await wait(200);
    expect(requests).toHaveLength(asked);
  });

  it('says nothing found when every page was empty and the last has no more', async () => {
    answerFor = (url) =>
      url.searchParams.get('cursor') === '0'
        ? answer(page([], true, 100))
        : answer(page([], false, 200));
    const host = mount();

    await search(host, 'saffron');
    await wait(100);

    expect(host.textContent).toContain('Try another word');
  });
});

describe('the search dialog: a failed request', () => {
  it('says so with Try again, is never nothing found, and does not retry by itself', async () => {
    answerFor = () => answer(page([]), false);
    const host = mount();

    await search(host, 'post');
    await wait(400);

    expect(requests).toHaveLength(1);
    expect(host.textContent).not.toContain('Try another word');
    expect(buttons(host, 'Try again')).toHaveLength(1);

    answerFor = () => answer(page([post('a')]));
    act(() => buttons(host, 'Try again')[0].click());
    await wait(50);

    expect(requests).toHaveLength(2);
    expect(host.querySelectorAll('li')).toHaveLength(1);
    expect(buttons(host, 'Try again')).toHaveLength(0);
  });
});
