'use client';

import React, {
  FC,
  KeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import clsx from 'clsx';
import useSWRInfinite from 'swr/infinite';
import { useDebounce } from 'use-debounce';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { Button } from '@gitroom/react/form/button';
import {
  CalendarContext,
  useCalendar,
} from '@gitroom/frontend/components/launches/calendar.context';
import {
  usePostActions,
  usePostCardActions,
} from '@gitroom/frontend/components/launches/calendar';
import {
  CalendarPost,
  CalendarPostCard,
} from '@gitroom/frontend/components/launches/calendar.post.card';
import { PostActionsMenu } from '@gitroom/frontend/components/launches/post.actions.menu';
import {
  isolate,
  platformLabel,
} from '@gitroom/frontend/components/launches/helpers/platform-label';
import { SearchIcon } from '@gitroom/frontend/components/ui/icons';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import {
  fromUtc,
  newDayjs,
} from '@gitroom/frontend/components/layout/set.timezone';
import { isUSCitizen } from '@gitroom/frontend/components/launches/helpers/isuscitizen.utils';

const MIN_LETTERS = 2;

// A page can hold fewer than 20 posts while the server says there are more (it
// reads a bounded number of rows per request), so an empty page goes on by
// itself this many times, then leaves the next one to "Load more".
const AUTO_PAGES = 5;

const FIELD =
  'h-[40px] mobile:h-[44px] px-[12px] rounded-[8px] bg-newBgColorInner border border-line text-[14px] text-ink focus-visible:ring-2 focus-visible:ring-brand outline-none';

type SearchPage = { posts: CalendarPost[]; hasMore: boolean; cursor: number };

// The keywords, and what narrows them: one request per page, a page asked for
// with the cursor the one before it answered. A failed answer is an error to
// show, never an empty page.
const useSearchPosts = (params: string) => {
  const fetch = useFetch();
  const getKey = useCallback(
    (_: number, previous: SearchPage | null) =>
      !params || (previous && !previous.hasMore)
        ? null
        : `/posts/search?${params}&cursor=${previous?.cursor ?? 0}`,
    [params]
  );
  const load = useCallback(
    async (url: string): Promise<SearchPage> => {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`${response.status}`);
      }
      return response.json();
    },
    [fetch]
  );
  return useSWRInfinite<SearchPage>(getKey, load, {
    revalidateOnFocus: false,
    shouldRetryOnError: false,
  });
};

// The date and time of a post, with the year when it isn't this year
const whenOf = (publishDate: string | Date) => {
  const date = fromUtc(publishDate);
  return `${date.format(
    date.year() === newDayjs().year() ? 'D MMM' : 'D MMM YYYY'
  )} · ${date.format(isUSCitizen() ? 'hh:mm A' : 'HH:mm')}`;
};

// A result is the calendar's own card, drawn directly: CalendarItem makes it
// draggable, and that needs the calendar's drag provider.
const SearchResult: FC<{
  post: CalendarPost;
  onMutate: () => void;
  onClose: () => void;
}> = ({ post, onMutate, onClose }) => {
  const t = useT();
  const user = useUser();
  const {
    editPost,
    deletePost,
    copyDebugJson,
    openStatistics,
    openMissingRelease,
    openPost,
  } = usePostActions(onMutate, onClose);
  const open = useMemo(() => editPost(post, false), [editPost, post]);
  const actions = usePostCardActions({
    post,
    state: post.state,
    duplicatePost: editPost(post, true),
    copyDebugJson: user?.isSuperAdmin ? copyDebugJson(post) : undefined,
    deletePost: deletePost(post),
    statistics: openStatistics(post),
    missingRelease: openMissingRelease(post.id),
    openPost: openPost(post),
  });

  // the card's own buttons keep their keys: only a key on the result itself opens it
  const press = (e: KeyboardEvent<HTMLLIElement>) => {
    if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      open();
    }
  };

  return (
    <li
      tabIndex={0}
      onKeyDown={press}
      className="list-none rounded-[8px] focus-visible:ring-2 focus-visible:ring-brand outline-none"
    >
      <CalendarPostCard
        post={post}
        state={post.state}
        isBeforeNow={false}
        when={whenOf(post.publishDate)}
        onClick={open}
        actions={
          <PostActionsMenu
            actions={actions}
            label={t('post_actions', 'Post actions')}
          />
        }
      />
    </li>
  );
};

const SearchPostsContent: FC<{ close: () => void }> = ({ close }) => {
  const t = useT();
  const modal = useModals();
  const { integrations } = useCalendar();
  const input = useRef<HTMLInputElement>(null);
  const [keywords, setKeywords] = useState('');
  const [debouncedKeywords] = useDebounce(keywords.trim(), 300);
  const [channel, setChannel] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  const params =
    debouncedKeywords.length < MIN_LETTERS
      ? ''
      : new URLSearchParams({
          keywords: debouncedKeywords,
          ...(channel ? { integrations: channel } : {}),
          ...(startDate
            ? { startDate: newDayjs(startDate).startOf('day').utc().format() }
            : {}),
          ...(endDate
            ? { endDate: newDayjs(endDate).endOf('day').utc().format() }
            : {}),
        }).toString();

  const { data, error, size, setSize, mutate, isValidating } =
    useSearchPosts(params);
  const posts = (data || []).flatMap((page) => page.posts);
  const hasMore = !!data?.[data.length - 1]?.hasMore;
  const loaded = !!data && data.length === size && !isValidating;
  const failed = !!error && !isValidating;
  const goesOn = loaded && !posts.length && hasMore && size < AUTO_PAGES;
  useEffect(() => {
    if (goesOn) {
      setSize(size + 1);
    }
  }, [goesOn, size, setSize]);

  // the editor closes itself through this, and the results show again
  const closeEditor = useCallback(() => {
    modal.closeById('add-edit-modal');
    input.current?.focus();
  }, [modal]);
  const refresh = useCallback(() => {
    mutate();
  }, [mutate]);

  // The window closes on Escape by itself, but its hotkey doesn't hear a key
  // pressed in a field, and the focus starts in one
  const closeFromField = (e: KeyboardEvent<HTMLDivElement>) => {
    if (
      e.key === 'Escape' &&
      /^(INPUT|SELECT)$/.test((e.target as HTMLElement).tagName)
    ) {
      close();
    }
  };

  const message = !params
    ? t('search_posts_hint', 'Type at least 2 letters.')
    : failed
    ? t('search_posts_failed', 'The search failed.')
    : !loaded || goesOn
    ? t('loading', 'Loading...')
    : !posts.length && !hasMore
    ? t(
        'search_posts_none',
        'No posts with “{{word}}”. Try another word or clear the filters.',
        {
          word: isolate(debouncedKeywords),
          interpolation: { escapeValue: false },
        }
      )
    : '';

  return (
    <div
      className="flex flex-col gap-[20px] text-ink"
      onKeyDown={closeFromField}
    >
      <div className="relative">
        <span className="absolute start-[12px] top-1/2 -translate-y-1/2 text-muted pointer-events-none">
          <SearchIcon size={18} />
        </span>
        {/* the same room on both sides: the browser's clear button sits at the
            end of the typed text, which Latin letters on an Arabic page put on
            the icon's side */}
        <input
          ref={input}
          type="search"
          dir="auto"
          autoFocus={true}
          value={keywords}
          onChange={(e) => setKeywords(e.target.value)}
          aria-label={t('search_posts_placeholder', 'Search your posts')}
          placeholder={t('search_posts_placeholder', 'Search your posts')}
          className="w-full h-[44px] px-[38px] rounded-[8px] bg-newBgColorInner border border-line text-[16px] text-ink placeholder:text-muted outline-none placeholder-shown:[direction:inherit] focus-visible:ring-2 focus-visible:ring-brand"
        />
      </div>
      <div className="grid grid-cols-[1fr_160px_160px] mobile:grid-cols-2 gap-[10px] items-end">
        <label className="flex flex-col gap-[6px] text-[13px] text-muted mobile:col-span-2 min-w-0">
          {t('search_posts_channel', 'Channel')}
          <select
            value={channel}
            onChange={(e) => setChannel(e.target.value)}
            className={`${FIELD} w-full`}
          >
            <option value="">
              {t('search_posts_all_channels', 'All channels')}
            </option>
            {integrations.map((integration) => (
              <option key={integration.id} value={integration.id}>
                {integration.name} · {platformLabel(integration.identifier)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-[6px] text-[13px] text-muted min-w-0">
          {t('search_posts_from', 'From')}
          <input
            type="date"
            value={startDate}
            max={endDate || undefined}
            onChange={(e) => setStartDate(e.target.value)}
            className={`${FIELD} w-full`}
          />
        </label>
        <label className="flex flex-col gap-[6px] text-[13px] text-muted min-w-0">
          {t('search_posts_to', 'To')}
          <input
            type="date"
            value={endDate}
            min={startDate || undefined}
            onChange={(e) => setEndDate(e.target.value)}
            className={`${FIELD} w-full`}
          />
        </label>
      </div>
      {/* it clips what it scrolls: the padding leaves room for a card's ring,
          its ! and its badge, which hang outside the card */}
      <div className="flex flex-col gap-[10px] min-h-[200px] max-h-[60vh] overflow-auto p-[8px] -m-[8px]">
        {!!posts.length && (
          <ul className="flex flex-col gap-[10px] p-0 m-0">
            {posts.map((post) => (
              <SearchResult
                key={post.id}
                post={post}
                onMutate={refresh}
                onClose={closeEditor}
              />
            ))}
          </ul>
        )}
        <div
          role="status"
          className={clsx(
            'text-center text-[14px]',
            failed ? 'text-error' : 'text-muted',
            message && (posts.length ? 'py-[8px]' : 'pt-[32px]')
          )}
        >
          {message}
        </div>
        {failed ? (
          <Button
            type="button"
            variant="secondary"
            className="self-center"
            onClick={refresh}
          >
            {t('try_again', 'Try again')}
          </Button>
        ) : (
          loaded &&
          hasMore &&
          !goesOn && (
            <Button
              type="button"
              variant="secondary"
              className="self-center"
              onClick={() => setSize(size + 1)}
            >
              {t('load_more', 'Load more')}
            </Button>
          )
        )}
      </div>
    </div>
  );
};

// The dialog opens above the calendar, outside its tree, so it carries the
// calendar's context for usePostActions and the channel list.
export const SearchPostsModal: FC<{
  calendar: ReturnType<typeof useCalendar>;
  close: () => void;
}> = ({ calendar, close }) => {
  return (
    <CalendarContext.Provider value={calendar}>
      <SearchPostsContent close={close} />
    </CalendarContext.Provider>
  );
};
