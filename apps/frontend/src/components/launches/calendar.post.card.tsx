'use client';

import {
  CSSProperties,
  forwardRef,
  ReactNode,
  TouchEvent as ReactTouchEvent,
  useCallback,
  useEffect,
  useRef,
} from 'react';
import dayjs from 'dayjs';
import clsx from 'clsx';
import { Integration, Post, State, Tags } from '@prisma/client';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { MOBILE_QUERY } from '@gitroom/react/helpers/use.media.query';
import { CreationMethodBadge } from '@gitroom/frontend/components/launches/creation.method.badge';
import { stripHtmlValidation } from '@gitroom/helpers/utils/strip.html.validation';
import { fromUtc } from '@gitroom/frontend/components/layout/set.timezone';
import { pastTouchSlop } from '@gitroom/frontend/components/launches/helpers/dnd.provider';
import { isUSCitizen } from './helpers/isuscitizen.utils';
import {
  isBrandMark,
  PlatformIcon,
} from '@gitroom/frontend/components/ui/platform.icon.component';

// A finger held still this long on a month chip opens its menu: past the touch
// backend's 400ms pickup (dnd.provider.tsx), so holding and then moving still
// drags, and about when Android would open its own long-press menu.
const HOLD_MENU_MS = 500;

export type CalendarPost = Post & {
  integration: Integration;
  tags: {
    tag: Tags;
  }[];
};

// The card a post is drawn as, wherever it is drawn. The calendar renders it in
// a day cell with its actions attached; the drag layer renders the same card
// under the pointer, because the browser's own drag preview fills in the
// corners the radius cuts away (calendar.drag.layer.tsx). Sharing the component
// rather than the look is the point: a preview that is only nearly the card is
// a preview of something you did not pick up.
export const CalendarPostCard = forwardRef<
  HTMLDivElement,
  {
    post: CalendarPost;
    state: State;
    isBeforeNow: boolean;
    showTime?: boolean;
    // The post's date and time, beside its state in the strip: the search
    // dialog's results, which sit in no day. The calendar's cards go without.
    when?: string;
    // The card in the grid carries its actions menu; the one under the pointer
    // carries no controls, since nothing on it can be pressed mid-drag.
    actions?: ReactNode;
    onClick?: () => void;
    // A month chip at 1025px and below has no room for the actions button: a
    // finger held still on it calls `onHold`, which opens `heldActions`
    // (calendar.tsx). Moving more than a few pixels, lifting or a second
    // finger first cancels it, and the lift that ends a hold is not a tap.
    onHold?: () => void;
    heldActions?: ReactNode;
    // Held above the grid rather than sitting in it. One shadow token or the
    // other — never both, since they are the same property.
    lifted?: boolean;
    // A month chip: at 1025px and below only the channel avatar shows, as
    // upstream draws it (no status chip, tags, text, menu or "!" badge); the
    // status rings it instead, in its chip's colour, and the past grey stays.
    compact?: boolean;
    style?: CSSProperties;
  }
>((props, ref) => {
  const {
    post,
    state,
    isBeforeNow,
    showTime,
    when,
    actions,
    onClick,
    onHold,
    heldActions,
    lifted,
    compact,
    style,
  } = props;
  const t = useT();
  const user = useUser();
  const brandMark = isBrandMark(post.integration?.providerIdentifier);
  const showCreationMethodBadge =
    user?.impersonate &&
    post.creationMethod &&
    post.creationMethod !== 'UNKNOWN';
  // One reading of the status for the chip that names it and for the month
  // chip's ring: a post past its time reads as published.
  const status =
    state === 'ERROR'
      ? 'failed'
      : state === 'DRAFT'
      ? 'draft'
      : state === 'PUBLISHED' || dayjs().isAfter(dayjs.utc(post.publishDate))
      ? 'published'
      : 'scheduled';
  const statusLabel = {
    failed: t('calendar_state_failed', 'Failed'),
    draft: t('draft', 'Draft'),
    published: t('calendar_state_published', 'Published'),
    scheduled: t('calendar_state_scheduled', 'Scheduled'),
  }[status];

  const holdTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined
  );
  // the hold opened the menu during this touch
  const holdOpened = useRef(false);
  // where the finger landed
  const holdFrom = useRef({ x: 0, y: 0 });
  const cancelHold = useCallback(() => clearTimeout(holdTimer.current), []);
  useEffect(() => cancelHold, [cancelHold]);

  const startHold = useCallback(
    (e: ReactTouchEvent) => {
      cancelHold();
      holdOpened.current = false;
      if (
        !onHold ||
        e.touches.length > 1 ||
        !window.matchMedia(MOBILE_QUERY).matches
      ) {
        return;
      }
      const { clientX, clientY } = e.targetTouches[0];
      holdFrom.current = { x: clientX, y: clientY };
      holdTimer.current = setTimeout(() => {
        holdOpened.current = true;
        onHold();
      }, HOLD_MENU_MS);
    },
    [cancelHold, onHold]
  );

  // even a finger held still wanders a few pixels: only the move the touch
  // backend takes for a drag (dnd.provider.tsx) cancels the hold
  const moveHold = useCallback(
    (e: ReactTouchEvent) => {
      const { clientX, clientY } = e.targetTouches[0];
      if (pastTouchSlop(holdFrom.current, { x: clientX, y: clientY })) {
        cancelHold();
      }
    },
    [cancelHold]
  );

  // the browser clicks after a touch that ends unless the touchend is
  // cancelled, and that click would open the post under the menu
  const endHold = useCallback(
    (e: ReactTouchEvent) => {
      cancelHold();
      if (holdOpened.current) {
        e.preventDefault();
      }
    },
    [cancelHold]
  );

  return (
    <div
      ref={ref}
      className={clsx(
        'w-full flex h-full flex-1 flex-col group',
        'relative rounded-[8px] border border-line',
        // a finger holds the card to drag it (dnd.provider.tsx); held that
        // long, iOS would select its text or open the picture's menu
        'coarse:select-none coarse:[-webkit-touch-callout:none]',
        lifted ? 'shadow-card scale-[1.04]' : 'shadow-soft',
        state === 'ERROR' && 'ring-2 ring-error',
        compact && status === 'scheduled' && 'mobile:ring-2 mobile:ring-info',
        compact &&
          status === 'published' &&
          'mobile:ring-2 mobile:ring-success',
        // dashed like the draft chip, and a ring cannot be dashed
        compact &&
          status === 'draft' &&
          'mobile:border-2 mobile:border-dashed mobile:border-muted'
      )}
      style={style}
    >
      {state === 'ERROR' && (
        <div
          className={clsx(
            'absolute -top-[6px] -start-[6px] z-20 w-[18px] h-[18px] rounded-full bg-error flex items-center justify-center text-white text-[11px] font-bold cursor-pointer',
            compact && 'mobile:hidden'
          )}
          data-tooltip-id="tooltip"
          data-tooltip-class-name="!max-w-[400px] break-words"
          data-tooltip-content={
            post.error ||
            t(
              'an_error_occurred_while_publishing_this_post',
              'An error occurred while publishing this post'
            )
          }
        >
          !
        </div>
      )}
      {showCreationMethodBadge && (
        <div className="absolute -bottom-[4px] -end-[4px] z-10">
          <CreationMethodBadge
            creationMethod={post.creationMethod}
            ringColor="var(--new-bgColor)"
          />
        </div>
      )}
      <div
        className={clsx(
          post?.tags?.[0]?.tag?.color ? 'text-white' : 'text-inkSoft',
          'relative text-[11px] max-h-[24px] h-[24px] min-h-[24px] coarse:max-h-[44px] coarse:h-[44px] coarse:min-h-[44px] w-full rounded-t-[8px] flex items-center justify-center gap-[10px] px-[5px] bg-surface2',
          compact && 'mobile:hidden'
        )}
        style={{
          backgroundColor: post?.tags?.[0]?.tag?.color,
        }}
      >
        {status === 'failed' ? (
          <span className="cal-chip cal-chip-error">! {statusLabel}</span>
        ) : status === 'draft' ? (
          <span className="cal-chip cal-chip-draft">{statusLabel}</span>
        ) : status === 'published' ? (
          <span className="cal-chip cal-chip-success">✓ {statusLabel}</span>
        ) : (
          <span className="cal-chip cal-chip-info">{statusLabel}</span>
        )}
        {when && (
          <span
            className={clsx(
              post?.tags?.[0]?.tag?.color ? 'text-shadow-tags' : 'text-muted',
              'whitespace-nowrap truncate min-w-0'
            )}
          >
            <bdi>{when}</bdi>
          </span>
        )}
        {!!post.tags.length && (
          <div
            className={clsx(
              post?.tags?.[0]?.tag?.color ? 'text-shadow-tags' : '',
              'group-hover:invisible coarse:hidden cursor-pointer'
            )}
          >
            {post.tags.map((p) => p.tag.name).join(', ')}
          </div>
        )}
        {actions}
      </div>
      <div
        onClick={onClick}
        onTouchStart={startHold}
        onTouchMove={moveHold}
        onTouchEnd={endHold}
        onTouchCancel={cancelHold}
        className={clsx(
          'gap-[5px] w-full flex h-full flex-1 rounded-b-[8px] p-[8px] text-[14px] bg-surface',
          'relative',
          compact &&
            'mobile:p-[4px] mobile:rounded-[8px] mobile:justify-center',
          isBeforeNow && !brandMark && '!grayscale'
        )}
      >
        {/* the status chip is hidden on a month chip, so its name says it;
            React escapes the text, so i18next must not escape it first */}
        {compact && (
          <span className="hidden mobile:inline mobile:sr-only">
            {t('calendar_post_status_channel', '{{status}}: {{channel}}', {
              status: statusLabel,
              channel: post.integration.name,
              interpolation: { escapeValue: false },
            })}
          </span>
        )}
        {/* a past post is grey as a whole, a brand mark can't be: its avatar,
            text and time are instead (see isBrandMark). The mark is also
            bigger than this avatar, so it sits under it and not on it, and the
            avatar-only cards of the phone month view go without it */}
        <div
          className={clsx(
            'relative min-w-[20px]',
            brandMark && 'flex flex-col items-start gap-[3px] shrink-0'
          )}
        >
          <img
            className={clsx(
              'w-[20px] h-[20px] rounded-[8px]',
              isBeforeNow && brandMark && '!grayscale'
            )}
            src={post.integration.picture! || '/no-picture.jpg'}
          />
          <PlatformIcon
            identifier={post.integration?.providerIdentifier}
            size={12}
            inactive={isBeforeNow}
            className={
              brandMark ? 'relative z-10' : 'absolute z-10 top-[10px] end-0'
            }
            iconClassName="w-[12px] h-[12px] rounded-[8px] border border-fifth"
            markClassName={clsx('bg-surface', compact && 'mobile:hidden')}
          />
        </div>
        <div
          className={clsx(
            'w-full flex-1 flex flex-col min-h-[40px]',
            compact && 'mobile:hidden',
            isBeforeNow && brandMark && '!grayscale'
          )}
        >
          <div className="text-start"></div>
            <div className="w-full relative">
              <div
                dir="auto"
                className="absolute top-0 start-0 w-full text-ellipsis break-words line-clamp-1 [text-align:start]"
              >
                {stripHtmlValidation('none', post.content, false, true, false) ||
                  t('no_content', 'no content')}
              </div>
            </div>
        </div>
        {showTime && (
          <div
            className={clsx(
              'text-muted text-[12px] whitespace-nowrap flex items-center',
              isBeforeNow && brandMark && '!grayscale'
            )}
          >
            {fromUtc(post.publishDate).format(isUSCitizen() ? 'hh:mm A' : 'HH:mm')}
          </div>
        )}
      </div>
      {/* outside the body: a past post's grey is a filter, which would grey
          the list and place it against the body instead of the screen */}
      {heldActions}
    </div>
  );
});
