'use client';

import { FC } from 'react';
import clsx from 'clsx';
import { useLaunchStore } from '@gitroom/frontend/components/new-launch/store';
import { useShallow } from 'zustand/react/shallow';
import { useExistingData } from '@gitroom/frontend/components/launches/helpers/use.existing.data';
import ImageWithFallback from '@gitroom/react/helpers/image.with.fallback';
import { Check } from '@gitroom/frontend/components/launches/tags.component';
import { Integrations } from '@gitroom/frontend/components/launches/calendar.context';
import {
  isBrandMark,
  PlatformIcon,
} from '@gitroom/frontend/components/ui/platform.icon.component';

const PlatformBadge: FC<{ integration: Integrations; inactive?: boolean }> = ({
  integration,
  inactive,
}) => {
  return (
    <PlatformIcon
      identifier={integration.identifier}
      size={16}
      inactive={inactive}
      className="absolute z-10 bottom-0 -end-[5px]"
      iconClassName="rounded-[4px] min-w-[16px] min-h-[16px]"
      // a brand mark hangs a little off the corner, to hide less of the picture
      markClassName="-mb-[4px] -me-[4px] bg-surface"
    />
  );
};

// a channel row with a checkbox, for the sheets at 1025px and below
export const IntegrationListRow: FC<{
  integration: Integrations;
  selected: boolean;
  onClick: () => void;
  disabled?: boolean;
}> = ({ integration, selected, onClick, disabled }) => {
  // a brand mark can't be dimmed with its row (see isBrandMark)
  const dimParts =
    isBrandMark(integration.identifier) && disabled && 'opacity-50';
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={selected}
      disabled={disabled}
      onClick={onClick}
      className={clsx(
        'w-full min-h-[44px] flex items-center gap-[12px] py-[8px] text-start rounded-[8px] cursor-pointer select-none disabled:cursor-not-allowed focus-visible:ring-2 focus-visible:ring-brand',
        !isBrandMark(integration.identifier) && disabled && 'opacity-50'
      )}
    >
      <span className="relative">
        <ImageWithFallback
          fallbackSrc="/no-picture.jpg"
          src={integration.picture || '/no-picture.jpg'}
          className={clsx('rounded-[8px] min-w-[40px] min-h-[40px]', dimParts)}
          alt={integration.identifier}
          width={40}
          height={40}
        />
        <PlatformBadge integration={integration} inactive={disabled} />
      </span>
      <span
        className={clsx(
          'flex-1 min-w-0 truncate text-[14px] font-[600]',
          dimParts
        )}
      >
        {integration.name}
      </span>
      <span className={clsx('flex', dimParts)}>
        <Check onChange={() => {}} value={selected} />
      </span>
    </button>
  );
};

export const PicksSocialsComponent: FC<{
  toolTip?: boolean;
  list?: boolean;
}> = ({ toolTip, list }) => {
  const exising = useExistingData();

  const {
    locked,
    addOrRemoveSelectedIntegration,
    integrations,
    selectedIntegrations,
  } = useLaunchStore(
    useShallow((state) => ({
      integrations: state.integrations,
      selectedIntegrations: state.selectedIntegrations,
      addOrRemoveSelectedIntegration: state.addOrRemoveSelectedIntegration,
      locked: state.locked,
    }))
  );

  const availableIntegrations = integrations.filter((f) => {
    if (exising.integration) {
      return (
        f.id === exising.integration ||
        !!exising.siblings?.some((sibling) => sibling.integration === f.id)
      );
    }
    return !f.inBetweenSteps && !f.disabled && !f.refreshNeeded;
  });

  const toggleIntegration = (integration: Integrations) => () => {
    if (exising.integration) {
      return;
    }
    addOrRemoveSelectedIntegration(integration, {});
  };

  if (list) {
    return (
      <div
        className={clsx(
          'flex flex-col gap-[4px]',
          locked && 'pointer-events-none'
        )}
      >
        {availableIntegrations.map((integration) => (
          <IntegrationListRow
            key={integration.id}
            integration={integration}
            selected={selectedIntegrations.some(
              (p) => p.integration.id === integration.id
            )}
            onClick={toggleIntegration(integration)}
            disabled={locked}
          />
        ))}
      </div>
    );
  }

  // an unselected channel is grayed out and a locked one faded, as a whole. A
  // brand mark can't be: only its avatar is (see isBrandMark)
  const dimChannel = (integration: Integrations) =>
    clsx(
      selectedIntegrations.findIndex(
        (p) => p.integration.id === integration.id
      ) === -1 && 'grayscale',
      locked && 'opacity-50'
    );

  return (
    <div className={clsx('flex', locked && 'pointer-events-none')}>
      <div className="flex flex-1">
        <div className="innerComponent flex-1 flex">
          <div className="flex flex-wrap gap-[12px] flex-1">
            {availableIntegrations.map((integration) => (
              <div
                key={integration.id}
                className="flex gap-[8px] items-center"
                {...(toolTip && {
                  'data-tooltip-id': 'tooltip',
                  'data-tooltip-content': integration.name,
                })}
              >
                <div
                  onClick={toggleIntegration(integration)}
                  className={clsx(
                    'cursor-pointer border-[2px] relative rounded-full flex justify-center items-center bg-fifth filter transition-all duration-500',
                    selectedIntegrations.findIndex(
                      (p) => p.integration.id === integration.id
                    ) === -1
                      ? 'border-transparent'
                      : 'border-brand',
                    !isBrandMark(integration.identifier) &&
                      dimChannel(integration)
                  )}
                >
                  <ImageWithFallback
                    fallbackSrc="/no-picture.jpg"
                    src={integration.picture || '/no-picture.jpg'}
                    className={clsx(
                      'rounded-full transition-all min-w-[42px] border-[1.5px] min-h-[42px]',
                      selectedIntegrations.findIndex(
                        (p) => p.integration.id === integration.id
                      ) === -1
                        ? 'border-transparent'
                        : 'border-surface',
                      isBrandMark(integration.identifier) &&
                        dimChannel(integration)
                    )}
                    alt={integration.identifier}
                    width={42}
                    height={42}
                  />
                  <PlatformBadge
                    integration={integration}
                    inactive={!!dimChannel(integration)}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
