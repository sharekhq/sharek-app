import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';

// The post statistics window (spec 072, C6d): the tiles, the splits and the
// short links of one post, a chart only when a number has a value per day, the
// header row only when the caller knows the post, and the "connect this post"
// path. The tiles are the real ones; the chart, the splits and the connect
// dialog are markers that record what they are given.
const request = jest.fn();
jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => request,
}));
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (key: string, fallback: string) =>
    jest.requireActual('i18next').t(key, { defaultValue: fallback }),
}));
jest.mock('@gitroom/frontend/components/layout/loading', () => ({
  LoadingComponent: () => <div data-testid="loading" />,
}));
jest.mock(
  '@gitroom/frontend/components/platform-analytics/analytics.chart',
  () => ({
    AnalyticsChart: (props: { metric: { label: string } }) => (
      <div data-testid="analytics-chart" data-label={props.metric.label} />
    ),
  })
);
jest.mock(
  '@gitroom/frontend/components/platform-analytics/analytics.breakdowns',
  () => ({
    BreakdownPanels: (props: { metrics: unknown[] }) => (
      <div data-testid="breakdowns" data-count={props.metrics.length} />
    ),
  })
);
jest.mock(
  '@gitroom/frontend/components/launches/missing-release.modal',
  () => ({
    MissingReleaseModal: (props: { postId: string }) => (
      <div data-testid="missing-release" data-post={props.postId} />
    ),
  })
);
jest.mock('@gitroom/frontend/components/ui/platform.icon.component', () => ({
  PlatformIcon: () => null,
}));

import i18next from 'i18next';
import { SWRConfig } from 'swr';
import { StatisticsModal } from '@gitroom/frontend/components/launches/statistics';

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

const days = (values: number[]) =>
  values.map((total, index) => ({
    total,
    date: `2026-12-0${index + 1}`,
  }));
const total = (label: string, value: number) => ({
  label,
  data: [{ total: value, date: '2026-12-01' }],
});

const post = {
  content: '<p>The <strong>saffron</strong> latte is back</p>',
  publishDate: '2026-12-08T09:30:00.000Z',
  integration: {
    name: 'Dar Coffee',
    picture: 'https://example.com/dar.png',
    providerIdentifier: 'facebook',
  },
};

// Answers by address: `analytics` for the post's numbers, `clicks` for its
// short links.
const answer = (
  analytics: unknown,
  clicks: unknown = { clicks: [] },
  ok = true
) =>
  request.mockImplementation(async (url: string) => ({
    ok,
    json: async () => (url.includes('/analytics/post/') ? analytics : clicks),
  }));

const mount = async (
  props: Partial<React.ComponentProps<typeof StatisticsModal>> = {},
  swr: React.ComponentProps<typeof SWRConfig>['value'] = {}
) => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  mounted.push(root);
  await act(async () => {
    root.render(
      <SWRConfig
        value={{ provider: () => new Map(), dedupingInterval: 0, ...swr }}
      >
        <StatisticsModal postId="p1" {...props} />
      </SWRConfig>
    );
  });
  await act(async () => {});
  return host;
};

describe('StatisticsModal', () => {
  it('shows the loading component while the answers are on their way', async () => {
    request.mockReturnValue(new Promise(() => {}));
    const host = await mount();
    expect(host.querySelector('[data-testid="loading"]')).not.toBeNull();
  });

  it('draws the numbers as tiles that are never buttons, the rest in a line', async () => {
    answer([
      total('Impressions', 8420),
      total('Reactions', 486),
      total('Clicks', 312),
      total('Shares', 40),
      total('Saves', 12),
    ]);
    const host = await mount();
    expect(host.textContent).toContain('Impressions');
    expect(host.textContent).toContain('8.4K');
    expect(host.querySelectorAll('button[aria-pressed]')).toHaveLength(0);
    expect(host.querySelector('[data-testid="tiles"]')?.children).toHaveLength(
      4
    );
    expect(host.textContent).toContain('Saves');
    expect(host.textContent).toContain('12');
  });

  it('hands every number to the splits', async () => {
    answer([total('Impressions', 10), total('Reactions', 5)]);
    const host = await mount();
    expect(
      host
        .querySelector('[data-testid="breakdowns"]')
        ?.getAttribute('data-count')
    ).toBe('2');
  });

  it('draws a chart only when a number has a value per day', async () => {
    answer([total('Impressions', 10)]);
    expect(
      (await mount()).querySelector('[data-testid="analytics-chart"]')
    ).toBeNull();

    document.body.innerHTML = '';
    answer([
      total('Impressions', 10),
      { label: 'Views', data: days([1, 2, 3]) },
    ]);
    const host = await mount();
    expect(
      host
        .querySelector('[data-testid="analytics-chart"]')
        ?.getAttribute('data-label')
    ).toBe('Views');
  });

  it('lists the short links, or says there are none', async () => {
    answer([total('Impressions', 10)], {
      clicks: [
        {
          short: 'shrk.link/a',
          original: 'https://dar.example/menu',
          clicks: 147,
        },
      ],
    });
    const host = await mount();
    expect(host.textContent).toContain('shrk.link/a');
    expect(host.textContent).toContain('https://dar.example/menu');
    expect(host.textContent).toContain('147');

    document.body.innerHTML = '';
    answer([total('Impressions', 10)], { clicks: [] });
    expect((await mount()).textContent).toContain('No short link results');
  });

  it('asks for another period with the period choice', async () => {
    answer([total('Impressions', 10)]);
    const host = await mount();
    const select = host.querySelector('select') as HTMLSelectElement;
    expect(select).not.toBeNull();
    await act(async () => {
      select.value = '30';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(request).toHaveBeenCalledWith('/analytics/post/p1?date=30');
  });

  it('has a header row only with a post: its text without formatting, its channel and its date', async () => {
    answer([total('Impressions', 10)]);
    const host = await mount({ post: post as never });
    const row = host.querySelector(
      '[data-testid="post-header"]'
    ) as HTMLElement;
    expect(row).not.toBeNull();
    const text = row.querySelector('[dir="auto"]') as HTMLElement;
    expect(text.textContent).toBe('The saffron latte is back');
    expect(text.className).toContain('truncate');
    expect(row.querySelector('img')?.getAttribute('src')).toBe(
      'https://example.com/dar.png'
    );
    expect(row.textContent).toContain('Facebook');
    expect(row.textContent).toContain('Dec 8, 2026');

    document.body.innerHTML = '';
    expect(
      (await mount()).querySelector('[data-testid="post-header"]')
    ).toBeNull();
  });

  it('writes the date in the page language with Latin digits', async () => {
    await i18next.changeLanguage('ar');
    answer([total('Impressions', 10)]);
    const host = await mount({ post: post as never });
    expect(
      host.querySelector('[data-testid="post-header"]')?.textContent
    ).toMatch(/8.*2026/);
  });

  it('shows the connect-this-post path when the release is missing', async () => {
    answer({ missing: true });
    const host = await mount();
    expect(
      host
        .querySelector('[data-testid="missing-release"]')
        ?.getAttribute('data-post')
    ).toBe('p1');
  });

  it('says when there is nothing to show', async () => {
    answer([], { clicks: [] });
    expect((await mount()).textContent).toContain('No short link results');
  });

  it('never draws a failed answer as numbers', async () => {
    answer({ message: 'Bad gateway' }, { message: 'Bad gateway' }, false);
    const host = await mount();
    expect(host.querySelector('[data-testid="tiles"]')).toBeNull();
    expect(host.textContent).not.toContain('No statistics available');
    expect(host.textContent).toContain('Something went wrong');
  });

  it('keeps the numbers when only the short links fail, and says so under them', async () => {
    request.mockImplementation(async (url: string) =>
      url.includes('/analytics/post/')
        ? { ok: true, json: async () => [total('Impressions', 8420)] }
        : { ok: false, json: async () => ({}) }
    );
    const host = await mount();

    expect(host.textContent).toContain('8.4K');
    expect(host.textContent).toContain('Something went wrong');
    expect(host.textContent).not.toContain('Original Link');
  });

  it('keeps the numbers while the short links are asked again', async () => {
    let asked = 0;
    request.mockImplementation(async (url: string) => {
      if (url.includes('/analytics/post/')) {
        return { ok: true, json: async () => [total('Impressions', 8420)] };
      }
      asked += 1;
      return asked === 1 ? { ok: false } : new Promise(() => {});
    });
    const host = await mount({}, { errorRetryInterval: 1 });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
    });

    expect(asked).toBe(2);
    expect(host.textContent).toContain('8.4K');
    expect(host.querySelector('[data-testid="loading"]')).toBeNull();
  });

  it('keeps the post, the period and the short links when the numbers fail', async () => {
    request.mockImplementation(async (url: string) =>
      url.includes('/analytics/post/')
        ? { ok: false, json: async () => ({}) }
        : {
            ok: true,
            json: async () => ({
              clicks: [
                { short: 'srk.link/a', original: 'https://a.com', clicks: 3 },
              ],
            }),
          }
    );
    const host = await mount({ post: post as never });

    expect(host.textContent).toContain('Something went wrong');
    expect(host.textContent).toContain('srk.link/a');
    expect(host.querySelector('[data-testid="post-header"]')).not.toBeNull();
    expect(host.querySelector('select')).not.toBeNull();
  });
});
