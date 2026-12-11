import { FC, useCallback, useMemo, useState } from 'react';
import useSWR from 'swr';
import clsx from 'clsx';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useMediaDirectory } from '@gitroom/react/helpers/use.media.directory';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import { getTimezone } from '@gitroom/frontend/components/layout/set.timezone';
import {
  MetricValue,
  metricLabel,
  pageLocale,
} from '@gitroom/frontend/components/platform-analytics/analytics.metric';

interface ChannelPost {
  id: string;
  content: string;
  image: string;
  publishDate: string;
  releaseURL?: string;
  analytics: Array<{
    label: string;
    total: string;
    average?: boolean;
    ratio?: boolean;
    unit?: 'seconds';
  }>;
}

const useChannelPosts = (integrationId: string, date: number) => {
  const fetch = useFetch();
  // a failed answer is an error SWR asks again for, never posts to draw
  const load = useCallback(async () => {
    const response = await fetch(
      `/analytics/${integrationId}/posts?date=${date}`
    );
    if (!response.ok) {
      throw new Error('Failed to load posts');
    }
    return response.json();
  }, [fetch, integrationId, date]);

  return useSWR<ChannelPost[]>(
    `analytics-posts-${integrationId}-${date}`,
    load,
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      revalidateIfStale: false,
      refreshWhenHidden: false,
      refreshWhenOffline: false,
    }
  );
};

const isVideo = (path: string) => /\.(mp4|mov|webm)(\?|$)/i.test(path);

const CARD =
  'flex flex-col gap-[4px] p-[20px] mobile:p-[16px] bg-surface border border-line rounded-[12px] min-w-0';

// The channel's latest posts of the period with their metrics, sortable by
// any of them. Hidden when the channel has no post metrics.
export const TopPosts: FC<{ integrationId: string; date: number }> = ({
  integrationId,
  date,
}) => {
  const t = useT();
  const mediaDirectory = useMediaDirectory();
  const { data, isLoading } = useChannelPosts(integrationId, date);
  const posts = useMemo(() => (Array.isArray(data) ? data : []), [data]);

  // the metrics most posts have, as columns
  const columns = useMemo(() => {
    const count = new Map<string, number>();
    for (const post of posts) {
      for (const metric of post.analytics) {
        count.set(metric.label, (count.get(metric.label) || 0) + 1);
      }
    }
    return [...count.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([label]) => label);
  }, [posts]);

  const [sortBy, setSortBy] = useState<string>();
  const sortColumn = sortBy && columns.includes(sortBy) ? sortBy : columns[0];

  const sorted = useMemo(() => {
    const value = (post: ChannelPost) =>
      Number(post.analytics.find((p) => p.label === sortColumn)?.total) || 0;
    return [...posts].sort((a, b) => value(b) - value(a));
  }, [posts, sortColumn]);

  const title = (
    <h2 className="text-[15px] font-[600]">
      {t('analytics_latest_posts', 'Your latest posts')}
    </h2>
  );

  if (isLoading) {
    return (
      <div className={CARD}>
        {title}
        <LoadingComponent width={40} height={40} />
      </div>
    );
  }

  if (!columns.length) {
    return null;
  }

  const day = new Intl.DateTimeFormat(pageLocale(), {
    month: 'short',
    day: 'numeric',
    timeZone: getTimezone(),
  });

  return (
    <div className={CARD}>
      {title}
      <p className="text-[13px] text-muted mb-[8px]">
        {t(
          'analytics_latest_posts_hint',
          'Up to 10 posts published with Sharek in this period. Choose a number to sort by it.'
        )}
      </p>
      <div className="flex items-center gap-[12px] px-[8px] text-[13px] text-muted mobile:px-0 mobile:pb-[6px] mobile:overflow-x-auto">
        <span className="flex-1 mobile:hidden">
          {t('analytics_column_post', 'Post')}
        </span>
        <span className="w-[76px] mobile:hidden">
          {t('analytics_column_published', 'Published')}
        </span>
        {columns.map((column) => (
          <button
            type="button"
            key={column}
            data-sort={column}
            aria-pressed={column === sortColumn}
            onClick={() => setSortBy(column)}
            className={clsx(
              'w-[92px] mobile:w-auto mobile:px-[10px] mobile:rounded-full mobile:border mobile:border-line mobile:whitespace-nowrap flex items-center justify-end text-end leading-[1.25] gap-[4px] min-h-[32px] coarse:min-h-[44px] rounded-[6px] focus-visible:ring-2 focus-visible:ring-brand',
              column === sortColumn
                ? 'text-ink font-[600] mobile:bg-brandSoft mobile:text-brandText'
                : 'hover:text-ink font-[500]'
            )}
          >
            {metricLabel(t, column)}
            {column === sortColumn && (
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.6"
                aria-hidden="true"
              >
                <path d="M12 5v14M6 13l6 6 6-6" />
              </svg>
            )}
          </button>
        ))}
      </div>
      {sorted.map((post) => {
        const Row = post.releaseURL ? 'a' : 'div';
        return (
          <Row
            key={post.id}
            data-testid="post-row"
            {...(post.releaseURL && {
              href: post.releaseURL,
              target: '_blank',
              rel: 'noopener noreferrer',
            })}
            className={clsx(
              'flex items-center gap-[12px] p-[8px] mobile:px-0 border-t border-line min-w-0 mobile:flex-col mobile:items-stretch mobile:gap-[8px] mobile:py-[12px]',
              post.releaseURL &&
                'hover:bg-panel focus-visible:ring-2 focus-visible:ring-brand'
            )}
          >
            <span className="flex flex-1 items-center gap-[12px] min-w-0">
              <span className="w-[44px] h-[44px] shrink-0 rounded-[8px] overflow-hidden bg-surface2 flex items-center justify-center">
                {post.image && !isVideo(post.image) ? (
                  <img
                    src={mediaDirectory.set(post.image)}
                    alt=""
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    className="text-muted"
                    aria-hidden="true"
                  >
                    {post.image ? (
                      <path d="M8 5v14l11-7z" />
                    ) : (
                      <path d="M4 6h16M4 12h16M4 18h10" />
                    )}
                  </svg>
                )}
              </span>
              <span className="flex-1 min-w-0 flex flex-col">
                <bdi className="text-[14px] text-ink truncate text-start">
                  {post.content || '-'}
                </bdi>
                <span
                  data-testid="post-date"
                  className="hidden mobile:block text-[12px] text-muted"
                >
                  {day.format(new Date(post.publishDate))}
                </span>
              </span>
              <span
                data-testid="post-date"
                className="w-[76px] text-[13px] text-muted mobile:hidden"
              >
                {day.format(new Date(post.publishDate))}
              </span>
            </span>
            <span className="flex items-center gap-[12px] mobile:justify-between mobile:ps-[56px]">
              {columns.map((column) => {
                const metric = post.analytics.find((p) => p.label === column);
                return (
                  <span
                    key={column}
                    className={clsx(
                      'w-[92px] mobile:w-auto text-end mobile:text-start text-[14px] tabular-nums',
                      column === sortColumn
                        ? 'font-[600] text-ink'
                        : 'text-inkSoft'
                    )}
                  >
                    {metric ? (
                      <MetricValue
                        value={Number(metric.total) || 0}
                        metric={metric}
                      />
                    ) : (
                      '-'
                    )}
                    <span className="hidden mobile:block text-[11px] font-[400] text-muted">
                      {metricLabel(t, column)}
                    </span>
                  </span>
                );
              })}
            </span>
          </Row>
        );
      })}
    </div>
  );
};
