import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import * as fs from 'fs';
import * as path from 'path';

// The numbers and tiles of the Analytics page (spec 072, C6b). The names go
// through the real en and ar files, the texts of a key a language file lacks
// show their English default, as in the app.
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (key: string, fallback: string, vars?: object) =>
    jest.requireActual('i18next').t(key, { defaultValue: fallback, ...vars }),
}));

import i18next from 'i18next';
import {
  AnalyticsMetric,
  changeAgainstPrevious,
  formatMetric,
  isSeries,
  MetricTile,
  metricLabel,
  metricTotal,
  niceStep,
  pageLocale,
  pickTiles,
} from '@gitroom/frontend/components/platform-analytics/analytics.metric';

const readLocale = (lng: string) =>
  JSON.parse(
    fs.readFileSync(
      path.join(
        __dirname,
        `../../../../../libraries/react-shared-libraries/src/translation/locales/${lng}/translation.json`
      ),
      'utf8'
    )
  );

const en = readLocale('en');
const ar = readLocale('ar');
const LRM = '\u200E';

beforeAll(async () => {
  await i18next.init({
    lng: 'en',
    resources: { en: { translation: en }, ar: { translation: ar } },
  });
});

afterEach(async () => {
  act(() => {
    mounted.splice(0).forEach((root) => root.unmount());
  });
  document.body.innerHTML = '';
  await i18next.changeLanguage('en');
});

// A point a day from 1 November 2026.
const days = (totals: number[]) =>
  totals.map((total, index) => ({
    total,
    date: `2026-11-${String(index + 1).padStart(2, '0')}`,
  }));
const metric = (
  totals: number[],
  extra: Partial<AnalyticsMetric> = {}
): AnalyticsMetric => ({ label: 'Reach', data: days(totals), ...extra });
const previous = (total: string) => ({
  total,
  from: '2026-10-25',
  to: '2026-10-31',
});

const mounted: Root[] = [];
const render = (node: JSX.Element) => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  mounted.push(root);
  act(() => root.render(node));
  return host;
};
const tile = (m: AnalyticsMetric, props: object = {}) =>
  render(<MetricTile metric={m} {...props} />);
// The line under the number: the last of the tile's three rows.
const lineOf = (host: HTMLElement) =>
  host.querySelector('[data-testid="metric-line"]');

describe('isSeries', () => {
  it('is a metric with more than one point', () => {
    expect(isSeries(metric([1, 2]))).toBe(true);
  });

  it('is not one point, which is the whole period', () => {
    expect(isSeries(metric([5]))).toBe(false);
  });

  it('is not a metric whose points are not days', () => {
    expect(isSeries(metric([1, 2, 3], { notDaily: true }))).toBe(false);
  });
});

describe('metricTotal', () => {
  it("takes the server's total over the points", () => {
    expect(metricTotal(metric([1, 2, 3], { total: '42' }))).toBe(42);
  });

  it("takes the server's total when it is 0", () => {
    expect(metricTotal(metric([1, 2, 3], { total: '0' }))).toBe(0);
  });

  it('sums the points of an answer cached before the total', () => {
    expect(metricTotal(metric([1, 2, 3]))).toBe(6);
  });

  it('averages them for an average', () => {
    expect(metricTotal(metric([2, 4], { average: true }))).toBe(3);
    expect(metricTotal(metric([2, 4], { aggregation: 'average' }))).toBe(3);
  });

  it('takes the last point of a level', () => {
    expect(metricTotal(metric([2, 4, 9], { aggregation: 'latest' }))).toBe(9);
  });

  it('is 0 without a point', () => {
    expect(metricTotal(metric([]))).toBe(0);
  });
});

describe('formatMetric', () => {
  it('shortens a count in a tile and gives it whole in a title', () => {
    expect(formatMetric(284123, {})).toBe('284.1K');
    expect(formatMetric(284123, {}, false)).toBe('284,123');
  });

  it('shows a ratio as a percentage', () => {
    expect(formatMetric(0.1234, { ratio: true })).toBe('12.34%');
  });

  it('shows an average as a percentage', () => {
    expect(formatMetric(12.5, { average: true })).toBe('12.50%');
  });

  it.each([
    [37, '0:37'],
    [194, '3:14'],
    [3725, '1:02:05'],
    [0, '0:00'],
  ])('shows %s seconds as %s', (value, text) => {
    expect(formatMetric(value, { unit: 'seconds' })).toBe(text);
  });

  it('never shows a duration as a percentage, even for an average or a ratio', () => {
    expect(formatMetric(194, { unit: 'seconds', average: true })).toBe('3:14');
    expect(formatMetric(0.5, { unit: 'seconds', ratio: true })).toBe('0:01');
  });

  describe('in Arabic', () => {
    beforeEach(() => i18next.changeLanguage('ar'));

    it('keeps Latin digits', () => {
      expect(pageLocale()).toBe('ar-u-nu-latn');
      expect(formatMetric(1234.5, {}, false)).toBe('1,234.5');
    });

    it('carries U+200E on a percentage or a duration that a title or the canvas shows', () => {
      expect(formatMetric(0.5, { ratio: true }, true, true)).toBe(
        `${LRM}50.00%${LRM}`
      );
      expect(formatMetric(194, { unit: 'seconds' }, true, true)).toBe(
        `${LRM}3:14${LRM}`
      );
    });

    it('marks a plain number never, and nothing without being asked', () => {
      expect(formatMetric(1234, {}, false, true)).not.toContain(LRM);
      expect(formatMetric(0.5, { ratio: true })).toBe('50.00%');
    });
  });

  it('marks nothing in English', () => {
    expect(formatMetric(0.5, { ratio: true }, true, true)).toBe('50.00%');
  });
});

describe('niceStep', () => {
  it('is 5 for a maximum of 9 whole values', () => {
    expect(niceStep(9)).toBe(5);
  });

  it('is never under 1 when the values are whole: a maximum of 2 steps by 1', () => {
    expect(niceStep(2)).toBe(1);
  });

  it('is 1 for a maximum of 0', () => {
    expect(niceStep(0)).toBe(1);
  });

  it('steps by a fraction when the values are not whole', () => {
    expect(niceStep(0.034)).toBeCloseTo(0.01, 10);
  });

  it('takes 1, 2, 2.5 or 5 times a power of ten', () => {
    expect(niceStep(400)).toBe(100);
    expect(niceStep(2000)).toBe(500);
    expect(niceStep(1000)).toBe(250);
    expect(niceStep(7.5, false)).toBe(2);
  });
});

describe('pickTiles', () => {
  const named = (label: string, totals: number[], extra = {}) => ({
    label,
    data: days(totals),
    ...extra,
  });

  it('leaves out a metric without a point', () => {
    const { tiles, rest } = pickTiles([named('A', []), named('B', [1, 2])]);

    expect(tiles.map((m) => m.label)).toEqual(['B']);
    expect(rest).toEqual([]);
  });

  it('puts the metrics with days first, in their own order', () => {
    const { tiles } = pickTiles([
      named('Total', [5]),
      named('Daily 1', [1, 2]),
      named('Daily 2', [3, 4]),
      named('Not daily', [1, 2], { notDaily: true }),
    ]);

    expect(tiles.map((m) => m.label)).toEqual([
      'Daily 1',
      'Daily 2',
      'Total',
      'Not daily',
    ]);
  });

  it('shows five, and four on a phone with the fifth in the rest', () => {
    const all = ['A', 'B', 'C', 'D', 'E', 'F'].map((label) =>
      named(label, [1, 2])
    );

    expect(pickTiles(all).tiles).toHaveLength(5);
    expect(pickTiles(all).rest.map((m) => m.label)).toEqual(['F']);
    expect(pickTiles(all, true).tiles).toHaveLength(4);
    expect(pickTiles(all, true).rest.map((m) => m.label)).toEqual(['E', 'F']);
  });
});

describe('metricLabel', () => {
  const t = (key: string, fallback: string) =>
    i18next.t(key, { defaultValue: fallback });

  it('reads the metric family by default', () => {
    expect(metricLabel(t, 'Page followers')).toBe(
      en.analytics_metric_page_followers
    );
  });

  it('reads the split and part families', () => {
    const key = Object.keys(en).find((k) => k.startsWith('analytics_split_'))!;
    const label = en[key];
    expect(metricLabel(t, label, 'split')).toBeDefined();
    const calls: string[] = [];
    metricLabel((k, f) => (calls.push(k), f), 'Like', 'part');
    metricLabel((k, f) => (calls.push(k), f), 'Reactions by Type', 'split');
    expect(calls).toEqual([
      'analytics_part_like',
      'analytics_split_reactions_by_type',
    ]);
  });

  it('finds the key of a label with other characters at either end', () => {
    expect(metricLabel(t, ' (Reach) ')).toBe(en.analytics_metric_reach);
  });

  it('shows the English name when no key holds it', () => {
    expect(metricLabel(t, 'BUSINESS_IMPRESSIONS_DESKTOP_SEARCH')).toBe(
      'BUSINESS_IMPRESSIONS_DESKTOP_SEARCH'
    );
  });

  it('names a metric in Arabic', async () => {
    await i18next.changeLanguage('ar');

    expect(metricLabel(t, 'Page followers')).toBe(
      ar.analytics_metric_page_followers
    );
  });
});

describe('changeAgainstPrevious', () => {
  it('is the rise against the previous period', () => {
    expect(
      changeAgainstPrevious(
        metric([5, 6], { total: '11', previous: previous('10') })
      )
    ).toEqual({ percent: 10, good: true });
  });

  it('is a bad rise where lower is better, and a good fall', () => {
    const rising = metric([5, 6], {
      total: '11',
      previous: previous('10'),
      lowerIsBetter: true,
    });
    const falling = metric([4, 4], {
      total: '8',
      previous: previous('10'),
      lowerIsBetter: true,
    });

    expect(changeAgainstPrevious(rising)).toEqual({ percent: 10, good: false });
    expect(changeAgainstPrevious(falling)).toEqual({
      percent: -20,
      good: true,
    });
  });

  // followers can fall more than they rise
  it('is a rise from a negative period to a positive one', () => {
    expect(
      changeAgainstPrevious(
        metric([5, 5], { total: '10', previous: previous('-5') })
      )
    ).toEqual({ percent: 300, good: true });
  });

  it('is none without a previous period, or one that was 0', () => {
    expect(changeAgainstPrevious(metric([5, 6]))).toBeNull();
    expect(
      changeAgainstPrevious(metric([5, 6], { previous: previous('0') }))
    ).toBeNull();
  });

  it('is none when this period has no point', () => {
    expect(
      changeAgainstPrevious(metric([], { previous: previous('10') }))
    ).toBeNull();
  });
});

describe('MetricTile: the number', () => {
  it('shows the name in the page language, the short value, and the exact one in its title', async () => {
    const host = tile(metric([100000, 184123], { label: 'Page followers' }));

    expect(host.textContent).toContain(en.analytics_metric_page_followers);
    const value = host.querySelector('[title]')!;
    expect(value.textContent).toBe('284.1K');
    expect(value.getAttribute('title')).toBe('284,123');

    await act(() => i18next.changeLanguage('ar'));
    expect(
      tile(metric([1, 2], { label: 'Page followers' })).textContent
    ).toContain(ar.analytics_metric_page_followers);
  });

  it('shows a duration as a time, never a percentage', () => {
    const host = tile(metric([190, 198], { unit: 'seconds', average: true }));

    expect(host.querySelector('[title]')!.textContent).toBe('3:14');
    expect(host.textContent).not.toContain('%');
  });

  describe('in Arabic', () => {
    beforeEach(() => i18next.changeLanguage('ar'));

    it('sits a percentage, a duration and a change in <bdi dir="ltr">', () => {
      const percent = tile(
        metric([0.1, 0.2], { ratio: true, previous: previous('0.1') })
      );
      const bdis = Array.from(percent.querySelectorAll('bdi[dir="ltr"]')).map(
        (el) => el.textContent
      );

      expect(bdis).toEqual(
        expect.arrayContaining(['30.00%', expect.stringMatching(/^200\.0%$/)])
      );
      expect(
        tile(metric([190, 198], { unit: 'seconds' })).querySelector(
          'bdi[dir="ltr"]'
        )!.textContent
      ).toBe('6:28');
    });

    it('carries U+200E, not a <bdi>, in the title', () => {
      const host = tile(metric([0.1, 0.2], { ratio: true }));

      expect(host.querySelector('[title]')!.getAttribute('title')).toBe(
        `${LRM}30.00%${LRM}`
      );
    });
  });
});

describe('MetricTile: the line under the number', () => {
  it('is the change and what it is against, first of all', () => {
    const host = tile(
      metric([5, 6], { total: '11', previous: previous('10'), average: false })
    );

    const line = lineOf(host)!;
    expect(line.textContent).toContain('10.0%');
    expect(line.textContent).toContain('vs. 10');
    expect(line.textContent).not.toContain('per day');
    expect(line.querySelector('.text-success')).not.toBeNull();
    expect(line.querySelector('.sr-only')!.textContent).toBe('more');
  });

  it('swaps the colours where a rise is bad news, and says less for a fall', () => {
    const bad = tile(
      metric([5, 6], {
        total: '11',
        previous: previous('10'),
        lowerIsBetter: true,
      })
    );
    const good = tile(
      metric([4, 4], {
        total: '8',
        previous: previous('10'),
        lowerIsBetter: true,
      })
    );

    expect(lineOf(bad)!.querySelector('.text-error')).not.toBeNull();
    expect(lineOf(good)!.querySelector('.text-success')).not.toBeNull();
    expect(lineOf(good)!.querySelector('.sr-only')!.textContent).toBe('less');
  });

  it('caps the change at >999%', () => {
    const host = tile(
      metric([5000, 6000], { total: '11000', previous: previous('10') })
    );

    expect(lineOf(host)!.textContent).toContain('>999%');
  });

  it('is "N per day" for a metric with days, the value over its points', () => {
    expect(lineOf(tile(metric([10, 20, 30, 40])))!.textContent).toBe(
      '25 per day'
    );
  });

  it('is "Average per day" for an average', () => {
    expect(lineOf(tile(metric([2, 4], { average: true })))!.textContent).toBe(
      'Average per day'
    );
    expect(
      lineOf(tile(metric([2, 4], { aggregation: 'average' })))!.textContent
    ).toBe('Average per day');
  });

  // a quiet page: 2 people reached in 90 days
  it('keeps a small average, says it is per day, and calls no change flat', () => {
    const host = tile(
      metric([0, 1, 0, 0], {
        aggregation: 'average',
        total: '0.02',
        previous: previous('0.02'),
      })
    );

    expect(host.querySelector('[title]')!.textContent).toBe('0.02');
    const line = lineOf(host)!;
    expect(line.textContent).toBe('0.0%vs. 0.02 per day');
    expect(line.querySelector('svg')).toBeNull();
    expect(line.querySelector('.text-success')).toBeNull();
    expect(line.querySelector('.text-error')).toBeNull();
  });

  // on a phone two tiles share a row: cut, the number would lose its "per day"
  it('takes a second line where the change and its words have no room', () => {
    const host = tile(
      metric([5, 6], { aggregation: 'average', previous: previous('10') })
    );

    expect(lineOf(host)!.className.split(' ')).toContain('flex-wrap');
  });

  it('is against a plain number for a sum, and for a rate or a duration', () => {
    const against = (extra: Partial<AnalyticsMetric>) =>
      lineOf(tile(metric([5, 6], { previous: previous('10'), ...extra })))!
        .textContent;

    expect(against({})).toContain('vs. 10');
    expect(against({})).not.toContain('per day');
    expect(against({ average: true, aggregation: 'average' })).not.toContain(
      'per day'
    );
    expect(against({ unit: 'seconds', aggregation: 'average' })).not.toContain(
      'per day'
    );
  });

  it('never reads "per day" for a total: its one point is the whole period', () => {
    const host = tile(metric([120]));

    expect(host.textContent).not.toContain('per day');
    expect(lineOf(host)).toBeNull();
  });

  it('never reads "per day" for points that are not days', () => {
    expect(lineOf(tile(metric([5, 6], { notDaily: true })))).toBeNull();
  });

  it('is "As of today" for a level, with or without days', () => {
    expect(
      lineOf(tile(metric([5], { aggregation: 'latest' })))!.textContent
    ).toBe('As of today');
    expect(
      lineOf(tile(metric([5, 8], { aggregation: 'latest' })))!.textContent
    ).toBe('As of today');
  });

  it('is the largest part of the first split with its share, for a total', () => {
    const host = tile(
      metric([100], {
        breakdowns: [
          {
            label: 'Reactions by Type',
            values: [
              { label: 'Like', total: 25 },
              { label: 'Love', total: 75 },
            ],
          },
        ],
      })
    );

    expect(lineOf(host)!.textContent).toBe(
      `${metricLabel(i18next.t, 'Love', 'part')} 75%`
    );
  });

  it('is nothing when none applies', () => {
    expect(lineOf(tile(metric([100])))).toBeNull();
  });

  it('shows no change when this period has no point', () => {
    expect(lineOf(tile(metric([], { previous: previous('10') })))).toBeNull();
  });
});

describe('MetricTile: button or not', () => {
  it('is a button with aria-pressed when it has days and a click handler', () => {
    const onClick = jest.fn();
    const host = tile(metric([1, 2]), { onClick, selected: true });
    const button = host.querySelector('button')!;

    expect(button.getAttribute('type')).toBe('button');
    expect(button.getAttribute('aria-pressed')).toBe('true');
    act(() => button.click());
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('says not pressed when it is not the chosen one', () => {
    const host = tile(metric([1, 2]), { onClick: jest.fn(), selected: false });

    expect(host.querySelector('button')!.getAttribute('aria-pressed')).toBe(
      'false'
    );
  });

  it('is not a button when it is a total, whatever the handler', () => {
    const host = tile(metric([7]), { onClick: jest.fn() });

    expect(host.querySelector('button')).toBeNull();
    expect(host.querySelector('[aria-pressed]')).toBeNull();
  });

  it('is not a button without a handler', () => {
    expect(tile(metric([1, 2])).querySelector('button')).toBeNull();
  });

  it('marks the chosen one with a teal bar and a neutral tint', () => {
    const host = tile(metric([1, 2]), { onClick: jest.fn(), selected: true });

    expect(host.querySelector('.bg-catFayrouz')).not.toBeNull();
    expect(host.querySelector('button')!.className).toContain('bg-panel');
  });

  // two backgrounds on one element: the later one in the built CSS wins
  // whatever their order here, and it was bg-surface, so no tint showed
  it('has one background at a time, the tint or the surface', () => {
    const backgrounds = (selected: boolean) =>
      tile(metric([1, 2]), { onClick: jest.fn(), selected })
        .querySelector('button')!
        .className.split(' ')
        .filter((name) => /^bg-/.test(name));

    expect(backgrounds(true)).toEqual(['bg-panel']);
    expect(backgrounds(false)).toEqual(['bg-surface']);
  });

  it('takes the class of its caller', () => {
    expect(
      tile(metric([1]), { className: 'mobile:hidden' }).firstElementChild!
        .className
    ).toContain('mobile:hidden');
  });
});
