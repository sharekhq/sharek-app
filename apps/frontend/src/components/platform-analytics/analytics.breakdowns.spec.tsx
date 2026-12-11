import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';

// The splits of the Analytics page (spec 072, C6b): the colour of a part
// follows the order of the parts that show, never its place in the full list.
jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (key: string, fallback: string) =>
    jest.requireActual('i18next').t(key, { defaultValue: fallback }),
}));

import i18next from 'i18next';
import { BreakdownPanels } from '@gitroom/frontend/components/platform-analytics/analytics.breakdowns';
import { AnalyticsMetric } from '@gitroom/frontend/components/platform-analytics/analytics.metric';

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
  await i18next.changeLanguage('en');
});

const render = (metrics: AnalyticsMetric[]) => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  mounted.push(root);
  act(() => root.render(<BreakdownPanels metrics={metrics} />));
  return host;
};

const split = (
  label: string,
  parts: Array<[string, number]>,
  metric = 'Views'
): AnalyticsMetric => ({
  label: metric,
  data: [{ total: 1, date: '2026-11-01' }],
  breakdowns: [
    {
      label,
      values: parts.map(([name, total]) => ({ label: name, total })),
    },
  ],
});

const dots = (host: HTMLElement) =>
  Array.from(host.querySelectorAll('[data-testid="split-dot"]'));
const colourOf = (node: Element) =>
  Array.from(node.classList).find((name) => /^bg-newChart[1-6]$/.test(name));

describe('BreakdownPanels', () => {
  it('gives four parts above 0 out of six four different colours', () => {
    const host = render([
      split('Type', [
        ['Reels', 0],
        ['Posts', 40],
        ['Stories', 0],
        ['Carousels', 30],
        ['Lives', 20],
        ['Videos', 10],
      ]),
    ]);
    const colours = dots(host).map(colourOf);
    expect(colours).toEqual([
      'bg-newChart1',
      'bg-newChart2',
      'bg-newChart3',
      'bg-newChart4',
    ]);
  });

  it('draws two parts as one bar with true widths and a legend', () => {
    const host = render([
      split('Audience', [
        ['Followers', 30],
        ['Others', 10],
      ]),
    ]);
    expect(dots(host)).toHaveLength(2);
    expect(host.textContent).toContain('75%');
    expect(host.textContent).toContain('25%');
  });

  it('draws five parts as a ranked list in one colour', () => {
    const host = render([
      split('Type', [
        ['A', 5],
        ['B', 4],
        ['C', 3],
        ['D', 2],
        ['E', 1],
      ]),
    ]);
    expect(dots(host)).toHaveLength(0);
    const bars = Array.from(host.querySelectorAll('[data-testid="split-bar"]'));
    expect(bars).toHaveLength(5);
    expect(new Set(bars.map(colourOf))).toEqual(new Set(['bg-newChart1']));
  });

  it('switches between the metrics that share a split', () => {
    const host = render([
      split(
        'Type',
        [
          ['Reels', 3],
          ['Posts', 1],
        ],
        'Views'
      ),
      split(
        'Type',
        [
          ['Stories', 3],
          ['Posts', 1],
        ],
        'Likes'
      ),
    ]);
    const buttons = Array.from(host.querySelectorAll('button'));
    expect(buttons.map((b) => b.getAttribute('aria-pressed'))).toEqual([
      'true',
      'false',
    ]);
    act(() => buttons[1].click());
    expect(host.textContent).toContain('Stories');
    expect(host.textContent).not.toContain('Reels');
    expect(
      host.querySelectorAll('button')[1].getAttribute('aria-pressed')
    ).toBe('true');
  });

  it('shows nothing when no part is above 0', () => {
    const host = render([split('Type', [['Reels', 0]])]);
    expect(host.innerHTML).toBe('');
  });

  it('keeps a percentage in its own direction in Arabic', async () => {
    await i18next.changeLanguage('ar');
    const host = render([
      split('Audience', [
        ['Followers', 30],
        ['Others', 10],
      ]),
    ]);
    const shares = Array.from(host.querySelectorAll('bdi[dir="ltr"]')).map(
      (node) => node.textContent
    );
    expect(shares).toEqual(expect.arrayContaining(['75%', '25%']));
  });
});
