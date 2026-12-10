import { MantineWrapper } from '@gitroom/react/helpers/mantine.wrapper';

export const dynamic = 'force-dynamic';
export { viewport } from '@gitroom/frontend/app/viewport';
import '../global.scss';
import 'react-tooltip/dist/react-tooltip.css';
import '@copilotkit/react-ui/styles.css';
import LayoutContext from '@gitroom/frontend/components/layout/layout.context';
import { ReactNode } from 'react';
import { fontVariables } from '@gitroom/frontend/app/fonts';
import clsx from 'clsx';
import { VariableContextComponent } from '@gitroom/react/helpers/variable.context';
import UtmSaver from '@gitroom/helpers/utils/utm.saver';
import { isSupportConfigured } from '@gitroom/helpers/utils/is.support.configured';
import { cookies } from 'next/headers';
import { resolveDocumentFrame } from '@gitroom/helpers/utils/resolve.document.frame';
import { cookieName } from '@gitroom/react/translation/i18n.config';

export default async function AppLayout({ children }: { children: ReactNode }) {
  const cookieStore = await cookies();
  const { language, direction, theme } = resolveDocumentFrame(
    cookieStore.get(cookieName)?.value,
    cookieStore.get('mode')?.value
  );
  return (
    <html lang={language} dir={direction}>
      <head>
        <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
        <link rel="icon" type="image/png" href="/favicon.png" />
        <link rel="icon" href="/favicon.ico" sizes="any" />
      </head>
      <body
        className={clsx(fontVariables, 'font-sans text-primary !bg-primary', theme)}
      >
        <VariableContextComponent
          language={language}
          storageProvider={
            process.env.STORAGE_PROVIDER! as 'local' | 'cloudflare'
          }
          stripeClient=""
          environment={process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV!}
          backendUrl={process.env.NEXT_PUBLIC_BACKEND_URL!}
          plontoKey={process.env.NEXT_PUBLIC_POLOTNO!}
          billingEnabled={!!process.env.STRIPE_PUBLISHABLE_KEY}
          showUpstreamExtras={!!process.env.SHOW_UPSTREAM_EXTRAS}
          showThirdParty={!!process.env.SHOW_THIRD_PARTY}
          showImageEditor={!!process.env.SHOW_IMAGE_EDITOR}
          websiteLookup={!!process.env.FIRECRAWL_API_KEY}
          supportEnabled={isSupportConfigured()}
          discordUrl={process.env.NEXT_PUBLIC_DISCORD_SUPPORT!}
          frontEndUrl={process.env.FRONTEND_URL!}
          isGeneral={!!process.env.IS_GENERAL}
          genericOauth={!!process.env.POSTIZ_GENERIC_OAUTH}
          oauthLogoUrl={process.env.NEXT_PUBLIC_POSTIZ_OAUTH_LOGO_URL!}
          oauthDisplayName={process.env.NEXT_PUBLIC_POSTIZ_OAUTH_DISPLAY_NAME!}
          uploadDirectory={process.env.NEXT_PUBLIC_UPLOAD_STATIC_DIRECTORY!}
          cloudflareUrl={process.env.CLOUDFLARE_BUCKET_URL || ''}
          mainUrl={process.env.MAIN_URL || ''}
          mcpUrl={process.env.MCP_URL}
          dub={false}
          facebookPixel={process.env.NEXT_PUBLIC_FACEBOOK_PIXEL!}
          xPixel={process.env.NEXT_PUBLIC_X_PIXEL || ''}
          xPixelEvents={process.env.NEXT_PUBLIC_X_PIXEL_EVENTS || ''}
          linkedinPixel={process.env.NEXT_PUBLIC_LINKEDIN_PIXEL || ''}
          linkedinPixelEvents={
            process.env.NEXT_PUBLIC_LINKEDIN_PIXEL_EVENTS || ''
          }
          telegramBotName={process.env.TELEGRAM_BOT_NAME!}
          neynarClientId={process.env.NEYNAR_CLIENT_ID!}
          appleClientId={process.env.APPLE_CLIENT_ID!}
          isSecured={!process.env.NOT_SECURED}
          isChatBase={false}
          disableImageCompression={!!process.env.DISABLE_IMAGE_COMPRESSION}
          disableXAnalytics={!!process.env.DISABLE_X_ANALYTICS}
          sentryDsn={process.env.NEXT_PUBLIC_SENTRY_DSN!}
          extensionId={process.env.EXTENSION_ID || ''}
          mediaProcessing={
            process.env.STORAGE_PROVIDER === 'cloudflare' &&
            !!process.env.RUNPOD_API_KEY && !!process.env.RUNPOD_ENDPOINT_ID
          }
        >
          <MantineWrapper>
            <LayoutContext>
              <UtmSaver />
              {children}
            </LayoutContext>
          </MantineWrapper>
        </VariableContextComponent>
      </body>
    </html>
  );
}
