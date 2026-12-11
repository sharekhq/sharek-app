'use client';

import {
  ComponentProps,
  FC,
  forwardRef,
  KeyboardEvent,
  ReactNode,
  useCallback,
  useMemo,
  useRef,
  useState,
} from 'react';
import clsx from 'clsx';
import { groupBy } from 'lodash';
import { useRouter } from 'next/navigation';
import { useDrag, useDrop } from 'react-dnd';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import {
  CustomVariables,
  useAddProvider,
  useExtensionConnect,
} from '@gitroom/frontend/components/launches/add.provider.component';
import { PostActionsMenu } from '@gitroom/frontend/components/launches/post.actions.menu';
import { Check } from '@gitroom/frontend/components/launches/tags.component';
import {
  BrandsIcon,
  CheckmarkIcon,
  PencilIcon,
} from '@gitroom/frontend/components/ui/icons';
import { customerHue } from '@gitroom/frontend/components/launches/helpers/customer-hue';
import { platformLabel } from '@gitroom/frontend/components/launches/helpers/platform-label';
import { NoChannelsIllustration } from '@gitroom/frontend/components/launches/no-channels.illustration';
import ImageWithFallback from '@gitroom/react/helpers/image.with.fallback';
import {
  isBrandMark,
  PlatformIcon,
} from '@gitroom/frontend/components/ui/platform.icon.component';

// A channel as GET /integrations/list gives it: the fields the list reads
// (data-model.md), and the Brands page.
export interface Channel {
  id: string;
  internalId: string;
  name: string;
  identifier: string;
  picture?: string | null;
  type: string;
  disabled?: boolean;
  refreshNeeded?: boolean;
  inBetweenSteps?: boolean;
  isCustomFields?: boolean;
  isChromeExtension?: boolean;
  analyticsDays?: number[];
  customFields?: ComponentProps<typeof CustomVariables>['variables'];
  customer?: { id?: string; name?: string } | null;
}

// What a tick means on the page the list is on (contracts/channel-panel.md):
// on the calendar, that the channel's posts show; on Samy, that Samy may use
// the channel; on Analytics, that its numbers show.
type PanelMode = 'calendar' | 'samy' | 'analytics';

// Code-unit order, as lodash's orderBy compares, so the calendar keeps
// today's order wherever today's had no tie (C14).
const byValue = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// One collation whatever the page's language, so English and Arabic pages
// agree: case-blind, with numbers by value, "Client 2" before "Client 10" (R2).
const collate = (a: string, b: string) =>
  a.localeCompare(b, 'en', { sensitivity: 'base', numeric: true });

// Social before article, enabled before disabled, then platform, name and id,
// so no two channels tie and two loads never swap them (R2, C14).
export const compareChannels = (a: Channel, b: Channel) =>
  byValue(b.type, a.type) ||
  Number(!!a.disabled) - Number(!!b.disabled) ||
  byValue(a.identifier, b.identifier) ||
  collate(a.name, b.name) ||
  byValue(a.id, b.id);

// Customers A to Z, the id breaking a tie, as the list orders its groups (R2)
// and the Brands page its brands.
export const compareCustomers = (
  a: { id: string; name: string },
  b: { id: string; name: string }
) => collate(a.name, b.name) || byValue(a.id, b.id);

// The list's groups: the channels with no customer first, then each customer
// A to Z, each group's channels in compareChannels order (R2). A customer
// with no channel has no group, unless it is among `brands`, the calendar's
// every brand: then its group has no channels (spec 058, R7). A group listed
// there takes its name from there, since the drag's move gives the channel it
// drops `customer: { id }` alone until the list reloads, which would draw the
// group with no name, out of its place, for that round trip.
export const orderChannels = (
  list: Channel[],
  brands: Array<{ id: string; name: string }> = []
) => {
  const grouped = groupBy(list, (channel) => channel.customer?.id || '');
  return [
    ...Object.values(grouped).map((channels) => {
      const { customer } = channels[0];
      return {
        customer: customer?.id
          ? {
              id: customer.id,
              name:
                (brands.find(({ id }) => id === customer.id) ?? customer)
                  .name || '',
            }
          : null,
        channels: [...channels].sort(compareChannels),
      };
    }),
    ...brands
      .filter(({ id }) => !grouped[id])
      .map(({ id, name }) => ({ customer: { id, name }, channels: [] })),
  ].sort((a, b) =>
    !a.customer
      ? -1
      : !b.customer
      ? 1
      : compareCustomers(a.customer, b.customer)
  );
};

// data-model.md's usable table, one rule per page (C20): whether a row can be
// ticked or picked. It takes only the fields the rules read, so the calendar's
// top bar can ask it of the calendar's channels too, and on Analytics the
// page's word on which platforms have statistics (C7).
type UsableFields = Pick<
  Channel,
  'disabled' | 'refreshNeeded' | 'inBetweenSteps'
>;
type UsableRule = <T extends UsableFields>(
  channel: T,
  hasStatistics?: (channel: T) => boolean
) => boolean;
const USABLE: Record<PanelMode, UsableRule> = {
  // a disabled channel's posts always show, so it can't be hidden (C5)
  calendar: (channel) => !channel.disabled,
  // Samy can't post to a channel over the plan, disconnected or not set up
  samy: (channel) =>
    !channel.disabled && !channel.refreshNeeded && !channel.inBetweenSteps,
  // Analytics reads no numbers from such a channel, nor from a platform that
  // has none (C7)
  analytics: (channel, hasStatistics) =>
    USABLE.samy(channel) && !!hasStatistics?.(channel),
};

export const isUsable = <T extends UsableFields>(
  channel: T,
  mode: PanelMode,
  hasStatistics?: (channel: T) => boolean
) => USABLE[mode](channel, hasStatistics);

// Reconnect from any page (R4): the calendar's refreshChannel, moved here so
// its ⋯ menu and every page's rows share it. A channel in, a handler out.
export const useReconnectChannel = () => {
  const fetch = useFetch();
  const router = useRouter();
  const modal = useModals();
  const t = useT();
  const extensionConnect = useExtensionConnect();
  return useCallback(
    (
        integration: Pick<
          Channel,
          | 'identifier'
          | 'internalId'
          | 'isCustomFields'
          | 'isChromeExtension'
          | 'customFields'
        >
      ) =>
      async () => {
        // Custom-fields providers (Bluesky, etc.) have no OAuth URL to redirect
        // to: reconnect by re-entering the credentials, like the menu does.
        if (integration.isCustomFields) {
          modal.openModal({
            title: t('custom_url', 'Custom URL'),
            withCloseButton: false,
            children: (
              <CustomVariables
                identifier={integration.identifier}
                gotoUrl={(url: string) => router.push(url)}
                variables={integration.customFields || []}
              />
            ),
          });
          return;
        }

        if (integration.isChromeExtension) {
          await extensionConnect(integration.identifier, {
            refresh: integration.internalId,
          });
          return;
        }

        const { url } = await (
          await fetch(
            `/integrations/social/${integration.identifier}?refresh=${integration.internalId}`,
            {
              method: 'GET',
            }
          )
        ).json();
        window.location.href = url;
      },
    []
  );
};

// Samy's chats panel and chat header take the list's ring too
export const FOCUS_RING = 'focus-visible:ring-2 focus-visible:ring-brand';
const ICON_BUTTON = clsx(
  'flex items-center justify-center w-[36px] h-[36px] coarse:w-[44px] coarse:h-[44px] rounded-[8px] text-muted hover:bg-surface2 hover:text-ink transition-colors cursor-pointer',
  FOCUS_RING
);
// Reconnect and Finish setup, beside a row's main button and never inside it
const ROW_ACTION = clsx(
  'shrink-0 flex items-center min-h-[28px] coarse:min-h-[44px] px-[6px] rounded-[6px] text-[12px] font-[600] text-error underline underline-offset-2 whitespace-nowrap',
  FOCUS_RING
);
// A link at the end of a line of text: the hint's Show all, and Add channels
// under a brand with no channels
const LINK = clsx(
  'inline-flex items-center coarse:min-h-[44px] rounded-[4px] font-[600] text-brandText hover:underline underline-offset-2',
  FOCUS_RING
);

// The channel's picture with its platform's badge, moved from the calendar's
// old rail, at the list's 16px (C13). Decoration: it sits only in a row's main
// button, which the channel's name already names. A brand mark (YouTube's)
// can't be dimmed, so there `className` dims the picture alone and the mark
// takes its inactive version (see isBrandMark); on its 36px picture it stays
// on the corner, as on the calendar's day view.
export const ChannelPicture: FC<{
  channel: Channel;
  className?: string;
  inactive?: boolean;
}> = ({ channel, className, inactive }) => {
  const brandMark = isBrandMark(channel.identifier);
  return (
    <span
      className={clsx(
        'relative gap-[6px] flex justify-center items-center flex-none',
        !brandMark && className
      )}
    >
      <ImageWithFallback
        fallbackSrc={'/no-picture.jpg'}
        src={channel.picture || '/no-picture.jpg'}
        className={clsx(
          'rounded-[8px] min-w-[36px] min-h-[36px]',
          brandMark && className
        )}
        alt=""
        width={36}
        height={36}
      />
      <span aria-hidden="true">
        <PlatformIcon
          identifier={channel.identifier}
          size={16}
          inactive={inactive}
          className="absolute z-10 bottom-[5px] -end-[5px]"
          iconClassName="rounded-[8px] border border-fifth"
          markClassName="bg-surface"
        />
      </span>
    </span>
  );
};

// A row: the picture, the name in its own direction, and a second line with
// the first state that applies, else the platform (data-model.md). Collapsed,
// the picture alone, named by the channel and any state it needs fixed.
//
// The main button is the row's checkbox, checked while the channel's posts
// show, or on Samy while it's picked. On Analytics it's a radio, checked while
// the channel's numbers show, and that row is tinted, its name bold. A dimmed
// row, the calendar's hidden one, greys only its picture and sets its name in
// text-muted, so its text keeps AA; a row that can't change keeps today's
// opacity-50 on its picture, its name and its Check or radio (C25).
const ChannelRow: FC<{
  channel: Channel;
  collapsed: boolean;
  checked: boolean;
  dimmed: boolean;
  usable: boolean;
  /** one choice among the rows, Analytics' */
  radio: boolean;
  /** the radios' one Tab stop */
  tabStop: boolean;
  /** the page says the channel's platform has no numbers (C7) */
  noStatistics: boolean;
  /** the enabled channels fill the plan, the old rail's tooltip condition */
  atPlanLimit: boolean;
  onToggle: () => void;
  onReconnect: () => void;
  onFinishSetup: () => void;
  /** the ⋯ menu, between the row's actions and its Check */
  menu?: ReactNode;
}> = ({
  channel,
  collapsed,
  checked,
  dimmed,
  usable,
  radio,
  tabStop,
  noStatistics,
  atPlanLimit,
  onToggle,
  onReconnect,
  onFinishSetup,
  menu,
}) => {
  const t = useT();
  // What a channel needs fixed, disconnected before needs setup: the state its
  // second line says, or collapsed its name, and the action that fixes it. A
  // disabled channel has none.
  const fix = channel.disabled
    ? null
    : channel.refreshNeeded
    ? {
        state: t('channel_disconnected', 'Disconnected'),
        label: t('reconnect', 'Reconnect'),
        onClick: onReconnect,
      }
    : channel.inBetweenSteps
    ? {
        state: t('channel_needs_setup', 'Needs setup'),
        label: t('finish_setup', 'Finish setup'),
        onClick: onFinishSetup,
      }
    : null;
  const overPlan = !!channel.disabled && atPlanLimit;
  const chosen = radio && checked;
  const toggle = () => usable && onToggle();
  const named = fix ? `${channel.name} · ${fix.state}` : channel.name;

  // aria-disabled, not disabled, keeps a disabled checkbox in the Tab order, so
  // its reason can be reached; the radios are one Tab stop, and their arrow
  // keys pass a disabled one over
  const main = (
    <button
      type="button"
      role={radio ? 'radio' : 'checkbox'}
      aria-checked={checked}
      aria-disabled={!usable}
      tabIndex={radio ? (tabStop ? 0 : -1) : undefined}
      onClick={toggle}
      {...(collapsed
        ? {
            'aria-label': named,
            'data-tooltip-id': 'tooltip',
            'data-tooltip-content': named,
          }
        : overPlan
        ? {
            'data-tooltip-id': 'tooltip',
            'data-tooltip-content': t(
              'channel_disabled_upgrade_plan',
              'This channel is disabled, please upgrade your plan to enable it.'
            ),
          }
        : {})}
      className={clsx(
        'flex items-center gap-[12px] py-[8px] rounded-[8px] text-start coarse:min-h-[44px] coarse:min-w-[44px]',
        !collapsed && 'flex-1 min-w-0',
        FOCUS_RING
      )}
    >
      <ChannelPicture
        channel={channel}
        className={clsx(dimmed && 'grayscale', !usable && 'opacity-50')}
        inactive={!usable}
      />
      {!collapsed && (
        <span className="flex-1 min-w-0 flex flex-col gap-[1px]">
          <bdi
            className={clsx(
              'text-[14px] truncate',
              chosen ? 'font-[600]' : 'font-[500]',
              dimmed ? 'text-muted' : 'text-ink',
              !usable && 'opacity-50'
            )}
          >
            {channel.name}
          </bdi>
          <span
            className={clsx(
              'text-[12px] truncate',
              fix ? 'text-error' : 'text-muted'
            )}
          >
            {/* over the plan only at its limit; under it, the channel was
                disabled by hand from its ⋯ menu */}
            {overPlan
              ? t('channel_disabled_over_plan', 'Disabled · over your plan')
              : channel.disabled
              ? t('channel_disabled', 'Channel Disabled')
              : fix
              ? fix.state
              : noStatistics
              ? t(
                  'no_statistics_for_platform',
                  'No statistics for this platform'
                )
              : platformLabel(channel.identifier)}
          </span>
        </span>
      )}
    </button>
  );

  return (
    <div
      className={clsx(
        'group flex items-center gap-[6px] min-h-[52px] mobile:min-h-[56px] rounded-[10px] transition-colors',
        // a hover tint would replace the chosen row's
        chosen ? 'bg-brandSoft2' : 'hover:bg-boxHover',
        collapsed ? 'justify-center' : 'px-[8px]'
      )}
    >
      {collapsed && fix ? (
        // The old rail's red ! on the picture's corner, as the post card draws
        // its own, a button of its own beside the picture's and never inside
        // it, so a click on the picture still ticks. The rail never shows at
        // 1025px and below, so it keeps its 18px on a touch screen too: 44px
        // would cover the picture.
        <span className="relative flex">
          {main}
          <button
            type="button"
            aria-label={fix.label}
            onClick={fix.onClick}
            className={clsx(
              'absolute top-[2px] -start-[6px] w-[18px] h-[18px] rounded-full bg-error flex items-center justify-center text-white text-[11px] font-bold',
              FOCUS_RING
            )}
          >
            !
          </button>
        </span>
      ) : (
        main
      )}
      {!collapsed && fix && (
        <button type="button" onClick={fix.onClick} className={ROW_ACTION}>
          {fix.label}
        </button>
      )}
      {/* The ⋯ shows on its row's hover, while the focus is anywhere in its
          row, its own included, and always on a touch screen. Its menu opens
          inside it, so it also shows while that is open, and while a list the
          menu hands off to (Move to brand) is open, its box marked data-open:
          on a wide screen that list is in the body, so the row loses its hover
          and its focus once they move into it, and at 1025px and below its
          sheet renders in here. */}
      {!collapsed && menu && (
        <span className="flex opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 has-[[aria-expanded=true]]:opacity-100 has-[[data-open]]:opacity-100 coarse:opacity-100 transition-opacity">
          {menu}
        </span>
      )}
      {!collapsed && (
        <span className={clsx('flex', !usable && 'opacity-50')}>
          {radio ? (
            // the look of the app's radios, at the Check's 20px
            <span
              onClick={toggle}
              className={clsx(
                'flex w-[20px] h-[20px] rounded-full border-[1.5px] justify-center items-center transition-colors',
                checked ? 'border-brand' : 'border-muted'
              )}
            >
              {checked && (
                <span className="w-[10px] h-[10px] rounded-full bg-brand" />
              )}
            </span>
          ) : (
            <Check value={checked} onChange={toggle} />
          )}
        </span>
      )}
    </div>
  );
};

// A row a mouse or a held finger carries to a customer, as the old rail's
// was. Rendered only with onMoveToCustomer, so a page without DNDProvider
// never calls useDrag (C16).
const DraggableChannel: FC<{ id: string; children: ReactNode }> = ({
  id,
  children,
}) => {
  const [, drag] = useDrag(() => ({
    type: 'menu',
    item: { id },
  }));
  // a connector returns an element, which React 19's ref types refuse
  const attach = useCallback(
    (element: HTMLDivElement | null) => {
      drag(element);
    },
    [drag]
  );
  return <div ref={attach}>{children}</div>;
};

// A customer's group, header and rows, or the channels with no customer, ''
// (C27), taking a dropped channel as the old rail's groups did (C16).
const CustomerDropZone: FC<{
  customerId: string;
  onMoveToCustomer: (channelId: string, customerId: string) => void;
  children: ReactNode;
}> = ({ customerId, onMoveToCustomer, children }) => {
  const [{ isOver }, drop] = useDrop(
    () => ({
      accept: 'menu',
      drop: (item: { id: string }) => onMoveToCustomer(item.id, customerId),
      collect: (monitor) => ({
        isOver: !!monitor.isOver(),
      }),
    }),
    [customerId, onMoveToCustomer]
  );
  const attach = useCallback(
    (element: HTMLDivElement | null) => {
      drop(element);
    },
    [drop]
  );
  return (
    <div
      ref={attach}
      className={clsx(
        'rounded-[10px]',
        isOver && 'bg-brandSoft ring-1 ring-inset ring-brand'
      )}
    >
      {children}
    </div>
  );
};

// A customer's channels, under a header that opens and closes them. Whether
// it's open is kept under '<name>_isOpen', as the calendar always has, so
// people's choices carry over and the three pages share them (R5). Beside the
// chevron, the rename pencil when the page passes onRename, which turns the
// name into a field in its row (R10), and the customer's tick over its usable
// channels when it passes onToggle: on, off or mixed.
const CustomerGroup: FC<{
  customer: { id: string; name: string };
  count: number;
  collapsed: boolean;
  checked: boolean | 'mixed';
  /** no usable channel to tick */
  disabled: boolean;
  onToggle?: () => void;
  /** saves a new name; settles once the list has it, or after a refusal */
  onRename?: (name: string) => Promise<unknown>;
  children: ReactNode;
}> = ({
  customer,
  count,
  collapsed,
  checked,
  disabled,
  onToggle,
  onRename,
  children,
}) => {
  const t = useT();
  const [isOpen, setIsOpen] = useState(
    !!+(localStorage.getItem(customer.name + '_isOpen') || '1')
  );
  const changeOpenClose = () => {
    setIsOpen(!isOpen);
    localStorage.setItem(customer.name + '_isOpen', isOpen ? '0' : '1');
  };
  const [renaming, setRenaming] = useState(false);
  // The typed name shows until the rename settles, by when the list gives
  // the new one, or still the old one after a refusal.
  const [saving, setSaving] = useState<string>();
  const name = saving ?? customer.name;
  const save = async (typed: string) => {
    setSaving(typed);
    try {
      await onRename?.(typed);
    } finally {
      setSaving(undefined);
    }
  };

  // down when open; closed, it points the way the page reads
  const chevron = (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={clsx(
        'flex-none text-muted transition-transform',
        !isOpen && '-rotate-90 rtl:rotate-90'
      )}
    >
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
  const dot = (
    <span
      aria-hidden="true"
      className={clsx(
        'w-[8px] h-[8px] rounded-full flex-none',
        customerHue(name)
      )}
    />
  );

  return (
    <div role="group" aria-label={name} className="flex flex-col gap-[2px]">
      {/* 4px here and the chevron button's 4px put the chevron over the
          rows' pictures, and the tick over their Checks (M8); on a touch
          screen the tick's 44px button keeps its box at its end, 4px in
          (M11) */}
      <div className="group flex items-center gap-[4px] px-[4px]">
        {renaming ? (
          // the field fills the row from where the name was, the chevron and
          // the dot where the chevron button has them
          <div className="flex-1 min-w-0 flex items-center gap-[8px] min-h-[36px] coarse:min-h-[44px] px-[4px]">
            {chevron}
            {dot}
            <div className="flex-1 min-w-0">
              <NameField
                value={customer.name}
                label={t('edit_group_name', 'Rename brand')}
                onSave={save}
                onClose={() => setRenaming(false)}
              />
            </div>
          </div>
        ) : (
          <button
            type="button"
            aria-expanded={isOpen}
            onClick={changeOpenClose}
            {...(collapsed
              ? {
                  'aria-label': name,
                  'data-tooltip-id': 'tooltip',
                  'data-tooltip-content': name,
                }
              : {})}
            className={clsx(
              'flex-1 min-w-0 flex items-center gap-[8px] min-h-[36px] coarse:min-h-[44px] coarse:min-w-[44px] px-[4px] rounded-[8px] text-start',
              collapsed && 'justify-center',
              FOCUS_RING
            )}
          >
            {!collapsed && chevron}
            {dot}
            {!collapsed && (
              <>
                <bdi className="text-[13px] font-[600] text-inkSoft truncate">
                  {name}
                </bdi>
                <span className="text-[12px] text-muted">{count}</span>
              </>
            )}
          </button>
        )}
        {!collapsed && !renaming && onRename && (
          <button
            type="button"
            aria-label={t('edit_group_name', 'Edit group name')}
            onClick={() => setRenaming(true)}
            className={clsx(
              'flex-none flex items-center justify-center w-[28px] h-[28px] coarse:w-[44px] coarse:h-[44px] rounded-[8px] text-muted hover:text-brandText opacity-0 group-hover:opacity-100 focus-visible:opacity-100 coarse:opacity-100 transition-opacity',
              FOCUS_RING
            )}
          >
            <PencilIcon size={14} aria-hidden="true" />
          </button>
        )}
        {!collapsed && !renaming && onToggle && (
          <button
            type="button"
            role="checkbox"
            aria-checked={checked}
            aria-label={name}
            disabled={disabled}
            onClick={onToggle}
            className={clsx(
              'flex-none flex items-center justify-center w-[28px] h-[28px] coarse:w-[44px] coarse:h-[44px] coarse:justify-end coarse:pe-[4px] rounded-[8px] disabled:opacity-50',
              FOCUS_RING
            )}
          >
            {/* the look of the rows' Check, with a dash for mixed */}
            <span
              className={clsx(
                'flex border rounded-[6px] w-[20px] h-[20px] justify-center items-center transition-colors',
                checked ? 'bg-brand border-brand' : 'border-muted'
              )}
            >
              {checked === 'mixed' ? (
                <svg
                  width="10"
                  height="10"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="3.2"
                  strokeLinecap="round"
                  aria-hidden="true"
                  className="text-white"
                >
                  <path d="M6 12h12" />
                </svg>
              ) : (
                checked && <CheckmarkIcon className="text-white" />
              )}
            </span>
          </button>
        )}
      </div>
      <div className={clsx('flex flex-col gap-[2px]', !isOpen && 'hidden')}>
        {children}
      </div>
    </div>
  );
};

// The list's search, which Samy's chats panel has too. What's typed, in either
// script, keeps its own direction. Empty, the field has no letter to take one
// from, and dir="auto" would turn an Arabic placeholder left to right, so it
// follows the page until something is typed. The padding is the icon's on
// both sides, because typed text may run either way. Its ref is the input's,
// so Studio can put the focus back in it after Clear search. A side panel's
// search is 36px; Studio's, on the page itself, is a page field's 40px.
export const SearchField = forwardRef<
  HTMLInputElement,
  {
    label: string;
    value: string;
    onChange: (value: string) => void;
    size?: 'panel' | 'page';
  }
>(function SearchField(props, ref) {
  const { label, value, onChange, size = 'panel' } = props;
  return (
    // a margin, since the icon is placed from this box's edge
    <div className={clsx('relative', size === 'panel' && 'mx-[4px]')}>
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        aria-hidden="true"
        className="absolute start-[12px] top-1/2 -translate-y-1/2 text-muted pointer-events-none"
      >
        <circle cx="11" cy="11" r="7" />
        <path d="M20 20l-3.5-3.5" />
      </svg>
      <input
        ref={ref}
        type="search"
        dir="auto"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={label}
        aria-label={label}
        className={clsx(
          'w-full coarse:h-[44px] px-[34px] rounded-[8px] bg-newBgColorInner border border-line text-[14px] coarse:text-[16px] text-ink text-ellipsis placeholder:text-muted outline-none placeholder-shown:[direction:inherit]',
          size === 'page' ? 'h-[40px]' : 'h-[36px]',
          FOCUS_RING
        )}
      />
    </div>
  );
});

// A name edited in place, which Samy's chats have too (a chat's title in its
// row or the chat header). Enter or leaving the field saves the trimmed name,
// Escape cancels, and an empty or unchanged name sends nothing, so the old
// one stays.
export const NameField: FC<{
  value: string;
  label: string;
  onSave: (name: string) => void;
  onClose: () => void;
}> = ({ value, label, onSave, onClose }) => {
  const [typed, setTyped] = useState(value);
  const cancelled = useRef(false);

  // Both keys end the edit by leaving the field, so it ends in one place.
  const keys = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      // The field's alone, or the sheet or drawer around it would close too.
      // Next hydrates the document, so React's listener and theirs sit on
      // the same node, where stopPropagation does not reach: only
      // stopImmediatePropagation keeps the key from them.
      e.stopPropagation();
      e.nativeEvent.stopImmediatePropagation();
      cancelled.current = true;
      e.currentTarget.blur();
    } else if (e.key === 'Enter') {
      e.currentTarget.blur();
    }
  };

  const close = () => {
    const name = typed.trim();
    if (!cancelled.current && name && name !== value) {
      onSave(name);
    }
    onClose();
  };

  return (
    <input
      autoFocus
      dir="auto"
      value={typed}
      aria-label={label}
      onChange={(e) => setTyped(e.target.value)}
      onKeyDown={keys}
      onBlur={close}
      className="w-full h-[32px] coarse:h-[44px] px-[8px] rounded-[6px] border border-brand ring-[3px] ring-brandSoft bg-newBgColorInner text-[14px] coarse:text-[16px] text-ink outline-none"
    />
  );
};

// case and accents aside, so "cafe" finds "Café"
const fold = (text: string) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

// What a SearchField finds, the list's and the chats panel's alike: a text
// that holds what's typed.
export const matchesSearch = (text: string, query: string) =>
  fold(text).includes(fold(query));

// A radiogroup's arrow keys (the ARIA radio pattern), on Analytics' list and
// its Period alike: Down and Right go to the next radio, Up and Left to the
// one before, wrapping, and pick it with its own click. The radios run right
// to left in Arabic, so the horizontal pair mirrors, as the support form's
// category chips have it. A radio that can't be picked is passed over, and so
// is one that can't take the focus, as in a closed customer group. A tablist
// moves between its tabs the same way (`role` 'tab', the composer's strip).
export const onRadioGroupKeyDown = (
  event: KeyboardEvent<HTMLElement>,
  role: 'radio' | 'tab' = 'radio'
) => {
  const forward = document.dir === 'rtl' ? -1 : 1;
  const step =
    { ArrowRight: forward, ArrowDown: 1, ArrowLeft: -forward, ArrowUp: -1 }[
      event.key
    ] || 0;
  const radios = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>(`[role="${role}"]`)
  );
  const from = radios.indexOf(event.target as HTMLElement);
  if (!step || from < 0) {
    return;
  }
  event.preventDefault();
  for (let i = 1; i < radios.length; i++) {
    const radio = radios[(from + step * i + radios.length) % radios.length];
    if (radio.getAttribute('aria-disabled') !== 'true') {
      radio.focus();
      if (document.activeElement === radio) {
        radio.click();
        return;
      }
    }
  }
};

/**
 * The channel list Calendar, Samy and Analytics share
 * (contracts/channel-panel.md): a header with the count, + and the rail's or
 * the sheet's control, a hint, a search past six channels, then the channels
 * with no customer and each customer's group, in `orderChannels` order.
 *
 * It draws its own header, because `SplitPanel` draws none (C6), and keeps
 * only its own state: the search, which groups are open, and the + menu. The
 * page keeps the selection: ids on the calendar and Samy, one id on Analytics.
 */
export const ChannelPanel: FC<
  (
    | {
        mode: 'calendar' | 'samy';
        /**
         * calendar: the ids whose posts show, or null for all; samy: the
         * picks
         */
        selected: string[] | null;
        /**
         * calendar: the ids that show next, or null once every usable channel
         * does (C5); samy: the ids picked next
         */
        onChange: (selected: string[] | null) => void;
      }
    | {
        mode: 'analytics';
        /** the channel whose numbers show */
        selected: string | null;
        /** the channel chosen next */
        onChange: (id: string) => void;
        /** the page's word on whether a channel's platform has numbers (C7) */
        hasStatistics: (channel: Channel) => boolean;
      }
  ) & {
    /** the page's `useIntegrationList()` data */
    channels: Channel[];
    /** the row's ⋯ menu */
    rowMenu?: (channel: Channel) => ReactNode;
    /** a channel dropped on a customer, '' for none; enables the drag (C16) */
    onMoveToCustomer?: (channelId: string, customerId: string) => void;
    /**
     * shows the pencil on a customer's header, which turns its name into a
     * field; saves the name typed there, settling once the list has it or
     * after a refusal (R10)
     */
    onRenameCustomer?: (
      customer: { id: string; name: string },
      name: string
    ) => Promise<unknown>;
    /**
     * every brand of the organization, so the ones with no channels show;
     * the calendar's, the list that manages brands (R7)
     */
    brands?: Array<{ id: string; name: string }>;
    /** Add channels, under a brand with no channels */
    onAddChannels?: (customer: { id: string; name: string }) => void;
    /** shows New brand in the + menu (R9) */
    onNewBrand?: () => void;
    /** refreshes the list after Add Channel or Invite a customer */
    update: () => void;
    /** the rail's pictures-only state; never the sheet */
    collapsed?: boolean;
    onToggleCollapse: () => void;
    /** closes the sheet */
    onDone: () => void;
  }
> = (props) => {
  // the selection is read through props, so its mode narrows it
  const {
    mode,
    channels,
    rowMenu,
    onMoveToCustomer,
    onRenameCustomer,
    brands,
    onAddChannels,
    onNewBrand,
    update,
    collapsed = false,
    onToggleCollapse,
    onDone,
  } = props;
  const t = useT();
  const user = useUser();
  const router = useRouter();
  const reconnect = useReconnectChannel();
  const add = useAddProvider(update);
  const invite = useAddProvider(update, true);
  const [search, setSearch] = useState('');
  const ordered = useMemo(
    () => orderChannels(channels, brands),
    [channels, brands]
  );

  const hints: Record<PanelMode, string> = {
    calendar: t('channel_hint_calendar', 'Untick a channel to hide its posts.'),
    samy: t('channel_hint_samy', 'Samy schedules to the channels you tick.'),
    analytics: t(
      'channel_hint_analytics',
      'Pick a channel to see its numbers.'
    ),
  };

  const atPlanLimit =
    channels.filter((channel) => !channel.disabled).length ===
    user?.totalChannels;
  const hasStatistics =
    props.mode === 'analytics' ? props.hasStatistics : undefined;
  const usable = (channel: Channel) => isUsable(channel, mode, hasStatistics);
  // On the calendar a channel that can't be ticked always shows (C5); on Samy
  // and Analytics one that can't be picked never is, even while the page holds
  // its id (C20).
  const ticked = (channel: Channel) =>
    props.mode === 'calendar'
      ? !usable(channel) ||
        !props.selected ||
        props.selected.includes(channel.id)
      : usable(channel) &&
        (props.mode === 'samy'
          ? props.selected.includes(channel.id)
          : props.selected === channel.id);
  // only the calendar hides channels, so only it offers Show all
  const showAll =
    props.mode === 'calendar' && channels.some((channel) => !ticked(channel))
      ? () => props.onChange(null)
      : undefined;
  // The calendar's or Samy's next selection: the ids ticked next, a channel
  // that can't be ticked staying as it reads, so the calendar's holds every
  // disabled id, even one the array was missing, and is null once every
  // channel shows.
  const selection = (next: (channel: Channel) => boolean) => {
    const ids = channels
      .filter((channel) => (usable(channel) ? next(channel) : ticked(channel)))
      .map(({ id }) => id);
    return mode === 'calendar' && ids.length === channels.length ? null : ids;
  };

  // Past six channels a search helps find one (FR-006). It matches a channel's
  // name, its platform in the page's language or its customer, so a matching
  // customer shows all its channels.
  const searchable = !collapsed && channels.length > 6;
  const query = searchable ? search.trim() : '';
  const groups = ordered
    .map((group) => ({
      ...group,
      // a brand with no channels, which only `brands` lists
      empty: !group.channels.length,
      // a customer's tick covers all its usable channels, whatever shows
      members: group.channels.filter(usable),
      channels: group.channels.filter(
        (channel) =>
          !query ||
          [
            channel.name,
            platformLabel(channel.identifier),
            group.customer?.name || '',
          ].some((text) => matchesSearch(text, query))
      ),
    }))
    // a brand with no channels shows in an open list of an organization with
    // channels, while nothing is typed or its name matches (R7)
    .filter((group) =>
      group.empty
        ? !collapsed &&
          !!channels.length &&
          (!query || matchesSearch(group.customer?.name || '', query))
        : group.channels.length
    );
  // Analytics' radios are one Tab stop: the chosen channel, or the first shown
  // that can be picked
  const shown = groups.flatMap((group) => group.channels);
  const tabStop = (shown.find(ticked) ?? shown.find(usable))?.id;

  const rows = (list: Channel[]) =>
    list.map((channel) => {
      const row = (
        <ChannelRow
          key={channel.id}
          channel={channel}
          collapsed={collapsed}
          checked={ticked(channel)}
          dimmed={mode === 'calendar' && !ticked(channel)}
          usable={usable(channel)}
          radio={mode === 'analytics'}
          tabStop={channel.id === tabStop}
          noStatistics={!!hasStatistics && !hasStatistics(channel)}
          atPlanLimit={atPlanLimit}
          onToggle={() =>
            props.mode === 'analytics'
              ? props.onChange(channel.id)
              : props.onChange(
                  selection((other) =>
                    other.id === channel.id ? !ticked(other) : ticked(other)
                  )
                )
          }
          onReconnect={reconnect(channel)}
          onFinishSetup={() =>
            router.push(
              `/launches?added=${channel.identifier}&continue=${channel.id}`
            )
          }
          menu={rowMenu?.(channel)}
        />
      );
      return onMoveToCustomer ? (
        <DraggableChannel key={channel.id} id={channel.id}>
          {row}
        </DraggableChannel>
      ) : (
        row
      );
    });
  // a group, taking dropped channels under the calendar
  const dropZone = (customerId: string, group: ReactNode) =>
    onMoveToCustomer ? (
      <CustomerDropZone
        key={customerId}
        customerId={customerId}
        onMoveToCustomer={onMoveToCustomer}
      >
        {group}
      </CustomerDropZone>
    ) : (
      group
    );
  // the groups, Analytics' radios all in one radiogroup around them
  const radioGroup = (content: ReactNode) =>
    mode === 'analytics' ? (
      <div
        role="radiogroup"
        aria-label={t('channels', 'Channels')}
        onKeyDown={onRadioGroupKeyDown}
        className="flex flex-col gap-[8px]"
      >
        {content}
      </div>
    ) : (
      content
    );

  return (
    <div className="flex flex-col gap-[8px] select-none">
      {/* The header, the hint and the search stay put while the groups scroll
          under them (C28), so the block sits above everything in a row,
          the badge's z-10 included. Past SplitPanel's 8px, each takes the
          rest of the board's inset itself. */}
      <div className="sticky top-0 z-20 bg-newBgColorInner flex flex-col gap-[8px] pt-[12px] mobile:pt-[20px] pb-[8px]">
        <div
          className={clsx(
            'flex items-center gap-[4px]',
            // the rail fits one control a row
            collapsed
              ? 'flex-col justify-center'
              : 'ps-[8px] pe-[2px] mobile:pe-[4px]'
          )}
        >
          {!collapsed && (
            <>
              <h2 className="text-[15px] mobile:text-[17px] font-[600] text-ink">
                {t('channels', 'Channels')}
              </h2>
              <span className="text-[12px] font-[600] text-muted bg-surface2 rounded-full px-[8px] py-[1px]">
                {channels.length}
              </span>
            </>
          )}
          {/* collapsed too, so a rail with no channels can still add one */}
          <PostActionsMenu
            label={t('add_a_channel', 'Add a channel')}
            triggerClassName={clsx(!collapsed && 'ms-auto', ICON_BUTTON)}
            trigger={
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M12 5v14M5 12h14" />
              </svg>
            }
            actions={[
              {
                key: 'add',
                icon: (
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    aria-hidden="true"
                    className="text-muted"
                  >
                    <path d="M12 5v14M5 12h14" />
                  </svg>
                ),
                label: t('add_channel', 'Add channel'),
                hint: t(
                  'add_channel_hint',
                  'Connect an account you can log in to'
                ),
                onClick: add,
              },
              ...(onNewBrand
                ? [
                    {
                      key: 'brand',
                      icon: (
                        <BrandsIcon
                          size={16}
                          aria-hidden="true"
                          className="text-muted"
                        />
                      ),
                      label: t('brands_new_brand', 'New brand'),
                      hint: t(
                        'brands_new_brand_hint',
                        'Group your channels and give Samy their logo and colours'
                      ),
                      onClick: onNewBrand,
                    },
                  ]
                : []),
              {
                key: 'invite',
                icon: (
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                    className="text-muted"
                  >
                    <path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" />
                    <path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" />
                  </svg>
                ),
                label: t('invite_a_customer', 'Invite a customer'),
                hint: t(
                  'invite_a_customer_hint',
                  'Copies a link they open to connect their own account. It works for 1 hour.'
                ),
                onClick: invite,
              },
            ]}
          />
          {/* the rail's; the sheet closes with Done */}
          <button
            type="button"
            aria-label={
              collapsed ? t('expand', 'Expand') : t('collapse', 'Collapse')
            }
            onClick={onToggleCollapse}
            className={clsx('mobile:hidden', ICON_BUTTON)}
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="rtl:-scale-x-100"
            >
              <rect x="3" y="4" width="18" height="16" rx="3" />
              <path d="M15 4v16" />
              <path d={collapsed ? 'M10 10l-2 2 2 2' : 'M8 10l2 2-2 2'} />
            </svg>
          </button>
          <button
            type="button"
            onClick={onDone}
            className={clsx(
              'hidden mobile:flex items-center h-[36px] coarse:h-[44px] px-[12px] rounded-[8px] bg-quiet border border-line hover:bg-surface2 transition-colors text-ink text-[13px] font-[600]',
              FOCUS_RING
            )}
          >
            {t('done', 'Done')}
          </button>
        </div>
        {!collapsed && channels.length > 0 && (
          <p className="px-[8px] text-[12px] text-muted">
            {hints[mode]}
            {showAll && (
              <>
                {' '}
                <button type="button" onClick={showAll} className={LINK}>
                  {t('show_all', 'Show all')}
                </button>
              </>
            )}
          </p>
        )}
        {searchable && (
          <SearchField
            label={t('search_channels', 'Search channels')}
            value={search}
            onChange={setSearch}
          />
        )}
      </div>
      {!collapsed && channels.length === 0 && (
        <div className="flex-1 max-h-[500px] justify-center items-center flex">
          <div className="flex flex-col gap-[12px] text-center">
            <NoChannelsIllustration className="mx-auto w-full h-auto" />
            <div className="font-[600] text-[20px]">
              {t('no_channels', 'No channels yet')}
            </div>
            <div className="text-[14px]">{t('connect_your_accounts')}</div>
          </div>
        </div>
      )}
      {radioGroup(
        groups.map(({ customer, empty, members, channels: list }) => {
          if (!customer) {
            return dropZone(
              '',
              <div key="" className="flex flex-col gap-[2px]">
                {rows(list)}
              </div>
            );
          }
          const ticks = members.filter(ticked).length;
          const checked =
            ticks === members.length ? true : ticks ? 'mixed' : false;
          return dropZone(
            customer.id,
            <CustomerGroup
              key={customer.id}
              customer={customer}
              count={list.length}
              collapsed={collapsed}
              checked={checked}
              disabled={!members.length}
              // one choice on Analytics, and nothing to tick in a brand with
              // no channels, so no customer's tick
              onToggle={
                props.mode === 'analytics' || empty
                  ? undefined
                  : () =>
                      props.onChange(
                        selection((channel) =>
                          members.includes(channel)
                            ? checked !== true
                            : ticked(channel)
                        )
                      )
              }
              onRename={
                onRenameCustomer && ((name) => onRenameCustomer(customer, name))
              }
            >
              {empty ? (
                // at the name: the header's 4px, the chevron button's 4px,
                // the 14px chevron, 8px, the 8px dot and 8px
                <p className="ps-[46px] text-[12px] text-muted">
                  {t('brands_no_channels_yet', 'No channels yet')}
                  {onAddChannels && (
                    <>
                      {' · '}
                      <button
                        type="button"
                        onClick={() => onAddChannels(customer)}
                        className={LINK}
                      >
                        {t('brands_add_channels', 'Add channels')}
                      </button>
                    </>
                  )}
                </p>
              ) : (
                rows(list)
              )}
            </CustomerGroup>
          );
        })
      )}
      {!!query && !groups.length && (
        <p className="py-[24px] px-[16px] text-center text-[13px] text-muted">
          {t('no_channel_matches', 'No channel matches')}
        </p>
      )}
    </div>
  );
};
