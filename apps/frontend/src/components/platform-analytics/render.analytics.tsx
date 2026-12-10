import { FC, useCallback, useMemo, useState } from 'react';
import clsx from 'clsx';
import { Integration } from '@prisma/client';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import {
  AnalyticsMetric,
  MetricTile,
  MetricValue,
  formatMetric,
  isSeries,
  metricLabel,
  metricTotal,
  pickTiles,
} from '@gitroom/frontend/components/platform-analytics/analytics.metric';
import { AnalyticsChart } from '@gitroom/frontend/components/platform-analytics/analytics.chart';
import { BreakdownPanels } from '@gitroom/frontend/components/platform-analytics/analytics.breakdowns';
import { TopPosts } from '@gitroom/frontend/components/platform-analytics/analytics.top.posts';
import { useReconnectChannel } from '@gitroom/frontend/components/launches/channel.panel';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import { CARD_PADDING } from '@gitroom/frontend/components/ui/page.scroll';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

// Headline numbers on top, fewer on phones: the fifth joins More numbers there
const MAX_TILES = 5;
const MAX_MOBILE_TILES = 4;

const CARD = 'bg-surface border border-line rounded-[12px]';

const EmptyState: FC<{ onRefresh: () => void }> = ({ onRefresh }) => {
  const t = useT();

  return (
    <div className="flex flex-col items-center justify-center py-[48px] px-[24px] bg-newTableHeader border border-newTableBorder rounded-[12px]">
      <div className="w-[48px] h-[48px] mb-[16px] rounded-full bg-brandSoft flex items-center justify-center">
        <svg
          width="24"
          height="24"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          className="text-brand"
        >
          <path d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          <path d="M12 8v4l2 2" />
        </svg>
      </div>
      <p className="text-[15px] text-newTableText text-center mb-[12px]">
        {t(
          'no_analytics_to_show_for_this_channel',
          'No analytics to show for this channel. If you expected to see data, try reconnecting the channel.'
        )}
      </p>
      <button
        type="button"
        onClick={onRefresh}
        className="inline-flex items-center gap-[6px] px-[16px] py-[8px] coarse:min-h-[44px] text-[14px] font-medium text-ink bg-quiet border border-line hover:bg-surface2 rounded-[8px] transition-colors focus-visible:ring-2 focus-visible:ring-brand"
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <path d="M23 4v6h-6M1 20v-6h6" />
          <path d="M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15" />
        </svg>
        {t('reconnect', 'Reconnect')}
      </button>
    </div>
  );
};

export const RenderAnalytics: FC<{
  integration: Integration;
  date: number;
}> = (props) => {
  const { integration, date } = props;
  const fetch = useFetch();

  // A failed answer (a 502 while the backend restarts has a JSON body too) is
  // an error SWR asks again for, never numbers to draw
  const load = useCallback(async () => {
    const response = await fetch(`/analytics/${integration.id}?date=${date}`);
    if (!response.ok) {
      throw new Error('Failed to load analytics');
    }
    return response.json();
  }, [integration, date]);

  // SWR's own loading, per channel and period, so a slower answer for another
  // channel never ends this one's (the page draws this anew for each)
  const { data, isLoading } = useSWR(
    `/analytics-${integration?.id}-${date}`,
    load,
    {
      refreshInterval: 0,
      refreshWhenHidden: false,
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      revalidateIfStale: false,
      refreshWhenOffline: false,
      revalidateOnMount: true,
    }
  );

  const reconnect = useReconnectChannel();

  const t = useT();

  // The metrics worth showing, metrics with a point per day first: they can
  // drive the chart. One is told from another by its place, never its name:
  // Facebook sends two "Reactions".
  const ordered = useMemo(() => {
    const { tiles, rest } = pickTiles(Array.isArray(data) ? data : []);
    return [...tiles, ...rest] as AnalyticsMetric[];
  }, [data]);
  const tiles = ordered.slice(0, MAX_TILES);
  // the tiles phones don't show join the list there
  const more = ordered.slice(MAX_MOBILE_TILES);

  // the page draws this anew for each channel and period, so a choice never
  // outlives them
  const [selected, setSelected] = useState<number>();
  const chosen =
    selected !== undefined && ordered[selected] && isSeries(ordered[selected])
      ? selected
      : ordered.findIndex((metric) => isSeries(metric));

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-[48px]">
        <LoadingComponent />
      </div>
    );
  }

  // a failed answer has no numbers to draw, and SWR asks again
  if (!data) {
    return null;
  }

  if (!ordered.length) {
    return (
      <EmptyState
        onRefresh={reconnect(
          integration as Integration & { identifier: string }
        )}
      />
    );
  }

  return (
    <div className="flex flex-col gap-[16px] mobile:gap-[12px] min-w-0">
      <div
        className={clsx(
          'shrink-0 grid gap-[1px] bg-line border border-line rounded-[12px] overflow-hidden mobile:grid-cols-2',
          [
            '',
            'grid-cols-1',
            'grid-cols-2',
            'grid-cols-3',
            'grid-cols-4',
            'grid-cols-5',
          ][tiles.length]
        )}
      >
        {tiles.map((metric, index) => (
          <MetricTile
            key={index}
            className={clsx(
              index >= MAX_MOBILE_TILES && 'mobile:hidden',
              // an odd last tile on phones takes the whole row
              index === Math.min(tiles.length, MAX_MOBILE_TILES) - 1 &&
                index % 2 === 0 &&
                'mobile:col-span-2'
            )}
            metric={metric}
            selected={chosen === index}
            onClick={() => setSelected(index)}
          />
        ))}
      </div>

      {chosen > -1 && (
        <div className={clsx(CARD, CARD_PADDING, 'min-w-0')}>
          <AnalyticsChart metric={ordered[chosen]} />
        </div>
      )}

      <BreakdownPanels metrics={ordered} />

      {!!more.length && (
        <section
          className={clsx(
            'flex flex-col gap-[8px] min-w-0',
            CARD,
            CARD_PADDING,
            ordered.length <= MAX_TILES && 'hidden mobile:flex'
          )}
        >
          <h2 className="text-[15px] font-[600]">
            {t('analytics_more_numbers', 'More numbers')}
          </h2>
          <div className="grid grid-cols-3 mobile:grid-cols-2 gap-x-[32px] mobile:gap-x-[20px]">
            {more.map((metric, offset) => {
              const index = MAX_MOBILE_TILES + offset;
              const value = metricTotal(metric);
              const content = (
                <>
                  <span className="truncate text-muted">
                    {metricLabel(t, metric.label)}
                  </span>
                  <span
                    className="font-[600] tabular-nums"
                    title={formatMetric(value, metric, false, true)}
                  >
                    <MetricValue value={value} metric={metric} />
                  </span>
                </>
              );
              const row = clsx(
                'flex items-center justify-between gap-[12px] py-[10px] border-b border-line text-[14px] text-start min-w-0',
                // a tile on wide screens, in this list on phones only
                index < MAX_TILES && 'hidden mobile:flex'
              );

              return isSeries(metric) ? (
                <button
                  type="button"
                  key={index}
                  aria-pressed={chosen === index}
                  onClick={() => setSelected(index)}
                  className={clsx(
                    row,
                    'coarse:min-h-[44px] hover:bg-panel focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand',
                    chosen === index && 'bg-panel'
                  )}
                >
                  {content}
                </button>
              ) : (
                <div key={index} className={row}>
                  {content}
                </div>
              );
            })}
          </div>
        </section>
      )}

      <TopPosts integrationId={integration.id} date={date} />
    </div>
  );
};
