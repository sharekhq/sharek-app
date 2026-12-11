import { FC, ReactNode } from 'react';
import clsx from 'clsx';
import i18next from 'i18next';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

export interface AnalyticsBreakdownItem {
  label: string;
  values: Array<{ label: string; total: string | number }>;
}

// A metric as the analytics endpoints return it
export interface AnalyticsMetric {
  label: string;
  data: Array<{ total: string | number; date: string }>;
  percentageChange?: number;
  average?: boolean;
  ratio?: boolean;
  notDaily?: boolean;
  aggregation?: 'sum' | 'average' | 'latest';
  // 'seconds': the value is a duration, shown as a time
  unit?: 'seconds';
  // a rise is bad news, the change's colours swap
  lowerIsBetter?: boolean;
  breakdowns?: AnalyticsBreakdownItem[];
  total?: string;
  previous?: { total: string; from: string; to: string };
}

// The page's language for Analytics' numbers and dates, with Latin digits in
// Arabic too, as formatResetDate has them
export const pageLocale = () => {
  const language = i18next.resolvedLanguage || 'en';
  return language === 'ar' ? 'ar-u-nu-latn' : language;
};

const isArabic = () => pageLocale().startsWith('ar');

// A metric with a point per day can drive the chart, a period total can't
export const isSeries = (metric: AnalyticsMetric) =>
  (metric.data?.length || 0) > 1 && !metric.notDaily;

// The metric's value for the whole period. The service sends it as `total`,
// a response cached before it did gets the same rule here.
export const metricTotal = (metric: AnalyticsMetric): number => {
  if (metric.total !== undefined && metric.total !== '') {
    return Number(metric.total) || 0;
  }

  const values = (metric.data || [])
    .map((point) => Number(point.total))
    .filter((point) => Number.isFinite(point));
  if (!values.length) {
    return 0;
  }

  if (metric.aggregation === 'latest') {
    return values[values.length - 1];
  }

  const sum = values.reduce((all, point) => all + point, 0);
  return metric.average || metric.aggregation === 'average'
    ? sum / values.length
    : sum;
};

type ValueKind = Pick<AnalyticsMetric, 'average' | 'ratio' | 'unit'>;

// A percentage or a duration reads wrongly inside Arabic text unless it keeps
// its own direction
const isIsolated = (metric: ValueKind) =>
  Boolean(metric.unit || metric.ratio || metric.average);

const clock = (seconds: number) => {
  const total = Math.max(0, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = String(total % 60).padStart(2, '0');
  return hours
    ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}`
    : `${minutes}:${rest}`;
};

const percent = (value: number) =>
  `${new Intl.NumberFormat(pageLocale(), {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value)}%`;

// 284K in tiles and lists, the exact value in titles and tooltips. A short
// value under 0.1 keeps a second decimal: 0.02 a day isn't 0. `marked`
// is for a string that goes where no element can isolate it (a title, the
// canvas, a translated sentence): in Arabic a percentage or a duration then
// carries U+200E. In JSX use MetricValue.
export const formatMetric = (
  value: number,
  metric: ValueKind,
  compact = true,
  marked = false
) => {
  // the unit comes first, then a 0-1 ratio, then an average
  let text: string;
  if (metric.unit === 'seconds') {
    text = clock(value);
  } else if (metric.ratio) {
    text = percent(Number(value || 0) * 100);
  } else if (metric.average) {
    text = percent(Number(value || 0));
  } else {
    return new Intl.NumberFormat(
      pageLocale(),
      compact
        ? {
            notation: 'compact',
            maximumFractionDigits: Math.abs(value) < 0.1 ? 2 : 1,
          }
        : { maximumFractionDigits: 2 }
    ).format(value || 0);
  }

  return marked && isArabic() ? `\u200E${text}\u200E` : text;
};

// formatMetric for JSX: a percentage or a duration is isolated in its own <bdi>
export const MetricValue: FC<{
  value: number;
  metric: ValueKind;
  compact?: boolean;
}> = ({ value, metric, compact }) =>
  isIsolated(metric) ? (
    <bdi dir="ltr">{formatMetric(value, metric, compact)}</bdi>
  ) : (
    <>{formatMetric(value, metric, compact)}</>
  );

// The name of a metric, a split or a part of one in the page's language. A key
// nobody has translated gives back the English name.
type MetricFamily = 'metric' | 'split' | 'part';
export const metricLabel = (
  t: (key: string, fallback: string) => string,
  label: string,
  family: MetricFamily = 'metric'
): string => {
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
  return t(`analytics_${family}_${slug}`, label);
};

// The distance between the chart's gridlines: 1, 2, 2.5 or 5 times a power of
// ten, about four of them. Whole values never get a step under 1 (half a like
// is nothing), and a fraction only when the raw step is under 1.
export const niceStep = (max: number, whole = Number.isInteger(max)) => {
  if (!(max > 0)) {
    return 1;
  }

  const raw = max / 4;
  if (whole && raw <= 1) {
    return 1;
  }

  const power = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10]
    .map((multiple) => multiple * power)
    .find(
      (step) => step >= raw && (Number.isInteger(step) || (!whole && raw < 1))
    ) as number;
};

// The headline tiles: a metric with no point isn't shown (a 0 would be
// invented), the ones with days come first, the rest of them go to the list
// below
export const pickTiles = (metrics: AnalyticsMetric[], mobile = false) => {
  const shown = metrics.filter((metric) => metric.data?.length);
  const ordered = [
    ...shown.filter(isSeries),
    ...shown.filter((metric) => !isSeries(metric)),
  ];
  const count = mobile ? 4 : 5;
  return { tiles: ordered.slice(0, count), rest: ordered.slice(count) };
};

// The card the tiles sit in, one column each, two on phones. shrink-0: in a
// scrolling column a clipped grid shrinks to a line.
export const tileGrid = (count: number) =>
  clsx(
    'shrink-0 grid gap-[1px] bg-line border border-line rounded-[12px] overflow-hidden mobile:grid-cols-2',
    [
      '',
      'grid-cols-1',
      'grid-cols-2',
      'grid-cols-3',
      'grid-cols-4',
      'grid-cols-5',
    ][count]
  );

// The change against the previous period, from `previous` alone. None when
// there is none, when it was 0 or when this period has no point.
export const changeAgainstPrevious = (metric: AnalyticsMetric) => {
  const before = Number(metric.previous?.total);
  if (!metric.data?.length || !before) {
    return null;
  }

  const change = ((metricTotal(metric) - before) / Math.abs(before)) * 100;
  return {
    percent: change,
    good: metric.lowerIsBetter ? change <= 0 : change >= 0,
  };
};

const Change: FC<{ metric: AnalyticsMetric }> = ({ metric }) => {
  const t = useT();
  const change = changeAgainstPrevious(metric);
  if (!change || !metric.previous) {
    return null;
  }

  const size = Math.abs(change.percent);
  // a change that reads 0.0% went neither way
  const flat = size.toFixed(1) === '0.0';
  const before = formatMetric(
    Number(metric.previous.total),
    metric,
    true,
    true
  );
  return (
    <>
      <span
        className={clsx(
          'inline-flex items-center gap-[2px] font-[600] whitespace-nowrap shrink-0',
          !flat && (change.good ? 'text-success' : 'text-error')
        )}
      >
        {!flat && (
          <>
            <svg
              width="10"
              height="10"
              viewBox="0 0 12 12"
              fill="currentColor"
              aria-hidden="true"
              className={change.percent < 0 ? 'rotate-180' : ''}
            >
              <path d="M6 2.5L10 7.5H2L6 2.5Z" />
            </svg>
            <span className="sr-only">
              {change.percent < 0
                ? t('analytics_change_less', 'less')
                : t('analytics_change_more', 'more')}
            </span>
          </>
        )}
        <bdi dir="ltr">{size >= 1000 ? '>999' : size.toFixed(1)}%</bdi>
      </span>
      <span
        className="truncate"
        title={`${metric.previous.from} - ${metric.previous.to}`}
      >
        {/* the change takes the place of "Average per day", so a count that
            is a day's average says so here */}
        {t('analytics_vs_previous', 'vs. {{value}}', {
          value:
            metric.aggregation === 'average' && !isIsolated(metric)
              ? t('analytics_per_day', '{{value}} per day', { value: before })
              : before,
        })}
      </span>
    </>
  );
};

// The line under a tile's value, the first of these that applies: the change,
// what a metric with days gives per day, "As of today" for a level, the largest
// part of the first split. A total's one point is the whole period, so it is
// never "per day".
const tileLine = (
  metric: AnalyticsMetric,
  value: number,
  t: ReturnType<typeof useT>
): ReactNode => {
  if (changeAgainstPrevious(metric)) {
    return <Change metric={metric} />;
  }

  if (metric.aggregation === 'latest') {
    return t('analytics_as_of_today', 'As of today');
  }

  if (isSeries(metric)) {
    return metric.average || metric.aggregation === 'average'
      ? t('analytics_average_per_day', 'Average per day')
      : t('analytics_per_day', '{{value}} per day', {
          value: formatMetric(value / metric.data.length, metric, true, true),
        });
  }

  const parts = metric.breakdowns?.[0]?.values || [];
  const sum = parts.reduce((all, part) => all + (Number(part.total) || 0), 0);
  const biggest = [...parts].sort(
    (a, b) => (Number(b.total) || 0) - (Number(a.total) || 0)
  )[0];
  if (biggest && sum) {
    const share = Math.round(((Number(biggest.total) || 0) / sum) * 100);
    return (
      <>
        {metricLabel(t, biggest.label, 'part')} <bdi dir="ltr">{share}%</bdi>
      </>
    );
  }

  return null;
};

// One headline number. A metric with a point per day is a button that shows
// itself in the chart.
export const MetricTile: FC<{
  metric: AnalyticsMetric;
  selected?: boolean;
  onClick?: () => void;
  className?: string;
}> = ({ metric, selected, onClick, className: extraClassName }) => {
  const t = useT();
  const value = metricTotal(metric);
  const line = tileLine(metric, value, t);
  const pressable = Boolean(onClick) && isSeries(metric);
  const className = clsx(
    extraClassName,
    'relative flex flex-col gap-[2px] px-[16px] py-[14px] mobile:px-[12px] mobile:py-[12px] min-w-0 text-start',
    // one or the other: with both, the later one in the built CSS wins
    selected ? 'bg-panel' : 'bg-surface',
    pressable &&
      'cursor-pointer hover:bg-panel focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand'
  );

  const content = (
    <>
      <div className="flex items-center gap-[6px] min-w-0 text-[13px] font-[500] text-muted">
        <span className="truncate">{metricLabel(t, metric.label)}</span>
        {pressable && (
          <svg
            width="14"
            height="14"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className={clsx(
              'shrink-0',
              selected ? 'text-catFayrouz' : 'opacity-60'
            )}
          >
            <path d="M1.5 12L6 7.5l3 3 5.5-6" />
          </svg>
        )}
      </div>
      <div
        className="text-[26px] mobile:text-[22px] leading-[1.25] font-[600] text-ink whitespace-nowrap tabular-nums"
        title={formatMetric(value, metric, false, true)}
      >
        <MetricValue value={value} metric={metric} />
      </div>
      {line && (
        <div
          data-testid="metric-line"
          className="flex flex-wrap items-center gap-x-[6px] min-h-[18px] text-[12px] text-muted min-w-0"
        >
          {line}
        </div>
      )}
      {selected && (
        <div className="absolute inset-x-0 bottom-0 h-[3px] bg-catFayrouz" />
      )}
    </>
  );

  return pressable ? (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={Boolean(selected)}
      className={className}
    >
      {content}
    </button>
  ) : (
    <div className={className}>{content}</div>
  );
};
