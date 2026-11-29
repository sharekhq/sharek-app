'use client';

import useSWR from 'swr';
import { useCallback, useMemo, useState } from 'react';
import { capitalize, orderBy } from 'lodash';
import clsx from 'clsx';
import ImageWithFallback from '@gitroom/react/helpers/image.with.fallback';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { Select } from '@gitroom/react/form/select';
import { EmptyState } from '@gitroom/frontend/components/ui/empty.state';
import { useRouter } from 'next/navigation';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { PlugsContext } from '@gitroom/frontend/components/plugs/plugs.context';
import { Plug } from '@gitroom/frontend/components/plugs/plug';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import {
  isBrandMark,
  PlatformIcon,
} from '@gitroom/frontend/components/ui/platform.icon.component';
const PlugsEmptyIllustration = () => (
  <svg
    width="132"
    height="108"
    viewBox="0 0 132 108"
    fill="none"
    className="text-muted"
    role="presentation"
  >
    <line x1="66" y1="54" x2="24" y2="28" stroke="currentColor" strokeWidth="2" opacity="0.45" />
    <line x1="66" y1="54" x2="24" y2="80" stroke="currentColor" strokeWidth="2" opacity="0.45" />
    <line x1="66" y1="54" x2="110" y2="54" stroke="currentColor" strokeWidth="2" opacity="0.45" />
    <circle cx="24" cy="28" r="9" stroke="currentColor" strokeWidth="2" opacity="0.6" />
    <circle cx="24" cy="80" r="9" stroke="currentColor" strokeWidth="2" opacity="0.6" />
    <circle cx="110" cy="54" r="9" stroke="currentColor" strokeWidth="2" opacity="0.6" />
    <circle cx="66" cy="54" r="18" className="text-brand" fill="currentColor" />
    <path d="M69 43 L59 56 H65 L63 65 L73 52 H67 Z" fill="#fff" />
  </svg>
);
export const Plugs = () => {
  const fetch = useFetch();
  const router = useRouter();
  const [current, setCurrent] = useState(0);
  const [refresh, setRefresh] = useState(false);
  const toaster = useToaster();
  const load = useCallback(async () => {
    return (await (await fetch('/integrations/list')).json()).integrations;
  }, []);
  const load2 = useCallback(async (path: string) => {
    return await (await fetch(path)).json();
  }, []);
  const { data: plugList, isLoading: plugLoading } = useSWR(
    '/integrations/plug/list',
    load2,
    {
      fallbackData: [],
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      revalidateIfStale: false,
      revalidateOnMount: true,
      refreshWhenHidden: false,
      refreshWhenOffline: false,
    }
  );
  const { data, isLoading } = useSWR('analytics-list', load, {
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
    revalidateIfStale: false,
    revalidateOnMount: true,
    refreshWhenHidden: false,
    refreshWhenOffline: false,
    fallbackData: [],
  });

  const t = useT();

  const sortedIntegrations = useMemo(() => {
    return orderBy(
      data.filter((integration: any) =>
        plugList?.plugs?.some(
          (f: any) => f.identifier === integration.identifier
        )
      ),
      // data.filter((integration) => !integration.disabled),
      ['type', 'disabled', 'identifier'],
      ['desc', 'asc', 'asc']
    );
  }, [data, plugList]);
  const currentIntegration = useMemo(() => {
    return sortedIntegrations[current];
  }, [current, sortedIntegrations]);
  const currentIntegrationPlug = useMemo(() => {
    const plug = plugList?.plugs?.find(
      (f: any) => f?.identifier === currentIntegration?.identifier
    );
    if (!plug) {
      return null;
    }
    return {
      providerId: currentIntegration.id,
      ...plug,
    };
  }, [currentIntegration, plugList]);

  if (isLoading || plugLoading) {
    return (
      <div className="flex flex-col items-center justify-center">
        <LoadingComponent />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-[20px]">
      <div className="flex flex-col">
        <h3 className="text-[20px] font-[600]">{t('plugs', 'Plugs')}</h3>
      </div>
      {!sortedIntegrations.length ? (
        <EmptyState
          illustration={<PlugsEmptyIllustration />}
          title={t('plugs_empty_title', 'Put your channels on autopilot')}
          description={t(
            'plugs_empty_description',
            'Plugs run actions on your channels automatically. Connect X, LinkedIn Page, Threads, or Bluesky to switch them on.'
          )}
          actionLabel={t('connect_a_channel', 'Connect a channel')}
          onAction={() => router.push('/launches')}
        />
      ) : (
        <>
          <div className="flex flex-wrap gap-[8px]">
            {sortedIntegrations.map((integration, index) => (
              <button
                type="button"
                key={integration.id}
                aria-pressed={currentIntegration.id === integration.id}
                onClick={() => {
                  if (integration.refreshNeeded) {
                    toaster.show(
                      t(
                        'please_refresh_the_integration_from_the_calendar',
                        'Please refresh the integration from the calendar'
                      ),
                      'warning'
                    );
                    return;
                  }
                  setRefresh(true);
                  setTimeout(() => {
                    setRefresh(false);
                  }, 10);
                  setCurrent(index);
                }}
                // Selection is the fill and the border, like the selected
                // Settings tab; the ring is keyboard focus alone.
                className={clsx(
                  'flex gap-[10px] items-center ps-[6px] pe-[12px] h-[48px] rounded-[10px] border transition-colors focus-visible:ring-2 focus-visible:ring-brand',
                  currentIntegration.id === integration.id
                    ? 'bg-brandSoft border-brand text-brandText font-[600]'
                    : 'border-line text-textColor hover:bg-boxHover'
                )}
              >
                <div
                  className={clsx(
                    'relative rounded-full flex justify-center items-center',
                    // a brand mark can't be dimmed, so its avatar is instead
                    // (see isBrandMark)
                    integration.disabled &&
                      !isBrandMark(integration.identifier) &&
                      'opacity-50'
                  )}
                >
                  {(integration.inBetweenSteps ||
                    integration.refreshNeeded) && (
                    <div className="absolute start-0 top-0 w-[36px] h-[36px] cursor-pointer">
                      <div className="bg-error w-[15px] h-[15px] rounded-full start-0 -top-[5px] absolute z-[200] text-[10px] flex justify-center items-center">
                        !
                      </div>
                      <div className="bg-[color-mix(in_srgb,var(--color-primary)_60%,transparent)] w-[36px] h-[36px] start-0 top-0 absolute rounded-full z-[199]" />
                    </div>
                  )}
                  <ImageWithFallback
                    fallbackSrc={
                      isBrandMark(integration.identifier)
                        ? '/no-picture.jpg'
                        : `/icons/platforms/${integration.identifier}.png`
                    }
                    src={integration.picture}
                    className={clsx(
                      'rounded-[8px]',
                      integration.disabled &&
                        isBrandMark(integration.identifier) &&
                        'opacity-50'
                    )}
                    alt={integration.identifier}
                    width={36}
                    height={36}
                  />
                  <PlatformIcon
                    identifier={integration.identifier}
                    size={18.41}
                    inactive={integration.disabled}
                    className="absolute z-10 bottom-[-5px] -end-[5px]"
                    iconClassName="rounded-[8px] border border-fifth"
                    markClassName="bg-surface"
                  />
                </div>
                <div
                  className={clsx(
                    'max-w-[160px] whitespace-nowrap text-ellipsis overflow-hidden',
                    integration.disabled && 'opacity-50'
                  )}
                >
                  {integration.name}
                </div>
              </button>
            ))}
          </div>
          <PlugsContext.Provider value={currentIntegrationPlug}>
            <Plug />
          </PlugsContext.Provider>
        </>
      )}
    </div>
  );
};
