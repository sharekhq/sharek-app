'use client';

import { FC, KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import DrawChart from 'chart.js/auto';
import clsx from 'clsx';
import useCookie from 'react-use-cookie';
import { resolveThemeClass } from '@gitroom/helpers/utils/resolve.theme.mode';
import {
  AnalyticsMetric,
  formatMetric,
  metricLabel,
  niceStep,
  pageLocale,
} from '@gitroom/frontend/components/platform-analytics/analytics.metric';
import { modeEmitter } from '@gitroom/frontend/components/layout/mode.component';
import {
  REDUCED_MOTION_QUERY,
  useMediaQuery,
} from '@gitroom/react/helpers/use.media.query';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

// The canvas can't read a CSS variable, so the chart keeps literal copies of
// --cat-fayrouz (colors.scss, each theme) and of the tooltip's colours
const chartLineColors = (mode: string) => {
  const teal = mode === 'dark' ? '0, 165, 188' : '0, 128, 167';
  return { end: `rgba(${teal}, 0.1)`, border: `rgb(${teal})` };
};

export const chartTooltipColors = (mode: string) => ({
  backgroundColor: mode === 'dark' ? '#1D1518' : '#F7F5F4',
  titleColor: mode === 'dark' ? '#F7F1EF' : '#1A1413',
  bodyColor: mode === 'dark' ? '#AEA09D' : '#6F635F',
  borderColor: mode === 'dark' ? 'rgba(255,255,255,0.14)' : '#CFC9C6',
});

// The keys that move the readout, along the time axis, which runs left to
// right in both languages
const STEPS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1 };

// The one large chart of the analytics page: the selected metric day by day,
// in one teal line, with its average and its highest day above it. The canvas
// takes the keyboard too: the arrow keys move the tooltip from day to day, and
// a live line reads the same date and value out.
export const AnalyticsChart: FC<{
  metric: AnalyticsMetric;
  className?: string;
}> = ({ metric, className }) => {
  const t = useT();
  const [savedMode, setMode] = useCookie('mode');
  const mode = resolveThemeClass(savedMode);
  // The cookie is read once, so the theme switch on the open page comes
  // through modeEmitter. Off with its own listener only: the other charts on
  // the page are still listening.
  useEffect(() => {
    modeEmitter.on('mode', setMode);
    return () => {
      modeEmitter.off('mode', setMode);
    };
  }, [setMode]);
  // chart.js animates the canvas itself, out of global.scss's reach (C26)
  const reducedMotion = useMediaQuery(REDUCED_MOTION_QUERY);
  const ref = useRef<HTMLCanvasElement>(null);
  const chart = useRef<DrawChart<'line'> | null>(null);
  const active = useRef<number | null>(null);
  const [readout, setReadout] = useState('');

  const locale = pageLocale();
  const name = metricLabel(t, metric.label);

  const points = useMemo(
    () =>
      (metric.data || []).map((point) => ({
        date: point.date,
        value: Number(point.total) || 0,
      })),
    [metric]
  );

  const format = useMemo(() => {
    // A point is the calendar day it names, its first 10 characters,
    // YYYY-MM-DD, whatever time follows: alone they parse as midnight UTC, so
    // the browser's zone never moves the day
    const short = new Intl.DateTimeFormat(locale, {
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    });
    const long = new Intl.DateTimeFormat(locale, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    });
    const day = (date: string) => new Date(date.slice(0, 10));
    return {
      dates: points.map((point) => short.format(day(point.date))),
      titles: points.map((point) => long.format(day(point.date))),
    };
  }, [points, locale]);

  const whole = points.every((point) => Number.isInteger(point.value));
  const average = points.length
    ? points.reduce((all, point) => all + point.value, 0) / points.length
    : 0;
  // whole counts average as the tile above the chart writes it, 0.1 or 12.5, and
  // to a whole number from where the tile shortens it, 2,324 for its 2.3K
  const counts = whole && !metric.ratio && !metric.average;
  const small = counts && Math.abs(average) < 1000;
  const highest = points.reduce(
    (best, point, index) => (point.value > points[best].value ? index : best),
    0
  );

  // marked: the canvas and the sentences can't isolate a percentage or a
  // duration in Arabic, the mark does
  const exact = (value: number) => formatMetric(value, metric, false, true);

  useEffect(() => {
    if (!points.length) {
      return;
    }
    const line = chartLineColors(mode);
    const tooltip = chartTooltipColors(mode);
    // The page's face (font-sans: IBM Plex Sans, and Plex Sans Arabic for
    // Arabic letters), which chart.js doesn't take from the canvas: it draws
    // in its own 12px Helvetica otherwise
    const family = getComputedStyle(ref.current!).fontFamily;
    // Whole counts step in whole numbers, never 0.5 of a like; the axis ends
    // on whole steps and holds 0 and the days below it (more followers can
    // leave than come), and all zeros draw a flat line
    const values = points.map((point) => point.value);
    const low = Math.min(0, ...values);
    const high = Math.max(0, ...values);
    const step = niceStep(high - low, whole);
    const bottom = step * Math.floor(low / step);
    const top = step * Math.ceil(high / step);

    active.current = null;
    chart.current = new DrawChart(ref.current!, {
      type: 'line',
      options: {
        maintainAspectRatio: false,
        responsive: true,
        animation: reducedMotion
          ? false
          : {
              duration: 750,
              easing: 'easeOutQuart',
            },
        interaction: {
          mode: 'index',
          intersect: false,
        },
        scales: {
          x: {
            grid: {
              display: false,
            },
            border: {
              display: false,
            },
            ticks: {
              color: tooltip.bodyColor,
              font: { family, size: 11 },
              maxRotation: 0,
              maxTicksLimit: 7,
            },
          },
          y: {
            min: bottom,
            max: top || (bottom ? 0 : step),
            grid: {
              color: tooltip.borderColor,
            },
            border: {
              display: false,
            },
            ticks: {
              color: tooltip.bodyColor,
              font: { family, size: 11 },
              stepSize: step,
              callback: (tick) =>
                formatMetric(Number(tick), metric, true, true),
            },
          },
        },
        plugins: {
          legend: {
            display: false,
          },
          tooltip: {
            enabled: true,
            ...tooltip,
            borderWidth: 1,
            padding: 10,
            cornerRadius: 8,
            displayColors: false,
            // the average's line isn't a day to read
            filter: (item) => item.datasetIndex === 0,
            titleFont: {
              family,
              size: 12,
              weight: 'normal',
            },
            bodyFont: {
              family,
              size: 14,
              weight: 'bold',
            },
            callbacks: {
              title: (items) => format.titles[items[0].dataIndex],
              label: (item) => formatMetric(item.parsed.y, metric, false, true),
            },
          },
        },
      },
      data: {
        labels: format.dates,
        datasets: [
          {
            borderColor: line.border,
            borderWidth: 2,
            backgroundColor: line.end,
            fill: true,
            data: points.map((point) => point.value),
            pointRadius: 0,
            pointHoverRadius: 6,
            pointHoverBackgroundColor: line.border,
            pointHoverBorderColor: tooltip.backgroundColor,
            pointHoverBorderWidth: 2,
          },
          {
            borderColor: tooltip.bodyColor,
            borderWidth: 1,
            data: points.map(() => average),
            pointRadius: 0,
            pointHoverRadius: 0,
          },
        ],
      },
    });
    return () => {
      chart.current?.destroy();
    };
  }, [average, format, metric, mode, points, reducedMotion, whole]);

  // The tooltip on the day the keys reached, as a hover shows it, or on none.
  const show = (index: number | null) => {
    const current = chart.current!;
    const elements = index === null ? [] : [{ datasetIndex: 0, index }];
    const point =
      index === null ? { x: 0, y: 0 } : current.getDatasetMeta(0).data[index];
    active.current = index;
    current.setActiveElements(elements);
    current.tooltip?.setActiveElements(elements, { x: point.x, y: point.y });
    current.update();
    setReadout(
      index === null
        ? ''
        : `${format.dates[index]}: ${exact(points[index].value)}`
    );
  };

  const onKeyDown = (event: KeyboardEvent<HTMLCanvasElement>) => {
    const step = STEPS[event.key];
    if (!step) {
      return;
    }
    event.preventDefault();
    // the first key starts from the end it points away from
    const from = active.current ?? (step > 0 ? -1 : points.length);
    show(Math.min(points.length - 1, Math.max(0, from + step)));
  };

  const size = className || 'h-[300px] mobile:h-[200px]';

  if (!points.length) {
    return (
      <div
        className={clsx(
          size,
          'flex items-center justify-center text-[14px] text-muted'
        )}
      >
        {t('no_data_for_period', 'No data for this period')}
      </div>
    );
  }

  return (
    <figure className="flex flex-col gap-[12px] min-w-0">
      <figcaption className="flex items-center flex-wrap gap-x-[16px] gap-y-[2px]">
        <span className="text-[15px] font-[600] text-ink">{name}</span>
        <span className="ms-auto mobile:ms-0 flex flex-wrap gap-x-[16px] text-[13px] text-muted">
          <span className="inline-flex items-center gap-[6px]">
            <span className="w-[14px] h-[2px] bg-muted" aria-hidden="true" />
            {t('analytics_average', 'Average')}{' '}
            {small
              ? formatMetric(average, metric, true, true)
              : exact(counts ? Math.round(average) : average)}
          </span>
          {points.some((point) => point.value < points[highest].value) && (
            <span>
              {t('analytics_highest_on', 'Highest {{value}} on {{date}}', {
                value: exact(points[highest].value),
                date: format.dates[highest],
              })}
            </span>
          )}
        </span>
      </figcaption>
      <div className={clsx('relative', size)} dir="ltr">
        <canvas
          ref={ref}
          className="w-full h-full rounded-[8px] focus-visible:ring-2 focus-visible:ring-brand"
          tabIndex={0}
          role="img"
          aria-label={name}
          onKeyDown={onKeyDown}
          onBlur={() => show(null)}
        />
        <p className="sr-only" aria-live="polite">
          {readout}
        </p>
      </div>
    </figure>
  );
};
