import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';

// The latest posts of the Analytics page (spec 072, C6b).
const request = jest.fn();
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => request,
}));
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (key: string, fallback: string) =>
    jest.requireActual('i18next').t(key, { defaultValue: fallback }),
}));
jest.mock('@gitroom/react/helpers/use.media.directory', () => ({
  useMediaDirectory: () => ({ set: (path: string) => path }),
}));
// The timezone chosen in Settings, not the machine's
jest.mock('@gitroom/frontend/components/layout/set.timezone', () => ({
  getTimezone: () => 'Asia/Riyadh',
}));
jest.mock('@gitroom/frontend/components/layout/loading', () => ({
  LoadingComponent: () => <div data-testid="loading" />,
}));

import i18next from 'i18next';
import { SWRConfig } from 'swr';
import { TopPosts } from '@gitroom/frontend/components/platform-analytics/analytics.top.posts';

beforeAll(async () => {
  await i18next.init({
    lng: 'en',
    resources: { en: { translation: {} }, ar: { translation: { _: 'x' } } },
  });
});

const mounted: Root[] = [];
afterEach(async () => {
  act(() => {
    mounted.splice(0).forEach((root) => root.unmount());
  });
  document.body.innerHTML = '';
  request.mockReset();
  await i18next.changeLanguage('en');
});

const post = (
  id: string,
  views: number,
  likes: number,
  extra: object = {}
) => ({
  id,
  content: `Post ${id}`,
  image: '',
  publishDate: '2026-11-03T10:00:00.000Z',
  releaseURL: `https://example.com/${id}`,
  analytics: [
    { label: 'Views', total: String(views) },
    { label: 'Likes', total: String(likes) },
  ],
  ...extra,
});

it("dates a post by the user's timezone, as the calendar does", async () => {
  answer([post('a', 5, 1, { publishDate: '2026-12-08T21:30:00.000Z' })]);

  expect(
    (await mount()).querySelector('[data-testid="post-date"]')?.textContent
  ).toBe('Dec 9');
});

const answer = (body: unknown, ok = true) =>
  request.mockResolvedValue({ ok, json: async () => body });

const mount = async () => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  mounted.push(root);
  await act(async () => {
    root.render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <TopPosts integrationId="c1" date={7} />
      </SWRConfig>
    );
  });
  await act(async () => {});
  return host;
};

const order = (host: HTMLElement) =>
  Array.from(host.querySelectorAll('[data-testid="post-row"]')).map(
    (row) => row.textContent
  );
const sorters = (host: HTMLElement) =>
  Array.from(host.querySelectorAll('button[data-sort]'));

describe('TopPosts', () => {
  it('shows the loading component while the answer is on its way', async () => {
    request.mockReturnValue(new Promise(() => {}));
    const host = await mount();
    expect(host.querySelector('[data-testid="loading"]')).not.toBeNull();
  });

  it('sorts by every column with a button that says which one is sorted', async () => {
    answer([post('a', 10, 5), post('b', 20, 1)]);
    const host = await mount();
    expect(sorters(host).map((b) => b.getAttribute('aria-pressed'))).toEqual([
      'true',
      'false',
    ]);
    expect(order(host)[0]).toContain('Post b');
    act(() => (sorters(host)[1] as HTMLButtonElement).click());
    expect(order(host)[0]).toContain('Post a');
    expect(sorters(host).map((b) => b.getAttribute('aria-pressed'))).toEqual([
      'false',
      'true',
    ]);
  });

  it('keeps the sort buttons as real buttons, so the keyboard works, at phone width', async () => {
    window.innerWidth = 320;
    answer([post('a', 10, 5), post('b', 20, 1)]);
    const host = await mount();
    const buttons = sorters(host);
    expect(buttons).toHaveLength(2);
    buttons.forEach((b) => {
      expect(b.tagName).toBe('BUTTON');
      expect(b.getAttribute('type')).toBe('button');
      // 44px targets on touch screens
      expect(b.className).toContain('coarse:min-h-[44px]');
    });
  });

  it('makes a post without an address a plain row, not a link', async () => {
    answer([post('a', 10, 5, { releaseURL: '' }), post('b', 20, 1)]);
    const host = await mount();
    const rows = Array.from(host.querySelectorAll('[data-testid="post-row"]'));
    const byText = (text: string) =>
      rows.find((row) => row.textContent?.includes(text))!;
    expect(byText('Post a').tagName).not.toBe('A');
    expect(byText('Post a').getAttribute('href')).toBeNull();
    expect(byText('Post b').tagName).toBe('A');
    expect(byText('Post b').getAttribute('href')).toBe('https://example.com/b');
  });

  it('writes the date in the language of the page, with Latin digits', async () => {
    await i18next.changeLanguage('ar');
    answer([post('a', 10, 5)]);
    const host = await mount();
    const date = host.querySelector('[data-testid="post-date"]')!.textContent!;
    expect(date).toMatch(/3/);
    expect(date).toMatch(/نوفمبر/);
    expect(date).not.toMatch(/[٠-٩]/);
  });

  it('reads a duration as a time, never a percentage', async () => {
    answer([
      post('a', 1, 1, {
        analytics: [
          { label: 'Average view duration', total: '194', unit: 'seconds' },
        ],
      }),
    ]);
    const host = await mount();
    expect(order(host)[0]).toContain('3:14');
    expect(order(host)[0]).not.toContain('%');
  });

  it('throws on a failed answer so SWR asks again, and shows no numbers', async () => {
    answer({ message: 'Bad gateway' }, false);
    const host = await mount();
    expect(request.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(host.querySelector('[data-testid="post-row"]')).toBeNull();
  });

  it('is hidden when the channel has no post numbers', async () => {
    answer([]);
    const host = await mount();
    expect(host.innerHTML).toBe('');
  });
});
