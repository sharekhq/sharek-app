import { FC, useMemo, useState } from 'react';
import clsx from 'clsx';
import {
  AnalyticsBreakdownItem,
  AnalyticsMetric,
  formatMetric,
  metricLabel,
  pageLocale,
} from '@gitroom/frontend/components/platform-analytics/analytics.metric';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

// Categorical chart slots in a fixed order. A part takes its slot by its place
// among the parts that show, so four parts never reach a fifth colour.
const chartColors = [
  'bg-newChart1',
  'bg-newChart2',
  'bg-newChart3',
  'bg-newChart4',
];

// the parts of a split are counts
const format = (value: number) => formatMetric(value, {});
const exact = (value: number) => formatMetric(value, {}, false);

const share = (part: number, sum: number) =>
  `${new Intl.NumberFormat(pageLocale()).format(
    Math.round((part / sum) * 100)
  )}%`;

const useParts = (breakdown: AnalyticsBreakdownItem) => {
  const t = useT();
  return breakdown.values
    .map((part) => ({
      label: metricLabel(t, part.label, 'part'),
      total: Number(part.total) || 0,
    }))
    .filter((part) => part.total > 0);
};

// A whole of 2 to 4 parts: one thin bar with true widths, and its legend
const Meter: FC<{ breakdown: AnalyticsBreakdownItem }> = ({ breakdown }) => {
  const parts = useParts(breakdown).map((part, slot) => ({
    ...part,
    color: chartColors[slot],
  }));
  const sum = parts.reduce((all, part) => all + part.total, 0);

  return (
    <div className="flex flex-col gap-[14px]">
      <div className="flex h-[8px] gap-[2px] rounded-full overflow-hidden">
        {parts.map((part) => (
          <div
            key={part.label}
            className={clsx('h-full', part.color)}
            style={{ flexGrow: part.total, flexBasis: 0 }}
          />
        ))}
      </div>
      <div className="flex flex-col gap-[10px]">
        {parts.map((part) => (
          <div
            key={part.label}
            className="flex items-center gap-[8px] text-[14px]"
          >
            <div
              data-testid="split-dot"
              className={clsx(
                'w-[8px] h-[8px] rounded-full shrink-0',
                part.color
              )}
            />
            <div className="flex-1 truncate">{part.label}</div>
            <div className="tabular-nums" title={exact(part.total)}>
              {format(part.total)}
            </div>
            <div className="w-[44px] text-end tabular-nums text-muted">
              <bdi dir="ltr">{share(part.total, sum)}</bdi>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

// 5 parts or more: a ranked list, each bar as long as its part against the
// biggest one
const BarList: FC<{ breakdown: AnalyticsBreakdownItem }> = ({ breakdown }) => {
  const parts = useParts(breakdown).sort((a, b) => b.total - a.total);
  const max = parts[0]?.total || 1;

  return (
    <div className="flex flex-col gap-[10px]">
      {parts.map((part) => (
        <div
          key={part.label}
          className="grid grid-cols-[96px_1fr_48px] items-center gap-[12px] text-[14px]"
        >
          <span className="truncate">{part.label}</span>
          <span
            data-testid="split-bar"
            className={clsx('h-[8px] rounded-e-[4px]', chartColors[0])}
            style={{ width: `${(part.total / max) * 100}%` }}
          />
          <span className="text-end tabular-nums" title={exact(part.total)}>
            {format(part.total)}
          </span>
        </div>
      ))}
    </div>
  );
};

const BreakdownPanel: FC<{
  label: string;
  items: Array<{ metric: string; breakdown: AnalyticsBreakdownItem }>;
}> = ({ label, items }) => {
  const t = useT();
  const [current, setCurrent] = useState(0);
  // the metrics can change under the same panel (another range or channel)
  const index = current < items.length ? current : 0;
  const breakdown = items[index].breakdown;
  const parts = breakdown.values.filter((part) => Number(part.total) > 0);

  return (
    <div className="flex flex-col gap-[16px] h-full p-[20px] mobile:p-[16px] bg-surface border border-line rounded-[12px] min-w-0">
      <div className="flex items-center justify-between gap-[12px] flex-wrap">
        <div className="text-[15px] font-[600]">
          {metricLabel(t, label, 'split')}
        </div>
        {items.length > 1 && (
          <div className="inline-flex items-center shrink-0 gap-[2px] p-[3px] border border-line rounded-[8px]">
            {items.map((item, position) => (
              <button
                type="button"
                key={position}
                aria-pressed={position === index}
                onClick={() => setCurrent(position)}
                className={clsx(
                  'inline-flex items-center justify-center h-[30px] coarse:min-h-[44px] px-[12px] rounded-[6px] text-[13px] whitespace-nowrap cursor-pointer transition-colors focus-visible:ring-2 focus-visible:ring-brand',
                  position === index
                    ? 'font-[600] bg-brandSoft text-brandText hover:text-brandText'
                    : 'font-[500] text-muted hover:text-ink'
                )}
              >
                {metricLabel(t, item.metric)}
              </button>
            ))}
          </div>
        )}
      </div>
      {parts.length <= 4 ? (
        <Meter breakdown={breakdown} />
      ) : (
        <BarList breakdown={breakdown} />
      )}
    </div>
  );
};

// The splits of the metrics, one panel per dimension (content type,
// audience, reaction...) with a toggle between the metrics it splits
export const BreakdownPanels: FC<{ metrics: AnalyticsMetric[] }> = ({
  metrics,
}) => {
  const panels = useMemo(() => {
    const byDimension = new Map<
      string,
      Array<{ metric: string; breakdown: AnalyticsBreakdownItem }>
    >();
    for (const metric of metrics) {
      for (const breakdown of metric.breakdowns || []) {
        if (!breakdown.values.some((part) => Number(part.total) > 0)) {
          continue;
        }
        byDimension.set(breakdown.label, [
          ...(byDimension.get(breakdown.label) || []),
          { metric: metric.label, breakdown },
        ]);
      }
    }
    return [...byDimension.entries()];
  }, [metrics]);

  if (!panels.length) {
    return null;
  }

  return (
    <div className="grid grid-cols-2 mobile:grid-cols-1 gap-[16px]">
      {panels.map(([label, items]) => (
        <div
          key={label}
          className={clsx(
            panels.length === 1 && 'col-span-2 mobile:col-span-1'
          )}
        >
          <BreakdownPanel label={label} items={items} />
        </div>
      ))}
    </div>
  );
};
