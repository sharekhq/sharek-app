'use client';

import React, {
  FC,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import useSWR, { useSWRConfig } from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import { loadStripe, Stripe, StripeElementLocale } from '@stripe/stripe-js';
import i18next from 'i18next';
import { OrganizationSelector } from '@gitroom/frontend/components/layout/organization.selector';
import { LanguageComponent } from '@gitroom/frontend/components/layout/language.component';
import { AttachToFeedbackIcon } from '@gitroom/frontend/components/new-layout/sentry.feedback.component';
import NotificationComponent from '@gitroom/frontend/components/notifications/notification.component';
import dynamic from 'next/dynamic';
import { LogoTextComponent } from '@gitroom/frontend/components/ui/logo-text.component';
import { pricing } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/pricing';
import { billingFeatures } from '@gitroom/frontend/components/billing/billing.features';
import { capitalize } from 'lodash';
import clsx from 'clsx';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import { CheckIconComponent } from '@gitroom/frontend/components/ui/check.icon.component';
import {
  FAQComponent,
  FAQSection,
} from '@gitroom/frontend/components/billing/faq.component';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { useDubClickId } from '@gitroom/frontend/components/layout/dubAnalytics';
import SafeImage from '@gitroom/react/helpers/safe.image';
import { Button } from '@gitroom/react/form/button';
import { useXClickId } from '@gitroom/frontend/components/layout/x.pixel.component';
import { useLinkedInClickId } from '@gitroom/frontend/components/layout/linkedin.pixel.component';
import { useTrack } from '@gitroom/react/helpers/use.track';
import { TrackEnum } from '@gitroom/nestjs-libraries/user/track.enum';
import { PlatformIcon } from '@gitroom/frontend/components/ui/platform.icon.component';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import useCookie from 'react-use-cookie';
import { LogoutComponent } from '@gitroom/frontend/components/layout/logout.component';
import { DeveloperIconComponent } from '@gitroom/frontend/components/developer/developer.icon.component';
import {
  SHOWN_CHANNELS,
  useChannelCatalogue,
} from '@gitroom/frontend/components/billing/use.channel.catalogue';
import { tutorialVideoEmbedUrl } from '@gitroom/frontend/components/ui/tutorial.video';
import { InvoicesComponent } from '@gitroom/frontend/components/layout/invoices.component';

const ModeComponent = dynamic(
  () => import('@gitroom/frontend/components/layout/mode.component'),
  {
    ssr: false,
  }
);

const EmbeddedBilling = dynamic(
  () =>
    import('@gitroom/frontend/components/billing/embedded.billing').then(
      (mod) => mod.EmbeddedBilling
    ),
  {
    ssr: false,
  }
);

export const FirstBillingComponent = () => {
  const { stripeClient } = useVariables();
  const user = useUser();
  const dub = useDubClickId();
  const [stripe, setStripe] = useState<null | Promise<Stripe>>(null);
  const [stripeFailed, setStripeFailed] = useState(false);
  const [tier, setTier] = useState('STANDARD');
  const [period, setPeriod] = useState('MONTHLY');
  const fetch = useFetch();
  const { mutate } = useSWRConfig();
  const modals = useModals();
  const t = useT();
  const { remainder } = useChannelCatalogue();
  const [datafast_visitor_id] = useCookie('datafast_visitor_id', '');
  const [datafast_session_id] = useCookie('datafast_session_id', '');
  const [fbc] = useCookie('_fbc', '');
  const [fbp] = useCookie('_fbp', '');
  const twclid = useXClickId();
  const li_fat_id = useLinkedInClickId();
  const track = useTrack();
  // a declined card is submitted again, the checkout started once
  const checkoutTracked = useRef(false);

  const trackCheckout = useCallback(() => {
    if (checkoutTracked.current) {
      return;
    }
    checkoutTracked.current = true;
    track(TrackEnum.InitiateCheckout, {
      value: pricing[tier][period === 'MONTHLY' ? 'month_price' : 'year_price'],
      currency: 'USD',
    });
  }, [track, tier, period]);

  useEffect(() => {
    const stripePromise = loadStripe(stripeClient, {
      locale: (i18next.resolvedLanguage as StripeElementLocale) || 'auto',
    });
    stripePromise.catch(() => setStripeFailed(true));
    setStripe(stripePromise);
  }, []);

  const loadCheckout = useCallback(async () => {
    return (
      await fetch('/billing/embedded', {
        method: 'POST',
        body: JSON.stringify({
          billing: tier,
          period: period,
          ...(datafast_visitor_id && datafast_session_id
            ? { datafast_visitor_id, datafast_session_id }
            : {}),
          ...(dub ? { dub } : {}),
          ...(fbc ? { fbc } : {}),
          ...(fbp ? { fbp } : {}),
          ...(twclid ? { twclid } : {}),
          ...(li_fat_id ? { li_fat_id } : {}),
        }),
      })
    ).json();
  }, [tier, period]);

  const showYouTube = () => {
    modals.openModal({
      title: t('billing_video_modal_title', 'Watch Samy work'),
      // `top` keeps the modal out of the pt/pb-[100px] branch, which is 200px
      // of the height the frame is competing for; `size` is also what disables
      // the card's min-w-[600px]. The width is the widest 16:9 frame whose
      // modal still fits the viewport it opened on — 1120px is the cap the
      // media preview already uses, and the calc is the height budget written
      // as a width: 210px of modal chrome below 100vh, then 16/9, then the
      // card's own 64px of padding back on. Measured at eight viewports from
      // 1920x1080 down to 390x844, none of which scrolls in either axis.
      top: 20,
      size: 'min(1120px, calc((100vh - 210px) * 16 / 9 + 64px))',
      children: (
        // w-full, because an iframe with neither dimension set falls back to
        // the UA's 300x150 and played at 300x169 inside a 600px card. That
        // size was also the quality complaint: YouTube picks the stream from
        // the rendered player, so a 300px frame is served a 300px video, and
        // there is no parameter that overrides it.
        //
        // `title` is the frame's accessible name, so it is announced on the
        // Arabic paywall like every visible string around it. Its own key
        // rather than the modal title above, which a screen reader already
        // reads out as the dialog's heading.
        <iframe
          className="w-full aspect-video rounded-[12px]"
          src={tutorialVideoEmbedUrl(i18next.resolvedLanguage)}
          title={t('billing_video_frame_title', 'Sharek tutorial')}
          allow="autoplay"
          allowFullScreen
        />
      ),
    });
  };

  const {
    data,
    error,
    isLoading,
    isValidating,
    mutate: mutateCheckout,
  } = useSWR(`/billing-${tier}-${period}`, loadCheckout, {
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
    revalidateIfStale: false,
    refreshWhenOffline: false,
    refreshWhenHidden: false,
  });

  useEffect(() => {
    if (data?.blocked) {
      mutate('/user/self');
    }
  }, [data?.blocked, mutate]);

  const price = useMemo(
    () => Object.entries(pricing).filter(([key, value]) => key !== 'FREE'),
    []
  );

  const Headline = () => {
    return (
      <>
        <div className="text-[32px] font-[600] leading-[1.2] whitespace-pre-line text-balance">
          {t('billing_headline_lead', 'Plan a week of content in')}{' '}
          <span className="text-brand">
            {t('billing_headline_highlight', 'one sitting')}
          </span>
        </div>

        <div className="flex" onClick={showYouTube}>
          <div className="mobile:mb-[32px] cursor-pointer mt-[32px] flex gap-[10px] items-center underline hover:font-[700]">
            <PlatformIcon identifier="youtube" size={20} />
            <div>
              {t(
                'billing_video_link',
                'Watch Samy write, create and schedule'
              )}
            </div>
          </div>
        </div>

        {!!user?.allowTrial && (
          <div className="flex flex-col mt-[32px] mb-[10px] gap-[12px] mobile:mt-[32px] mobile:mb-[32px] text-[16px] font-[500]">
            <div className="flex gap-[8px]">
              <div>
                <CheckIconComponent />
              </div>
              <div>{t('billing_no_risk_trial', '100% No-Risk Free Trial')}</div>
            </div>
            <div className="flex gap-[8px]">
              <div>
                <CheckIconComponent />
              </div>
              <div>
                {t(
                  'billing_pay_nothing_7_days',
                  'Pay NOTHING for the first 7-days'
                )}
              </div>
            </div>
            <div className="flex gap-[8px]">
              <div>
                <CheckIconComponent />
              </div>
              <div>
                {t('billing_cancel_anytime', 'Cancel anytime, from settings')}
              </div>
            </div>
          </div>
        )}

        <div className="flex flex-col gap-[12px] mt-[24px] mobile:mb-[32px]">
          <div className="text-[16px] font-[500]">
            {t('billing_channels_label', 'Publish to 30+ channels')}
          </div>
          <div className="flex items-center gap-[8px]">
            {/* Decorative: the label above carries the claim, and eight marks
                cannot say it in any language. Hidden as a row rather than per
                image, because SafeImage drops props it does not name. */}
            <div className="flex items-center gap-[8px]" aria-hidden>
              {SHOWN_CHANNELS.map((channel) => (
                <SafeImage
                  key={channel}
                  className="w-[24px] h-[24px] rounded-full"
                  src={`/icons/platforms/${channel}.png`}
                  alt=""
                  width={24}
                  height={24}
                />
              ))}
            </div>
            {/* After the icons, never before them: arriving late it extends the
                row rather than moving anything already on the page. */}
            {!!remainder && (
              <div className="text-[16px] text-muted">
                {t('billing_channels_more', '+{{count}} more', {
                  count: remainder,
                })}
              </div>
            )}
          </div>
          <div className="text-[16px] text-muted">
            {t(
              'billing_capability_line',
              'Text, images, video and voice, all made in the app'
            )}
          </div>
        </div>
      </>
    );
  };

  return (
    <div className="blurMe flex flex-1 flex-col bg-newBgColorInner pb-[60px] mobile:pb-[100px]">
      <div className="h-[92px] px-[80px] mobile:px-[32px] mobile:!px-[16px] py-[20px] flex border-b border-newColColor">
        <div className="flex-1 flex items-center text-textColor">
          <LogoTextComponent />
        </div>
        <div className="flex items-center">
          <div className="flex gap-[20px] phone:gap-[8px] text-textItemBlur">
            <OrganizationSelector />
            <InvoicesComponent />
            <div className="hover:text-newTextColor">
              <ModeComponent />
            </div>
            <div className="w-[1px] h-[20px] bg-blockSeparator phone:hidden" />
            <LanguageComponent />
            <div className="w-[1px] h-[20px] bg-blockSeparator phone:hidden" />
            <AttachToFeedbackIcon />
            <DeveloperIconComponent />
            {/*<NotificationComponent />*/}
            <div className="hover:text-newTextColor">
              {user?.tier.current === 'FREE' && (
                <LogoutComponent isIcon={true} />
              )}
            </div>
          </div>
        </div>
      </div>
      <div className="flex px-[80px] mobile:px-[32px] mobile:!px-[16px] flex-1 flex-row mobile:flex-none mobile:flex-col-reverse">
        <div className="flex-1 py-[40px] mobile:pt-[80px] flex flex-col pe-[40px] mobile:pe-0">
          <div className="block mobile:hidden">
            <Headline />
          </div>
          {data?.blocked ? (
            <div className="mt-[24px] p-[24px] rounded-[12px] border border-newColColor text-[16px] font-[500]">
              {data.alreadySubscribed
                ? t(
                    'billing_subscription_already_active',
                    'Your subscription is already active. Please refresh the page in a moment.'
                  )
                : t(
                    'billing_other_account_subscribed',
                    'Another account with this email already has an active subscription. Please log off and sign in to that account to manage your subscription.'
                  )}
            </div>
          ) : stripeFailed ? (
            <div className="mt-[24px] p-[24px] rounded-[12px] border border-newColColor text-[16px] font-[500]">
              {t(
                'billing_stripe_load_failed',
                'The payment form could not be loaded. Please disable ad blockers or privacy extensions for this page and reload.'
              )}
            </div>
          ) : !isLoading && (error || (data && !data.client_secret)) ? (
            // A failed Stripe call comes back as an error body without a
            // client_secret, and Stripe throws when it is mounted without one.
            <div className="mt-[24px] p-[24px] rounded-[12px] border border-newColColor text-[16px] font-[500] flex flex-col items-start gap-[16px]">
              <div>
                {t(
                  'billing_checkout_failed',
                  'The payment form could not be loaded. Please try again in a moment.'
                )}
              </div>
              <Button loading={isValidating} onClick={() => mutateCheckout()}>
                {t('try_again', 'Try Again')}
              </Button>
            </div>
          ) : !isLoading && data && stripe ? (
            <EmbeddedBilling
              stripe={stripe}
              secret={data.client_secret}
              showCoupon={period === 'MONTHLY'}
              autoApplyCoupon={data.auto_apply_coupon}
              onSubmit={trackCheckout}
            />
          ) : (
            <LoadingComponent />
          )}
        </div>
        {/* border-s, not border-l: the padding beside it is already logical, so
            under dir="rtl" the flex order reverses and the padding follows while
            a physical border does not — the line leaves the gap it marks and
            sits against the outer edge of the screen. */}
        <div className="flex flex-col ps-[40px] mobile:!ps-[0] border-s border-newColColor py-[40px] mobile:!pt-[24px] mobile:border-none mobile:pb-0">
          <div className="top-[20px] sticky">
            <div className="hidden mobile:block">
              <Headline />
            </div>
            <div className="flex mb-[24px] mobile:flex-col mobile:gap-[24px]">
              <div className="flex-1 text-[20px] font-[600]">
                {t('billing_choose_plan', 'Choose a Plan')}
              </div>
              <div className="h-[44px] px-[6px] mobile:px-0 flex items-center justify-center mobile:justify-start gap-[12px] border border-newColColor rounded-[12px] select-none">
                <div
                  className={clsx(
                    'h-[32px] mobile:flex-1 rounded-[6px] text-[16px] px-[12px] flex justify-center items-center',
                    period === 'MONTHLY'
                      ? 'bg-boxFocused text-textItemFocused'
                      : 'cursor-pointer'
                  )}
                  onClick={() => setPeriod('MONTHLY')}
                >
                  {t('billing_monthly', 'Monthly')}
                </div>
                <div
                  className={clsx(
                    'gap-[10px] h-[32px] mobile:flex-1 rounded-[6px] text-[16px] px-[12px] flex justify-center items-center',
                    period === 'YEARLY'
                      ? 'bg-boxFocused text-textItemFocused'
                      : 'cursor-pointer'
                  )}
                  onClick={() => setPeriod('YEARLY')}
                >
                  <div>{t('billing_yearly', 'Yearly')}</div>
                  {/* The discount is the reason to pick this half, so it is
                      shown wherever the half is. It was hidden under mobile:
                      when the control sat inline with the heading and had a
                      row to share; it now has the full column, and the label
                      never wraps, so the pair stays one line. */}
                  <div className="bg-brand text-white px-[8px] rounded-[4px] whitespace-nowrap">
                    {t('billing_20_percent_off', '20% Off')}
                  </div>
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-[8px] mobile:!grid-cols-2 mobile:grid-cols-4">
              {price.map(
                ([key, value]) => (
                  <div
                    onClick={() => setTier(key)}
                    key={key}
                    className={clsx(
                      'cursor-pointer select-none w-[266px] h-[138px] mobile:w-full mobile:h-[124px] p-[24px] mobile:p-[15px] rounded-[12px] flex flex-col',
                      key === tier
                        ? 'border border-brand bg-brandSoft'
                        : 'border border-newColColor'
                    )}
                  >
                    <div className="text-[20px] mobile:text-[18px] font-[500]">
                      {capitalize(key)}
                    </div>
                    <div className="text-[24px] mobile:text-[18px] font-[400]">
                      <span className="text-[44px] mobile:text-[30px] font-[600]">
                        $
                        {
                          value[
                            period === 'MONTHLY' ? 'month_price' : 'year_price'
                          ]
                        }
                      </span>{' '}
                      {period === 'MONTHLY'
                        ? t('billing_per_month', '/ month')
                        : t('billing_per_year', '/ year')}
                    </div>
                  </div>
                ),
                []
              )}
            </div>
            <div className="flex flex-col mt-[54px] gap-[24px] mobile:mt-[40px]">
              <div className="text-[20px] font-[600]">
                {t('billing_features', 'Features')}
              </div>
              <BillingFeatures tier={tier} />
            </div>
            <div className="flex flex-col">
              {/*<div>asd</div>*/}
              <FAQComponent />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export const useBillingFeatures = (tier: string) => {
  const t = useT();
  const features = useMemo(() => billingFeatures(pricing[tier]), [tier]);

  return features.map((feature) => ({
    key: feature.key,
    label: t(feature.key, feature.defaultValue, feature),
  }));
};

export const BillingFeatures: FC<{ tier: string }> = ({ tier }) => {
  const features = useBillingFeatures(tier);

  return (
    <div className="grid grid-cols-2 mobile:grid-cols-1 gap-y-[8px] gap-x-[32px]">
      {features.map((feature) => (
        <div key={feature.key} className="flex items-center gap-[8px]">
          <div>
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="17"
              height="17"
              viewBox="0 0 17 17"
              fill="none"
            >
              <path
                d="M11.825 0H4.84167C1.80833 0 0 1.80833 0 4.84167V11.8167C0 14.8583 1.80833 16.6667 4.84167 16.6667H11.8167C14.85 16.6667 16.6583 14.8583 16.6583 11.825V4.84167C16.6667 1.80833 14.8583 0 11.825 0ZM12.3167 6.41667L7.59167 11.1417C7.475 11.2583 7.31667 11.325 7.15 11.325C6.98333 11.325 6.825 11.2583 6.70833 11.1417L4.35 8.78333C4.10833 8.54167 4.10833 8.14167 4.35 7.9C4.59167 7.65833 4.99167 7.65833 5.23333 7.9L7.15 9.81667L11.4333 5.53333C11.675 5.29167 12.075 5.29167 12.3167 5.53333C12.5583 5.775 12.5583 6.16667 12.3167 6.41667Z"
                fill="currentColor"
              />
            </svg>
          </div>
          <div>{feature.label}</div>
        </div>
      ))}
    </div>
  );
};
