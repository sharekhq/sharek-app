import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';

// The Analytics page's numbers (spec 072, US3): tiles, one chart, the splits,
// More numbers and the latest posts, each of them its own file with its own
// spec. What is under test here is how this page lays them out and what it
// hands them: the metrics worth showing in order, the chosen one for the
// chart, the empty and failed answers, and the answer cached per channel and
// period. The chart, the splits and the posts are markers that record what
// they are given; the tiles are the real ones.
const request = jest.fn();
// Gives back the English default.
const mockT = jest.fn((key: string, fallback: string) => fallback);
const mockReconnect = jest.fn();
const mockRunReconnect = jest.fn();

jest.mock('@gitroom/helpers/utils/custom.fetch', () => ({
  useFetch: () => request,
}));
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => mockT,
}));
jest.mock(
  '@gitroom/frontend/components/platform-analytics/analytics.chart',
  () => ({
    AnalyticsChart: (props: { metric: { label: string; data: unknown } }) => (
      <div
        data-testid="analytics-chart"
        data-label={props.metric.label}
        data-points={JSON.stringify(props.metric.data)}
      />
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
  '@gitroom/frontend/components/platform-analytics/analytics.top.posts',
  () => ({
    TopPosts: (props: { integrationId: string; date: number }) => (
      <div
        data-testid="top-posts"
        data-channel={props.integrationId}
        data-date={props.date}
      />
    ),
  })
);
// The channel list's Reconnect, a channel in and a handler out (R4).
jest.mock('@gitroom/frontend/components/launches/channel.panel', () => ({
  useReconnectChannel: () => mockReconnect,
}));

import { SWRConfig } from 'swr';
import { Integration } from '@prisma/client';
import { RenderAnalytics } from '@gitroom/frontend/components/platform-analytics/render.analytics';

const mounted: Root[] = [];
const channel = { id: 'ch1' } as Integration;

// The page for one channel over `date` days, with the analytics request
// answering `items`. A fresh SWR cache per render, so one case's answer never
// reaches the next.
const render = async (items: unknown[], date = 7) => {
  request.mockResolvedValue({ ok: true, json: async () => items });
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  mounted.push(root);
  await act(async () => {
    root.render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <RenderAnalytics integration={channel} date={date} />
      </SWRConfig>
    );
  });
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  return host;
};

// A point a day from 1 November 2026, one per total.
const points = (totals: number[]) =>
  totals.map((total, index) => ({
    total,
    date: `2026-11-${String(index + 1).padStart(2, '0')}`,
  }));
const metric = (
  label: string,
  totals: number[],
  extra: Record<string, unknown> = {}
) => ({ label, data: points(totals), ...extra });

const classes = (node: Element | null | undefined) =>
  (node?.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
const testId = (root: Element, id: string) =>
  root.querySelector(`[data-testid="${id}"]`);
// The tiles: the buttons and the divs of the grid that holds them.
const tileGrid = (host: Element) =>
  Array.from(host.querySelectorAll('.grid')).find((grid) =>
    classes(grid).includes('overflow-hidden')
  )!;
const tiles = (host: Element) => Array.from(tileGrid(host).children);
const tileNames = (host: Element) =>
  tiles(host).map((tile) => tile.querySelector('.truncate')!.textContent);
// More numbers' rows, by their names.
const moreCard = (host: Element) =>
  Array.from(host.querySelectorAll('section')).find(
    (section) => section.querySelector('h2')?.textContent === 'More numbers'
  );
const moreRows = (host: Element) =>
  Array.from(moreCard(host)!.querySelectorAll('.grid > *'));
const chartLabel = (host: Element) =>
  testId(host, 'analytics-chart')?.getAttribute('data-label') ?? null;
const click = (node: Element) =>
  act(async () => {
    node.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });

afterEach(async () => {
  act(() => {
    mounted.splice(0).forEach((root) => root.unmount());
  });
  document.body.innerHTML = '';
  request.mockReset();
  mockT.mockClear();
  mockReconnect.mockReset();
  mockRunReconnect.mockReset();
});

// The tiles, the chart, the splits, More numbers and the latest posts, in that
// order, each only when the platform gives its data (FR-009).
describe('the page', () => {
  it('lays out the tiles, the chart, the splits, More numbers and the latest posts in that order', async () => {
    const host = await render([
      metric('Reach', [1, 2, 3]),
      metric('Views', [1, 2, 3]),
      metric('Likes', [1, 2, 3]),
      metric('Shares', [1, 2, 3]),
      metric('Saves', [1, 2, 3]),
      metric('Followers', [480]),
    ]);

    const order = [
      tileGrid(host),
      testId(host, 'analytics-chart')!,
      testId(host, 'breakdowns')!,
      moreCard(host)!,
      testId(host, 'top-posts')!,
    ];
    order.slice(1).forEach((part, index) => {
      expect(
        order[index].compareDocumentPosition(part) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
    });
    expect(testId(host, 'top-posts')!.getAttribute('data-channel')).toBe('ch1');
    expect(testId(host, 'top-posts')!.getAttribute('data-date')).toBe('7');
  });

  it('shows five tiles, metrics with days first, and hides the fifth on phones', async () => {
    const host = await render([
      metric('Followers', [480]),
      metric('Reach', [1, 2, 3]),
      metric('Views', [1, 2, 3]),
      metric('Likes', [1, 2, 3]),
      metric('Shares', [1, 2, 3]),
      metric('Saves', [1, 2, 3]),
    ]);

    expect(tileNames(host)).toEqual([
      'Reach',
      'Views',
      'Likes',
      'Shares',
      'Saves',
    ]);
    expect(classes(tileGrid(host))).toEqual(
      expect.arrayContaining(['grid-cols-5', 'mobile:grid-cols-2'])
    );
    // in the page's scrolling column a clipped grid shrinks to a line without it
    expect(classes(tileGrid(host))).toContain('shrink-0');
    expect(
      tiles(host).map((tile) => classes(tile).includes('mobile:hidden'))
    ).toEqual([false, false, false, false, true]);
  });

  it('gives an odd last tile on phones the whole row', async () => {
    const host = await render([
      metric('Reach', [1, 2, 3]),
      metric('Views', [1, 2, 3]),
      metric('Likes', [1, 2, 3]),
    ]);

    expect(classes(tiles(host)[2])).toContain('mobile:col-span-2');
    expect(classes(tiles(host)[1])).not.toContain('mobile:col-span-2');
  });

  it('does not show a metric with no point in the period, and shows no chart with no metric that has days', async () => {
    const host = await render([
      metric('Reach', []),
      metric('Followers', [480]),
    ]);

    expect(tileNames(host)).toEqual(['Followers']);
    expect(testId(host, 'analytics-chart')).toBeNull();
  });

  it('draws the first metric with days in the chart to begin with', async () => {
    const host = await render([
      metric('Followers', [480]),
      metric('Reach', [1, 2, 3]),
      metric('Views', [4, 5, 6]),
    ]);

    expect(chartLabel(host)).toBe('Reach');
    expect(tiles(host)[0].getAttribute('aria-pressed')).toBe('true');
  });

  it('draws the metric whose tile is chosen, and marks it', async () => {
    const host = await render([
      metric('Reach', [1, 2, 3]),
      metric('Views', [4, 5, 6]),
    ]);

    await click(tiles(host)[1]);

    expect(chartLabel(host)).toBe('Views');
    expect(
      tiles(host).map((tile) => tile.getAttribute('aria-pressed'))
    ).toEqual(['false', 'true']);
  });

  it('makes a total with no days a tile that is not a button', async () => {
    const host = await render([
      metric('Reach', [1, 2, 3]),
      metric('Followers', [480]),
    ]);

    expect(tiles(host)[0].tagName).toBe('BUTTON');
    expect(tiles(host)[1].tagName).toBe('DIV');
    await click(tiles(host)[1]);
    expect(chartLabel(host)).toBe('Reach');
  });

  it('tells two metrics with the same name apart by their place', async () => {
    const host = await render([
      metric('Reactions', [1, 2, 3]),
      metric('Reactions', [7, 8, 9]),
    ]);
    const drawn = () =>
      JSON.parse(testId(host, 'analytics-chart')!.getAttribute('data-points')!);

    expect(drawn()[0].total).toBe(1);
    await click(tiles(host)[1]);

    expect(drawn()[0].total).toBe(7);
    expect(
      tiles(host).map((tile) => tile.getAttribute('aria-pressed'))
    ).toEqual(['false', 'true']);
  });

  it('hands the splits every metric worth showing', async () => {
    const host = await render([
      metric('Reach', [1, 2, 3]),
      metric('Reach', []),
      metric('Followers', [480]),
    ]);

    expect(testId(host, 'breakdowns')!.getAttribute('data-count')).toBe('2');
  });
});

// The tiles phones don't show, and the metrics past the fifth, are More
// numbers; a row with days charts its metric, as a tile does (point 11).
describe('More numbers', () => {
  const six = [
    metric('Reach', [1, 2, 3]),
    metric('Views', [1, 2, 3]),
    metric('Likes', [1, 2, 3]),
    metric('Shares', [1, 2, 3]),
    metric('Saves', [4, 5, 6]),
    metric('Clicks', [7, 8, 9]),
  ];

  it('lists the fifth tile for phones only, and the metrics past it for every screen', async () => {
    const host = await render(six);

    expect(moreRows(host).map((row) => row.textContent)).toEqual([
      expect.stringContaining('Saves'),
      expect.stringContaining('Clicks'),
    ]);
    expect(
      moreRows(host).map((row) => classes(row).includes('hidden'))
    ).toEqual([true, false]);
    expect(classes(moreCard(host))).not.toContain('hidden');
  });

  it('is for phones only when the fifth tile is all it holds', async () => {
    const host = await render(six.slice(0, 5));

    expect(classes(moreCard(host))).toEqual(
      expect.arrayContaining(['hidden', 'mobile:flex'])
    );
  });

  it('is not drawn with four metrics or fewer', async () => {
    const host = await render(six.slice(0, 4));

    expect(moreCard(host)).toBeUndefined();
  });

  it('charts the metric of a row that has days, and marks the row', async () => {
    const host = await render(six);
    const row = moreRows(host)[1];

    expect(row.tagName).toBe('BUTTON');
    await click(row);

    expect(chartLabel(host)).toBe('Clicks');
    expect(row.getAttribute('aria-pressed')).toBe('true');
    expect(
      tiles(host).map((tile) => tile.getAttribute('aria-pressed'))
    ).toEqual(['false', 'false', 'false', 'false', 'false']);
  });

  it('leaves a row with a total only as a plain row', async () => {
    const host = await render([...six.slice(0, 5), metric('Followers', [480])]);

    expect(moreRows(host)[1].tagName).toBe('DIV');
  });

  it("reads a row's value exactly in its title", async () => {
    const host = await render(six);

    expect(
      moreRows(host)[1].querySelector('[title]')!.getAttribute('title')
    ).toBe('24');
  });

  it('sizes a row that charts 44px tall on touch, with the focus ring', async () => {
    const host = await render(six);

    expect(classes(moreRows(host)[1])).toEqual(
      expect.arrayContaining([
        'coarse:min-h-[44px]',
        'focus-visible:ring-2',
        'focus-visible:ring-brand',
      ])
    );
  });
});

// With no data at all the channel needs reconnecting, and the state offers
// the channel list's Reconnect rather than a copy of its own (R4).
describe('a channel with no data at all', () => {
  beforeEach(() => {
    mockReconnect.mockReturnValue(mockRunReconnect);
  });

  it('keeps the "needs to be refreshed" state, and reconnects through useReconnectChannel', async () => {
    const host = await render([]);

    expect(host.textContent).toContain(
      'No analytics to show for this channel. If you expected to see data, try reconnecting the channel.'
    );
    expect(host.querySelector('[data-testid="analytics-chart"]')).toBeNull();
    expect(host.querySelector('[data-testid="metric-line"]')).toBeNull();
    const buttons = host.querySelectorAll('button');
    expect(buttons).toHaveLength(1);
    await act(async () => {
      (buttons[0] as HTMLElement).click();
    });

    expect(mockReconnect).toHaveBeenCalledWith(channel);
    expect(mockRunReconnect).toHaveBeenCalledTimes(1);
    // the analytics read, and no fetch of the page's own
    expect(request).toHaveBeenCalledTimes(1);
  });

  // FR-052 and SC-007: 44px on a touch screen, and a ring on keyboard focus,
  // which global.scss's outline: none leaves to a class (M22)
  it('sizes its Reconnect 44px tall on touch, with the focus ring', async () => {
    const host = await render([]);

    expect(classes(host.querySelector('button'))).toEqual(
      expect.arrayContaining([
        'coarse:min-h-[44px]',
        'focus-visible:ring-2',
        'focus-visible:ring-brand',
      ])
    );
  });

  // a plain button, never a form's submit, as the panel's buttons are
  it('makes its Reconnect a button of type "button"', async () => {
    const host = await render([]);

    expect(host.querySelector('button')!.getAttribute('type')).toBe('button');
  });
});

// A failed answer isn't numbers. A 502 while the backend restarts comes back
// with a JSON body, an object, which the page once took for its list and broke
// on (Sentry 159718423, after the 206 Redeploy): it's an error SWR asks again
// for, and the numbers show once an answer comes.
describe('a failed answer', () => {
  const failed = {
    ok: false,
    status: 502,
    json: async () => ({ statusCode: 502, message: 'Bad Gateway' }),
  };
  const draw = async (config: Record<string, number> = {}) => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    mounted.push(root);
    await act(async () => {
      root.render(
        <SWRConfig
          value={{ provider: () => new Map(), dedupingInterval: 0, ...config }}
        >
          <RenderAnalytics integration={channel} date={7} />
        </SWRConfig>
      );
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    return host;
  };

  it('draws no tile, chart or "needs to be refreshed", and throws nothing', async () => {
    request.mockResolvedValue(failed);
    const host = await draw();

    expect(request).toHaveBeenCalledWith('/analytics/ch1?date=7');
    expect(host.querySelector('[data-testid="analytics-chart"]')).toBeNull();
    expect(host.querySelector('[data-testid="metric-line"]')).toBeNull();
    expect(host.textContent).not.toContain(
      'No analytics to show for this channel. If you expected to see data, try reconnecting the channel.'
    );
  });

  it('is asked again, and the numbers show once an answer comes', async () => {
    request.mockResolvedValueOnce(failed).mockResolvedValue({
      ok: true,
      json: async () => [metric('Reach', [1, 2, 3])],
    });
    const host = await draw({ errorRetryInterval: 1 });
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));

    expect(request).toHaveBeenCalledTimes(2);
    expect(
      host.querySelector('[data-testid="analytics-chart"]')
    ).not.toBeNull();
  });
});

// The page draws RenderAnalytics anew for each channel and period, by its key,
// and SWR keeps each one's numbers under its own key. So a channel shows its
// own numbers or its own loading, never another's: from the cache on a quick
// switch back, which SWR doesn't ask again within its 2s dedupe interval, and
// past that interval fetched again on mount, its cached numbers kept on screen
// meanwhile. A period is a key of its own too, so the channel's numbers for
// another period are never shown as this one's.
describe('switching channels and periods', () => {
  const IG = '/analytics/ig?date=7';
  const AF = '/analytics/af?date=7';
  // The requests not yet answered, which a case answers in its own order.
  const pending: Array<{ url: string; answer: (items: unknown[]) => void }> =
    [];

  beforeEach(() => {
    request.mockImplementation(
      (url: string) =>
        new Promise((resolve) =>
          pending.push({
            url,
            answer: (items) => resolve({ ok: true, json: async () => items }),
          })
        )
    );
  });
  afterEach(() => {
    pending.length = 0;
  });

  // RenderAnalytics in one SWR cache, drawn for a channel over 7 days, or the
  // period given, with the page's key, or without it as the same component.
  const page = (dedupingInterval?: number) => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    mounted.push(root);
    const cache = new Map();
    const config = dedupingInterval === undefined ? {} : { dedupingInterval };
    const show = async (id: string, keyed = true, date = 7) => {
      await act(async () => {
        root.render(
          <SWRConfig value={{ provider: () => cache, ...config }}>
            <RenderAnalytics
              key={keyed ? `${id}-${date}` : undefined}
              integration={{ id } as Integration}
              date={date}
            />
          </SWRConfig>
        );
      });
    };
    return { host, show };
  };
  const wait = (ms: number) =>
    act(() => new Promise((resolve) => setTimeout(resolve, ms)));
  const answer = async (url: string, totals: number[]) => {
    const index = pending.findIndex((request) => request.url === url);
    expect(index).toBeGreaterThan(-1);
    const [{ answer: reply }] = pending.splice(index, 1);
    await act(async () => {
      reply([metric('Reach', totals)]);
    });
    await wait(0);
  };
  // The first tile's number, or null with no tile drawn.
  const headline = (host: Element) =>
    Array.from(host.querySelectorAll('div')).find((el) =>
      classes(el).includes('text-[26px]')
    )?.textContent ?? null;
  // LoadingComponent's spinner.
  const spinning = (host: Element) =>
    Array.from(host.querySelectorAll('div')).some((el) =>
      (el.getAttribute('style') ?? '').includes('spin')
    );

  it('shows a channel switched back to within the interval from its cache at once, with no spinner left', async () => {
    const { host, show } = page();
    await show('ig');
    await answer(IG, [1, 2, 3]);
    await show('af');
    await answer(AF, [10, 20, 30]);
    expect(headline(host)).toBe('60');

    await show('ig');
    await wait(20);

    expect(headline(host)).toBe('6');
    expect(spinning(host)).toBe(false);
    // asked once each
    expect(request.mock.calls.map(([url]) => url)).toEqual([IG, AF]);
  });

  it("fetches a period switched to within the interval, and shows its numbers, not the other period's", async () => {
    const IG_30 = '/analytics/ig?date=30';
    const { host, show } = page();
    await show('ig');
    await answer(IG, [1, 2, 3]);
    expect(headline(host)).toBe('6');

    await show('ig', true, 30);
    await wait(20);

    expect(request.mock.calls.map(([url]) => url)).toEqual([IG, IG_30]);
    expect(headline(host)).toBeNull();
    expect(spinning(host)).toBe(true);

    await answer(IG_30, [10, 20, 30]);
    expect(headline(host)).toBe('60');
  });

  it('fetches a channel switched back to past the interval again on mount, keeping its numbers on screen meanwhile', async () => {
    // the interval gone by at once
    const { host, show } = page(0);
    await show('ig');
    await answer(IG, [1, 2, 3]);
    await show('af');
    await answer(AF, [10, 20, 30]);

    await show('ig');
    // SWR asks again for a cached key on the next frame
    await wait(20);

    expect(request.mock.calls.map(([url]) => url)).toEqual([IG, AF, IG]);
    expect(headline(host)).toBe('6');
    expect(spinning(host)).toBe(false);

    await answer(IG, [2, 3, 4]);
    expect(headline(host)).toBe('9');
  });

  it('forgets the chosen tile when the channel or the period changes', async () => {
    const { host, show } = page();
    const two = [metric('Reach', [1, 2, 3]), metric('Views', [4, 5, 6])];
    const answerTwo = async (url: string) => {
      const [{ answer: reply }] = pending.splice(
        pending.findIndex((request) => request.url === url),
        1
      );
      await act(async () => {
        reply(two);
      });
      await wait(0);
    };
    await show('ig');
    await answerTwo(IG);
    await click(host.querySelectorAll('button[aria-pressed]')[1]);
    expect(chartLabel(host)).toBe('Views');

    await show('ig', true, 30);
    await answerTwo('/analytics/ig?date=30');

    expect(chartLabel(host)).toBe('Reach');
  });

  it("keeps a channel's spinner when another channel's slower answer comes in, even drawn as the same component", async () => {
    const { host, show } = page();
    await show('ig', false);
    await show('af', false);

    // Instagram answers after the switch
    await answer(IG, [1, 2, 3]);
    expect(spinning(host)).toBe(true);
    expect(headline(host)).toBeNull();

    await answer(AF, [10, 20, 30]);
    expect(spinning(host)).toBe(false);
    expect(headline(host)).toBe('60');
  });
});
