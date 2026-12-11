import React, { FC, Fragment, useCallback, useMemo, useState } from 'react';
import useSWR from 'swr';
import clsx from 'clsx';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { stripHtmlValidation } from '@gitroom/helpers/utils/strip.html.validation';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { Select } from '@gitroom/react/form/select';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import { fromUtc } from '@gitroom/frontend/components/layout/set.timezone';
import { CARD_PADDING } from '@gitroom/frontend/components/ui/page.scroll';
import { MissingReleaseModal } from '@gitroom/frontend/components/launches/missing-release.modal';
import { platformLabel } from '@gitroom/frontend/components/launches/helpers/platform-label';
import type { CalendarPost } from '@gitroom/frontend/components/launches/calendar.post.card';
import {
  AnalyticsMetric,
  MetricTile,
  MetricValue,
  formatMetric,
  isSeries,
  metricLabel,
  metricTotal,
  pageLocale,
  pickTiles,
} from '@gitroom/frontend/components/platform-analytics/analytics.metric';
import { BreakdownPanels } from '@gitroom/frontend/components/platform-analytics/analytics.breakdowns';
import { AnalyticsChart } from '@gitroom/frontend/components/platform-analytics/analytics.chart';

// Headline numbers of a post, the rest in one line under them
const MAX_TILES = 4;

const CARD = 'bg-surface border border-line rounded-[12px]';

// A failed answer (a 502 while the backend restarts has a JSON body too) is an
// error SWR asks again for, never numbers to draw
const useLoader = () => {
  const fetch = useFetch();
  return useCallback(
    async (url: string) => {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error('Failed to load statistics');
      }
      return response.json();
    },
    [fetch]
  );
};

// The day the post goes out, in the page's language with Latin digits, on the
// day the user's timezone says
const postDay = (publishDate: CalendarPost['publishDate']) => {
  const date = fromUtc(publishDate);
  return new Intl.DateTimeFormat(pageLocale(), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(date.year(), date.month(), date.date())));
};

// The post the numbers belong to, when the caller knows it: its text without
// formatting in one line, its channel and its date. The picture is the
// channel's, the calendar's answer holds none of the post.
const PostHeader: FC<{ post: CalendarPost }> = ({ post }) => {
  const t = useT();

  return (
    <div
      data-testid="post-header"
      className="flex items-center gap-[12px] min-w-0"
    >
      <img
        alt=""
        className="w-[48px] h-[48px] rounded-[8px] shrink-0"
        src={post.integration?.picture || '/no-picture.jpg'}
      />
      <div className="flex-1 min-w-0 flex flex-col gap-[2px]">
        <div dir="auto" className="text-[14px] truncate [text-align:start]">
          {stripHtmlValidation('none', post.content, false, true, false) ||
            t('no_content', 'no content')}
        </div>
        <div className="text-[12px] text-muted">
          {platformLabel(post.integration?.providerIdentifier)} ·{' '}
          {postDay(post.publishDate)}
        </div>
      </div>
    </div>
  );
};

export const StatisticsModal: FC<{
  postId: string;
  post?: CalendarPost;
}> = (props) => {
  const { postId, post } = props;
  const t = useT();
  const load = useLoader();
  const [dateRange, setDateRange] = useState(7);

  const {
    data: statisticsData,
    error: statisticsError,
    isLoading: isLoadingStatistics,
  } = useSWR(`/posts/${postId}/statistics`, load);

  const {
    data: analyticsData,
    error: analyticsError,
    isLoading: isLoadingAnalytics,
    mutate: mutateAnalytics,
  } = useSWR(`/analytics/post/${postId}?date=${dateRange}`, load, {
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
    revalidateIfStale: false,
    revalidateOnMount: true,
    refreshWhenHidden: false,
    refreshWhenOffline: false,
  });

  const isMissing =
    analyticsData && !Array.isArray(analyticsData) && analyticsData.missing;

  const dateOptions = useMemo(() => {
    return [
      { key: 7, value: t('7_days', '7 Days') },
      { key: 30, value: t('30_days', '30 Days') },
      { key: 90, value: t('90_days', '90 Days') },
    ];
  }, [t]);

  // The numbers worth showing, metrics with a point per day first. One is told
  // from another by its place, never its name.
  const { tiles, rest } = useMemo(() => {
    const picked = pickTiles(Array.isArray(analyticsData) ? analyticsData : []);
    const all = [...picked.tiles, ...picked.rest] as AnalyticsMetric[];
    return { tiles: all.slice(0, MAX_TILES), rest: all.slice(MAX_TILES) };
  }, [analyticsData]);
  const metrics = [...tiles, ...rest];
  const series = metrics.find((metric) => isSeries(metric));

  const isLoading = isLoadingStatistics || isLoadingAnalytics;
  const failure = (
    <div className="text-center text-muted py-[40px]">
      {t(
        'something_went_wrong_please_try_again_later',
        'Something went wrong, please try again later...'
      )}
    </div>
  );

  return (
    <div className="relative min-h-[200px]">
      {isLoading ? (
        <div className="flex items-center justify-center py-[40px]">
          <LoadingComponent />
        </div>
      ) : isMissing ? (
        <MissingReleaseModal
          postId={postId}
          onSuccess={() => mutateAnalytics()}
        />
      ) : analyticsError ? (
        failure
      ) : (
        <div className="flex flex-col gap-[20px]">
          {post && <PostHeader post={post} />}

          {/* Post Analytics Section */}
          {!!metrics.length && (
            <div className="flex flex-col gap-[14px]">
              <div className="flex items-center justify-between">
                <h3 className="text-[15px] font-[600]">
                  {t('post_analytics', 'Post Analytics')}
                </h3>
                <div className="max-w-[150px]">
                  <Select
                    label=""
                    name="date"
                    disableForm={true}
                    hideErrors={true}
                    value={dateRange}
                    onChange={(e) => setDateRange(+e.target.value)}
                  >
                    {dateOptions.map((option) => (
                      <option key={option.key} value={option.key}>
                        {option.value}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>
              <div
                data-testid="tiles"
                className={clsx(
                  'shrink-0 grid gap-[1px] bg-line border border-line rounded-[12px] overflow-hidden mobile:grid-cols-2',
                  [
                    '',
                    'grid-cols-1',
                    'grid-cols-2',
                    'grid-cols-3',
                    'grid-cols-4',
                  ][tiles.length]
                )}
              >
                {tiles.map((metric, index) => (
                  <MetricTile
                    key={index}
                    metric={metric}
                    // an odd last tile on phones takes the whole row
                    className={clsx(
                      index === tiles.length - 1 &&
                        index % 2 === 0 &&
                        'mobile:col-span-2'
                    )}
                  />
                ))}
              </div>
              {!!rest.length && (
                <div className="flex flex-wrap gap-x-[20px] gap-y-[6px] text-[14px]">
                  {rest.map((metric, index) => (
                    <div key={index} className="flex gap-[6px]">
                      <span className="text-muted">
                        {metricLabel(t, metric.label)}
                      </span>
                      <span
                        className="font-[600] tabular-nums"
                        title={formatMetric(
                          metricTotal(metric),
                          metric,
                          false,
                          true
                        )}
                      >
                        <MetricValue
                          value={metricTotal(metric)}
                          metric={metric}
                        />
                      </span>
                    </div>
                  ))}
                </div>
              )}
              <BreakdownPanels metrics={metrics} />
              {series && (
                <div className={clsx(CARD, CARD_PADDING, 'min-w-0')}>
                  <AnalyticsChart metric={series} />
                </div>
              )}
            </div>
          )}

          {/* Short Links Statistics Section */}
          <div className="flex flex-col gap-[10px]">
            <h3 className="text-[15px] font-[600]">
              {t('short_links_statistics', 'Short Links Statistics')}
            </h3>
            {statisticsError ? (
              failure
            ) : statisticsData?.clicks?.length === 0 ? (
              <div className="text-muted text-[14px]">
                {t('no_short_link_results', 'No short link results')}
              </div>
            ) : (
              <div
                className={clsx(
                  CARD,
                  'grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)_72px] overflow-hidden text-[14px]'
                )}
              >
                <div className="px-[12px] py-[8px] bg-panel text-[13px] text-muted">
                  {t('short_link', 'Short Link')}
                </div>
                <div className="px-[12px] py-[8px] bg-panel text-[13px] text-muted">
                  {t('original_link', 'Original Link')}
                </div>
                <div className="px-[12px] py-[8px] bg-panel text-[13px] text-muted text-end">
                  {t('clicks', 'Clicks')}
                </div>
                {statisticsData?.clicks?.map((p: any) => (
                  <Fragment key={p.short}>
                    <div className="px-[12px] py-[10px] border-t border-line truncate">
                      <bdi dir="ltr">{p.short}</bdi>
                    </div>
                    <div className="px-[12px] py-[10px] border-t border-line truncate">
                      <bdi dir="ltr">{p.original}</bdi>
                    </div>
                    <div className="px-[12px] py-[10px] border-t border-line text-end tabular-nums">
                      {p.clicks}
                    </div>
                  </Fragment>
                ))}
              </div>
            )}
          </div>

          {/* No analytics available message */}
          {!metrics.length &&
            !statisticsError &&
            (!statisticsData?.clicks || statisticsData.clicks.length === 0) && (
              <div className="text-center text-muted py-[20px]">
                {t(
                  'no_statistics_available',
                  'No statistics available for this post'
                )}
              </div>
            )}
        </div>
      )}
    </div>
  );
};
