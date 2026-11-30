import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { ChartConfiguration } from 'chart.js';

// What each chart was built with, recorded in place of chart.js, which paints
// on a canvas the test DOM can't draw.
const mockConfigs: ChartConfiguration<'line'>[] = [];
jest.mock('chart.js/auto', () => ({
  __esModule: true,
  default: class {
    destroy = jest.fn();
    constructor(
      _canvas: HTMLCanvasElement,
      config: ChartConfiguration<'line'>
    ) {
      mockConfigs.push(config);
    }
  },
}));
// The theme, as the mode cookie holds it; like the library's getCookie, an
// empty cookie gives the hook's initial value.
let mockMode = '';
jest.mock('react-use-cookie', () => ({
  __esModule: true,
  default: (_key: string, initial = '') => [mockMode || initial],
}));

import {
  ChartSocial,
  chartColorSchemes,
} from '@gitroom/frontend/components/analytics/chart-social';

// The per-theme line and fill colours ChartSocial paints with, exported so
// Analytics' MetricChart takes the same brand entry (spec 051, R20). Chart.js
// paints on a canvas, which can't read the CSS tokens, so each theme's RGB is
// written out.
describe('chartColorSchemes', () => {
  it.each(['dark', 'light'])(
    'gives the brand, #B92D43, for purple in the %s theme',
    (mode) => {
      expect(chartColorSchemes(mode).purple).toEqual({
        start: 'rgba(185, 45, 67, 0.8)',
        end: 'rgba(185, 45, 67, 0.1)',
        border: 'rgb(185, 45, 67)',
      });
    }
  );

  it("holds every colour ChartSocial takes, in each theme's own shade", () => {
    const dark = chartColorSchemes('dark');
    const light = chartColorSchemes('light');

    expect(Object.keys(dark)).toEqual([
      'purple',
      'green',
      'blue',
      'pomegranate',
      'saffron',
      'fayrouz',
      'palm',
      'lapis',
      'mulberry',
    ]);
    expect(dark.green.border).toBe('rgb(61, 214, 140)');
    expect(light.green.border).toBe('rgb(30, 158, 90)');
    expect(dark.pomegranate.border).toBe('rgb(224, 99, 120)');
    expect(light.pomegranate.border).toBe('rgb(185, 45, 67)');
  });
});

describe('ChartSocial', () => {
  // happy-dom draws nothing, so the gradient the chart fills with is a stub.
  const canvasProto = window.HTMLCanvasElement.prototype as unknown as {
    getContext: unknown;
  };
  const realGetContext = canvasProto.getContext;

  beforeEach(() => {
    mockConfigs.length = 0;
    canvasProto.getContext = () => ({
      createLinearGradient: () => ({ addColorStop: jest.fn() }),
    });
  });

  afterEach(() => {
    canvasProto.getContext = realGetContext;
    mockMode = '';
  });

  const draw = async () => {
    const root = createRoot(document.createElement('div'));
    await act(async () => {
      root.render(
        <ChartSocial data={[{ date: '1', total: 1 }]} color="green" />
      );
    });
    await act(async () => root.unmount());
    return mockConfigs[0].data.datasets[0].borderColor;
  };

  it('draws with the light scheme when no theme is saved', async () => {
    mockMode = '';
    expect(await draw()).toBe(chartColorSchemes('light').green.border);
  });

  it('draws with the dark scheme when dark is saved', async () => {
    mockMode = 'dark';
    expect(await draw()).toBe(chartColorSchemes('dark').green.border);
  });
});
