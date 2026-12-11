import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import * as fs from 'fs';
import * as path from 'path';
import type { ChartConfiguration } from 'chart.js';

// The one large chart of the Analytics page (spec 051, R20, FR-032 and FR-052,
// spec 072 C6): every daily point on labelled axes with light gridlines, in the
// one teal line of both themes, with its average and its highest day above it,
// a hover tooltip and the same readout from the keyboard, an empty state, and
// no motion under reduced motion (C26). chart.js paints on a canvas the test DOM
// can't draw, so it's replaced by a recorder of what each chart was built with
// and what it was then asked to do.
interface MockChart {
  canvas: HTMLCanvasElement;
  config: ChartConfiguration<'line'>;
  setActiveElements: jest.Mock;
  tooltip: { setActiveElements: jest.Mock };
  update: jest.Mock;
  destroy: jest.Mock;
}
const mockCharts: MockChart[] = [];

jest.mock('chart.js/auto', () => ({
  __esModule: true,
  default: class {
    setActiveElements = jest.fn();
    tooltip = { setActiveElements: jest.fn() };
    update = jest.fn();
    destroy = jest.fn();
    constructor(
      public canvas: HTMLCanvasElement,
      public config: ChartConfiguration<'line'>
    ) {
      mockCharts.push(this as unknown as MockChart);
    }
    // the drawn points, 10px apart at the same height
    getDatasetMeta() {
      return {
        data: this.config.data.datasets[0].data.map((_, i) => ({
          x: i * 10,
          y: 50,
        })),
      };
    }
  },
}));
// t gives the English default with its variables in, so a text that came
// through t() reads as it would in English and one that didn't doesn't
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (key: string, fallback: string, vars?: Record<string, string>) =>
    (fallback ?? key).replace(/{{(\w+)}}/g, (_, name) => vars?.[name] ?? ''),
}));
// The theme, as the mode cookie holds it when a chart mounts. The hook keeps
// its own state, as react-use-cookie does, so a set value draws again.
let mockMode = 'dark';
jest.mock('react-use-cookie', () => {
  const { useState } = jest.requireActual('react');
  const useCookieMock = (key: string, initial: string) =>
    useState(key === 'mode' ? mockMode || initial : initial);
  return { __esModule: true, default: useCookieMock };
});

import i18next from 'i18next';
import { REDUCED_MOTION_QUERY } from '@gitroom/react/helpers/use.media.query';
import { modeEmitter } from '@gitroom/frontend/components/layout/mode.component';
import {
  AnalyticsChart,
  chartTooltipColors,
} from '@gitroom/frontend/components/platform-analytics/analytics.chart';
import { AnalyticsMetric } from '@gitroom/frontend/components/platform-analytics/analytics.metric';

// The device, as its reduced-motion media query reports it.
const realMatchMedia = window.matchMedia;
let reduced = false;

// The page's language resolves only to one with translations, so the cases
// load the real en and ar.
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

beforeAll(async () => {
  await i18next.init({
    lng: 'en',
    resources: {
      en: { translation: readLocale('en') },
      ar: { translation: readLocale('ar') },
    },
  });
});

beforeEach(() => {
  reduced = false;
  mockMode = 'dark';
  window.matchMedia = ((query: string) => ({
    get matches() {
      return reduced && query === REDUCED_MOTION_QUERY;
    },
    media: query,
    addEventListener: (): void => undefined,
    removeEventListener: (): void => undefined,
  })) as unknown as typeof window.matchMedia;
});

const mounted: Root[] = [];

afterEach(async () => {
  act(() => {
    mounted.splice(0).forEach((root) => root.unmount());
  });
  document.body.innerHTML = '';
  document.body.removeAttribute('style');
  mockCharts.length = 0;
  window.matchMedia = realMatchMedia;
  await i18next.changeLanguage('en');
});

// The AnalyticsBody board's Reach: 30 days from 12 October to 10 November 2026.
const REACH = [
  1820, 2140, 1960, 2480, 3120, 2710, 1890, 1650, 2230, 2050, 2610, 2980, 3410,
  2560, 1780, 1940, 2270, 2390, 2120, 2860, 3260, 2440, 1710, 1880, 2150, 2530,
  2340, 2040, 1990, 2400,
];
// One point a day from 12 October 2026, as the providers send them.
const days = (totals: number[]) =>
  totals.map((total, i) => ({
    total,
    date: new Date(Date.UTC(2026, 9, 12 + i)).toISOString().slice(0, 10),
  }));

type Point = { total: number; date: string };

// The colours of the line, as colors.scss writes them for each theme: the
// canvas can't read a CSS variable, so the chart keeps its own copy
const scss = fs.readFileSync(
  path.join(__dirname, '../../app/colors.scss'),
  'utf8'
);
// the dark block comes first in the file, the light one after it
const [darkTeal, lightTeal] = [
  ...scss.matchAll(/--cat-fayrouz:\s*(#\w+)/g),
].map((found) => found[1]);
const TEAL: Record<string, string> = { dark: darkTeal, light: lightTeal };
const rgb = (hex: string) =>
  `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;

const mount = async (
  data: Point[],
  label = 'Reach',
  extra: Partial<AnalyticsMetric> = {}
) => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  mounted.push(root);
  await act(async () => {
    root.render(<AnalyticsChart metric={{ label, data, ...extra }} />);
  });
  return host;
};

// The chart on screen: the one built and not destroyed since.
const drawn = () => {
  const live = mockCharts.filter((c) => c.destroy.mock.calls.length === 0);
  expect(live).toHaveLength(1);
  return live[0];
};
const canvas = (host: HTMLElement) => host.querySelector('canvas')!;
const live = (host: HTMLElement) =>
  host.querySelector<HTMLElement>('[aria-live="polite"]');
const classes = (node: Element | null | undefined) =>
  (node?.getAttribute('class') ?? '').split(/\s+/);
const press = async (target: Element, key: string) => {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
  });
  await act(async () => {
    target.dispatchEvent(event);
  });
  return event;
};
// The point the last key made active, on the chart and on its tooltip.
const active = (chart: MockChart) => ({
  chart: chart.setActiveElements.mock.calls.at(-1),
  tooltip: chart.tooltip.setActiveElements.mock.calls.at(-1),
});
const at = (index: number) => ({
  chart: [[{ datasetIndex: 0, index }]],
  tooltip: [[{ datasetIndex: 0, index }], { x: index * 10, y: 50 }],
});

describe('AnalyticsChart', () => {
  it('draws every daily point, with no merge to 7', async () => {
    await mount(days(REACH));
    const { config } = drawn();

    expect(config.type).toBe('line');
    expect(config.data.datasets[0].data).toEqual(REACH);
    expect(config.data.labels).toHaveLength(30);
  });

  it('draws all 90 days of the longest period', async () => {
    const totals = Array.from({ length: 90 }, (_, i) => i * 3);
    await mount(days(totals));
    const { config } = drawn();

    expect(config.data.datasets[0].data).toEqual(totals);
    expect(config.data.labels).toHaveLength(90);
  });

  it("labels the time axis with short dates in the page's language, left to right", async () => {
    await mount(days(REACH));
    const { x } = drawn().config.options.scales;

    expect(x.display).not.toBe(false);
    expect(x.reverse).toBeFalsy();
    expect(drawn().config.data.labels.slice(0, 2)).toEqual([
      'Oct 12',
      'Oct 13',
    ]);
    expect(drawn().config.data.labels[20]).toBe('Nov 1');
    expect(drawn().config.data.labels[29]).toBe('Nov 10');
  });

  it('keeps the time axis left to right in Arabic, with Latin digits', async () => {
    await i18next.changeLanguage('ar');
    await mount(days(REACH));
    const { config } = drawn();

    expect(config.options.scales.x.reverse).toBeFalsy();
    expect(config.data.labels[0]).toBe('12 أكتوبر');
    expect(config.data.labels[29]).toBe('10 نوفمبر');
    expect(config.data.labels.join(' ')).not.toMatch(/[٠-٩]/);
  });

  // A provider may send a day as a datetime with no offset, which Date reads in
  // the browser's zone, so east of UTC it would be the day before at UTC. A
  // point is the calendar day its date names.
  it('labels each point with the day it names, east of UTC too, whatever time follows', async () => {
    const RealDate = Date;
    // a browser three hours east of UTC, where a time with no offset is local
    class EastOfUtc extends RealDate {
      constructor(...args: [] | [string | number | Date]) {
        const [value] = args;
        if (typeof value === 'string' && /T[\d:.]+$/.test(value)) {
          super(`${value}+03:00`);
        } else {
          super(...args);
        }
      }
    }
    globalThis.Date = EastOfUtc as DateConstructor;
    try {
      await mount([
        { total: 1, date: '2026-11-01T00:00:00' },
        { total: 2, date: '2026-11-02T23:30:00' },
        { total: 3, date: '2026-11-03' },
      ]);
    } finally {
      globalThis.Date = RealDate;
    }

    expect(drawn().config.data.labels).toEqual(['Nov 1', 'Nov 2', 'Nov 3']);
  });

  // A day alone parses as midnight UTC, which west of UTC is the evening
  // before, so the day is formatted at UTC and not in the browser's zone.
  it('labels each point with the day it names, west of UTC too', async () => {
    const RealFormat = Intl.DateTimeFormat;
    // a browser in New York, west of UTC, the zone a format given none takes
    class WestOfUtc extends RealFormat {
      constructor(
        locales?: string | string[],
        options?: Intl.DateTimeFormatOptions
      ) {
        super(locales, { timeZone: 'America/New_York', ...options });
      }
    }
    Intl.DateTimeFormat = WestOfUtc as typeof Intl.DateTimeFormat;
    try {
      await mount([
        { total: 1, date: '2026-11-01' },
        { total: 2, date: '2026-11-02' },
      ]);
    } finally {
      Intl.DateTimeFormat = RealFormat;
    }

    expect(drawn().config.data.labels).toEqual(['Nov 1', 'Nov 2']);
  });

  it('labels the value axis in thousands', async () => {
    await mount(days(REACH));
    const { y } = drawn().config.options.scales;

    expect(y.display).not.toBe(false);
    expect(y.ticks.callback(12400)).toBe('12.4K');
    expect(y.ticks.callback(3000)).toBe('3K');
    expect(y.ticks.callback(500)).toBe('500');
    expect(y.ticks.callback(0)).toBe('0');
  });

  it('labels the value axis in thousands in Arabic, with Latin digits', async () => {
    await i18next.changeLanguage('ar');
    await mount(days(REACH));
    const { y } = drawn().config.options.scales;

    // Intl keeps the number and the word together with a no-break space
    expect(y.ticks.callback(12400)).toBe('12.4\u00a0ألف');
    expect(y.ticks.callback(500)).toBe('500');
  });

  // A metric counted in whole things labels its value axis with whole steps
  // only, never 0.5 on a short range (FR-019, spec 059). The series comes
  // straight from each provider, so a total can arrive as a numeric string,
  // which counts as the number it spells.
  type ValueAxis = {
    max: number;
    ticks: { stepSize: number; callback: (tick: number) => string };
  };
  it.each<[string, number[], number, number]>([
    ['one like', [0, 1, 0], 1, 1],
    ['whole numbers', [0, 1, 2, 1], 1, 2],
    ['a nine', [0, 9, 4], 5, 10],
    ['all zeros', [0, 0, 0], 1, 1],
    [
      'whole numbers sent as numeric strings',
      ['12', '3', '0'] as unknown as number[],
      5,
      15,
    ],
  ])(
    'steps the value axis in whole numbers, for %s',
    async (_, totals, step, top) => {
      await mount(days(totals));
      const y = drawn().config.options.scales.y as unknown as ValueAxis;

      expect(y.ticks.stepSize).toBe(step);
      expect(y.max).toBe(top);
      expect(y.ticks.callback(12400)).toBe('12.4K');
      expect(y.ticks.callback(3)).toBe('3');
    }
  );

  it('steps the value axis in 1, 2, 2.5 or 5 times a power of ten, with a fraction in the series', async () => {
    await mount(days([0.01, 0.034, 0.02]));
    const y = drawn().config.options.scales.y as unknown as ValueAxis;

    expect(y.ticks.stepSize).toBeCloseTo(0.01);
    expect(y.max).toBeCloseTo(0.04);
  });

  // more followers can leave than come
  it.each([
    [[4, -3, 2], -4, 4],
    [[-3, -1, -2], -3, 0],
  ])('keeps the days below 0 of %j on the chart', async (values, min, max) => {
    await mount(days(values));
    const y = drawn().config.options.scales.y as unknown as ValueAxis;

    expect(y.min).toBe(min);
    expect(y.max).toBe(max);
  });

  it('names no highest day when every day is the same', async () => {
    const host = await mount(days([5, 5, 5]));

    expect(host.textContent).toContain('Average 5');
    expect(host.textContent).not.toContain('Highest');
  });

  it('draws a flat line at 0 for a metric whose days are all 0', async () => {
    const host = await mount(days([0, 0, 0, 0]));
    const { config } = drawn();

    expect(config.data.datasets[0].data).toEqual([0, 0, 0, 0]);
    expect(config.options.scales.y.min).toBe(0);
    // no day stands out, so none is named
    expect(host.textContent).toContain('Average 0');
    expect(host.textContent).not.toContain('Highest');
  });

  it.each([
    ['dark', 'rgba(255,255,255,0.14)', '#AEA09D'],
    ['light', '#CFC9C6', '#6F635F'],
  ])(
    'in the %s theme, draws light horizontal gridlines and one teal line, the one colors.scss gives it',
    async (mode, line, muted) => {
      mockMode = mode;
      await mount(days(REACH));
      const { options, data } = drawn().config;

      expect(options.scales.y.grid.color).toBe(line);
      expect(options.scales.x.grid.display).toBe(false);
      expect(options.scales.x.ticks.color).toBe(muted);
      expect(options.scales.y.ticks.color).toBe(muted);
      expect(options.plugins.legend.display).toBe(false);
      expect(data.datasets[0]).toEqual(
        expect.objectContaining({
          borderColor: rgb(TEAL[mode]),
          pointHoverBackgroundColor: rgb(TEAL[mode]),
        })
      );
    }
  );

  // No choice saved, or one Sharek doesn't know: the page is light, so the
  // chart is too
  it.each([
    ['no theme is saved', ''],
    ['the saved theme is unknown', 'purple'],
  ])("draws in the light theme's colours when %s", async (_case, saved) => {
    mockMode = saved;
    await mount(days(REACH));
    const { options, data } = drawn().config;

    expect(data.datasets[0].borderColor).toBe(rgb(TEAL.light));
    expect(options.plugins.tooltip).toEqual(
      expect.objectContaining(chartTooltipColors('light'))
    );
  });

  it('draws the average as a thin muted line across the same days, apart from the data', async () => {
    await mount(days([2, 4, 6]));
    const [, average] = drawn().config.data.datasets;

    expect(drawn().config.data.datasets).toHaveLength(2);
    expect(average.data).toEqual([4, 4, 4]);
    expect(average.borderWidth).toBe(1);
    expect(average.borderColor).toBe(chartTooltipColors('dark').bodyColor);
    expect(average.pointRadius).toBe(0);
  });

  it('writes Average and the highest day with its date above the chart, through t()', async () => {
    const host = await mount(days(REACH));

    expect(host.textContent).toContain('Reach');
    expect(host.textContent).toContain('Average 2,324');
    expect(host.textContent).toContain('Highest 3,410 on Oct 24');
  });

  // the tile over the chart reads 0.1 for the same days
  it.each([
    [[0, 0, 0, 0, 1, 0, 0], 'Average 0.1'],
    [[0, 0, -1, 0, 0], 'Average -0.2'],
    [[12, 13], 'Average 12.5'],
    // the tile shortens it to 2K
    [[2000, 2001], 'Average 2,001'],
  ])('writes the average of %j as "%s"', async (values, text) => {
    const host = await mount(days(values));

    expect(host.textContent).toContain(text);
  });

  it('writes both in Arabic with Latin digits, a percentage marked', async () => {
    await i18next.changeLanguage('ar');
    const host = await mount(days([0.1, 0.5, 0.3]), 'Engagement Rate', {
      ratio: true,
    });

    expect(host.textContent).toContain('\u200E30.00%\u200E');
    expect(host.textContent).toContain('\u200E50.00%\u200E');
    expect(host.textContent).not.toMatch(/[٠-٩]/);
  });

  it('draws a duration as time on the tooltip and above the chart, never as a percentage', async () => {
    const host = await mount(days([37, 194, 3725]), 'Average View Duration', {
      unit: 'seconds',
    });
    const { options } = drawn().config;

    expect(
      options.plugins.tooltip.callbacks.label({ parsed: { y: 194 } })
    ).toBe('3:14');
    expect(host.textContent).toContain('Highest 1:02:05');
    expect(host.textContent).not.toContain('%');
  });

  // a day is titled by its date, and the average's line isn't a point to read
  it('titles the tooltip with the day, and keeps the average out of it', async () => {
    await mount(days(REACH));
    const { callbacks, filter } = drawn().config.options.plugins.tooltip;

    expect(callbacks.title([{ dataIndex: 0 }])).toBe('Mon, Oct 12, 2026');
    expect(filter({ datasetIndex: 0 })).toBe(true);
    expect(filter({ datasetIndex: 1 })).toBe(false);
  });

  it.each([
    ['dark', '#1D1518', '#F7F1EF', '#AEA09D', 'rgba(255,255,255,0.14)'],
    ['light', '#F7F5F4', '#1A1413', '#6F635F', '#CFC9C6'],
  ])(
    "shows the hover tooltip in the %s theme's colours, with the value in the page's language",
    async (mode, backgroundColor, titleColor, bodyColor, borderColor) => {
      mockMode = mode;
      await mount(days(REACH));
      const { options } = drawn().config;

      expect(options.interaction).toEqual({ mode: 'index', intersect: false });
      expect(options.plugins.tooltip).toEqual(
        expect.objectContaining({
          enabled: true,
          backgroundColor,
          titleColor,
          bodyColor,
          borderColor,
        })
      );
      expect(
        options.plugins.tooltip.callbacks.label({ parsed: { y: 3410 } })
      ).toBe('3,410');
    }
  );

  // The top bar's switch tells the open page through modeEmitter; the cookie
  // a chart read on mounting stays as it was (walk 4).
  it('draws again in the light theme when the theme is switched on the page', async () => {
    await mount(days(REACH));
    await act(async () => {
      modeEmitter.emit('mode', 'light');
    });
    const { options } = drawn().config;

    expect(options.scales.y.grid.color).toBe('#CFC9C6');
    expect(options.scales.x.ticks.color).toBe('#6F635F');
    expect(options.plugins.tooltip.backgroundColor).toBe('#F7F5F4');
  });

  it('still follows the theme after another chart unmounts, as a channel switch unmounts them', async () => {
    await mount(days(REACH), 'Reach');
    const other = mounted.shift()!;
    await mount(days(REACH), 'Views');
    act(() => {
      other.unmount();
    });
    await act(async () => {
      modeEmitter.emit('mode', 'light');
    });

    expect(drawn().config.options.scales.y.grid.color).toBe('#CFC9C6');
  });

  // The page's face, which layout.tsx's font-sans gives the body: IBM Plex Sans,
  // and IBM Plex Sans Arabic for Arabic letters. chart.js draws in its own
  // 12px Helvetica unless told (M20).
  const PAGE_FONT =
    '"IBM Plex Sans", "IBM Plex Sans Arabic", "Helvetica Neue", sans-serif';

  it.each(['en', 'ar'])(
    "writes the axes at 11px and the tooltip in the page's face, in %s",
    async (lng) => {
      await i18next.changeLanguage(lng);
      document.body.style.fontFamily = PAGE_FONT;
      await mount(days(REACH));
      const { scales, plugins } = drawn().config.options;

      expect(scales.x.ticks.font).toEqual({ family: PAGE_FONT, size: 11 });
      expect(scales.y.ticks.font).toEqual({ family: PAGE_FONT, size: 11 });
      expect(plugins.tooltip.titleFont).toEqual({
        family: PAGE_FONT,
        size: 12,
        weight: 'normal',
      });
      expect(plugins.tooltip.bodyFont).toEqual({
        family: PAGE_FONT,
        size: 14,
        weight: 'bold',
      });
    }
  );

  it('is focusable and named by its metric, with an empty live line', async () => {
    const host = await mount(days(REACH));

    expect(canvas(host).getAttribute('tabindex')).toBe('0');
    expect(canvas(host).getAttribute('role')).toBe('img');
    expect(canvas(host).getAttribute('aria-label')).toBe('Reach');
    expect(classes(canvas(host))).toEqual(
      expect.arrayContaining([
        'focus-visible:ring-2',
        'focus-visible:ring-brand',
      ])
    );
    expect(live(host)).not.toBeNull();
    expect(live(host)!.textContent).toBe('');
  });

  it('moves the active point with the arrow keys, on the chart and its tooltip, and the live line reads the date and value', async () => {
    const host = await mount(days(REACH));
    const chart = drawn();

    const first = await press(canvas(host), 'ArrowRight');
    expect(first.defaultPrevented).toBe(true);
    expect(active(chart)).toEqual(at(0));
    expect(chart.update).toHaveBeenCalled();
    expect(live(host)!.textContent).toBe('Oct 12: 1,820');

    await press(canvas(host), 'ArrowRight');
    expect(active(chart)).toEqual(at(1));
    expect(live(host)!.textContent).toBe('Oct 13: 2,140');

    await press(canvas(host), 'ArrowLeft');
    expect(active(chart)).toEqual(at(0));
    expect(live(host)!.textContent).toBe('Oct 12: 1,820');

    await press(canvas(host), 'ArrowLeft');
    expect(active(chart)).toEqual(at(0));
  });

  it('starts from the last day with ArrowLeft, and stops there with ArrowRight', async () => {
    const host = await mount(days(REACH));
    const chart = drawn();

    await press(canvas(host), 'ArrowLeft');
    expect(active(chart)).toEqual(at(29));
    expect(live(host)!.textContent).toBe('Nov 10: 2,400');

    await press(canvas(host), 'ArrowRight');
    expect(active(chart)).toEqual(at(29));
  });

  it('moves along the axis in Arabic too, ArrowRight to the next day', async () => {
    await i18next.changeLanguage('ar');
    const host = await mount(days(REACH));
    const chart = drawn();

    await press(canvas(host), 'ArrowRight');
    await press(canvas(host), 'ArrowRight');
    expect(active(chart)).toEqual(at(1));
    expect(live(host)!.textContent).toBe('13 أكتوبر: 2,140');
  });

  it('takes the readout away when the chart loses the focus', async () => {
    const host = await mount(days(REACH));
    const chart = drawn();

    await act(async () => {
      canvas(host).focus();
    });
    await press(canvas(host), 'ArrowRight');
    await act(async () => {
      canvas(host).blur();
    });

    expect(chart.setActiveElements.mock.calls.at(-1)).toEqual([[]]);
    expect(chart.tooltip.setActiveElements.mock.calls.at(-1)?.[0]).toEqual([]);
    expect(live(host)!.textContent).toBe('');
  });

  it("with no data, shows the no-data text in the chart's place, and no canvas", async () => {
    const host = await mount([]);
    const full = await mount(days(REACH));

    expect(host.textContent).toBe('No data for this period');
    expect(host.querySelector('canvas')).toBeNull();
    expect(mockCharts).toHaveLength(1);
    expect(classes(host.firstElementChild)).toEqual(
      expect.arrayContaining(['h-[300px]', 'mobile:h-[200px]'])
    );
    expect(classes(canvas(full).parentElement)).toEqual(
      expect.arrayContaining(['h-[300px]', 'mobile:h-[200px]'])
    );
  });

  it('is built with animation: false under prefers-reduced-motion: reduce', async () => {
    reduced = true;
    await mount(days(REACH));

    expect(REDUCED_MOTION_QUERY).toBe('(prefers-reduced-motion: reduce)');
    expect(drawn().config.options.animation).toBe(false);
  });

  it("is built with ChartSocial's animation otherwise", async () => {
    await mount(days(REACH));

    expect(drawn().config.options.animation).toEqual({
      duration: 750,
      easing: 'easeOutQuart',
    });
  });
});
